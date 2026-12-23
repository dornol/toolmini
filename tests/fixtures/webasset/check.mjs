// browser-<브라우저>.json 판정: 줄인 SVG·data URI 두 꼴이 원래와 같게 그려짐(안티앨리어싱 차이만), 대조군은 다르게, 파비콘은 node 에서 만든 픽셀 그대로,
// 메타는 readMeta 가 DOMParser 와 같게 읽음
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { inputs } from "./gen.mjs";

export const BROWSERS = ["chromium", "firefox", "webkit"];
// 다른 픽셀 판정: 한 채널이라도 16 넘게 다르면. 좌표 반올림(소수 3자리)이 낳는 안티앨리어싱 차이는 그보다 작다
const SAME = (d, msg) => assert.ok(d && d.n === 0 && d.max <= 16, `${msg}: ${JSON.stringify(d)}`);

export async function checkBrowsers(dir) {
  const W = await import("../../../src/lib/webasset.ts");
  const { decodePngRgba } = await import("./png.mjs");
  const inp = await inputs();
  const all = [];
  for (const b of BROWSERS) {
    const o = JSON.parse(fs.readFileSync(path.join(dir, `browser-${b}.json`), "utf8"));
    assert.equal(o.browser, b);
    assert.deepEqual(Object.keys(o.svg), Object.keys(inp.svgs), b);
    for (const [k, r] of Object.entries(o.svg)) {
      assert.equal(r.error, undefined, `${b} ${k}`);
      assert.ok(r.ink > 500, `${b} ${k}: 그려진 것이 거의 없음 (${r.ink})`);
      SAME(r.min, `${b} ${k} 줄인 SVG`);
      SAME(r.uri, `${b} ${k} data URI (% 인코딩)`);
      SAME(r.b64, `${b} ${k} data URI (base64)`);
      assert.equal(r.css, 1, `${b} ${k} CSS url("…")`);
    }
    // 대조군: 부모의 fill-opacity 를 이어받게 된 사각형은 모든 브라우저에서, 공백을 합친 글은 xml:space="preserve" 를 지키는 Firefox 에서 달라진다
    assert.ok(o.svg.inherit.bad.n > 100, `${b} 대조군 inherit: ${JSON.stringify(o.svg.inherit.bad)}`);
    if (b === "firefox") assert.ok(o.svg.text.bad.n > 100, `${b} 대조군 text`);
    else assert.equal(o.svg.text.bad.n, 0, `${b} 대조군 text (preserve 를 지키지 않음)`);
    // 파비콘: 브라우저가 푼 픽셀 = node 에서 만든 PNG (ICO 는 가장 큰 48 을 고름)
    for (const f of inp.fav.filter((f) => /\.(png|ico)$/.test(f.name))) {
      const r = o.fav[f.name];
      assert.equal(r.error, undefined, `${b} ${f.name}`);
      const png = f.name.endsWith(".ico") ? icoLargest(Buffer.from(f.b64, "base64")) : Buffer.from(f.b64, "base64");
      const img = decodePngRgba(png);
      assert.deepEqual([r.w, r.h], [img.w, img.h], `${b} ${f.name}`);
      let a = 0;
      for (let i = 3; i < img.data.length; i += 4) a += img.data[i];
      assert.equal(r.alpha, a, `${b} ${f.name} 알파 합`);
      const m = ((img.h >> 1) * img.w + (img.w >> 1)) * 4;
      // 반투명이 없는 가운데 점은 그대로 (canvas 는 알파를 곱해 담으므로 반투명 점은 ±1)
      assert.deepEqual(r.mid, [...img.data.slice(m, m + 4)], `${b} ${f.name} 가운데`);
      assert.deepEqual(r.corner, [...img.data.slice(0, 4)], `${b} ${f.name} 구석`);
    }
    // 메타: DOMParser 가 읽은 것 = readMeta
    for (const [k, html] of Object.entries(inp.html)) {
      const m = W.readMeta(html);
      const r = o.meta[k];
      assert.deepEqual(m.tags, r.tags, `${b} ${k} meta`);
      assert.equal(m.title, r.title, `${b} ${k} title`);
      assert.equal(m.titles, r.titles, `${b} ${k} title 수`);
      assert.equal(m.lang, r.lang, `${b} ${k} lang`);
      assert.equal(m.canonical, r.canonical ?? undefined, `${b} ${k} canonical`);
      assert.deepEqual(m.icons.map((i) => i.href), r.icons, `${b} ${k} icons`);
      assert.equal(m.base, r.base, `${b} ${k} base`);
      assert.equal(m.jsonLd, r.jsonLd, `${b} ${k} JSON-LD`);
      if (r.charset) assert.equal(m.charset, r.charset, `${b} ${k} charset`);
    }
    all.push(o);
  }
  return all;
}

/** ICO 에서 가장 큰 PNG 항목 */
export function icoLargest(b) {
  const n = b.readUInt16LE(4);
  let best = null;
  for (let i = 0; i < n; i++) {
    const e = 6 + i * 16;
    const w = b[e] || 256;
    if (!best || w > best.w) best = { w, size: b.readUInt32LE(e + 8), off: b.readUInt32LE(e + 12) };
  }
  return b.subarray(best.off, best.off + best.size);
}

/** page-<브라우저>.json 판정: /web 화면에서 만든 것 = node 에서 같은 입력으로 만든 것 */
export async function checkPages(dir) {
  const W = await import("../../../src/lib/webasset.ts");
  const E = await import("../../../src/lib/imgenc.ts");
  const { htmlToMarkdown } = await import("../../../src/lib/html2md.ts");
  const { decodePngRgba } = await import("./png.mjs");
  const crypto = await import("node:crypto");
  const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
  const inp = (await inputs()).page;
  const all = [];
  for (const b of BROWSERS) {
    const o = JSON.parse(fs.readFileSync(path.join(dir, `page-${b}.json`), "utf8"));
    assert.equal(o.browser, b);
    assert.deepEqual(o.errors, [], `${b} 페이지 오류`);
    for (const k of ["md", "svg", "datauri", "favPng", "favSvg", "meta"]) assert.equal(o[k]?.error, undefined, `${b} ${k}: ${o[k]?.error}`);
    // 서식 붙여 넣기 (Firefox 는 만든 붙여 넣기 이벤트가 clipboardData 를 싣지 않아 소스로)
    assert.equal(o.md.pasted, b !== "firefox", `${b} 붙여 넣기`);
    if (o.md.pasted) assert.match(o.md.note, /복사한 서식\(text\/html 1\.2 KB\)/);
    assert.equal(o.md.md, htmlToMarkdown(inp.wiki), `${b} Markdown`);
    const min = W.optimizeSvg(inp.svg);
    assert.equal(o.svg.out, min.svg, `${b} SVG`);
    assert.equal(o.svg.saved, min.svg, `${b} SVG 받기`);
    assert.equal(o.svg.name, "image.min.svg");
    assert.match(o.svg.info, /^1\.5 KB → 436 B \(71% 줄임\) · <sodipodi:namedview>/);
    // 2000자가 넘으면 화면에는 앞부분과 길이만 (복사 단추는 전부)
    const uri = `data:image/png;base64,${inp.png}`;
    assert.equal(o.datauri.last, `${uri.slice(0, 2000)} … (${uri.length.toLocaleString("en-US")}자)`, `${b} data URI`);
    assert.match(o.datauri.info, /^a\.png · image\/png · 원래 /);
    // PNG 에서 만든 파비콘: node 의 faviconSet 과 파일마다 바이트까지 같다 (canvas 를 거쳐도 알파 0·255 그림이라 같은 픽셀)
    const png = decodePngRgba(Buffer.from(inp.png, "base64"));
    const want = W.faviconSet(png, {});
    assert.equal(o.favPng.name, "favicons.zip");
    assert.deepEqual(Object.keys(o.favPng.entries), want.map((f) => f.name), `${b} 파비콘 파일`);
    for (const f of want) assert.equal(o.favPng.entries[f.name].sha256, sha(typeof f.data === "string" ? Buffer.from(f.data) : f.data), `${b} ${f.name}`);
    assert.equal(o.favPng.html, W.faviconHtml({}));
    // SVG 에서: 그림은 브라우저가 그리므로 크기만, icon.svg 는 원본 그대로, HTML·매니페스트
    const s = o.favSvg.entries;
    assert.deepEqual(Object.keys(s), [...want.map((f) => f.name).slice(0, -1), "icon.svg", "site.webmanifest"]);
    assert.equal(s["icon.svg"].text, inp.svg);
    for (const [n, size] of [["favicon-16x16.png", 16], ["apple-touch-icon.png", 180], ["maskable-512x512.png", 512]]) assert.equal(parseInt(s[n].head.slice(32, 40), 16), size, `${b} ${n}`);
    assert.equal(s["favicon.ico"].head.slice(0, 12), "000001000300", `${b} ICO 3장`);
    assert.match(o.favSvg.html, /<link rel="icon" href="\/icon\.svg" type="image\/svg\+xml">/);
    assert.deepEqual(JSON.parse(s["site.webmanifest"].text), JSON.parse(want.at(-1).data));
    // 점검: 예시 HTML + 주소
    const m = W.readMeta(inp.sampleHtml);
    const url = "https://blog.example.com/boot4";
    const f = W.metaFindings(m, url);
    assert.equal(o.meta.findings.length, f.length, `${b} 점검 수`);
    for (const [i, x] of f.entries()) assert.ok(o.meta.findings[i].includes(x.title) && o.meta.findings[i].includes(x.key), `${b} 점검 ${i}: ${o.meta.findings[i]}`);
    assert.equal(o.meta.snippet, W.metaSnippet(m, url));
    assert.match(o.meta.cards, /blog\.example\.com.*Spring Boot 4 로 올리며 겪은 일/);
    all.push(o);
  }
  return all;
}
