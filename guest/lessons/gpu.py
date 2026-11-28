"""gpu.py: run a compute shader on the GPU from Python.

The GPU is the browser's WebGPU. unkernel gives this Linux a Vulkan device for it ("kwvk (WebGPU)"), so ordinary
Linux GPU tools work: a shader written in GLSL is compiled to SPIR-V with glslangValidator and run with gpu_run
(a small Vulkan program in the image, source in guest/tools/gpu_run.c).

    import numpy as np, gpu
    SHADER = '''
    #version 450
    layout(local_size_x = 64) in;
    layout(std430, binding = 0) buffer X { float x[]; };     // inputs first, then outputs, in order
    layout(std430, binding = 1) buffer Y { float y[]; };
    layout(push_constant) uniform P { float a; uint n; } p;  // the push values, in order
    void main() { uint i = gl_GlobalInvocationID.x; if (i < p.n) y[i] = p.a * x[i]; }
    '''
    (y,), ms = gpu.run(SHADER, groups=(n + 63) // 64, inputs=[x], outputs=[(n, np.float32)], push=[2.0, n])

Push values: Python floats become GLSL float, ints become int/uint.
"""
import hashlib
import os
import shutil
import subprocess
import tempfile

import numpy as np

CACHE = os.path.expanduser("~/.cache/webrobot-gpu")


class GPUError(RuntimeError):
    pass


why_not = ""        # after device() returned None: the reason


def device():
    """The GPU's name, or None when there is none (no WebGPU in this browser, or not in a browser at all)."""
    global why_not
    missing = [c for c in ("gpu_run", "glslangValidator") if not shutil.which(c)]
    if missing:
        why_not = "not installed: " + ", ".join(missing)
        return None
    try:
        (o,), _ = run("#version 450\nlayout(local_size_x = 1) in;\n"
                      "layout(std430, binding = 0) buffer O { uint o[]; };\nvoid main() { o[0] = 42u; }",
                      outputs=[(1, np.uint32)])
    except GPUError as e:
        why_not = str(e)
        return None
    if o[0] != 42:
        why_not = f"the test shader wrote {o[0]}, not 42"
        return None
    return _last_device


def compile_shader(glsl):
    """GLSL compute shader -> SPIR-V file (cached by content). Raises GPUError with the compiler's message."""
    os.makedirs(CACHE, exist_ok=True)
    spv = os.path.join(CACHE, hashlib.sha1(glsl.encode()).hexdigest()[:16] + ".spv")
    if os.path.exists(spv):
        return spv
    with tempfile.NamedTemporaryFile("w", suffix=".comp", dir=CACHE, delete=False) as f:
        f.write(glsl)
    try:
        r = subprocess.run(["glslangValidator", "-V", f.name, "-o", spv], capture_output=True, text=True)
        if r.returncode != 0:
            msg = "\n".join(line.replace(f.name, "shader") for line in r.stdout.splitlines() if "ERROR" in line)
            raise GPUError("shader does not compile:\n" + (msg or r.stdout))
    finally:
        os.unlink(f.name)
    return spv


_last_device = None


def run(glsl, groups=1, inputs=(), outputs=(), push=()):
    """Run the shader once: groups = workgroups (an int, or (x, y, z)).

    inputs: numpy arrays (bindings 0, 1, ...); outputs: (shape, dtype) for the buffers after them, zeroed first.
    Returns (list of output arrays, GPU milliseconds).
    """
    global _last_device
    spv = compile_shader(glsl)
    g = (groups, 1, 1) if isinstance(groups, int) else tuple(groups) + (1,) * (3 - len(groups))
    work = tempfile.mkdtemp(prefix="gpu-")
    try:
        args, outs = ["gpu_run", spv, *map(str, g)], []
        for v in push:
            args.append(f"p:{float(v)!r}" if isinstance(v, float) else f"p:{int(v)}")
        for k, a in enumerate(inputs):
            path = os.path.join(work, f"in{k}")
            np.ascontiguousarray(a).tofile(path)
            args.append(f"i:{path}")
        for k, (shape, dtype) in enumerate(outputs):
            path = os.path.join(work, f"out{k}")
            outs.append((path, shape, np.dtype(dtype)))
            args.append(f"o:{path}:{int(np.prod(shape)) * np.dtype(dtype).itemsize}")
        r = subprocess.run(args, capture_output=True, text=True)
        if r.returncode != 0 and "device lost" in r.stderr:
            # the browser lost its WebGPU device (a driver reset, say): the page makes a new one for the next program
            r = subprocess.run(args, capture_output=True, text=True)
        if r.returncode != 0:
            raise GPUError(r.stderr.strip() or f"gpu_run exited with {r.returncode}")
        info = dict(line.split(": ", 1) for line in r.stderr.splitlines() if ": " in line)
        _last_device = info.get("device")
        result = [np.fromfile(p, dtype=d).reshape(s) for p, s, d in outs]
        return result, float(info.get("gpu_ms", "nan"))
    finally:
        shutil.rmtree(work, ignore_errors=True)
