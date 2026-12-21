import { it } from "vitest";
// md-docx.ts (Markdown → DOCX). tests/fixtures/mddocx/make.sh 가 만든 정답과 맞춘다:
// pandoc 3.14 이 우리 docx 를 읽은 것 = 원래 md 를 읽은 것, Open XML SDK 스키마 오류 0, LibreOffice 가 뽑은 글.
// 여기서는 같은 md 를 다시 docx 로 만들어 LibreOffice 가 뽑은 글·쪽 설정·스타일·번호·링크·그림을 본다.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import {
  markdownToDocx,
  decodeEntities,
  highlightLines,
  pageGeometry,
} from "../../src/lib/md-docx.ts";
import { svgSize } from "../../src/lib/docx-image.ts";
import { parseXml, els, find, textIn } from "../../src/lib/xml.ts";
import {
  checkMdDocx,
  checkBrowsers,
  normalize,
  CASES,
} from "../fixtures/mddocx/check.mjs";
import { EXAMPLES } from "../../src/lib/mermaid.ts";
import { STUB, OPTIONS } from "../fixtures/mddocx/stub.mjs";

const FX = new URL("../fixtures/mddocx/", import.meta.url).pathname;
const read = (f) => fs.readFileSync(FX + f, "utf8");

async function build(name) {
  const r = await markdownToDocx(read(`cases/${name}.md`), {
    title: name,
    ...STUB,
    ...OPTIONS[name],
  });
  const z = unzipSync(r.data);
  const xml = (p) => (z[p] ? strFromU8(z[p]) : "");
  return { r, z, xml, doc: parseXml(xml("word/document.xml")) };
}

/** 본문을 LibreOffice 텍스트 내보내기처럼: 문단마다 한 줄, 표는 줄마다 칸을 탭으로 */
function lines(doc) {
  const body = find(doc, "w:body");
  const para = (p) =>
    els(p)
      .flatMap((k) =>
        k.name === "w:r"
          ? [k]
          : k.name === "w:hyperlink"
            ? els(k).filter((r) => r.name === "w:r")
            : [],
      )
      .map((r) =>
        els(r)
          .map((x) =>
            x.name === "w:t"
              ? textIn(x)
              : x.name === "w:tab"
                ? "\t"
                : x.name === "w:br" && x.attrs["w:type"] !== "page"
                  ? "\n"
                  : "",
          )
          .join(""),
      )
      .join("");
  const out = [];
  for (const k of els(body)) {
    if (k.name === "w:p") out.push(para(k));
    else if (k.name === "w:tbl")
      for (const tr of els(k).filter((x) => x.name === "w:tr"))
        out.push(
          els(tr)
            .filter((x) => x.name === "w:tc")
            .map((tc) =>
              els(tc)
                .filter((x) => x.name === "w:p")
                .map(para)
                .join(" "),
            )
            .join("\t"),
        );
  }
  return out;
}
// LibreOffice 는 목록 문단 앞에 들여쓰기와 글머리(•, 1.)를 붙인다 (코드의 들여쓰기는 그대로)
const loLines = (t) =>
  t.split("\n").map((l) => l.replace(/^\s*(?:[•◦▪]|\d+\.)\s+/, ""));
const clean = (a) => a.map((l) => l.replace(/\s+$/, "")).filter(Boolean);

it("저장한 판정: pandoc 이 읽은 docx = 원래 md, 스키마 오류 0, LibreOffice 쪽 수", () => {
  checkMdDocx(FX);
});

it("저장한 판정: 세 브라우저의 「DOCX 저장」 (올린 PNG·SVG·JPEG·GIF·WebP·data: 그림, mermaid 예제가 모두 비지 않은 PNG 로, canvas 를 더럽혀도)", () => {
  checkBrowsers(FX, EXAMPLES);
});

it.each([
  ["SVG 가 그림으로 안 들어감", (r) => r.images.splice(1, 1)],
  ["JPEG 를 PNG 로 바꿔 넣음", (r) => (r.images[2].type = "png")],
  ["mermaid 그림이 하얗게 빔", (r) => (r.images[8].ink = 0)],
  [
    "canvas 를 더럽혔을 때 다시 그리는 길을 안 지나감",
    (r) => (r.tainted.taints = 0),
  ],
  ["canvas 를 더럽혔을 때 mermaid 그림이 빠짐", (r) => r.tainted.images.pop()],
  ["웹 주소 그림을 넣음", (r) => r.missing.shift()],
  ["mermaid 그림 하나가 코드로 남음", (r) => r.images.pop()],
  ["페이지 오류", (r) => r.errors.push("TypeError")],
])("브라우저 판정이 잡는다: %s", (_, mutate) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-mddocx-"));
  try {
    for (const b of ["chromium", "firefox", "webkit"]) {
      const r = JSON.parse(read(`browser-${b}.json`));
      if (b === "webkit") mutate(r);
      fs.writeFileSync(path.join(dir, `browser-${b}.json`), JSON.stringify(r));
    }
    assert.throws(() => checkBrowsers(dir, EXAMPLES), assert.AssertionError);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it.each([
  ["굵게가 빠짐", "basic", (s) => s.replace("**배포 자동화**", "배포 자동화")],
  [
    "목록 단계가 틀림",
    "lists",
    (s) => s.replace("  - 안쪽 하나", "- 안쪽 하나"),
  ],
  ["표 정렬이 틀림", "tables", (s) => s.replace("|:-", "|-")],
  ["코드 줄이 빠짐", "code", (s) => s.replace("    // 인사\n", "")],
])("판정이 잡는다: %s", (_, c, mutate) => {
  assert.notEqual(
    normalize(mutate(read(`${c}.pandoc.md`))),
    normalize(read(`${c}.ref.md`)),
  );
});

it.each(CASES)("%s: LibreOffice 가 뽑은 글과 같다", async (name) => {
  const { doc } = await build(name);
  // 문단 안 줄바꿈은 LibreOffice 글에서 줄이 나뉜다
  assert.deepEqual(
    clean(lines(doc).flatMap((l) => l.split("\n"))),
    clean(loLines(read(`${name}.lo.txt`))),
  );
});

it("쪽: 용지·방향·여백, 쪽 번호는 고른 문서만", async () => {
  const pg = async (name) => {
    const { doc, xml } = await build(name);
    const sz = find(doc, "w:pgSz").attrs;
    return {
      w: +sz["w:w"],
      h: +sz["w:h"],
      orient: sz["w:orient"] ?? "portrait",
      margin: +find(doc, "w:pgMar").attrs["w:left"],
      page: /PAGE/.test(xml("word/footer1.xml")),
    };
  };
  assert.deepEqual(await pg("basic"), {
    w: 11906,
    h: 16838,
    orient: "portrait",
    margin: 1020,
    page: true,
  });
  assert.deepEqual(await pg("tables"), {
    w: 16838,
    h: 11906,
    orient: "landscape",
    margin: 1020,
    page: false,
  });
  assert.deepEqual(await pg("quotes"), {
    w: 12240,
    h: 15840,
    orient: "portrait",
    margin: 1417,
    page: false,
  });
  assert.deepEqual(await pg("images"), {
    w: 8391,
    h: 11906,
    orient: "portrait",
    margin: 567,
    page: false,
  });
});

it("스타일: 제목은 Word 의 Heading 1~6, 코드·인용·표 머리는 pandoc 이 아는 이름", async () => {
  const { doc, xml } = await build("basic");
  const styles = xml("word/styles.xml");
  for (const id of [
    "Heading1",
    "Heading2",
    "Heading3",
    "Heading4",
    "Heading5",
    "Heading6",
    "SourceCode",
    "VerbatimChar",
    "Quote",
    "TableHeading",
    "Hyperlink",
  ])
    assert.match(styles, new RegExp(`w:styleId="${id}"`), id);
  const used = [
    ...xml("word/document.xml").matchAll(/<w:pStyle w:val="([^"]+)"/g),
  ].map((m) => m[1]);
  assert.deepEqual(used, [
    "Heading1",
    "Heading2",
    "Heading3",
    "Heading4",
    "Heading5",
    "Heading6",
  ]);
  assert.equal(find(doc, "w:hyperlink") !== undefined, true);
  // 제목의 &amp; 는 글자 & 로
  assert.equal(lines(doc)[0], "주간 보고 A & B & C");
  assert.match(xml("docProps/core.xml"), /<dc:title>basic<\/dc:title>/);
});

it("링크: 바깥 주소는 하이퍼링크 관계로 (& 는 XML 에서 이스케이프)", async () => {
  const { xml } = await build("basic");
  const rels = xml("word/_rels/document.xml.rels");
  assert.match(
    rels,
    /Target="https:\/\/example\.com\/docs\?a=1&amp;b=2" TargetMode="External"/,
  );
  assert.match(
    rels,
    /Target="https:\/\/example\.org\/x" TargetMode="External"/,
  );
});

it("번호 목록: 시작 번호가 다른 목록은 따로, 체크 목록은 ☒·☐", async () => {
  const { xml, doc } = await build("lists");
  const num = xml("word/numbering.xml");
  assert.match(num, /<w:start w:val="5"\/>/);
  const ls = lines(doc);
  assert.ok(ls.includes("☒ 끝낸 일") && ls.includes("☐ 남은 일"));
  // 중첩 목록은 단계(ilvl)가 0·1·2
  assert.deepEqual(
    [
      ...new Set(
        [...xml("word/document.xml").matchAll(/<w:ilvl w:val="(\d)"\/>/g)].map(
          (m) => m[1],
        ),
      ),
    ].sort(),
    ["0", "1", "2"],
  );
});

it("그림: 같은 그림은 한 번만, 쪽 폭보다 넓으면 줄이고, 못 넣은 그림은 알림과 [그림: …]", async () => {
  const { z, xml, r } = await build("images");
  assert.deepEqual(
    Object.keys(z).filter((k) => k.startsWith("word/media/")).length,
    2,
  );
  const ext = [
    ...xml("word/document.xml").matchAll(
      /<wp:extent cx="(\d+)" cy="(\d+)"\/>/g,
    ),
  ].map((m) => [+m[1], +m[2]]);
  const emu = (px) => Math.round(px * 9525);
  const content = Math.floor(pageGeometry("A5", "10mm").contentPx);
  assert.deepEqual(ext, [
    [emu(12), emu(8)],
    [emu(content), emu(Math.round((100 * content) / 2000))],
    [emu(48), emu(32)],
  ]);
  assert.deepEqual(r.notes, ["그림을 넣지 못함: none.png"]);
  assert.match(xml("word/document.xml"), /<w:br w:type="page"\/>/);
});

it("mermaid: 그림을 주면 그림으로, 못 그리면 코드 블록으로 남기고 알린다", async () => {
  const md = "```mermaid\nflowchart LR\n  A --> B\n```\n";
  const withImg = await markdownToDocx(md, STUB);
  assert.ok(
    Object.keys(unzipSync(withImg.data)).some((k) =>
      k.startsWith("word/media/"),
    ),
  );
  const without = await markdownToDocx(md, { mermaid: async () => null });
  const x = strFromU8(unzipSync(without.data)["word/document.xml"]);
  assert.match(x, /flowchart LR/);
  assert.deepEqual(without.notes, ["mermaid 그림을 그리지 못해 코드로 넣음"]);
});

it("빈 문서·HTML·줄바꿈", async () => {
  const empty = await markdownToDocx("");
  assert.ok(
    strFromU8(unzipSync(empty.data)["word/document.xml"]).includes("<w:body>"),
  );
  const { data } = await markdownToDocx(
    "a<br>b <kbd>Ctrl</kbd>\n\n<div>블록 <b>HTML</b></div>\n",
  );
  const doc = parseXml(strFromU8(unzipSync(data)["word/document.xml"]));
  assert.deepEqual(clean(lines(doc)), ["a\nb Ctrl", "블록 HTML"]);
});

it("HTML 개체·코드 하이라이트·쪽 크기·SVG 크기", () => {
  assert.equal(
    decodeEntities("A &amp; B &lt;x&gt; &#x41;&#66; &nbsp;&unknown;"),
    "A & B <x> AB  &unknown;",
  );
  const hl = highlightLines("public class A { // 주석\n\tint x = 1; }", "java");
  assert.equal(hl.length, 2);
  assert.deepEqual(hl[0][0], { text: "public", style: { color: "D73A49" } });
  assert.ok(
    hl[0].some((p) => p.text === "// 주석" && p.style.color === "6A737D"),
  );
  assert.equal(hl[1].map((p) => p.text).join(""), "    int x = 1; }");
  assert.equal(highlightLines("a <b> & c", "nolang")[0][0].text, "a <b> & c");
  const l = pageGeometry("A4 landscape", "18mm");
  assert.ok(l.landscape && l.width > l.height);
  assert.equal(
    Math.round(pageGeometry("A4", "25mm").contentPx),
    Math.round(((210 - 50) / 25.4) * 96),
  );
  assert.deepEqual(
    svgSize(
      '<svg viewBox="0 0 400 200" width="100%" style="max-width: 300px;">',
    ),
    { width: 300, height: 150 },
  );
  assert.deepEqual(svgSize('<svg width="40" height="20">'), {
    width: 40,
    height: 20,
  });
  assert.deepEqual(svgSize("<svg>"), { width: 300, height: 150 });
});

it("가장자리 입력: 줄 끝 공백·역슬래시 줄바꿈, 링크 속 굵게·그림, mailto, 문서 안 링크는 글자, 9단계까지만, 목록·인용 속 코드", async () => {
  const { xml, doc } = await build("edge");
  const x = xml("word/document.xml");
  const ls = lines(doc);
  assert.ok(
    ls.includes(
      "줄 끝 공백 두 칸으로\n줄을 바꾸고, 역슬래시로\n한 번 더 바꾼다.",
    ),
    ls.join(" | "),
  );
  const rels = xml("word/_rels/document.xml.rels");
  for (const u of [
    "https://example.com/b",
    "https://example.com/c",
    "mailto:dev@example.com",
    "https://example.com/img",
    "https://example.com/h",
  ])
    assert.ok(rels.includes(`Target="${u}" TargetMode="External"`), u);
  assert.ok(!rels.includes('Target="#'));
  assert.ok(ls.some((l) => l.endsWith("와 문서 안 이동.")));
  // 링크로 감싼 그림: 하이퍼링크 안에 그림
  assert.match(
    x,
    /<w:hyperlink [^>]*>(?:(?!<\/w:hyperlink>)[\s\S])*<w:drawing>/,
  );
  assert.ok(ls.includes("이모지 👩‍💻 와 한자 확장 𠀀, 결합 문자 é."));
  // 목록은 Word 의 9단계(ilvl 0~8)까지: 더 깊으면 9단계에 둔다
  const ilvl = (s) =>
    [...s.matchAll(/<w:ilvl w:val="(\d+)"\/>/g)].map((m) => +m[1]);
  assert.equal(Math.max(...ilvl(x)), 8);
  const deep = await markdownToDocx(
    Array.from({ length: 12 }, (_, i) => "  ".repeat(i) + "- " + (i + 1)).join(
      "\n",
    ),
  );
  assert.deepEqual(
    ilvl(strFromU8(unzipSync(deep.data)["word/document.xml"])),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 8, 8, 8],
  );
  // 목록·인용 속 코드는 코드 스타일로
  assert.ok(ls.includes("const x = 1;") && ls.includes('echo "hi"'));
  assert.equal((x.match(/<w:pStyle w:val="SourceCode"\/>/g) ?? []).length, 2);
  // 0 으로 시작하는 번호 목록
  assert.match(xml("word/numbering.xml"), /<w:start w:val="0"\/>/);
});
