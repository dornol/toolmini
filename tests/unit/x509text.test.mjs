import { it } from 'vitest';
// /x509 의 openssl -text 출력 읽기. 정답은 tests/fixtures/x509text/make.sh 가 OpenSSL 3.5·1.1.1·LibreSSL 3.5 로 만든 인증서·CSR:
// 같은 것의 PEM 을 x509.ts(DER)로 읽은 값과, 글에서 읽은 값이 같아야 한다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseOpensslText, isOpensslText, normName, normIp, parseTextDate, keyName, PRIVATE_DUMP } from '../../src/lib/x509text.ts';
import { parseInputText, nameToString, sanNames, ext } from '../../src/lib/x509.ts';
import { detect } from '../../src/lib/detect.ts';
import { findAll } from '../../src/lib/redact.ts';

const DIR = new URL('../fixtures/x509text/', import.meta.url);
const TOOLS = ['openssl3', 'openssl11', 'libressl'];
const read = (tool, f) => fs.readFileSync(new URL(`${tool}/${f}`, DIR), 'utf8');
const files = (tool, re) => fs.readdirSync(new URL(tool, DIR)).filter((f) => re.test(f));

it('fixture: 세 도구 버전과 파일 (LibreSSL 3.5 는 Ed25519 인증서를 못 만든다)', () => {
	assert.match(read('openssl3', 'version.txt'), /^OpenSSL 3\./);
	assert.match(read('openssl11', 'version.txt'), /^OpenSSL 1\.1\.1/);
	assert.match(read('libressl', 'version.txt'), /^LibreSSL 3\./);
	for (const t of TOOLS) assert.ok(files(t, /\.pem$/).length >= (t === 'libressl' ? 4 : 5), t);
});

it('인증서·CSR 16개: 글에서 읽은 값이 같은 PEM 을 DER 로 읽은 값과 같다 (주체·발급자·일련번호·기간·키·곡선·서명·SAN·CA·키 용도·확장 수)', () => {
	let n = 0;
	for (const tool of TOOLS)
		for (const f of files(tool, /\.pem$/)) {
			const name = f.replace(/\.pem$/, '');
			const where = `${tool}/${name}`;
			const text = read(tool, `${name}.txt`);
			assert.ok(isOpensslText(text), where);
			const dumps = parseOpensslText(text);
			assert.equal(dumps.length, 1, where);
			const [d] = dumps;
			const item = parseInputText(read(tool, f)).items[0];
			const c = item.kind === 'certificate' ? item.cert : item.csr;
			assert.equal(d.kind, c.kind, where);
			assert.equal(d.subject, nameToString(c.subject), where);
			assert.equal(keyName(d.keyAlg), c.publicKey.algorithm, where);
			assert.equal(d.keyBits, c.publicKey.bits, where);
			assert.equal(d.curve ?? undefined, c.publicKey.curve, where);
			assert.equal(d.sigAlg.toLowerCase(), c.sigAlg.name.toLowerCase(), where);
			assert.deepEqual(d.sans.map((s) => `${s.type}:${s.value}`), sanNames(c).map((s) => `${s.type}:${s.value}`), where);
			assert.equal(d.ca, ext(c, '2.5.29.19')?.ca ?? null, where);
			assert.equal(d.pathLen, ext(c, '2.5.29.19')?.pathLen ?? null, where);
			assert.equal(d.keyUsage.length, ext(c, '2.5.29.15')?.usages.length ?? 0, where);
			assert.equal(d.extKeyUsage.length, ext(c, '2.5.29.37')?.usages.length ?? 0, where);
			assert.equal(d.extensions.length, c.extensions.length, where);
			if (c.kind === 'certificate') {
				assert.equal(d.version, c.version, where);
				assert.equal(d.serial, c.serial.replace(/:/g, '').toLowerCase().replace(/^0+(?=.)/, ''), where);
				assert.equal(d.issuer, nameToString(c.issuer), where);
				assert.equal(d.notBefore.toISOString(), c.notBefore.toISOString(), where);
				assert.equal(d.notAfter.toISOString(), c.notAfter.toISOString(), where);
			} else assert.equal(d.issuer, null, where);
			n++;
		}
	assert.equal(n, 14);
});

it('CA 의 긴 일련번호(다음 줄의 16진)·critical 표시·확장 값은 글 그대로', () => {
	const [ca] = parseOpensslText(read('openssl3', 'ca.txt'));
	assert.match(ca.serial, /^[0-9a-f]{30,40}$/);
	assert.deepEqual(ca.keyUsage, ['Certificate Sign', 'CRL Sign']);
	const bc = ca.extensions.find((e) => /Basic Constraints/.test(e.name));
	assert.deepEqual([bc.critical, bc.value], [true, 'CA:TRUE, pathlen:0']);
	const [leaf] = parseOpensslText(read('openssl11', 'ec-leaf.txt'));
	assert.deepEqual(leaf.extKeyUsage, ['TLS Web Server Authentication', 'TLS Web Client Authentication']);
	assert.equal(leaf.extensions.find((e) => /Extended Key Usage/.test(e.name)).critical, false);
});

it('체인을 -text 로 차례로 찍은 것·앞뒤 프롬프트·CRLF·탭 들여쓰기', () => {
	const chain = read('openssl3', 'ec-leaf.txt') + read('openssl11', 'ca.txt');
	assert.deepEqual(parseOpensslText(chain).map((d) => d.subject), ['C=KR, ST=Seoul, O=Fixture Org, OU=Dev, CN=www.test.example', 'C=KR, O=Fixture CA, CN=Fixture Root CA']);
	const wrapped = '$ openssl x509 -in leaf.crt -text -noout\n' + read('libressl', 'ec-leaf.txt') + '$ echo done\ndone\n';
	const [w] = parseOpensslText(wrapped);
	assert.equal(w.subject, 'C=KR, ST=Seoul, O=Fixture Org, OU=Dev, CN=www.test.example');
	assert.equal(w.sans.length, 6);
	const crlf = parseOpensslText(read('openssl3', 'csr.txt').replace(/\n/g, '\r\n'));
	assert.deepEqual(crlf[0].sans, [{ type: 'DNS', value: 'csr.test.example' }, { type: 'IP', value: '198.51.100.7' }]);
	const tabs = parseOpensslText(read('openssl3', 'rsa-self.txt').replace(/^( {8})+/gm, (s) => '\t'.repeat(s.length / 8)));
	assert.deepEqual([tabs[0].keyBits, tabs[0].extensions.length], [3072, 5]);
	// 머리 줄만 있고 Data: 가 없으면 openssl 출력이 아니다
	assert.equal(isOpensslText('Certificate:\nfoo'), false);
	assert.deepEqual(parseOpensslText('Certificate:\nfoo'), []);
});

it('확장 값 끝의 빈 줄 (OpenSSL 3 의 CRL Distribution Points): 그 뒤 확장도 읽는다', () => {
	const text = [
		'Certificate:',
		'    Data:',
		'        Subject: CN=m',
		'        X509v3 extensions:',
		'            X509v3 CRL Distribution Points: ',
		'                Full Name:',
		'                  URI:http://crl.test.example/ca.crl',
		'',
		'            X509v3 Certificate Policies: ',
		'                Policy: 2.23.140.1.2.1',
		'            X509v3 Name Constraints: critical',
		'                Permitted:',
		'                  DNS:.test.example',
		'    Signature Algorithm: ecdsa-with-SHA256',
		''
	].join('\n');
	const [d] = parseOpensslText(text);
	assert.deepEqual(
		d.extensions.map((e) => [e.name, e.critical, e.value]),
		[
			['X509v3 CRL Distribution Points', false, 'Full Name:\nURI:http://crl.test.example/ca.crl'],
			['X509v3 Certificate Policies', false, 'Policy: 2.23.140.1.2.1'],
			['X509v3 Name Constraints', true, 'Permitted:\nDNS:.test.example']
		]
	);
	assert.equal(d.sigAlg, 'ecdsa-with-SHA256');
});

it('이름·IPv6·날짜 맞추기', () => {
	assert.equal(normName('C = KR, O = A = B, CN = x'), 'C=KR, O=A = B, CN=x');
	// LibreSSL: 짧은 대문자 이름 앞만 「, 」, 나머지는 「/」
	assert.equal(normName('CN=a/emailAddress=b@c.d/serialNumber=7/UID=u/1.2.3=x'), 'CN=a, emailAddress=b@c.d, serialNumber=7, UID=u, 1.2.3=x');
	// 값 속의 / 는 그대로 (뒤에 이름= 이 오지 않으면)
	assert.equal(normName('O=A/B Corp, CN=x'), 'O=A/B Corp, CN=x');
	// 여러 값 RDN (OpenSSL 3: 「OU=A + OU=B」, 1.1: 「OU = A + OU = B」) 은 x509.ts 처럼 「OU=A+OU=B」, 값 속의 「 + 」는 그대로
	assert.equal(normName('OU=A + OU=B, CN=x'), 'OU=A+OU=B, CN=x');
	assert.equal(normName('OU = A + OU = B, CN = x'), 'OU=A+OU=B, CN=x');
	assert.equal(normName('O=A + B Corp, CN=x'), 'O=A + B Corp, CN=x');
	assert.equal(normIp('2001:DB8:0:0:0:0:0:1'), '2001:db8::1');
	assert.equal(normIp('0:0:0:0:0:0:0:1'), '::1');
	assert.equal(normIp('2001:DB8:0:1:0:0:0:0'), '2001:db8:0:1::');
	assert.equal(normIp('2001:DB8:1:0:1:0:1:0'), '2001:db8:1:0:1:0:1:0');
	assert.equal(normIp('192.0.2.1'), '192.0.2.1');
	assert.equal(parseTextDate('Mar  4 03:02:01 2027 GMT').toISOString(), '2027-03-04T03:02:01.000Z');
	assert.equal(parseTextDate('Feb 30 xx'), null);
});

it('/x509 입력: -noout 출력이면 textDumps 와 안내, PEM 이 붙은 -text 는 PEM 으로 전부 읽음, 개인 키 숫자 출력은 경고만', () => {
	const only = parseInputText(read('openssl3', 'ec-leaf.txt'));
	assert.equal(only.items.length, 0);
	assert.equal(only.textDumps.length, 1);
	assert.match(only.notices.join(), /openssl -text 출력이라 글로 적힌 항목만/);
	const withPem = parseInputText(read('openssl3', 'ec-leaf.txt') + read('openssl3', 'ec-leaf.pem'));
	assert.deepEqual([withPem.items.map((i) => i.kind), withPem.textDumps], [['certificate'], undefined]);
	for (const tool of TOOLS)
		for (const f of files(tool, /^key-/)) {
			const r = parseInputText(read(tool, f));
			assert.deepEqual([r.items, r.textDumps], [[], undefined], f);
			assert.match(r.notices.join(), /개인 키를 숫자로 풀어 쓴 출력/, `${tool}/${f}`);
		}
});

it('홈 감지: 인증서·CSR 텍스트 → /x509, 개인 키 숫자 출력 → /mask (가장 먼저)', () => {
	let n = 0;
	for (const tool of TOOLS)
		for (const f of files(tool, /\.txt$/).filter((f) => f !== 'version.txt')) {
			const top = detect(read(tool, f))[0];
			if (f.startsWith('key-')) assert.deepEqual([top.slug, top.score], ['mask', 90], `${tool}/${f}`);
			else {
				assert.deepEqual([top.slug, top.score], ['x509', 92], `${tool}/${f}`);
				assert.match(top.reason, f === 'csr.txt' ? /openssl req -text/ : /openssl x509 -text/);
			}
			n++;
		}
	assert.equal(n, 22);
});

it('/mask: 개인 키 숫자 출력은 머리 줄부터 마지막 숫자까지 통째로 가린다 (공개 키 출력·인증서 텍스트는 두기)', () => {
	const o = { kinds: new Set(['privkey']), custom: [], keepDomains: [] };
	for (const tool of TOOLS)
		for (const f of files(tool, /^key-/)) {
			const s = read(tool, f);
			const hits = findAll(s, o);
			assert.equal(hits.length, 1, `${tool}/${f}`);
			assert.deepEqual([hits[0].start, hits[0].end], [0, s.trimEnd().length], `${tool}/${f}`);
			assert.ok(PRIVATE_DUMP.test(s));
			// 앞뒤에 다른 글이 있어도 그 덩어리만
			const around = `$ openssl pkey -in k.pem -text -noout\n${s}$ ls\nk.pem\n`;
			const h2 = findAll(around, o);
			assert.equal(around.slice(h2[0].start, h2[0].end), s.trimEnd());
		}
	// 공개 키 출력: 머리가 Public-Key 라 두고, 개인 값 줄이 없는 Private-Key 머리도 둔다
	const ec = read('openssl3', 'key-ec.txt');
	const pubOnly = ec.replace(/^Private-Key:/m, 'Public-Key:').replace(/^priv:\n(?:[ \t].*\n)+/m, '');
	assert.deepEqual(findAll(pubOnly, o), []);
	assert.deepEqual(findAll('Private-Key: (256 bit)\npub:\n    04:aa\n', o), []);
	for (const tool of TOOLS) for (const f of files(tool, /^(?!key-|version).*\.txt$/)) assert.deepEqual(findAll(read(tool, f), o), [], `${tool}/${f}`);
});
