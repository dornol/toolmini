import { it } from 'vitest';
// /password: 고른 종류마다 1자 이상 들어간 비밀번호 전체에서 고르게 뽑는지, 표시하는 엔트로피가 그 개수와 맞는지
import assert from 'node:assert/strict';
import * as P from '../../src/lib/password.ts';

// 결과가 늘 같게: 시드 있는 난수 (xorshift32)
const seeded = (seed) => {
	let x = seed >>> 0 || 1;
	return (max) => {
		x ^= x << 13;
		x >>>= 0;
		x ^= x >>> 17;
		x ^= x << 5;
		x >>>= 0;
		return x % max; // max 가 작아 치우침은 무시할 만함 (2^32 / 3 의 나머지)
	};
};
// 고치기 전 방식: 종류마다 1자 먼저 뽑고 나머지는 풀에서, 섞기
function oldGenerate(groups, len, rnd) {
	const pool = P.poolOf(groups);
	const chars = groups.slice(0, len).map((g) => g[rnd(g.length)]);
	while (chars.length < len) chars.push(pool[rnd(pool.length)]);
	for (let i = chars.length - 1; i > 0; i--) {
		const j = rnd(i + 1);
		[chars[i], chars[j]] = [chars[j], chars[i]];
	}
	return chars.join('');
}
// 모든 경우를 직접 세기
function brute(groups, len) {
	const pool = P.poolOf(groups);
	const all = [];
	const rec = (s) => {
		if (s.length === len) {
			if (len < groups.length || groups.every((g) => [...s].some((c) => g.includes(c)))) all.push(s);
			return;
		}
		for (const c of pool) rec(s + c);
	};
	rec('');
	return all;
}
const chi2 = (counts, expected) => [...counts.values()].reduce((a, n) => a + (n - expected) ** 2 / expected, 0);

it('개수: 포함·배제 계산이 직접 센 것과 같다 (겹치는 특수문자·짧은 길이 포함)', () => {
	for (const [groups, len] of [
		[['ab', '1'], 3],
		[['abc', '12', '#'], 4],
		[['ab', 'b1', '1#'], 3], // 직접 넣은 특수문자가 다른 종류와 겹침
		[['ab', '12', '#$'], 2], // 길이 < 종류 수: 요구하지 않음
		[['xy'], 5]
	])
		assert.equal(P.validCount(groups, len), BigInt(brute(groups, len).length), JSON.stringify([groups, len]));
});

it('고르게 나온다: 64가지가 모두 같은 확률 (고치기 전 방식은 아님)', () => {
	// ['ab','1'] 로 4자: 고치기 전 방식은 확률이 (글자 수 곱)에 비례해 "aa11"(2×2) 이 "aaa1"(3×1) 보다 4/3 배 자주 나옴
	const groups = ['ab', '1'];
	const all = brute(groups, 4);
	assert.equal(all.length, 64);
	const N = 128000;
	const count = (gen) => {
		const m = new Map(all.map((s) => [s, 0]));
		for (let i = 0; i < N; i++) {
			const s = gen();
			assert.ok(m.has(s), s);
			m.set(s, m.get(s) + 1);
		}
		return m;
	};
	const rnd = seeded(12345);
	const now = chi2(count(() => P.generate(groups, 4, rnd)), N / 64);
	const old = chi2(count(() => oldGenerate(groups, 4, rnd)), N / 64);
	// 자유도 63, p = 0.001 기준값 103.4
	assert.ok(now < 103.4, `지금 방식 χ² ${now.toFixed(1)}`);
	assert.ok(old > 1000, `고치기 전 방식 χ² ${old.toFixed(1)}`);
});

it('기본 설정: 종류마다 1자 이상, 글자마다 고르게, 헷갈리는 글자 빼기', () => {
	const rnd = seeded(7);
	const groups = P.groupsFor({ upper: true, lower: true, digits: true, symbols: P.DEFAULT_SYMBOLS, noAmbiguous: true });
	const pool = P.poolOf(groups);
	for (const c of '0O1lI|') assert.ok(!pool.includes(c), c);
	const freq = new Map([...pool].map((c) => [c, 0]));
	const N = 20000;
	for (let i = 0; i < N; i++) {
		const s = P.generate(groups, 16, rnd);
		assert.equal(s.length, 16);
		for (const g of groups) assert.ok([...s].some((c) => g.includes(c)));
		for (const c of s) freq.set(c, freq.get(c) + 1);
	}
	// 글자마다: 종류를 다 넣어야 하므로 작은 종류(숫자 8개)의 글자가 조금 더 자주 나오는 것은 맞음. 종류 안에서는 고르다
	for (const g of groups) {
		const xs = [...g].map((c) => freq.get(c));
		const mean = xs.reduce((a, b) => a + b) / xs.length;
		assert.ok(chi2(new Map(xs.map((x, i) => [i, x])), mean) < 3 * xs.length, `${g}`);
	}
});

it('엔트로피: log2(개수). 길이×log2(풀)보다 조금 작고, 길이가 짧을수록 차이가 크다', () => {
	const groups = P.groupsFor({ upper: true, lower: true, digits: true, symbols: P.DEFAULT_SYMBOLS, noAmbiguous: false });
	const pool = P.poolOf(groups).length;
	assert.equal(pool, 87);
	const d = (len) => len * Math.log2(pool) - P.entropyBits(groups, len);
	assert.ok(d(20) > 0 && d(20) < 0.5, `20자 ${d(20)}`);
	assert.ok(d(8) > 1 && d(8) < 2, `8자 ${d(8)}`);
	assert.equal(Math.round(P.entropyBits(['ab', '1'], 3) * 1e9), Math.round(Math.log2(18) * 1e9));
	// 큰 수도 정확히
	assert.equal(P.log2(2n ** 1000n), 1000);
	assert.equal(P.strength(P.entropyBits(groups, 20)).label, '매우 강함');
});
