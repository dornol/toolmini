import { it } from 'vitest';
// ids.ts 가 만든 UUIDv4·v7·ULID 를 Python 3.14 uuid·python-ulid·npm ulid 에 넣는다 (tests/fixtures/ids/make.sh):
// 버전·변형 비트, v7·ULID 의 시각이 만든 때와 같은지, 단조 ULID 가 정렬 순서를 지키는지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as I from '../../src/lib/ids.ts';

it('만든 ID 를 Python·ulid 참조 구현이 같은 뜻으로 읽는다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-ids-'));
	const t0 = Date.now();
	const v4 = Array.from({ length: 50 }, I.uuidv4);
	const v7 = Array.from({ length: 50 }, () => I.uuidv7());
	const gen = I.createUlidGenerator();
	const mono = Array.from({ length: 500 }, () => gen(true));
	const plain = Array.from({ length: 50 }, () => gen(false));
	const t1 = Date.now();
	const fixed = [I.uuidv7(0), I.uuidv7(1734567890123), I.uuidv7(2 ** 48 - 1)];
	fs.writeFileSync(path.join(tmp, 'ours.txt'), [...v4, ...v7, ...mono, ...plain, ...fixed].join('\n') + '\n');
	execFileSync('sh', [new URL('../fixtures/ids/make.sh', import.meta.url).pathname, tmp, path.join(tmp, 'ours.txt')], { stdio: 'ignore' });
	const py = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(tmp, 'ours-python.json'), 'utf8')).map((r) => [r.id, r]));
	const js = JSON.parse(fs.readFileSync(path.join(tmp, 'ref-ulidjs.json'), 'utf8'));
	for (const u of v4) assert.deepEqual([py[u].version, py[u].variant], [4, 'specified in RFC 4122'], u);
	for (const u of v7) {
		assert.deepEqual([py[u].version, py[u].variant], [7, 'specified in RFC 4122'], u);
		assert.ok(py[u].timeMs >= t0 && py[u].timeMs <= t1, u);
	}
	assert.deepEqual(fixed.map((u) => py[u].timeMs), [0, 1734567890123, 2 ** 48 - 1]);
	for (const u of [...mono, ...plain]) {
		assert.ok(js[u].valid, u);
		assert.ok(py[u].timeMs >= t0 && py[u].timeMs <= t1, u);
		assert.equal(js[u].timeMs, py[u].timeMs, u);
		assert.equal(I.inspectId(u).uuid, py[u].uuid, u);
	}
	// 단조 ULID: 문자열 정렬 = 만든 순서, 중복 없음
	assert.deepEqual([...mono].sort(), mono);
	assert.equal(new Set(mono).size, mono.length);
}, 600000);
