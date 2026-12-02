// The glossary page (words.html): search, filter by category and unit, link related terms. Data: web/words.mjs.
import { CATS, TERMS } from "./words.mjs";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const byId = Object.fromEntries(TERMS.map((t) => [t.id, t]));
const UNIT = ["", "산업 현장의 로봇과 안전", "로봇의 몸", "좌표계와 자세", "티칭과 JOB", "픽앤플레이스", "사이클 타임", "보정과 정비", "파이썬 자동화", "시연 학습 AI", "캡스톤"];
let cat = "", unit = "";

$("unit").innerHTML += UNIT.slice(1).map((u, i) => `<option value="${i + 1}">${i + 1}차시 · ${u}</option>`).join("");
$("cats").innerHTML = [["", "전체"], ...CATS].map(([k, n]) => `<button data-c="${k}"${k === "" ? ' class="on"' : ""}>${n}</button>`).join("");
$("cats").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return;
  cat = b.dataset.c; $("cats").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); draw();
};
$("q").oninput = draw;
$("unit").onchange = () => { unit = $("unit").value; draw(); };

function card(t) {
  return `<article class="term" id="${t.id}">
    <h3>${esc(t.ko)} <span class="en">${esc(t.en)}</span></h3>
    <p>${esc(t.def)}</p>
    <div class="here"><b>이 실습에서</b> · ${t.here}</div>
    <div class="meta">${t.units.map((u) => `<a href="pro.html#u${u}">${u}차시</a>`).join("")}${(t.rel || []).filter((r) => byId[r]).map((r) => `<a class="rel" href="#${r}" data-rel="${r}">↔ ${esc(byId[r].ko)}</a>`).join("")}</div>
  </article>`;
}
function draw() {
  const q = $("q").value.trim().toLowerCase();
  const hit = TERMS.filter((t) => (!cat || t.cat === cat) && (!unit || t.units.includes(+unit)) &&
    (!q || [t.ko, t.en, t.def, t.here].some((s) => s.toLowerCase().includes(q))));
  $("count").textContent = `${hit.length} / ${TERMS.length}개`;
  $("list").innerHTML = hit.length ? CATS.filter(([k]) => hit.some((t) => t.cat === k)).map(([k, n]) =>
    `<h2 class="cat">${n} <small>${hit.filter((t) => t.cat === k).length}개</small></h2><div class="terms">${hit.filter((t) => t.cat === k).map(card).join("")}</div>`).join("")
    : `<div class="empty">찾는 용어가 없어요. 다른 말로 검색해 보세요.</div>`;
}
// a related term that is filtered out: clear the filters first, then jump
$("list").onclick = (e) => {
  const a = e.target.closest("[data-rel]"); if (!a || document.getElementById(a.dataset.rel)) return;
  e.preventDefault(); $("q").value = ""; cat = ""; unit = ""; $("unit").value = "";
  $("cats").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.c === "")); draw();
  location.hash = a.dataset.rel;
};
draw();
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
