// The MCP link end to end: an MCP client (this test, speaking JSON-RPC over stdio as Claude Code does) starts
// tools/webrobot-mcp.mjs, a headless Chromium opens app.html with the address its `link` tool gives, and the tools
// drive the page: boot the simulator, write and run a file, read the joints, take a picture of the 3D view, read
// the terminal, refuse a page with the wrong token.
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const WEB = 8093, MCP = 8794, TOKEN = "0123456789abcdef0123456789abcdef";
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const server = spawn(process.execPath, ["server.mjs"], { env: { ...process.env, PORT: WEB }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((r) => server.stdout.once("data", r));
const mcp = spawn(process.execPath, ["tools/webrobot-mcp.mjs"], {
  env: { ...process.env, WEBROBOT_MCP_PORT: MCP, WEBROBOT_MCP_TOKEN: TOKEN, WEBROBOT_MCP_URL: `http://localhost:${WEB}/app.html` },
  stdio: ["pipe", "pipe", "inherit"] });

// a tiny MCP client
let buf = "", nextId = 1;
const waiting = new Map();
mcp.stdout.setEncoding("utf8");
mcp.stdout.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    waiting.get(msg.id)?.(msg); waiting.delete(msg.id);
  }
});
const rpc = (method, params) => new Promise((resolve) => { const id = nextId++; waiting.set(id, resolve); mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
const tool = async (name, args = {}) => {
  const r = (await rpc("tools/call", { name, arguments: args })).result;
  const text = r.content.find((c) => c.type === "text")?.text ?? "";
  let json = null; try { json = JSON.parse(text); } catch {}
  return { error: !!r.isError, text, json, image: r.content.find((c) => c.type === "image") };
};

let ok = true;
const expect = (cond, what) => { log(`${cond ? "ok  " : "FAIL"} ${what}`); ok &&= !!cond; };
const browser = await chromium.launch({ args: ["--enable-features=WebAssemblyJSPromiseIntegration"] });
try {
  const init = (await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } })).result;
  mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const names = (await rpc("tools/list", {})).result.tools.map((t) => t.name);
  expect(init.serverInfo.name === "webrobot" && names.includes("run_file") && names.includes("screenshot"), `initialize + tools/list (${names.length} tools)`);

  const before = await tool("status");
  expect(before.error && /연결돼 있지 않습니다/.test(before.text), "without a page: a tool says to open the address");
  const link = (await tool("link")).json;
  expect(link.open_this_in_chrome === `http://localhost:${WEB}/app.html#mcp=${MCP}:${TOKEN}` && !link.connected, "link gives the page address with #mcp=PORT:TOKEN");

  // a page with a wrong token is refused
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const bad = await ctx.newPage();
  await bad.goto(`http://localhost:${WEB}/app.html#mcp=${MCP}:ffffffffffffffffffffffffffffffff`);
  await bad.waitForTimeout(3000);
  expect(!(await tool("link")).json.connected, "a page with the wrong token is not connected");
  await bad.close();

  const page = await ctx.newPage();
  page.on("pageerror", (e) => log(`pageerror: ${e.message}`));
  await page.goto(link.open_this_in_chrome);
  await page.waitForFunction(() => document.getElementById("mcpBadge")?.classList.contains("on"), null, { timeout: 30000 });
  expect((await tool("link")).json.connected, "the page connects and shows the badge");

  const boot = await tool("boot", { source: "sim" });
  expect(boot.json?.ok && boot.json.device === "sim", `boot sim (${boot.error ? boot.text : "ok"})`);
  const st = (await tool("status")).json;
  expect(st.linux && st.device === "sim" && /^v20/.test(st.version) && st.joints.length === 6, `status: ${st.version}, ${st.device}, ${st.joints.length} joints`);

  const code = 'from so101 import Arm\nwith Arm() as arm:\n    arm.move_to({"shoulder_pan": 30}, seconds=1)\n    print("PAN", round(arm.read()["shoulder_pan"]))\n';
  const w = await tool("write_file", { path: "my/mcp_test.py", content: code });
  const r = (await tool("read_file", { path: "my/mcp_test.py" })).text;
  expect(!w.error && r === code, "write_file + read_file (my/mcp_test.py)");
  const run = await tool("run_file", { path: "my/mcp_test.py", wait_seconds: 120 });
  expect(run.json?.ok && /PAN 30/.test(run.json.output), `run_file: ok ${run.json?.ok}, ${run.json?.seconds}s, output has "PAN 30"`);

  const j = await tool("read_joints");
  const pan = j.json?.joints?.find((x) => x.joint === "shoulder_pan");
  expect(pan && Math.abs(pan.deg) < 3 && Math.abs(pan.view_deg) < 3, `read_joints: pan ${pan?.deg}° (back at home after the run), view ${pan?.view_deg}°`);

  const cmd = await tool("run_command", { command: "echo hello from $(uname -s)", wait_seconds: 30 });
  expect(cmd.json?.ok && /hello from Linux/.test(cmd.json.output), "run_command in the guest");
  const sh = await tool("shell", { command: "ls ~/ws/my" });
  expect(/mcp_test\.py/.test(sh.json?.out || ""), "shell: the file was copied into the guest");

  // a long run returns early with "running", then stop ends it
  await tool("write_file", { path: "my/slow.py", content: "import time\nprint('start', flush=True)\ntime.sleep(60)\n" });
  const slow = await tool("run_file", { path: "my/slow.py", wait_seconds: 5 });
  expect(slow.json?.running && /start/.test(slow.json.output), "run_file with a short wait: returns while it runs");
  await tool("stop");
  await page.waitForFunction(() => !window.webrobotApp.rt.busy, null, { timeout: 20000 });
  expect(true, "stop ends it");

  // on a real arm the person at the page is asked first (here the page pretends to have one)
  await page.evaluate(() => { window.webrobotApp.rt.source = "serial"; });
  const denied = tool("shell", { command: "echo asked" });
  await page.click("#mcpAsk .no");
  const d = await denied;
  const allowed = tool("shell", { command: "echo asked" });
  await page.click("#mcpAsk .ok");
  const a = await allowed;
  expect(d.error && /거절/.test(d.text) && /asked/.test(a.json?.out || ""), "real arm: the page asks; deny refuses, allow runs");
  await page.evaluate(() => { window.webrobotApp.rt.source = "sim"; });

  const shot = await tool("screenshot", { view: "front" });
  expect(shot.image && shot.image.data.length > 5000, `screenshot: PNG ${shot.image?.data.length} base64 chars`);
  const term = await tool("read_terminal", { chars: 3000 });
  expect(/mcp_test\.py/.test(term.text), "read_terminal shows the runs");
} catch (e) {
  log(`error: ${e.stack || e}`); ok = false;
} finally {
  await browser.close();
  mcp.kill(); server.kill();
}
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
