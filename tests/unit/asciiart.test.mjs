import { it } from 'vitest';
// asciiart.ts (/ascii ASCII 아트): 그림 → 글자가 Pillow 12(alpha_composite·convert('L')·Image.BOX)와 칸마다 같은지, 글자 배너 글꼴이 되읽히는지
// (tests/fixtures/asciiart: make.sh·Docker 시험 asciiart)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as A from '../../src/lib/asciiart.ts';
import { cases } from '../fixtures/asciiart/gen.mjs';

const FX = new URL('../fixtures/asciiart/', import.meta.url);
const read = (f) => JSON.parse(fs.readFileSync(new URL(f, FX), 'utf8'));

it('그림 → 글자: 칸 밝기와 글자(단계·점자) 모두 Pillow 와 같다 (투명 합성·늘리기·줄이기)', () => {
	const C = read('cases.json'), R = read('ref.json');
	assert.deepEqual(C, cases());
	assert.equal(C.length, 7);
	C.forEach((c, i) => {
		assert.deepEqual(c.cells, R[i].cells, `${c.img} ${c.o.ramp} 밝기`);
		assert.equal(c.text, R[i].text, `${c.img} ${c.o.ramp} 글자`);
		assert.equal(c.text.split('\n').length, c.rows);
	});
	// 점자는 칸마다 한 글자, 줄 끝 공백을 남겨 폭이 같다
	const b = C.find((c) => c.o.ramp === 'braille');
	assert.ok(b.text.split('\n').every((l) => [...l].length === b.cols));
});

it('밝기·단계·칸 수', () => {
	assert.equal(A.luma(255, 255, 255), 255);
	assert.equal(A.luma(255, 0, 0), 76);
	assert.equal(A.luma(0, 255, 0), 150);
	assert.equal(A.luma(0, 0, 255), 29);
	// 완전히 투명하면 배경, 반투명은 섞임
	assert.deepEqual([...A.grayscale(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 128]), 3, 1)], [255, 0, 127]);
	assert.equal(A.rampChar(0, '@. ', false), '@');
	assert.equal(A.rampChar(255, '@. ', false), ' ');
	assert.equal(A.rampChar(0, '@. ', true), ' ');
	assert.deepEqual(A.gridSize(200, 100, { cols: 40, ramp: 'standard', aspect: 0.5 }), { cols: 40, rows: 10, W: 40, H: 10 });
	assert.deepEqual(A.gridSize(200, 100, { cols: 40, ramp: 'braille', aspect: 0.5 }), { cols: 40, rows: 10, W: 80, H: 40 });
	assert.equal(A.gridSize(10, 1, { cols: 9999, ramp: 'standard', aspect: 0.5 }).cols, 400);
	assert.equal(A.gridSize(1000, 1, { cols: 10, ramp: 'standard', aspect: 0.5 }).rows, 1);
	// 같은 크기면 그대로
	assert.deepEqual([...A.boxResize([1, 2, 3, 4], 2, 2, 2, 2)], [1, 2, 3, 4]);
});

it('글자 배너: 글꼴 모양이 고르고 모두 다르며, 어떤 두 글자를 이어도 되읽힌다', () => {
	const keys = Object.keys(A.FONT);
	const shapes = new Set();
	for (const k of keys) {
		const g = A.FONT[k];
		assert.equal(g.length, A.FONT_HEIGHT, k);
		assert.equal(new Set(g.map((r) => r.length)).size, 1, `${k} 줄 길이`);
		assert.ok(g.every((r) => /^[# ]+$/.test(r)), k);
		if (k !== ' ') {
			// 맨 앞·맨 끝 열이 비면 글자 사이 간격과 헷갈린다
			assert.ok(g.some((r) => r[0] === '#') && g.some((r) => r.at(-1) === '#'), `${k} 가장자리`);
			assert.ok(!shapes.has(g.join('|')), `${k} 모양 겹침`);
			shapes.add(g.join('|'));
		}
	}
	const glyphs = keys.filter((k) => k !== ' ');
	assert.ok(glyphs.length >= 66);
	for (const a of glyphs) for (const b of glyphs) assert.equal(A.readBanner(A.banner(a + b).text), a + b, a + b);
	assert.equal(A.readBanner(A.banner('Spring Boot 3.5!').text), 'SPRING BOOT 3.5!');
});

it('배너 설정: 그 글자로 칠하기·간격·주석 머리·여러 줄·없는 글자', () => {
	assert.equal(A.banner('Hi').text, '█   █ ███\n█   █  █\n█████  █\n█   █  █\n█   █ ███');
	assert.equal(A.banner('Hi', { fill: 'self', gap: 2, prefix: '' }).text.split('\n')[0], 'H   H  III');
	const c = A.banner('A\nB', { fill: '#', gap: 1, prefix: '// ' });
	assert.equal(c.text.split('\n').length, 11);
	assert.ok(c.text.split('\n').every((l) => l.startsWith('//')));
	assert.ok(c.text.split('\n').every((l) => !/\s$/.test(l)));
	const k = A.banner('ok 한글');
	assert.deepEqual(k.unsupported, ['한', '글']);
	assert.equal(A.readBanner(k.text), 'OK ??');
	assert.equal(A.banner('').text, '');
	assert.throws(() => A.readBanner('a\nb'), /5줄/);
});
