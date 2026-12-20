import { it } from 'vitest';
// cliCommand 가 지금 만드는 명령으로 tests/fixtures/jq/make.sh 를 다시 돌려(jq 1.7.1·1.8.2 × bash·zsh·dash) 저장한 ref.json 과 같은지 본다.
// ref.json 과 jq-wasm 의 비교는 단위 시험 jq-ref
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeGen } from '../fixtures/jq/gen.mjs';

const FX = new URL('../fixtures/jq/', import.meta.url);

it('지금 명령을 실제 jq 로 돌린 결과가 저장본과 같다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-jq-'));
	const gen = path.join(tmp, 'gen');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(out);
	writeGen(gen);
	execFileSync('sh', [new URL('make.sh', FX).pathname, out, gen], { stdio: 'ignore' });
	assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'ref.json'), 'utf8')), JSON.parse(fs.readFileSync(new URL('ref.json', FX), 'utf8')));
}, 900000);
