import { it } from 'vitest';
// tests/fixtures/codegen/make.sh 로 만든 코드를 kotlinc·javac·tsc·go 에 다시 넣고, 읽고 다시 쓴 결과가 저장본과 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/codegen/', import.meta.url);

it('생성 코드 컴파일·읽고 쓰기 결과가 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-codegen-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	const want = new URL('out/', FX);
	const list = (d) => fs.readdirSync(d, { recursive: true }).filter((f) => /\.(json|txt)$/.test(f)).sort();
	assert.deepEqual(list(out), list(want));
	for (const f of list(want)) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, want), 'utf8'), f);
	fs.rmSync(out, { recursive: true, force: true });
}, 1800000);
