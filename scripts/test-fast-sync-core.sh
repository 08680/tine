#!/usr/bin/env bash
# Test the actual portable native modules without linking the Tauri GUI.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
# Cargo/TOML needs native absolute paths on Git Bash (not /d/a/...).
if command -v cygpath >/dev/null 2>&1; then
  root="$(cygpath -m "$root")"
  work="$(cygpath -m "$work")"
fi
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/src"
cat > "$work/Cargo.toml" <<TOML
[package]
name = "tine-fast-sync-harness"
version = "0.1.0"
edition = "2021"
[dependencies]
tine-store = {path = "$root/crates/tine-store", features=["test-faults"]}
serde = {version = "1", features=["derive"]}
serde_json = "1"
sha2 = "0.10"
[target.'cfg(not(target_os = "windows"))'.dependencies]
reqwest = {version="0.13", default-features=false, features=["rustls-no-provider","system-proxy"]}
rustls = {version="0.23", default-features=false, features=["ring"]}
[target.'cfg(target_os = "windows")'.dependencies]
reqwest = {version="0.13", default-features=false, features=["native-tls","system-proxy"]}
[dev-dependencies]
tempfile = "3"
[patch.crates-io]
cap-primitives = {path="$root/vendor/cap-primitives-4.0.2"}
TOML
cat > "$work/src/lib.rs" <<RUST
#[path="$root/src-tauri/src/fast_sync/protocol.rs"]
mod protocol;
#[path="$root/src-tauri/src/fast_sync/storage.rs"]
mod storage;
#[path="$root/src-tauri/src/fast_sync/transport.rs"]
mod transport;
RUST
cp "$root/Cargo.lock" "$work/Cargo.lock"
CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$root/target}" cargo test --manifest-path "$work/Cargo.toml" "$@"
