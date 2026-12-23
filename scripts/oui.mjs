// IEEE 등록부(MA-L oui.csv·MA-M mam.csv·MA-S oui36.csv)에서 src/lib/oui-data.ts 를 만든다: 「접두사(16진 6·7·9자)\t회사」 줄, 접두사 순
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

if (process.argv[1]?.endsWith("oui.mjs")) {
  const dir = process.argv[2];
  const texts = [];
  for (const [f, url] of FILES) texts.push(dir ? fs.readFileSync(`${dir}/${f}`, "utf8") : await (await fetch(url)).text());
  const e = entries(texts);
  const body = e.map(([p, o]) => `${p}\t${o}`).join("\n");
  const date = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(
    new URL("../src/lib/oui-data.ts", import.meta.url),
    `// scripts/oui.mjs 가 IEEE 등록부(MA-L·MA-M·MA-S)에서 만든 파일 — 손으로 고치지 않는다\n` +
      `export const OUI_DATE = '${date}';\nexport const OUI_COUNT = ${e.length};\n// 「접두사\\t회사」 줄 (접두사 6자 MA-L·7자 MA-M·9자 MA-S, 사전 순)\nexport const OUI = ${JSON.stringify(body)};\n`
  );
  console.log(`${e.length} 항목, ${date}`);
}
