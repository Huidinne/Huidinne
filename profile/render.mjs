// Draws every card in light and dark into profile/cards/ and writes README.md.
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import sharp from "sharp";
import * as icons from "simple-icons";
import subsetFont from "subset-font";

const here = (path) => new URL(path, import.meta.url);
const config = JSON.parse(await readFile(here("./config.json"), "utf8"));
const real = await readFile(here("./data/github.json"), "utf8").then(JSON.parse, () => null);

const FULL = 1280;
const HALF = 630;
const PAD = 40;
const LOOP = 13; // seconds
const LANGUAGE_COLORS = { Java: "#b07219", JavaScript: "#f1e05a", TypeScript: "#3178c6", HTML: "#e34c26", CSS: "#663399" };

// ---------- helpers ----------

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const n = (x) => String(+x.toFixed(2));
const number = (x) => x.toLocaleString("vi-VN");
const range = (count) => Array.from({ length: count }, (_, i) => i);

/** Deterministic random numbers, so unchanged data gives unchanged files. */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rounded square as path data, so many squares can share one element. */
const square = (x, y, s, r = s * 0.22) =>
  `M${n(x + r)} ${n(y)}h${n(s - 2 * r)}q${n(r)} 0 ${n(r)} ${n(r)}v${n(s - 2 * r)}q0 ${n(r)}-${n(r)} ${n(r)}h-${n(s - 2 * r)}q-${n(r)} 0-${n(r)}-${n(r)}v-${n(s - 2 * r)}q0-${n(r)} ${n(r)}-${n(r)}z`;

const text = (x, y, content, { size = 20, fill, bold = false, anchor = "start", extra = "" }) =>
  `<text x="${n(x)}" y="${n(y)}" font-size="${size}" fill="${fill}"${bold ? ' font-weight="700"' : ""}${anchor === "start" ? "" : ` text-anchor="${anchor}"`}${extra}>${esc(content)}</text>`;

const width = (content, size) => [...content].length * size * 0.6; // JetBrains Mono is 0.6em wide

/** Wraps an element so that it builds after `delay` seconds, with one of the keyframes below. */
const step = (kind, delay, inner) => `<g class="${kind}" style="animation-delay:${n(delay)}s">${inner}</g>`;

function wrap(content, size, max) {
  const lines = [""];
  for (const word of content.split(" ")) {
    const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (width(next, size) <= max) lines[lines.length - 1] = next;
    else lines.push(word);
  }
  return lines;
}

function longDate(date) {
  const [y, m, d] = date.split("-");
  return `${d}/${m}/${y}`;
}

const data = real ?? sampleData();

// ---------- fonts ----------

const FONT_FILES = ["latin", "latin-ext", "vietnamese"];
const IN_LATIN = (c) => c <= 0xff || (c >= 0x2000 && c <= 0x206f);
const IN_VIETNAMESE = (c) =>
  [0x102, 0x103, 0x110, 0x111, 0x128, 0x129, 0x168, 0x169, 0x1a0, 0x1a1, 0x1af, 0x1b0].includes(c) || (c >= 0x1ea0 && c <= 0x1ef9);
const fontFile = (c) => (IN_LATIN(c) ? "latin" : IN_VIETNAMESE(c) ? "vietnamese" : "latin-ext");
const fontCache = new Map();

async function fontFaces(body) {
  const used = { 400: new Set(), 700: new Set() };
  for (const [, attrs, inner] of body.matchAll(/<text([^>]*)>([^<]*)<\/text>/g)) {
    const plain = inner.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    for (const c of plain) used[attrs.includes('font-weight="700"') ? 700 : 400].add(c);
  }
  let css = "";
  for (const weight of [400, 700]) {
    for (const file of FONT_FILES) {
      const chars = [...used[weight]].filter((c) => fontFile(c.codePointAt(0)) === file).sort().join("");
      if (!chars) continue;
      const key = `${file}-${weight}-${chars}`;
      if (!fontCache.has(key)) {
        const source = await readFile(here(`./node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-${file}-${weight}-normal.woff2`));
        fontCache.set(key, (await subsetFont(source, chars, { targetFormat: "woff2" })).toString("base64"));
      }
      const codes = [...chars].map((c) => `U+${c.codePointAt(0).toString(16)}`).join(",");
      css += `@font-face{font-family:JBM;font-weight:${weight};src:url(data:font/woff2;base64,${fontCache.get(key)}) format("woff2");unicode-range:${codes}}`;
    }
  }
  return css;
}

// ---------- card frame ----------

// Each keyframe set builds in the first few percent, holds, then clears. The state without
// animation is always the finished card.
const CSS = `
text{font-family:JBM,ui-monospace,monospace;font-variant-ligatures:none;white-space:pre}
.pop,.flip,.drop,.fade,.grow{animation:${LOOP}s linear infinite both;transform-box:fill-box;transform-origin:center}
.pop{animation-name:pop}.flip{animation-name:flip}.drop{animation-name:drop}.fade{animation-name:fade}
.grow{animation-name:grow;transform-origin:top}
@keyframes pop{0%{opacity:0;transform:scale(0)}2%{opacity:1;transform:scale(1.15)}3%,88%{opacity:1;transform:scale(1)}90%,100%{opacity:0;transform:scale(0)}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}1%{opacity:1}4%,88%{opacity:1;transform:scaleX(1)}91%,100%{opacity:0;transform:scaleX(0)}}
@keyframes drop{0%{opacity:0;transform:translateY(-60px)}2.5%,88%{opacity:1;transform:translateY(0)}91%,100%{opacity:0;transform:translateY(0)}}
@keyframes fade{0%{opacity:0}2.5%,88%{opacity:1}91%,100%{opacity:0}}
@keyframes grow{0%{transform:scaleY(0)}12%,88%{transform:scaleY(1)}91%,100%{transform:scaleY(0)}}
`;
const STILL = "@media (prefers-reduced-motion:reduce){*{animation:none!important}.motion{display:none}}";

async function card(w, h, title, body, theme, { css = "", sample = false } = {}) {
  const c = config.colors[theme];
  let label = "";
  if (sample) {
    const t = "Dữ liệu mẫu";
    const tw = width(t, 16) + 20;
    label =
      `<rect x="${n(w - PAD - tw)}" y="24" width="${n(tw)}" height="28" rx="6" fill="${c.squares[0]}" stroke="${c.border}"/>` +
      text(w - PAD - tw / 2, 43.5, t, { size: 16, fill: c.muted, anchor: "middle" });
  }
  const all = body + label;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(title)}">` +
    `<style>${await fontFaces(all)}${CSS}${css}${STILL}</style>` +
    `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="16" fill="${c.card}" stroke="${c.border}" stroke-width="2"/>` +
    `${all}</svg>\n`
  );
}

const heading = (label, c) =>
  `<path d="${square(PAD, 31, 16)}" fill="${c.squares[3]}"/>` + text(PAD + 28, 46, label, { size: 22, fill: c.text, bold: true });

// ---------- logos ----------

const SLUGS = {
  HTML: "siHtml5", CSS: "siCss", "C++": "siCplusplus", "Next.js": "siNextdotjs", "Node.js": "siNodedotjs",
  "Tailwind CSS": "siTailwindcss", "Spring Boot": "siSpringboot", Email: "siGmail",
};
// Simple line icons on the same 24x24 grid, for brands that simple-icons does not carry.
const LINE_ICONS = {
  Java: "M5 10h12v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM17 11.5h1.5a2.5 2.5 0 0 1 0 5H17M9 7c-1.5-1.5 1.5-2.5 0-4.5M13 7c-1.5-1.5 1.5-2.5 0-4.5",
  AWS: "M7 18a4.5 4.5 0 0 1-.5-8.97A6 6 0 0 1 18 10.5a3.8 3.8 0 0 1-.5 7.5zM9.5 14.5 12 12l2.5 2.5M12 12v6",
};
const LINE_FALLBACK = "M8 7l-5 5 5 5M16 7l5 5-5 5";

function logo(name, x, y, size, color) {
  const t = `transform="translate(${n(x)} ${n(y)}) scale(${n(size / 24)})"`;
  const slug = SLUGS[name] ?? `si${name[0].toUpperCase()}${name.slice(1).toLowerCase()}`;
  if (!LINE_ICONS[name] && icons[slug]) return `<path ${t} d="${icons[slug].path}" fill="${color}"/>`;
  return `<path ${t} d="${LINE_ICONS[name] ?? LINE_FALLBACK}" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`;
}

// ---------- header ----------

const PIXELS = {
  A: "01110 10001 10001 11111 10001 10001 10001", B: "11110 10001 10001 11110 10001 10001 11110",
  C: "01110 10001 10000 10000 10000 10001 01110", D: "11110 10001 10001 10001 10001 10001 11110",
  E: "11111 10000 10000 11110 10000 10000 11111", F: "11111 10000 10000 11110 10000 10000 10000",
  G: "01110 10001 10000 10111 10001 10001 01110", H: "10001 10001 10001 11111 10001 10001 10001",
  I: "01110 00100 00100 00100 00100 00100 01110", J: "00111 00010 00010 00010 00010 10010 01100",
  K: "10001 10010 10100 11000 10100 10010 10001", L: "10000 10000 10000 10000 10000 10000 11111",
  M: "10001 11011 10101 10101 10001 10001 10001", N: "10001 11001 10101 10011 10001 10001 10001",
  O: "01110 10001 10001 10001 10001 10001 01110", P: "11110 10001 10001 11110 10000 10000 10000",
  Q: "01110 10001 10001 10001 10101 10010 01101", R: "11110 10001 10001 11110 10100 10010 10001",
  S: "01111 10000 10000 01110 00001 00001 11110", T: "11111 00100 00100 00100 00100 00100 00100",
  U: "10001 10001 10001 10001 10001 10001 01110", V: "10001 10001 10001 10001 10001 01010 00100",
  W: "10001 10001 10001 10101 10101 11011 10001", X: "10001 10001 01010 00100 01010 10001 10001",
  Y: "10001 10001 01010 00100 00100 00100 00100", Z: "11111 00001 00010 00100 01000 10000 11111",
  " ": "00000 00000 00000 00000 00000 00000 00000",
};

const FACE = 40;

/** 40x40 tones from 0 (darkest) to 6 (lightest), or null where the background is. */
async function portrait() {
  const zoom = 8;
  const side = FACE * zoom;
  const { data: px } = await sharp(await readFile(here(`./${config.photo}`)))
    .resize(side, side, { fit: "cover" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  // A cut-out picture says what is background; for a plain-background photo, the top corners do.
  const at = (x, y) => (y * side + x) * 4;
  const corner = [0, 1, 2].map((k) => (px[at(2, 2) + k] + px[at(side - 3, 2) + k]) / 2);
  const cutOut = range(side * side).some((i) => px[i * 4 + 3] < 128);
  const isBackground = (i) =>
    cutOut ? px[i + 3] < 128 : Math.hypot(...corner.map((v, k) => px[i + k] - v)) < 42;

  return range(FACE * FACE).map((cell) => {
    const lights = [];
    for (let j = 0; j < zoom; j++) {
      for (let i = 0; i < zoom; i++) {
        const p = at((cell % FACE) * zoom + i, Math.floor(cell / FACE) * zoom + j);
        if (!isBackground(p)) lights.push((0.3 * px[p] + 0.59 * px[p + 1] + 0.11 * px[p + 2]) / 255);
      }
    }
    if (lights.length < (zoom * zoom) / 2) return null;
    // The dark side of each cell, not its average, keeps thin lines such as glasses.
    const light = lights.sort((a, b) => a - b)[Math.floor(lights.length * 0.2)];
    return [0.085, 0.12, 0.18, 0.32, 0.5, 0.66].filter((t) => light >= t).length;
  });
}

const hex = (color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
const mix = (a, b, t) => "#" + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, "0")).join("");

/** 7 shades from the accent squares, ordered so that index 0 is the darkest in both themes. */
function shades(c, theme) {
  const [, s1, s2, s3, s4] = c.squares;
  const ramp = [s1, mix(s1, s2, 0.5), s2, mix(s2, s3, 0.5), s3, mix(s3, s4, 0.5), s4];
  return theme === "light" ? [mix(s4, c.text, 0.6), ...ramp.reverse().slice(1)] : [mix(c.squares[0], s1, 0.45), ...ramp.slice(1, 6), mix(s4, c.text, 0.4)];
}

const face = await portrait();

function header(theme) {
  const c = config.colors[theme];
  const rand = random(7);
  let out = "";

  // Portrait: squares are grouped by shade and by a rippling delay.
  const pitch = 9;
  const ox = PAD - 6;
  const oy = 30;
  const tones = shades(c, theme);
  const groups = new Map();
  let empty = "";
  face.forEach((tone, i) => {
    const x = i % FACE;
    const y = Math.floor(i / FACE);
    const d = square(ox + x * pitch, oy + y * pitch, 7.5);
    if (tone === null) return (empty += d);
    const wave = Math.min(27, Math.floor((x + y) / 3.2 + rand() * 4));
    const key = `${wave}|${tone}`;
    groups.set(key, (groups.get(key) ?? "") + d);
  });
  out += `<path d="${empty}" fill="${c.squares[0]}"/>`;
  for (const wave of range(28)) {
    const paths = range(7).filter((t) => groups.has(`${wave}|${t}`));
    if (paths.length) out += step("fade", wave * 0.08, paths.map((t) => `<path d="${groups.get(`${wave}|${t}`)}" fill="${tones[t]}"/>`).join(""));
  }

  // Name on a contribution graph.
  const letters = [...config.name.toUpperCase()].map((l) => (PIXELS[l] ?? PIXELS[" "]).split(" "));
  const cols = letters.length * 6 - 1;
  const rows = 11;
  const left = 440;
  const p = Math.min(16, (FULL - PAD - left) / cols);
  const s = p * 0.82;
  const top = 84;
  const lit = (x, y) => letters[Math.floor(x / 6)]?.[y - 2]?.[x % 6] === "1";
  let base = "";
  let name = "";
  for (const x of range(cols)) {
    const noise = ["", "", ""];
    let on = "";
    for (const y of range(rows)) {
      const d = square(left + x * p, top + y * p, s);
      base += d;
      if (lit(x, y)) on += d;
      const r = rand();
      if (r > 0.45) noise[r > 0.86 ? 2 : r > 0.68 ? 1 : 0] += d;
    }
    const fills = noise.map((d, i) => (d ? `<path d="${d}" fill="${c.squares[i + 1]}"/>` : "")).join("");
    name +=
      `<g class="noise motion" style="animation-delay:${n(x * 0.04)}s" opacity="0">${fills}</g>` +
      (on ? step("light", x * 0.04, `<path d="${on}" fill="${c.squares[4]}"/>`) : "");
  }
  const nameCells = range(cols).flatMap((x) => range(rows).filter((y) => lit(x, y)).map((y) => square(left + x * p, top + y * p, s))).join("");
  out += `<path d="${base}" fill="${c.squares[0]}"/>${name}`;
  out +=
    `<clipPath id="name"><path d="${nameCells}"/></clipPath>` +
    `<linearGradient id="shine"><stop offset="0" stop-color="${c.card}" stop-opacity="0"/><stop offset=".5" stop-color="${c.card}" stop-opacity=".6"/><stop offset="1" stop-color="${c.card}" stop-opacity="0"/></linearGradient>` +
    `<g clip-path="url(#name)" class="motion"><rect class="shine" x="${left - 200}" y="${top}" width="180" height="${n(rows * p)}" fill="url(#shine)"/></g>`;

  const below = top + rows * p + 48;
  out += step("fade", 2.6, text(left, below, config.role, { size: 25, fill: c.text, bold: true }));
  out += step("fade", 2.9, `<path d="${square(left, below + 24, 14)}" fill="${c.squares[3]}"/>` + text(left + 26, below + 38, config.location, { size: 21, fill: c.muted }));

  const css = `
.noise,.light,.shine{animation:${LOOP}s linear infinite both}
.noise{animation-name:noise}
.light{animation-name:light}
.shine{animation-name:shine;animation-delay:2.5s}
@keyframes noise{0%,5%{opacity:1}9%,89%{opacity:0}92%,100%{opacity:1}}
@keyframes light{0%,5%{opacity:0}8%,88%{opacity:1}91%,100%{opacity:0}}
@keyframes shine{0%,6%{transform:translateX(0)}24%,100%{transform:translateX(${FULL - left + 240}px)}}`;
  return card(FULL, 420, headerAlt(), out, theme, { css });
}
const headerAlt = () => `${config.name}. ${config.role}. ${config.location}`;

// ---------- about ----------

function about(theme) {
  const c = config.colors[theme];
  const rowH = 58;
  const top = 108;
  const last = config.about.length - 1;
  let out = heading("git log --graph", c);
  out += `<rect class="grow" x="${PAD + 6}" y="${top}" width="4" height="${last * rowH}" fill="${c.squares[2]}"/>`;
  config.about.forEach(({ message, date }, i) => {
    const y = top + i * rowH;
    const hash = createHash("sha1").update(message + date).digest("hex").slice(0, 7);
    let x = PAD + 44;
    let row = step("pop", i * 0.45, `<path d="${square(PAD - 3, y - 11, 22)}" fill="${c.squares[i === 0 ? 4 : 3]}" stroke="${c.card}" stroke-width="3"/>`);
    let line = text(x, y + 7, hash, { size: 21, fill: c.squares[3] });
    x += width(hash, 21) + 16;
    if (i === 0) {
      const head = "(HEAD -> main)";
      line += text(x, y + 7, head, { size: 21, fill: c.text, bold: true });
      x += width(head, 21) + 16;
    }
    line += text(x, y + 7, message, { size: 21, fill: c.text });
    line += text(FULL - PAD, y + 7, date, { size: 19, fill: c.muted, anchor: "end" });
    row += step("fade", i * 0.45 + 0.15, line);
    out += row;
  });
  return card(FULL, top + last * rowH + 48, aboutAlt(), out, theme);
}
const aboutAlt = () => `Giới thiệu: ${config.about.map((a) => `${a.message} (${a.date})`).join("; ")}`;

// ---------- stack ----------

function stack(theme) {
  const c = config.colors[theme];
  const gap = 16;
  const size = (FULL - 2 * PAD - 7 * gap) / 8;
  let out = heading("Công nghệ đã học và dùng", c);
  config.stack.forEach((tool, i) => {
    const x = PAD + (i % 8) * (size + gap);
    const y = 76 + Math.floor(i / 8) * (size + gap);
    out += step(
      "flip",
      i * 0.09,
      `<rect x="${n(x)}" y="${n(y)}" width="${n(size)}" height="${n(size)}" rx="12" fill="${c.squares[0]}"/>` +
        logo(tool, x + size / 2 - 25, y + 26, 50, c.squares[4]) +
        text(x + size / 2, y + size - 20, tool, { size: 17, fill: c.text, anchor: "middle" }),
    );
  });
  const lines = Math.ceil(config.stack.length / 8);
  return card(FULL, Math.round(76 + lines * (size + gap) - gap + PAD), stackAlt(), out, theme);
}
const stackAlt = () => `Công nghệ: ${config.stack.join(", ")}`;

// ---------- stats and languages ----------

const HALF_HEIGHT = 420;
const statRows = () => [
  ["Commit", data.stats.commits],
  ["PR", data.stats.pullRequests],
  ["Issue", data.stats.issues],
  ["Sao", data.stats.stars],
  ["Repo", data.stats.repos],
];

function stats(theme) {
  const c = config.colors[theme];
  const rows = statRows();
  const max = Math.max(1, ...rows.map(([, v]) => v));
  const slot = (HALF - 2 * PAD) / rows.length;
  const block = 16;
  const floor = 352;
  const maxBlocks = 13;
  let out = heading("Số liệu", c);
  rows.forEach(([label, value], i) => {
    const mid = PAD + slot * (i + 0.5);
    const count = value === 0 ? 0 : 1 + Math.round((maxBlocks - 1) * (Math.log(value + 1) / Math.log(max + 1)));
    // Two squares per layer make a tower.
    if (count === 0) out += `<path d="${square(mid - 17, floor - block, block)}${square(mid + 1, floor - block, block)}" fill="${c.squares[0]}"/>`;
    for (const k of range(count)) {
      const y = floor - (k + 1) * block - k * 2;
      const shade = c.squares[Math.min(4, 2 + Math.floor((k / maxBlocks) * 3))];
      out += step("drop", i * 0.18 + k * 0.1, `<path d="${square(mid - 17, y, block)}${square(mid + 1, y, block)}" fill="${shade}"/>`);
    }
    const peak = floor - Math.max(1, count) * (block + 2) - 10;
    out += step("fade", i * 0.18 + count * 0.1 + 0.1, text(mid, peak, number(value), { size: 23, fill: c.text, bold: true, anchor: "middle" }));
    out += text(mid, floor + 32, label, { size: 19, fill: c.muted, anchor: "middle" });
  });
  return card(HALF, HALF_HEIGHT, statsAlt(), out, theme, { sample: !real });
}
const sampleNote = () => (real ? "" : " (dữ liệu mẫu)");
const statsAlt = () => `Số liệu GitHub${sampleNote()}: ${statRows().map(([l, v]) => `${l} ${number(v)}`).join(", ")}`;

function languages(theme) {
  const c = config.colors[theme];
  const pitch = 30;
  const top = 78;
  const colorOf = (l) => l.color ?? c.muted;
  const cells = data.languages.flatMap((l) => range(l.percent).map(() => colorOf(l)));
  let out = heading("Ngôn ngữ", c);
  out += `<path d="${range(100).map((i) => square(PAD + (i % 10) * pitch, top + Math.floor(i / 10) * pitch, 25)).join("")}" fill="${c.squares[0]}"/>`;
  cells.forEach((color, i) => {
    out += step("pop", i * 0.025, `<path d="${square(PAD + (i % 10) * pitch, top + Math.floor(i / 10) * pitch, 25)}" fill="${color}"/>`);
  });
  let seen = 0;
  data.languages.forEach((l, i) => {
    const y = top + 18 + i * 36;
    const x = PAD + 10 * pitch + 26;
    out += step(
      "fade",
      seen * 0.025,
      `<path d="${square(x, y - 14, 16)}" fill="${colorOf(l)}"/>` +
        text(x + 26, y, l.name === "Other" ? "Khác" : l.name, { size: 18, fill: c.text }) +
        text(HALF - PAD, y, `${l.percent}%`, { size: 18, fill: c.muted, anchor: "end" }),
    );
    seen += l.percent;
  });
  return card(HALF, HALF_HEIGHT, languagesAlt(), out, theme, { sample: !real });
}
const languagesAlt = () => `Ngôn ngữ${sampleNote()}: ${data.languages.map((l) => `${l.name === "Other" ? "Khác" : l.name} ${l.percent}%`).join(", ")}`;

// ---------- streak ----------

const spanText = (s) => (s.length === 0 ? "chưa có" : s.length === 1 ? longDate(s.start) : `${longDate(s.start)} - ${longDate(s.end)}`);

function streak(theme) {
  const c = config.colors[theme];
  const { days, total, longest, current } = data.calendar;
  const pitch = 16;
  const top = 112;
  const offset = days.length ? new Date(days[0].date).getUTCDay() : 0;
  const place = (i) => [PAD + Math.floor((i + offset) / 7) * pitch, top + ((i + offset) % 7) * pitch];
  let out = heading("Một năm trên GitHub", c);

  // The graph ripples in one week at a time.
  const weeks = new Map();
  let lastMonth = "";
  let lastLabel = -99;
  days.forEach((day, i) => {
    const [x, y] = place(i);
    const week = Math.floor((i + offset) / 7);
    const levels = weeks.get(week) ?? ["", "", "", "", ""];
    levels[day.level] += square(x, y, 13);
    weeks.set(week, levels);
    const month = day.date.slice(5, 7);
    if (month !== lastMonth && (i + offset) % 7 === 0) {
      if (x - lastLabel >= 42) {
        out += text(x, top - 12, `T${+month}`, { size: 15, fill: c.muted });
        lastLabel = x;
      }
      lastMonth = month;
    }
  });
  out += `<path d="${days.map((_, i) => square(...place(i), 13)).join("")}" fill="${c.squares[0]}"/>`;
  for (const [week, levels] of weeks) {
    const paths = levels.map((d, l) => (d && l > 0 ? `<path d="${d}" fill="${c.squares[l]}"/>` : "")).join("");
    if (paths) out += step("fade", week * 0.025, paths);
  }

  // Then the longest streak lights up day by day.
  const from = days.findIndex((d) => d.date === longest.start);
  const each = Math.min(0.12, 2.2 / Math.max(1, longest.length));
  for (const k of range(from < 0 ? 0 : longest.length)) {
    const [x, y] = place(from + k);
    out += step("pop", 1.5 + k * each, `<path d="${square(x + 0.5, y + 0.5, 12)}" fill="${c.squares[4]}" stroke="${c.text}" stroke-width="2"/>`);
  }

  const x = 946;
  out += `<path d="M${x - 24} 78V${top + 7 * pitch + 32}" stroke="${c.border}" stroke-width="2"/>`;
  const yearSpan = days.length ? `${longDate(days[0].date)} - ${longDate(days.at(-1).date)}` : "";
  [
    [number(total), "đóng góp trong năm", yearSpan],
    [`${current.length} ngày`, "chuỗi hiện tại", spanText(current)],
    [`${longest.length} ngày`, "chuỗi dài nhất", spanText(longest)],
  ].forEach(([value, label, dates], i) => {
    const y = 98 + i * 66;
    out += step(
      "fade",
      0.4 + i * 0.35,
      text(x, y, value, { size: 24, fill: c.text, bold: true }) +
        text(x + width(value, 24) + 12, y, label, { size: 16, fill: c.text }) +
        text(x, y + 24, dates, { size: 16, fill: c.muted }),
    );
  });

  // Legend under the graph.
  const ly = top + 7 * pitch + 30;
  out += text(PAD, ly, "Ít", { size: 15, fill: c.muted });
  c.squares.forEach((f, i) => (out += `<path d="${square(PAD + 26 + i * 17, ly - 12, 13)}" fill="${f}"/>`));
  out += text(PAD + 118, ly, "Nhiều", { size: 15, fill: c.muted });
  out += `<path d="${square(PAD + 196, ly - 12, 12)}" fill="${c.squares[4]}" stroke="${c.text}" stroke-width="2"/>` + text(PAD + 216, ly, "Chuỗi dài nhất", { size: 15, fill: c.muted });
  return card(FULL, 290, streakAlt(), out, theme, { sample: !real });
}
const streakAlt = () => {
  const { total, current, longest } = data.calendar;
  return `Hoạt động trong năm${sampleNote()}: ${number(total)} đóng góp, chuỗi hiện tại ${current.length} ngày, chuỗi dài nhất ${longest.length} ngày (${spanText(longest)})`;
};

// ---------- projects, links, footer ----------

function projectsHeading(theme) {
  const c = config.colors[theme];
  let out = heading("Dự án", c);
  const rand = random(21);
  for (const x of range(30)) {
    let d = "";
    for (const y of range(2)) if (rand() > 0.35) d += square(FULL - PAD - (30 - x) * 18, 22 + y * 18, 15);
    if (d) out += step("pop", x * 0.05, `<path d="${d}" fill="${c.squares[1 + Math.floor(rand() * 4)]}"/>`);
  }
  return card(FULL, 78, "Dự án", out, theme);
}

const projectAlt = (p) => `${p.name}: ${p.description}`;

function project(p, theme) {
  const c = config.colors[theme];
  let out = step("pop", 0, `<path d="${square(PAD, 33, 20)}" fill="${c.squares[3]}"/>`) + step("fade", 0.15, text(PAD + 32, 51, p.name, { size: 25, fill: c.text, bold: true }));
  wrap(p.description, 19, HALF - 2 * PAD).forEach((line, i) => {
    out += step("fade", 0.4 + i * 0.25, text(PAD, 92 + i * 29, line, { size: 19, fill: c.muted }));
  });
  let x = PAD;
  let delay = 1.2;
  if (p.language) {
    out += step("pop", delay, `<path d="${square(x, 195, 16)}" fill="${LANGUAGE_COLORS[p.language] ?? c.squares[2]}"/>`) + step("fade", delay, text(x + 25, 209, p.language, { size: 18, fill: c.text }));
    x += 25 + width(p.language, 18) + 24;
  }
  for (const tag of p.tags) {
    delay += 0.15;
    const w = width(tag, 17) + 22;
    out += step("pop", delay, `<rect x="${n(x)}" y="188" width="${n(w)}" height="31" rx="7" fill="${c.squares[0]}"/>` + text(x + w / 2, 209, tag, { size: 17, fill: c.text, anchor: "middle" }));
    x += w + 10;
  }
  return card(HALF, 244, projectAlt(p), out, theme);
}

function link(l, theme) {
  const c = config.colors[theme];
  const w = 300;
  const total = 34 + 14 + width(l.label, 24);
  const x = (w - total) / 2;
  const out = step("pop", 0.1, logo(l.label, x, 28, 34, c.squares[theme === "light" ? 3 : 4])) + step("fade", 0.35, text(x + 48, 53, l.label, { size: 24, fill: c.text, bold: true }));
  return card(w, 90, l.label, out, theme);
}

function footer(theme) {
  const c = config.colors[theme];
  const command = "git push origin main";
  const pitch = 24;
  const count = Math.floor((FULL - 2 * PAD) / pitch);
  let out = text(PAD, 54, "$", { size: 23, fill: c.squares[3], bold: true });
  [...command].forEach((ch, i) => {
    if (ch !== " ") out += step("fade", i * 0.05, text(PAD + 28 + i * 13.8, 54, ch, { size: 23, fill: c.text }));
  });
  out += `<path d="${range(count).map((i) => square(PAD + i * pitch, 78, 20)).join("")}" fill="${c.squares[0]}"/>`;
  for (const i of range(count)) {
    out += step("pop", 1.1 + i * 0.035, `<path d="${square(PAD + i * pitch, 78, 20)}" fill="${c.squares[1 + Math.min(3, Math.floor((i / count) * 4))]}"/>`);
  }
  out += step("fade", 3, text(PAD, 134, "Everything up-to-date", { size: 21, fill: c.muted }));
  return card(FULL, 164, footerAlt, out, theme);
}
const footerAlt = "git push origin main: Everything up-to-date";

// ---------- sample data ----------

function sampleData() {
  const rand = random(3);
  const days = range(365).map((i) => {
    const count = rand() < 0.45 && !(i > 250 && i < 263) ? 0 : 1 + Math.floor(rand() * 9);
    return { date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), count, level: Math.ceil(count / 2.5) };
  });
  days[250].count = days[250].level = days[263].count = days[263].level = 0;
  days[362].count = days[362].level = 0;
  for (const i of [363, 364]) Object.assign(days[i], { count: 3, level: 2 });
  return {
    stats: { commits: 420, pullRequests: 24, issues: 6, stars: 3, repos: 60, followers: 0 },
    languages: [
      { name: "Java", color: "#b07219", percent: 46 }, { name: "JavaScript", color: "#f1e05a", percent: 20 },
      { name: "HTML", color: "#e34c26", percent: 13 }, { name: "CSS", color: "#663399", percent: 10 },
      { name: "TypeScript", color: "#3178c6", percent: 8 }, { name: "C", color: "#555555", percent: 3 },
    ],
    calendar: {
      total: days.reduce((sum, d) => sum + d.count, 0),
      days,
      longest: { start: days[251].date, end: days[262].date, length: 12 },
      current: { start: days[363].date, end: days[364].date, length: 2 },
    },
  };
}

// ---------- write everything ----------

const cards = [
  { file: "header", alt: headerAlt(), size: 100, draw: header },
  { file: "about", alt: aboutAlt(), size: 100, draw: about },
  { file: "stack", alt: stackAlt(), size: 100, draw: stack },
  { file: "stats", alt: statsAlt(), size: 49, draw: stats },
  { file: "languages", alt: languagesAlt(), size: 49, draw: languages },
  { file: "streak", alt: streakAlt(), size: 100, draw: streak },
  { file: "projects", alt: "Dự án", size: 100, draw: projectsHeading },
  ...config.projects.map((p, i) => ({ file: `project-${i + 1}`, alt: projectAlt(p), size: 49, href: p.url, draw: (t) => project(p, t) })),
  ...config.links.map((l) => ({ file: `link-${l.label.toLowerCase()}`, alt: l.label, size: 23, href: l.url, draw: (t) => link(l, t) })),
  { file: "footer", alt: footerAlt, size: 100, draw: footer },
];

await rm(here("./cards/"), { recursive: true, force: true });
await mkdir(here("./cards/"), { recursive: true });
for (const c of cards) {
  for (const theme of ["light", "dark"]) await writeFile(here(`./cards/${c.file}-${theme}.svg`), await c.draw(theme));
}

const picture = (c) => {
  const img =
    `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${c.file}-dark.svg">` +
    `<img src="profile/cards/${c.file}-light.svg" width="${c.size}%" alt="${esc(c.alt)}"></picture>`;
  return c.href ? `<a href="${esc(c.href)}">${img}</a>` : img;
};

// Cards that share a row share a paragraph.
const rows = [];
for (const c of cards) {
  const row = rows.at(-1);
  if (row && row[0].size === c.size && c.size < 100 && row.length < Math.floor(100 / c.size)) row.push(c);
  else rows.push([c]);
}
await writeFile(
  here("../README.md"),
  "<!-- File này do profile/render.mjs tạo ra. Muốn sửa nội dung thì sửa profile/config.json. -->\n\n" +
    rows.map((row) => `<p align="center">\n${row.map(picture).join("\n")}\n</p>`).join("\n\n") +
    "\n",
);
console.log(`Drew ${cards.length * 2} cards${real ? "" : " with sample data"}.`);
