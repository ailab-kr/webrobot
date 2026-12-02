// The student's files, kept in this browser (localStorage), and copied into the guest (~/ws) before each run.
//   lessons/<file>  the lessons and their helper so101.py: the originals come from guest/lessons; an edit is kept
//                   until "원래대로" (reset)
//   my/<file>       the student's own files: new, rename, delete, upload, download
// The guest runs a file from ~/ws/<dir>, with ~/ws/lessons on PYTHONPATH, so any file can `from so101 import Arm`.
import { LESSONS } from "./lessons.mjs";

const KEY = "webrobot.ws.v1";
export const HELPERS = { "so101.py": "로봇 도우미 라이브러리", "gpu.py": "GPU 도우미 라이브러리", "policy.py": "학습한 정책 실행 도우미", "jobkit.py": "JOB 프로그램 실행 도우미 (로봇 스테이션)" };
export const LESSON_FILES = [...Object.keys(HELPERS), ...LESSONS.map((l) => l.file)];
const STARTER = `# 나만의 프로그램: 레슨에서 배운 것을 조합해 보세요.
# 실행: F5 또는 Ctrl+Enter, 정지: Shift+F5
from so101 import Arm

with Arm() as arm:
    print("지금 자세:", {k: round(v, 1) for k, v in arm.read().items()})
    arm.move_to({"shoulder_pan": 30, "elbow_flex": -40}, seconds=1.5)
    arm.go(28, 0, 15, seconds=1.5)      # 끝점을 (x=28, y=0, z=15) cm로
`;
const NAME = /^[A-Za-z0-9_\-][A-Za-z0-9_.\-]{0,60}$/;

export class Workspace {
  constructor(base) {
    this.base = base;                       // URL of guest/ on this site
    this.original = {};                     // lessons/<file> -> text
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
    this.edits = saved.edits || {};
    this.mine = saved.mine || { "my/hello.py": STARTER };
    this.openTabs = saved.open || [];
    this.active = saved.active || null;
    this.synced = {};                       // path -> text last copied into the guest
  }
  async load() {
    await Promise.all(LESSON_FILES.map(async (f) => {
      this.original[`lessons/${f}`] = await (await fetch(new URL(`lessons/${f}`, this.base))).text();
    }));
    // edits made before the file explorer existed (one key per lesson)
    for (const f of LESSON_FILES) {
      const old = localStorage.getItem(`webrobot.code.${f}`);
      if (old != null) { if (old !== this.original[`lessons/${f}`]) this.edits[`lessons/${f}`] = old; localStorage.removeItem(`webrobot.code.${f}`); }
    }
    this.openTabs = this.openTabs.filter((p) => this.exists(p));
    if (this.active && !this.exists(this.active)) this.active = null;
  }
  save() {
    try { localStorage.setItem(KEY, JSON.stringify({ edits: this.edits, mine: this.mine, open: this.openTabs, active: this.active })); }
    catch (e) { console.warn("workspace not saved:", e); }
  }

  isLesson(p) { return p.startsWith("lessons/"); }
  exists(p) { return p in this.original || p in this.mine; }
  read(p) { return this.isLesson(p) ? (this.edits[p] ?? this.original[p]) : this.mine[p]; }
  edited(p) { return this.isLesson(p) && p in this.edits; }
  write(p, text) {
    if (this.isLesson(p)) { if (text === this.original[p]) delete this.edits[p]; else this.edits[p] = text; }
    else this.mine[p] = text;
    this.save();
  }
  reset(p) { delete this.edits[p]; this.save(); }
  lessons() { return LESSON_FILES.map((f) => `lessons/${f}`); }
  myFiles() { return Object.keys(this.mine).sort(); }

  checkName(name) {
    if (!NAME.test(name)) return "이름에는 영문, 숫자, _ - . 만 쓸 수 있습니다 (예: my_robot.py)";
    if (`my/${name}` in this.mine) return "같은 이름의 파일이 있습니다";
    return null;
  }
  create(name, text = "") { const p = `my/${name}`; this.mine[p] = text; this.save(); return p; }
  rename(from, name) {
    const to = `my/${name}`;
    this.mine[to] = this.mine[from]; delete this.mine[from];
    this.openTabs = this.openTabs.map((p) => (p === from ? to : p));
    if (this.active === from) this.active = to;
    delete this.synced[from];
    this.save(); return to;
  }
  remove(p) {
    delete this.mine[p]; delete this.synced[p];
    this.openTabs = this.openTabs.filter((t) => t !== p);
    if (this.active === p) this.active = this.openTabs.at(-1) ?? null;
    this.removed = [...(this.removed || []), p];
    this.save();
  }

  /** A shell script that brings ~/ws up to date with this workspace (only what changed since the last sync).
   *  An unedited lesson is copied from /work/lessons (the guest already has the originals there); only edits and
   *  the student's own files travel in the script, which must stay under unkernel's 64 KB command limit. */
  syncScript() {
    const enc = (s) => btoa(Array.from(new TextEncoder().encode(s), (b) => String.fromCharCode(b)).join(""));
    const lines = ["mkdir -p ~/ws/lessons ~/ws/my"];
    for (const p of [...this.lessons(), ...this.myFiles()]) {
      const text = this.read(p);
      if (this.synced[p] === text) continue;
      if (this.isLesson(p) && text === this.original[p]) lines.push(`cp /work/${p} ~/ws/${p}`);
      else lines.push(`printf %s '${enc(text)}' | base64 -d > ~/ws/${p}`);
    }
    for (const p of this.removed || []) lines.push(`rm -f ~/ws/${p}`);
    return lines.join(" && ");
  }
  markSynced() {
    for (const p of [...this.lessons(), ...this.myFiles()]) this.synced[p] = this.read(p);
    this.removed = [];
  }
}
