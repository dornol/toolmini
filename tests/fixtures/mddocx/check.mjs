// make.sh 결과 판정 (단위 시험·Docker 시험이 함께 쓴다): pandoc 이 우리 docx 를 읽은 것(<이름>.pandoc.md)이
// 원래 md 를 읽은 것(<이름>.ref.md)과 같은지, Open XML SDK 스키마 오류가 없는지, LibreOffice 가 열어 쪽을 나눴는지
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

export const CASES = ["basic", "code", "images", "lists", "quotes", "tables"];

/**
 * docx 로는 원래 같게 돌아올 수 없는 것만 맞춘다:
 * - 코드 블록의 언어 이름(docx 에 자리가 없다): 둘 다 들여 쓴 코드로. mermaid 는 그림으로 들어가므로 [그림 mermaid]
 * - 그림 주소(docx 안의 media/…)와 넣지 못한 그림의 알림 글: [그림 대체 글]
 * - \pagebreak (pandoc 의 GFM 에는 쪽 나눔이 없다), 목록 항목 사이 빈 줄(docx 에는 촘촘한·느슨한 목록 구분이 없다)
 * - 인용 속 목록: pandoc 은 Quote 스타일 목록 문단을 "목록 속 인용"으로 읽는다 (Word 화면은 같다)
 */
export function normalize(md) {
  let s = md.replace(/\r\n/g, "\n");
  s = s.replace(/^``` ?([\w-]*)\n([\s\S]*?)^```\n/gm, (_, lang, body) =>
    lang === "mermaid"
      ? "[그림 mermaid]\n"
      : body
          .replace(/\n$/, "")
          .split("\n")
          .map((l) => (l ? "    " + l : l))
          .join("\n") + "\n",
  );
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
 * make-browser.sh 결과: 세 브라우저 모두 오류 없이 docx 를 받고, 올린 PNG 는 그대로(12×8), xmlns 없는 SVG 는 2배 PNG(80×40, 문서 속 40×20),
 * mermaid 예제는 모두 PNG 그림으로(쪽 폭보다 넓으면 줄여서), 넣지 못한 그림은 [그림: …] 과 알림
 */
export function checkBrowsers(dir, examples) {
  for (const b of ["chromium", "firefox", "webkit"]) {
    const r = JSON.parse(
      fs.readFileSync(path.join(dir, `browser-${b}.json`), "utf8"),
    );
    assert.deepEqual(r.errors, [], `${b}: 페이지 오류`);
    assert.equal(r.file, "doc.docx", b);
    assert.deepEqual(
      r.images.slice(0, 2),
      [
        { type: "png", px: { w: 12, h: 8 }, doc: [12, 8] },
        { type: "png", px: { w: 80, h: 40 }, doc: [40, 20] },
      ],
      `${b}: 올린 그림`,
    );
    const diagrams = r.images.slice(2);
    assert.equal(diagrams.length, examples.length, `${b}: mermaid 그림 수`);
    for (const [i, d] of diagrams.entries()) {
      assert.equal(d.type, "png", `${b} ${examples[i].name}`);
      // 2배로 그렸다: 문서 속 크기(쪽 폭 657px 까지로 줄임)보다 픽셀이 많다
      assert.ok(
        d.px.w >= d.doc[0] &&
          d.px.h >= d.doc[1] &&
          d.doc[0] <= 657 &&
          d.doc[1] > 20,
        `${b} ${examples[i].name}: ${JSON.stringify(d)}`,
      );
    }
    assert.deepEqual(
      r.headings,
      ["Heading1 문서 제목", ...examples.map((e) => `Heading2 ${e.name}`)],
      `${b}: 제목`,
    );
    assert.ok(r.missing, `${b}: 없는 그림 자리`);
    assert.equal(r.table, 1, b);
    assert.equal(r.note.trim(), "그림을 넣지 못함: img/none.png", b);
  }
}
