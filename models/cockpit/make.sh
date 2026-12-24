#!/bin/sh
# Rebuilds models/cockpit.bin: shapes in Blender, then light in Rust.
#   PYTHON=path/to/python models/cockpit/make.sh [rays]
set -e
cd "$(dirname "$0")/../.."
"${PYTHON:-python3}" models/cockpit/build.py | grep -v '^$'
cargo build --quiet --release --manifest-path models/bake/Cargo.toml
models/bake/target/release/bake "${1:-640}"
