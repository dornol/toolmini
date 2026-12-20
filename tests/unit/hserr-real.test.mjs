import { it } from 'vitest';
// hserr.ts 를 Temurin JDK 8·11·17·21·25 를 일부러 죽여 남긴 실제 hs_err 로그(../fixtures/hserr/logs, make.sh)로 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { check, EXPECTED } from '../fixtures/hserr/expect.mjs';

const D = new URL('../fixtures/hserr/logs/', import.meta.url);

it('상황마다 로그가 있다 (JDK 17 이상은 GC 스레드 생성 실패를 hs_err 없이 끝냄)', () => {
	assert.deepEqual(fs.readdirSync(D).sort(), [...EXPECTED].sort());
});

for (const f of EXPECTED) it(`실제 로그 ${f}`, () => check(f, fs.readFileSync(new URL(f, D), 'utf8')));
