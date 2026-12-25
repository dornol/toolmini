import { it } from 'vitest';
// 암호 걸린 키 안내 문구는 src/lib/key-messages.ts 한 곳에만 쓴다 (/jwt·/ssh·/keystore·/x509 가 같은 말을 하게)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { WRONG_KEY_PW, NEED_KEY_PW } from '../../src/lib/key-messages.ts';
import { toPkcs8, BadPassword } from '../../src/lib/keystore.ts';
import { pemBlocks } from '../../src/lib/keystore.ts';

it('문구를 직접 쓴 곳이 key-messages.ts 말고는 없다', () => {
	const dir = new URL('../../src/', import.meta.url);
	const hits = fs
		.readdirSync(dir, { recursive: true })
		.filter((f) => /\.(ts|svelte)$/.test(f) && !f.endsWith('key-messages.ts'))
		.filter((f) => /키 비밀번호가 틀렸습니다|키 비밀번호(\([^)]*\))?를 넣으세요/.test(fs.readFileSync(new URL(f, dir), 'utf8')));
	assert.deepEqual(hits, []);
});

it('keystore: 암호 걸린 PKCS#8 에 비밀번호가 없으면 NEED_KEY_PW, 틀리면 WRONG_KEY_PW (BadPassword)', () => {
	const pem = fs.readFileSync(new URL('../fixtures/jwtkeys/p256-scrypt.pem', import.meta.url), 'utf8');
	const [b] = pemBlocks(pem);
	for (const [pw, msg] of [['', NEED_KEY_PW], ['wrong', WRONG_KEY_PW]]) {
		assert.throws(() => toPkcs8(b, pw), (e) => e instanceof BadPassword && e.message === msg, pw || '(빈 비밀번호)');
	}
});
