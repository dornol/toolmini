// 빌드한 사이트의 홈 「아무거나 붙여 넣기」에 cases.mjs 의 글을 넣고, 추천 목록과 고른 도구의 화면을 읽는다 → <출력 폴더>/browser-<브라우저>.json
// 화면 글만 남긴다 → 세 브라우저가 같아야 하고 저장본과도 같아야 한다 (판정은 check.mjs)
// node browser.mjs <빌드 폴더> <출력 폴더> <chromium|firefox|webkit>
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import * as pw from "playwright";
import { CASES, NAMES } from "./cases.mjs";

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
const errors = [];
const sq = (s) => s.replace(/\s+/g, " ").trim();
const LIST = 'ul[aria-label="추천 도구"]';

/** 홈에 붙여 넣고 추천 목록 읽기. 하이드레이션 전에 채우면 반영되지 않으므로 목록·안내가 뜰 때까지 다시 채운다 */
async function paste(page, text) {
  await page.goto(`${base}/`);
  for (let i = 0; i < 20; i++) {
    await page.locator("#home-paste").fill("");
    await page.locator("#home-paste").fill(text);
    const shown = await page.locator(`${LIST}, #paste-h ~ p[role="status"]`).first().waitFor({ timeout: 500 }).then(() => true).catch(() => false);
    if (shown) break;
  }
  const items = [];
  for (const b of await page.locator(`${LIST} li button`).all()) {
    items.push({
      name: sq(await b.locator("span.font-semibold").innerText()),
      note: (await b.locator("span.flex-wrap > span.text-xs").count()) ? sq(await b.locator("span.flex-wrap > span.text-xs").innerText()) : null,
      sure: sq(await b.locator(".badge").innerText()),
      reason: sq(await b.locator("span.block").innerText()),
    });
  }
  const status = (await page.locator('#paste-h ~ p[role="status"]').count()) ? sq(await page.locator('#paste-h ~ p[role="status"]').innerText()) : null;
  return { items, status };
}

async function hydrated(page, slug) {
  await page.waitForFunction((s) => (localStorage.getItem("recent-tools") ?? "").includes(`"${s}"`), slug, { timeout: 15000 }).catch(() => {});
}
const val = (page, sel) => page.locator(sel).inputValue();
const tabName = async (page) => sq(await page.locator('[role="tab"][aria-selected="true"]').first().innerText());
const inView = (page, sel) =>
  page.locator(sel).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight;
  });

const READ = {
  async accesslog(page) {
    await page.locator("#ua-only").waitFor({ timeout: 10000 });
    const rows = [];
    for (const tr of await page.locator("#ua-only tbody tr").all()) rows.push((await tr.locator("td").allInnerTexts()).map(sq));
    return { title: sq(await page.locator("#uao-h").innerText()), rows, warning: await page.getByText("읽을 수 있는 줄이 없습니다").count(), input: await page.locator('textarea[aria-label="access log"]').inputValue() };
  },
  async bytes(page) {
    await page.locator("#rx-table").waitFor({ timeout: 10000 });
    await page.waitForTimeout(300);
    const rows = [];
    for (const tr of await page.locator("#rx-table tbody tr").all()) rows.push([sq(await tr.locator("th").innerText()), sq(await tr.locator("td").first().innerText())]);
    return { input: await val(page, "#rx-in"), rows: rows.slice(0, -1), twos: (await page.locator("#rx-twos").count()) ? sq(await page.locator("#rx-twos").innerText()) : null, inView: await inView(page, "#rx-in") };
  },
  async http(page) {
    await page.locator("#mime-q").waitFor({ timeout: 10000 });
    const ct = page.locator("#mime-ct");
    const first = [];
    for (const tr of (await page.locator("#mime-table tbody tr").all()).slice(0, 3)) first.push((await tr.locator("td").allInnerTexts()).slice(0, 2).map(sq));
    return { tab: await tabName(page), query: await val(page, "#mime-q"), ct: (await ct.count()) ? sq(await ct.innerText()) : null, first };
  },
  async otp(page) {
    await page.locator("#otp-secret").waitFor({ timeout: 10000 });
    await page.waitForTimeout(300);
    return { secret: await val(page, "#otp-secret"), error: (await page.locator("#otp-secret-error").count()) ? sq(await page.locator("#otp-secret-error").innerText()) : null };
  },
  async text(page) {
    await page.locator("#list-a").waitFor({ timeout: 10000 });
    return { tab: await tabName(page), a: await val(page, "#list-a"), count: sq(await page.locator("#list-count").innerText()), dups: (await page.locator("#list-dups").count()) ? sq(await page.locator("#list-dups").innerText()) : null };
  },
};

const out = { which, cases: {} };
for (const c of CASES) {
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(`${c.id}: ${e.message}`));
  const home = await paste(page, c.text);
  const rec = { home };
  if (c.pick) {
    // 누를 추천: 도구 이름으로 고른다 (목록 순서는 home.items 로 따로 본다)
    const i = home.items.findIndex((x) => x.name === NAMES[c.pick]);
    if (i < 0) throw new Error(`${c.id}: 추천에 ${NAMES[c.pick]} 가 없다`);
    await page.locator(`${LIST} li button`).nth(i).click();
    await page.waitForURL(new RegExp(`/${c.pick}/?$`), { timeout: 15000 });
    await hydrated(page, c.pick);
    rec.url = new URL(page.url()).pathname;
    rec.tool = await READ[c.pick](page);
    // 넘긴 글은 받는 즉시 지운다 (handoff.ts)
    rec.handoffLeft = await page.evaluate(() => sessionStorage.getItem("toolmini-handoff"));
  }
  out.cases[c.id] = rec;
  await page.close();
}
out.errors = errors;
fs.writeFileSync(path.join(outDir, `browser-${which}.json`), JSON.stringify(out, null, 1) + "\n");
await browser.close();
server.close();
