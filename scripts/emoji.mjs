// 유니코드 emoji-test.txt(완전한 꼴만, 피부색 변형은 빼고 기본 이모지에 「피부색 됨」 표시)와 CLDR 한국어·영어 이름·키워드에서 src/lib/emoji-data.ts 를 만든다
// node scripts/emoji.mjs [자료 폴더: emoji-test.txt, ko.json, ko-derived.json, en.json, en-derived.json — 없으면 unicode.org·cldr-json 에서 받음]
import fs from "node:fs";

const SRC = {
  "emoji-test.txt": "https://unicode.org/Public/emoji/latest/emoji-test.txt",
  "ko.json": "https://raw.githubusercontent.com/unicode-org/cldr-json/main/cldr-json/cldr-annotations-full/annotations/ko/annotations.json",
  "ko-derived.json": "https://raw.githubusercontent.com/unicode-org/cldr-json/main/cldr-json/cldr-annotations-derived-full/annotationsDerived/ko/annotations.json",
  "en.json": "https://raw.githubusercontent.com/unicode-org/cldr-json/main/cldr-json/cldr-annotations-full/annotations/en/annotations.json",
  "en-derived.json": "https://raw.githubusercontent.com/unicode-org/cldr-json/main/cldr-json/cldr-annotations-derived-full/annotationsDerived/en/annotations.json",
};
const TONES = /[\u{1F3FB}-\u{1F3FF}]/u;

/** emoji-test.txt → [{ e, group, sub, version, name, toneable }] (fully-qualified 만, 피부색 변형은 기본에 합침) */
export function parseEmojiTest(text) {
  const out = [];
  const byBase = new Map();
  let group = "", sub = "";
  for (const l of text.split("\n")) {
    let m;
    if ((m = /^# group: (.+)$/.exec(l))) group = m[1].trim();
    else if ((m = /^# subgroup: (.+)$/.exec(l))) sub = m[1].trim();
    else if ((m = /^([0-9A-F ]+?)\s+;\s+fully-qualified\s+#\s+(\S+)\s+E(\d+\.\d+)\s+(.+)$/.exec(l))) {
      const e = m[2];
      if (group === "Component") continue;
      if (TONES.test(e)) {
        const base = e.replace(/[\u{1F3FB}-\u{1F3FF}]/gu, "");
        const b = byBase.get(base) ?? byBase.get(base.replace(/️/g, "")) ?? byBase.get(base + "️");
        // 모든 피부색이 1F3FB(가장 밝은 색) 인 변형을 틀로: 1F3FB 자리를 ~ 로
        if (b && /^[^\u{1F3FC}-\u{1F3FF}]*$/u.test(e) && !b.tone) b.tone = e.replace(/\u{1F3FB}/gu, "~");
        continue;
      }
      const it = { e, group, sub, version: m[3], name: m[4].trim(), tone: "" };
      out.push(it);
      byBase.set(e, it);
      byBase.set(e.replace(/️/g, ""), it);
    }
  }
  return out;
}

const ann = (j) => (j.annotations ?? j.annotationsDerived).annotations;
/** CLDR 키는 FE0F 없이 쓰는 일이 있다 */
const look = (a, e) => a[e] ?? a[e.replace(/️/g, "")];

export function build(files) {
  const list = parseEmojiTest(files["emoji-test.txt"]);
  const ko = { ...ann(JSON.parse(files["ko-derived.json"])), ...ann(JSON.parse(files["ko.json"])) };
  const en = { ...ann(JSON.parse(files["en-derived.json"])), ...ann(JSON.parse(files["en.json"])) };
  const groups = [...new Set(list.map((x) => x.group))];
  const subs = [...new Set(list.map((x) => x.sub))];
  const version = /^# Version: (\S+)/m.exec(files["emoji-test.txt"])?.[1] ?? "";
  const rows = list.map((x) => {
    const k = look(ko, x.e);
    const n = look(en, x.e);
    const koName = k?.tts?.[0] ?? "";
    const kw = (k?.default ?? []).filter((w) => w !== koName);
    const enKw = (n?.default ?? []).filter((w) => w !== (n?.tts?.[0] ?? x.name));
    return [x.e, groups.indexOf(x.group), subs.indexOf(x.sub), koName, kw.join("|"), n?.tts?.[0] ?? x.name, enKw.join("|"), x.version, x.tone];
  });
  return { version, groups, subs, rows };
}

if (process.argv[1]?.endsWith("emoji.mjs")) {
  const dir = process.argv[2];
  const files = {};
  for (const [f, url] of Object.entries(SRC)) {
    if (dir && fs.existsSync(`${dir}/${f}`)) files[f] = fs.readFileSync(`${dir}/${f}`, "utf8");
    else {
      const r = await fetch(url, { headers: { "user-agent": "toolmini-data-refresh" } });
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      files[f] = await r.text();
    }
  }
  const d = build(files);
  fs.writeFileSync(
    new URL("../src/lib/emoji-data.ts", import.meta.url),
    `// scripts/emoji.mjs 가 유니코드 emoji-test.txt 와 CLDR 한국어·영어 이름에서 만든 파일 — 손으로 고치지 않는다\n` +
      `export const EMOJI_VERSION = ${JSON.stringify(d.version)};\nexport const GROUPS: string[] = ${JSON.stringify(d.groups)};\nexport const SUBGROUPS: string[] = ${JSON.stringify(d.subs)};\n` +
      `// [이모지, 그룹, 하위 그룹, 한국어 이름, 한국어 키워드(|), 영어 이름, 영어 키워드(|), 이모지 버전, 피부색 틀(~ 자리에 1F3FB~1F3FF, 없으면 빈 글)]\n` +
      `export const EMOJI: [string, number, number, string, string, string, string, string, string][] = [\n${d.rows.map((r) => JSON.stringify(r)).join(",\n")}\n];\n`
  );
  // 시험용: 피부색이 하나로 같은 fully-qualified 변형 전부 (tests/unit/emoji.test.mjs 가 피부색 틀과 맞춤)
  const toned = [];
  for (const l of files["emoji-test.txt"].split("\n")) {
    const m = /^[0-9A-F ]+?\s+;\s+fully-qualified\s+#\s+(\S+)/.exec(l);
    if (m && /[\u{1F3FB}-\u{1F3FF}]/u.test(m[1]) && new Set(m[1].match(/[\u{1F3FB}-\u{1F3FF}]/gu)).size === 1) toned.push(m[1]);
  }
  fs.writeFileSync(new URL("../tests/fixtures/emoji/toned.txt", import.meta.url), toned.join("\n") + "\n");
  const noKo = d.rows.filter((r) => !r[3]).length;
  console.log(`${d.rows.length} 개 (Emoji ${d.version}), 한국어 이름 없음 ${noKo}`);
}
