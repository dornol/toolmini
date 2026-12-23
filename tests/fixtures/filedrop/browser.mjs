// 빌드한 사이트의 홈에 파일을 넣고(파일 고르기·끌어다 놓기·붙여 넣기) 추천을 눌러, 도구 페이지가 그 파일을 열었는지 → <출력 폴더>/browser-<브라우저>.json
// node browser.mjs <빌드 폴더> <사례 폴더(files.json 과 파일들)> <출력 폴더> <chromium|firefox|webkit>
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import * as pw from "playwright";

const [root, caseDir, outDir, which] = process.argv.slice(2);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".wasm": "application/wasm", ".mjs": "text/javascript" };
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
const ctx = await browser.newContext({ locale: "ko-KR", timezoneId: "Asia/Seoul" });
// 바깥 요청은 막는다 (모델 받기 등은 이 시험의 일이 아님). blob:·data: 는 건드리지 않는다 (WebKit 은 route 에 blob: 도 넘긴다)
await ctx.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (r) => r.abort());
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(`${page.url().replace(base, "")}: ${e.message}`));
const sq = (s) => s.replace(/\s+/g, " ").trim();
const list = JSON.parse(fs.readFileSync(path.join(caseDir, "files.json"), "utf8"));

async function home() {
  await page.goto(`${base}/`);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);
}
/** how: input (파일 고르기) · drop (끌어다 놓기) · paste (붙여 넣기) */
async function put(c, how) {
  const buf = fs.readFileSync(path.join(caseDir, c.id));
  if (how === "input") return page.locator("#home-file").setInputFiles({ name: c.name, mimeType: "application/octet-stream", buffer: buf });
  await page.evaluate(
    ([how, name, b64]) => {
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], name));
      if (how === "drop") {
        const sec = document.querySelector('section[aria-labelledby="paste-h"]');
        sec.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
        sec.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
      } else document.querySelector("#home-paste").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    },
    [how, c.name, buf.toString("base64")],
  );
}
async function shown() {
  await page.locator("#home-file-info").waitFor({ timeout: 10000 });
  await page.waitForTimeout(200);
  return {
    info: sq(await page.locator("#home-file-info").innerText()),
    note: (await page.locator("#home-file-note").count()) ? sq(await page.locator("#home-file-note").innerText()) : null,
    cands: await page.locator("[data-cand]").evaluateAll((bs) => bs.map((b) => b.dataset.cand)),
    pasted: (await page.locator("#home-paste").inputValue()).length,
  };
}
/** 도구 페이지에서 파일을 읽었다는 표시가 나올 때까지 (사례의 see 중 하나라도) */
async function landed(see) {
  const t0 = Date.now();
  let text = "";
  let prev = "", stable = 0;
  while (Date.now() - t0 < 20000) {
    text = sq(await page.locator("main").innerText().catch(() => ""));
    // epub 보기는 iframe 안 (책은 그 안의 iframe)
    for (const f of page.frames()) if (f !== page.mainFrame()) text += " " + sq(await f.locator("body").innerText({ timeout: 500 }).catch(() => ""));
    stable = text === prev ? stable + 1 : 0;
    prev = text;
    // 표시가 다 보이고, 읽는 중이 아니며, 1초 동안 그대로면
    if (see.every((s) => text.includes(s)) && !/읽는 중|처리 중|Loading/.test(text) && stable >= 4) break;
    await page.waitForTimeout(250);
  }
  const u = new URL(page.url());
  const r = { path: u.pathname + u.search, seen: see.filter((s) => text.includes(s)) };
  // 표시를 고르기 전(see 가 빈 사례)에는 본문 앞부분을
  if (!see.length) r.text = text.slice(0, 1500);
  // 다 보이지 않았으면 무엇이 보였는지 남긴다 (고칠 때 보려고)
  else if (r.seen.length < see.length) r.text = text.slice(-1500);
  return r;
}

// Firefox 는 스크립트로 만든 paste 이벤트에 clipboardData 를 싣지 않는다 (실제 붙여 넣기는 된다): 그 사례는 끌어다 놓기로
const how = (c) => (c.how === "paste" && which === "firefox" ? "drop" : (c.how ?? "input"));
const out = { which, cases: {} };
for (const c of list) {
  try {
    await one(c);
  } catch (e) {
    out.cases[c.id] = { error: e.message.split("\n")[0] };
  }
}
async function one(c) {
  await home();
  await put(c, how(c));
  const r = await shown();
  for (const k of c.click ?? []) {
    if (!r.cands.includes(k)) {
      r[k] = { missing: true };
      continue;
    }
    if (r.clicked) {
      await home();
      await put(c, how(c));
      await shown();
    }
    r.clicked = true;
    await page.locator(`[data-cand="${k}"]`).click();
    await page.waitForURL((u) => u.pathname !== "/", { timeout: 15000 });
    r[k] = await landed(c.see[k] ?? []);
  }
  delete r.clicked;
  out.cases[c.id] = r;
}
// 넘기고 새로 고치면 파일은 사라진다 (주소·저장소에 남지 않음)
await home();
await put(list.find((c) => c.id === "pdf"), "input");
await shown();
await page.locator('[data-cand="file:pdf#"]').click();
await page.waitForURL(/\/pdf\//);
await page.reload();
await page.waitForTimeout(1500);
out.afterReload = sq(await page.locator("main").innerText()).includes("a.pdf");
out.storage = await page.evaluate(() => ({ session: Object.keys(sessionStorage), local: Object.keys(localStorage).filter((k) => !/^(recent-tools|theme|wide)/.test(k)) }));
out.errors = errors;
fs.writeFileSync(path.join(outDir, `browser-${which}.json`), JSON.stringify(out, null, 1) + "\n");
await browser.close();
server.close();
