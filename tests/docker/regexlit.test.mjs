import { it } from 'vitest';
// regexlit.ts 로 지금 옮긴 결과를 Java 21·Python 3.13 에서 다시 돌려 저장본과 같은지 본다 (tests/fixtures/regexlit/make.sh)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeCases } from '../fixtures/regexlit/gen.mjs';

const FX = new URL('../fixtures/regexlit/', import.meta.url);

it('Java·Python 에서 다시 돌려도 같다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-regexlit-'));
	const w = path.join(tmp, 'w');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(w);
	fs.mkdirSync(out);
	writeCases(path.join(w, 'cases.json'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, w, out], { stdio: 'ignore' });
	for (const f of ['ref-java.json', 'ref-python.json']) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
}, 600000);
