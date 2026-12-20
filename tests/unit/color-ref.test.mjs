import { it } from 'vitest';
// color.ts 를 colorjs.io 0.5.2(CSS Color 4 명세 편집자들의 구현, tests/fixtures/color/ref-colorjs.json, make.sh 로 다시 만듦)와,
// 이 컴퓨터에 Chrome 이 있으면 실제 Chrome 의 CSS 해석(CSS.supports·canvas 픽셀)과 맞춘다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as K from '../../src/lib/color.ts';

const FX = new URL('../fixtures/color/', import.meta.url);
const C = JSON.parse(fs.readFileSync(new URL('cases.json', FX), 'utf8'));
const REF = JSON.parse(fs.readFileSync(new URL('ref-colorjs.json', FX), 'utf8'));
// colorjs 가 NaN(null)을 낸 좌표는 비교하지 않는다
const near = (a, b, tol) => a.every((x, i) => b[i] === null || Math.abs(x - b[i]) <= tol);
// colorjs.io 0.5.2 는 none 을 NaN 으로 끌고 가 회색·NaN 을 내지만, CSS Color 4 §4.4 는 변환할 때 none 을 0 으로 본다 (Chrome 도 같음 — 아래 Chrome 시험)
const NONE = (s) => /\bnone\b/.test(s);
// 색상(hue)은 0 과 360 이 같고, 채도가 거의 없으면 의미가 없다
const hueNear = (a, b, tol) => Math.abs(((a - b + 540) % 360) - 180) <= tol;

it('해석한 sRGB 값·알파가 colorjs.io 와 같다 (hex·rgb·hsl·hwb·lab·lch·oklab·oklch·color(), 각도 단위, none)', () => {
	const diffs = [];
	for (const s of C.inputs) {
		const r = REF.inputs[s];
		if (r.error || NONE(s)) continue;
		const o = K.parse(s).rgb;
		if (!near([o.r, o.g, o.b, o.alpha], [...r.srgb, r.alpha], 1e-4)) diffs.push({ s, ours: [o.r, o.g, o.b, o.alpha], ref: [...r.srgb, r.alpha] });
	}
	assert.deepEqual(diffs, []);
});

it('HEX(색역 밖은 CSS Color 4 OKLCH 색역 맞춤)와 다른 공간 좌표가 colorjs.io 와 같다', () => {
	const diffs = [];
	for (const s of C.inputs) {
		const r = REF.inputs[s];
		if (r.error || NONE(s)) continue;
		const c = K.parse(s).rgb;
		const g = K.toGamut(c);
		const d = (what, ok) => ok || diffs.push(`${s} ${what}`);
		d(`hex ${K.toHex(c, false)} ≠ ${r.hex}`, K.toHex(c, false) === r.hex.slice(0, 7));
		const [h, sat, l] = K.toHsl(g);
		// 흰색·검정 근처(l 이 0·100)는 색상·채도가 의미 없다
		const degenerate = l < 0.01 || l > 99.99;
		d(`hsl ${[h, sat, l]} ≠ ${r.hsl}`, degenerate || (near([sat, l], [r.hsl[1], r.hsl[2]], 0.01) && (sat < 0.01 || r.hsl[0] === null || hueNear(h, r.hsl[0], 0.01))));
		const ok = K.toOklch(c);
		d(`oklch ${ok} ≠ ${r.oklch}`, near([ok[0], ok[1]], [r.oklch[0], r.oklch[1]], 1e-4) && (ok[1] < 1e-4 || hueNear(ok[2], r.oklch[2], 0.01)));
		d(`oklab`, near(K.toOklab(c), r.oklab, 1e-4));
		d(`lab ${K.toLab(c)} ≠ ${r.lab}`, near(K.toLab(c), r.lab, 0.01));
		const lch = K.toLch(c);
		d(`lch`, near([lch[0], lch[1]], [r.lch[0], r.lch[1]], 0.01) && (lch[1] < 0.01 || hueNear(lch[2], r.lch[2], 0.01)));
		d(`p3 ${K.toP3(c)} ≠ ${r.p3}`, near(K.toP3(c), r.p3, 1e-4));
		// 색역 경계 바로 위(1e-4 안)는 두 구현의 허용 오차가 달라 빼고 본다
		const edge = [c.r, c.g, c.b].some((x) => Math.abs(x) < 1e-4 || Math.abs(x - 1) < 1e-4);
		d('inGamut', edge || K.inGamut(c) === r.inGamut);
	}
	assert.deepEqual(diffs, []);
});

it('WCAG 2.1 대비 (반투명은 배경에 합성)가 colorjs.io 와 소수 둘째 자리까지 같다', () => {
	C.contrast.forEach(([f, b], i) => assert.ok(Math.abs(K.contrast(K.parse(f).rgb, K.parse(b).rgb) - REF.contrast[i]) < 0.01, `${f} on ${b}: ${K.contrast(K.parse(f).rgb, K.parse(b).rgb)} vs ${REF.contrast[i]}`));
	assert.equal(Number(K.contrast(K.parse('#767676').rgb, K.parse('#fff').rgb).toFixed(2)), 4.54);
});

it('none 은 0 으로, 음수 각도는 360 을 더해 (CSS Color 4)', () => {
	assert.equal(K.toHex(K.parse('hsl(none 50% 50%)').rgb), K.toHex(K.parse('hsl(0 50% 50%)').rgb));
	assert.equal(K.toHex(K.parse('oklch(60% 0.15 none)').rgb), K.toHex(K.parse('oklch(60% 0.15 0)').rgb));
	assert.equal(K.toHex(K.parse('hsl(-90deg 80% 30%)').rgb), K.toHex(K.parse('hsl(270 80% 30%)').rgb));
	assert.equal(K.toHex(K.parse('hwb(-120 10% 10%)').rgb), K.toHex(K.parse('hwb(240 10% 10%)').rgb));
	assert.equal(K.toHex(K.parse('hsl(-90deg 80% 30%)').rgb), '#4d0f8a');
});

const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

it.skipIf(!CHROME)('실제 Chrome: 받는 입력이 같고(CSS.supports), 색역 안 색의 canvas 픽셀이 우리 HEX 와 같다', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-color-'));
	const page = path.join(dir, 'p.html');
	fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><body><pre id="o"></pre><script>
const inputs = ${JSON.stringify(C.inputs)};
const cv = document.createElement('canvas'); cv.width = cv.height = 1;
const ctx = cv.getContext('2d', { colorSpace: 'srgb' });
const out = inputs.map((s) => { const ok = CSS.supports('color', s); let px = null;
  if (ok) { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = s; ctx.fillRect(0, 0, 1, 1); px = [...ctx.getImageData(0, 0, 1, 1).data]; }
  return { s, ok, px }; });
document.getElementById('o').textContent = JSON.stringify(out);
</script>`);
	const dom = execFileSync(CHROME, ['--headless=new', '--disable-gpu', `--user-data-dir=${path.join(dir, 'profile')}`, '--dump-dom', 'file://' + page], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 });
	const res = JSON.parse(/<pre id="o">([^<]*)<\/pre>/.exec(dom)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
	const diffs = [];
	for (const { s, ok, px } of res) {
		let ours;
		try {
			ours = K.parse(s).rgb;
		} catch {
			ours = null;
		}
		if (ok !== !!ours) diffs.push(`${s}: Chrome ${ok ? '받음' : '거부'}, 우리 ${ours ? '받음' : '거부'}`);
		// 불투명·색역 안 색만 픽셀 비교 (반투명은 미리 곱한 알파, 색역 밖은 Chrome canvas 가 그냥 자름)
		if (ok && ours && ours.alpha === 1 && K.inGamut(ours)) {
			const hex = '#' + px.slice(0, 3).map((x) => x.toString(16).padStart(2, '0')).join('');
			const want = K.toHex(ours, false);
			const off = [1, 3, 5].map((i) => Math.abs(parseInt(hex.slice(i, i + 2), 16) - parseInt(want.slice(i, i + 2), 16)));
			if (Math.max(...off) > 1) diffs.push(`${s}: Chrome ${hex} ≠ 우리 ${want}`);
		}
	}
	assert.deepEqual(diffs, []);
});
