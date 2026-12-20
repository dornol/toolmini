import { it } from 'vitest';
// keys.ts 의 OpenSSH·JWK 변환을 ssh-keygen(OpenSSH 10) 이 만든 키와 맞춘다 (tests/fixtures/keypair, make.sh 로 다시 만듦):
// 같은 키를 JWK 로 넣으면 ssh-keygen 의 개인키 파일과 바이트까지 같아야 한다 (임의 check 4바이트는 그 파일에서 가져옴)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as K from '../../src/lib/keys.ts';

const FX = new URL('../fixtures/keypair/', import.meta.url);
const NAMES = fs.readdirSync(FX).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
const load = (n) => JSON.parse(fs.readFileSync(new URL(n + '.json', FX), 'utf8'));
// openssh-key-v1 에서 개인 부분 첫 4바이트(checkint)
function checkOf(pem) {
	const b = Buffer.from(pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''), 'base64');
	let o = 'openssh-key-v1\0'.length;
	const str = () => {
		const n = b.readUInt32BE(o);
		const v = b.subarray(o + 4, o + 4 + n);
		o += 4 + n;
		return v;
	};
	str(), str(), str();
	o += 4;
	str();
	return new Uint8Array(str().subarray(0, 4));
}

it('ssh-keygen 이 만든 RSA·ECDSA·Ed25519 키: 공개키 줄·개인키 파일·SHA256 지문이 같다', async () => {
	assert.equal(NAMES.length, 8);
	for (const n of NAMES) {
		const r = load(n);
		const comment = r.pub.trim().split(' ').slice(2).join(' ');
		const ours = await K.opensshFromJwk(r.jwk, comment, checkOf(r.openssh));
		// 주석이 비면 ssh-keygen 은 키 뒤에 공백 하나를 남긴다 (우리는 남기지 않음, 둘 다 읽힘)
		assert.equal(ours.public, comment ? r.pub : r.pub.replace(/ \n$/, '\n'), `${n} 공개키`);
		assert.equal(ours.private, r.openssh, `${n} 개인키`);
		assert.equal(ours.fingerprint, r.fingerprint, `${n} 지문`);
	}
});

it('JWK 지문(kid): jwcrypto 의 RFC 7638 지문과 같다', async () => {
	for (const n of NAMES) {
		const r = load(n);
		const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, ...pub } = r.jwk;
		assert.equal(await K.jwkThumbprint(pub), r.thumbprint, n);
	}
});

it('generateKey: Node WebCrypto 로 만든 키도 서로 맞다 (실제 도구 확인은 Docker 시험 keypair)', async () => {
	for (const o of [{ alg: 'RSA', rsaBits: 2048 }, { alg: 'ECDSA', curve: 'P-521' }, { alg: 'Ed25519' }, { alg: 'X25519' }]) {
		const g = await K.generateKey({ ...o, comment: 'c' });
		assert.equal(g.jwk.public.kid, g.jwk.private.kid);
		assert.ok(!('d' in g.jwk.public));
		if (o.alg === 'X25519') assert.equal(g.ssh, null);
		else assert.equal((await K.opensshFromJwk(g.jwk.private, 'c')).public, g.ssh.public);
	}
});
