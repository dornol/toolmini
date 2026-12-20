import { it } from 'vitest';
// Temurin JDK 8·11·17·21·25 를 지금 다시 죽여(tests/fixtures/hserr/make.sh) 남은 hs_err 로그를 같은 기준으로 판단하는지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { check, EXPECTED } from '../fixtures/hserr/expect.mjs';

it('새로 죽인 JVM 의 hs_err 로그도 상황별로 같게 판단한다', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-hserr-'));
	execFileSync('sh', [new URL('../fixtures/hserr/make.sh', import.meta.url).pathname, dir], { stdio: 'ignore' });
	assert.deepEqual(fs.readdirSync(path.join(dir, 'logs')).sort(), [...EXPECTED].sort());
	for (const f of EXPECTED) check(f, fs.readFileSync(path.join(dir, 'logs', f), 'utf8'));
}, 1800000);
