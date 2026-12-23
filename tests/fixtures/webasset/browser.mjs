// 브라우저에서: 원래 SVG 와 줄인 SVG 를 같은 크기로 그려 픽셀 비교, data URI 두 꼴을 <img>·CSS 배경으로 불러 같은지, 파비콘 PNG·ICO 를 풀어 픽셀을,
// HTML 사례를 DOMParser 로 읽은 메타 → <출력 폴더>/browser-<브라우저>.json
// node browser.mjs <inputs.json> <출력 폴더> <chromium|firefox|webkit>
import fs from "node:fs";
import http from "node:http";
import * as pw from "playwright";

const [inFile, outDir, which] = process.argv.slice(2);
const input = JSON.parse(fs.readFileSync(inFile, "utf8"));
const server = http.createServer((req, res) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><html><body></body></html>"));
await new Promise((r) => server.listen(8090, "127.0.0.1", r));
const browser = await pw[which].launch();
const page = await browser.newPage();
await page.goto("http://127.0.0.1:8090/");
const out = { browser: which, version: browser.version(), svg: {}, fav: {}, meta: {} };

const R = 96;
for (const [k, v] of Object.entries(input.svgs)) {
  out.svg[k] = await page.evaluate(
    async ({ v, R }) => {
      const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("load")); i.src = src; });
      const blobUrl = (s) => URL.createObjectURL(new Blob([s], { type: "image/svg+xml" }));
      const px = (img) => { const c = document.createElement("canvas"); c.width = c.height = R; const g = c.getContext("2d"); g.drawImage(img, 0, 0, R, R); return g.getImageData(0, 0, R, R).data; };
      const diff = (a, b) => { let max = 0, n = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > max) max = d; if (d > 16) n++; } return { max, n }; };
      const r = {};
      try {
        const a = px(await load(blobUrl(v.src)));
        const b = px(await load(blobUrl(v.min)));
        r.min = diff(a, b);
        let ink = 0; for (let i = 3; i < a.length; i += 4) if (a[i]) ink++;
        r.ink = ink;
        if (v.bad) r.bad = diff(a, px(await load(blobUrl(v.bad))));
        r.uri = diff(a, px(await load(v.uri)));
        r.b64 = diff(a, px(await load(v.b64)));
        // CSS 배경으로도 불러지는지 (불러진 뒤 크기)
        const d = document.createElement("div");
        d.style.cssText = `width:10px;height:10px;background-image:url("${v.uri}")`;
        document.body.append(d);
        r.css = getComputedStyle(d).backgroundImage.startsWith('url("data:image/svg+xml,') ? 1 : 0;
        d.remove();
      } catch (e) { r.error = String(e); }
      return r;
    },
    { v, R }
  );
}
for (const f of input.fav) {
  if (!/\.(png|ico)$/.test(f.name)) continue;
  out.fav[f.name] = await page.evaluate(async (f) => {
    const mime = f.name.endsWith(".ico") ? "image/x-icon" : "image/png";
    try {
      const i = new Image();
      await new Promise((ok, no) => { i.onload = ok; i.onerror = () => no(new Error("load")); i.src = `data:${mime};base64,${f.b64}`; });
      const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight;
      const g = c.getContext("2d"); g.drawImage(i, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      // 픽셀 요약: 알파 합, 가운데 점
      let a = 0; for (let k = 3; k < d.length; k += 4) a += d[k];
      const m = ((c.height >> 1) * c.width + (c.width >> 1)) * 4;
      return { w: i.naturalWidth, h: i.naturalHeight, alpha: a, mid: [...d.slice(m, m + 4)], corner: [...d.slice(0, 4)] };
    } catch (e) { return { error: String(e) }; }
  }, f);
}
for (const [k, html] of Object.entries(input.html)) {
  out.meta[k] = await page.evaluate((html) => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const tags = [];
    for (const m of doc.querySelectorAll("meta")) {
      const content = m.getAttribute("content");
      if (content === null) continue;
      for (const a of ["property", "name", "itemprop", "http-equiv"]) {
        const key = m.getAttribute(a);
        if (!key) continue;
        tags.push({ key: a === "http-equiv" ? key.toLowerCase() : key.trim(), value: content, attr: a, inBody: doc.body.contains(m) });
        break;
      }
    }
    const t = [...doc.querySelectorAll("title")].filter((x) => !x.closest("svg"));
    const links = [...doc.querySelectorAll("link[href]")];
    const rel = (l) => (l.getAttribute("rel") ?? "").toLowerCase().split(/\s+/);
    return {
      title: t[0]?.textContent.replace(/\s+/g, " ").trim(),
      titles: t.length,
      lang: doc.documentElement.getAttribute("lang") ?? undefined,
      canonical: links.find((l) => rel(l).includes("canonical"))?.getAttribute("href"),
      icons: links.filter((l) => rel(l).some((r) => ["icon", "apple-touch-icon", "mask-icon", "apple-touch-icon-precomposed"].includes(r))).map((l) => l.getAttribute("href")),
      base: doc.querySelector("base[href]")?.getAttribute("href") ?? undefined,
      charset: doc.querySelector("meta[charset]")?.getAttribute("charset") ?? undefined,
      jsonLd: doc.querySelectorAll('script[type="application/ld+json"]').length,
      tags
    };
  }, html);
}
await browser.close();
server.close();
fs.writeFileSync(`${outDir}/browser-${which}.json`, JSON.stringify(out, null, 1) + "\n");
