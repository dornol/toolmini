import { it } from 'vitest';
// /image-edit 의 편집 연산(image-ops.ts)을 캔버스 없이 계산한 기준(tests/fixtures/imageops/ref.mjs)과 맞춘다.
// results.json: Chromium·Firefox·WebKit 에서 실제로 돌린 결과 (make.sh·Docker 시험 imageops 가 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as O from '../../src/lib/image-ops.ts';
import { CASES, source, expected, compare } from '../fixtures/imageops/ref.mjs';

const R = JSON.parse(fs.readFileSync(new URL('../fixtures/imageops/results.json', import.meta.url), 'utf8'));
// 허용 차이: 기하·가리기는 0, 모자이크·보정은 반올림 1, 흐림은 상자 3번으로 가우스를 근사한 차이
const LIMIT = (c) => (c.startsWith('blur-edge') ? { max: 30, mean: 1 } : c.startsWith('blur') ? { max: 3, mean: 0.1 } : c === 'mosaic' || CASES[c].adjust ? { max: 1, mean: 0.1 } : { max: 0, mean: 0 });

it('세 브라우저 엔진 모두 기준과 같다 (Safari 처럼 ctx.filter 가 없어도 흐림·보정이 된다)', () => {
	assert.deepEqual(Object.keys(R), ['chromium', 'firefox', 'webkit']);
	assert.equal(R.webkit.ctxFilter, false); // 이 엔진에서도 결과가 같아야 함
	for (const [engine, r] of Object.entries(R))
		for (const c of Object.keys(CASES)) {
			const s = r.cases[c];
			const lim = LIMIT(c);
			assert.ok(!s.size && s.max <= lim.max && s.mean <= lim.mean && s.alphaNot255 === 0, `${engine} ${c}: ${JSON.stringify(s)}`);
			// 흐림·모자이크·보정은 실제로 바뀌어야 한다 (원본이 그대로 남으면 가리기가 안 된 것)
			if (/blur|mosaic/.test(c) || CASES[c].adjust) assert.ok(s.meanFromSource > 1, `${engine} ${c} 가 원본 그대로`);
		}
	// 엔진끼리도 같다
	for (const c of Object.keys(CASES)) assert.deepEqual(R.firefox.cases[c], R.chromium.cases[c], c), assert.deepEqual(R.webkit.cases[c], R.chromium.cases[c], c);
});

it('픽셀 함수를 node 에서 바로 돌려도 기준과 같다', () => {
	const run = (c) => {
		let p = source();
		for (const op of CASES[c].ops ?? []) {
			if (op.t === 'rotate') p = O.rotatePixels(p, op.dir);
			else if (op.t === 'flip') p = O.flipPixels(p, op.axis);
			else if (op.t === 'crop') {
				const r = O.clampRect(op.r, p.w, p.h);
				const d = new Uint8ClampedArray(r.w * r.h * 4);
				for (let y = 0; y < r.h; y++) d.set(p.d.subarray(((r.y + y) * p.w + r.x) * 4, ((r.y + y) * p.w + r.x + r.w) * 4), y * r.w * 4);
				p = { w: r.w, h: r.h, d };
			} else if (op.t === 'mosaic') O.mosaicPixels(p, O.clampRect(op.r, p.w, p.h), op.block);
			else if (op.t === 'blur') O.blurPixels(p, O.clampRect(op.r, p.w, p.h), op.radius);
			else if (op.t === 'redact') return null; // 캔버스 fillRect 로 칠함 (브라우저 결과로 확인)
		}
		if (CASES[c].adjust) O.adjustPixels(p, CASES[c].adjust);
		return p;
	};
	for (const c of Object.keys(CASES)) {
		const p = run(c);
		if (!p) continue;
		assert.deepEqual(compare(p, expected(c)), R.chromium.cases[c], c);
	}
});

it('투명한 픽셀이 섞여도 색이 번지지 않는다 (알파 곱한 평균)', () => {
	// 왼쪽 반은 빨강 불투명, 오른쪽 반은 "초록인데 완전 투명": 흐리거나 모자이크해도 초록이 섞이면 안 됨
	const w = 8,
		h = 2;
	const mk = () => ({ w, h, d: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? ((i >> 2) % w < 4 ? 255 : 0) : ((i >> 2) % w < 4 ? [255, 0, 0][i % 4] : [0, 255, 0][i % 4]))) });
	const a = mk();
	O.blurPixels(a, { x: 0, y: 0, w, h }, 1);
	const b = mk();
	O.mosaicPixels(b, { x: 0, y: 0, w, h }, 8);
	for (const p of [a, b])
		for (let i = 0; i < p.d.length; i += 4) if (p.d[i + 3] > 0) assert.deepEqual([p.d[i], p.d[i + 1]], [255, 0], `${i / 4}: ${p.d.slice(i, i + 4)}`);
});
