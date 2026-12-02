#!/usr/bin/env node
// WebRobot MCP server: lets an MCP client (Claude Code, ...) drive the WebRobot page open in the user's browser.
//
//   Claude Code --stdio (MCP, JSON-RPC)--> this process --WebSocket ws://127.0.0.1:8765--> app.html (#mcp=PORT:TOKEN)
//
// The page does the work (it owns Linux, the Web Serial port and the 3D view); this process only forwards tool calls.
// The page connects only when its address carries "#mcp=PORT:TOKEN" (the `link` tool gives that address), shows a
// badge while connected, and asks the person at the arm before a program runs on a real arm.
// Safety of the link: it listens on 127.0.0.1 only, checks the page's Origin, and wants the token (kept in
// ~/.webrobot/mcp-token, so a restart of the client keeps the same address). No dependencies.
//
// Register (once):  claude mcp add -s user webrobot -- node /path/to/webrobot/tools/webrobot-mcp.mjs
// Environment:      WEBROBOT_MCP_PORT (8765), WEBROBOT_MCP_ORIGINS (extra allowed origins, comma separated),
//                   WEBROBOT_MCP_URL (the page the `link` tool points at; default the public site).
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PORT = Number(process.env.WEBROBOT_MCP_PORT || 8765);
const PAGE_URL = process.env.WEBROBOT_MCP_URL || "https://ailab-kr.github.io/webrobot/app.html";
const ORIGINS = ["https://ailab-kr.github.io", ...(process.env.WEBROBOT_MCP_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean)];
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const log = (m) => process.stderr.write(`[webrobot-mcp] ${m}\n`);     // stdout is the MCP channel: never print there

function token() {
  const dir = join(homedir(), ".webrobot"), file = join(dir, "mcp-token");
  try { const t = readFileSync(file, "utf8").trim(); if (/^[0-9a-f]{32}$/.test(t)) return t; } catch {}
  const t = randomBytes(16).toString("hex");
  try { mkdirSync(dir, { recursive: true }); writeFileSync(file, t + "\n", { mode: 0o600 }); } catch (e) { log(`token not saved: ${e.message}`); }
  return t;
}
const TOKEN = process.env.WEBROBOT_MCP_TOKEN || token();
const linkUrl = (base = PAGE_URL) => `${base.replace(/#.*$/, "")}#mcp=${PORT}:${TOKEN}`;

// ---- the page's end: a minimal WebSocket server (RFC 6455: text frames, ping/pong, close) ----------------------
let page = null;                   // { send(obj), close(), info }
let listenError = null;
const pending = new Map();         // request id -> { resolve, reject, timer }
let nextId = 1;

function wsAccept(req, socket) {
  const origin = req.headers.origin || "";
  const url = new URL(req.url, "http://127.0.0.1");
  const bad = (code, why) => { log(`refused a page (${why}): ${origin}`); socket.end(`HTTP/1.1 ${code}\r\n\r\n`); };
  if (!(ORIGINS.includes(origin) || LOCAL_ORIGIN.test(origin))) return bad("403 Forbidden", "origin");
  if (url.searchParams.get("token") !== TOKEN) return bad("401 Unauthorized", "token");
  const key = req.headers["sec-websocket-key"];
  if (!key) return bad("400 Bad Request", "no key");
  const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);

  const frame = (op, data) => {
    const n = data.length, head = n < 126 ? Buffer.from([0x80 | op, n])
      : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255])
      : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | op; b[1] = 127; b.writeBigUInt64BE(BigInt(n), 2); return b; })();
    socket.write(Buffer.concat([head, data]));
  };
  const conn = {
    send: (obj) => frame(1, Buffer.from(JSON.stringify(obj))),
    close: () => { try { frame(8, Buffer.alloc(0)); } catch {} socket.end(); },
    info: { origin, since: new Date().toISOString() },
  };
  if (page) { log("a new page connected: the old one is closed"); page.close(); }
  page = conn;
  log(`page connected from ${origin}`);

  let buf = Buffer.alloc(0), parts = [];
  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let n = buf[1] & 0x7f, at = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; }
      else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
      const mask = masked ? buf.subarray(at, at + 4) : null;
      if (masked) at += 4;
      if (buf.length < at + n) return;
      const data = Buffer.from(buf.subarray(at, at + n));
      buf = buf.subarray(at + n);
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      if (op === 8) { conn.close(); return; }
      if (op === 9) { frame(10, data); continue; }
      if (op === 10) continue;
      parts.push(data);
      if (!fin) continue;
      const text = Buffer.concat(parts).toString("utf8"); parts = [];
      let msg; try { msg = JSON.parse(text); } catch { continue; }
      const p = pending.get(msg.id);
      if (!p) continue;
      pending.delete(msg.id); clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error)); else p.resolve(msg.result);
    }
  });
  const gone = () => {
    if (page !== conn) return;
    page = null;
    log("page disconnected");
    for (const [id, p] of pending) { clearTimeout(p.timer); p.reject(new Error("페이지 연결이 끊겼습니다 (탭을 닫았거나 새로 고쳤어요).")); pending.delete(id); }
  };
  socket.on("close", gone);
  socket.on("error", gone);
}

const http = createServer((req, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end("WebRobot MCP bridge: open the WebRobot page with #mcp=PORT:TOKEN\n"); });
http.on("upgrade", wsAccept);
http.on("error", (e) => { listenError = e; log(`cannot listen on 127.0.0.1:${PORT}: ${e.message}`); });
http.listen(PORT, "127.0.0.1", () => log(`waiting for the page on ws://127.0.0.1:${PORT} (open: ${linkUrl()})`));

/** Ask the page to do `method`; rejects after `seconds`. */
function call(method, params = {}, seconds = 60) {
  if (listenError) return Promise.reject(new Error(`이 MCP 서버가 포트 ${PORT}를 열지 못했습니다 (${listenError.code}): 다른 Claude Code 창이 이미 쓰고 있을 수 있어요. WEBROBOT_MCP_PORT로 다른 포트를 쓰세요.`));
  if (!page) return Promise.reject(new Error(`브라우저 페이지가 연결돼 있지 않습니다. 이 주소를 크롬에서 여세요: ${linkUrl()}`));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`페이지가 ${seconds}초 안에 답하지 않았습니다 (${method}).`)); }, seconds * 1000);
    pending.set(id, { resolve, reject, timer });
    page.send({ id, method, params });
  });
}

// ---- tools --------------------------------------------------------------------------------------------------
const WAIT = { type: "number", description: "How long to wait for the program to end, in seconds (default 120, max 1800). If it is still running then, the call returns what it printed so far and the program keeps running: use read_terminal, or stop." };
const TOOLS = [
  { name: "link", description: "The address to open in Chrome so the WebRobot page connects to this MCP server, and whether a page is connected now. Call this first. base: another copy of the app (e.g. http://localhost:8090/app.html).",
    inputSchema: { type: "object", properties: { base: { type: "string" } } }, local: true },
  { name: "status", description: "The page's state: version, device (sim / real arm), whether Linux is up, whether a program is running, the open file, the follower's calibration, and the six joints (raw servo steps as last read, and the degrees the 3D view shows).",
    inputSchema: { type: "object", properties: {} } },
  { name: "boot", description: "Connect the device and start Linux, like pressing the start button. source: sim (simulator), serial (one real SO-101 arm), serial2 (two arms). A real arm works only if this browser already allowed its USB port once (Chrome remembers); otherwise the person must press the start button on the page.",
    inputSchema: { type: "object", properties: { source: { type: "string", enum: ["sim", "serial", "serial2"] } }, required: ["source"] }, seconds: 300 },
  { name: "run_file", description: "Run a workspace file (e.g. lessons/02_read_joints.py, my/test.py), as the page's Run button does, and return what it printed. On a real arm the person at the page is asked first (allow / deny). Lines for the 3D view (@@view) are applied, not returned.",
    inputSchema: { type: "object", properties: { path: { type: "string" }, wait_seconds: WAIT }, required: ["path"] }, wait: true },
  { name: "run_command", description: "Run a shell command in the guest Linux, shown in the page's terminal, from ~/ws (the workspace is copied there first), and return its output. One program at a time: refused while another runs. On a real arm the person at the page is asked first.",
    inputSchema: { type: "object", properties: { command: { type: "string" }, wait_seconds: WAIT }, required: ["command"] }, wait: true },
  { name: "shell", description: "Run a short shell command quietly (not shown in the terminal) and return {out, err, code}: for reading files such as ~/.webrobot/calibration.json. Not for programs that use the arm (use run_command). On a real arm the person is asked first.",
    inputSchema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] }, seconds: 130 },
  { name: "stop", description: "Stop the running program (Ctrl+C: a lesson then parks the arm and turns its torque off).", inputSchema: { type: "object", properties: {} } },
  { name: "read_terminal", description: "The end of the page's terminal (what programs and the page printed).",
    inputSchema: { type: "object", properties: { chars: { type: "number", description: "How many characters from the end (default 4000)." } } } },
  { name: "read_joints", description: "Read the follower's six joints now (torque stays as it is, nothing moves): raw steps, degrees with this arm's calibration, and what the 3D view draws. Also brings the 3D view up to date. Refused while a program runs (then the last values the program read are returned).",
    inputSchema: { type: "object", properties: {} }, seconds: 30 },
  { name: "screenshot", description: "A picture of the page's 3D view of the arm (PNG). view: work, top, front, side, or leave out to keep the camera.",
    inputSchema: { type: "object", properties: { view: { type: "string", enum: ["work", "top", "front", "side"] } } } },
  { name: "list_files", description: "The workspace files: lessons/* and my/*.", inputSchema: { type: "object", properties: {} } },
  { name: "read_file", description: "A workspace file's text (lessons/... with the student's edits, or my/...).",
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
  { name: "write_file", description: "Create or replace a workspace file: my/<name> (a new file of the student's), or lessons/<file> (kept as an edit; the page's reset button restores the original). Opens it in the editor. Does not run it.",
    inputSchema: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } },
  { name: "open_file", description: "Show a workspace file in the page's editor.", inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
];

async function runTool(name, args) {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(`unknown tool ${name}`);
  if (name === "link") {
    const url = linkUrl(args.base);
    return [{ type: "text", text: JSON.stringify({ open_this_in_chrome: url, connected: !!page, page: page?.info ?? null,
      listening: listenError ? `no (${listenError.code})` : `ws://127.0.0.1:${PORT}`,
      note: "The page connects by itself once this address is open (keep the #mcp=... part). A badge at the bottom right of the page shows the link." }, null, 1) }];
  }
  const wait = Math.min(1800, Math.max(1, Number(args.wait_seconds) || 120));
  const seconds = t.wait ? wait + 150 : t.seconds ?? 60;     // + the time the person may take to allow it
  const r = await call(name, { ...args, wait_seconds: wait }, seconds);
  if (r && r.image) return [{ type: "image", data: r.image, mimeType: "image/png" }, ...(r.text ? [{ type: "text", text: r.text }] : [])];
  return [{ type: "text", text: typeof r === "string" ? r : JSON.stringify(r, null, 1) }];
}

// ---- MCP over stdio (newline-delimited JSON-RPC 2.0) ---------------------------------------------------------
const out = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return;                           // notifications (initialized, cancelled): nothing to do
  try {
    if (method === "initialize") {
      return out({ jsonrpc: "2.0", id, result: {
        protocolVersion: params?.protocolVersion || "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "webrobot", version: "0.1.0" },
        instructions: "Drives the WebRobot page (an SO-101 robot arm, Linux in a browser tab). Call `link` first and give the person the address to open in Chrome. Programs on a real arm move it: say what will move before running one; the person at the page allows each run.",
      } });
    }
    if (method === "ping") return out({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") return out({ jsonrpc: "2.0", id, result: { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
    if (method === "tools/call") {
      try { return out({ jsonrpc: "2.0", id, result: { content: await runTool(params.name, params.arguments || {}) } }); }
      catch (e) { return out({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: String(e.message || e) }], isError: true } }); }
    }
    out({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } });
  } catch (e) {
    out({ jsonrpc: "2.0", id, error: { code: -32603, message: String(e.message || e) } });
  }
}
let inbuf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  inbuf += d;
  let i;
  while ((i = inbuf.indexOf("\n")) >= 0) {
    const line = inbuf.slice(0, i).trim(); inbuf = inbuf.slice(i + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch { continue; }
    handle(msg);
  }
});
process.stdin.on("end", () => process.exit(0));
