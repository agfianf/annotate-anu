#!/usr/bin/env bash
# Writes apps/pylock.gpu.toml: PyTorch and its CUDA libraries as the uv.lock of apps/api-inference and apps/model-server name them. apps/gpu.Dockerfile installs this file first, in one layer of several GB that both images share.
#
#   tools/gpu-lock.sh           write it, after a change of torch or torchvision
#   tools/gpu-lock.sh --check   fail when the two apps or the file name different versions. The images still work then, but each holds a second copy
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

file=apps/pylock.gpu.toml
# Small and often updated. They go into the layer of each app instead, so that an update does not touch the big one
small=(filelock fsspec jinja2 markupsafe numpy pillow setuptools typing-extensions)

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

for app in api-inference model-server; do
  uv export --quiet --frozen --project "apps/$app" --only-group gpu --format pylock.toml --no-header "${small[@]/#/--no-emit-package=}" --output-file "$work/pylock.$app.toml" >/dev/null
done

versions() { grep -E '^(name|version) = ' "$1"; }

if ! diff <(versions "$work/pylock.api-inference.toml") <(versions "$work/pylock.model-server.toml"); then
  echo "The two GPU apps lock different versions (< api-inference, > model-server), so their images cannot share PyTorch. Bring them together with: uv lock --upgrade-package <name>" >&2
  exit 1
fi

if [[ ${1:-} == --check ]]; then
  diff <(versions "$file") <(versions "$work/pylock.api-inference.toml") || { echo "$file is out of date. Run: make gpu-lock" >&2; exit 1; }
else
  cp "$work/pylock.api-inference.toml" "$file"
  chmod 644 "$file"
  echo "✓ $file"
fi
