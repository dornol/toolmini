import { it } from 'vitest';
// tests/fixtures/homoglyph/make.sh 로 confusables 기준을 다시 만들어 저장본과 같은지 본다 (unicode.org 에서 받음)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/homoglyph/', import.meta.url);

it('confusables 기준을 다시 만들면 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-homoglyph-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	assert.equal(fs.readFileSync(path.join(out, 'ref-confusables.json'), 'utf8'), fs.readFileSync(new URL('ref-confusables.json', FX), 'utf8'));
}, 300000);
