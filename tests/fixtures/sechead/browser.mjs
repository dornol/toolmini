// 보안 헤더를 실제 브라우저에: 두 출처(SELF·CROSS)를 띄우고 사례마다 헤더를 건 페이지에서 무엇이 실행·로드·전송·저장되는지 → <출력 폴더>/browser-<브라우저>.json
// node browser.mjs <출력 폴더> <chromium|firefox|webkit>
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import * as pw from "playwright";
import { CSP_CASES, FRAME_CASES, REFERRER_CASES, COOKIE_CASES, REF_PAGE, NONCE, INLINE, HANDLER, STYLE, STYLE_ATTR, CROSS } from "./cases.mjs";

const [outDir, which] = process.argv.slice(2);
const refLog = [];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");

function cspPage() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${STYLE}</style></head><body>
<div id="st">s</div><div id="sa" style="${STYLE_ATTR}">a</div>
<script>${INLINE}</script>
<script nonce="${NONCE}">window.r.nonce=1;var s=document.createElement('script');s.src='${CROSS}/dyn.js';document.head.append(s)</script>
<script src="/s.js"></script>
<script src="${CROSS}/c.js"></script>
<script src="data:text/javascript,window.r.data=1"></script>
<button id="hb" onclick="${HANDLER}">b</button>
<img id="im" src="${CROSS}/i.png">
</body></html>`;
}

function handler(port) {
  return (req, res) => {
    const u = new URL(req.url, "http://x");
    const q = u.searchParams;
    const set = (k, vals) => vals?.length && res.setHeader(k, vals);
    if (u.pathname === "/s.js") return res.writeHead(200, { "content-type": "text/javascript" }).end("window.r.self=1");
    if (u.pathname === "/c.js") return res.writeHead(200, { "content-type": "text/javascript" }).end("window.r.cross=1");
    if (u.pathname === "/dyn.js") return res.writeHead(200, { "content-type": "text/javascript" }).end("window.r.dyn=1");
    if (u.pathname === "/i.png") return res.writeHead(200, { "content-type": "image/png" }).end(PNG);
    if (u.pathname === "/data") return res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" }).end("{}");
    if (u.pathname === "/csp") {
      const c = CSP_CASES.find((x) => x.id === q.get("id"));
      set("Content-Security-Policy", c.csp);
      set("Content-Security-Policy-Report-Only", c.ro);
      res.setHeader("content-type", "text/html; charset=utf-8");
      return res.end(cspPage());
    }
    if (u.pathname === "/frame") {
      const c = FRAME_CASES.find((x) => x.id === q.get("id"));
      set("X-Frame-Options", c.xfo);
      set("Content-Security-Policy", c.csp);
      set("Content-Security-Policy-Report-Only", c.ro);
      res.setHeader("content-type", "text/html; charset=utf-8");
      return res.end("<!doctype html><title>f</title><p>FRAMED-OK</p>");
    }
    if (u.pathname === "/parent") {
      res.setHeader("content-type", "text/html; charset=utf-8");
      return res.end(`<!doctype html><iframe id="f" src="http://127.0.0.1:8001/frame?id=${encodeURIComponent(q.get("id"))}"></iframe>`);
    }
    if (u.pathname === "/ref") {
      const p = q.get("p");
      if (p !== null && q.has("p")) res.setHeader("Referrer-Policy", p);
      res.setHeader("content-type", "text/html; charset=utf-8");
      return res.end(`<!doctype html><img src="/echo.png?k=img-same"><img src="${CROSS}/echo.png?k=img-cross"><a id="same" href="/echo?k=nav-same">s</a><a id="cross" href="${CROSS}/echo?k=nav-cross">c</a>`);
    }
    if (u.pathname === "/echo" || u.pathname === "/echo.png") {
      refLog.push({ k: q.get("k"), port, referer: req.headers.referer ?? null });
      if (u.pathname === "/echo.png") return res.writeHead(200, { "content-type": "image/png" }).end(PNG);
      return res.writeHead(200, { "content-type": "text/html" }).end("<p>echo</p>");
    }
    if (u.pathname === "/setc") {
      res.setHeader("Set-Cookie", [COOKIE_CASES[Number(q.get("i"))]]);
      return res.writeHead(200, { "content-type": "text/plain" }).end("ok");
    }
    res.writeHead(404).end();
  };
}
const servers = [8001, 8002].map((p) => http.createServer(handler(p)).listen(p, "0.0.0.0"));
await new Promise((r) => setTimeout(r, 200));

const browser = await pw[which].launch();
const out = { which, version: browser.version(), csp: {}, frame: {}, referrer: {}, cookies: {} };

// CSP: 무엇이 실행·로드됐는지 (페이지 스크립트보다 먼저 도는 init 스크립트가 기록)
for (const c of CSP_CASES) {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => {
    window.r = { v: [] };
    document.addEventListener("securitypolicyviolation", (e) => window.r.v.push(e.effectiveDirective || e.violatedDirective));
    window.addEventListener("load", () => {
      try {
        eval("window.r.eval=1");
      } catch {}
      document.getElementById("hb")?.click();
      const st = document.getElementById("st"), sa = document.getElementById("sa"), im = document.getElementById("im");
      window.r.style = st && getComputedStyle(st).color === "rgb(1, 2, 3)" ? 1 : 0;
      window.r.styleattr = sa && getComputedStyle(sa).color === "rgb(4, 5, 6)" ? 1 : 0;
      window.r.img = im && im.complete && im.naturalWidth > 0 ? 1 : 0;
      fetch("http://127.0.0.1:8002/data").then(() => (window.r.fetch = 1), () => (window.r.fetch = 0)).finally(() => (window.r.done = 1));
    });
  });
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:8001/csp?id=${c.id}`);
  await page.waitForFunction(() => window.r?.done, null, { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => window.r);
  const got = {};
  for (const k of ["inline", "nonce", "self", "cross", "data", "dyn", "attr", "eval", "style", "styleattr", "img", "fetch"]) got[k] = r?.[k] ? 1 : 0;
  out.csp[c.id] = { got, violations: [...new Set(r?.v ?? [])].sort() };
  await ctx.close();
}

// 클릭재킹: 같은 출처·다른 출처 부모에서 iframe 내용이 보이는지
for (const c of FRAME_CASES) {
  const r = {};
  for (const [k, origin] of [["same", "http://127.0.0.1:8001"], ["cross", CROSS]]) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(`${origin}/parent?id=${c.id}`);
    await page.waitForTimeout(800);
    const f = page.frames().find((x) => x !== page.mainFrame());
    const text = f ? await f.locator("body").innerText({ timeout: 1500 }).catch(() => "") : "";
    r[k] = /FRAMED-OK/.test(text) ? 1 : 0;
    await ctx.close();
  }
  out.frame[c.id] = r;
}

// Referrer-Policy: 링크 이동·그림 요청의 Referer
for (const p of REFERRER_CASES) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  refLog.length = 0;
  const qs = p === null ? "" : `p=${encodeURIComponent(p)}&`;
  const pageUrl = `http://127.0.0.1:8001${REF_PAGE.replace("?", `?${qs}`)}`;
  await page.goto(pageUrl);
  await page.waitForTimeout(400);
  await page.click("#same");
  await page.waitForURL(/nav-same/);
  await page.goBack();
  await page.waitForTimeout(300);
  await page.click("#cross");
  await page.waitForURL(/nav-cross/);
  await page.waitForTimeout(200);
  const r = { page: pageUrl };
  for (const e of refLog) if (!(e.k in r)) r[e.k] = e.referer;
  out.referrer[p === null ? "(없음)" : JSON.stringify(p)] = r;
  await ctx.close();
}

// 쿠키: 127.0.0.1·localhost 에서 받은 Set-Cookie 를 저장했는지
for (const host of ["127.0.0.1", "localhost"]) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  for (let i = 0; i < COOKIE_CASES.length; i++) await page.goto(`http://${host}:8001/setc?i=${i}`);
  const names = (await ctx.cookies()).map((c) => c.name);
  out.cookies[host] = Object.fromEntries(COOKIE_CASES.map((c) => [c.split("=")[0], names.includes(c.split("=")[0]) ? 1 : 0]));
  await ctx.close();
}

fs.writeFileSync(path.join(outDir, `browser-${which}.json`), JSON.stringify(out, null, 1) + "\n");
await browser.close();
for (const s of servers) s.close();
