// 빌드한 사이트의 /web 을 실제 브라우저로: 서식 붙여 넣기 → Markdown, SVG 올려 줄이기, 파일 → data URI, 그림 → 파비콘 zip, 예시 HTML → 점검
// → <출력 폴더>/page-<브라우저>.json. 판정은 check.mjs 의 checkPages (node 에서 같은 입력으로 만든 것과 같은지)
// node page.mjs <inputs.json> <빌드 폴더> <출력 폴더> <chromium|firefox|webkit>
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import * as pw from "playwright";

const [inFile, root, outDir, which] = process.argv.slice(2);
const inp = JSON.parse(fs.readFileSync(inFile, "utf8")).page;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".wasm": "application/wasm" };
const server = http.createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, "index.html");
  if (!fs.existsSync(p) && fs.existsSync(p + ".html")) p += ".html";
  if (!fs.existsSync(p)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": TYPES[path.extname(p)] ?? "application/octet-stream" }).end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await pw[which].launch();
const ctx = await browser.newContext({ acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const out = { browser: which };

async function open(tab) {
  await page.goto(`${base}/web${tab ? "?tab=" + tab : ""}`);
  await page.waitForFunction(() => (localStorage.getItem("recent-tools") ?? "").includes('"web"'), null, { timeout: 15000 }).catch(() => {});
}
function zipEntries(b) {
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  const n = b.readUInt16LE(e + 10);
  let p = b.readUInt32LE(e + 16);
  const o = {};
  for (let i = 0; i < n; i++) {
    const method = b.readUInt16LE(p + 10), csize = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), off = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nl).toString("utf8");
    const start = off + 30 + b.readUInt16LE(off + 26) + b.readUInt16LE(off + 28);
    const raw = b.subarray(start, start + csize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    o[name] = { length: data.length, sha256: sha(data), head: data.subarray(0, 24).toString("hex"), text: /\.(webmanifest|svg)$/.test(name) ? data.toString("utf8") : undefined };
    p += 46 + nl + xl + cl;
  }
  return o;
}
async function step(name, f) {
  try { out[name] = await f(); } catch (e) { out[name] = { error: String(e).split("\n")[0] }; }
}
const file = (name, mimeType, b64) => ({ name, mimeType, buffer: Buffer.from(b64, "base64") });

await step("md", async () => {
  await open("md");
  // 서식 붙여 넣기: Firefox 는 만든 ClipboardEvent 의 clipboardData 를 버리므로 소스를 넣는다
  const pasted = which !== "firefox" && (await page.locator("#md-in").evaluate((el, html) => {
    const dt = new DataTransfer();
    dt.setData("text/html", html);
    dt.setData("text/plain", "plain");
    const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    return ev.defaultPrevented;
  }, inp.wiki));
  if (!pasted) await page.fill("#md-in", inp.wiki);
  await page.waitForFunction(() => document.querySelector("#md-out")?.textContent.trim().length > 0);
  return { pasted, md: await page.locator("#md-out").textContent(), note: pasted ? await page.locator("[role=status]").first().textContent() : null };
});
await step("svg", async () => {
  await open("svg");
  await page.locator("input[type=file]").first().setInputFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from(inp.svg) });
  await page.waitForSelector("#svg-out");
  const dl = page.waitForEvent("download");
  await page.click("#svg-save");
  const d = await dl;
  return { out: await page.locator("#svg-out").textContent(), info: (await page.locator("#svg-info").textContent()).replace(/\s+/g, " ").trim(), saved: fs.readFileSync(await d.path(), "utf8"), name: d.suggestedFilename() };
});
await step("datauri", async () => {
  await open("datauri");
  await page.locator("input[type=file]").first().setInputFiles(file("a.png", "image/png", inp.png));
  await page.waitForSelector("#uri-info");
  const codes = await page.locator("pre.output").allTextContents();
  return { info: (await page.locator("#uri-info").textContent()).replace(/\s+/g, " ").trim(), last: codes.at(-1) };
});
for (const [k, f] of [["favPng", file("logo.png", "image/png", inp.png)], ["favSvg", { name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from(inp.svg) }]]) {
  await step(k, async () => {
    await open("favicon");
    await page.locator("input[type=file]").first().setInputFiles(f);
    await page.waitForSelector("#fav-zip");
    await page.waitForTimeout(300);
    const dl = page.waitForEvent("download");
    await page.click("#fav-zip");
    const d = await dl;
    return { name: d.suggestedFilename(), entries: zipEntries(fs.readFileSync(await d.path())), html: await page.locator("#fav-html").textContent() };
  });
}
await step("meta", async () => {
  await open("meta");
  await page.click("#meta-sample");
  await page.waitForSelector("#meta-snippet");
  return { findings: (await page.locator("#meta-findings li").allTextContents()).map((s) => s.replace(/\s+/g, " ").trim()), snippet: await page.locator("#meta-snippet").textContent(), cards: (await page.locator("#meta-cards").textContent()).replace(/\s+/g, " ").trim() };
});
out.errors = errors;
await browser.close();
server.close();
fs.writeFileSync(`${outDir}/page-${which}.json`, JSON.stringify(out, null, 1) + "\n");
