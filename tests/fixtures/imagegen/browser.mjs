// 빌드한 사이트의 /image-gen 을 실제 브라우저로: 화면에서 고르고 「받기」 한 파일의 sha256·크기 → <출력 폴더>/browser-<브라우저>.json
// check.mjs 가 node 에서 같은 설정으로 만든 파일과 바이트까지 같은지 본다 (인코더를 직접 써서 브라우저마다 갈리지 않아야 한다)
// node browser.mjs <빌드 폴더> <출력 폴더> <chromium|firefox|webkit>
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import * as pw from "playwright";

const [root, outDir, which] = process.argv.slice(2);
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
const sq = (s) => s.replace(/\s+/g, " ").trim();

async function open(tab) {
  await page.goto(`${base}/image-gen${tab ? "?tab=" + tab : ""}`);
  await page.waitForFunction(() => (localStorage.getItem("recent-tools") ?? "").includes('"image-gen"'), null, { timeout: 15000 }).catch(() => {});
}
/** zip 안 파일마다 sha256 (zip 은 만든 시각이 들어가 통째로는 비교하지 않는다) */
function zipEntries(b) {
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  const n = b.readUInt16LE(e + 10);
  let p = b.readUInt32LE(e + 16);
  const out = {};
  for (let i = 0; i < n; i++) {
    const method = b.readUInt16LE(p + 10), csize = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), off = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nl).toString("utf8").normalize("NFC");
    const start = off + 30 + b.readUInt16LE(off + 26) + b.readUInt16LE(off + 28);
    const raw = b.subarray(start, start + csize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    out[name] = { length: data.length, sha256: sha(data) };
    p += 46 + nl + xl + cl;
  }
  return out;
}
async function grab(click) {
  const [d] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), click()]);
  const b = fs.readFileSync(await d.path());
  const name = d.suggestedFilename();
  return name.endsWith(".zip") ? { name, entries: zipEntries(b) } : { name, length: b.length, sha256: sha(b) };
}
/** 미리 보기 그림의 바이트 (Playwright 의 Firefox 는 .webp 이름의 내려받기를 시작하지 않아 WebP 는 이렇게 본다) */
async function previewBytes() {
  const r = await page.evaluate(async () => {
    const src = document.querySelector('img[alt="만든 그림 미리 보기"]').src;
    const b = new Uint8Array(await (await fetch(src)).arrayBuffer());
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", b));
    return { length: b.length, sha256: [...h].map((x) => x.toString(16).padStart(2, "0")).join("") };
  });
  return { name: (await page.locator("#pa-save").innerText()).trim(), ...r };
}
async function set(sel, v) {
  await page.locator(sel).fill(String(v));
  await page.locator(sel).blur();
}

const out = { which, files: {} };
// 자리 표시: 기본 → PNG, 97×61 대각선·테두리 JPEG 90
await open();
await page.locator("#ph-save").waitFor();
out.files.phDefault = await grab(() => page.locator("#ph-save").click());
out.phInfo = sq(await page.locator("#ph-info").innerText());
await set("#ph-w", 97);
await set("#ph-h", 61);
await page.getByLabel("대각선").check();
await page.getByLabel("테두리").check();
await page.locator("#ph-fmt").selectOption("jpeg");
await page.waitForFunction(() => document.querySelector("#ph-save")?.textContent?.includes("97x61.jpg"));
out.files.phJpeg = await grab(() => page.locator("#ph-save").click());
await set("#ph-text", "Hi 한글");
out.phUnsupported = sq(await page.locator("#ph-unsupported").innerText());

// 무늬: 7가지 × 시드 fixture 200×150 PNG, 삼각형 WebP
await open("pattern");
await set("#pa-w", 200);
await set("#pa-h", 150);
await set("#pa-seed", "fixture");
for (const k of ["linear", "radial", "noise", "blobs", "checker", "stripes", "triangles"]) {
  await page.locator("#pa-kind").selectOption(k);
  await page.waitForFunction((k) => document.querySelector("#pa-save")?.textContent?.startsWith(`${k}-fixture-200x150`), k);
  out.files[`pattern-${k}`] = await grab(() => page.locator("#pa-save").click());
}
await page.locator("#pa-fmt").selectOption("webp");
await page.waitForFunction(() => document.querySelector("#pa-save")?.textContent?.endsWith(".webp"));
out.files.triWebp = await previewBytes();

// 아바타: identicon PNG·SVG, 머리글자 SVG
await open("avatar");
await set("#id-in", "alice");
await page.getByRole("spinbutton", { name: "identicon 크기" }).fill("120");
await page.waitForTimeout(300);
out.files.identiconPng = await grab(() => page.getByRole("button", { name: "PNG", exact: true }).first().click());
out.files.identiconSvg = await grab(() => page.getByRole("button", { name: "SVG", exact: true }).first().click());
await set("#av-name", "김민준");
out.files.avatarSvg = await grab(() => page.getByRole("button", { name: "SVG", exact: true }).nth(1).click());
out.avatarText = sq(await page.locator("#av-preview").innerText());

// 업로드 시험: JPEG 한도 5MB (1024²) → −1·딱·+1, 설정 글
await open("upload");
await page.locator("#up-limit").fill("5MB");
out.upBytes = sq(await page.locator("#up-bytes").innerText());
out.upSet = (await page.locator("#up-set li").allInnerTexts()).map(sq);
out.upConfig = await page.locator("#up-config").innerText();
const buttons = page.locator("#up-set li button");
out.files.under = await grab(() => buttons.nth(0).click());
out.files.limit = await grab(() => buttons.nth(1).click());
out.files.over = await grab(() => buttons.nth(2).click());
await page.locator("#up-fmt").selectOption("png");
await page.locator("#up-limit").fill("10KB");
await page.getByLabel("1MB = 1,048,576 바이트 (Spring·nginx)").uncheck();
out.upSmall = (await page.locator("#up-set li").allInnerTexts()).map(sq);
out.files.exifZip = await grab(() => page.locator("#exif-zip").click());
await page.locator("#odd-show").click();
out.odd = (await page.locator("#odd-list li code").allInnerTexts()).map((s) => s.normalize("NFC"));
out.files.oddZip = await grab(() => page.locator("#odd-zip").click());

out.errors = errors;
fs.writeFileSync(path.join(outDir, `browser-${which}.json`), JSON.stringify(out, null, 1) + "\n");
await browser.close();
server.close();
