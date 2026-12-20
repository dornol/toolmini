import { it } from 'vitest';
// time.ts 시간대 변환을 Python 3.14 zoneinfo·Java 21 ZonedDateTime 과 맞춘다 (tests/fixtures/time, make.sh 로 다시 만듦).
// 사례는 15개 시간대(30·45분 오프셋, Lord Howe 30분 DST, 날짜를 건너뛴 Apia 등)의 1970~2030 실제 전환 시각 앞뒤와 1900 년 이전 LMT
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from '../../src/lib/time.ts';

const FX = new URL('../fixtures/time/', import.meta.url);
const read = (f) => JSON.parse(fs.readFileSync(new URL(f, FX), 'utf8'));
const C = read('cases.json');
const PY = read('ref-python.json');
const JAVA = read('ref-java.json');
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const offStr = (sec) => {
	const a = Math.abs(sec);
	const hms = [Math.floor(a / 3600), Math.floor((a % 3600) / 60), a % 60].map((n) => String(n).padStart(2, '0'));
	return (sec < 0 ? '-' : '+') + hms[0] + ':' + hms[1] + (hms[2] !== '00' ? ':' + hms[2] : '');
};

it('Python·Java 는 서로 같다 (기준 자체 확인)', () => {
	assert.deepEqual(PY, JAVA);
});

it('epoch → 벽시계: 날짜·시각·요일·오프셋(초 단위 LMT 포함)이 같다', () => {
	const diffs = [];
	C.instants.forEach(([z, ms], i) => {
		const r = PY.instants[i];
		const o = T.formatZoned(ms, z);
		const want = { date: r.date, time: r.time, weekday: WEEK[r.weekday], offset: offStr(r.offsetSec) };
		const got = { date: o.date, time: o.time, weekday: o.weekday, offset: o.offset };
		if (JSON.stringify(got) !== JSON.stringify(want)) diffs.push({ z, ms, got, want });
	});
	assert.deepEqual(diffs, []);
});

it('벽시계 → epoch: 겹치는 시각은 앞쪽, 없는 시각은 전환 전 오프셋 (Java atZone·Python fold=0)', () => {
	const diffs = [];
	C.walls.forEach(([z, y, mo, d, h, mi, s], i) => {
		const got = T.wallToEpoch(y, mo, d, h, mi, s, 0, z);
		if (got !== PY.walls[i]) diffs.push({ z, wall: [y, mo, d, h, mi, s], got, want: PY.walls[i] });
	});
	assert.deepEqual(diffs, []);
});

it('없는 날짜·시각·오프셋은 넘겨 계산하지 않고 거부한다 (Java·Python 처럼), 있는 것은 받는다', () => {
	for (const s of ['2026-02-30', '2025-02-29 10:00', '1900-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '2026-01-01 24:00', '2026-01-01 12:60', '2026-01-01T10:00:61Z', '2026-01-01T00:00+25:00', '2026-01-01T00:00+09:60'])
		assert.throws(() => T.parseInstant(s, 'auto', 'Asia/Seoul'), /없는/, s);
	for (const [s, iso] of [
		['2024-02-29T00:00:00Z', '2024-02-29T00:00:00.000Z'],
		['2000-02-29 09:00', '2000-02-29T00:00:00.000Z'],
		['2026-12-31 23:59:59.999', '2026-12-31T14:59:59.999Z'],
		['2026-01-01T00:00+14:00', '2025-12-31T10:00:00.000Z'],
		['2026-01-01T00:00-18:00', '2026-01-01T18:00:00.000Z']
	])
		assert.equal(T.formatZoned(T.splitNs(T.parseInstant(s, 'auto', 'Asia/Seoul').ns).ms, 'UTC').iso, iso, s);
	// LMT: 오프셋에 초가 있으면 ISO 에도 초까지 (다시 읽으면 같은 시점)
	assert.equal(T.formatZoned(-2208988800000, 'Asia/Seoul').iso, '1900-01-01T08:27:52.000+08:27:52');
	assert.equal(T.formatZoned(-2208988800000, 'Asia/Seoul').rfc2822, 'Mon, 01 Jan 1900 08:27:52 +0828');
});
