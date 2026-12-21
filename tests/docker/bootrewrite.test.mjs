import { it } from 'vitest';
// tests/fixtures/bootrewrite/make.sh 로 OpenRewrite 레시피를 다시 돌려 저장한 patch 와 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/bootrewrite/', import.meta.url);

it('OpenRewrite patch 를 다시 만들어도 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-bootrewrite-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	for (const f of fs.readdirSync(out)) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
	fs.rmSync(out, { recursive: true, force: true });
}, 1800000);
