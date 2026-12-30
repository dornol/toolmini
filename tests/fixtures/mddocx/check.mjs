// make.sh 결과 판정 (단위 시험·Docker 시험이 함께 쓴다): pandoc 이 우리 docx 를 읽은 것(<이름>.pandoc.md)이
// 원래 md 를 읽은 것(<이름>.ref.md)과 같은지, Open XML SDK 스키마 오류가 없는지, LibreOffice 가 열어 쪽을 나눴는지
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

export const CASES = [
  "basic",
  "code",
  "edge",
  "images",
  "lists",
  "quotes",
  "tables",
];

/**
 * docx 로는 원래 같게 돌아올 수 없는 것만 맞춘다:
 * - 코드 블록의 언어 이름(docx 에 자리가 없다): 둘 다 들여 쓴 코드로. mermaid 는 그림으로 들어가므로 [그림 mermaid]
 * - 문서 안 링크 [글](#id): 글자로 (미리보기에도 제목 id 가 없다)
 * - 그림 주소(docx 안의 media/…)와 넣지 못한 그림의 알림 글: [그림 대체 글]
 * - \pagebreak (pandoc 의 GFM 에는 쪽 나눔이 없다), 목록 항목 사이 빈 줄(docx 에는 촘촘한·느슨한 목록 구분이 없다)
 * - 인용 속 목록: pandoc 은 Quote 스타일 목록 문단을 "목록 속 인용"으로 읽는다 (Word 화면은 같다)
 */
export function normalize(md) {
  let s = md.replace(/\r\n/g, "\n");
  // 울타리 코드(목록·인용 안이면 그 앞머리 "  "·"> " 째) → 같은 앞머리 + 4칸 들여 쓴 코드
  s = s.replace(
    /^([ >]*)``` ?([\w-]*)\n([\s\S]*?)^\1```\n/gm,
    (_, pre, lang, body) =>
      lang === "mermaid"
        ? `${pre}[그림 mermaid]\n`
        : body
            .replace(/\n$/, "")
            .split("\n")
            .map((l) => {
              const t = l.startsWith(pre) ? l.slice(pre.length) : l;
              return t ? `${pre}    ${t}` : pre;
            })
            .join("\n") + "\n",
  );
  // 문서 안 링크 [글](#id): 미리보기도 제목에 id 를 달지 않아 어디로도 가지 않는다. docx 는 글자로만 둔다
  s = s.replace(/\[([^\]]*)\]\(#[^)]*\)/g, "$1");
  s = s.replace(/<img [^>]*?alt="([^"]*)"[^>]*\/>/g, "[그림 $1]");
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "[그림 $1]");
  s = s.replace(/\\\[그림: ([^\]\\]*)\\\]/g, "[그림 $1]");
  s = s.replace(
    /\\!\[\\\[([^\]|\\]+?)(?:\\\|\d+(?:x\d+)?)?\\\]\\\]/g,
    "[그림 $1]",
  );
  s = s.replace(/^\\pagebreak$/gm, "");
  s = s.replace(/^- > /gm, "> - ");
  return s
    .split("\n")
    .map((l) => l.replace(/\s+$/, "").replace(/^(\s*)(\d+\.|-)\s+/, "$1$2 "))
    .filter((l) => l.trim())
    .join("\n");
}

export function checkMdDocx(dir) {
  const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
  for (const c of CASES)
    assert.equal(
      normalize(read(`${c}.pandoc.md`)),
      normalize(read(`${c}.ref.md`)),
      `${c}: pandoc 이 읽은 docx 가 원래 md 와 다르다`,
    );
  assert.deepEqual(
    read("validate.txt").trim().split("\n"),
    CASES.map((c) => `${c}.docx: 0`),
    "Open XML SDK 스키마 오류",
  );
  // \pagebreak 가 있는 images 만 두 쪽
  assert.deepEqual(
    read("lo-pages.txt").trim().split("\n"),
    CASES.map((c) => `${c}: ${c === "images" ? 2 : 1}`),
    "LibreOffice PDF 쪽 수",
  );
  assert.equal(read("images.notes.txt").trim(), "그림을 넣지 못함: none.png");
  for (const c of CASES.filter((c) => c !== "images"))
    assert.equal(read(`${c}.notes.txt`).trim(), "", c);
}

/**
 * make-browser.sh 결과: 세 브라우저 모두, 그리고 canvas 를 일부러 더럽힌 실행(tainted)에서도
 * - 오류 없이 doc.docx 를 받는다
 * - 올린 PNG·JPEG·GIF 는 그대로, xmlns 없는 SVG 는 2배 PNG(80×40, 문서 속 40×20), WebP 는 PNG, data: 그림도 들어간다
 * - mermaid 예제는 모두 비어 있지 않은 PNG 그림으로 (쪽 폭 657px 보다 넓으면 줄여서). mermaid 13 은 글자를 SVG 로만 그려
 *   foreignObject 를 막는 브라우저(더럽힌 실행)에서도 canvas 가 거부하는 그림이 없다
 * - 웹 주소 그림과 없는 그림은 [그림: …] 자리와 알림
 */
export const UPLOADED = [
  { type: "png", px: { w: 12, h: 8 }, doc: [12, 8], ink: 1 },
  { type: "png", px: { w: 80, h: 40 }, doc: [40, 20], ink: 1 },
  { type: "jpg", px: { w: 16, h: 10 }, doc: [16, 10], ink: 1 },
  { type: "gif", px: { w: 1, h: 1 }, doc: [1, 1], ink: 1 },
  { type: "png", px: { w: 10, h: 6 }, doc: [10, 6], ink: 1 },
  { type: "png", px: { w: 12, h: 8 }, doc: [12, 8], ink: 1 },
];
export function checkBrowsers(dir, examples) {
  for (const b of ["chromium", "firefox", "webkit"]) {
    const r = JSON.parse(
      fs.readFileSync(path.join(dir, `browser-${b}.json`), "utf8"),
    );
    for (const [run, o] of [
      ["", r],
      [" (canvas 더럽힘)", r.tainted],
    ]) {
      const at = b + run;
      assert.ok(o, `${at}: 결과 없음`);
      assert.deepEqual(o.errors, [], `${at}: 페이지 오류`);
      assert.equal(o.file, "doc.docx", at);
      assert.deepEqual(
        o.images.slice(0, UPLOADED.length),
        UPLOADED,
        `${at}: 올린 그림 (PNG·SVG·JPEG·GIF·WebP·data:)`,
      );
      const diagrams = o.images.slice(UPLOADED.length);
      assert.equal(diagrams.length, examples.length, `${at}: mermaid 그림 수`);
      for (const [i, d] of diagrams.entries()) {
        const what = `${at} ${examples[i].name}: ${JSON.stringify(d)}`;
        assert.equal(d.type, "png", what);
        // 2배로 그렸다: 문서 속 크기(쪽 폭까지로 줄임)보다 픽셀이 많다. 하얗게 빈 그림이 아니다
        assert.ok(
          d.px.w >= d.doc[0] &&
            d.px.h >= d.doc[1] &&
            d.doc[0] <= 657 &&
            d.doc[1] > 20,
          what,
        );
        assert.ok(d.ink >= 0.02, `${what}: 비어 있다`);
      }
      assert.deepEqual(
        o.headings,
        ["Heading1 문서 제목", ...examples.map((e) => `Heading2 ${e.name}`)],
        `${at}: 제목`,
      );
      assert.deepEqual(
        o.missing,
        ["원격", "없는 그림"],
        `${at}: 넣지 않은 그림 자리`,
      );
      assert.equal(o.table, 1, at);
      assert.equal(
        o.note,
        "그림을 넣지 못함: https://example.com/remote.png · 그림을 넣지 못함: img/none.png",
        at,
      );
    }
    // 어느 실행에서도 canvas 가 그림을 거부하지 않았다 (foreignObject 가 든 그림이 없다)
    assert.equal(r.taints, 0, `${b}: 보통 실행에서 canvas 가 거부됨`);
    assert.equal(r.tainted.taints, 0, `${b}: 더럽힌 실행에서 canvas 가 거부됨`);
  }
}
