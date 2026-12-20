import { it } from 'vitest';
// redact.ts 로 지금 가린 결과를 gitleaks·detect-secrets 로 다시 검사해 저장본(찾은 위치)과 같은지 본다 (tests/fixtures/redact/run.sh)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeGen } from '../fixtures/redact/gen.mjs';

const FX = new URL('../fixtures/redact/', import.meta.url);

it('지금 가린 결과를 비밀 탐지기가 저장본과 같게 본다 (가린 쪽 gitleaks 0건)', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-redact-'));
	const gen = path.join(tmp, 'gen');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(out);
	writeGen(gen);
	execFileSync('sh', [new URL('run.sh', FX).pathname, gen, out], { stdio: 'ignore' });
	const got = JSON.parse(fs.readFileSync(path.join(out, 'findings.json'), 'utf8'));
	assert.deepEqual(got.masked.gitleaks, []);
	assert.deepEqual(got, JSON.parse(fs.readFileSync(new URL('findings.json', FX), 'utf8')));
	fs.rmSync(tmp, { recursive: true, force: true });
}, 600000);
