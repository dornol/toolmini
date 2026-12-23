// IEEE 등록부(MA-L oui.csv·MA-M mam.csv·MA-S oui36.csv)에서 src/lib/oui/ 를 만든다: 「접두사(16진 6·7·9자)\t회사」 줄을 접두사 순으로 크기가 비슷한 조각(c00.ts…)과 조각 첫 접두사 목록(index.ts)
// node scripts/oui.mjs [CSV 폴더 — 없으면 standards-oui.ieee.org 에서 받음]
import fs from "node:fs";

const FILES = [
  ["oui.csv", "https://standards-oui.ieee.org/oui/oui.csv"],
  ["mam.csv", "https://standards-oui.ieee.org/oui28/mam.csv"],
  ["oui36.csv", "https://standards-oui.ieee.org/oui36/oui36.csv"],
];

/** RFC 4180 CSV (따옴표 안의 쉼표·줄바꿈·"") */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** 등록부 CSV 들 → [접두사, 회사] (회사 이름의 겹친 공백·앞뒤 공백 정리) */
export function entries(texts) {
  const out = new Map();
  for (const t of texts) {
    const [head, ...rows] = parseCsv(t.replace(/^﻿/, ""));
    const ia = head.indexOf("Assignment"), io = head.indexOf("Organization Name");
    for (const r of rows) {
      if (r.length < 3 || !/^[0-9A-F]{6,9}$/.test(r[ia])) continue;
      out.set(r[ia], r[io].replace(/\s+/g, " ").trim());
    }
  }
  return [...out].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** 접두사 순 항목을 크기가 비슷한 조각으로 → [조각의 첫 접두사, 줄들][]
 * (찾을 때 9·7·6자 접두사마다 「첫 접두사 ≤ 그 글」인 마지막 조각을 보므로, 70B3D5 처럼 MA-S 가 수천 개인 블록도 나눠도 된다) */
export function chunks(e, target = 60000) {
  const out = [];
  let size = Infinity;
  for (const [p, o] of e) {
    if (size >= target) {
      out.push([p, []]);
      size = 0;
    }
    out.at(-1)[1].push(`${p}\t${o}`);
    size += p.length + o.length + 2;
  }
  return out;
}

/** 조각 파일(c00.ts…)과 index.ts 를 out 폴더(URL, / 로 끝남)에 쓴다. 항목이 그대로면 index.ts 의 날짜를 그대로 둔다 → { date, parts } */
export function writeOui(e, out, today, target = 60000) {
  const parts = chunks(e, target);
  // 항목이 그대로면 날짜도 그대로 (자료 갱신 작업이 날짜만 바뀐 PR 을 만들지 않게)
  const old = fs.existsSync(new URL("index.ts", out)) ? fs.readFileSync(new URL("index.ts", out), "utf8") : "";
  const oldBody = fs.existsSync(out) ? fs.readdirSync(out).filter((f) => /^c\d+\.ts$/.test(f)).sort().map((f) => fs.readFileSync(new URL(f, out), "utf8")).join("") : "";
  const same = oldBody.includes("export default") && parts.map(([, l]) => JSON.stringify(l.join("\n"))).every((b) => oldBody.includes(b)) && old.includes(`OUI_COUNT = ${e.length};`);
  const date = (same && /OUI_DATE = '([\d-]+)'/.exec(old)?.[1]) || today;
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out);
  const head = "// scripts/oui.mjs 가 IEEE 등록부(MA-L·MA-M·MA-S)에서 만든 파일 — 손으로 고치지 않는다\n";
  parts.forEach(([, lines], i) => fs.writeFileSync(new URL(`c${String(i).padStart(2, "0")}.ts`, out), head + `// 「접두사\\t회사」 줄 (접두사 6자 MA-L·7자 MA-M·9자 MA-S, 사전 순)\nexport default ${JSON.stringify(lines.join("\n"))};\n`));
  fs.writeFileSync(
    new URL("index.ts", out),
    head +
      `// 조각마다 첫 접두사: 찾는 MAC 의 9·7·6자 접두사가 들어갈 조각만 불러온다 (전체 gzip 약 570KB, 조각 하나 약 20KB)\n` +
      `export const OUI_DATE = '${date}';\nexport const OUI_COUNT = ${e.length};\nexport const STARTS: string[] = ${JSON.stringify(parts.map((p) => p[0]))};\n` +
      `export const CHUNKS: (() => Promise<{ default: string }>)[] = [\n${parts.map((_, i) => `\t() => import('./c${String(i).padStart(2, "0")}.js')`).join(",\n")}\n];\n`
  );
  return { date, parts };
}

if (process.argv[1]?.endsWith("oui.mjs")) {
  const dir = process.argv[2];
  const texts = [];
  for (const [f, url] of FILES) {
    if (dir) texts.push(fs.readFileSync(`${dir}/${f}`, "utf8"));
    else {
      const r = await fetch(url, { headers: { "user-agent": "toolmini-data-refresh" } });
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      texts.push(await r.text());
    }
  }
  const e = entries(texts);
  if (e.length < 40000) throw new Error(`항목이 ${e.length}개뿐 — 등록부를 제대로 받지 못한 듯`);
  const { date, parts } = writeOui(e, new URL("../src/lib/oui/", import.meta.url), new Date().toISOString().slice(0, 10));
  console.log(`${e.length} 항목, ${parts.length} 조각, ${date}`);
}
