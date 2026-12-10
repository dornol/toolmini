import { it } from 'vitest';
// keystore.ts · legacy-ciphers.ts 단위 테스트. 기준값은 keytool(17·21·25)·OpenSSL 이 만든 실제 파일 (../ks)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as K from '../../src/lib/keystore.ts';
import * as L from '../../src/lib/legacy-ciphers.ts';
import { parseCertificate } from '../../src/lib/x509.ts';
const D = new URL('../fixtures/keystore/', import.meta.url).pathname;
const bytes = (f) => new Uint8Array(fs.readFileSync(D + f));
const text = (f) => fs.readFileSync(D + f, 'utf8');
const load = (f, pw = 'changeit') => K.load(bytes(f), pw);
const t = (name, fn) => it(name, fn);
const h = (s) => Uint8Array.from(Buffer.from(s, 'hex'));
const x = (b) => Buffer.from(b).toString('hex');
const fp = (der) => parseCertificate(der).fingerprints.sha256;

t('DES·RC2 표준 벡터, 3DES·RC2 는 OpenSSL 과 같은 암호문', () => {
	assert.equal(x(L.desEcbBlock(h('133457799BBCDFF1'), h('0123456789ABCDEF'))), '85e813540f0ab405');
	for (const [k, b, p, c] of [['0000000000000000', 63, '0000000000000000', 'ebb773f993278eff'], ['ffffffffffffffff', 64, 'ffffffffffffffff', '278b27e42e2f0d49'], ['88', 64, '0000000000000000', '61a8a244adacccf0'], ['88bca90e90875a7f0f79c384627bafb2', 128, '0000000000000000', '2269552ab0f85ca6']])
		assert.equal(x(L.rc2EcbBlock(h(k), b, h(p))), c);
	const key = h('0123456789abcdeffedcba987654321089abcdef01234567'), iv = h('1122334455667788'), msg = Buffer.from('키스토어 테스트 123');
	const ossl = (alg, k) => execFileSync('openssl', ['enc', alg, '-K', x(k), '-iv', x(iv), '-provider', 'legacy', '-provider', 'default'], { input: msg }).toString('hex');
	assert.equal(x(L.des3CbcEncrypt(key, iv, msg)), ossl('-des-ede3-cbc', key));
	assert.equal(x(L.rc2CbcEncrypt(h('0102030405'), 40, iv, msg)), ossl('-rc2-40-cbc', h('0102030405')));
	assert.equal(Buffer.from(L.des3CbcDecrypt(key, iv, L.des3CbcEncrypt(key, iv, msg))).toString(), msg.toString());
	assert.throws(() => L.des3CbcDecrypt(h('00'.repeat(24)), iv, L.des3CbcEncrypt(key, iv, msg)), L.BadDecrypt);
});

t('keytool 17·21·25 가 만든 JKS·JCEKS·PKCS12: 별칭·종류·SHA-256 지문이 keytool -list 와 같음', () => {
	let checked = 0;
	for (const v of ['j17', 'j21', 'j25']) {
		const exp = [...new Set(text(`${v}-expected.txt`).trim().split('\n'))].map((l) => l.split(' '));
		const files = [...new Set(exp.map((e) => e[0]))];
		for (const f of files) {
			const ks = load(f);
			assert.equal(ks.integrity, f.includes('nopass') ? 'none' : 'ok', f);
			for (const e of ks.entries) if (e.kind !== 'cert') K.tryUnseal(e, 'hmacpass');
			const got = ks.entries.map((e) => {
				const type = e.kind === 'key' ? 'PrivateKeyEntry' : e.kind === 'cert' ? 'trustedCertEntry' : 'SecretKeyEntry';
				const der = e.kind === 'key' ? e.chain[0] : e.kind === 'cert' ? e.cert : null;
				return [f, e.alias, type, der ? fp(der) : '-'].join(' ');
			});
			const want = exp.filter((e) => e[0] === f).map((e) => e.join(' '));
			assert.deepEqual(got.sort(), want.sort(), f);
			for (const e of ks.entries) if (e.kind === 'key' && !f.includes('keypass')) assert.equal(K.keyMatchesCert(e.key, parseCertificate(e.chain[0])), true, `${f} ${e.alias}`);
			checked++;
		}
	}
	assert.ok(checked >= 19, String(checked));
});

t('형식 정보: 최신·옛 PKCS12 암호화 방식과 반복 횟수', () => {
	assert.ok(load('j21-pkcs12.ks').details.some((d) => d.includes('PBES2 (PBKDF2-HmacSHA256, AES-256-CBC) (반복 10,000)')));
	const leg = load('j21-pkcs12-legacy.ks').details.join(' | ');
	assert.match(leg, /HmacSHA1 \(반복 100,000\)/);
	assert.match(leg, /PBEWithSHA1AndRC2_40/);
	assert.match(leg, /PBEWithSHA1AndDESede/);
	assert.match(load('j21-jks.ks').details.join(), /JKS v2/);
});

t('OpenSSL PKCS12: 최신·legacy·암호화 없음·한글 비밀번호·Ed25519·P-384·PBMAC1·사슬(BER)', () => {
	const want = fp(K.pemBlocks(text('o-cert.pem'))[0].der);
	for (const f of ['o-modern.p12', 'o-legacy.p12', 'o-plain.p12', 'o-pbmac1.p12']) {
		const ks = load(f);
		assert.equal(ks.entries.length, 1, f);
		assert.equal(fp(ks.entries[0].chain[0]), want, f);
		assert.equal(K.keyInfo(ks.entries[0].key).bits, 2048);
	}
	assert.match(load('o-pbmac1.p12').details.join(), /PBMAC1 HmacSHA256/);
	assert.equal(load('o-plain.p12').integrity, 'none');
	const ec = load('o-ec-korpw.p12', '한글 pw!').entries[0];
	assert.deepEqual([K.keyInfo(ec.key).algorithm, K.keyInfo(ec.key).curve], ['EC', 'P-384']);
	assert.equal(K.keyInfo(load('o-ed.p12').entries[0].key).algorithm, 'Ed25519');
	assert.equal(K.keyMatchesCert(load('o-ed.p12').entries[0].key, parseCertificate(load('o-ed.p12').entries[0].chain[0])), true);
	const ch = load('o-chain.p12');
	assert.equal(ch.entries.length, 1);
	assert.deepEqual(ch.entries[0].chain.map((c) => parseCertificate(c).subject.at(-1).value), ['chain.example', 'Test Intermediate']);
});

t('비밀번호: 틀리면 BadPassword, 없으면 인증서만, JKS 키 비밀번호 따로 풀기', () => {
	for (const f of ['j21-jks.ks', 'j21-jceks.ks', 'j21-pkcs12.ks', 'o-legacy.p12', 'o-pbmac1.p12']) assert.throws(() => load(f, 'wrong-pw'), K.BadPassword, f);
	const j = load('j21-jks.ks', '');
	assert.equal(j.integrity, 'unchecked');
	assert.deepEqual(j.entries.map((e) => (e.kind === 'key' ? (e.key ? 'key' : 'sealed') : e.kind)).sort(), ['cert', 'sealed', 'sealed']);
	assert.equal(K.tryUnseal(j.entries.find((e) => e.kind === 'key'), 'changeit'), true);
	const p = load('j21-pkcs12.ks', '');
	assert.equal(p.integrity, 'unchecked');
	assert.ok(p.notes.some((n) => n.includes('인증서가 암호화')));
	const kp = load('j21-jks-keypass.ks');
	assert.equal(kp.entries[0].key, null);
	assert.equal(K.tryUnseal(kp.entries[0], 'changeit'), false);
	assert.equal(K.tryUnseal(kp.entries[0], 'keypass1'), true);
	assert.equal(K.keyMatchesCert(kp.entries[0].key, parseCertificate(kp.entries[0].chain[0])), true);
});

t('JCEKS 비밀 키: AES·HMAC(키 비밀번호 다름)·importpass 값', () => {
	const ks = load('j21-jceks-secret.ks');
	const by = Object.fromEntries(ks.entries.map((e) => [e.alias, e]));
	assert.equal(by['aes-key'].algorithm, 'AES');
	assert.equal(by['aes-key'].key.length, 16);
	assert.equal(new TextDecoder().decode(by['db.password'].key), 'db-p@ss-123');
	assert.match(by['db.password'].algorithm, /^PBE/);
	assert.equal(by['hmac-key'].key, null);
	assert.equal(K.tryUnseal(by['hmac-key'], 'x'), false);
	assert.equal(K.tryUnseal(by['hmac-key'], 'hmacpass'), true);
	assert.deepEqual([by['hmac-key'].algorithm, by['hmac-key'].key.length], ['HmacSHA256', 32]);
	// PKCS12 비밀 키
	const s = load('j21-pkcs12.ks').entries.find((e) => e.kind === 'secret');
	assert.deepEqual([s.alias, s.algorithm, s.key.length], ['aes-secret', 'AES', 32]);
});

t('지원하지 않는 형식·깨진 파일은 KeystoreError', () => {
	assert.throws(() => K.load(Uint8Array.from([0, 0, 0, 2, 1, 2, 3]), 'x'), /BKS/);
	assert.throws(() => K.load(new TextEncoder().encode('-----BEGIN CERTIFICATE-----\nAA\n-----END CERTIFICATE-----'), 'x'), /PEM 파일/);
	assert.throws(() => K.load(Uint8Array.from([1, 2, 3]), 'x'), K.KeystoreError);
	const j = bytes('j21-jks.ks');
	assert.throws(() => K.load(j.subarray(0, 100), 'changeit'), K.KeystoreError);
	const bad = Uint8Array.from(j);
	bad[200] ^= 1;
	assert.throws(() => K.load(bad, 'changeit'), K.BadPassword);
	const p = bytes('o-modern.p12');
	assert.throws(() => K.load(p.subarray(0, p.length - 30), 'changeit'), K.KeystoreError);
});

t('PEM 키: PKCS#8·PKCS#1·SEC1·암호화된 PKCS#8, 사슬 순서 맞추기', () => {
	const leaf = K.pemBlocks(text('leaf.crt'))[0].der, int = K.pemBlocks(text('int.crt'))[0].der, ca = K.pemBlocks(text('ca.crt'))[0].der;
	const leafCert = parseCertificate(leaf);
	const p8 = K.toPkcs8(K.pemBlocks(text('leaf.key'))[0]);
	const sec1 = K.toPkcs8(K.pemBlocks(text('leaf-sec1.key'))[0]);
	const enc = K.toPkcs8(K.pemBlocks(text('leaf-enc.key'))[0], 'keypw123');
	for (const k of [p8, sec1, enc]) assert.equal(K.keyMatchesCert(k, leafCert), true);
	assert.throws(() => K.toPkcs8(K.pemBlocks(text('leaf-enc.key'))[0], 'nope'), K.BadPassword);
	assert.throws(() => K.toPkcs8(K.pemBlocks(text('leaf-enc.key'))[0]), K.BadPassword);
	const rsa1 = K.toPkcs8(K.pemBlocks(text('int-pkcs1.key'))[0]);
	assert.equal(K.keyMatchesCert(rsa1, parseCertificate(int)), true);
	assert.equal(K.keyMatchesCert(rsa1, leafCert), false);
	const ordered = K.orderChain([ca, leaf, int], p8);
	assert.deepEqual(ordered.map((c) => parseCertificate(c).subject.at(-1).value), ['chain.example', 'Test Intermediate', 'Test Root CA']);
	assert.deepEqual(K.orderChain([int, ca, leaf]).map((c) => parseCertificate(c).subject.at(-1).value), ['chain.example', 'Test Intermediate', 'Test Root CA']);
	assert.throws(() => K.toPkcs8(K.pemBlocks(text('leaf.crt'))[0]), /개인키가 아닙니다/);
});

t('저장 → 다시 읽기: 4형식, 항목·지문·키·비밀 키 값 보존', async () => {
	const src = load('j21-pkcs12.ks');
	const certsOnly = src.entries.filter((e) => e.kind === 'cert');
	const noSecret = src.entries.filter((e) => e.kind !== 'secret');
	const cases = [['pkcs12', src.entries, 'newpass1'], ['pkcs12-legacy', src.entries, 'newpass1'], ['jks', noSecret, 'newpass1'], ['pkcs12-nopass', certsOnly, '']];
	for (const [format, entries, pw] of cases) {
		const out = K.save(entries, { format, password: pw });
		const back = K.load(out, pw);
		const sig = (list) => list.map((e) => `${e.alias.toLowerCase()}|${e.kind}|${e.kind === 'key' ? fp(e.chain[0]) + x(e.key) : e.kind === 'cert' ? fp(e.cert) : e.algorithm + x(e.key)}`).sort();
		assert.deepEqual(sig(back.entries), sig(entries), format);
		assert.equal(back.integrity, format === 'pkcs12-nopass' ? 'none' : 'ok', format);
		assert.equal(back.format, format === 'jks' ? 'jks' : 'pkcs12');
	}
	// JKS 날짜는 보존, 별칭은 소문자로 (keytool 과 같이)
	const j = K.load(K.save([{ ...noSecret[0], alias: 'MyAlias' }], { format: 'jks', password: 'newpass1' }), 'newpass1');
	assert.equal(j.entries[0].alias, 'myalias');
});

t('저장 거부: 풀지 못한 키·비밀번호 짧음·별칭 겹침·JKS 비밀 키·비밀번호 없는 PKCS12 에 키', () => {
	const kp = load('j21-jks-keypass.ks');
	assert.throws(() => K.save(kp.entries, { format: 'pkcs12', password: 'newpass1' }), /풀지 못한 키/);
	const src = load('j21-pkcs12.ks').entries;
	assert.throws(() => K.save(src, { format: 'pkcs12', password: '12345' }), /6자 이상/);
	assert.throws(() => K.save(src, { format: 'pkcs12', password: '' }), /비밀번호를 넣으세요/);
	assert.throws(() => K.save([src[0], { ...src[1], alias: src[0].alias.toUpperCase() }], { format: 'pkcs12', password: 'newpass1' }), /별칭이 겹칩니다/);
	assert.throws(() => K.save(src, { format: 'jks', password: 'newpass1' }), /비밀 키/);
	assert.throws(() => K.save(src, { format: 'pkcs12-nopass', password: '' }), /인증서만/);
});

t('자체 서명: RSA·EC, SAN(DNS·IPv4·IPv6), 키 짝, 기간, OpenSSL 서명 검증', async () => {
	for (const alg of ['RSA-2048', 'EC-P256', 'EC-P384']) {
		const now = Date.UTC(2026, 11, 10);
		const { key, cert } = await K.selfSigned({ cn: 'localhost', org: '예제', country: 'kr', san: ['localhost', '127.0.0.1', '::1', '', 'api.example.com'], days: 365, alg, now });
		const c = parseCertificate(cert);
		assert.equal(K.keyMatchesCert(key, c), true);
		assert.equal(c.subject.find((r) => r.name === 'C').value, 'KR');
		assert.equal(Math.round((c.notAfter - c.notBefore) / 86400000), 365);
		const pem = K.pem(cert, 'CERTIFICATE');
		const txt = execFileSync('openssl', ['x509', '-noout', '-ext', 'subjectAltName'], { input: pem }).toString();
		assert.match(txt, /DNS:localhost, IP Address:127\.0\.0\.1, IP Address:0:0:0:0:0:0:0:1, DNS:api\.example\.com/);
		const f = `/tmp/ss-${process.pid}.pem`;
		fs.writeFileSync(f, pem);
		try {
			assert.match(execFileSync('openssl', ['verify', '-CAfile', f, '-attime', String(now / 1000 + 86400), f]).toString(), /OK/);
		} finally {
			fs.unlinkSync(f);
		}
	}
	await assert.rejects(K.selfSigned({ cn: '', san: [], days: 1, alg: 'EC-P256' }), /CN/);
	assert.deepEqual([...K.ipBytes('2001:db8::1')], [0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
	assert.equal(K.ipBytes('256.1.1.1'), null);
	assert.equal(K.ipBytes('example.com'), null);
});

