#!/bin/sh
# Roda o cargo dentro do Docker, sem instalar Rust na máquina: sh cargo.sh test
cd "$(dirname "$0")" || exit 1
SRC=$(pwd -W 2>/dev/null || pwd)
MSYS_NO_PATHCONV=1 docker run --rm -v "$SRC:/src" -v entrelinha-cargo:/usr/local/cargo/registry \
  -v entrelinha-target:/target -e CARGO_TARGET_DIR=/target -w /src rust:1-alpine \
  sh -c 'apk add -q --no-cache musl-dev cmake make perl gcc g++ && cargo "$@"' cargo "$@"
