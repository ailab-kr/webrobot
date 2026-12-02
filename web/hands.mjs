// The history of the hand, drawn as four hands on one rising path: a stone, a tool, a phone with AI, and a robot's
// gripper (the AI's hand, in the accent). Used by the landing page and the student guide.
//   drawHands(el, { theme: "dark" | "light", accent, labels })  redraws on resize
const HAND = (fill, shade, outline) => `
  <path d="M8 96 C 6 70, 10 52, 22 44 L 58 40 C 66 40, 70 46, 68 54 L 66 74 C 64 88, 52 98, 34 100 Z" fill="${fill}" ${outline}/>
  <path d="M22 44 C 30 30, 44 26, 52 34 L 56 42 Z" fill="${shade}"/>
  ${[0, 1, 2, 3].map((i) => `<rect x="58" y="${44 + i * 12}" width="26" height="11" rx="5.5" fill="${i % 2 ? shade : fill}" ${outline}/>`).join("")}
  <path d="M30 46 C 36 30, 52 22, 62 28 C 66 31, 64 37, 58 38 C 50 39, 44 44, 40 52 Z" fill="${fill}" ${outline}/>`;

export const LABELS = ["250만 년 전 · 돌을 쥔 손", "문명 · 도구를 쥔 손", "지금 · AI를 쓰는 손", "다음 · AI의 손"];

export function drawHands(el, { theme = "dark", accent = "#ff8a3d", labels = LABELS } = {}) {
  const dark = theme === "dark";
  const c = dark
    ? { skin: "#b9aa94", shade: "#8f8170", tool: "#d8d2c6", ink: "#0c1017", label: "#9aa6b8", path: "#2a3445", robot: "#eef2f8", outline: "" }
    : { skin: "#f5d0a9", shade: "#e0b083", tool: "#ffffff", ink: "#1f2638", label: "#5b6478", path: "#d9cfbf", robot: "#ffffff", outline: 'stroke="#1f2638" stroke-width="3" stroke-linejoin="round"' };
  const hand = () => HAND(c.skin, c.shade, c.outline);
  const draw = {
    stone: `${hand()}<polygon points="80,30 104,40 98,70 78,62" fill="${dark ? "#6f655a" : "#9ca3af"}" ${c.outline}/>`,
    tool: `${hand()}<rect x="74" y="-10" width="8" height="74" rx="3" fill="${dark ? "#8a7f72" : "#b45309"}" ${c.outline}/><rect x="58" y="-18" width="40" height="16" rx="3" fill="${c.tool}" ${c.outline}/>`,
    ai: `${hand()}<rect x="62" y="4" width="34" height="56" rx="6" fill="${c.tool}" ${c.outline}/>` +
      [[72, 18], [86, 24], [76, 36], [88, 44], [70, 48]].map(([x, y], i, a) => (i ? `<line x1="${a[i - 1][0]}" y1="${a[i - 1][1]}" x2="${x}" y2="${y}" stroke="${c.ink}" stroke-width="1.6"/>` : "") + `<circle cx="${x}" cy="${y}" r="3" fill="${c.ink}"/>`).join(""),
    robot: `<circle cx="70" cy="30" r="58" fill="${accent}" opacity="${dark ? 0.16 : 0.18}"/>
      <rect x="-6" y="70" width="40" height="18" rx="4" fill="${c.robot}" ${c.outline}/>
      <rect x="8" y="34" width="16" height="40" rx="5" fill="${c.robot}" transform="rotate(-12 16 70)" ${c.outline}/>
      <rect x="12" y="20" width="52" height="16" rx="6" fill="${c.robot}" ${c.outline}/>
      <rect x="58" y="16" width="18" height="24" rx="4" fill="${accent}" ${c.outline}/>
      <path d="M72 22 L 98 30 L 98 36 L 72 34 Z" fill="${accent}" ${c.outline}/>
      <path d="M72 38 L 96 56 L 92 60 L 70 44 Z" fill="${accent}" ${c.outline}/>
      <circle cx="96" cy="44" r="7" fill="${dark ? "#eef2f8" : "#fde68a"}" ${c.outline}/>`,
  };
  const keys = ["stone", "tool", "ai", "robot"];
  const render = () => {
    const W = el.clientWidth, H = el.clientHeight;
    if (!W || !H) return;
    const narrow = W < 560;
    // wide: one row climbing to the right; narrow: two rows of two
    // the robot's glow reaches 28 units above its hand and the labels 34 px below the lowest one: both must fit
    const rise = 30;
    const sc = narrow ? Math.min(0.95, W / 380, (H / 2 - 50) / 116) : Math.min(1.25, W / 800, (H - 3 * rise - 40) / 132);
    const base = H - 36 - 104 * sc;
    const pts = keys.map((k, i) => narrow ? [(W / 2) * ((i % 2) + 0.5), 30 * sc + 4 + Math.floor(i / 2) * (H / 2)] : [(W / 4) * (i + 0.5), base - i * rise]);
    let out = "";
    if (!narrow) {
      const foot = (p) => `${p[0]} ${p[1] + 104 * sc}`;
      out += `<path d="M${pts.map(foot).join(" L ")}" fill="none" stroke="${c.path}" stroke-width="2"/>`;
      out += `<line x1="${pts[2][0]}" y1="${pts[2][1] + 104 * sc}" x2="${pts[3][0]}" y2="${pts[3][1] + 104 * sc}" stroke="${accent}" stroke-width="3"/>`;
    }
    keys.forEach((k, i) => {
      const [cx, y] = pts[i], last = i === 3;
      out += `<g transform="translate(${cx - 52 * sc} ${y}) scale(${sc})">${draw[k]}</g>`;
      out += `<text x="${cx}" y="${y + 104 * sc + 24}" text-anchor="middle" font-size="${narrow ? 12 : 14}" fill="${last ? accent : c.label}" font-weight="${last ? 700 : 500}" font-family="inherit">${labels[i]}</text>`;
    });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${out}</svg>`;
  };
  new ResizeObserver(render).observe(el);
  render();
}
