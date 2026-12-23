// 테스트 이미지 생성 (src/lib/imggen.ts·imgenc.ts) 의 시험 사례: 파일과 그 파일을 풀었을 때 나와야 할 픽셀(raw)
// node_modules/.bin/jiti gen.mjs <출력 폴더>  → files/<이름>, raw/<id>[.<꼴>].raw, cases.json (make.sh 가 실제 도구로 읽는다)
// cases.json 은 저장본: 파일 sha256 이 같아야 한다 (인코더가 바뀌면 드러남)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import * as G from "../../../src/lib/imggen.ts";
import * as E from "../../../src/lib/imgenc.ts";

const luma = (r, g, b) => (r * 19595 + g * 38470 + b * 7471 + 0x8000) >> 16;
/** Pillow 꼴로 픽셀 바이트 */
export function pixels(img, mode, o = {}) {
  const { w, h, data } = img;
  const n = w * h;
  if (mode === "RGBA") return Uint8Array.from(data);
  if (mode === "RGB") {
    const src = o.flatten ? E.flatten(img) : null;
    const out = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = src ? src[i * 3 + c] : data[i * 4 + c];
    return out;
  }
  if (mode === "L" || mode === "I;16") {
    const f = o.flatten ? E.flatten(img) : null;
    const out = new Uint8Array(n * (mode === "L" ? 1 : 2));
    for (let i = 0; i < n; i++) {
      const v = f ? luma(f[i * 3], f[i * 3 + 1], f[i * 3 + 2]) : luma(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
      if (mode === "L") out[i] = v;
      else out[i * 2] = out[i * 2 + 1] = v;
    }
    return out;
  }
  if (mode === "1") {
    const rl = Math.ceil(w / 8);
    const out = new Uint8Array(rl * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        if (luma(data[p], data[p + 1], data[p + 2]) >= 128) out[y * rl + (x >> 3)] |= 0x80 >> (x & 7);
      }
    return out;
  }
  if (mode === "CMYK") {
    const f = E.flatten(img);
    const out = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) out.set(E.rgbToCmyk(f[i * 3], f[i * 3 + 1], f[i * 3 + 2]), i * 4);
    return out;
  }
  throw new Error(mode);
}

/** 반투명 그러데이션 (알파 시험) */
function alphaImage(w, h) {
  const img = G.pattern({ kind: "linear", w, h, seed: "alpha" });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img.data[(y * w + x) * 4 + 3] = Math.round((x * 255) / (w - 1));
  return img;
}
/** GIF 투명: 바깥 테두리만 비운 체크 (색 둘 + 투명) */
function holeImage() {
  const img = G.pattern({ kind: "checker", w: 60, h: 40, seed: "hole", cell: 10, colors: ["#1d4ed8", "#fbbf24"] });
  for (let y = 0; y < 40; y++) for (let x = 0; x < 60; x++) if (x < 5 || y < 5 || x >= 55 || y >= 35) img.data.set([0, 0, 0, 0], (y * 60 + x) * 4);
  return img;
}

export function cases() {
  const out = [];
  const add = (c) => out.push(c);
  const ph = G.placeholder({ ...G.DEFAULT_PLACEHOLDER });
  add({ id: "ph-default", file: "placeholder-800x600.png", bytes: G.encode(ph, "png"), expect: { format: "PNG", mode: "RGB", w: 800, h: 600 }, raw: { "": pixels(ph, "RGB") } });
  const small = G.placeholder({ w: 97, h: 61, bg: "#1e293b", fg: "#f8fafc", cross: true, border: true });
  add({ id: "ph-png", file: "ph-97x61.png", bytes: G.encode(small, "png"), expect: { format: "PNG", mode: "RGB", w: 97, h: 61 }, raw: { "": pixels(small, "RGB") } });
  add({ id: "ph-jpg", file: "ph-97x61.jpg", bytes: G.encode(small, "jpeg", { quality: 90 }), expect: { format: "JPEG", mode: "RGB", w: 97, h: 61, lossy: true }, raw: { "": pixels(small, "RGB", { flatten: true }) } });
  add({ id: "ph-webp", file: "ph-97x61.webp", bytes: G.encode(small, "webp"), expect: { format: "WEBP", mode: "RGB", w: 97, h: 61 }, raw: { "": pixels(small, "RGB") } });
  add({ id: "ph-gif", file: "ph-97x61.gif", bytes: G.encode(small, "gif"), expect: { format: "GIF", mode: "P", w: 97, h: 61 }, raw: { "": pixels(small, "RGBA") } });
  add({ id: "ph-bmp", file: "ph-97x61.bmp", bytes: G.encode(small, "bmp"), expect: { format: "BMP", mode: "RGB", w: 97, h: 61 }, raw: { "": pixels(small, "RGB", { flatten: true }) } });
  const icons = [16, 32, 48].map((s) => G.placeholder({ w: s, h: s, bg: "#2563eb", fg: "#ffffff", text: "T" }));
  add({ id: "ico", file: "favicon.ico", bytes: E.encodeIco(icons), expect: { format: "ICO", mode: "RGBA", w: 48, h: 48, sizes: [[16, 16], [32, 32], [48, 48]] }, raw: Object.fromEntries(icons.map((i) => [String(i.w), pixels(i, "RGBA")])) });

  for (const [kind] of G.PATTERNS) {
    const img = G.pattern({ kind, w: 200, h: 150, seed: "fixture" });
    add({ id: `pat-${kind}`, file: `pattern-${kind}.png`, bytes: G.encode(img, "png"), expect: { format: "PNG", mode: "RGB", w: 200, h: 150 }, raw: { "": pixels(img, "RGB") } });
  }
  const noise = G.pattern({ kind: "noise", w: 131, h: 77, seed: "w" });
  add({ id: "pat-noise-webp", file: "noise.webp", bytes: G.encode(noise, "webp"), expect: { format: "WEBP", mode: "RGB", w: 131, h: 77 }, raw: { "": pixels(noise, "RGB") } });
  const tri = G.pattern({ kind: "triangles", w: 333, h: 201, seed: "j" });
  add({ id: "pat-tri-jpg", file: "triangles-q75.jpg", bytes: G.encode(tri, "jpeg", { quality: 75 }), expect: { format: "JPEG", mode: "RGB", w: 333, h: 201, lossy: true }, raw: { "": pixels(tri, "RGB", { flatten: true }) } });
  const grad = G.pattern({ kind: "radial", w: 120, h: 90, seed: "g" });
  add({ id: "gif-dither", file: "radial-dithered.gif", bytes: G.encode(grad, "gif"), expect: { format: "GIF", mode: "P", w: 120, h: 90, dithered: true }, raw: { "": pixels(grad, "RGBA") } });
  const hole = holeImage();
  add({ id: "gif-transparent", file: "transparent.gif", bytes: G.encode(hole, "gif"), expect: { format: "GIF", mode: "P", w: 60, h: 40 }, raw: { "": pixels(hole, "RGBA") } });

  // PNG 꼴
  const al = alphaImage(97, 61);
  const pv = [
    ["rgba", {}, "RGBA"],
    ["rgb", { color: "rgb" }, "RGB"],
    ["gray", { color: "gray" }, "L"],
    ["gray1", { color: "gray1" }, "1"],
    ["rgb16", { color: "rgb", depth16: true }, "RGB"],
    ["gray16", { color: "gray", depth16: true }, "I;16"],
    ["interlaced", { interlace: true }, "RGBA"],
    ["interlaced-gray1", { color: "gray1", interlace: true }, "1"]
  ];
  for (const [n, o, mode] of pv) add({ id: `png-${n}`, file: `alpha-${n}.png`, bytes: E.encodePng(al, o), expect: { format: "PNG", mode, w: 97, h: 61, interlaced: !!o.interlace }, raw: { "": pixels(al, mode) } });
  const tiny = G.pattern({ kind: "noise", w: 13, h: 7, seed: "t" });
  add({ id: "png-tiny-interlaced", file: "tiny-13x7-interlaced.png", bytes: E.encodePng(tiny, { interlace: true }), expect: { format: "PNG", mode: "RGB", w: 13, h: 7, interlaced: true }, raw: { "": pixels(tiny, "RGB") } });
  const one = G.blank(1, 1, [255, 0, 0, 255]);
  add({ id: "png-1x1", file: "1x1.png", bytes: E.encodePng(one), expect: { format: "PNG", mode: "RGB", w: 1, h: 1 }, raw: { "": pixels(one, "RGB") } });
  // JPEG 꼴
  const jv = [
    ["q50-420", { quality: 50 }, "RGB"],
    ["q90-444", { quality: 90, subsample: false }, "RGB"],
    ["q100", { quality: 100, subsample: false }, "RGB"],
    ["gray", { quality: 85, color: "gray" }, "L"],
    ["cmyk", { quality: 90, color: "cmyk" }, "CMYK"]
  ];
  for (const [n, o, mode] of jv) add({ id: `jpg-${n}`, file: `alpha-${n}.jpg`, bytes: E.encodeJpeg(al, o), expect: { format: "JPEG", mode, w: 97, h: 61, lossy: true }, raw: { "": pixels(al, mode, { flatten: true }) } });
  add({ id: "webp-alpha", file: "alpha.webp", bytes: E.encodeWebp(al), expect: { format: "WEBP", mode: "RGBA", w: 97, h: 61 }, raw: { "": pixels(al, "RGBA") } });
  add({ id: "bmp-alpha", file: "alpha.bmp", bytes: E.encodeBmp(al), expect: { format: "BMP", mode: "RGB", w: 97, h: 61 }, raw: { "": pixels(al, "RGB", { flatten: true }) } });

  // EXIF 방향: 저장한 픽셀은 돌아가 있고, exif_transpose 하면 똑바로
  for (let o = 1; o <= 8; o++) {
    const up = G.orientationUpright(o, 120, 80);
    const st = G.storeForOrientation(up, o);
    add({ id: `exif-${o}-jpg`, file: `orientation-${o}.jpg`, bytes: G.encode(st, "jpeg", { quality: 92, exif: o }), expect: { format: "JPEG", mode: "RGB", w: st.w, h: st.h, orientation: o, lossy: true }, raw: { "": pixels(st, "RGB", { flatten: true }), upright: pixels(up, "RGB") } });
    add({ id: `exif-${o}-png`, file: `orientation-${o}.png`, bytes: G.encode(st, "png", { exif: o }), expect: { format: "PNG", mode: "RGB", w: st.w, h: st.h, orientation: o }, raw: { "": pixels(st, "RGB"), upright: pixels(up, "RGB") } });
  }

  // 정확한 크기
  const ex = G.pattern({ kind: "blobs", w: 64, h: 48, seed: "x" });
  const sizes = [
    ["png", 10000], ["png", 1048577], ["jpeg", 50000], ["jpeg", 131075], ["jpeg", 65537 + 2 + 5000], ["gif", 3000], ["gif", 1048576 + 1], ["gif", 7000 + 256], ["bmp", 100000], ["webp", 20002]
  ];
  for (const [f, size] of sizes) {
    const info = G.fmtInfo(f);
    const mode = f === "gif" ? "P" : "RGB";
    add({ id: `size-${f}-${size}`, file: `exact-${size}.${info.ext}`, bytes: G.encode(ex, f, { padTo: size, quality: 85 }), expect: { format: { png: "PNG", jpeg: "JPEG", gif: "GIF", bmp: "BMP", webp: "WEBP" }[f], mode, w: 64, h: 48, size, lossy: f === "jpeg", dithered: f === "gif" }, raw: { "": pixels(ex, f === "gif" ? "RGBA" : "RGB", { flatten: f === "jpeg" || f === "bmp" }) } });
  }

  // 아바타
  for (const [name, size] of [["alice", 120], ["bob", 64], ["toolmini", 100]]) {
    const img = G.identicon(name, size);
    add({ id: `identicon-${name}`, file: `identicon-${name}.png`, bytes: G.encode(img, "png"), expect: { format: "PNG", mode: "RGB", w: size, h: size }, raw: { "": pixels(img, "RGB") } });
    add({ id: `identicon-${name}-svg`, file: `identicon-${name}.svg`, bytes: new TextEncoder().encode(G.identiconSvg(name, size)), expect: { svg: true, w: size, h: size, same: `identicon-${name}` }, raw: { "": pixels(img, "RGB") } });
  }
  for (const [name, shape] of [["김민준", "circle"], ["John Smith", "rounded"], ["dev@example.com", "square"]]) add({ id: `avatar-${shape}`, file: `avatar-${shape}.svg`, bytes: new TextEncoder().encode(G.avatarSvg(name, 128, shape)), expect: { svg: true, w: 128, h: 128 } });

  // 특이한 파일
  for (const f of G.oddFiles()) add({ id: `odd-${f.id}`, file: `odd-${f.id}${path.extname(f.name)}`, name: f.name, bytes: f.bytes, expect: { odd: f.id } });
  return out;
}

const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
/** 저장본에 남길 것 (바이트·raw 는 빼고 sha256) */
export const manifest = (cs) => cs.map(({ bytes, raw, ...c }) => ({ ...c, length: bytes.length, sha256: sha(bytes), raw: raw ? Object.keys(raw) : [] }));

if (process.argv[2]) {
  const dir = process.argv[2];
  const cs = cases();
  fs.mkdirSync(path.join(dir, "files"), { recursive: true });
  fs.mkdirSync(path.join(dir, "raw"), { recursive: true });
  for (const c of cs) {
    fs.writeFileSync(path.join(dir, "files", c.file), c.bytes);
    for (const [k, v] of Object.entries(c.raw ?? {})) fs.writeFileSync(path.join(dir, "raw", `${c.id}${k ? "." + k : ""}.raw`), v);
  }
  fs.writeFileSync(path.join(dir, "cases.json"), JSON.stringify(manifest(cs), null, 1) + "\n");
}
