#!/bin/sh
# Downloads the two models (1.1 GB, both Apache 2.0) into data/models and checks them.
set -eu
cd "$(dirname "$0")/.."
mkdir -p data/models/qwen2.5-1.5b data/models/all-MiniLM-L6-v2/onnx
cd data/models
site=https://huggingface.co
for f in config.json tokenizer.json tokenizer_config.json onnx/model_quantized.onnx; do
  [ -f "all-MiniLM-L6-v2/$f" ] || curl -fL --retry 5 -o "all-MiniLM-L6-v2/$f" "$site/Xenova/all-MiniLM-L6-v2/resolve/main/$f"
done
g=qwen2.5-1.5b/qwen2.5-1.5b-instruct-q4_k_m.gguf
[ -f "$g" ] || { curl -fL --retry 5 -C - -o "$g.part" "$site/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/${g#*/}" && mv "$g.part" "$g"; }
sha256sum -c - <<'SUMS'
6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e  qwen2.5-1.5b/qwen2.5-1.5b-instruct-q4_k_m.gguf
afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1  all-MiniLM-L6-v2/onnx/model_quantized.onnx
SUMS
