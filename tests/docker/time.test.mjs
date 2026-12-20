import { it } from 'vitest';
// tests/fixtures/time/make.sh 로 Python zoneinfo·Java ZonedDateTime 기준을 저장한 사례(cases.json)로 다시 만들어 저장본과 같은지 본다
// (time.ts 와의 비교는 단위 시험 time-ref). tzdata 가 바뀌어 과거·미래 전환이 달라지면 여기서 드러난다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/time/', import.meta.url);

it('Python·Java 시간대 기준을 다시 만들면 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-time-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	for (const f of ['ref-python.json', 'ref-java.json']) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, f), 'utf8')), JSON.parse(fs.readFileSync(new URL(f, FX), 'utf8')), f);
}, 600000);
