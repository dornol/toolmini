import { it } from 'vitest';
// diff.ts 로 지금 만든 패치를 GNU patch·git apply 로 적용하고 diff·git 결과를 다시 만들어 저장본과 같은지 본다 (tests/fixtures/diff/run.sh)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeGen } from '../fixtures/diff/gen.mjs';

const FX = new URL('../fixtures/diff/', import.meta.url);

it('지금 만든 패치가 patch·git apply 로 적용되고 기준이 저장본과 같다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-diff-'));
	const gen = path.join(tmp, 'gen');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(out);
	writeGen(gen);
	execFileSync('sh', [new URL('run.sh', FX).pathname, gen, out], { stdio: 'ignore' });
	assert.equal(fs.readFileSync(path.join(out, 'check.tsv'), 'utf8'), fs.readFileSync(new URL('ref/check.tsv', FX), 'utf8'));
	// 바이트 단위로 같아야 하는 건 우리 사례의 git diff 뿐 (multi.diff 는 매번 같은 내용이라 같이 본다)
	for (const f of fs.readdirSync(path.join(out, 'gitdiff'))) assert.equal(fs.readFileSync(path.join(out, 'gitdiff', f), 'utf8'), fs.readFileSync(new URL(`ref/gitdiff/${f}`, FX), 'utf8'), f);
	// git format-patch 도 (날짜를 고정해 해시까지 같다. 끝 서명의 git 버전은 versions.txt 와 함께 움직인다)
	const fp = fs.readdirSync(path.join(out, 'formatpatch')).sort();
	assert.deepEqual(fp, fs.readdirSync(new URL('ref/formatpatch/', FX)).sort());
	for (const f of fp) assert.equal(fs.readFileSync(path.join(out, 'formatpatch', f), 'utf8'), fs.readFileSync(new URL(`ref/formatpatch/${f}`, FX), 'utf8'), f);
}, 600000);
