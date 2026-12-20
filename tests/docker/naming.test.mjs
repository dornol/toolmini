import { it } from 'vitest';
// tests/fixtures/naming/make.sh 로 Hibernate 7.1·6.6, Java 21, Kotlin 2.5, inflection, staticcheck 기준을 다시 만들어 저장본과 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/naming/', import.meta.url);

it('이름 규칙 기준을 다시 만들어도 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-naming-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	for (const f of ['ref-java.json', 'ref-kotlin.json', 'ref-python.json', 'versions.txt'])
		assert.deepEqual(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
	fs.rmSync(out, { recursive: true, force: true });
}, 900000);
