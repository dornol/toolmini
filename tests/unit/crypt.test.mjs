import { it } from 'vitest';
// crypt.ts 단위 테스트: 실제 도구가 만든 해시(../fixtures/crypt/ref.json, make.sh 로 다시 만듦)를
// openssl passwd·htpasswd·libxcrypt crypt(3)·Python bcrypt·argon2-cffi·passlib·hashlib 별로 검증하고, 같은 salt 면 같은 해시를 만든다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as K from '../../src/lib/crypt.ts';

const { cases } = JSON.parse(fs.readFileSync(new URL('../fixtures/crypt/ref.json', import.meta.url), 'utf8'));
const bytes = (s) => new TextEncoder().encode(s).length;

it('실제 도구가 만든 해시 136개: 형식 알아보기·맞는 비밀번호 통과·틀린 비밀번호 거부', async () => {
	let n = 0;
	for (const c of cases) {
		const tag = `${c.tool} ${c.algo} ${JSON.stringify(c.password).slice(0, 16)} ${c.hash.slice(0, 30)}`;
		// libxcrypt 는 rounds 1000 미만을 거부한다(*0). 명세(Drepper)는 1000 으로 올림: 우리는 명세대로 rounds=1000 을 낸다
		if (c.hash === '*0') {
			assert.equal(c.setting, '$6$rounds=999$shortsalt');
			assert.match(await K.shaCrypt(c.password, 'shortsalt', 999, 512), /^\$6\$rounds=1000\$shortsalt\$/);
			continue;
		}
		assert.equal(K.detect(c.hash)?.algo, c.algo, tag);
		// hash-wasm 은 빈 비밀번호로 Argon2 를 돌리지 못한다: 알기 쉬운 오류
		if (c.algo.startsWith('argon2') && c.password === '') {
			await assert.rejects(K.verifyPassword('', c.hash), /빈 비밀번호는 여기서 Argon2/);
			continue;
		}
		assert.equal(await K.verifyPassword(c.password, c.hash), true, tag);
		// bcrypt 는 72바이트까지만 쓴다
		if (!(c.algo === 'bcrypt' && bytes(c.password) >= 72)) assert.equal(await K.verifyPassword(c.password + 'x', c.hash), false, tag);
		n++;
	}
	assert.ok(n >= 120, String(n));
}, 120000); // bcrypt·scrypt·argon2 를 136개 검증: 로컬 10초, CI 러너에서 30초를 넘기도 함

it('같은 salt·설정이면 실제 도구와 같은 해시 (openssl·crypt(3)·argon2-cffi·hashlib scrypt·Django PBKDF2)', async () => {
	let n = 0;
	for (const c of cases) {
		if (c.hash === '*0' || (c.algo.startsWith('argon2') && c.password === '')) continue;
		let mine;
		if (c.setting) {
			const m = /^\$([56])\$(?:rounds=(\d+)\$)?([^$]*)\$?$/.exec(c.setting);
			mine = await K.shaCrypt(c.password, m[3], m[2] ? Number(m[2]) : 5000, m[1] === '6' ? 512 : 256);
			// rounds=5000 을 적어 준 설정이면 crypt(3) 는 그대로 남기고, 우리는 기본값이라 뺀다 (검증은 둘 다 됨)
			if (m[2] === '5000') mine = mine.replace(/^\$6\$/, '$6$rounds=5000$');
		} else if (c.salt) mine = await K.hashPassword(c.algo, c.password, { ...K.DEFAULT_PARAMS, ...(c.params ?? {}) }, c.salt);
		else continue;
		assert.equal(mine, c.hash, `${c.tool} ${c.algo} ${JSON.stringify(c.password)}`);
		n++;
	}
	assert.ok(n >= 60, String(n));
});
