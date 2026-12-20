import { it } from 'vitest';
// /timestamp 의 입력 해석(parseInstant)·단위 변환(epochIn)·표시(formatZoned)를 Java 21 java.time·Python datetime 과 맞춘다 (tests/fixtures/timestamp, make.sh·Docker 시험 timestamp 가 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from '../../src/lib/time.ts';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../fixtures/timestamp/${f}`, import.meta.url), 'utf8'));
const { cases } = read('cases.json');
const J = read('ref-java.json');
const P = read('ref-python.json');
// 연도 표기: 우리는 ECMAScript 확장 연도(+010000·-000001), Java 는 +10000·-0001
const javaYear = (s) => s.replace(/^([+-])0*(\d{4,})/, (_, sign, y) => sign + y);

it('기준끼리 같다 (Python datetime 범위 안)', () => {
	J.forEach((j, i) => P[i].ns !== null && assert.equal(P[i].ns, j.ns, j.input));
});

it('입력 → 나노초: epoch 수(단위 자동 감지·음수·소수·9자리 넘는 소수는 버림)와 날짜(오프셋 Z·+09:00·+0900·+09, 쉼표 소수, 오프셋 없으면 시간대 기준, +10000 연도)가 Java 와 같다', () => {
	const diff = [];
	cases.forEach((c, i) => {
		const inst = T.parseInstant(c.input, c.force ? c.unit : 'auto', c.zone ?? 'UTC');
		if (String(inst.ns) !== J[i].ns) diff.push(`${c.input}: ${inst.ns} ≠ ${J[i].ns}`);
		if (!c.iso && !c.force && !inst.detected.includes(T.UNIT_LABEL[c.unit])) diff.push(`${c.input}: 단위 ${inst.detected}`);
	});
	assert.deepEqual(diff, []);
});

it('나노초 → 초·밀리초·마이크로초·나노초 값과 UTC·서울 ISO(1908년 전 +08:27:52 포함)가 Java 와 같다', () => {
	const diff = [];
	J.forEach((j) => {
		const ns = BigInt(j.ns);
		for (const u of ['s', 'ms', 'us', 'ns']) if (T.epochIn(ns, u) !== j[u]) diff.push(`${j.input} ${u}: ${T.epochIn(ns, u)} ≠ ${j[u]}`);
		const { ms, subMs } = T.splitNs(ns);
		const utc = javaYear(T.formatZoned(ms, 'UTC', subMs).iso);
		const seoul = javaYear(T.formatZoned(ms, 'Asia/Seoul', subMs).iso);
		if (utc !== j.utc) diff.push(`${j.input} UTC: ${utc} ≠ ${j.utc}`);
		if (seoul !== j.seoul) diff.push(`${j.input} 서울: ${seoul} ≠ ${j.seoul}`);
	});
	assert.deepEqual(diff, []);
});

it('우리가 찍은 ISO 를 다시 넣으면 같은 시각 (확장 연도 포함)', () => {
	for (const j of J) {
		const { ms, subMs } = T.splitNs(BigInt(j.ns));
		const iso = T.formatZoned(ms, 'Asia/Seoul', subMs).iso;
		assert.equal(String(T.parseInstant(iso, 'auto', 'UTC').ns), j.ns, iso);
	}
});
