/** X.509 인증서 · CSR(PKCS#10) · PKCS#7 해석과 서명 검증 (WebCrypto 없이 — http에서도 동작) */
import { isOpensslText, parseOpensslText, PRIVATE_DUMP, type TextDump } from './x509text.js';
import { parse, parseAll, content, raw, kids, isCtx, oid, hex, uintBytes, bigint, int, bool, bitString, str, time, Asn1Error, type Node } from './asn1.js';
import { sha1 as sha1Legacy, md5 } from '@noble/hashes/legacy.js';
import { sha224, sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import * as R from './rsa.js';
import { p256, p384, p521 } from '@noble/curves/nist.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { ed448 } from '@noble/curves/ed448.js';
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';

export const OIDS: Record<string, string> = {
	// 이름 속성
	'2.5.4.3': 'CN', '2.5.4.4': 'SN', '2.5.4.5': 'serialNumber', '2.5.4.6': 'C', '2.5.4.7': 'L', '2.5.4.8': 'ST', '2.5.4.9': 'street', '2.5.4.10': 'O', '2.5.4.11': 'OU',
	'2.5.4.12': 'title', '2.5.4.42': 'GN', '2.5.4.43': 'initials', '2.5.4.15': 'businessCategory', '2.5.4.17': 'postalCode', '2.5.4.97': 'organizationIdentifier',
	'1.2.840.113549.1.9.1': 'emailAddress', '0.9.2342.19200300.100.1.25': 'DC', '0.9.2342.19200300.100.1.1': 'UID',
	'1.3.6.1.4.1.311.60.2.1.3': 'jurisdictionC', '1.3.6.1.4.1.311.60.2.1.2': 'jurisdictionST', '1.3.6.1.4.1.311.60.2.1.1': 'jurisdictionL',
	// 키
	'1.2.840.113549.1.1.1': 'RSA', '1.2.840.10045.2.1': 'EC', '1.3.101.112': 'Ed25519', '1.3.101.113': 'Ed448', '1.3.101.110': 'X25519', '1.3.101.111': 'X448',
	'1.2.840.113549.1.1.10': 'RSASSA-PSS', '1.2.840.10040.4.1': 'DSA',
	'2.16.840.1.101.3.4.3.17': 'ML-DSA-44', '2.16.840.1.101.3.4.3.18': 'ML-DSA-65', '2.16.840.1.101.3.4.3.19': 'ML-DSA-87',
	'2.16.840.1.101.3.4.4.1': 'ML-KEM-512', '2.16.840.1.101.3.4.4.2': 'ML-KEM-768', '2.16.840.1.101.3.4.4.3': 'ML-KEM-1024',
	'1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521', '1.3.132.0.10': 'secp256k1', '1.2.840.10045.3.1.1': 'P-192', '1.3.132.0.33': 'P-224',
	'1.3.36.3.3.2.8.1.1.7': 'brainpoolP256r1', '1.3.36.3.3.2.8.1.1.11': 'brainpoolP384r1', '1.3.36.3.3.2.8.1.1.13': 'brainpoolP512r1',
	// 서명
	'1.2.840.113549.1.1.4': 'md5WithRSAEncryption', '1.2.840.113549.1.1.5': 'sha1WithRSAEncryption', '1.2.840.113549.1.1.14': 'sha224WithRSAEncryption',
	'1.2.840.113549.1.1.11': 'sha256WithRSAEncryption', '1.2.840.113549.1.1.12': 'sha384WithRSAEncryption', '1.2.840.113549.1.1.13': 'sha512WithRSAEncryption',
	'1.2.840.10045.4.1': 'ecdsa-with-SHA1', '1.2.840.10045.4.3.1': 'ecdsa-with-SHA224', '1.2.840.10045.4.3.2': 'ecdsa-with-SHA256', '1.2.840.10045.4.3.3': 'ecdsa-with-SHA384', '1.2.840.10045.4.3.4': 'ecdsa-with-SHA512',
	'1.2.840.10040.4.3': 'dsa-with-SHA1', '2.16.840.1.101.3.4.3.2': 'dsa-with-SHA256',
	'1.2.840.113549.1.1.8': 'MGF1',
	// 해시
	'1.3.14.3.2.26': 'SHA-1', '2.16.840.1.101.3.4.2.4': 'SHA-224', '2.16.840.1.101.3.4.2.1': 'SHA-256', '2.16.840.1.101.3.4.2.2': 'SHA-384', '2.16.840.1.101.3.4.2.3': 'SHA-512', '1.2.840.113549.2.5': 'MD5',
	// 확장
	'2.5.29.14': '주체 키 식별자 (SKI)', '2.5.29.15': '키 용도 (Key Usage)', '2.5.29.17': '주체 대체 이름 (SAN)', '2.5.29.18': '발급자 대체 이름', '2.5.29.19': '기본 제약 (Basic Constraints)',
	'2.5.29.30': '이름 제약 (Name Constraints)', '2.5.29.31': 'CRL 배포 지점', '2.5.29.32': '인증서 정책', '2.5.29.35': '기관 키 식별자 (AKI)', '2.5.29.37': '확장 키 용도 (EKU)',
	'2.5.29.36': '정책 제약', '2.5.29.54': 'inhibitAnyPolicy', '2.5.29.9': '주체 디렉터리 속성',
	'1.3.6.1.5.5.7.1.1': '기관 정보 접근 (AIA)', '1.3.6.1.5.5.7.1.24': 'TLS 기능 (OCSP Must-Staple)', '1.3.6.1.4.1.11129.2.4.2': '인증서 투명성 SCT', '1.3.6.1.4.1.11129.2.4.3': 'CT 사전 인증서 표시 (Poison)',
	'1.3.6.1.5.5.7.48.1.5': 'OCSP No Check', '1.3.6.1.4.1.311.21.7': 'MS 인증서 템플릿', '1.3.6.1.4.1.311.20.2': 'MS 인증서 템플릿 이름', '1.3.6.1.4.1.311.21.10': 'MS 응용 프로그램 정책', '1.3.6.1.4.1.311.21.1': 'MS CA 버전',
	'2.16.840.1.113730.1.1': 'Netscape 인증서 유형', '2.16.840.1.113730.1.13': 'Netscape 주석',
	// EKU
	'1.3.6.1.5.5.7.3.1': 'TLS 서버 인증', '1.3.6.1.5.5.7.3.2': 'TLS 클라이언트 인증', '1.3.6.1.5.5.7.3.3': '코드 서명', '1.3.6.1.5.5.7.3.4': '이메일 보호 (S/MIME)',
	'1.3.6.1.5.5.7.3.8': '타임스탬프', '1.3.6.1.5.5.7.3.9': 'OCSP 서명', '2.5.29.37.0': '모든 용도', '1.3.6.1.4.1.311.10.3.12': '문서 서명 (MS)', '1.3.6.1.4.1.311.20.2.2': '스마트카드 로그온',
	'1.3.6.1.5.5.7.3.17': 'IPsec IKE', '1.3.6.1.4.1.311.10.3.4': 'EFS 암호화',
	// AIA
	'1.3.6.1.5.5.7.48.1': 'OCSP', '1.3.6.1.5.5.7.48.2': 'CA 발급자 (caIssuers)',
	// 정책
	'2.23.140.1.1': 'EV (확장 검증)', '2.23.140.1.2.1': 'DV (도메인 검증)', '2.23.140.1.2.2': 'OV (조직 검증)', '2.23.140.1.2.3': 'IV (개인 검증)', '2.5.29.32.0': '모든 정책',
	'1.3.6.1.4.1.44947.1.1.1': "Let's Encrypt (ISRG)", '1.3.6.1.5.5.7.2.1': 'CPS', '1.3.6.1.5.5.7.2.2': '사용자 고지',
	// PKCS
	'1.2.840.113549.1.9.14': '확장 요청 (extensionRequest)', '1.2.840.113549.1.9.7': 'challengePassword', '1.2.840.113549.1.9.2': 'unstructuredName',
	'1.2.840.113549.1.7.1': 'data', '1.2.840.113549.1.7.2': 'signedData', '1.3.6.1.4.1.311.20.2.3': 'UPN'
};
export const oidName = (o: string) => OIDS[o];

/** set: 같은 RDN(SET) 안의 속성은 번호가 같다 (CN=a+serialNumber=b) */
export type RDN = { oid: string; name: string; value: string; set?: number };
export type GeneralName = { type: 'DNS' | 'IP' | 'email' | 'URI' | 'DirName' | 'UPN' | 'other' | 'RID'; value: string };

export type PublicKeyInfo = {
	algorithm: string; // RSA, EC, Ed25519 …
	algOid: string;
	bits: number | null;
	curve?: string;
	exponent?: string;
	spki: Uint8Array;
	keyBytes: Uint8Array; // BIT STRING 내용
	params?: Node;
};

export type Extension = { oid: string; name: string; critical: boolean; value: Uint8Array; parsed: ExtValue };
export type ExtValue =
	| { kind: 'san'; names: GeneralName[] }
	| { kind: 'keyUsage'; usages: string[] }
	| { kind: 'eku'; usages: { oid: string; name: string }[] }
	| { kind: 'basic'; ca: boolean; pathLen: number | null }
	| { kind: 'keyId'; id: string; issuer?: string; serial?: string }
	| { kind: 'uris'; items: { label: string; uri: string }[] }
	| { kind: 'policies'; items: { oid: string; name: string; cps: string[]; notices: string[] }[] }
	| { kind: 'sct'; scts: { logId: string; time: Date }[] }
	| { kind: 'flag'; text: string }
	| { kind: 'nameConstraints'; permitted: GeneralName[]; excluded: GeneralName[] }
	| { kind: 'raw' };

export type SigAlg = { oid: string; name: string; hash: string | null; pss?: { hash: string; mgfHash: string; saltLen: number } };

type Common = {
	der: Uint8Array;
	subject: RDN[];
	subjectRaw: Uint8Array;
	publicKey: PublicKeyInfo;
	extensions: Extension[];
	sigAlg: SigAlg;
	signature: Uint8Array;
	tbs: Uint8Array;
	fingerprints: { sha1: string; sha256: string };
	spkiSha256: string; // base64 (HPKP · OkHttp 핀)
};

export type Certificate = Common & {
	kind: 'certificate';
	version: number;
	serial: string;
	serialDec: string;
	issuer: RDN[];
	issuerRaw: Uint8Array;
	notBefore: Date;
	notAfter: Date;
};

export type Csr = Common & { kind: 'csr'; attributes: { oid: string; name: string; value: string }[] };

const B64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const hexColon = (b: Uint8Array) => hex(b, ':').toUpperCase();

// ── 이름 ──

function parseName(n: Node): RDN[] {
	const out: RDN[] = [];
	kids(n).forEach((set, i) => {
		for (const atv of kids(set)) {
			const [o, v] = kids(atv);
			const id = oid(o);
			out.push({ oid: id, name: OIDS[id] ?? id, value: v.cls === 0 && !v.constructed ? str(v) : '#' + hex(raw(v)), set: i });
		}
	});
	return out;
}

/** RFC 4514 형식의 이름 (reverse 면 OpenSSL -nameopt RFC2253 처럼 역순). 여러 값 RDN 은 + 로 묶는다 */
export function nameToString(rdns: RDN[], reverse = false, sep = ', '): string {
	const esc = (s: string) => s.replace(/([,+"\\<>;])/g, '\\$1').replace(/^([ #])/, '\\$1').replace(/ $/, '\\ ');
	const groups: string[][] = [];
	rdns.forEach((r, i) => {
		const item = `${r.name}=${esc(r.value)}`;
		if (i > 0 && r.set !== undefined && r.set === rdns[i - 1].set) groups[groups.length - 1].push(item);
		else groups.push([item]);
	});
	const list = groups.map((g) => g.join('+'));
	return (reverse ? list.reverse() : list).join(sep);
}

export const nameAttr = (rdns: RDN[], name: string) => rdns.filter((r) => r.name === name).map((r) => r.value);

// ── GeneralName ──

function ipString(b: Uint8Array): string {
	if (b.length === 4) return [...b].join('.');
	if (b.length === 16) {
		const g: number[] = [];
		for (let i = 0; i < 16; i += 2) g.push((b[i] << 8) | b[i + 1]);
		// RFC 5952: 가장 긴 0 블록(2개 이상)을 :: 로
		let best = -1, bestLen = 1;
		for (let i = 0; i < 8; ) {
			if (g[i] !== 0) { i++; continue; }
			let j = i;
			while (j < 8 && g[j] === 0) j++;
			if (j - i > bestLen) ((best = i), (bestLen = j - i));
			i = j;
		}
		// IPv4 대응 주소(::ffff:a.b.c.d)는 RFC 5952 5절대로 끝을 IPv4 로
		if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return `::ffff:${[...b.subarray(12)].join('.')}`;
		const h = g.map((x) => x.toString(16));
		return best < 0 ? h.join(':') : `${h.slice(0, best).join(':')}::${h.slice(best + bestLen).join(':')}`;
	}
	// 이름 제약의 주소/마스크: 이어진 마스크면 CIDR(192.168.0.0/16), 아니면 주소/마스크
	if (b.length === 8 || b.length === 32) {
		const half = b.length / 2;
		const mask = b.subarray(half);
		const bits = [...mask].map((x) => x.toString(2).padStart(8, '0')).join('');
		const addr = ipString(b.subarray(0, half));
		return /^1*0*$/.test(bits) ? `${addr}/${bits.indexOf('0') < 0 ? bits.length : bits.indexOf('0')}` : `${addr}/${ipString(mask)}`;
	}
	return hex(b);
}

function generalName(n: Node): GeneralName {
	const c = content(n);
	const ascii = () => new TextDecoder().decode(c);
	switch (n.tag) {
		case 1:
			return { type: 'email', value: ascii() };
		case 2:
			return { type: 'DNS', value: ascii() };
		case 6:
			return { type: 'URI', value: ascii() };
		case 7:
			return { type: 'IP', value: ipString(c) };
		case 4:
			return { type: 'DirName', value: nameToString(parseName(kids(n)[0])) };
		case 8:
			return { type: 'RID', value: oid({ ...n, cls: 0, tag: 6 }) };
		case 0: {
			const [o, v] = kids(n);
			const id = oid(o);
			const inner = v && kids(v)[0];
			if (id === '1.3.6.1.4.1.311.20.2.3' && inner) return { type: 'UPN', value: str(inner) };
			return { type: 'other', value: `${OIDS[id] ?? id}: ${inner ? (inner.constructed ? hex(content(inner)) : str(inner)) : ''}` };
		}
		default:
			return { type: 'other', value: hex(c) };
	}
}

// ── 알고리즘 ──

const HASH_BY_OID: Record<string, string> = { '1.3.14.3.2.26': 'SHA-1', '2.16.840.1.101.3.4.2.4': 'SHA-224', '2.16.840.1.101.3.4.2.1': 'SHA-256', '2.16.840.1.101.3.4.2.2': 'SHA-384', '2.16.840.1.101.3.4.2.3': 'SHA-512', '1.2.840.113549.2.5': 'MD5' };
const SIG_HASH: Record<string, string> = {
	'1.2.840.113549.1.1.4': 'MD5', '1.2.840.113549.1.1.5': 'SHA-1', '1.2.840.113549.1.1.14': 'SHA-224', '1.2.840.113549.1.1.11': 'SHA-256', '1.2.840.113549.1.1.12': 'SHA-384', '1.2.840.113549.1.1.13': 'SHA-512',
	'1.2.840.10045.4.1': 'SHA-1', '1.2.840.10045.4.3.1': 'SHA-224', '1.2.840.10045.4.3.2': 'SHA-256', '1.2.840.10045.4.3.3': 'SHA-384', '1.2.840.10045.4.3.4': 'SHA-512',
	'1.2.840.10040.4.3': 'SHA-1', '2.16.840.1.101.3.4.3.2': 'SHA-256'
};

function sigAlg(n: Node): SigAlg {
	const [o, params] = kids(n);
	const id = oid(o);
	const out: SigAlg = { oid: id, name: OIDS[id] ?? id, hash: SIG_HASH[id] ?? null };
	if (id === '1.2.840.113549.1.1.10') {
		// RSASSA-PSS-params: [0] hash, [1] mgf, [2] saltLen, [3] trailer (기본값 SHA-1, MGF1-SHA1, 20)
		const pss = { hash: 'SHA-1', mgfHash: 'SHA-1', saltLen: 20 };
		for (const p of params ? kids(params) : []) {
			if (isCtx(p, 0)) pss.hash = HASH_BY_OID[oid(kids(kids(p)[0])[0])] ?? '?';
			else if (isCtx(p, 1)) {
				const mgf = kids(p)[0];
				const h = kids(mgf)[1];
				if (h) pss.mgfHash = HASH_BY_OID[oid(kids(h)[0])] ?? '?';
			} else if (isCtx(p, 2)) pss.saltLen = int(kids(p)[0]);
		}
		out.pss = pss;
		out.hash = pss.hash;
		out.name = `RSASSA-PSS (${pss.hash}, MGF1-${pss.mgfHash}, salt ${pss.saltLen})`;
	}
	return out;
}

function publicKey(spkiNode: Node): PublicKeyInfo {
	const [algId, keyBits] = kids(spkiNode);
	const [o, params] = kids(algId);
	const algOid = oid(o);
	const keyBytes = bitString(keyBits).bytes;
	const info: PublicKeyInfo = { algorithm: OIDS[algOid] ?? algOid, algOid, bits: null, spki: raw(spkiNode), keyBytes, params };
	try {
		if (algOid === '1.2.840.113549.1.1.1' || algOid === '1.2.840.113549.1.1.10') {
			const [n, e] = kids(parseAll(keyBytes));
			info.bits = bitLength(uintBytes(n));
			info.exponent = bigint(e).toString();
		} else if (algOid === '1.2.840.10045.2.1' && params) {
			const curve = params.tag === 6 ? oid(params) : '명시적 파라미터';
			info.curve = OIDS[curve] ?? curve;
			info.bits = { 'P-256': 256, 'P-384': 384, 'P-521': 521, secp256k1: 256, 'P-192': 192, 'P-224': 224, brainpoolP256r1: 256, brainpoolP384r1: 384, brainpoolP512r1: 512 }[info.curve] ?? null;
		} else if (algOid === '1.3.101.112' || algOid === '1.3.101.110') info.bits = 256;
		else if (algOid === '1.3.101.113') info.bits = 456;
		else if (algOid === '1.3.101.111') info.bits = 448;
		else if (algOid === '1.2.840.10040.4.1' && params) info.bits = bitLength(uintBytes(kids(params)[0]));
	} catch {
		/* 키 내용이 깨져 있어도 나머지는 보여준다 */
	}
	return info;
}

function bitLength(b: Uint8Array) {
	if (!b.length) return 0;
	return (b.length - 1) * 8 + (32 - Math.clz32(b[0]));
}

// ── 확장 ──

const KEY_USAGE = ['디지털 서명', '부인 방지', '키 암호화', '데이터 암호화', '키 합의', '인증서 서명', 'CRL 서명', '암호화만', '복호화만'];

function parseExtension(id: string, v: Uint8Array): ExtValue {
	const n = parseAll(v);
	switch (id) {
		case '2.5.29.17':
		case '2.5.29.18':
			return { kind: 'san', names: kids(n).map(generalName) };
		case '2.5.29.15': {
			const { bytes, unused } = bitString(n);
			const usages: string[] = [];
			const total = bytes.length * 8 - unused;
			for (let i = 0; i < Math.min(total, KEY_USAGE.length); i++) if (bytes[i >> 3] & (0x80 >> (i & 7))) usages.push(KEY_USAGE[i]);
			return { kind: 'keyUsage', usages };
		}
		case '2.5.29.37':
			return { kind: 'eku', usages: kids(n).map((x) => ({ oid: oid(x), name: OIDS[oid(x)] ?? oid(x) })) };
		case '2.5.29.19': {
			let ca = false, pathLen: number | null = null;
			for (const k of kids(n)) {
				if (k.tag === 1) ca = bool(k);
				else if (k.tag === 2) pathLen = int(k);
			}
			return { kind: 'basic', ca, pathLen };
		}
		case '2.5.29.14':
			return { kind: 'keyId', id: hexColon(content(n)) };
		case '2.5.29.35': {
			const out: ExtValue = { kind: 'keyId', id: '' };
			for (const k of kids(n)) {
				if (isCtx(k, 0)) out.id = hexColon(content(k));
				else if (isCtx(k, 1)) out.issuer = kids(k).map(generalName).map((g) => g.value).join('; ');
				else if (isCtx(k, 2)) out.serial = hexColon(content(k));
			}
			return out;
		}
		case '2.5.29.31': {
			const items: { label: string; uri: string }[] = [];
			for (const dp of kids(n))
				for (const f of kids(dp))
					if (isCtx(f, 0))
						for (const fn of kids(f)) if (isCtx(fn, 0)) for (const g of kids(fn)) items.push({ label: 'CRL', uri: generalName(g).value });
			return { kind: 'uris', items };
		}
		case '1.3.6.1.5.5.7.1.1':
			return { kind: 'uris', items: kids(n).map((ad) => ({ label: OIDS[oid(kids(ad)[0])] ?? oid(kids(ad)[0]), uri: generalName(kids(ad)[1]).value })) };
		case '2.5.29.32':
			return {
				kind: 'policies',
				items: kids(n).map((pi) => {
					const [o, quals] = kids(pi);
					const qs = quals ? kids(quals) : [];
					const cps = qs.filter((q) => oid(kids(q)[0]) === '1.3.6.1.5.5.7.2.1').map((q) => str(kids(q)[1]));
					// UserNotice ::= SEQUENCE { noticeRef SEQUENCE { organization, noticeNumbers } OPTIONAL, explicitText OPTIONAL } → "글 — 조직 #1, 2"
					const notices = qs
						.filter((q) => oid(kids(q)[0]) === '1.3.6.1.5.5.7.2.2')
						.map((q) => {
							const un = kids(q)[1];
							const parts: string[] = [];
							for (const k of un ? kids(un) : []) {
								if (k.tag === 16 && k.constructed) {
									const [org, nums] = kids(k);
									parts.push(`${str(org)} #${kids(nums).map((x) => int(x)).join(', ')}`);
								} else parts.push(str(k));
							}
							return parts.reverse().join(' — ');
						});
					return { oid: oid(o), name: OIDS[oid(o)] ?? '', cps, notices };
				})
			};
		case '1.3.6.1.4.1.11129.2.4.2': {
			// OCTET STRING 안에 TLS 형식 SCT 목록: u16 전체 길이, (u16 길이, SCT)…
			const list = content(n);
			const scts: { logId: string; time: Date }[] = [];
			let p = 2;
			while (p + 2 <= list.length) {
				const len = (list[p] << 8) | list[p + 1];
				const sct = list.subarray(p + 2, p + 2 + len);
				if (sct.length >= 41) {
					let ms = 0;
					for (let i = 33; i < 41; i++) ms = ms * 256 + sct[i];
					scts.push({ logId: B64(sct.subarray(1, 33)), time: new Date(ms) });
				}
				p += 2 + len;
			}
			return { kind: 'sct', scts };
		}
		case '1.3.6.1.4.1.11129.2.4.3':
			return { kind: 'flag', text: '사전 인증서 — CT 로그 제출용이라 실제로는 쓰이지 않습니다' };
		case '1.3.6.1.5.5.7.1.24':
			return { kind: 'flag', text: kids(n).some((k) => int(k) === 5) ? 'OCSP Must-Staple (status_request)' : kids(n).map((k) => int(k)).join(', ') };
		case '2.5.29.54':
			return { kind: 'flag', text: `anyPolicy 는 인증서 ${int(n)}개 뒤부터 인정하지 않음 (skipCerts ${int(n)})` };
		case '2.5.29.36': {
			// [0]·[1] IMPLICIT INTEGER
			const parts = kids(n).map((k) => (isCtx(k, 0) ? `명시적 정책 필요: ${int(k)}개 뒤부터 (requireExplicitPolicy ${int(k)})` : `정책 매핑 금지: ${int(k)}개 뒤부터 (inhibitPolicyMapping ${int(k)})`));
			return { kind: 'flag', text: parts.join(' · ') };
		}
		case '2.5.29.30': {
			const permitted: GeneralName[] = [], excluded: GeneralName[] = [];
			for (const k of kids(n)) for (const sub of kids(k)) (isCtx(k, 0) ? permitted : excluded).push(generalName(kids(sub)[0]));
			return { kind: 'nameConstraints', permitted, excluded };
		}
		default:
			return { kind: 'raw' };
	}
}

function parseExtensions(seq: Node | undefined): Extension[] {
	if (!seq) return [];
	return kids(seq).map((e) => {
		const k = kids(e);
		const id = oid(k[0]);
		const critical = k.length === 3 ? bool(k[1]) : false;
		const value = content(k[k.length - 1]);
		let parsed: ExtValue;
		try {
			parsed = parseExtension(id, value);
		} catch {
			parsed = { kind: 'raw' };
		}
		return { oid: id, name: OIDS[id] ?? id, critical, value, parsed };
	});
}

function common(der: Uint8Array, tbsNode: Node, algNode: Node, sigNode: Node) {
	return {
		der,
		tbs: raw(tbsNode),
		sigAlg: sigAlg(algNode),
		signature: bitString(sigNode).bytes,
		fingerprints: { sha1: hexColon(sha1Legacy(der)), sha256: hexColon(sha256(der)) }
	};
}

export function parseCertificate(der: Uint8Array): Certificate {
	const root = parseAll(der);
	const [tbs, alg, sig] = kids(root);
	if (!tbs || !alg || !sig || tbs.tag !== 16) throw new Asn1Error('X.509 인증서 구조가 아닙니다');
	const t = kids(tbs);
	let i = 0;
	let version = 1;
	if (isCtx(t[0], 0)) {
		version = int(kids(t[0])[0]) + 1;
		i = 1;
	}
	const serialNode = t[i++];
	i++; // tbs 안의 signature 알고리즘
	const issuerNode = t[i++];
	const validity = t[i++];
	const subjectNode = t[i++];
	const spkiNode = t[i++];
	const extNode = t.slice(i).find((x) => isCtx(x, 3));
	const pk = publicKey(spkiNode);
	const serialBytes = content(serialNode);
	return {
		kind: 'certificate',
		...common(der, tbs, alg, sig),
		version,
		serial: hexColon(serialBytes),
		serialDec: (serialBytes[0] & 0x80 ? -1n : 1n) * bigint(uintBytes(serialNode)) + '',
		issuer: parseName(issuerNode),
		issuerRaw: raw(issuerNode),
		subject: parseName(subjectNode),
		subjectRaw: raw(subjectNode),
		notBefore: time(kids(validity)[0]),
		notAfter: time(kids(validity)[1]),
		publicKey: pk,
		spkiSha256: B64(sha256(pk.spki)),
		extensions: parseExtensions(extNode && kids(extNode)[0])
	};
}

export function parseCsr(der: Uint8Array): Csr {
	const root = parseAll(der);
	const [info, alg, sig] = kids(root);
	const k = kids(info);
	const subjectNode = k[1];
	const pk = publicKey(k[2]);
	const attrs = k[3] && isCtx(k[3], 0) ? kids(k[3]) : [];
	const attributes: Csr['attributes'] = [];
	let extensions: Extension[] = [];
	for (const a of attrs) {
		const [o, set] = kids(a);
		const id = oid(o);
		if (id === '1.2.840.113549.1.9.14') extensions = parseExtensions(kids(set)[0]);
		else attributes.push({ oid: id, name: OIDS[id] ?? id, value: kids(set).map((v) => (v.constructed ? hex(content(v)) : str(v))).join(', ') });
	}
	return { kind: 'csr', ...common(der, info, alg, sig), subject: parseName(subjectNode), subjectRaw: raw(subjectNode), publicKey: pk, spkiSha256: B64(sha256(pk.spki)), attributes, extensions };
}

/** PKCS#7 SignedData(.p7b)에서 인증서 DER 목록 */
export function certsFromPkcs7(der: Uint8Array): Uint8Array[] {
	const root = parseAll(der);
	const [ct, wrapped] = kids(root);
	if (oid(ct) !== '1.2.840.113549.1.7.2' || !wrapped) throw new Asn1Error('PKCS#7 signedData가 아닙니다');
	const sd = kids(wrapped)[0];
	const certSet = kids(sd).find((x) => isCtx(x, 0));
	return certSet ? kids(certSet).map((c) => raw(c).slice()) : [];
}

// ── 입력 해석 ──

export type Item = { kind: 'certificate'; cert: Certificate } | { kind: 'csr'; csr: Csr } | { kind: 'error'; label: string; error: string };
/** keys: 함께 붙여 넣은 개인 키 (내용은 보여 주지 않고 인증서와 짝인지만 확인한다, 화면이 keystore.ts 로) */
/** textDumps: PEM 없이 openssl x509|req -text 출력만 넣은 것 (글로 적힌 항목만, x509text.ts) */
export type Input = { items: Item[]; notices: string[]; keys?: { label: string; der: Uint8Array; legacyEncrypted?: boolean }[]; textDumps?: TextDump[] };

const b64ToBytes = (s: string) => Uint8Array.from(atob(s.replace(/[^A-Za-z0-9+/=]/g, '')), (c) => c.charCodeAt(0));

function sniffDer(der: Uint8Array, label: string): Item[] {
	try {
		// PKCS#7 ContentInfo는 SEQUENCE { OID, [0] } — 인증서·CSR은 SEQUENCE { SEQUENCE … }
		const root = parseAll(der);
		const first = kids(root)[0];
		if (first?.tag === 6) return certsFromPkcs7(der).map((c, i) => one(c, 'certificate', `${label} #${i + 1}`));
		const tbsFirst = first && kids(first)[0];
		// CSR 정보: INTEGER 버전, 이름, 공개 키, [0] 속성 — 4개. 인증서 TBS는 6개 이상
		if (tbsFirst?.tag === 2 && kids(first).length === 4 && isCtx(kids(first)[3], 0)) return [one(der, 'csr', label)];
		return [one(der, 'certificate', label)];
	} catch (e) {
		return [{ kind: 'error', label, error: (e as Error).message }];
	}
}

function one(der: Uint8Array, kind: 'certificate' | 'csr', label: string): Item {
	try {
		return kind === 'csr' ? { kind: 'csr', csr: parseCsr(der) } : { kind: 'certificate', cert: parseCertificate(der) };
	} catch (e) {
		return { kind: 'error', label, error: `${label}: ${(e as Error).message}` };
	}
}

export function parseInputText(text: string): Input {
	const items: Item[] = [];
	const notices: string[] = [];
	const keys: NonNullable<Input['keys']> = [];
	const re = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g;
	let m: RegExpExecArray | null;
	let found = false;
	while ((m = re.exec(text))) {
		found = true;
		const label = m[1];
		if (/PRIVATE KEY/.test(label)) {
			// 내용은 보이지 않고 인증서와 짝인지만 본다. OpenSSH 형식은 인증서용 키가 아니다. Proc-Type 헤더가 있으면 옛 OpenSSL 암호(DEK-Info)
			if (label === 'OPENSSH PRIVATE KEY') notices.push('OpenSSH 개인 키는 인증서와 짝을 맞추지 않습니다. 키 지문은 SSH 도구(/ssh) 키 탭에서 보세요.');
			else
				try {
					keys.push({ label, der: b64ToBytes(m[2].replace(/^[A-Za-z-]+:.*$/gm, '')), legacyEncrypted: /^Proc-Type:\s*4,ENCRYPTED/m.test(m[2]) || undefined });
				} catch {
					notices.push(`${label}: Base64가 깨져 있습니다`);
				}
			continue;
		}
		let der: Uint8Array;
		try {
			der = b64ToBytes(m[2].replace(/^[A-Za-z-]+:.*$/gm, '')); // Proc-Type 같은 헤더 줄 제거
		} catch {
			items.push({ kind: 'error', label, error: `${label}: Base64가 깨져 있습니다` });
			continue;
		}
		if (label === 'CERTIFICATE' || label === 'TRUSTED CERTIFICATE' || label === 'X509 CERTIFICATE') {
			// TRUSTED CERTIFICATE는 뒤에 신뢰 설정이 붙어 있다 — 첫 DER만
			const d = label === 'TRUSTED CERTIFICATE' ? der.subarray(0, parse(der).end) : der;
			items.push(one(d, 'certificate', label));
		} else if (label === 'CERTIFICATE REQUEST' || label === 'NEW CERTIFICATE REQUEST') items.push(one(der, 'csr', label));
		else if (label === 'PKCS7') items.push(...sniffDer(der, 'PKCS#7'));
		else if (/PUBLIC KEY/.test(label)) notices.push(`${label}는 인증서가 아니라 공개 키만 있어 건너뛰었습니다 (키 생성기 페이지에서 확인할 수 있습니다).`);
		else notices.push(`${label} 블록은 지원하지 않아 건너뛰었습니다.`);
	}
	if (!found) {
		const t = text.trim();
		if (!t) return { items, notices, keys };
		if (PRIVATE_DUMP.test(t) && /^(?:privateExponent|priv):/m.test(t)) {
			notices.push('개인 키를 숫자로 풀어 쓴 출력(openssl rsa·ec·pkey -text)입니다. 이 숫자만으로 키를 다시 만들 수 있으니 남에게 보내지 마세요. 보내야 하면 /mask 에서 가린 뒤에.');
			return { items, notices, keys };
		}
		if (isOpensslText(t)) {
			const textDumps = parseOpensslText(t);
			notices.push(
				'openssl -text 출력이라 글로 적힌 항목만 보여 줍니다. 서명 확인·지문·체인 순서·키 짝 맞추기는 PEM 이 있어야 합니다: -noout 을 빼면(openssl x509 -in cert.pem -text) 출력 끝에 PEM 이 붙습니다.'
			);
			return { items, notices, keys, textDumps };
		}
		if (/^[A-Za-z0-9+/=\s]+$/.test(t) && t.replace(/\s/g, '').length >= 64) items.push(...sniffDer(b64ToBytes(t), 'Base64'));
		else if (/^[0-9a-fA-F:\s]+$/.test(t) && t.replace(/[\s:]/g, '').length >= 64) items.push(...sniffDer(Uint8Array.from(t.replace(/[\s:]/g, '').match(/../g)!.map((h) => parseInt(h, 16))), 'HEX'));
		else notices.push('PEM(-----BEGIN CERTIFICATE-----)이나 Base64를 찾지 못했습니다.');
	}
	return { items, notices, keys };
}

export function parseInputFile(bytes: Uint8Array, name: string): Input {
	// 텍스트(PEM)인지 확인
	const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
	if (head.includes('-----BEGIN') || /^[A-Za-z0-9+/=\s]+$/.test(head)) return parseInputText(new TextDecoder().decode(bytes));
	if (/\.(p12|pfx)$/i.test(name)) return { items: [], notices: ['PKCS#12(.p12/.pfx)는 비밀번호로 암호화되어 있어 여기서는 열지 않습니다. 키스토어 도구(/keystore)에서 비밀번호로 열면 인증서와 만료일을 볼 수 있습니다.'] };
	return { items: sniffDer(bytes, name), notices: [] };
}

export function toPem(der: Uint8Array, label = 'CERTIFICATE') {
	return `-----BEGIN ${label}-----\n${B64(der).match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----\n`;
}

// ── 서명 검증 ──

const HASHES: Record<string, (b: Uint8Array) => Uint8Array> = { 'SHA-1': sha1Legacy, 'SHA-224': sha224, 'SHA-256': sha256, 'SHA-384': sha384, 'SHA-512': sha512, MD5: md5 };
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

function rsaKey(pk: PublicKeyInfo) {
	const [n, e] = kids(parseAll(pk.keyBytes));
	return { n: bigint(n), e: bigint(e) };
}

function rsaPkcs1Verify(pk: PublicKeyInfo, hash: string, msg: Uint8Array, sig: Uint8Array) {
	const H = HASHES[hash];
	if (!H || !(hash in R.DIGEST_INFO)) return false;
	const { n, e } = rsaKey(pk);
	return R.pkcs1Verify(n, e, hash as R.HashName, H(msg), sig);
}

function rsaPssVerify(pk: PublicKeyInfo, pss: { hash: string; mgfHash: string; saltLen: number }, msg: Uint8Array, sig: Uint8Array) {
	const H = HASHES[pss.hash],
		MH = HASHES[pss.mgfHash];
	if (!H || !MH) return false;
	const { n, e } = rsaKey(pk);
	return R.pssVerify(n, e, H, H(msg), sig, pss.saltLen, MH);
}

export type Verify = { ok: boolean | null; reason?: string };

/** issuerKey로 tbs 서명 검증. 지원하지 않는 알고리즘은 ok: null */
export function verifySignature(item: Certificate | Csr, issuerKey: PublicKeyInfo): Verify {
	const { sigAlg: alg, tbs, signature } = item;
	try {
		const k = issuerKey.algorithm;
		if (alg.pss) return k === 'RSA' || k === 'RSASSA-PSS' ? { ok: rsaPssVerify(issuerKey, alg.pss, tbs, signature) } : { ok: false, reason: '서명 알고리즘과 키 종류가 다릅니다' };
		if (/RSAEncryption$/.test(alg.name)) {
			if (k !== 'RSA') return { ok: false, reason: '서명 알고리즘과 키 종류가 다릅니다' };
			return { ok: rsaPkcs1Verify(issuerKey, alg.hash!, tbs, signature) };
		}
		const mismatch = { ok: false, reason: '서명 알고리즘과 키 종류가 다릅니다' };
		if (alg.name.startsWith('ecdsa-with-')) {
			if (issuerKey.algOid !== '1.2.840.10045.2.1') return mismatch;
			const curve = { 'P-256': p256, 'P-384': p384, 'P-521': p521, secp256k1 }[issuerKey.curve ?? ''];
			if (!curve) return { ok: null, reason: `${issuerKey.curve ?? k} 곡선 검증은 지원하지 않습니다` };
			const digest = HASHES[alg.hash!](tbs);
			return { ok: curve.verify(signature, digest, issuerKey.keyBytes, { prehash: false, format: 'der', lowS: false }) };
		}
		if (alg.oid === '1.3.101.112' || alg.oid === '1.3.101.113') {
			if (issuerKey.algOid !== alg.oid) return mismatch;
			return { ok: (alg.oid === '1.3.101.112' ? ed25519 : ed448).verify(signature, tbs, issuerKey.keyBytes) };
		}
		const mldsa = { '2.16.840.1.101.3.4.3.17': ml_dsa44, '2.16.840.1.101.3.4.3.18': ml_dsa65, '2.16.840.1.101.3.4.3.19': ml_dsa87 }[alg.oid];
		if (mldsa) return issuerKey.algOid !== alg.oid ? mismatch : { ok: mldsa.verify(signature, tbs, issuerKey.keyBytes) };
		return { ok: null, reason: `${alg.name} 서명 검증은 지원하지 않습니다` };
	} catch (e) {
		return { ok: false, reason: (e as Error).message };
	}
}

// ── 분석 ──

export const ext = <K extends ExtValue['kind']>(c: Certificate | Csr, id: string) => c.extensions.find((e) => e.oid === id)?.parsed as Extract<ExtValue, { kind: K }> | undefined;
export const isSelfIssued = (c: Certificate) => eq(c.subjectRaw, c.issuerRaw);
export const isCA = (c: Certificate) => ext<'basic'>(c, '2.5.29.19')?.ca === true;

export function sanNames(c: Certificate | Csr) {
	return ext<'san'>(c, '2.5.29.17')?.names ?? [];
}

/** 호스트 이름이 인증서와 맞는지 (RFC 6125: 와일드카드는 맨 왼쪽 한 라벨만) */
export function matchHost(c: Certificate, host: string): { ok: boolean; by?: string } {
	const h = host.trim().toLowerCase().replace(/\.$/, '');
	if (!h) return { ok: false };
	const names = sanNames(c);
	const ipLike = /^[\d.]+$/.test(h) || h.includes(':');
	for (const n of names) {
		if (ipLike && n.type === 'IP' && n.value === h) return { ok: true, by: n.value };
		if (!ipLike && n.type === 'DNS') {
			const p = n.value.toLowerCase().replace(/\.$/, '');
			if (p === h) return { ok: true, by: n.value };
			if (p.startsWith('*.') && h.split('.').length === p.split('.').length && h.endsWith(p.slice(1)) && !h.slice(0, -p.length + 1).includes('.')) return { ok: true, by: n.value };
		}
	}
	// SAN이 없을 때만 CN을 본다 (브라우저는 CN을 무시)
	if (!names.some((n) => n.type === 'DNS' || n.type === 'IP')) {
		const cn = nameAttr(c.subject, 'CN')[0]?.toLowerCase();
		if (cn === h) return { ok: true, by: `CN=${cn} (SAN 없음 — 브라우저는 거부)` };
	}
	return { ok: false };
}

export type ChainLink = { index: number; issuerIndex: number | null; verify: Verify | null; selfSigned: boolean };

/** 입력된 인증서들 사이의 발급 관계와 서명을 확인 */
export function analyzeChain(certs: Certificate[]): { links: ChainLink[]; order: number[]; ordered: boolean } {
	const links: ChainLink[] = certs.map((c, i) => {
		const self = isSelfIssued(c);
		const aki = ext<'keyId'>(c, '2.5.29.35')?.id;
		let issuerIndex: number | null = null;
		let verify: Verify | null = null;
		const candidates = certs.map((_, j) => j).filter((j) => (j !== i || self) && eq(certs[j].subjectRaw, c.issuerRaw));
		// SKI가 AKI와 맞는 후보 먼저
		candidates.sort((a, b) => Number(ext<'keyId'>(certs[b], '2.5.29.14')?.id === aki) - Number(ext<'keyId'>(certs[a], '2.5.29.14')?.id === aki));
		for (const j of candidates) {
			const v = verifySignature(c, certs[j].publicKey);
			if (v.ok !== false || issuerIndex === null) {
				issuerIndex = j;
				verify = v;
			}
			if (v.ok) break;
		}
		return { index: i, issuerIndex, verify, selfSigned: self && issuerIndex === i && verify?.ok === true };
	});
	// 말단부터 위로: 누구의 발급자도 아닌 인증서가 시작점
	const issuers = new Set(links.filter((l) => l.issuerIndex !== null && l.issuerIndex !== l.index).map((l) => l.issuerIndex));
	const leaf = links.find((l) => !issuers.has(l.index))?.index ?? 0;
	const order: number[] = [];
	for (let cur: number | null = leaf; cur !== null && !order.includes(cur); cur = links[cur].issuerIndex === cur ? null : links[cur].issuerIndex) order.push(cur);
	for (let i = 0; i < certs.length; i++) if (!order.includes(i)) order.push(i);
	return { links, order, ordered: order.every((v, i) => v === i) };
}
