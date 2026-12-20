import { it } from 'vitest';
// tests/fixtures/dmp: rust-minidump 시험 덤프를 받고(download.sh, 캐시), 합성 덤프와 함께 minidump-stackwalk 로 다시 읽어(run.sh) 저장본과 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeGen } from '../fixtures/dmp/gen.mjs';

const FX = new URL('../fixtures/dmp/', import.meta.url);
const CACHE = process.env.TOOLMINI_DMP_CACHE ?? path.join(os.homedir(), '.cache/toolmini/dmp');

it('minidump-stackwalk 로 다시 읽어도 같다', () => {
	execFileSync('sh', [new URL('download.sh', FX).pathname, CACHE], { stdio: 'ignore' });
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-dmp-'));
	const dumps = path.join(tmp, 'd');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(out);
	writeGen(dumps);
	for (const f of fs.readdirSync(CACHE)) if (f.endsWith('.dmp')) fs.copyFileSync(path.join(CACHE, f), path.join(dumps, f));
	execFileSync('sh', [new URL('run.sh', FX).pathname, dumps, out], { stdio: 'ignore' });
	assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'stackwalk.json'), 'utf8')), JSON.parse(fs.readFileSync(new URL('stackwalk.json', FX), 'utf8')));
	fs.rmSync(tmp, { recursive: true, force: true });
}, 900000);
