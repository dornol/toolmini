import { it } from 'vitest';
// tests/fixtures/widgets/stable.mjs: Docker 시험이 새로 돌린 결과와 저장본을 견주기 전에 고정하는 값은 실행마다 달라지는 것뿐이다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stable } from '../fixtures/widgets/stable.mjs';

const saved = JSON.parse(fs.readFileSync(new URL('../fixtures/widgets/widgets-chromium.json', import.meta.url), 'utf8'));
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

it('서명 토큰: iat·exp·서명 값이 달라도 같고, 헤더·나머지 내용·유효 시간이 다르면 다르다', () => {
	const [h, p, sg] = saved.jwtOpenSsh.token.split('.');
	const pl = JSON.parse(Buffer.from(p, 'base64url').toString());
	const tok = (payload, head = h, sig = sg) => ({ ...saved, jwtOpenSsh: { ...saved.jwtOpenSsh, token: [head, b64(payload), sig].join('.') } });
	assert.deepEqual(stable(tok({ ...pl, iat: pl.iat + 999, exp: pl.exp + 999 }, h, sg.replace(/^./, 'Z'))), stable(saved));
	assert.notDeepEqual(stable(tok({ ...pl, sub: 'someone-else' })), stable(saved));
	assert.notDeepEqual(stable(tok({ ...pl, exp: pl.exp + 60 })), stable(saved));
	assert.notDeepEqual(stable(tok(pl, b64({ alg: 'ES256', typ: 'JWT' }))), stable(saved));
});

it('내려받은 OpenSSH 키: checkint 두 개(난수)만 달라도 같고, 키 바이트가 다르면 다르다', () => {
	const text = saved.sshPpk.download.text;
	const b = Buffer.from(text.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''), 'base64');
	assert.equal(b.subarray(19, 19 + b.readUInt32BE(15)).toString(), 'none', '평문 키여야 checkint 가 보인다');
	// 공개 키 뒤 개인 부분: 길이(4) 다음 checkint 두 개(8). 쓰는 쪽과 따로 오프셋을 센다
	let o = 15;
	for (let i = 0; i < 3; i++) o += 4 + b.readUInt32BE(o);
	o += 4;
	o += 4 + b.readUInt32BE(o);
	const pem = (buf) => `-----BEGIN OPENSSH PRIVATE KEY-----\n${buf.toString('base64').replace(/.{70}/g, '$&\n')}\n-----END OPENSSH PRIVATE KEY-----\n`;
	const withKey = (buf) => ({ ...saved, sshPpk: { ...saved.sshPpk, download: { ...saved.sshPpk.download, text: pem(buf) } } });
	const again = Buffer.from(b);
	again.writeUInt32BE(0xdeadbeef, o + 4);
	again.writeUInt32BE(0xdeadbeef, o + 8);
	assert.deepEqual(stable(withKey(again)), stable(saved));
	const other = Buffer.from(b);
	other[o + 40] ^= 1;
	assert.notDeepEqual(stable(withKey(other)), stable(saved));
	// 나머지 값은 건드리지 않는다
	assert.deepEqual({ ...stable(saved), jwtOpenSsh: 0, jwtPpk: 0, sshPpk: 0 }, { ...saved, jwtOpenSsh: 0, jwtPpk: 0, sshPpk: 0 });
	// .ppk 로 서명한 토큰도 같은 방식 (iat·exp 만)
	const [h, p, sg] = saved.jwtPpk.token.split('.');
	const pl = JSON.parse(Buffer.from(p, 'base64url').toString());
	const later = { ...saved, jwtPpk: { ...saved.jwtPpk, token: [h, b64({ ...pl, iat: pl.iat + 5, exp: pl.exp + 5 }), sg].join('.') } };
	assert.deepEqual(stable(later), stable(saved));
	assert.equal(stable(saved).jwtPpk.wrongPw, saved.jwtPpk.wrongPw);
});
