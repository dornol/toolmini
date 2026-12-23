// 브라우저에 넘길 것: 원래·줄인 SVG, data URI 두 꼴, 파비콘 파일, HTML 사례 → <출력>/inputs.json (jiti 로 TS 를 불러온다)
// node_modules/.bin/jiti gen.mjs <출력 폴더>
import fs from "node:fs";
import { SVGS, HTMLS } from "./cases.mjs";

export async function inputs() {
  const W = await import("../../../src/lib/webasset.ts");
  const G = await import("../../../src/lib/imggen.ts");
  const svgs = Object.fromEntries(
    Object.entries(SVGS).map(([k, v]) => {
      const src = v ?? W.SAMPLE_SVG;
      const r = W.optimizeSvg(src);
      // 대조군: 일부러 틀리게 줄인 것 — 브라우저 비교가 그 차이를 잡는지
      const bad = { inherit: r.svg.replace(' fill-opacity="1"', ""), text: r.svg.replace(/a {4}b {2}/, "a b ") }[k];
      return [k, { src, min: r.svg, bad, uri: W.svgDataUri(r.svg), b64: W.base64DataUri(new TextEncoder().encode(r.svg), "image/svg+xml"), removed: r.removed }];
    })
  );
  // 파비콘: 투명 가장자리가 있는 그림(패턴 + 원 모양 알파)에서
  const base = G.pattern({ kind: "blobs", w: 300, h: 200, seed: "favicon" });
  for (let y = 0; y < base.h; y++) for (let x = 0; x < base.w; x++) if ((x - 150) ** 2 + (y - 100) ** 2 > 95 ** 2) base.data[(y * base.w + x) * 4 + 3] = 0;
  const files = W.faviconSet(base, { name: "시험", themeColor: "#123456" });
  const fav = files.map((f) => ({ name: f.name, b64: Buffer.from(typeof f.data === "string" ? new TextEncoder().encode(f.data) : f.data).toString("base64") }));
  // 화면 시험(page.mjs)에 올릴 PNG: 파비콘과 같은 그림 (알파는 0·255 뿐이라 canvas 를 거쳐도 픽셀이 그대로)
  const E = await import("../../../src/lib/imgenc.ts");
  const { PAGES } = await import("../html2md/cases.mjs");
  return { svgs, fav, html: HTMLS, page: { png: Buffer.from(E.encodePng(base)).toString("base64"), svg: W.SAMPLE_SVG, wiki: PAGES.wiki, sampleHtml: W.SAMPLE_HTML } };
}

if (process.argv[1]?.endsWith("gen.mjs")) fs.writeFileSync(`${process.argv[2]}/inputs.json`, JSON.stringify(await inputs()));
