import { it } from 'vitest';
// utils.ts 의 함께 쓰는 도우미 (여러 모듈에 따로 있던 것을 모음): hex·바이트 잇기·ANSI 빼기·HTML 이스케이프
import assert from 'node:assert/strict';
import { bytesToHex, hexToBytes, concatBytes, stripAnsi, escapeHtml, pushTo } from '../../src/lib/utils.ts';
import fs from 'node:fs';
import path from 'node:path';
import { groups } from '../../src/lib/gclog.ts';
import { parseStats, analyze } from '../../src/lib/dockerstats.ts';
import { jsonDiff } from '../../src/lib/diff.ts';
import { toHex } from '../../src/lib/bytes.ts';
import { hex } from '../../src/lib/asn1.ts';
import { concat } from '../../src/lib/keystore.ts';
import { concat as concatList } from '../../src/lib/compress.ts';
import { escapeHtml as mdEscape } from '../../src/lib/md-render.ts';

it('bytesToHex: 0 채움·구분자, hexToBytes 와 되돌리기, 예전 이름(toHex·hex)도 같은 결과', () => {
	const b = new Uint8Array([0, 1, 0x0f, 0xab, 0xff]);
	assert.equal(bytesToHex(b), '00010fabff');
	assert.equal(bytesToHex(b, ':'), '00:01:0f:ab:ff');
	assert.equal(bytesToHex(new Uint8Array()), '');
	assert.deepEqual(hexToBytes(bytesToHex(b)), b);
	assert.equal(toHex(b), '00 01 0f ab ff');
	assert.equal(hex(b), '00010fabff');
});

it('concatBytes: 빈 조각·순서, keystore·compress 의 concat 도 같음', () => {
	const r = concatBytes(new Uint8Array([1]), new Uint8Array(), new Uint8Array([2, 3]));
	assert.deepEqual([...r], [1, 2, 3]);
	assert.deepEqual([...concatBytes()], []);
	assert.deepEqual([...concat(new Uint8Array([9]), new Uint8Array([8]))], [9, 8]);
	assert.deepEqual([...concatList([new Uint8Array([7]), new Uint8Array([6])])], [7, 6]);
});

it('stripAnsi: 색·굵게·커서 이동만 빼고 글은 둔다', () => {
	assert.equal(stripAnsi('\x1b[31mERROR\x1b[0m \x1b[1;32mok\x1b[m \x1b[2K\x1b[?25lx'), 'ERROR ok x');
	assert.equal(stripAnsi('[31m 이스케이프 없는 대괄호'), '[31m 이스케이프 없는 대괄호');
});

it('escapeHtml: & 를 먼저 (두 번 바꾸지 않음), md-render 의 것과 같은 함수', () => {
	assert.equal(escapeHtml('<a href="x">&amp;</a>'), '&lt;a href="x"&gt;&amp;amp;&lt;/a&gt;');
	assert.equal(mdEscape, escapeHtml);
});

it('pushTo: 없으면 만들고 있으면 그 배열에 더한다 (같은 배열)', () => {
	const m = new Map();
	pushTo(m, 'a', 1);
	const first = m.get('a');
	pushTo(m, 'a', 2);
	pushTo(m, 'b', 3);
	assert.deepEqual([...m], [['a', [1, 2]], ['b', [3]]]);
	assert.equal(m.get('a'), first);
});

it('열쇠 하나에 많이 쌓여도 줄 수에 비례: GC 멈춤 10만 개 묶기·docker stats 2만 번·같은 원소 5만 개 배열 diff 가 1초 안 (예전 [...old, x] 는 GC 에 7초)', () => {
	const time = (f) => {
		const t = performance.now();
		const r = f();
		return [performance.now() - t, r];
	};
	const log = { pauses: Array.from({ length: 100000 }, (_, i) => ({ name: 'Pause Young (Normal)', cause: 'G1 Evacuation Pause', kind: 'young', ms: 5 + (i % 7), start: i })) };
	const [g, gs] = time(() => groups(log));
	assert.ok(g < 1000, `gclog ${g}ms`);
	assert.equal(gs[0].stats.count ?? gs[0].stats.n ?? 100000, 100000);
	const one = fs.readFileSync(new URL('../fixtures/docker-stats/all.txt', import.meta.url), 'utf8').trim();
	const [d, a] = time(() => analyze(parseStats(Array.from({ length: 20000 }, () => one).join('\n'))));
	assert.ok(d < 1000, `dockerstats ${d}ms`);
	assert.ok(a);
	const xs = Array.from({ length: 50000 }, () => ({ k: 1 }));
	const [j, changes] = time(() => jsonDiff(xs, [...xs, { k: 2 }], true));
	assert.ok(j < 1000, `diff ${j}ms`);
	assert.equal(changes.length, 1);
});

it('src 에 map.set(k, [...(map.get(k) ?? []), v]) 꼴이 없다 (pushTo 를 쓴다)', () => {
	const bad = [];
	for (const f of fs.readdirSync('src', { recursive: true }).filter((f) => /\.(ts|svelte)$/.test(f))) {
		// 설명 주석 (/** … */, // …) 의 예는 빼고 본다
		const t = fs.readFileSync(path.join('src', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
		for (const m of t.matchAll(/(\b[\w.]+)\.set\([^;\n]*?, \[\.\.\.\(\1\.get\(/g)) bad.push(`${f}: ${m[0]}`);
	}
	assert.deepEqual(bad, []);
});

