import { it } from 'vitest';
// tests/fixtures/color/make.sh 로 colorjs.io 기준을 다시 만들어 저장본과 같은지 본다 (color.ts 와의 비교는 단위 시험 color-ref)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/color/', import.meta.url);

it('colorjs.io 기준을 다시 만들면 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-color-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'ref-colorjs.json'), 'utf8')), JSON.parse(fs.readFileSync(new URL('ref-colorjs.json', FX), 'utf8')));
}, 300000);
