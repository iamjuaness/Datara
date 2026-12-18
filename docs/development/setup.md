# Development setup

Use native Windows. Do not mix Windows and WSL toolchains.

## Requirements

| Tool | Version |
| --- | --- |
| Windows | 10 or 11, x64 |
| Rust | Set by `rust-toolchain.toml` |
| Node.js | 22 or later (LTS) |
| pnpm | 10 (set by `packageManager` in `package.json`) |
| Visual Studio Build Tools | C++ workload (MSVC) |
| WebView2 | Runtime installed |
| Git | Any recent version |

The Rust target is `x86_64-pc-windows-msvc`.

## Verify the toolchain

Run these commands in the repo root:

```powershell
rustup show
rustc --version
cargo --version
node --version
pnpm --version
git --version
```

`rustup show` installs the pinned toolchain if it is missing.

## Install dependencies

```powershell
pnpm install --frozen-lockfile
```

## Run the app

```powershell
pnpm --filter @datara/desktop tauri dev
```

The first run compiles all Rust crates. It can take some minutes.
