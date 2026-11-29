// Genesis arena page: connect to sim/genesis/arena/server.py, pick an experience, and show what it sends.
// The page knows nothing about drones or cars: each experience describes its own scene (shapes), controls,
// charts and camera pictures (sim/genesis/arena/common.py lists the messages), and this page draws them.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const $ = (id) => document.getElementById(id);
const DEFAULT = "ws://localhost:8770";
const KEY = "webrobot.arena.server";
const qs = new URLSearchParams(location.search);
$("server").value = qs.get("server") || localStorage.getItem(KEY) || DEFAULT;

// ---- 3D view (z up, metres) -------------------------------------------------------------------------------
const view = $("view");
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
view.append(renderer.domElement);
const scene3 = new THREE.Scene();
scene3.background = new THREE.Color("#10151d");
scene3.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 200);
camera.up.set(0, 0, 1);
camera.position.set(3, -3, 2.5);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.target.set(0, 0, 0.5);
orbit.enableDamping = true;
scene3.add(new THREE.HemisphereLight("#ffffff", "#334", 1.2));
const sun = new THREE.DirectionalLight("#ffffff", 1.6);
sun.position.set(3, -4, 8);
scene3.add(sun);
const grid = new THREE.GridHelper(20, 40, "#3a4656", "#222b36");
grid.rotation.x = Math.PI / 2;
grid.position.z = 0.001;
scene3.add(grid);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: "#1a2029", roughness: 0.95 }));
scene3.add(ground);
const world = new THREE.Group();
scene3.add(world);
const things = new Map();                 // id -> Object3D
const stl = new STLLoader();
let serverHttp = "";
const geometries = new Map();             // url -> Promise<BufferGeometry>: every arm shares one download per mesh
function meshGeometry(url) {
  if (!geometries.has(url)) geometries.set(url, stl.loadAsync(url).catch((e) => { geometries.delete(url); throw e; }));
  return geometries.get(url);
}

function resize() {
  const r = view.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  renderer.domElement.style.width = "100%"; renderer.domElement.style.height = "100%";
  camera.aspect = r.width / Math.max(1, r.height);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(view);
renderer.setAnimationLoop(() => { followStep(); orbit.update(); renderer.render(scene3, camera); });

function material(o) {
  return new THREE.MeshStandardMaterial({ color: o.color || "#9aa4b2", roughness: 0.55, metalness: 0.1,
    transparent: o.opacity != null, opacity: o.opacity ?? 1 });
}

function makeDrone(o) {
  const g = new THREE.Group(), s = o.size || 0.12, m = material(o);
  for (const a of [Math.PI / 4, -Math.PI / 4]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(s * 1.15, s * 0.09, s * 0.06), m);
    arm.rotation.z = a; g.add(arm);
  }
  g.add(new THREE.Mesh(new THREE.BoxGeometry(s * 0.32, s * 0.32, s * 0.14), m));
  const rotor = new THREE.MeshStandardMaterial({ color: "#cfd8dc", transparent: true, opacity: 0.55 });
  for (const [x, y] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const r = new THREE.Mesh(new THREE.CylinderGeometry(s * 0.22, s * 0.22, s * 0.015, 20), rotor);
    r.rotation.x = Math.PI / 2; r.position.set(x * s * 0.4, y * s * 0.4, s * 0.06); g.add(r);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(s * 0.07), new THREE.MeshStandardMaterial({ color: "#ff5252" }));
  nose.position.set(s * 0.2, 0, 0.03 * s); g.add(nose);
  return g;
}

function makeThing(o) {
  if (o.shape === "drone") return makeDrone(o);
  if (o.shape === "box") return new THREE.Mesh(new THREE.BoxGeometry(...o.size), material(o));
  if (o.shape === "sphere") return new THREE.Mesh(new THREE.SphereGeometry(o.size, 20, 14), material(o));
  if (o.shape === "cylinder") {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(o.size[0], o.size[0], o.size[1], 24), material(o));
    m.rotation.x = Math.PI / 2;
    const g = new THREE.Group(); g.add(m); return g;
  }
  if (o.shape === "stl") {                                  // a link of a URDF robot: its meshes, each with an offset
    const g = new THREE.Group();
    for (const v of o.visuals || []) {
      meshGeometry(new URL(o.base + v.mesh, serverHttp).href).then((geo) => {
        const m = new THREE.Mesh(geo, material(o));
        m.position.set(...v.xyz);
        m.rotation.set(...v.rpy, "ZYX");
        g.add(m);
      });
    }
    return g;
  }
  return new THREE.Group();
}

function place(obj, p) {
  obj.position.set(p[0], p[1], p[2]);
  obj.quaternion.set(p[4], p[5], p[6], p[3]);        // the server sends w first
}

function buildScene(msg) {
  for (const t of things.values()) world.remove(t);
  things.clear();
  for (const o of msg.objects || []) {
    const t = makeThing(o);
    if (o.static) place(t, o.static);
    t.visible = !!o.static;                              // moving things appear with their first pose
    things.set(o.id, t);
    world.add(t);
  }
  if (msg.camera) {
    camera.position.set(...msg.camera.pos);
    orbit.target.set(...msg.camera.lookat);
  }
}

// ---- side panels -------------------------------------------------------------------------------------------
let ws = null, menu = [], running = null, current = null;
const charts = new Map();                                // id -> {canvas, series: Map(name -> [[x,y]...]), dirty}
const COLORS = ["#ff7043", "#42a5f5", "#66bb6a", "#ab47bc", "#ffca28"];

function send(m) { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); }

function renderMenu() {
  $("menu").replaceChildren(...menu.map((m) => {
    const d = document.createElement("div");
    d.className = "card" + (m.name === running ? " on" : "");
    d.innerHTML = `<b></b><span class="gpu"></span><p></p>`;
    d.querySelector("b").textContent = m.title;
    d.querySelector(".gpu").textContent = m.gpu ? "GPU 추천" : "";
    d.querySelector("p").textContent = m.about;
    d.onclick = () => {
      if (starting) return;
      if (running && running !== m.name && viewers > 1 &&
          !confirm(`지금 ${viewers}명이 '${current?.title || "다른 체험"}'을(를) 함께 보고 있어요. 모두의 화면이 '${m.title}'(으)로 바뀝니다. 바꿀까요?`)) return;
      if (running === m.name) return;
      send({ type: "start", name: m.name });
      setStarting(m.title);
    };
    return d;
  }));
}

// ---- starting: a run takes 5 to 60 s to build (Genesis compiles kernels the first time) ------------------
let starting = null, startTimer = 0;
function setStarting(title) {
  starting = title ? { title, t0: performance.now() } : null;
  $("menu").classList.toggle("busy", !!starting);
  $("loading").hidden = !starting;
  clearInterval(startTimer);
  if (!starting) return;
  const tick = () => {
    const s = Math.round((performance.now() - starting.t0) / 1000);
    $("loadingText").textContent = `'${starting.title}' 준비 중… ${s}초` + (s > 15 ? " (처음 한 번은 1분쯤 걸려요: 물리 엔진이 계산 코드를 만드는 중)" : "");
  };
  tick();
  startTimer = setInterval(tick, 1000);
}

// ---- who else is watching: every page shares one run ------------------------------------------------------
let viewers = 1;
function setViewers(n) {
  viewers = n;
  $("viewers").textContent = `👥 ${n}명 함께 보는 중`;
  $("viewers").title = "이 서버의 체험은 하나뿐이고, 접속한 모두가 같은 화면을 봅니다. 누가 바꾸면 모두에게 바뀌어요.";
}

function showRunning(on) {
  $("menu").classList.toggle("compact", on);          // the menu stays: another experience is one click away
  $("running").hidden = !on;
  $("leftTitle").textContent = on ? `체험 고르기 · 지금: ${current?.title || ""}` : "체험 고르기";
}

function renderControls(list) {
  $("controls").replaceChildren(...(list || []).map((c) => {
    const d = document.createElement("div");
    d.className = "ctl" + (c.kind === "toggle" ? " toggle" : "");
    d.dataset.id = c.id;
    if (c.kind === "slider") {
      d.innerHTML = `<label><span></span><output></output></label><input type="range">`;
      const inp = d.querySelector("input"), out = d.querySelector("output");
      Object.assign(inp, { min: c.min, max: c.max, step: c.step, value: c.value });
      out.textContent = c.value;
      let timer = 0;
      inp.oninput = () => {
        out.textContent = inp.value;
        clearTimeout(timer); timer = setTimeout(() => send({ type: "control", id: c.id, value: Number(inp.value) }), 60);
      };
      inp.onchange = () => inp.blur();
    } else if (c.kind === "select") {
      d.innerHTML = `<label><span></span></label><select></select>`;
      const sel = d.querySelector("select");
      for (const [v, t] of c.options) sel.add(new Option(t, v));
      sel.value = c.value;
      // blur after a choice: a focused select would take the arrow keys meant for driving
      sel.onchange = () => { send({ type: "control", id: c.id, value: sel.value }); sel.blur(); };
    } else if (c.kind === "toggle") {
      d.innerHTML = `<label><input type="checkbox"> <span></span></label>`;
      const cb = d.querySelector("input");
      cb.checked = !!c.value;
      cb.onchange = () => { send({ type: "control", id: c.id, value: cb.checked }); cb.blur(); };
    } else {
      d.innerHTML = `<button></button>`;
      const b = d.querySelector("button");
      b.textContent = c.label;
      b.onclick = () => { send({ type: "control", id: c.id, value: true }); b.blur(); };
    }
    const span = d.querySelector("label span");
    if (span) span.textContent = c.label;
    return d;
  }));
}

function setControlValues(values) {
  for (const [id, v] of Object.entries(values)) {
    const d = $("controls").querySelector(`[data-id="${id}"]`);
    const inp = d?.querySelector("input,select");
    if (!inp) continue;
    if (inp.type === "checkbox") inp.checked = !!v; else inp.value = v;
    const out = d.querySelector("output"); if (out) out.textContent = v;
  }
}

function renderPanels(msg) {
  $("images").replaceChildren(...(msg.images || []).map((im) => {
    const d = document.createElement("div");
    d.className = "img";
    d.innerHTML = `<div></div><img alt="">`;
    d.firstChild.textContent = im.title;
    d.querySelector("img").id = "img-" + im.id;
    return d;
  }));
  charts.clear();
  $("charts").replaceChildren(...(msg.charts || []).map((c) => {
    const d = document.createElement("div");
    d.className = "chart";
    d.innerHTML = `<div><b></b></div><canvas></canvas>`;
    d.querySelector("b").textContent = c.title;
    c.series.forEach((s, i) => {
      const t = document.createElement("i"); t.textContent = s; t.style.color = COLORS[i % COLORS.length];
      d.firstChild.append(t);
    });
    charts.set(c.id, { canvas: d.querySelector("canvas"), names: c.series, x: c.x || "", series: new Map(c.series.map((s) => [s, []])), dirty: true });
    return d;
  }));
}

function drawChart(ch) {
  const cv = ch.canvas, w = cv.clientWidth, h = cv.clientHeight;
  if (!w) return;
  cv.width = w * devicePixelRatio; cv.height = h * devicePixelRatio;
  const g = cv.getContext("2d");
  g.scale(devicePixelRatio, devicePixelRatio);
  const all = [...ch.series.values()].flat();
  if (!all.length) {
    g.fillStyle = "#6e7681"; g.font = "12px system-ui"; g.textAlign = "center";
    g.fillText("데이터를 기다리는 중…", w / 2, h / 2 + 4);
    return;
  }
  let x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0]));
  let y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
  if (y1 - y0 < 1e-6) { y0 -= 0.5; y1 += 0.5; }
  const pad = (y1 - y0) * 0.08; y0 -= pad; y1 += pad;
  if (x1 <= x0) x1 = x0 + 1;
  const X = (x) => 34 + (x - x0) / (x1 - x0) * (w - 40), Y = (y) => h - 14 - (y - y0) / (y1 - y0) * (h - 22);
  g.strokeStyle = "#30363d"; g.fillStyle = "#8b949e"; g.font = "10px system-ui"; g.lineWidth = 1;
  for (const v of [y0 + pad, (y0 + y1) / 2, y1 - pad]) {
    g.beginPath(); g.moveTo(34, Y(v)); g.lineTo(w - 4, Y(v)); g.stroke();
    g.fillText(Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2), 2, Y(v) + 3);
  }
  g.fillText(String(Math.round(x0 * 10) / 10), 34, h - 2);
  g.fillText(String(Math.round(x1 * 10) / 10), w - 40, h - 2);
  if (ch.x) { g.textAlign = "center"; g.fillText(ch.x, (w + 34) / 2, h - 2); g.textAlign = "start"; }
  ch.names.forEach((n, i) => {
    const pts = ch.series.get(n);
    if (!pts.length) return;
    g.strokeStyle = COLORS[i % COLORS.length]; g.lineWidth = 1.6; g.beginPath();
    pts.forEach(([x, y], k) => (k ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y))));
    g.stroke();
  });
}
setInterval(() => { for (const ch of charts.values()) if (ch.dirty) { ch.dirty = false; drawChart(ch); } }, 250);

function setStatus(t) { $("status").textContent = t || ""; }
function setConn(text, cls) { const b = $("conn"); b.textContent = text; b.className = "badge " + (cls || ""); }

// ---- keys (for experiences that drive) ---------------------------------------------------------------------
const keys = { up: false, down: false, left: false, right: false };
const KEYMAP = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", w: "up", s: "down", a: "left", d: "right" };
function onKey(e, down) {
  if (!current?.keys || e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
  const k = KEYMAP[e.key];
  if (!k) return;
  e.preventDefault();
  setKey(k, down);
}
function setKey(k, down) {
  if (keys[k] === down) return;
  keys[k] = down;
  send({ type: "keys", keys });
  document.querySelector(`#pad [data-k="${k}"]`)?.classList.toggle("on", down);
}
// the on-screen pad: hold a button to drive (touch screens, or without a keyboard)
for (const b of document.querySelectorAll("#pad button")) {
  const k = b.dataset.k;
  b.onpointerdown = (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); setKey(k, true); };
  b.onpointerup = b.onpointercancel = () => setKey(k, false);
}

// ---- view tools: back to the experience's view; follow the moving thing --------------------------------------
let follow = null, followLast = null;
$("viewReset").onclick = () => {
  if (current?.camera) { camera.position.set(...current.camera.pos); orbit.target.set(...current.camera.lookat); }
  follow = null; $("viewFollow").classList.remove("on");
};
$("viewFollow").onclick = () => {
  follow = follow ? null : current?.follow;
  followLast = null;
  $("viewFollow").classList.toggle("on", !!follow);
};
function followStep() {
  const t = follow && things.get(follow);
  if (!t?.visible) return;
  if (followLast) {                                 // move the camera with the thing, keeping the user's angle
    const d = t.position.clone().sub(followLast);
    camera.position.add(d); orbit.target.add(d);
  } else {
    orbit.target.copy(t.position);
  }
  followLast = t.position.clone();
}
addEventListener("keydown", (e) => onKey(e, true));
addEventListener("keyup", (e) => onKey(e, false));
addEventListener("blur", () => { for (const k in keys) keys[k] = false; send({ type: "keys", keys }); });

// ---- the connection ----------------------------------------------------------------------------------------
function handle(m) {
  switch (m.type) {
    case "menu":
      menu = m.items; running = m.running;
      setConn(`연결됨 · ${m.backend}`, "ok");
      renderMenu();
      showRunning(!!running);
      break;
    case "started":                                        // someone (maybe another page) started a run
      running = m.name; renderMenu(); setStatus("");
      setStarting(menu.find((x) => x.name === m.name)?.title || m.name);
      break;
    case "scene":
      if (!running) break;                                 // a stale scene from a run that has ended
      current = m;
      setStarting(null);
      buildScene(m); renderControls(m.controls); renderPanels(m);
      $("about").textContent = m.about || "";
      $("keyhint").hidden = $("pad").hidden = !m.keys;
      $("viewFollow").hidden = !m.follow;
      follow = null; $("viewFollow").classList.remove("on");
      $("info").textContent = ""; $("info").hidden = true;
      showRunning(true);
      break;
    case "frame": {
      for (const [id, p] of Object.entries(m.poses || {})) {
        const t = things.get(id);
        if (t) { place(t, p); t.visible = true; }
      }
      const text = Object.entries(m.text || {}).map(([k, v]) => `${k}: ${v}`).join("\n");
      $("info").textContent = text; $("info").hidden = !text;
      break;
    }
    case "viewers": setViewers(m.n); break;
    case "point": {
      const ch = charts.get(m.chart);
      const s = ch?.series.get(m.series);
      if (!s) break;
      s.push([m.x, m.y]);
      if (s.length > 3000) s.splice(0, s.length - 2000);
      ch.dirty = true;
      break;
    }
    case "clear_charts":
      for (const [id, ch] of charts) if (!m.charts || m.charts.includes(id)) { for (const s of ch.series.values()) s.length = 0; ch.dirty = true; }
      break;
    case "image": {
      const img = $("img-" + m.id);
      if (img) img.src = "data:image/jpeg;base64," + m.jpeg;
      break;
    }
    case "controls": setControlValues(m.values); break;
    case "status": setStatus(m.text); break;
    case "ended":
      running = null; current = null; renderMenu(); showRunning(false); setStarting(null);
      for (const k in keys) setKey(k, false);
      $("pad").hidden = $("keyhint").hidden = $("viewFollow").hidden = true; $("info").hidden = true;
      for (const t of things.values()) world.remove(t);
      things.clear();
      if (m.code) setStatus(`체험이 멈췄어요 (코드 ${m.code}). 다시 골라 주세요.`); else setStatus("");
      break;
  }
}

function connect() {
  const url = $("server").value.trim();
  localStorage.setItem(KEY, url);
  serverHttp = url.replace(/^ws/, "http").replace(/\/?$/, "/");
  ws?.close();
  $("connErr").textContent = "";
  setConn("연결 중…", "warn");
  ws = new WebSocket(url);
  ws.onopen = () => { $("connect").hidden = true; };
  ws.onmessage = (e) => handle(JSON.parse(e.data));
  ws.onclose = () => {
    setConn("연결 끊김", "bad");
    setStarting(null);
    $("connect").hidden = false;
    $("connErr").textContent = `${url} 에 연결하지 못했어요. 서버가 켜져 있는지, 주소가 맞는지 확인해 주세요.`;
  };
}
$("connectBtn").onclick = connect;
$("connectBig").onclick = connect;
$("back").onclick = () => {
  if (viewers > 1 && !confirm(`지금 ${viewers}명이 함께 보고 있어요. 끝내면 모두의 체험이 끝납니다. 끝낼까요?`)) return;
  send({ type: "stop" });
};
if (qs.get("server")) connect();
window.webrobotArena = { handle, things, charts, get current() { return current; }, send };
