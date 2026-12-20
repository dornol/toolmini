import { it } from 'vitest';
// tests/fixtures/hash/make.sh 로 Python·pycryptodome·blake3·xxhash·openssl 기준을 다시 만들어 저장본과 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeGen } from '../fixtures/hash/gen.mjs';

const FX = new URL('../fixtures/hash/', import.meta.url);

it('해시 기준을 다시 만들어도 같다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-hash-'));
	const out = path.join(tmp, 'out');
	fs.mkdirSync(out);
	writeGen(path.join(tmp, 'g'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, path.join(tmp, 'g'), out], { stdio: 'ignore' });
	for (const f of ['ref.json', 'versions.txt']) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
	fs.rmSync(tmp, { recursive: true, force: true });
}, 600000);
