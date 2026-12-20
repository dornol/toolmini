// x509.ts 해석을 Python cryptography 결과(ref.py 가 쓴 ref.json)와 비교한다. 단위 시험(저장본)과 Docker 시험(새로 만든 인증서)이 함께 쓴다
import fs from 'node:fs';
import path from 'node:path';
import * as X from '../../../../src/lib/x509.ts';

const KU = ['digital_signature', 'content_commitment', 'key_encipherment', 'data_encipherment', 'key_agreement', 'key_cert_sign', 'crl_sign', 'encipher_only', 'decipher_only'];
const KU_KO = ['디지털 서명', '부인 방지', '키 암호화', '데이터 암호화', '키 합의', '인증서 서명', 'CRL 서명', '암호화만', '복호화만'];
export const groups = (rdns) => {
	const out = [];
	rdns.forEach((r, i) => (i > 0 && r.set === rdns[i - 1].set ? out[out.length - 1].push([r.oid, r.value]) : out.push([[r.oid, r.value]])));
	return out;
};
// cryptography 의 rfc4514_string 은 짧은 이름이 없는 속성을 OID 로 쓴다
export const ourName = (s) => s.replace(/(^|,|\+)1\.2\.840\.113549\.1\.9\.1=/g, '$1emailAddress=').replace(/(^|,|\+)2\.5\.4\.5=/g, '$1serialNumber=');
const gn = (g) => {
	if (g[0] === 'DirName') return { type: 'DirName', value: X.nameToString(g[1].flatMap((set, i) => set.map(([oid, value]) => ({ oid, name: X.OIDS[oid] ?? oid, value, set: i })))) };
	if (g[0] === 'other') return g[1] === '1.3.6.1.4.1.311.20.2.3' ? { type: 'UPN', value: g[2] } : { type: 'other', value: `${X.OIDS[g[1]] ?? g[1]}: ${g[2]}` };
	return { type: g[0], value: g[1] };
};

export function ext(e) {
	const v = e.value;
	switch (e.oid) {
		case '2.5.29.17':
		case '2.5.29.18':
			return { kind: 'san', names: v.map(gn) };
		case '2.5.29.15':
			return { kind: 'keyUsage', usages: v.map((k) => KU_KO[KU.indexOf(k)]) };
		case '2.5.29.37':
			return v;
		case '2.5.29.19':
			return { kind: 'basic', ca: v.ca, pathLen: v.pathLen };
		case '2.5.29.14':
			return { kind: 'keyId', id: v };
		case '2.5.29.35':
			return { id: v.id, issuer: v.issuer.length ? v.issuer.map((g) => gn(g).value).join('; ') : undefined, serial: v.serial == null ? undefined : BigInt(v.serial).toString(16).toUpperCase().padStart(2, '0') };
		case '2.5.29.31':
			return v.flat().map((g) => g[1]);
		case '1.3.6.1.5.5.7.1.1':
			return v.map(([o, g]) => [o, g[1]]);
		case '2.5.29.32':
			return v.map((p) => ({ oid: p.oid, cps: p.cps, notices: p.notices.map((n) => [n.text, n.org && `${n.org} #${n.numbers.join(', ')}`].filter(Boolean).join(' — ')) }));
		case '1.3.6.1.5.5.7.1.24':
			return v;
		case '2.5.29.30':
			return { kind: 'nameConstraints', permitted: v.permitted.map(gn), excluded: v.excluded.map(gn) };
		case '2.5.29.54':
			return v;
		case '2.5.29.36':
			return [v.requireExplicitPolicy, v.inhibitPolicyMapping];
		default:
			return 'raw';
	}
}
export function ours(e) {
	const p = e.parsed;
	switch (e.oid) {
		case '2.5.29.37':
			return p.usages.map((u) => u.oid);
		case '2.5.29.35':
			return { id: p.id, issuer: p.issuer, serial: p.serial?.replace(/:/g, '') };
		case '2.5.29.31':
			return p.items.map((u) => u.uri);
		case '1.3.6.1.5.5.7.1.1':
			return p.items.map((u) => [{ OCSP: '1.3.6.1.5.5.7.48.1' }[u.label] ?? '1.3.6.1.5.5.7.48.2', u.uri]);
		case '2.5.29.32':
			return p.items.map((i) => ({ oid: i.oid, cps: i.cps, notices: i.notices }));
		case '1.3.6.1.5.5.7.1.24':
			return p.text.includes('status_request') ? [5] : p.text;
		case '2.5.29.54':
			return Number(/skipCerts (\d+)/.exec(p.text)?.[1]);
		case '2.5.29.36':
			return [Number(/requireExplicitPolicy (\d+)/.exec(p.text)?.[1] ?? NaN), Number(/inhibitPolicyMapping (\d+)/.exec(p.text)?.[1] ?? NaN)];
		default:
			return p.kind === 'raw' ? 'raw' : p;
	}
}


/** 폴더의 *.pem 과 ref.json 을 비교해 다른 점 목록을 돌려준다 */
export function compareDir(dir) {
	const ref = JSON.parse(fs.readFileSync(path.join(dir, 'ref.json'), 'utf8'));
	const diff = [];
	const eq = (what, a, b) => JSON.stringify(a) !== JSON.stringify(b) && diff.push(`${what}: 우리 ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
	for (const [f, r] of Object.entries(ref)) {
		const it = X.parseInputText(fs.readFileSync(path.join(dir, f), 'utf8')).items[0];
		const c = it.kind === 'certificate' ? it.cert : it.csr;
		eq(`${f} subject`, groups(c.subject), r.subject);
		eq(`${f} subject 문자열`, X.nameToString(c.subject, true, ','), ourName(r.subject4514));
		eq(`${f} sigAlg`, c.sigAlg.oid, r.sigAlg);
		eq(`${f} key`, c.publicKey.algorithm, r.key.type);
		if (r.key.bits) eq(`${f} bits`, c.publicKey.bits, r.key.bits);
		if (r.key.curve) eq(`${f} curve`, { 'P-256': 'secp256r1', 'P-384': 'secp384r1' }[c.publicKey.curve], r.key.curve);
		eq(`${f} spki`, c.spkiSha256, r.spkiSha256);
		if (r.kind === 'csr') eq(`${f} attributes`, c.attributes.map((a) => [a.oid, a.value]), r.attributes);
		else {
			eq(`${f} version`, c.version, r.version);
			eq(`${f} serial`, c.serialDec, r.serial);
			eq(`${f} notBefore`, c.notBefore.getTime(), Date.parse(r.notBefore));
			eq(`${f} notAfter`, c.notAfter.getTime(), Date.parse(r.notAfter));
			eq(`${f} issuer`, groups(c.issuer), r.issuer);
			eq(`${f} sha1`, c.fingerprints.sha1, r.sha1);
			eq(`${f} sha256`, c.fingerprints.sha256, r.sha256);
		}
		eq(`${f} 확장 목록`, c.extensions.map((e) => [e.oid, e.critical]), r.extensions.map((e) => [e.oid, e.critical]));
		r.extensions.forEach((e, i) => c.extensions[i] && eq(`${f} ${e.oid}`, ours(c.extensions[i]), ext(e)));
	}
	return { files: Object.keys(ref), diff };
}
