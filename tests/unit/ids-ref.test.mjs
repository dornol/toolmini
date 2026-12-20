import { it } from 'vitest';
// ids.ts 해석을 Python 3.14 uuid·python-ulid, Java 21 UUID, npm ulid(참조 구현) 과 맞춘다 (tests/fixtures/ids, make.sh 로 다시 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as I from '../../src/lib/ids.ts';

const FX = new URL('../fixtures/ids/', import.meta.url);
// time100ns 는 2^53 을 넘어 JSON.parse 가 바꿔 버리므로 문자열로 읽는다
const PY = JSON.parse(fs.readFileSync(new URL('ref-python.json', FX), 'utf8').replace(/"time100ns": (\d+)/g, '"time100ns": "$1"'));
const JS = JSON.parse(fs.readFileSync(new URL('ref-ulidjs.json', FX), 'utf8'));
const JAVA = Object.fromEntries(
	fs.readFileSync(new URL('ref-java.tsv', FX), 'utf8').trim().split('\n').map((l) => l.split('\t')).map(([u, version, variant, ts]) => [u, { version: Number(version), variant: Number(variant), ts }])
);
const GREG = 122192928000000000n;
const VARIANT = { 'reserved for NCS compatibility': [0, 'NCS'], 'specified in RFC 4122': [2, 'RFC 9562'], 'reserved for Microsoft compatibility': [6, 'Microsoft'], 'reserved for future definition': [7, '미래용'] };

it('UUID: 버전·변형이 Python·Java 와 같다', () => {
	assert.ok(PY.uuid.length >= 25);
	for (const r of PY.uuid) {
		const o = I.inspectId(r.uuid);
		const [jv, ko] = VARIANT[r.variant];
		assert.ok(o.variant.startsWith(ko), `${r.uuid} ${o.variant}`);
		assert.equal(JAVA[r.uuid].variant, jv, r.uuid);
		// Python 은 RFC 변형일 때만 version 을 준다
		if (r.version !== null) assert.equal(o.version, r.version, r.uuid);
		assert.equal(o.version, JAVA[r.uuid].version, `${r.uuid} vs Java`);
		assert.equal(o.uuid, r.uuid);
		// 대문자·하이픈 없는 꼴·urn·중괄호도 같은 결과
		for (const v of [r.uuid.toUpperCase(), r.uuid.replace(/-/g, ''), `urn:uuid:${r.uuid}`, `{${r.uuid}}`]) assert.equal(I.inspectId(v).uuid, r.uuid);
	}
});

it('v1·v6 의 100ns 시각, v7 의 ms 시각이 Python(·Java v1 timestamp()) 과 같다 — 1970 년 이전·48비트 끝 포함', () => {
	let n = 0;
	for (const r of PY.uuid) {
		const o = I.inspectId(r.uuid);
		if (r.time100ns !== undefined) {
			const ours = BigInt(o.timeMs) * 10000n + BigInt(o.subMsNs / 100) + GREG;
			assert.equal(ours, BigInt(r.time100ns), r.uuid);
			if (r.version === 1) assert.equal(String(ours), JAVA[r.uuid].ts, `${r.uuid} vs Java`);
			n++;
		}
		if (r.timeMs !== undefined) {
			assert.equal(o.timeMs, r.timeMs, r.uuid);
			n++;
		}
		if (r.version === 4 || r.version === 3 || r.version === 5 || r.version === 8) assert.equal(o.timeMs, undefined, r.uuid);
	}
	assert.ok(n >= 13, String(n));
});

it('ULID: 시각·UUID 변환이 python-ulid·npm ulid 와 같다', () => {
	for (const r of PY.ulid) {
		const o = I.inspectId(r.ulid);
		assert.equal(o.timeMs, r.timeMs, r.ulid);
		assert.equal(o.timeMs, JS[r.ulid].timeMs, `${r.ulid} vs npm ulid`);
		assert.equal(o.uuid, r.uuid, r.ulid);
		assert.equal(I.inspectId(r.uuid).ulid, r.ulid, `${r.uuid} → ULID`);
		assert.equal(I.inspectId(r.ulid.toLowerCase()).ulid, r.ulid);
	}
	// Crockford: I·L → 1, O → 0 으로 읽는다. 첫 글자가 8 이상이면 128비트를 넘어 거부
	assert.equal(I.inspectId('0IARZ3NDEKTSV4RRFFQ69G5FAV').ulid, '01ARZ3NDEKTSV4RRFFQ69G5FAV');
	assert.throws(() => I.inspectId('8ZZZZZZZZZZZZZZZZZZZZZZZZZ'), /ULID/);
	assert.throws(() => I.inspectId('01ARZ3NDEKTSV4RRFFQ69G5FAU'.replace('U', '!')), /ULID/);
});
