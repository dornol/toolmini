/**
 * OpenSSH 개인키(openssh-key-v1, ssh-keygen 기본 형식)를 JWK 로: /jwt 서명 탭이 id_ed25519·id_ecdsa·id_rsa 를 바로 쓰게.
 * 암호 걸린 키는 ssh-decrypt.ts 로 먼저 푼다 (bcrypt_pbkdf). 이 모듈은 그런 키가 들어왔을 때만 불러온다.
 * 개인 부분(PROTOCOL.key): checkint ×2, 그 뒤 키마다 종류 이름 + 종류별 값 + 주석, 마지막에 1,2,3… 덧붙임
 *   ssh-ed25519          공개 32 · 개인 64(seed 32 ‖ 공개 32)
 *   ecdsa-sha2-nistpN    곡선 이름 · 공개 점(04‖x‖y) · 개인 스칼라(mpint)
 *   ssh-rsa              n · e · d · iqmp · p · q (mpint)
 */
import { decryptOpenSsh, isEncryptedOpenSsh } from './ssh-decrypt.js';
import { NEED_KEY_PW, WRONG_KEY_PW } from './key-messages.js';
import { checkPpk, ppkToOpenSsh } from './ppk-decrypt.js';

export class OpenSshJwkError extends Error {}

const BLOCK = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]*?)-----END OPENSSH PRIVATE KEY-----/;
const MAGIC = 'openssh-key-v1\0';
const b64dec = (s: string) => Uint8Array.from(atob(s.replace(/[^A-Za-z0-9+/=]/g, '')), (c) => c.charCodeAt(0));
const b64url = (b: Uint8Array) => {
	let s = '';
	for (const x of b) s += String.fromCharCode(x);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

function reader(buf: Uint8Array) {
	let o = 0;
	const need = (n: number) => {
		if (o + n > buf.length) throw new OpenSshJwkError('키가 중간에 끊겼습니다');
	};
	return {
		u32() {
			need(4);
			const v = ((buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3]) >>> 0;
			o += 4;
			return v;
		},
		bytes() {
			const n = this.u32();
			need(n);
			const v = buf.subarray(o, o + n);
			o += n;
			return v;
		},
		str() {
			return new TextDecoder().decode(this.bytes());
		},
		/** mpint: 부호용 앞 0 을 떼고 (JWK 는 부호 없는 큰 수) */
		mpint() {
			let v = this.bytes();
			while (v.length > 1 && v[0] === 0) v = v.subarray(1);
			return v;
		}
	};
}

const toBig = (b: Uint8Array) => b.reduce((n, x) => (n << 8n) | BigInt(x), 0n);
const fromBig = (n: bigint) => {
	const out: number[] = [];
	for (; n > 0n; n >>= 8n) out.unshift(Number(n & 0xffn));
	return Uint8Array.from(out.length ? out : [0]);
};
/** EC 개인 스칼라는 곡선 크기에 맞춰 앞을 0 으로 채운다 (RFC 7518 6.2.2.1) */
const pad = (b: Uint8Array, n: number) => {
	if (b.length > n) throw new OpenSshJwkError('개인 값이 곡선보다 깁니다');
	const out = new Uint8Array(n);
	out.set(b, n - b.length);
	return out;
};

const CURVES: Record<string, { crv: string; size: number; alg: string }> = {
	nistp256: { crv: 'P-256', size: 32, alg: 'ES256' },
	nistp384: { crv: 'P-384', size: 48, alg: 'ES384' },
	nistp521: { crv: 'P-521', size: 66, alg: 'ES512' }
};

export type OpenSshJwk = { jwk: Record<string, string>; type: string; comment: string; alg: string };

/** OpenSSH 개인키 글자 → 개인 JWK. 암호 걸린 키는 password 로 푼다 */
export function openSshPrivateJwk(text: string, password = ''): OpenSshJwk {
	let t = text;
	if (isEncryptedOpenSsh(t)) {
		if (!password) throw new OpenSshJwkError(NEED_KEY_PW);
		t = decryptOpenSsh(t, password).pem;
	}
	const m = BLOCK.exec(t);
	if (!m) throw new OpenSshJwkError('OpenSSH 개인키(-----BEGIN OPENSSH PRIVATE KEY-----)가 아닙니다');
	const der = b64dec(m[1]);
	if (new TextDecoder().decode(der.subarray(0, MAGIC.length)) !== MAGIC) throw new OpenSshJwkError('openssh-key-v1 머리말이 없습니다');
	const rd = reader(der.subarray(MAGIC.length));
	if (rd.str() !== 'none') throw new OpenSshJwkError('암호가 풀리지 않았습니다');
	rd.bytes(); // kdf
	rd.bytes(); // kdf 옵션
	const n = rd.u32();
	if (n !== 1) throw new OpenSshJwkError(`키가 ${n}개 든 파일입니다: 하나만 든 파일을 넣으세요`);
	rd.bytes(); // 공개 부분
	const p = reader(rd.bytes());
	if (p.u32() !== p.u32()) throw new OpenSshJwkError('키 내용이 맞지 않습니다 (checkint)');
	const type = p.str();
	let jwk: Record<string, string>;
	let alg: string;
	if (type === 'ssh-ed25519') {
		const pub = p.bytes();
		const priv = p.bytes();
		if (pub.length !== 32 || priv.length !== 64) throw new OpenSshJwkError('Ed25519 키 길이가 맞지 않습니다');
		jwk = { kty: 'OKP', crv: 'Ed25519', x: b64url(pub), d: b64url(priv.subarray(0, 32)) };
		alg = 'EdDSA';
	} else if (type.startsWith('ecdsa-sha2-')) {
		const curve = p.str();
		const c = CURVES[curve];
		if (!c || type !== `ecdsa-sha2-${curve}`) throw new OpenSshJwkError(`지원하지 않는 곡선: ${type}`);
		const q = p.bytes();
		if (q.length !== 1 + 2 * c.size || q[0] !== 4) throw new OpenSshJwkError('공개 점이 압축되지 않은 형식(04‖x‖y)이 아닙니다');
		const d = pad(p.mpint(), c.size);
		jwk = { kty: 'EC', crv: c.crv, x: b64url(q.subarray(1, 1 + c.size)), y: b64url(q.subarray(1 + c.size)), d: b64url(d) };
		alg = c.alg;
	} else if (type === 'ssh-rsa') {
		const [nn, e, d, iqmp, pp, qq] = [p.mpint(), p.mpint(), p.mpint(), p.mpint(), p.mpint(), p.mpint()];
		const D = toBig(d);
		jwk = {
			kty: 'RSA',
			n: b64url(nn),
			e: b64url(e),
			d: b64url(d),
			p: b64url(pp),
			q: b64url(qq),
			dp: b64url(fromBig(D % (toBig(pp) - 1n))),
			dq: b64url(fromBig(D % (toBig(qq) - 1n))),
			qi: b64url(iqmp)
		};
		alg = 'RS256';
	} else throw new OpenSshJwkError(`JWT 서명에 쓸 수 없는 키 종류: ${type}`);
	const comment = p.str();
	return { jwk, type, comment, alg };
}

/**
 * PuTTY .ppk(v2·v3) → JWK: Private-MAC 으로 비밀번호·파일을 확인하고(ppk-decrypt.ts, /ssh 키 탭과 같음) OpenSSH 키로 바꿔 위와 같이.
 * 주석은 .ppk 의 Comment 줄
 */
export function ppkPrivateJwk(text: string, password = ''): OpenSshJwk {
	const c = checkPpk(text, password);
	if (c.encrypted && !password) throw new OpenSshJwkError(NEED_KEY_PW);
	if (!c.macOk || !c.priv) throw new OpenSshJwkError(c.encrypted ? `${WRONG_KEY_PW} (또는 파일이 바뀌었습니다)` : '.ppk 파일이 바뀌었거나 깨졌습니다 (Private-MAC 이 맞지 않음)');
	return openSshPrivateJwk(ppkToOpenSsh(text, c.priv));
}
