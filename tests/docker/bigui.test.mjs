import { it } from 'vitest';
// tests/fixtures/bigui/make.sh 로 사이트를 빌드해 Chromium 에서 큰 입력을 다시 넣어 본다 (저장본과 같은 결과·10초 안·페이지 오류 없음)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

it('큰 입력을 실제 Chromium 에서', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-bigui-'));
	execFileSync('sh', [new URL('../fixtures/bigui/make.sh', import.meta.url).pathname, out], { stdio: 'ignore' });
	assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'results.json'), 'utf8')), JSON.parse(fs.readFileSync(new URL('../fixtures/bigui/results.json', import.meta.url), 'utf8')));
	fs.rmSync(out, { recursive: true, force: true });
}, 900000);
