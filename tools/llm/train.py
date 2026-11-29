# LoRA fine-tune of a Qwen3 model on chat rows (the loss is on the assistant's answer only), then merge it into
# a full model in <out>/merged (and the adapter alone in <out>/adapter). Uses CUDA when there is a GPU.
#   python train.py <model_dir> <train.jsonl> <out_dir> [--epochs 1] [--batch 4] [--bench N]
import argparse, json, math, os, random, time
import torch
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer

ap = argparse.ArgumentParser()
ap.add_argument("model"); ap.add_argument("data"); ap.add_argument("out")
ap.add_argument("--epochs", type=float, default=1.0)
ap.add_argument("--max", type=int, default=0, help="use only the first N rows")
ap.add_argument("--lr", type=float, default=2e-4)
ap.add_argument("--rank", type=int, default=16)
ap.add_argument("--batch", type=int, default=4)
ap.add_argument("--threads", type=int, default=0, help="CPU threads (CPU training only)")
ap.add_argument("--bench", type=int, default=0, help="time N steps and stop")
a = ap.parse_args()
dev = "cuda" if torch.cuda.is_available() else "cpu"
if a.threads:
    torch.set_num_threads(a.threads)
torch.manual_seed(0)

tok = AutoTokenizer.from_pretrained(a.model)
rows = [json.loads(l) for l in open(a.data, encoding="utf-8")]
if a.max:
    rows = rows[:a.max]


def encode(r):
    msgs = r["messages"]
    prompt = tok.apply_chat_template(msgs[:-1], tokenize=False, add_generation_prompt=True, enable_thinking=False)
    full = tok.apply_chat_template(msgs, tokenize=False, enable_thinking=False)
    assert full.startswith(prompt), "chat template: the answer must extend the prompt"
    p = tok(prompt, add_special_tokens=False)["input_ids"]
    f = tok(full, add_special_tokens=False)["input_ids"]
    return f, [-100] * len(p) + f[len(p):]


data = [encode(r) for r in rows]
print(f"{dev}: {len(data)} rows, tokens avg {sum(len(d[0]) for d in data) / len(data):.0f}, max {max(len(d[0]) for d in data)}", flush=True)

model = AutoModelForCausalLM.from_pretrained(a.model, dtype=torch.bfloat16).to(dev)
cfg = LoraConfig(r=a.rank, lora_alpha=2 * a.rank, lora_dropout=0.05, task_type="CAUSAL_LM",
                 target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"])
model = get_peft_model(model, cfg)
for p in model.parameters():
    if p.requires_grad:
        p.data = p.data.float()            # LoRA weights in fp32, the frozen base in bf16
model.print_trainable_parameters()

params = [p for p in model.parameters() if p.requires_grad]
opt = torch.optim.AdamW(params, lr=a.lr, weight_decay=0.0)
steps = a.bench or math.ceil(len(data) * a.epochs / a.batch)
warm = max(1, steps // 20)
sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1, (s + 1) / warm) * 0.5 * (1 + math.cos(math.pi * min(1, s / steps))))
order, rng = [], random.Random(0)
model.train()
t0 = time.time()
for step in range(steps):
    if len(order) < a.batch:
        order += rng.sample(range(len(data)), len(data))
    batch = [data[order.pop()] for _ in range(a.batch)]
    n = max(len(x) for x, _ in batch)
    ids = torch.tensor([x + [tok.pad_token_id] * (n - len(x)) for x, _ in batch], device=dev)
    lab = torch.tensor([y + [-100] * (n - len(y)) for _, y in batch], device=dev)
    att = torch.tensor([[1] * len(x) + [0] * (n - len(x)) for x, _ in batch], device=dev)
    with torch.autocast(dev, dtype=torch.bfloat16):
        loss = model(input_ids=ids, attention_mask=att, labels=lab).loss
    loss.backward()
    torch.nn.utils.clip_grad_norm_(params, 1.0)
    opt.step(); sched.step(); opt.zero_grad()
    el = time.time() - t0
    if step % 10 == 0 or step == steps - 1:
        print(f"step {step + 1}/{steps} loss {loss.item():.4f} {el / (step + 1):.2f} s/step, "
              f"eta {el / (step + 1) * (steps - step - 1) / 60:.0f} min", flush=True)
if a.bench:
    raise SystemExit
model.save_pretrained(os.path.join(a.out, "adapter"))
merged = model.merge_and_unload().to(torch.bfloat16)
merged.save_pretrained(os.path.join(a.out, "merged"), safe_serialization=True)
tok.save_pretrained(os.path.join(a.out, "merged"))
print("saved", a.out, f"{(time.time() - t0) / 60:.1f} min", flush=True)
