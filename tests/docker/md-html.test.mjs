import { it } from 'vitest';
// tests/fixtures/md-html/make.sh 로 github-slugger·W3C Nu HTML Checker 기준을 다시 만들어 저장본과 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/md-html/', import.meta.url);
const SKIP = new Set(['versions.txt']); // Nu Checker 는 latest 이미지라 판 번호가 바뀐다

it('md-html 기준을 다시 만들어도 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-md-html-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	const made = fs.readdirSync(out, { recursive: true }).filter((f) => fs.statSync(path.join(out, f)).isFile() && !SKIP.has(f)).sort();
	assert.ok(made.length > 0);
	for (const f of made) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
	fs.rmSync(out, { recursive: true, force: true });
}, 1200000);
