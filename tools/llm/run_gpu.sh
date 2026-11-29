#!/bin/sh
# Train and evaluate the classroom LoRA (Qwen3 0.6B and 1.7B) on a CUDA machine, all inside $WORK:
# a venv, the base models from Hugging Face, the generated training data, the fine-tuned models and the results.
#   sh tools/llm/run_gpu.sh                 # WORK=~/dev/lora-lab, TORCH=cu128, SIZES="0.6B 1.7B"
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${WORK:-$HOME/dev/lora-lab}
SIZES=${SIZES:-"0.6B 1.7B"}
mkdir -p "$WORK/results"
cd "$WORK"
export HF_HOME="$WORK/hf" HF_HUB_DISABLE_TELEMETRY=1 PYTHONIOENCODING=utf-8 BENCH_RESULTS="$WORK/results"

if [ ! -d .venv ]; then
  if command -v uv >/dev/null 2>&1; then uv venv --seed --python "${PYTHON:-python3}" .venv; else "${PYTHON:-python3}" -m venv .venv; fi
fi
PY="$WORK/.venv/bin/python"
"$PY" -c "import peft" 2>/dev/null || {
  "$PY" -m pip install -q torch --index-url "https://download.pytorch.org/whl/${TORCH:-cu128}"
  "$PY" -m pip install -q transformers peft accelerate safetensors huggingface_hub
}
"$PY" -c "import torch; print('torch', torch.__version__, 'cuda', torch.cuda.is_available())"

for s in $SIZES; do
  [ -d "models/Qwen3-$s" ] || "$PY" -c "from huggingface_hub import snapshot_download as d; d('Qwen/Qwen3-$s', local_dir='models/Qwen3-$s', allow_patterns=['*.json', '*.safetensors', '*.txt', 'merges*', 'vocab*', 'tokenizer*'])"
done

[ -f train-short.jsonl ] || SHORT=1 "$PY" "$HERE/gen_data.py" 500 500 "$WORK/train-short.jsonl"

for s in $SIZES; do
  m="models/Qwen3-$s"; out="out-$s"
  "$PY" "$HERE/bench.py" hf "base-$s" "$m" api,api+ex 2>&1 | tail -n 1
  "$PY" "$HERE/bench.py" hf "base-$s-short" "$m" short 2>&1 | tail -n 1
  [ -d "$out/merged" ] || "$PY" "$HERE/train.py" "$m" train-short.jsonl "$out" 2>&1 | grep -E "rows|trainable|step|saved"
  "$PY" "$HERE/bench.py" hf "ft-$s-short" "$out/merged" short 2>&1 | tail -n 1
  "$PY" "$HERE/bench.py" hf "ft-$s" "$out/merged" api 2>&1 | tail -n 1
done
"$PY" "$HERE/bench.py" summary results/result-*.json
du -sh "$WORK"/.venv "$WORK"/hf "$WORK"/models "$WORK"/out-* 2>/dev/null || true
