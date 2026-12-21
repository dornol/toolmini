import { it } from 'vitest';
// tests/fixtures/accesslog/big·applog/big 의 make.sh 를 다시 돌려 저장해 둔 summary.json 과 같은지 (Python·GoAccess·정답과의 비교를 새로 함)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

for (const k of ['accesslog', 'applog']) {
	it(`${k} 큰 로그 집계`, () => {
		const out = fs.mkdtempSync(path.join(os.tmpdir(), `toolmini-${k}-`));
		const dir = new URL(`../fixtures/${k}/big/`, import.meta.url).pathname;
		execFileSync('sh', [path.join(dir, 'make.sh'), out], { stdio: 'ignore' });
		assert.equal(fs.readFileSync(path.join(out, 'summary.json'), 'utf8'), fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
		fs.rmSync(out, { recursive: true, force: true });
	}, 900000);
}
