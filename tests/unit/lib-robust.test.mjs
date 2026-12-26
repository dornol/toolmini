import { it } from 'vitest';
// src/lib 의 내보낸 함수 중 문자열 하나를 받는 것 (parse·is·format·convert…) 을 모두 찾아, 같은 이름의 정답 자료 폴더 파일을
// 자르고·빼고·섞어 넣는다 (fuzz.mjs). 안내 오류(잘못된 JSON 등)는 괜찮고, 버그 꼴 (undefined 읽기·함수 아님·반복 불가·스택 넘침) 만 실패
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeVariants, ODD } from './fuzz.mjs';

const LIB = new URL('../../src/lib/', import.meta.url);
const FIX = new URL('../fixtures/', import.meta.url).pathname;
const BUG = /Cannot read properties|is not a function|is not iterable|Maximum call stack|Invalid array length|Cannot convert undefined or null|of empty array with no initial value/;
const isBug = (e) => e instanceof RangeError || BUG.test(String(e?.message));
const SKIP = /\.(zip|jar|gz|png|jpe?g|webp|gif|dmp|class|bin|hprof|der|p12|jks|pfx|ico|pdf|docx|hwp|epub|woff2?|ttf)$/i;
const dirs = fs.readdirSync(FIX).filter((d) => fs.statSync(FIX + d).isDirectory());
const filesOf = (d) =>
	fs
		.readdirSync(FIX + d, { recursive: true })
		.map((f) => path.join(FIX, d, f))
		.filter((f) => fs.statSync(f).isFile() && fs.statSync(f).size < 100_000 && !SKIP.test(f))
		.slice(0, 25)
		.map((f) => [f.slice(FIX.length), fs.readFileSync(f, 'utf8')]);

// 모듈마다: 문자열 하나만 받는 내보낸 함수 (선택 인자는 기본값으로)
const MODS = fs
	.readdirSync(LIB)
	.filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && !f.includes('samples'))
	.map((f) => [f, [...fs.readFileSync(new URL(f, LIB), 'utf8').matchAll(/^export (?:async )?function (\w+)\(\w+\??: string(?:, \w+\?: [^)]+| = [^,)]+)?\)/gm)].map((m) => m[1])])
	.filter(([, ns]) => ns.length);

it('판별식: 버그 꼴만 잡고 안내 오류는 넘긴다', () => {
	assert.ok(isBug(new TypeError("Cannot read properties of undefined (reading 'x')")));
	assert.ok(isBug(new RangeError('Maximum call stack size exceeded')));
	assert.ok(isBug(new TypeError('x is not iterable')));
	assert.ok(!isBug(new SyntaxError('Unexpected token } in JSON at position 3')));
	assert.ok(!isBug(new Error('GC 로그 형식을 알아보지 못했습니다')));
});

it('src/lib 의 문자열 함수 150개 넘게: 정답 자료 변형과 이상한 글자에 버그 꼴 예외가 없다', async () => {
	const variants = makeVariants();
	const found = new Map();
	let fns = 0;
	for (const [f, names] of MODS) {
		const M = await import(new URL(f, LIB).href);
		const base = f.replace(/\.ts$/, '');
		const inputs = dirs.filter((d) => d === base || d.startsWith(base) || base.startsWith(d)).flatMap(filesOf);
		// 변형은 모듈마다 한 번 (함수마다 만들면 그것만으로 수십 초)
		const all = [...ODD.map((v) => ['odd', v]), ...inputs.flatMap(([file, t]) => variants(t).map((v, i) => [`${file}#${i}`, v]))];
		for (const n of names) {
			if (typeof M[n] !== 'function') continue;
			fns++;
			for (const [label, v] of all) {
				try {
					const r = M[n](v);
					if (r && typeof r.then === 'function') await r.catch((e) => { if (isBug(e)) throw e; });
				} catch (e) {
					if (!isBug(e)) continue;
					const at = (e.stack ?? '').split('\n').find((l) => l.includes('/src/lib/'))?.trim() ?? '';
					const k = `${f}:${n} ${e.message} ${at}`;
					if (!found.has(k)) found.set(k, `${label} ${JSON.stringify(v.slice(0, 100))}`);
				}
			}
		}
	}
	assert.ok(fns >= 150, `함수 ${fns}개 (판별 정규식이 너무 좁아졌다)`);
	assert.deepEqual([...found].map(([k, v]) => `${k}\n  ${v}`), []);
}, 120_000);

// 긴 한 줄 (공백 덩어리 뒤 글자, 점·줄표가 이어진 낱말 …): 머리가 묶이지 않은 /X+…/ 정규식은 자리마다 끝까지 읽어 제곱으로 느려진다
// (붙여 넣은 화면이 몇 초 멈춘다). 10만 글자에 함수 하나가 1초 넘으면 실패
const LONG = [['x', 'x'.repeat(100000)], ['a.', 'a.'.repeat(50000)], ['a ', 'a '.repeat(50000)], ['a-', 'a-'.repeat(50000)], ['1.', '1.'.repeat(50000)], ['(', '('.repeat(100000)], ['a/', 'a/'.repeat(50000)], ['a;', 'a;'.repeat(50000)], ['a=', 'a='.repeat(50000)], ['a:', 'a:'.repeat(50000)], ['"a', '"a'.repeat(50000)], ['공백 뒤 x', ' '.repeat(100000) + 'x'], ['a\\t', 'a\t'.repeat(50000)], ['a\\n', 'a\n'.repeat(50000)], ['{"a":', '{"a":'.repeat(20000)], ['<a ', '<a '.repeat(30000)]];

it('src/lib 의 문자열 함수가 10만 글자 한 줄 (16가지 꼴) 에 제곱으로 느려지지 않는다 (1초를 넘으면 절반 길이와 견주어 3배 넘게 늘면, 아니면 5초를 넘으면 실패)', async () => {
	const slow = [];
	for (const [f, names] of MODS) {
		// mermaid.ts 는 mermaid 라이브러리의 파서가 느린 것이라 (우리 정규식이 아님) 뺀다
		if (f === 'mermaid.ts') continue;
		const M = await import(new URL(f, LIB).href);
		for (const n of names) {
			if (typeof M[n] !== 'function') continue;
			const time = async (v) => {
				const t = performance.now();
				try {
					const r = M[n](v);
					if (r && typeof r.then === 'function') await r.catch(() => {});
				} catch {
					// 안내 오류는 위 시험이 본다
				}
				return performance.now() - t;
			};
			for (const [k, v] of LONG) {
				const ms = await time(v);
				if (ms <= 1000) continue;
				// 느린 기계(CI)에서는 선형인 것도 1초를 넘는다: 절반 길이로 다시 재어 늘어나는 꼴로 가린다 (선형 약 2배, 제곱 약 4배)
				const half = await time(v.slice(0, v.length / 2));
				if (ms > 5000 || ms / Math.max(half, 1) > 3) slow.push(`${f}:${n} ${k} ${Math.round(ms)}ms (절반 ${Math.round(half)}ms)`);
			}
		}
	}
	assert.deepEqual(slow, []);
}, 600_000);

