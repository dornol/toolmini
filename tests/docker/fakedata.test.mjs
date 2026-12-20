import { it } from 'vitest';
// fakedata.ts 가 만든 INSERT 문을 실제 DB 5종에 넣고 다시 읽어 값이 같은지 (tests/fixtures/fakedata/run.sh), CSV 를 Python csv 로,
// 사업자등록번호를 python-stdnum 으로 확인한다. 요약이 저장본(results.json)과 같아야 한다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeGen } from '../fixtures/fakedata/gen.mjs';
import { summarize } from '../fixtures/fakedata/summary.mjs';

const FX = new URL('../fixtures/fakedata/', import.meta.url);

it('만든 INSERT·CSV 를 실제 DB·Python 이 같은 값으로 읽는다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-fake-'));
	const gen = path.join(tmp, 'gen');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(out);
	writeGen(gen);
	execFileSync('sh', [new URL('run.sh', FX).pathname, gen, out], { stdio: 'ignore' });
	const { problems, results } = summarize(out);
	assert.deepEqual(problems, []);
	assert.deepEqual(results, JSON.parse(fs.readFileSync(new URL('results.json', FX), 'utf8')));
}, 3600000);
