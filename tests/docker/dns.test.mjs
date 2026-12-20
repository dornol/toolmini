import { it } from 'vitest';
// tests/fixtures/dns/make.sh 로 BIND 9.20 영역을 다시 올려 dig·checkdmarc·ipaddress·idn2 결과를 만들고 저장본과 같은지 본다
// (DKIM 키는 keys/ 에 저장한 것을 그대로 쓴다). 저장본과 dns.ts 의 비교는 단위 시험 dns-ref
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/dns/', import.meta.url);

it('BIND·dig·checkdmarc·idn2 결과가 저장본과 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-dns-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	assert.equal(fs.readFileSync(path.join(out, 'dig.txt'), 'utf8'), fs.readFileSync(new URL('dig.txt', FX), 'utf8'));
	for (const f of ['ref-python.json', 'ref-idn2.json'])
		assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, f), 'utf8')), JSON.parse(fs.readFileSync(new URL(f, FX), 'utf8')), f);
}, 900000);
