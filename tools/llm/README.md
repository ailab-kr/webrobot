# Classroom LLM: benchmark and LoRA

Tools for a small local model on a classroom server (for example an [aiboot](https://github.com/ailab-kr/aiboot)
llama-server) that helps students in two ways:

- **Robi explains an error.** The student's program and its traceback go in; a short hint in a child's words comes
  out (the cause and where to look, not the fixed program).
- **A request becomes a program.** "Move the box at (14.1, 14.1) to (14.1, -14.1)" becomes a `so101.py` program.

| file | what it does |
|---|---|
| [`cases.py`](cases.py) | the test set: 10 student errors, 10 robot tasks, each task with a checker and a reference program |
| [`mock/so101.py`](mock/so101.py) | grading arm: the real `ik()`/`fk()` and joint limits, a tiny world with one cube, no waiting |
| [`bench.py`](bench.py) | asks a model (llama-server or transformers), runs each program on the mock arm, scores the answers |
| [`gen_data.py`](gen_data.py) | training data: programs that pass their checkers, and explanations of real tracebacks from mutated programs |
| [`train.py`](train.py) | LoRA on the answer tokens, merged into a full model |
| [`run_gpu.sh`](run_gpu.sh) | the whole run on a CUDA machine: venv, models, data, baseline, training, evaluation, summary |

```sh
python tools/llm/bench.py refs        # every reference program passes, every error case raises its error
sh tools/llm/run_gpu.sh               # on a GPU machine (everything under ~/dev/lora-lab)
```

The training data never reuses a test case's coordinates or counts, so the test measures new requests of the
kinds it was trained on. The checkers judge what the arm did (the cube's final place, the points the tip visited),
not how the program looks. The cube grasp is simplified: jaws open above the cube, down to the table, closed.

**Generated programs are run.** `bench.py` refuses programs that use `os`, `subprocess`, `open`, `eval` or `exec`,
runs them in a temporary folder with a time limit, and only against the mock arm. Use it with local models.
