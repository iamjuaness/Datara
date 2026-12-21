//! Runs plugins as WebAssembly in an interpreter (spec 11.19, ADR-014).
//!
//! A plugin gets no imports, so it cannot open files, use the network, read the clock or start a
//! program. It sees only the bytes of the file that the user imports. The limits below stop a
//! plugin that uses too much memory or does not end.
//!
//! The interface is in `docs/development/plugins.md`.

use std::fs;
use std::path::{Path, PathBuf};

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::plugin::{Plugin, PluginHost, PluginManifest, is_plugin_id};
use sha2::{Digest, Sha256};
use wasmi::{
    Config, Engine, Instance, Linker, Memory, Module, Store, StoreLimits, StoreLimitsBuilder,
};

use crate::polars::{open_error, run_blocking};

const MAX_PLUGIN_BYTES: u64 = 20 * 1024 * 1024;
const MAX_MANIFEST_BYTES: usize = 10_000;
// shortcut: the plugin holds the whole file and the whole table. Add a streaming interface when
// users import files of more than 200 MB with a plugin.
const MAX_FILE_BYTES: u64 = 200 * 1024 * 1024;
const MAX_MEMORY_BYTES: usize = 1024 * 1024 * 1024;
/// One unit is about one instruction. A release build runs about 2 000 million units in one second.
const MANIFEST_FUEL: u64 = 50_000_000;
/// About 4 minutes. A cancel cannot stop a conversion, so this is its longest time.
const CONVERT_FUEL: u64 = 500_000_000_000;

/// The plugins in one folder, as `<id>.wasm`. The default has no folder and no plugins.
#[derive(Debug, Clone, Default)]
pub struct WasmPlugins {
    dir: PathBuf,
}

impl WasmPlugins {
    #[must_use]
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    /// Converts a file to CSV text with a plugin. Call it on a blocking thread.
    pub(crate) fn convert(&self, id: &str, file: &Path) -> Result<Vec<u8>, DomainError> {
        let plugin = self.file(id)?;
        if !plugin.is_file() {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                format!("The plugin {id} is not installed."),
            ));
        }
        let input = read_limited(file, MAX_FILE_BYTES)?;
        Run::start(&read_limited(&plugin, MAX_PLUGIN_BYTES)?, CONVERT_FUEL)?.convert(&input)
    }

    fn file(&self, id: &str) -> Result<PathBuf, DomainError> {
        if is_plugin_id(id) {
            Ok(self.dir.join(format!("{id}.wasm")))
        } else {
            Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The plugin id is not valid.",
            ))
        }
    }

    fn read_all(&self) -> Result<Vec<Plugin>, DomainError> {
        let entries = match fs::read_dir(&self.dir) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(open_error(&self.dir, &e)),
        };
        let mut plugins = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().is_none_or(|e| e != "wasm") {
                continue;
            }
            // One damaged plugin must not hide the others or stop an import.
            match read_limited(&path, MAX_PLUGIN_BYTES).and_then(|bytes| describe(&bytes)) {
                Ok(plugin) if self.file(&plugin.manifest.id).is_ok_and(|p| p == path) => {
                    plugins.push(plugin);
                }
                Ok(_) => tracing::warn!("a plugin file does not have the name of its id"),
                Err(err) => tracing::warn!(error = err.message(), "a plugin could not be read"),
            }
        }
        plugins.sort_by(|a, b| a.manifest.id.cmp(&b.manifest.id));
        Ok(plugins)
    }

    fn copy(&self, source: &Path) -> Result<Plugin, DomainError> {
        let bytes = read_limited(source, MAX_PLUGIN_BYTES)?;
        let plugin = describe(&bytes)?;
        let wanted = &plugin.manifest;
        for other in self.read_all()? {
            let other = other.manifest;
            if other.id == wanted.id {
                continue;
            }
            if let Some(extension) = other
                .extensions
                .iter()
                .find(|e| wanted.extensions.contains(e))
            {
                return Err(DomainError::new(
                    ErrorCode::ValidationFailed,
                    format!(
                        "The plugin {} already reads .{extension} files. Remove it first.",
                        other.name
                    ),
                ));
            }
        }
        let target = self.file(&wanted.id)?;
        let partial = target.with_extension("part");
        fs::create_dir_all(&self.dir)
            .and_then(|()| fs::write(&partial, &bytes))
            .and_then(|()| fs::rename(&partial, &target))
            .map_err(|e| save_error(&target, &e))?;
        Ok(plugin)
    }
}

impl PluginHost for WasmPlugins {
    async fn list(&self) -> Result<Vec<Plugin>, DomainError> {
        let plugins = self.clone();
        run_blocking(move || plugins.read_all()).await
    }

    async fn install(&self, file: &Path) -> Result<Plugin, DomainError> {
        let (plugins, file) = (self.clone(), file.to_path_buf());
        run_blocking(move || plugins.copy(&file)).await
    }

    async fn remove(&self, id: &str) -> Result<(), DomainError> {
        let path = self.file(id)?;
        match fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(save_error(&path, &e)),
            _ => Ok(()),
        }
    }
}

fn save_error(path: &Path, err: &std::io::Error) -> DomainError {
    DomainError::new(
        ErrorCode::StorageError,
        "The plugin folder could not be changed.",
    )
    .with_detail(format!("{}: {err}", path.display()))
}

fn read_limited(path: &Path, max: u64) -> Result<Vec<u8>, DomainError> {
    let size = fs::metadata(path).map_err(|e| open_error(path, &e))?.len();
    if size > max {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!(
                "The file is too big. The limit is {} MB.",
                max / 1024 / 1024
            ),
        ));
    }
    fs::read(path).map_err(|e| open_error(path, &e))
}

/// Asks a plugin for its manifest and checks it.
fn describe(bytes: &[u8]) -> Result<Plugin, DomainError> {
    let json = Run::start(bytes, MANIFEST_FUEL)?.manifest()?;
    let manifest: PluginManifest = serde_json::from_slice(&json).map_err(|e| invalid(&e))?;
    manifest.validate()?;
    let hex: String = Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Ok(Plugin {
        manifest,
        content_hash: format!("sha256:{hex}"),
    })
}

fn invalid(detail: &dyn std::fmt::Display) -> DomainError {
    DomainError::new(
        ErrorCode::InvalidFileFormat,
        "The file is not a valid Datara plugin.",
    )
    .with_detail(detail.to_string())
}

fn stopped(err: &wasmi::Error) -> DomainError {
    DomainError::new(
        ErrorCode::ImportFailed,
        "The plugin stopped with an error or passed its limits.",
    )
    .with_detail(err.to_string())
}

/// One plugin instance. Each call of Datara uses a new instance, so no data stays.
struct Run {
    store: Store<StoreLimits>,
    instance: Instance,
    memory: Memory,
}

impl Run {
    fn start(bytes: &[u8], fuel: u64) -> Result<Self, DomainError> {
        let mut config = Config::default();
        config.consume_fuel(true);
        let engine = Engine::new(&config);
        let module = Module::new(&engine, bytes).map_err(|e| invalid(&e))?;
        let limits = StoreLimitsBuilder::new()
            .memory_size(MAX_MEMORY_BYTES)
            .memories(1)
            .instances(1)
            .tables(10)
            .table_elements(100_000)
            .build();
        let mut store = Store::new(&engine, limits);
        store.limiter(|limits| limits);
        store.set_fuel(fuel).map_err(|e| invalid(&e))?;
        // The linker is empty: a plugin that asks for an import does not start.
        let instance = Linker::new(&engine)
            .instantiate_and_start(&mut store, &module)
            .map_err(|e| invalid(&e))?;
        let memory = instance
            .get_memory(&store, "memory")
            .ok_or_else(|| invalid(&"the plugin has no memory"))?;
        Ok(Self {
            store,
            instance,
            memory,
        })
    }

    fn manifest(&mut self) -> Result<Vec<u8>, DomainError> {
        let slice = self
            .instance
            .get_typed_func::<(), i64>(&self.store, "describe")
            .and_then(|describe| describe.call(&mut self.store, ()))
            .map_err(|e| invalid(&e))?;
        let json = self.read(slice)?;
        if json.len() > MAX_MANIFEST_BYTES {
            return Err(invalid(&"the manifest is too long"));
        }
        Ok(json.to_vec())
    }

    fn convert(&mut self, input: &[u8]) -> Result<Vec<u8>, DomainError> {
        let alloc = self
            .instance
            .get_typed_func::<i32, i32>(&self.store, "alloc")
            .map_err(|e| invalid(&e))?;
        let convert = self
            .instance
            .get_typed_func::<(i32, i32), i64>(&self.store, "convert")
            .map_err(|e| invalid(&e))?;
        let len = i32::try_from(input.len()).map_err(|e| invalid(&e))?;
        let pointer = alloc.call(&mut self.store, len).map_err(|e| stopped(&e))?;
        self.memory
            .write(&mut self.store, pointer.cast_unsigned() as usize, input)
            .map_err(|e| invalid(&e))?;
        let slice = convert
            .call(&mut self.store, (pointer, len))
            .map_err(|e| stopped(&e))?;
        let csv = self.read(slice)?;
        if csv.is_empty() {
            return Err(DomainError::new(
                ErrorCode::ImportFailed,
                "The plugin could not read the file.",
            ));
        }
        Ok(csv.to_vec())
    }

    /// A result of the plugin. The high 32 bits are the address, the low 32 bits the length.
    fn read(&self, slice: i64) -> Result<&[u8], DomainError> {
        let slice = slice.cast_unsigned();
        let start = usize::try_from(slice >> 32).unwrap_or(usize::MAX);
        let len = usize::try_from(slice & 0xffff_ffff).unwrap_or(usize::MAX);
        self.memory
            .data(&self.store)
            .get(start..start.saturating_add(len))
            .ok_or_else(|| invalid(&"the plugin returned an address outside its memory"))
    }
}

/// Plugins in the WebAssembly text format for the tests. Wasmi reads this format too.
#[cfg(test)]
mod tests {
    use super::*;

    /// A plugin that returns its input as the table, with `extra` functions or imports.
    fn echo(id: &str, extension: &str, convert: &str, extra: &str) -> String {
        let manifest = format!(
            r#"{{"abi":1,"id":"{id}","name":"Echo","version":"1.0.0","extensions":["{extension}"]}}"#
        );
        format!(
            r#"(module {extra}
              (memory (export "memory") 2)
              (data (i32.const 16) "{}")
              (func (export "describe") (result i64)
                (i64.or (i64.shl (i64.const 16) (i64.const 32)) (i64.const {})))
              (func (export "alloc") (param i32) (result i32) (i32.const 1024))
              (func (export "convert") (param i32 i32) (result i64) {convert}))"#,
            manifest.replace('"', "\\\""),
            manifest.len()
        )
    }

    const ECHO: &str = "(i64.or (i64.shl (i64.extend_i32_u (local.get 0)) (i64.const 32)) \
                        (i64.extend_i32_u (local.get 1)))";

    fn write(dir: &Path, name: &str, text: &str) -> PathBuf {
        let path = dir.join(name);
        fs::write(&path, text).unwrap();
        path
    }

    #[tokio::test]
    async fn a_plugin_is_installed_runs_and_is_removed() {
        let dir = tempfile::tempdir().unwrap();
        let plugins = WasmPlugins::new(dir.path().join("plugins"));
        assert!(plugins.list().await.unwrap().is_empty());
        let file = write(dir.path(), "x.wasm", &echo("echo", "txt", ECHO, ""));

        let plugin = plugins.install(&file).await.unwrap();
        assert_eq!(plugin.manifest.extensions, ["txt"]);
        assert!(plugin.content_hash.starts_with("sha256:"));
        assert_eq!(plugins.list().await.unwrap(), [plugin]);
        // The same id replaces the plugin. Another id cannot take its extension.
        plugins.install(&file).await.unwrap();
        let other = write(dir.path(), "y.wasm", &echo("other", "txt", ECHO, ""));
        let err = plugins.install(&other).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::ValidationFailed);

        let data = write(dir.path(), "data.txt", "a,b\n1,2\n");
        assert_eq!(plugins.convert("echo", &data).unwrap(), b"a,b\n1,2\n");

        plugins.remove("echo").await.unwrap();
        plugins.remove("echo").await.unwrap();
        assert!(plugins.list().await.unwrap().is_empty());
        for id in ["echo", "../x"] {
            let err = plugins.convert(id, &data).unwrap_err();
            assert_eq!(err.code(), ErrorCode::ValidationFailed);
        }
        assert!(plugins.remove("../x").await.is_err());
    }

    #[tokio::test]
    async fn a_plugin_cannot_use_the_computer_or_run_without_end() {
        let dir = tempfile::tempdir().unwrap();
        let plugins = WasmPlugins::new(dir.path().join("plugins"));
        let import =
            r#"(import "wasi_snapshot_preview1" "fd_write" (func (param i32) (result i32)))"#;
        let start = "(func $s (loop (br 0))) (start $s)";
        for (name, text) in [
            ("import", echo("bad", "txt", ECHO, import)),
            ("endless start", echo("bad", "txt", ECHO, start)),
            ("built-in type", echo("bad", "csv", ECHO, "")),
            ("no module", "hello".to_owned()),
        ] {
            let file = write(dir.path(), "bad.wasm", &text);
            assert!(plugins.install(&file).await.is_err(), "{name}");
        }
        assert!(plugins.list().await.unwrap().is_empty());

        // The fuel, the memory limit and the address check stop a bad conversion.
        let module = |convert: &str| echo("bad", "txt", convert, "");
        let error = |text: &str, fuel: u64| {
            Run::start(text.as_bytes(), fuel)
                .unwrap()
                .convert(b"a\n1\n")
                .unwrap_err()
                .code()
        };
        let endless = module("(loop (br 0)) (i64.const 0)");
        assert_eq!(error(&endless, 100_000), ErrorCode::ImportFailed);
        let outside = module("(i64.const -1)");
        assert_eq!(error(&outside, 100_000), ErrorCode::InvalidFileFormat);
        let nothing = module("(i64.const 0)");
        assert_eq!(error(&nothing, 100_000), ErrorCode::ImportFailed);
        // `memory.grow` past the limit returns -1, so the plugin gives an address outside its memory.
        let hungry = module("(i64.extend_i32_s (memory.grow (i32.const 30000)))");
        assert_eq!(error(&hungry, 100_000_000), ErrorCode::InvalidFileFormat);
    }

    /// Build the plugin first. The CI does it: see the plugin step in `.github/workflows/ci.yml`.
    #[tokio::test]
    #[ignore = "needs the example plugin as WebAssembly, in DATARA_PLUGIN"]
    async fn the_json_lines_plugin_reads_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let plugins = WasmPlugins::new(dir.path().join("plugins"));
        let file = PathBuf::from(std::env::var_os("DATARA_PLUGIN").unwrap());
        assert_eq!(
            plugins.install(&file).await.unwrap().manifest.id,
            "json-lines"
        );
        let text: String = (0..2_000)
            .map(|i| format!("{{\"n\":{i},\"name\":\"row {i}\"}}\n"))
            .collect();
        let data = write(dir.path(), "a.jsonl", &text);
        let csv = plugins.convert("json-lines", &data).unwrap();
        assert!(csv.starts_with(b"\"n\",\"name\"\n0,\"row 0\"\n"));
        assert_eq!(csv.iter().filter(|b| **b == b'\n').count(), 2_001);
        let bad = write(dir.path(), "bad.jsonl", "nope");
        let err = plugins.convert("json-lines", &bad).unwrap_err();
        assert_eq!(err.code(), ErrorCode::ImportFailed);
    }
}
