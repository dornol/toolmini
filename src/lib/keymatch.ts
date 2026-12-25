/**
 * /x509 에 인증서와 함께 붙여 넣은 개인 키가 어느 인증서와 짝인지 (nginx "key values mismatch", Tomcat "키와 인증서가 맞지 않음").
 * 키를 PKCS#8 로 바꾸고(암호 걸린 것은 비밀번호로) 공개 부분을 인증서의 공개 키와 비교한다: keystore.ts 의 toPkcs8·keyMatchesCert.
 * keystore.ts 는 키가 있을 때만 불러온다. 키 내용은 어디에도 보이지 않는다
 */
import type { Certificate, Csr, Input } from './x509.js';
import { WRONG_KEY_PW } from './key-messages.js';

export type KeyMatch = {
	label: string;
	/** 짝이 맞는 인증서의 순번 (certs 기준) */
	matches: number[];
	/** 짝이 맞는 CSR 의 순번 (csrs 기준): 이 키로 만든 인증서 요청 */
	csrMatches: number[];
	/** 짝을 판단하지 못한 인증서 (알 수 없는 곡선 등) */
	unknown: number[];
	needPassword?: boolean;
	error?: string;
};

export async function matchKeys(keys: NonNullable<Input['keys']>, certs: Certificate[], password = '', csrs: Csr[] = []): Promise<KeyMatch[]> {
	if (!keys.length) return [];
	const K = await import('./keystore.js');
	return keys.map(({ label, der, legacyEncrypted }): KeyMatch => {
		const base = { label, matches: [], csrMatches: [], unknown: [] };
		if (legacyEncrypted) return { ...base, error: '옛 OpenSSL 암호(Proc-Type: 4,ENCRYPTED)가 걸린 키는 여기서 풀지 않습니다. openssl pkey -in key.pem -out key-plain.pem 으로 푼 뒤 넣거나, openssl pkcs8 -topk8 로 PKCS#8 암호로 바꾸세요.' };
		let pkcs8: Uint8Array;
		try {
			pkcs8 = K.toPkcs8({ label, der }, password);
		} catch (e) {
			if (e instanceof K.BadPassword) return { ...base, needPassword: true, error: password ? WRONG_KEY_PW : '암호 걸린 개인 키입니다: 키 비밀번호를 넣으면 짝을 확인합니다' };
			return { ...base, error: (e as Error).message };
		}
		const r: KeyMatch = { ...base, matches: [], csrMatches: [], unknown: [] };
		certs.forEach((c, i) => {
			const m = K.keyMatchesCert(pkcs8, c);
			if (m === true) r.matches.push(i);
			else if (m === null) r.unknown.push(i);
		});
		csrs.forEach((c, i) => K.keyMatchesCert(pkcs8, c) === true && r.csrMatches.push(i));
		return r;
	});
}
