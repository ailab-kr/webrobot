// Social preview images: render web/og/<name>.html (1200 x 630 cards) to <out>/<name>.png with headless Chrome.
// The Pages workflow runs it on deploy, so no image is kept in git.
//   node tools/og.mjs [out-dir]        CHROME=/path/to/chrome to choose the browser
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");
const out = resolve(process.argv[2] || join(ROOT, "site/og"));
const chrome = process.env.CHROME || ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]
  .find((c) => spawnSync("which", [c]).status === 0);
if (!chrome) { console.error("og: no Chrome found (set CHROME)"); process.exit(1); }
mkdirSync(out, { recursive: true });

for (const f of readdirSync(join(ROOT, "web/og")).filter((f) => f.endsWith(".html"))) {
  const png = join(out, f.replace(/\.html$/, ".png"));
  const r = spawnSync(chrome, [
    "--headless=new", "--no-sandbox", "--hide-scrollbars", "--force-device-scale-factor=1", "--window-size=1200,630",
    "--virtual-time-budget=15000",          // the web font loads before the shot
    `--screenshot=${png}`, pathToFileURL(join(ROOT, "web/og", f)).href,
  ], { encoding: "utf8", timeout: 60_000 });
  if (!existsSync(png)) { console.error(`og: ${f} failed\n${r.stderr}`); process.exit(1); }
  console.log(`og: ${png} (${Math.round(statSync(png).size / 1024)} KB)`);
}
