// JOB programs (web/job.mjs): kinematics, the pre-run check, compiling, sharing codes, the Python it becomes,
// and the glossary's links. node --test test/job.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as J from "../web/job.mjs";
import { EXAMPLES } from "../web/job-examples.mjs";
import { TERMS, CATS, termsOfUnit } from "../web/words.mjs";

const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

test("ik and fk agree, like so101.py", () => {
  for (const [x, y, z, p] of [[20, 5, 10, 180], [25, -10, 18, 90], [14, 14, 1, 180], [17, 2, 30, 90]]) {
    const q = J.ik(x, y, z, p);
    assert.ok(q, `reachable ${x},${y},${z}`);
    const t = J.fk([...q, 0, 0]);
    assert.ok(near(t.x, x, 1e-6) && near(t.y, y, 1e-6) && near(t.z, z, 1e-6) && near(t.pitch, p, 1e-6));
  }
  assert.equal(J.ik(80, 0, 10, 90), null, "out of reach");
});

test("the examples pass the check and their missions' points are reachable", () => {
  for (const [m, make] of Object.entries(EXAMPLES)) {
    const r = J.check(make());
    assert.deepEqual(r.errors, [], `${m}: ${JSON.stringify(r.errors)}`);
    assert.ok(r.total > 3 && r.realTotal > r.total, m);
  }
});

test("a move keeps the gripper: only GRIP changes it", () => {
  const p = EXAMPLES.pick();
  const c = J.compile(p);
  const afterClose = c.segs.filter((s) => s.k > 3 && s.k < 7);    // lift, carry, lower: closed throughout
  assert.ok(afterClose.every((s) => s.to[5] === J.CLOSED && s.from[5] === J.CLOSED));
});

test("MOVL keeps the tip on a straight line", () => {
  const p = EXAMPLES.pick(), c = J.compile(p);
  const seg = c.segs.find((s) => s.op === "MOVL");
  for (let i = 1; i < 10; i++) {
    const t = J.fk(J.sample(seg, i / 10));
    const { a, b } = seg, ab = [b.x - a.x, b.y - a.y, b.z - a.z], ap = [t.x - a.x, t.y - a.y, t.z - a.z];
    const len = Math.hypot(...ab), cross = [ab[1] * ap[2] - ab[2] * ap[1], ab[2] * ap[0] - ab[0] * ap[2], ab[0] * ap[1] - ab[1] * ap[0]];
    assert.ok(Math.hypot(...cross) / len < 1e-6, "on the line");
  }
});

test("the check finds what would hurt the arm or the table", () => {
  const p = EXAMPLES.pick();
  const errs = (q) => J.check(q).errors.map((e) => e.msg).join(" | ");
  assert.match(errs({ ...p, steps: [{ op: "MOVL", p: "접근A", t: 1 }, ...p.steps] }), /첫 이동은 MOVJ/);
  assert.match(errs({ ...p, steps: [...p.steps, { op: "MOVJ", p: "없는점", t: 1 }] }), /없는점가 없어요/);
  assert.match(errs({ ...p, steps: p.steps.map((s) => (s.op === "MOVJ" ? { ...s, t: 0.1 } : s)) }), /너무 빨라요/);
  const low = { ...p, points: [...p.points, { name: "바닥", q: [...J.ik(20, 0, 3, 180), 0, 40] }], steps: [...p.steps, { op: "MOVJ", p: "바닥", t: 1 }] };
  low.points.at(-1).q[1] += 25;                                    // lean the shoulder forward: through the table
  assert.match(errs(low), /책상/);
  assert.match(errs({ ...p, points: p.points.map((x, i) => (i ? x : { ...x, q: [150, ...x.q.slice(1)] })) }), /허용 범위/);
  assert.match(errs({ ...p, steps: [] }), /비어 있어요/);
});

test("codes round-trip, survive a link around them, and reject damage", async () => {
  const p = { ...EXAMPLES.pick(), team: "3팀", title: "로보캅" };
  const code = await J.encode(p);
  assert.match(code, /^WR1\.[A-Za-z0-9_-]+$/);
  assert.ok(code.length < 600, `short enough to paste (${code.length})`);
  assert.deepEqual(await J.decode(`https://example.org/station.html#job=${code}`), J.sanitize(p));
  await assert.rejects(J.decode("hello"), /제출 코드를 찾지 못했어요/);
  await assert.rejects(J.decode(code.slice(0, 40)), /잘렸거나/);
});

test("sanitize keeps a program inside its limits", () => {
  const p = J.sanitize({ team: "x".repeat(40), cycles: 99, points: [{ name: "1bad", q: [0, 0, 0, 0, 0, 0] }, { name: "ok", q: [1e9, 0, 0, 0, 0, 0] }], steps: [{ op: "RM -RF" }, { op: "WAIT", t: 1e6 }] });
  assert.equal(p.team.length, 16); assert.equal(p.cycles, J.MAX.cycles);
  assert.deepEqual(p.points.map((x) => x.name), ["ok"]); assert.ok(p.points[0].q[0] <= 140);
  assert.deepEqual(p.steps, [{ op: "WAIT", t: 10 }]);
});

test("the Python names points safely and leaves the gripper to GRIP", () => {
  const py = J.toPython({ ...EXAMPLES.pick(), points: [{ name: "if", q: [0, 0, 0, 60, 0, 40] }], steps: [{ op: "MOVJ", p: "if", t: 1 }] });
  assert.match(py, /P = \{\n    "if": \{"shoulder_pan": 0\.0, .*"wrist_roll": 0\.0\},\n\}/);
  assert.match(py, /arm\.movj\(P\["if"\], 1\)/);
  assert.doesNotMatch(py, /"gripper"/);
});

test("glossary: every term complete, links resolve, every unit has terms", () => {
  const ids = new Set(TERMS.map((t) => t.id)), cats = new Set(CATS.map(([k]) => k));
  assert.equal(ids.size, TERMS.length, "unique ids");
  for (const t of TERMS) {
    assert.ok(t.ko && t.en && t.def && t.here && cats.has(t.cat) && t.units.length, t.id);
    for (const r of t.rel ?? []) assert.ok(ids.has(r), `${t.id} -> ${r}`);
  }
  for (let u = 1; u <= 10; u++) assert.ok(termsOfUnit(u).length > 0, `unit ${u}`);
});
