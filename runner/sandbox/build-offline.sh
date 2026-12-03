#!/bin/sh
# Builds skillarena-js-sandbox:latest WITHOUT pulling from a registry, by
# packing this machine's own `node` binary and its shared libraries into a
# minimal root filesystem. Only for hosts that cannot reach Docker Hub; the
# normal path is `docker build -t skillarena-js-sandbox:latest runner/sandbox`.
set -eu
NODE_BIN=$(readlink -f "$(command -v node)")
ROOT=$(mktemp -d)
trap 'rm -rf "$ROOT"' EXIT
mkdir -p "$ROOT/usr/local/bin" "$ROOT/etc" "$ROOT/tmp" "$ROOT/sandbox"
cp "$NODE_BIN" "$ROOT/usr/local/bin/node"
for lib in $(ldd "$NODE_BIN" | awk '/=>/ {print $3} /ld-linux/ {print $1}'); do
  [ -f "$lib" ] || continue
  mkdir -p "$ROOT$(dirname "$lib")"
  cp -L "$lib" "$ROOT$lib"
done
printf 'root:x:0:0::/:/bin/false\nnobody:x:65534:65534::/sandbox:/bin/false\n' > "$ROOT/etc/passwd"
printf 'root:x:0:\nnogroup:x:65534:\n' > "$ROOT/etc/group"
chmod 1777 "$ROOT/tmp"
tar -C "$ROOT" -cf - . | docker import \
  -c 'ENV PATH=/usr/local/bin' -c 'WORKDIR /sandbox' -c 'USER 65534:65534' \
  -c 'CMD ["node","/sandbox/main.js"]' - skillarena-js-sandbox:latest
echo "built skillarena-js-sandbox:latest from $NODE_BIN"
