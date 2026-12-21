import { it } from 'vitest';
// tests/fixtures/http/make.sh 로 Spring Boot 3.5·4.2 앱 결과와 IANA 등록부를 다시 받아 저장본과 같은지 본다
// (IANA 등록부가 바뀌면 여기서 알 수 있다)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/http/', import.meta.url);

it('Spring·IANA 기준을 다시 만들어도 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-http-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	for (const f of fs.readdirSync(FX).filter((f) => /\.(tsv|csv|txt)$/.test(f))) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
	fs.rmSync(out, { recursive: true, force: true });
}, 900000);
