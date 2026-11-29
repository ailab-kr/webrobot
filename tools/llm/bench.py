# Classroom-LLM benchmark for WebRobot: explain student errors, write robot programs (graded on a mock arm).
#   python bench.py refs                          check that every reference program passes its checker
#   python bench.py run <name> <gguf> [variants]  start llama-server with that model and run everything
#   python bench.py hf <name> <model_dir> [variants]  the same with transformers (a GPU box without llama.cpp)
#   python bench.py summary result-*.json         a table of the results
# Variants: api (the API in the prompt), api+ex (and one example), api+ex+think, short (a short prompt, for a
# fine-tuned model; also makes the explanations use the short prompt).
import json, os, re, subprocess, sys, tempfile, time, urllib.request
from cases import ERRORS, TASKS

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
MOCK = os.path.join(HERE, "mock")
LLAMA = os.environ.get("LLAMA_SERVER")
PORT = 8080

API = """API (이것만 쓸 것):
from so101 import Arm
with Arm() as arm:                     # 힘을 켜고 시작, 블록이 끝나면 처음 자세로 돌아가 힘을 끈다
    arm.go(x, y, z, pitch=90, seconds=1.0, gripper=None)   # 집게 끝을 (x, y, z) cm로. pitch: 90 = 앞을 봄, 180 = 바닥을 봄
    arm.gripper(opening)               # 집게: 0 = 닫힘, 40 = 활짝 열림
    arm.move_to({"shoulder_pan": 30})  # 관절을 각도(도)로: shoulder_pan(+ 왼쪽), shoulder_lift, elbow_flex, wrist_flex, wrist_roll, gripper
좌표: x 앞, y 왼쪽, z 위 (cm). 로봇 받침 중심이 (0, 0). 상자(2.4 cm)는 바닥에 놓여 있다.
바닥의 물체를 잡을 때는 집게를 아래로 향하게(pitch=180) 하고 z=1까지 내려간다. 들고 옮길 때는 z=6 이상으로 든다."""

EXAMPLE = """예시 (요청: "(18, -8)의 상자를 (22, 8)로 옮겨 줘"):
```python
from so101 import Arm
CUBE, PLACE = (18, -8), (22, 8)
with Arm() as arm:
    arm.go(*CUBE, 6, 180, gripper=40)   # 1. 물체 위로, 집게를 연 채로
    arm.go(*CUBE, 1, 180)               # 2. 내려가기
    arm.gripper(0)                      # 3. 잡기
    arm.go(*CUBE, 6, 180)               # 4. 들어 올리기
    arm.go(*PLACE, 6, 180)              # 5. 옮기기
    arm.go(*PLACE, 1.5, 180)            # 6. 내려놓기
    arm.gripper(40)                     # 7. 놓기
    arm.go(*PLACE, 6, 180)              # 8. 빠져나오기
```"""

CODE_SYS = "너는 SO-101 로봇 팔의 Python 코드를 만드는 도우미야. 요청을 실행하는 코드를 ```python 블록 하나로만 답해(설명 없이).\n" + API
EXPLAIN_SYS = ("너는 초등학생에게 로봇 코딩을 가르치는 친절한 로봇 선생님 '로비'야. 학생의 Python 코드와 오류 메시지를 보고, "
               "무엇이 잘못됐는지와 어디를 보면 되는지 초등학생 말투로 3문장 이내로 알려 줘. 고친 코드를 통째로 쓰지 말고 힌트만 줘. "
               "코드 블록은 쓰지 마.\n로봇 라이브러리 설명:\n" + API)

# Short prompts for a fine-tuned model: it learned the API from its training data.
CODE_SYS_SHORT = "너는 SO-101 로봇 팔 코드 도우미야. 요청을 실행하는 Python 코드를 ```python 블록 하나로만 답해."
EXPLAIN_SYS_SHORT = "너는 초등학생에게 로봇 코딩을 가르치는 로봇 선생님 '로비'야. 학생 코드와 오류를 보고 원인과 볼 곳을 3문장 이내의 힌트로 알려 줘."

BANNED =re.compile(r"\b(import\s+(os|subprocess|shutil|socket|ctypes)|__import__|open\s*\(|eval\s*\(|exec\s*\()")


def run_program(src, cube=(14.1, 14.1)):
    """Run a program against the mock arm. Returns (world or None, stderr)."""
    if BANNED.search(src):
        return None, "refused: the program uses os/subprocess/open/eval"
    with tempfile.TemporaryDirectory() as d:
        prog, out = os.path.join(d, "prog.py"), os.path.join(d, "world.json")
        with open(prog, "w", encoding="utf-8") as f:
            f.write(src)
        env = {**os.environ, "PYTHONPATH": MOCK, "SO101_REAL": os.path.join(REPO, "guest", "lessons", "so101.py"),
               "BENCH_OUT": out, "BENCH_CUBE": json.dumps(list(cube)), "PYTHONIOENCODING": "utf-8"}
        try:
            p = subprocess.run([sys.executable, prog], cwd=d, env=env, capture_output=True, text=True, timeout=20,
                               encoding="utf-8")
        except subprocess.TimeoutExpired:
            return None, "timeout"
        err = p.stderr.replace(prog, "lesson.py").replace(d, ".")
        world = json.load(open(out)) if os.path.exists(out) else None
        return (world if p.returncode == 0 else None), err


HF = None      # (tokenizer, model) when run with transformers


def ask_hf(system, user, think, max_tokens):
    import torch
    tok, model = HF
    msgs = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    ids = tok.apply_chat_template(msgs, add_generation_prompt=True, enable_thinking=think, return_tensors="pt",
                                  return_dict=True).to(model.device)
    torch.manual_seed(1)
    t = time.time()
    with torch.no_grad():
        out = model.generate(**ids, max_new_tokens=3000 if think else max_tokens, do_sample=True, temperature=0.2,
                             top_p=0.95, pad_token_id=tok.eos_token_id)
    new = out[0][ids["input_ids"].shape[1]:]
    text = re.sub(r"<think>.*?</think>", "", tok.decode(new, skip_special_tokens=True), flags=re.S).strip()
    sec = time.time() - t
    return text, sec, len(new) / sec


def ask(system, user, think=False, max_tokens=700):
    if HF:
        return ask_hf(system, user, think, max_tokens)
    body = {"model": "m", "temperature": 0.2, "max_tokens": 3000 if think else max_tokens, "seed": 1,
            "chat_template_kwargs": {"enable_thinking": think},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}/v1/chat/completions", json.dumps(body).encode(),
                                 {"Content-Type": "application/json"})
    t = time.time()
    r = json.load(urllib.request.urlopen(req, timeout=600))
    text = r["choices"][0]["message"]["content"] or ""
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
    return text, time.time() - t, r.get("timings", {}).get("predicted_per_second", 0)


def code_of(text):
    m = re.search(r"```(?:python|py)?\s*\n(.*?)```", text, re.S)
    return m.group(1) if m else text


def score_explain(text, words, leak):
    sentences = [s for s in re.split(r"(?<=[.!?요])\s+", text.strip()) if s]
    hangul = sum("가" <= ch <= "힣" for ch in text)
    return {"cause": any(w.lower() in text.lower() for w in words),
            "short": len(sentences) <= 4 and len(text) <= 320 and hangul >= len(text) * 0.3,
            "no_code": "```" not in text and not (leak and leak in text)}


def refs():
    for tid, _, cube, check, src in TASKS:
        world, err = run_program(src, cube)
        print(tid, "OK" if world and check(world)[0] else f"FAIL {check(world) if world else err[-300:]}", world and world["notes"])
    for eid, src, *_ in ERRORS:
        _, err = run_program(src)
        print(eid, "|", err.strip().splitlines()[-1] if err.strip() else "NO ERROR")


def start(gguf):
    p = subprocess.Popen([LLAMA, "-m", gguf, "--host", "127.0.0.1", "--port", str(PORT), "-ngl", "99", "-c", "8192"],
                         stdout=subprocess.DEVNULL, stderr=open(os.path.join(HERE, "llama.log"), "w"))
    for _ in range(300):
        try:
            if urllib.request.urlopen(f"http://127.0.0.1:{PORT}/health", timeout=2).status == 200:
                return p
        except Exception:
            pass
        time.sleep(1)
    p.kill()
    raise SystemExit("llama-server did not start")


def run(name, gguf, variants):
    p = start(gguf) if not HF else None
    res = {"model": name, "explain": [], "code": []}
    try:
        esys = EXPLAIN_SYS_SHORT if "short" in variants else EXPLAIN_SYS
        for eid, src, words, leak in ERRORS:
            _, err = run_program(src)
            text, sec, tps = ask(esys, f"코드:\n{src}\n오류:\n{err.strip()}")
            res["explain"].append({"id": eid, "text": text, "sec": round(sec, 1), "tps": round(tps, 1), **score_explain(text, words, leak)})
            print(name, "explain", eid, res["explain"][-1]["cause"], round(sec, 1), flush=True)
        for v in variants:
            system = CODE_SYS_SHORT if v == "short" else CODE_SYS + ("\n\n" + EXAMPLE if "ex" in v else "")
            for tid, req, cube, check, _ in TASKS:
                text, sec, tps = ask(system, req, think="think" in v)
                src = code_of(text)
                world, err = run_program(src, cube)
                ok, why = check(world) if world else (False, (err.strip().splitlines() or ["no output"])[-1][:200])
                res["code"].append({"variant": v, "id": tid, "ok": ok, "why": why, "notes": world["notes"] if world else [],
                                    "src": src, "sec": round(sec, 1), "tps": round(tps, 1)})
                print(name, v, tid, ok, why, round(sec, 1), flush=True)
    finally:
        if p:
            p.kill()
            p.wait()
    with open(os.path.join(os.environ.get("BENCH_RESULTS", HERE), f"result-{name}.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=1)


def summary(paths):
    import collections
    for path in paths:
        r = json.load(open(path, encoding="utf-8"))
        e = r["explain"]
        all3 = sum(x["cause"] and x["short"] and x["no_code"] for x in e)
        line = f"{r['model']:16s} explain cause {sum(x['cause'] for x in e)}/10, all three {all3}/10"
        by = collections.defaultdict(list)
        for c in r["code"]:
            by[c["variant"]].append(c["ok"])
        print(line + "".join(f" | code {v} {sum(o)}/{len(o)}" for v, o in by.items()))


if __name__ == "__main__":
    if sys.argv[1] == "refs":
        refs()
    elif sys.argv[1] == "summary":
        summary(sys.argv[2:])
    elif sys.argv[1] == "hf":
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer
        HF = (AutoTokenizer.from_pretrained(sys.argv[3]),
              AutoModelForCausalLM.from_pretrained(sys.argv[3], dtype=torch.bfloat16).to("cuda" if torch.cuda.is_available() else "cpu").eval())
        run(sys.argv[2], None, (sys.argv[4] if len(sys.argv) > 4 else "api,api+ex").split(","))
    else:
        run(sys.argv[2], sys.argv[3], (sys.argv[4] if len(sys.argv) > 4 else "api,api+ex").split(","))
