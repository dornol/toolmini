// rendered.json(cmark-gfm 이 md 를 다시 그린 HTML)과 원래 HTML 비교
import fs from "node:fs";
import crypto from "node:crypto";
import { cases } from "./cases.mjs";

/** 보이는 차이가 없는 것만 지운다: 태그 사이 공백, 줄 끝 공백, 속성 따옴표·순서는 cmark 가 같게 낸다 */
export const norm = (h) =>
  h
    .replace(/\s+/g, " ")
    .replace(/ ?(<\/?(p|li|ul|ol|blockquote|h[1-6]|pre|table|thead|tbody|tr|th|td|hr|div|details|summary)\b[^>]*>) ?/g, "$1")
    .replace(/<br \/>/g, "<br>")
    .trim();

/** htmlToMarkdown 으로 md 를 만들어 저장본의 해시와 맞는지(아니면 make.sh 를 다시), 다시 그린 HTML 이 원래와 같은지 */
export function compare(htmlToMarkdown, rendered) {
  const res = [];
  for (const [k, html, e] of cases()) {
    const md = htmlToMarkdown(html);
    const r = rendered[k];
    if (!r) throw new Error(`${k}: rendered.json 에 없음 — make.sh 를 다시`);
    const h = crypto.createHash("sha256").update(md).digest("hex").slice(0, 16);
    if (h !== r.md) throw new Error(`${k}: md 가 rendered.json 을 만들 때와 다름 — sh tests/fixtures/html2md/make.sh`);
    res.push({ k, md, html, got: r.html, same: norm(r.html) === norm(html), section: e?.section });
  }
  return res;
}
