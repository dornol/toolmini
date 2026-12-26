import { it } from 'vitest';
// /keystore 의 keytool 출력 읽기. 정답: tests/fixtures/keytooltext/make.sh 가 tests/fixtures/keystore 의 키스토어를 JDK 8·11·17·21·25 keytool 로
// 영어·한국어로 찍은 것 ↔ 같은 키스토어 파일을 keystore.ts 로 열어 x509.ts 로 읽은 값 (별칭·종류·지문·주체·일련번호·기간·서명·SAN)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseKeytoolText, isKeytoolText, keytoolNotices, parseJavaDate, isSigName } from '../../src/lib/keytooltext.ts';
import * as K from '../../src/lib/keystore.ts';
import * as X from '../../src/lib/x509.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/keytooltext/', import.meta.url);
const KS = new URL('../fixtures/keystore/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const outputs = fs.readdirSync(D).filter((f) => /^\d+-(en|ko)-/.test(f));
/** JDK 25 한국어는 -list -v·-printcert 가 첫 인증서에서 멈춘다 */
const truncated = (f) => /^25-ko-/.test(f) && /\.v\.txt$|printcert/.test(f);
// Java 이름(SHA256withECDSA)과 x509.ts 이름(ecdsa-with-SHA256·sha256WithRSAEncryption)을 같은 꼴로
const canon = (x) => x && x.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/encryption$/, '').replace(/^ecdsawith(sha\d+)$/, '$1withecdsa');
const plainSerial = (c) => c.serial.replace(/:/g, '').toLowerCase().replace(/^0+(?=.)/, '');
const certView = (c) => ({ owner: X.nameToString(c.subject, true), issuer: X.nameToString(c.issuer, true), serial: plainSerial(c), nb: c.notBefore.toISOString(), na: c.notAfter.toISOString(), sha1: c.fingerprints.sha1, sha256: c.fingerprints.sha256, sig: canon(c.sigAlg.name), sans: X.sanNames(c).map((s) => `${s.type}:${s.value}`) });
const ktView = (c) => ({ owner: c.owner, issuer: c.issuer, serial: c.serial, nb: c.notBefore?.toISOString(), na: c.notAfter?.toISOString(), sha1: c.sha1, sha256: c.sha256, sig: canon(c.sigAlg), sans: c.sans.map((s) => `${s.type}:${s.value}`) });
const KIND = { key: 'PrivateKeyEntry', cert: 'trustedCertEntry', secret: 'SecretKeyEntry' };

it('fixture: JDK 다섯 버전, 키스토어마다 영어·한국어 -list·-list -v, -printcert', () => {
	for (const [v, re] of [['8', /"1\.8\./], ['11', /"11\./], ['17', /"17\./], ['21', /"21\./], ['25', /"25\./]]) assert.match(read(`jdk-${v}-version.txt`), re);
	assert.equal(outputs.length, 94);
	assert.equal(outputs.filter(truncated).length, 7);
});

it('-list·-list -v 78개: 별칭·종류·지문, -v 는 체인의 인증서마다 주체·발급자·일련번호·기간·SHA-1·SHA-256·서명·SAN 이 키스토어 파일을 연 값과 같다', () => {
	let n = 0, certs = 0;
	const opened = new Map();
	for (const f of outputs.filter((f) => !/printcert/.test(f) && !truncated(f))) {
		const [, ks, v] = /^\d+-(?:en|ko)-(.+?)(\.v)?\.txt$/.exec(f);
		const file = fs.readdirSync(KS).find((x) => x.replace(/\.(ks|p12)$/, '') === ks);
		// 같은 키스토어를 영어·한국어 × -list·-list -v 로 네 번 찍었다: 여는 것(PKCS#12 의 키 만들기가 무겁다)은 파일마다 한 번
		const store = opened.get(file) ?? opened.set(file, K.load(new Uint8Array(fs.readFileSync(new URL(file, KS))), 'changeit')).get(file);
		const d = parseKeytoolText(read(f));
		assert.ok(isKeytoolText(read(f)), f);
		assert.equal(d.verbose, !!v, f);
		assert.equal(d.count, store.entries.length, f);
		assert.equal(d.storeType.toLowerCase(), store.format, f);
		const want = store.entries
			.map((e) => {
				const chain = (e.kind === 'key' ? e.chain : e.kind === 'cert' ? [e.cert] : []).map((der) => X.parseCertificate(der));
				return { alias: e.alias, type: KIND[e.kind], fp: chain[0]?.fingerprints.sha256 ?? null, chain: v ? chain.map(certView) : [] };
			})
			.sort((a, b) => a.alias.localeCompare(b.alias));
		const got = d.entries.map((e) => ({ alias: e.alias, type: e.type, fp: v ? (e.chain[0]?.sha256 ?? null) : e.fingerprint, chain: e.chain.map(ktView) })).sort((a, b) => a.alias.localeCompare(b.alias));
		assert.deepEqual(got, want, f);
		assert.deepEqual(keytoolNotices(d), [], f);
		certs += want.reduce((s, e) => s + e.chain.length, 0);
		n++;
	}
	assert.equal(n, 78);
	assert.equal(certs, 72);
});

it('-printcert 9개: 이은 체인(잎·중간·루트) 각각이 PEM 을 읽은 값과 같다', () => {
	const pems = ['leaf.crt', 'int.crt', 'ca.crt'].map((f) => X.parseInputText(fs.readFileSync(new URL(f, KS), 'utf8')).items[0].cert);
	let n = 0;
	for (const f of outputs.filter((f) => /printcert/.test(f) && !truncated(f))) {
		const d = parseKeytoolText(read(f));
		assert.deepEqual([d.entries, d.verbose], [[], false], f);
		assert.deepEqual(d.certs.map(ktView), pems.map(certView), f);
		assert.equal(d.certs[0].keyAlg, /-ko-/.test(f) ? '256비트 EC (secp256r1) 키' : '256-bit EC (secp256r1) key', f);
		n++;
	}
	assert.equal(n, 9);
});

it('JDK 8 한국어: 지문 아래 이름표가 한 줄씩 밀려도 (MD5: 에 SHA1, SHA256: 에 서명) 값의 꼴로 바로 읽는다', () => {
	const t = read('8-ko-j17-jks.v.txt');
	assert.match(t, /^\t MD5: {2}(?:[0-9A-F]{2}:){19}[0-9A-F]{2}$/m);
	assert.match(t, /^버전: \{10\}$/m);
	const [ec] = parseKeytoolText(t).entries.filter((e) => e.alias === 'ec-key');
	const want = parseKeytoolText(read('8-en-j17-jks.v.txt')).entries.find((e) => e.alias === 'ec-key');
	assert.deepEqual([ec.chain[0].sha1, ec.chain[0].sha256, ec.chain[0].sigAlg, ec.chain[0].version], [want.chain[0].sha1, want.chain[0].sha256, 'SHA256withECDSA', 3]);
});

it('JDK 25 한국어: 첫 인증서에서 멈춘 출력은 빈 인증서를 만들지 않고, 영어로 다시 찍으라고 알린다', () => {
	for (const f of outputs.filter(truncated)) {
		const d = parseKeytoolText(read(f));
		assert.ok(d.errors.some((e) => /IllegalFormatConversionException/.test(e)), f);
		assert.ok([...d.entries.flatMap((e) => e.chain), ...d.certs].every((c) => c.owner), f);
		assert.match(keytoolNotices(d)[0], /JDK 25 한국어 메시지의 버그.*-J-Duser\.language=en/, f);
	}
	// 항목 수보다 적게 보이면 잘렸다고
	const cut = read('21-en-j21-pkcs12.v.txt').split('Alias name: server')[0];
	assert.match(keytoolNotices(parseKeytoolText(cut)).join(), /4개라고 했는데 2개만/);
});

it('Java 날짜: 시간대 약어(UTC·KST·PDT)·숫자 시간대, 모르는 약어는 비우고 글을 남긴다', () => {
	assert.equal(parseJavaDate('Thu Dec 10 12:10:45 UTC 2026').toISOString(), '2026-12-10T12:10:45.000Z');
	assert.equal(parseJavaDate('Thu Dec 10 21:10:45 KST 2026').toISOString(), '2026-12-10T12:10:45.000Z');
	assert.equal(parseJavaDate('Thu Jul 09 05:10:45 PDT 2026').toISOString(), '2026-07-09T12:10:45.000Z');
	assert.equal(parseJavaDate('Thu Dec 10 21:10:45 GMT+09:00 2026').toISOString(), '2026-12-10T12:10:45.000Z');
	assert.equal(parseJavaDate('Thu Dec 10 21:10:45 XYZT 2026'), null);
	const t = read('21-en-j21-jks.v.txt').replace(/ UTC /g, ' XYZT ');
	const c = parseKeytoolText(t).entries[0].chain[0];
	assert.deepEqual([c.notAfter, /^Valid from: .* XYZT .* until: /.test(c.validText)], [null, true]);
	// 서버 시간대(KST)로 찍은 출력도 같은 순간
	const kst = parseKeytoolText(read('21-en-j21-jks.v.txt').replace(/(\d\d):(\d\d):(\d\d) UTC (\d{4})/g, (_, h, m, s, y) => `${String((+h + 9) % 24).padStart(2, '0')}:${m}:${s} KST ${y}`));
	const utc = parseKeytoolText(read('21-en-j21-jks.v.txt'));
	// 9시간을 더해 날짜를 넘긴 것은 날짜 글자를 안 바꿔 하루 어긋나니, 15시 전 것만
	const same = utc.entries.flatMap((e) => e.chain).filter((c) => c.notAfter.getUTCHours() < 15);
	assert.ok(same.length);
	for (const c of same) assert.ok(kst.entries.flatMap((e) => e.chain).some((k) => k.notAfter.getTime() === c.notAfter.getTime()));
});

it('홈 감지: keytool 출력 94개 모두 /keystore 의 keytool 출력 읽기로 (오류만 남은 JDK 25 한국어 -printcert 도)', () => {
	for (const f of outputs) {
		const top = detect(read(f))[0];
		assert.deepEqual([top.slug, top.target], ['keystore', 'keytool'], f);
		assert.equal(top.score, f === '25-ko-printcert.txt' ? 80 : 93, f);
	}
	// keytool 이 아닌 글은 아니다
	assert.equal(isKeytoolText('Owner: me\nIssuer: you'), false);
	assert.equal(isKeytoolText('Certificate[1]:\nfoo'), false);
});

it('서명 알고리즘 이름: 예전 정규식(\\w+with\\w+…)과 같은 판단, 「awith…」 10만 자 한 줄도 금방', () => {
	const OLD = /^(?:\w+with\w+(?:andMGF1)?|Ed25519|Ed448|EdDSA|RSASSA-PSS|ML-DSA-\d+|SLH-DSA[\w-]*)$/;
	let seed = 9;
	const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
	const parts = ['with', 'w', 'ith', 'SHA256', 'RSA', 'and', 'MGF1', '_', '-', ' ', 'Ed25519', 'ML-DSA-', '65', 'x', 'é'];
	for (let k = 0; k < 30000; k++) {
		let v = '';
		for (let j = 1 + Math.floor(rnd() * 6); j > 0; j--) v += parts[Math.floor(rnd() * parts.length)];
		assert.equal(isSigName(v), OLD.test(v), v);
	}
	for (const v of ['SHA256withRSA', 'SHA384withECDSA', 'SHA256withRSAandMGF1', 'Ed25519', 'RSASSA-PSS', 'ML-DSA-65']) assert.ok(isSigName(v), v);
	for (const v of ['with', 'withRSA', 'SHA256with', 'SHA256 with RSA', '256-bit EC key']) assert.ok(!isSigName(v), v);
	const t = performance.now();
	parseKeytoolText('Alias name: a\nEntry type: x\nCertificate[1]:\nOwner: x\nx: ' + 'awith'.repeat(2e4) + '!');
	assert.ok(performance.now() - t < 300);
});
