import { it } from 'vitest';
// cron 기준값을 실제 구현으로 다시 만들어(tests/fixtures/cron/make.sh: Spring·Quartz·croniter·robfig) 저장해 둔 것과 같은지 본다.
// 같으면 tests/unit/cron.test.mjs 의 비교가 지금 구현에도 맞다. 서머타임 실제 cron 데몬 시험(dst.sh)은 10분쯤 걸려 여기서는 돌리지 않는다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

it('Spring·Quartz·croniter·robfig 결과가 저장한 기준값과 같음', () => {
	const D = new URL('../fixtures/cron/', import.meta.url).pathname;
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-cron-'));
	try {
		execFileSync('sh', [D + 'make.sh', out], { stdio: ['ignore', 'ignore', 'inherit'] });
		for (const f of ['ref-java.txt', 'ref-croniter.txt', 'ref-robfig.txt']) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(D + f, 'utf8'), f);
	} finally {
		fs.rmSync(out, { recursive: true, force: true });
	}
}, 900000);
