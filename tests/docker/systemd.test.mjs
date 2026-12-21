import { it } from 'vitest';
// tests/fixtures/systemd/make.sh 로 systemd·logrotate 결과를 다시 만들어 저장본과 같은지 본다 (--privileged 컨테이너)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/systemd/', import.meta.url);

it('systemd·logrotate 결과를 다시 만들어도 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-systemd-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	const want = new URL('out/', FX);
	const list = (d) => fs.readdirSync(d, { recursive: true }).filter((f) => f.endsWith('.txt')).sort();
	assert.deepEqual(list(out), list(want));
	for (const f of list(want)) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, want), 'utf8'), f);
	fs.rmSync(out, { recursive: true, force: true });
}, 900000);
