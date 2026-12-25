import { it } from 'vitest';
// openssl -text 출력 읽기(x509text.ts)를 지금 만든 출력으로: tests/fixtures/x509text/make.sh 를 임시 폴더에서 다시 돌려 (새 키·새 날짜)
// OpenSSL 3·1.1·LibreSSL 의 인증서·CSR 을 DER 로 읽은 값과 맞추고, 고정 자료에 없는 것도 만든다:
// 확장이 많은 인증서(AIA·CRL·정책·이름 제약·OCSP must-staple), P-384·RSA 4096·secp256k1 키, 20바이트 일련번호
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseOpensslText, keyName } from '../../src/lib/x509text.ts';
import { parseInputText, nameToString, sanNames, ext } from '../../src/lib/x509.ts';
import { findAll } from '../../src/lib/redact.ts';

function compare(text, pem, where) {
	const [d] = parseOpensslText(text);
	assert.ok(d, where);
	const item = parseInputText(pem).items[0];
	const c = item.kind === 'certificate' ? item.cert : item.csr;
	assert.equal(d.subject, nameToString(c.subject), where);
	assert.equal(keyName(d.keyAlg), c.publicKey.algorithm, where);
	assert.equal(d.keyBits, c.publicKey.bits, where);
	assert.equal(d.sigAlg.toLowerCase(), c.sigAlg.name.toLowerCase(), where);
	assert.deepEqual(d.sans.map((s) => `${s.type}:${s.value}`), sanNames(c).map((s) => `${s.type}:${s.value}`), where);
	assert.equal(d.ca, ext(c, '2.5.29.19')?.ca ?? null, where);
	assert.equal(d.extensions.length, c.extensions.length, where);
	if (c.kind === 'certificate') {
		assert.equal(d.serial, c.serial.replace(/:/g, '').toLowerCase().replace(/^0+(?=.)/, ''), where);
		assert.equal(d.issuer, nameToString(c.issuer), where);
		assert.equal(d.notAfter.toISOString(), c.notAfter.toISOString(), where);
	}
	return d;
}

it('make.sh 를 새로 돌린 세 도구의 출력: 글에서 읽은 값 = DER 로 읽은 값, 개인 키 숫자 출력은 통째로 가림', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-x509text-'));
	try {
		fs.copyFileSync(new URL('../fixtures/x509text/make.sh', import.meta.url), path.join(w, 'make.sh'));
		execFileSync('sh', [path.join(w, 'make.sh')], { stdio: ['ignore', 'pipe', 'pipe'] });
		let n = 0;
		for (const tool of ['openssl3', 'openssl11', 'libressl'])
			for (const f of fs.readdirSync(path.join(w, tool))) {
				const p = (x) => fs.readFileSync(path.join(w, tool, x), 'utf8');
				if (f.endsWith('.pem')) (compare(p(f.replace(/\.pem$/, '.txt')), p(f), `${tool}/${f}`), n++);
				else if (f.startsWith('key-')) {
					const hits = findAll(p(f), { kinds: new Set(['privkey']), custom: [], keepDomains: [] });
					assert.deepEqual(hits.map((h) => [h.start, h.end]), [[0, p(f).trimEnd().length]], `${tool}/${f}`);
				}
			}
		assert.equal(n, 14);
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
});

it('고정 자료에 없는 것 (OpenSSL 3.5): 확장 많은 인증서, P-384·RSA 4096·secp256k1, 긴 일련번호', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-x509text2-'));
	try {
		fs.writeFileSync(
			path.join(w, 'ext.cnf'),
			`[many]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign,digitalSignature
extendedKeyUsage = serverAuth,codeSigning,emailProtection,timeStamping,OCSPSigning
subjectAltName = DNS:a.test.example,DNS:b.test.example,DNS:c.test.example,IP:0:0:0:0:0:0:0:1,IP:fe80::1:2,email:a@test.example
authorityInfoAccess = OCSP;URI:http://ocsp.test.example,caIssuers;URI:http://ca.test.example/ca.crt
crlDistributionPoints = URI:http://crl.test.example/ca.crl
certificatePolicies = 2.23.140.1.2.1,1.3.6.1.4.1.99999.1
nameConstraints = critical,permitted;DNS:.test.example,excluded;IP:192.0.2.0/255.255.255.0
tlsfeature = status_request
subjectKeyIdentifier = hash
[req]
distinguished_name = dn
[dn]
`
		);
		const out = execFileSync(
			'docker',
			[
				'run', '--rm', '-v', `${w}:/w`, '-w', '/w', 'alpine:3.22', 'sh', '-ec',
				`apk add -q openssl >/dev/null
openssl ecparam -name secp384r1 -genkey -noout -out p384.key
openssl req -new -x509 -key p384.key -out many.pem -days 400 -subj "/C=KR/O=Many Ext/OU=A+OU=B/CN=many.test.example/serialNumber=1234" -config ext.cnf -extensions many -sha512
openssl genrsa -out r4096.key 4096 2>/dev/null
openssl req -new -x509 -key r4096.key -out rsa4096.pem -days 10 -subj "/CN=rsa4096.test.example" -config ext.cnf -sha1
openssl ecparam -name secp256k1 -genkey -noout -out k1.key
openssl req -new -x509 -key k1.key -out k1.pem -days 10 -subj "/CN=k1.test.example" -config ext.cnf
for n in many rsa4096 k1; do openssl x509 -in $n.pem -text -noout > $n.txt; done
chown -R ${process.getuid()}:${process.getgid()} /w; echo ok`
			],
			{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
		);
		assert.match(out, /ok/);
		const p = (x) => fs.readFileSync(path.join(w, x), 'utf8');
		const many = compare(p('many.txt'), p('many.pem'), 'many');
		assert.equal(many.extKeyUsage.length, 5);
		assert.equal(many.curve, 'P-384');
		assert.match(many.subject, /OU=A\+OU=B|OU=B\+OU=A/);
		assert.ok(many.extensions.some((e) => /Authority Information Access/.test(e.name) && /ocsp\.test\.example/.test(e.value)));
		assert.ok(many.extensions.some((e) => /Name Constraints/.test(e.name) && e.critical));
		assert.match(many.serial, /^[0-9a-f]{30,40}$/);
		const r = compare(p('rsa4096.txt'), p('rsa4096.pem'), 'rsa4096');
		assert.deepEqual([r.keyBits, r.sigAlg], [4096, 'sha1WithRSAEncryption']);
		const k1 = compare(p('k1.txt'), p('k1.pem'), 'k1');
		assert.equal(k1.curve, 'secp256k1');
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
});
