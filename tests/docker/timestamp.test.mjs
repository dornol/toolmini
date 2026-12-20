import { it } from 'vitest';
// tests/fixtures/timestamp/make.sh 로 Java·Python 기준을 다시 만들어 저장본과 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/timestamp/', import.meta.url);

it('timestamp 기준을 다시 만들어도 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-timestamp-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	for (const f of ['ref-java.json', 'ref-python.json', 'versions.txt']) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
	fs.rmSync(out, { recursive: true, force: true });
}, 600000);
