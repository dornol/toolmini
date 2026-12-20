import { it } from 'vitest';
// tests/fixtures/x509/ext/make.sh 로 새 키·인증서를 만들고 Python cryptography 로 읽은 것과 x509.ts 해석이 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { compareDir } from '../fixtures/x509/ext/compare.mjs';

it('새로 만든 인증서도 cryptography 와 같게 읽는다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-x509ext-'));
	execFileSync('sh', [new URL('../fixtures/x509/ext/make.sh', import.meta.url).pathname, out], { stdio: 'ignore' });
	const r = compareDir(out);
	assert.equal(r.files.length, 7);
	assert.deepEqual(r.diff, []);
	fs.rmSync(out, { recursive: true, force: true });
}, 600000);
