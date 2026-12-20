import { it } from 'vitest';
// tests/fixtures/json/make.sh 로 JSONTestSuite y_ 를 Python json 으로 다시 읽어 저장본과 같은지 본다 (json.ts 와의 비교는 단위 시험 json-suite)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/json/', import.meta.url);

it('Python json 기준을 다시 만들면 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-json-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'ref-python.json'), 'utf8')), JSON.parse(fs.readFileSync(new URL('ref-python.json', FX), 'utf8')));
}, 300000);
