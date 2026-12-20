import { it } from 'vitest';
// ip.ts 기준값(tests/fixtures/ip/ref-*.json)을 지금 Python 3.13·3.14 ipaddress 로 다시 만들어 저장한 것과 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/ip/', import.meta.url).pathname;

it('Python ipaddress 로 다시 만든 기준값이 저장한 것과 같다 (패치 버전 줄 빼고)', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-ip-'));
	execFileSync('sh', [FX + 'make.sh', dir], { stdio: 'ignore' });
	for (const v of ['3.13', '3.14']) {
		const strip = (f) => {
			const { python, ...r } = JSON.parse(fs.readFileSync(f, 'utf8'));
			return r;
		};
		assert.deepEqual(strip(path.join(dir, `ref-${v}.json`)), strip(FX + `ref-${v}.json`), v);
	}
}, 600000);
