// Playwright 의 Chromium·Firefox·WebKit 에서 image-ops(ops.js 로 옮긴 것)를 돌려 기준과 비교 → results.json
// node run.mjs <ops.js> <출력 json>
import fs from 'node:fs';
import { chromium, firefox, webkit } from 'playwright';
import { CASES, source, expected, compare } from './ref.mjs';

const opsJs = fs.readFileSync(process.argv[2], 'utf8');
const src = source();
const out = {};
for (const [name, type] of [['chromium', chromium], ['firefox', firefox], ['webkit', webkit]]) {
	const browser = await type.launch();
	const page = await browser.newPage();
	await page.setContent('<!doctype html><body></body>');
	await page.addScriptTag({ content: opsJs });
	out[name] = { version: browser.version(), cases: {} };
	for (const c of Object.keys(CASES)) {
		const got = await page.evaluate(
			({ src, c }) => {
				const O = window.ImageOps;
				const base = document.createElement('canvas');
				base.width = src.w;
				base.height = src.h;
				base.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(src.d), src.w, src.h), 0, 0);
				let r = O.render(base, c.ops ?? []);
				if (c.adjust) r = O.finalize(r, c.adjust, null);
				return { w: r.width, h: r.height, d: Array.from(r.getContext('2d').getImageData(0, 0, r.width, r.height).data), filter: 'filter' in CanvasRenderingContext2D.prototype };
			},
			{ src: { w: src.w, h: src.h, d: Array.from(src.d) }, c: CASES[c] }
		);
		out[name].ctxFilter = got.filter;
		out[name].cases[c] = compare({ w: got.w, h: got.h, d: Uint8ClampedArray.from(got.d) }, expected(c));
	}
	await browser.close();
}
fs.writeFileSync(process.argv[3], JSON.stringify(out, null, 1) + '\n');
