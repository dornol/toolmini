// 빌드한 사이트의 /md-to-pdf 에서 「DOCX 저장」을 실제 브라우저로: md·PNG·SVG 를 올리고 mermaid 예제를 모두 그린 뒤
// 받은 docx 를 풀어 그림(종류·픽셀 크기·문서 속 크기·칠해진 비율)과 본문 글을 적는다 → <출력 폴더>/browser-<브라우저>.json
// JPEG·WebP 는 make-browser.sh 가 Chromium canvas 로 만들어 둔다 (photo.jpg 16×10, pic.webp 10×6).
// canvas 를 일부러 더럽혀(foreignObject 를 막는 브라우저처럼)도 본다 (tainted): mermaid 13 그림에는 foreignObject 가 없어 거부되는 그림이 없어야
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
// 1×1 빨강 GIF
const GIF = Buffer.from(
  "R0lGODlhAQABAPAAAP8AAAAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==",
  "base64",
);
const RED = Buffer.from(png(12, 8, [220, 30, 30]));
const md = [
  "# 문서 제목",
  "",
  "본문 **굵게** 와 `코드`.",
  "",
  "![빨강](img/red.png)",
  "",
  "![[shape.svg]]",
  "",
  "![사진](photo.jpg) ![움짤](anim.gif) ![웹피](pic.webp)",
  "",
  `![데이터](data:image/png;base64,${RED.toString("base64")})`,
  "",
  "![원격](https://example.com/remote.png)",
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
const FILES = [
  { name: "doc.md", mimeType: "text/markdown", buffer: Buffer.from(md) },
  { name: "red.png", mimeType: "image/png", buffer: RED },
  { name: "shape.svg", mimeType: "image/svg+xml", buffer: Buffer.from(SVG) },
  {
    name: "photo.jpg",
    mimeType: "image/jpeg",
    buffer: fs.readFileSync(new URL("./photo.jpg", import.meta.url)),
  },
  { name: "anim.gif", mimeType: "image/gif", buffer: GIF },
  {
    name: "pic.webp",
    mimeType: "image/webp",
    buffer: fs.readFileSync(new URL("./pic.webp", import.meta.url)),
  },
];

// canvas 에 그린 그림 주소에 foreignObject 가 있으면 toBlob 이 SecurityError (Safari 등이 canvas 를 더럽히는 것처럼)
function taint() {
  const draw = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function (img, ...a) {
    if (img?.src?.includes("foreignObject")) this.canvas.__tainted = true;
    return draw.call(this, img, ...a);
  };
  const toBlob = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function (...a) {
    if (this.__tainted) {
      window.__taints = (window.__taints ?? 0) + 1;
      throw new DOMException("tainted", "SecurityError");
    }
    return toBlob.apply(this, a);
  };
}

const browser = await pw[which].launch();

async function run(tainted) {
  const ctx = await browser.newContext({ acceptDownloads: true });
  if (tainted) await ctx.addInitScript(taint);
  // 바깥 주소(원격 그림)는 막는다: docx 에는 넣지 않아야 한다
  await ctx.route("**/*", (r) =>
    r.request().url().startsWith(base) ||
    /^(data|blob):/.test(r.request().url())
      ? r.continue()
      : r.abort(),
  );
  const page = await ctx.newPage();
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
    .setInputFiles(FILES);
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
  const o = { file: dl.suggestedFilename() };
  if (process.env.DOCX_OUT)
    fs.copyFileSync(
      await dl.path(),
      path.join(outDir, `${which}${tainted ? "-tainted" : ""}.docx`),
    );
  const z = unzipSync(new Uint8Array(fs.readFileSync(await dl.path())));
  const doc = strFromU8(z["word/document.xml"]);
  // 그림: 문서 순서대로 관계 id → 파일, 문서 속 크기(px)
  const rels = Object.fromEntries(
    [
      ...strFromU8(z["word/_rels/document.xml.rels"]).matchAll(
        /Id="([^"]+)"[^>]*Target="(media\/[^"]+)"/g,
      ),
    ].map((m) => [m[1], m[2]]),
  );
  const drawn = [
    ...doc.matchAll(
      /<wp:extent cx="(\d+)" cy="(\d+)"\/>[\s\S]*?r:embed="([^"]+)"/g,
    ),
  ].map((m) => ({
    file: rels[m[3]],
    doc: [Math.round(+m[1] / 9525), Math.round(+m[2] / 9525)],
  }));
  // 픽셀 크기와 칠해진 비율(거의 흰색이 아닌 픽셀): 브라우저가 그림을 읽어 센다
  const MIME = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    bmp: "image/bmp",
  };
  const measured = await page.evaluate(
    async (items) => {
      const res = [];
      for (const { b64, mime } of items) {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        const g = c.getContext("2d");
        g.drawImage(bmp, 0, 0);
        const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
        let ink = 0;
        for (let i = 0; i < d.length; i += 4)
          if (d[i + 3] > 0 && (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235))
            ink++;
        res.push({
          w: bmp.width,
          h: bmp.height,
          ink: Math.round((ink / (bmp.width * bmp.height)) * 1000) / 1000,
        });
      }
      return res;
    },
    drawn.map((d) => ({
      b64: Buffer.from(z["word/" + d.file]).toString("base64"),
      mime: MIME[d.file.split(".").pop()],
    })),
  );
  o.images = drawn.map((d, i) => ({
    type: d.file.split(".").pop(),
    px: { w: measured[i].w, h: measured[i].h },
    doc: d.doc,
    ink: measured[i].ink,
  }));
  o.headings = [
    ...doc.matchAll(
      /<w:pStyle w:val="(Heading\d)"\/>[\s\S]*?<w:t[^>]*>([^<]*)<\/w:t>/g,
    ),
  ].map((m) => `${m[1]} ${m[2]}`);
  o.missing = [...doc.matchAll(/\[그림: ([^\]]*)\]/g)].map((m) => m[1]);
  o.table = (doc.match(/<w:tbl>/g) ?? []).length;
  o.note = (
    (await page
      .locator(".docx-note")
      .textContent()
      .catch(() => "")) ?? ""
  ).trim();
  o.taints = await page.evaluate(() => window.__taints ?? 0);
  o.errors = errors;
  await ctx.close();
  return o;
}

const out = {
  browser: `${which} ${browser.version()}`,
  ...(await run(false)),
  tainted: await run(true),
};
await browser.close();
server.close();
fs.writeFileSync(
  path.join(outDir, `browser-${which}.json`),
  JSON.stringify(out, null, 1) + "\n",
);
