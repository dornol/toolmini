// /ascii ASCII 아트 기준 자료: 식으로 만든 그림(RGBA)과 설정마다 우리 결과(칸 밝기·글자) → cases.json
// make.sh 가 같은 그림을 Pillow 로 밝기(convert('L'))·줄이기(Image.BOX) 해 맞춘다. node_modules/.bin/jiti gen.mjs [그림 폴더]
import fs from "node:fs";
import path from "node:path";
import { imageToAscii, gridSize } from "../../../src/lib/asciiart.ts";

function make(w, h, f) {
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(f(x, y), (y * w + x) * 4);
  return { w, h, px };
}
export const IMAGES = {
  // 가로·세로가 섞인 기울기 (불투명)
  gradient: make(97, 61, (x, y) => [Math.round((x / 96) * 255), Math.round((y / 60) * 255), (x * y) % 256, 255]),
  // 흰 배경 없이 투명한 바깥, 가운데 진한 원 (가장자리 반투명)
  circle: make(120, 80, (x, y) => {
    const d = Math.hypot(x - 60, y - 40);
    return d < 30 ? [20, 40, 160, 255] : d < 34 ? [20, 40, 160, Math.round(((34 - d) / 4) * 255)] : [0, 0, 0, 0];
  }),
  // 색 바둑판
  checker: make(64, 64, (x, y) => (((x >> 3) + (y >> 3)) % 2 ? [230, 80, 30, 255] : [10, 200, 120, 255])),
  // 그림보다 칸이 많을 때 (늘리기)
  tiny: make(7, 5, (x, y) => [x * 36, y * 60, 128, 255]),
};
export const CONFIGS = [
  ["gradient", { cols: 40, ramp: "standard", invert: false, aspect: 0.5, threshold: 128 }],
  ["gradient", { cols: 33, ramp: "detailed", invert: true, aspect: 0.5, threshold: 128 }],
  ["circle", { cols: 30, ramp: "blocks", invert: false, aspect: 0.5, threshold: 128 }],
  ["circle", { cols: 24, ramp: "braille", invert: false, aspect: 0.5, threshold: 128 }],
  ["checker", { cols: 16, ramp: "standard", invert: false, aspect: 0.5, threshold: 128 }],
  ["checker", { cols: 19, ramp: "braille", invert: true, aspect: 0.5, threshold: 150 }],
  ["tiny", { cols: 20, ramp: "standard", invert: false, aspect: 0.5, threshold: 128 }],
];

export function cases() {
  return CONFIGS.map(([img, o]) => {
    const { w, h, px } = IMAGES[img];
    const r = imageToAscii(px, w, h, o);
    const g = gridSize(w, h, o);
    return { img, o, W: g.W, H: g.H, cols: r.cols, rows: r.rows, cells: [...r.cells], text: r.text };
  });
}

if (process.argv[1]?.endsWith("gen.mjs")) {
  const dir = process.argv[2];
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    for (const [k, { w, h, px }] of Object.entries(IMAGES)) fs.writeFileSync(path.join(dir, `${k}_${w}x${h}.rgba`), px);
  } else process.stdout.write(JSON.stringify(cases()) + "\n");
}
