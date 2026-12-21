// 빌드한 사이트의 /md-to-pdf 에서 「DOCX 저장」을 실제 브라우저로: md·PNG·SVG 를 올리고 mermaid 예제를 모두 그린 뒤
// 받은 docx 를 풀어 그림(종류·픽셀 크기·문서 속 크기)과 본문 글을 적는다 → <출력 폴더>/browser-<브라우저>.json
// node browser.mjs <빌드 폴더> <출력 폴더> <chromium|firefox|webkit>
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import * as pw from "playwright";
import { unzipSync, strFromU8 } from "fflate";
import { png } from "./stub.mjs";

const [root, outDir, which] = process.argv.slice(2);
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};
const server = http.createServer((req, res) => {
  let p = path.join(
    root,
    decodeURIComponent(new URL(req.url, "http://x").pathname),
  );
  if (fs.existsSync(p) && fs.statSync(p).isDirectory())
    p = path.join(p, "index.html");
  if (!fs.existsSync(p) && fs.existsSync(p + ".html")) p += ".html";
  if (!fs.existsSync(p)) return res.writeHead(404).end();
  res
    .writeHead(200, {
      "content-type": TYPES[path.extname(p)] ?? "application/octet-stream",
    })
    .end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const EXAMPLES = JSON.parse(
  fs.readFileSync(new URL("./examples.json", import.meta.url), "utf8"),
);
// xmlns 없는 SVG 도 (파일로 올린 SVG 에 흔하다)
const SVG =
  '<svg width="40" height="20"><rect width="40" height="20" fill="#2a7"/></svg>';
const md = [
  "# 문서 제목",
  "",
  "본문 **굵게** 와 `코드`.",
  "",
  "![빨강](img/red.png)",
  "",
  "![[shape.svg]]",
  "",
  "![없는 그림](img/none.png)",
  "",
  ...EXAMPLES.flatMap((e) => [
    "## " + e.name,
    "",
    "```mermaid",
    e.code,
    "```",
    "",
  ]),
  "| a | b |",
  "|---|--:|",
  "| 1 | 2 |",
  "",
].join("\n");

const browser = await pw[which].launch();
const page = await browser.newPage({ acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
await page.goto(`${base}/md-to-pdf`);
await page.waitForFunction(() =>
  document.querySelector("iframe")?.contentDocument?.getElementById("s"),
);
await page.waitForFunction(
  () => (localStorage.getItem("recent-tools") ?? "").includes('"md-to-pdf"'),
  null,
  { timeout: 20000 },
);
await page
  .locator("input[type=file]:not([webkitdirectory])")
  .first()
  .setInputFiles([
    { name: "doc.md", mimeType: "text/markdown", buffer: Buffer.from(md) },
    {
      name: "red.png",
      mimeType: "image/png",
      buffer: Buffer.from(png(12, 8, [220, 30, 30])),
    },
    { name: "shape.svg", mimeType: "image/svg+xml", buffer: Buffer.from(SVG) },
  ]);
await page.waitForFunction(
  () =>
    /다이어그램 \d+개/.test(
      document.querySelector(".mermaid-status")?.textContent ?? "",
    ),
  null,
  { timeout: 120000 },
);
const [dl] = await Promise.all([
  page.waitForEvent("download", { timeout: 120000 }),
  page.getByRole("button", { name: "DOCX 저장" }).click(),
]);
const out = {
  browser: `${which} ${browser.version()}`,
  file: dl.suggestedFilename(),
};
const z = unzipSync(new Uint8Array(fs.readFileSync(await dl.path())));
if (process.env.DOCX_OUT)
  fs.copyFileSync(await dl.path(), path.join(outDir, `${which}.docx`));
const doc = strFromU8(z["word/document.xml"]);
// 그림: 문서 순서대로 관계 id → 파일, 문서 속 크기(px)
const rels = Object.fromEntries(
  [
    ...strFromU8(z["word/_rels/document.xml.rels"]).matchAll(
      /Id="([^"]+)"[^>]*Target="(media\/[^"]+)"/g,
    ),
  ].map((m) => [m[1], m[2]]),
);
const pngSize = (b) =>
  b[0] === 0x89 && b[1] === 0x50
    ? {
        w: (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19],
        h: (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23],
      }
    : null;
out.images = [
  ...doc.matchAll(
    /<wp:extent cx="(\d+)" cy="(\d+)"\/>[\s\S]*?r:embed="([^"]+)"/g,
  ),
].map((m) => {
  const f = rels[m[3]];
  const b = z["word/" + f];
  return {
    type: f.split(".").pop(),
    px: pngSize(b),
    doc: [Math.round(+m[1] / 9525), Math.round(+m[2] / 9525)],
  };
});
out.headings = [
  ...doc.matchAll(
    /<w:pStyle w:val="(Heading\d)"\/>[\s\S]*?<w:t[^>]*>([^<]*)<\/w:t>/g,
  ),
].map((m) => `${m[1]} ${m[2]}`);
out.missing = /\[그림: 없는 그림\]/.test(doc);
out.table = (doc.match(/<w:tbl>/g) ?? []).length;
out.note =
  (await page
    .locator(".docx-note")
    .textContent()
    .catch(() => "")) ?? "";
out.errors = errors;
await browser.close();
server.close();
fs.writeFileSync(
  path.join(outDir, `browser-${which}.json`),
  JSON.stringify(out, null, 1) + "\n",
);
