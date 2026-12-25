/**
 * 암호 걸린 개인 키(-----BEGIN ENCRYPTED PRIVATE KEY-----, openssl pkcs8 -topk8 · Node crypto)를 평문 PKCS#8 PEM 으로.
 * PBES2(PBKDF2·scrypt × AES·3DES)·PKCS#12 PBE 는 keystore.ts 가 푼다: 그 모듈은 풀 때만 불러온다 (/jwt·/ssh 첫 화면을 무겁게 하지 않게).
 * 정답: OpenSSL 3.5 가 만든 20가지 (tests/fixtures/jwtkeys, tests/unit/jwt-enc.test.mjs)
 */
import { NEED_KEY_PW, WRONG_KEY_PW } from './key-messages.js';
export class KeyDecryptError extends Error {}

export function isEncryptedPem(text: string): boolean {
	return /-----BEGIN ENCRYPTED PRIVATE KEY-----/.test(text);
}

/** 풀어서 평문 PKCS#8 PEM 과 암호 방식 이름(예: PBES2 (scrypt N=16384 r=8 p=1, AES-256-CBC)) */
export async function decryptPrivateKey(text: string, password: string): Promise<{ pem: string; scheme: string; iterations: number }> {
	const K = await import('./keystore.js');
	const item = K.pemBlocks(text).find((b) => b.label === 'ENCRYPTED PRIVATE KEY');
	if (!item) throw new KeyDecryptError('암호 걸린 개인 키(ENCRYPTED PRIVATE KEY)가 아닙니다');
	if (!password) throw new KeyDecryptError(NEED_KEY_PW);
	let der: Uint8Array, info: { name: string; iterations: number };
	try {
		const n = K.parseBer(item.der);
		({ plain: der, info } = K.pbeDecrypt(n.kids[0], n.kids[1].value, password));
		// 패딩이 우연히 맞아도 풀린 것이 DER 이 아니면 틀린 비밀번호 (keystore toPkcs8 과 같은 판단)
		try {
			K.parseBer(der);
		} catch {
			throw new K.BadPassword('');
		}
	} catch (e) {
		throw new KeyDecryptError(e instanceof K.BadPassword ? WRONG_KEY_PW : (e as Error).message);
	}
	let b = '';
	for (const x of der) b += String.fromCharCode(x);
	return { pem: `-----BEGIN PRIVATE KEY-----\n${btoa(b).match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----`, scheme: info.name, iterations: info.iterations };
}

export async function decryptPrivatePem(text: string, password: string): Promise<string> {
	return (await decryptPrivateKey(text, password)).pem;
}
