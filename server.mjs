// Development server for the browser page. No dependencies.
//   /                -> web/landing.html          /app.html -> web/index.html (the app)   /learn.html, /kids.html, /lab.html, /arena.html -> web/
//   /pro.html, /team.html, /station.html, /mat.html -> web/ (the vocational course: curriculum, team workbench, robot station, work mat)
//   /src/*, /guest/*, /web/*   -> project files
//   /unkernel/*      -> node_modules/unkernel/dist/* (the SDK, the kernel wasm)
//   /distros/<name>.erofs -> the image fetchDistro() keeps in ~/.cache/unkernel (served with Range requests)
// Pages are cross-origin isolated (COOP/COEP), which unkernel needs for more than one guest CPU.
// Open it on localhost: unkernel's default Wisp proxy (the guest's network) accepts pages from localhost only.
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fetchDistro } from "unkernel";

const ROOT = resolve(import.meta.dirname);
const PORT = Number(process.env.PORT || 8090);
const TYPES = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript", ".js": "text/javascript",
  ".wasm": "application/wasm", ".py": "text/plain; charset=utf-8", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".erofs": "application/octet-stream" };

// the editor's packages (CodeMirror 6), served as they are: the page's import map points at them
export const VENDOR = ["codemirror", "@codemirror", "@lezer", "@marijn", "crelt", "style-mod", "w3c-keyname"];

const distros = {};
async function distroPath(name) { return (distros[name] ??= await fetchDistro(name)); }

function send(res, status, msg) { res.writeHead(status, { "content-type": "text/plain" }); res.end(msg); }

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  let file;
  try {
    const p = decodeURIComponent(url.pathname);
    if (p === "/") file = join(ROOT, "web/landing.html");
    else if (p === "/app.html") file = join(ROOT, "web/index.html");
    else if (p === "/learn.html") file = join(ROOT, "web/learn.html");
    else if (p === "/kids.html") file = join(ROOT, "web/kids.html");
    else if (p === "/lab.html") file = join(ROOT, "web/lab.html");
    else if (p === "/arena.html") file = join(ROOT, "web/arena.html");
    else if (/^\/(pro|team|station|mat|words)\.html$/.test(p)) file = join(ROOT, "web", p.slice(1));   // the vocational course
    else if (p.startsWith("/unkernel/")) file = join(ROOT, "node_modules/unkernel/dist", normalize(p.slice(10)));
    else if (p.startsWith("/vendor/") && VENDOR.some((v) => p.startsWith(`/vendor/${v}/`))) file = join(ROOT, "node_modules", normalize(p.slice(8)));
    else if (p.startsWith("/three/build/")) file = join(ROOT, "node_modules/three/build", normalize(p.slice(13)));
    else if (p.startsWith("/three/addons/")) file = join(ROOT, "node_modules/three/examples/jsm", normalize(p.slice(14)));
    else if (p === "/distros/webrobot.erofs") file = join(ROOT, "dist/webrobot.erofs");   // npm run build:image
    else if (/^\/distros\/(alpine|debian)\.erofs$/.test(p)) file = await distroPath(p.match(/(alpine|debian)/)[1]);
    else if (/^\/(src|guest|web)\//.test(p)) file = join(ROOT, normalize(p));
    else return send(res, 404, "not found");
    if (!file.startsWith(ROOT) && !file.includes("/.cache/unkernel/")) return send(res, 403, "forbidden");
  } catch (e) { return send(res, 500, String(e)); }

  let st;
  try { st = statSync(file); } catch { return send(res, 404, "not found"); }
  const headers = {
    "content-type": TYPES[extname(file)] || "application/octet-stream",
    // NO_COI=1 serves like a static host (GitHub Pages), which cannot send these
    ...(process.env.NO_COI ? {} : {
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-embedder-policy": "require-corp",
      "cross-origin-resource-policy": "same-origin",
    }),
    "accept-ranges": "bytes",
    "cache-control": "no-cache",
    "etag": `"${st.size}-${st.mtimeMs}"`,
  };
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (range) {
    const start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
    const end = range[1] && range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
    if (start > end || start >= st.size) { res.writeHead(416, { "content-range": `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${st.size}`, "content-length": end - start + 1 });
    return req.method === "HEAD" ? res.end() : createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, "content-length": st.size });
  req.method === "HEAD" ? res.end() : createReadStream(file).pipe(res);
}).listen(PORT, "127.0.0.1", () => console.log(`webrobot: http://localhost:${PORT}/`));
