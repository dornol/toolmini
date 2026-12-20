import { it } from 'vitest';
// tests/fixtures/text/make.sh 로 es-hangul·change-case·Python unicodedata 기준을 다시 만들어 저장본과 같은지 본다 (text.ts 와의 비교는 단위 시험 text-ref)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/text/', import.meta.url);

it('한글·대소문자 기준을 다시 만들면 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-text-'));
	fs.copyFileSync(new URL('GraphemeBreakTest.txt', FX), path.join(out, 'GraphemeBreakTest.txt'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	for (const f of ['ref-js.json', 'ref-py.tsv']) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
}, 600000);
