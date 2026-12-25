/**
 * 양자내성(PQC) 키 생성 — NIST FIPS 203 / 204 / 205
 * 구현: @noble/post-quantum (순수 JS, 감사받은 라이브러리)
 * 인코딩: IETF LAMPS 표준 OID의 SPKI / PKCS#8 (OpenSSL 3.5+ 호환)
 */
import { ml_kem512, ml_kem768, ml_kem1024 } from '@noble/post-quantum/ml-kem.js';
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import * as slh from '@noble/post-quantum/slh-dsa.js';
import { pkcs8, spki, tlv } from './der.js';
import { bytesToBase64, toUrlSafe } from './utils.js';

export type Family = 'ML-KEM' | 'ML-DSA' | 'SLH-DSA';

type Kem = typeof ml_kem768;
type Dsa = typeof ml_dsa65;
type Slh = typeof slh.slh_dsa_sha2_128f;

type AlgDef =
	| { family: 'ML-KEM'; name: string; oid: string; impl: Kem; level: number }
	| { family: 'ML-DSA'; name: string; oid: string; impl: Dsa; level: number }
	| { family: 'SLH-DSA'; name: string; oid: string; impl: Slh; level: number };

const NIST = '2.16.840.1.101.3.4';

export const ALGORITHMS: AlgDef[] = [
	{ family: 'ML-KEM', name: 'ML-KEM-512', oid: `${NIST}.4.1`, impl: ml_kem512, level: 1 },
	{ family: 'ML-KEM', name: 'ML-KEM-768', oid: `${NIST}.4.2`, impl: ml_kem768, level: 3 },
	{ family: 'ML-KEM', name: 'ML-KEM-1024', oid: `${NIST}.4.3`, impl: ml_kem1024, level: 5 },
	{ family: 'ML-DSA', name: 'ML-DSA-44', oid: `${NIST}.3.17`, impl: ml_dsa44, level: 2 },
	{ family: 'ML-DSA', name: 'ML-DSA-65', oid: `${NIST}.3.18`, impl: ml_dsa65, level: 3 },
	{ family: 'ML-DSA', name: 'ML-DSA-87', oid: `${NIST}.3.19`, impl: ml_dsa87, level: 5 },
	...(['sha2', 'shake'] as const).flatMap((hash, hi) =>
		([128, 192, 256] as const).flatMap((bits, bi) =>
			(['s', 'f'] as const).map((v, vi) => ({
				family: 'SLH-DSA' as const,
				name: `SLH-DSA-${hash.toUpperCase()}-${bits}${v}`,
				oid: `${NIST}.3.${20 + hi * 6 + bi * 2 + vi}`,
				impl: slh[`slh_dsa_${hash}_${bits}${v}`] as Slh,
				level: { 128: 1, 192: 3, 256: 5 }[bits]
			}))
		)
	)
];

export function findAlg(name: string): AlgDef {
	const a = ALGORITHMS.find((a) => a.name === name);
	if (!a) throw new Error(`모르는 알고리즘입니다: ${name} (${ALGORITHMS.map((a) => a.name).join(', ')})`);
	return a;
}

export type PqKey = {
	alg: string;
	family: Family;
	seed: Uint8Array;
	publicKey: Uint8Array;
	secretKey: Uint8Array;
	pem: { public: string; private: string };
	jwk: { public: object; private: object } | null;
};

function pem(label: string, der: Uint8Array): string {
	const b64 = bytesToBase64(der).match(/.{1,64}/g)!.join('\n');
	return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

const b64u = (b: Uint8Array) => toUrlSafe(bytesToBase64(b));

/** seed 를 주면 그 seed 로 (시험에서 OpenSSL `genpkey -pkeyopt hexseed:` 와 맞추려고) */
export function generatePqKey(name: string, givenSeed?: Uint8Array): PqKey {
	const def = findAlg(name);
	const seed = givenSeed ?? crypto.getRandomValues(new Uint8Array(def.impl.lengths.seed!));
	if (seed.length !== def.impl.lengths.seed) throw new Error(`${name} seed 는 ${def.impl.lengths.seed}바이트입니다`);
	const { publicKey, secretKey } = def.impl.keygen(seed);

	// ML-KEM / ML-DSA: seed 형식 [0] IMPLICIT OCTET STRING (가장 작고 상호운용성이 좋음)
	// SLH-DSA: FIPS 205 개인키 바이트(SK.seed‖SK.prf‖PK.seed‖PK.root)를 그대로
	const privField = def.family === 'SLH-DSA' ? secretKey : tlv(0x80, seed);

	// JWK: ML-DSA만 (draft-ietf-cose-dilithium, kty "AKP", priv = seed)
	const jwk =
		def.family === 'ML-DSA'
			? {
					public: { kty: 'AKP', alg: def.name, pub: b64u(publicKey) },
					private: { kty: 'AKP', alg: def.name, pub: b64u(publicKey), priv: b64u(seed) }
				}
			: null;

	return {
		alg: def.name,
		family: def.family,
		seed,
		publicKey,
		secretKey,
		pem: { public: pem('PUBLIC KEY', spki(def.oid, publicKey)), private: pem('PRIVATE KEY', pkcs8(def.oid, privField)) },
		jwk
	};
}

/** 서명 테스트 (ML-DSA / SLH-DSA) */
export function signTest(key: PqKey, message: string) {
	const def = findAlg(key.alg);
	if (def.family === 'ML-KEM') throw new Error('KEM은 서명하지 않습니다');
	const msg = new TextEncoder().encode(message);
	const signature = def.impl.sign(msg, key.secretKey);
	return { signature, valid: def.impl.verify(signature, msg, key.publicKey) };
}

/** 캡슐화 테스트 (ML-KEM): 공개키로 공유 비밀을 감싸고 개인키로 복원 */
export function kemTest(key: PqKey) {
	const def = findAlg(key.alg);
	if (def.family !== 'ML-KEM') throw new Error('ML-KEM 전용');
	const { cipherText, sharedSecret } = def.impl.encapsulate(key.publicKey);
	const recovered = def.impl.decapsulate(cipherText, key.secretKey);
	return { cipherText, sharedSecret, recovered, match: b64u(sharedSecret) === b64u(recovered) };
}

export function sizes(name: string) {
	const l = findAlg(name).impl.lengths as Record<string, number | undefined>;
	return { publicKey: l.publicKey, secretKey: l.secretKey, signature: l.signature, cipherText: l.cipherText };
}
