import { it } from 'vitest';
// tests/fixtures/ts-to-script.mjs: 사진 도구 시험(imageconv·imageops)이 src/lib 의 TS 를 브라우저에서 돌리려고 쓰는 변환
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { tsToScript } from '../fixtures/ts-to-script.mjs';

const run = (js) => {
	const window = {};
	vm.runInNewContext(js, { window });
	return window;
};

it('타입을 지우고 내보낸 함수·상수를 window 에 붙인다: 실제 src/lib 두 파일이 그대로 돈다', () => {
	const w = run(tsToScript(fs.readFileSync(new URL('../../src/lib/image-convert.ts', import.meta.url), 'utf8'), 'ImageConvert'));
	assert.ok(Array.isArray(w.ImageConvert.FORMATS));
	assert.equal(typeof w.ImageConvert.targetSize, 'function');
	const o = run(tsToScript(fs.readFileSync(new URL('../../src/lib/image-ops.ts', import.meta.url), 'utf8'), 'ImageOps')).ImageOps;
	assert.deepEqual(Object.keys(o.NO_ADJUST).sort(), ['brightness', 'contrast', 'grayscale', 'saturate']);
	assert.equal(typeof o.render, 'function');
});

it('작은 예: async·generator·class·const 를 내보내고, 내보내지 않은 것은 감춘다. import·export {…} 는 거절', () => {
	const w = run(
		tsToScript(
			`type T = { a: number };\nconst hidden = 2;\nexport const K: number = hidden * 3;\nexport async function af(x: T): Promise<number> { return x.a; }\nexport function* g(): Generator<number> { yield 1; }\nexport class C { v: string = 'c'; }\nexport function add(a: number, b: number): number { return a + b; }`,
			'M'
		)
	).M;
	assert.deepEqual(Object.keys(w).sort(), ['C', 'K', 'add', 'af', 'g']);
	assert.equal(w.K, 6);
	assert.equal(w.add(2, 3), 5);
	assert.deepEqual([...w.g()], [1]);
	assert.equal(new w.C().v, 'c');
	assert.throws(() => tsToScript(`import { x } from './y';\nexport const a = x;`, 'M'), /import/);
	assert.throws(() => tsToScript(`const a = 1;\nexport { a };`, 'M'), /바꾸지 못한 export/);
});

it('시험 스크립트가 typescript 패키지의 API 를 직접 부르지 않는다 (TypeScript 7 에는 transpileModule 이 없다)', () => {
	const dir = new URL('../', import.meta.url);
	const hits = fs
		.readdirSync(dir, { recursive: true })
		.filter((f) => /\.(sh|mjs|js|cjs)$/.test(f) && !f.includes('node_modules') && !f.includes('/out/'))
		.filter((f) => {
			const s = fs.readFileSync(new URL(f, dir), 'utf8');
			return /require\([^)]*node_modules\/typescript|from ['"]typescript['"]|transpileModule/.test(s) && !/ts-to-script(\.test)?\.mjs$/.test(f);
		});
	assert.deepEqual(hits, []);
});
