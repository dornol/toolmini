import { it } from 'vitest';
// 링크를 지금 다시 확인한다 (인터넷 필요). 죽은 주소·옮겨 간 주소·없어진 endoflife.date 제품을 찾는다.
// 다시 확인한 결과를 저장하려면: node_modules/.bin/jiti tests/fixtures/links/check.mjs tests/fixtures/links/results.json
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { problems } from '../fixtures/links/problems.mjs';

it('링크를 지금 다시 확인해도 문제가 없다', () => {
	const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-links-')), 'r.json');
	execFileSync(new URL('../../node_modules/.bin/jiti', import.meta.url).pathname, [new URL('../fixtures/links/check.mjs', import.meta.url).pathname, out], { stdio: 'ignore' });
	assert.deepEqual(problems(JSON.parse(fs.readFileSync(out, 'utf8'))), []);
}, 600000);
