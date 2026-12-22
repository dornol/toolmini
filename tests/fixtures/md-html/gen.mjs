// /md-to-pdf HTML 저장 기준 자료: 제목 앵커(slug)와 내보낸 HTML 문서 → cases.json, docs/*.html
// make.sh 가 github-slugger 2 와 W3C Nu HTML Checker 로 본다. node_modules/.bin/jiti gen.mjs [docs 폴더]
import fs from "node:fs";
import path from "node:path";
import { slugger, standaloneHtml } from "../../../src/lib/md-html.ts";
import { renderMarkdown } from "../../../src/lib/md-render.ts";
import { docStyle } from "../../../src/routes/md-to-pdf/doc-style.ts";

export const HEADINGS = [
  "Intro", "Intro", "Intro-1", "Intro", "설치 방법", "설치 방법!", "API (v2) 사용법", "C++ & C#", "Hello, World?", "  spaces  around  ",
  "under_score", "dash-dash--", "Ünïcödé Çafé", "日本語の見出し", "emoji 🚀 rocket", "", "", "100%", "$ref & #anchor", "Tab\there",
  "MixedCASE Title", "점.점.점", "괄호(포함)", "slash/path", "quote's \"double\"", "a—b–c", "·가운뎃점·", "x + y = z", "~tilde~", "**bold**",
];

export const DOCS = {
  basic: `# 배포 안내\n\n소개 문단입니다. **굵게**, *기울임*, \`code\`.\n\n## 준비\n\n- 항목 1\n- 항목 2\n  - 하위\n\n## 준비\n\n1. 첫째\n2. 둘째\n\n### 세부 & 참고\n\n> 인용문\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n\`\`\`js\nconst x = 1 < 2;\n\`\`\`\n\n---\n\n[링크](https://example.com) ![그림](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==)\n`,
  skip: `### 셋째 단계부터\n\n# 첫째\n\n### 건너뜀\n\n## 둘째\n\n#### 넷째는 목차에 없음\n`,
  tasks: `# 할 일\n\n- [x] 끝남\n- [ ] 남음\n\n<div class="pagebreak"></div>\n\n## 다음 쪽\n\n각주 없는 문단 <b>HTML</b> 섞임.\n`,
  empty: ``,
};

export function cases() {
  const s = slugger();
  return { slugs: HEADINGS.map((h) => [h, s(h)]) };
}

export function docs() {
  const css = docStyle({ pageSize: "A4", margin: "18mm", fontSize: 15, pageNumbers: true });
  return Object.fromEntries(Object.entries(DOCS).map(([k, md]) => [k, standaloneHtml({ title: k === "empty" ? "" : `${k} 문서 <&>`, css, body: renderMarkdown(md), toc: k !== "tasks" })]));
}

if (process.argv[1]?.endsWith("gen.mjs")) {
  const dir = process.argv[2] ?? path.join(path.dirname(new URL(import.meta.url).pathname), "docs");
  fs.mkdirSync(dir, { recursive: true });
  for (const [k, html] of Object.entries(docs())) fs.writeFileSync(path.join(dir, `${k}.html`), html);
  fs.writeFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "cases.json"), JSON.stringify(cases(), null, 1) + "\n");
}
