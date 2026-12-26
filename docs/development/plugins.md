# Plugins

A plugin adds a file type to the import. It is one WebAssembly file that converts the bytes of a file to CSV text.
ADR-014 gives the reasons. `plugins/connectors/json-lines` is a complete example in Rust.

## Install a plugin

1. Open the Home page of Datara.
2. Select **Install plugin** in the Plugins card.
3. Select the `.wasm` file.

Datara reads JSON files itself. If a plugin has the same extension, for example `jsonl`, Datara uses the plugin.

Datara checks the file and copies it to `plugins/<id>.wasm` in its data folder.
A plugin with the same id replaces the installed one.

Caution: Install plugins only from a source that you trust. A plugin cannot use your computer, but it can return wrong data.

## Interface (ABI 1)

The module exports one memory and three functions.

| Export | Type | Function |
| --- | --- | --- |
| `memory` | memory | The memory of the plugin. |
| `describe` | `() -> i64` | Returns the manifest as JSON text. |
| `alloc` | `(len: i32) -> i32` | Returns the address of `len` free bytes. Datara writes the file there. |
| `convert` | `(address: i32, len: i32) -> i64` | Returns the CSV text, or `0` if the file is not valid. |

An `i64` result holds an address in the high 32 bits and a length in the low 32 bits.

The CSV text is UTF-8, uses commas and has a header. Datara finds the column types as it does for a CSV file.

The manifest is a JSON object:

```json
{ "abi": 1, "id": "json-lines", "name": "JSON Lines", "version": "1.0.0", "extensions": ["jsonl", "ndjson"] }
```

- `id`: 1 to 50 lowercase letters, digits or hyphens.
- `name`: a maximum of 80 characters. `version`: a maximum of 30 characters.
- `extensions`: 1 to 10 file extensions, in lowercase and without a dot. A plugin cannot take a type that Datara reads itself.

## Limits

| Limit | Value |
| --- | --- |
| Imports | None. A module with an import does not start. |
| Plugin file | 20 MB |
| Input file | 200 MB |
| Memory | 1 GB |
| Conversion | 500 000 million instructions, about 4 minutes |

The interpreter reads about 45 000 JSON Lines rows each second in a release build. For more speed, convert the file to Parquet first.

## Build the example

```powershell
rustup target add wasm32-unknown-unknown
cd plugins/connectors/json-lines
cargo build --release --target wasm32-unknown-unknown
```

The plugin is `target/wasm32-unknown-unknown/release/datara_plugin_json_lines.wasm`. Each release also has it as an asset.
