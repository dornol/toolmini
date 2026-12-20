import { it } from 'vitest';
// url.ts 기준값(tests/fixtures/url/ref-*.json)을 지금 Python 3.13·Java 21 로 다시 만들어 저장한 것과 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/url/', import.meta.url).pathname;

it('Python urllib.parse·Java URLEncoder 로 다시 만든 기준값이 저장한 것과 같다 (버전 줄 빼고)', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-url-'));
	execFileSync('sh', [FX + 'make.sh', dir], { stdio: 'ignore' });
	for (const f of ['ref-python.json', 'ref-java.json']) {
		const load = (p) => {
			const { python, java, ...r } = JSON.parse(fs.readFileSync(p, 'utf8'));
			return r;
		};
		assert.deepEqual(load(path.join(dir, f)), load(FX + f), f);
	}
}, 600000);
