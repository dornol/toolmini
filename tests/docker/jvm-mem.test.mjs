import { it } from 'vitest';
// jvm.ts 를 지금 Docker 에서 다시 잰 값과 비교한다: eclipse-temurin 17·21·25 의 ergonomics (호스트 메모리·CPU 가 바뀌어도 맞아야 함)와
// Paketo libjvm 실제 계산기. 기준값 만들기는 tests/fixtures/jvm-mem/make-*.sh
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as J from '../../src/lib/jvm.ts';
import { ergoRow } from '../fixtures/jvm-mem/ergo-row.mjs';

const FX = new URL('../fixtures/jvm-mem/', import.meta.url).pathname;

it('ergonomics: 지금 Docker 호스트에서 다시 잰 값과 같다', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-jvm-'));
	execFileSync('sh', [FX + 'make-ergo.sh', dir], { stdio: 'ignore' });
	const lines = fs.readFileSync(path.join(dir, 'ergo.txt'), 'utf8').trim().split('\n');
	const [host, hostCpus] = lines[0].replace('# host ', '').split(' ').map(Number);
	for (const l of lines.slice(1)) {
		const r = ergoRow(l, host, hostCpus);
		assert.equal(r.got, r.want, r.tag);
	}
}, 1800000);

it('Paketo: 실제 계산기를 다시 돌린 결과가 저장한 기준값과 같다', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-paketo-'));
	execFileSync('sh', [FX + 'make-paketo.sh', dir], { stdio: 'ignore' });
	assert.equal(fs.readFileSync(path.join(dir, 'paketo.txt'), 'utf8'), fs.readFileSync(FX + 'paketo.txt', 'utf8'));
	assert.ok(J.paketo);
}, 900000);
