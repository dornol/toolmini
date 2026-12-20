import { it } from 'vitest';
// crypt.ts 가 만든 해시를 실제 도구가 검증하는지 본다 (libxcrypt crypt(3)·Python bcrypt·argon2-cffi·passlib),
// 그리고 지금 도구로 새로 만든 해시(새 salt)를 우리가 검증한다. 이미지는 tests/fixtures/crypt/make.sh 가 만든다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import * as K from '../../src/lib/crypt.ts';

const FX = new URL('../fixtures/crypt/', import.meta.url).pathname;
const PW = ['password', '한글 비밀번호', 'p@$$ w0rd!"\'\\', 'x'.repeat(80), 'é', ''];

it('우리가 만든 해시를 실제 도구가 통과시키고, 틀린 비밀번호는 거부', async () => {
	execFileSync('sh', [FX + 'make.sh', fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-crypt-'))], { stdio: 'ignore' });
	const list = [];
	for (const a of K.ALGOS.map((x) => x.id))
		for (const pw of PW) {
			if (a.startsWith('argon2') && !pw) continue; // hash-wasm 제한 (단위 테스트 참고)
			const h = await K.hashPassword(a, pw, { ...K.DEFAULT_PARAMS, pbkdf2Iterations: 1000, rounds: a === 'sha512crypt' ? 7000 : 5000 });
			list.push({ algo: a, password: pw, hash: h }, { algo: a, password: pw + 'x', hash: h, wrong: true });
		}
	const r = spawnSync('docker', ['run', '--rm', '-i', '-v', `${FX}ref.py:/ref.py:ro`, 'toolmini-cryptref', 'python', '-I', '/ref.py', 'verify'], { input: JSON.stringify(list), encoding: 'utf8' });
	assert.equal(r.status, 0, r.stderr);
	const res = JSON.parse(r.stdout);
	list.forEach((c, i) => {
		const longBcrypt = c.algo === 'bcrypt' && new TextEncoder().encode(c.password).length > 72;
		assert.equal(res[i], c.wrong && !longBcrypt ? false : true, `${c.algo} ${JSON.stringify(c.password)} ${c.hash}`);
	});
	assert.ok(list.length >= 120);
}, 900000);

it('지금 도구로 새로 만든 해시(새 salt)를 우리가 검증', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-crypt-'));
	execFileSync('sh', [FX + 'make.sh', dir], { stdio: 'ignore' });
	const { cases } = JSON.parse(fs.readFileSync(path.join(dir, 'ref.json'), 'utf8'));
	for (const c of cases) {
		if (c.hash === '*0' || (c.algo.startsWith('argon2') && !c.password)) continue;
		assert.equal(await K.verifyPassword(c.password, c.hash), true, `${c.tool} ${c.hash}`);
	}
}, 900000);
