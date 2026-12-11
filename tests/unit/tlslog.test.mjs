import { it } from 'vitest';
// tlslog.ts 단위 테스트. 실제 openssl s_client(1.1.1·3.0·3.5)·curl(OpenSSL·macOS SecureTransport) 출력(../fixtures/tls, make.sh 로 다시 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from '../../src/lib/tlslog.ts';
import { SAMPLES } from '../../src/lib/tlslog-samples.ts';
const D = new URL('../fixtures/tls/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(D + f, 'utf8');
const A = (f) => T.analyze(read(f));
const st = (a) => a.stages.map((s) => s.status[0]).join('');
const CL = ['u2004', 'u2404', 'alpine'];
const t = (name, fn) => it(name, fn);

t('모든 출력이 한 번의 실행으로 읽히고 결과가 나옴', () => {
	const files = fs.readdirSync(D).filter((f) => f.endsWith('.txt'));
	assert.ok(files.length >= 95, String(files.length));
	for (const f of files) {
		assert.equal(T.splitRuns(read(f)).length, 1, f);
		const a = A(f);
		assert.ok(a.findings.length >= 1, f);
		assert.equal(a.tool, f.includes('-curl-') ? 'curl' : 'openssl', f);
	}
});

t('성공: s_client(-showcerts 해석·ALPN)·-brief·curl', () => {
	for (const c of CL) {
		const a = A(`${c}-sc-ok.txt`);
		assert.equal(a.outcome, 'success', c);
		assert.equal(a.protocol, 'TLSv1.3', c);
		assert.equal(a.alpn, 'h2', c);
		assert.equal(a.chain.length, 2, c);
		assert.ok(a.pem && a.chain.every((x) => x.cert), c);
		assert.equal(a.hostnameMatch.ok, true, c);
		assert.equal(a.stages[4].summary.includes('이 페이지가 인증서로 확인'), true, c);
		assert.equal(a.stages[5].status, 'skipped', c);
		const b = A(`${c}-sc-ok-brief.txt`);
		assert.equal(b.format, 's_client-brief');
		assert.equal(b.outcome, 'success', c);
		assert.equal(b.stages[4].status, 'skipped', c);
		const k = A(`${c}-curl-ok.txt`);
		assert.equal(k.outcome, 'success', c);
		assert.equal(k.httpStatus, 200, c);
		assert.equal(k.alpn, 'h2', c);
		assert.equal(k.hostnameMatch.ok, true, c);
		assert.equal(st(k), 'oooooso', c);
	}
	const m = A('mac-curl-ok.txt');
	assert.equal(m.outcome, 'success');
	assert.equal(A('u2404-sc-tls12.txt').protocol, 'TLSv1.2');
	assert.equal(A('u2404-curl-tls12.txt').cipher, 'ECDHE-RSA-AES256-GCM-SHA384');
});

t('TCP·협상 실패: DNS·거부·평문 포트·버전·암호', () => {
	for (const c of CL)
		for (const tool of ['sc', 'curl']) {
			assert.equal(A(`${c}-${tool}-dns.txt`).fail.kind, 'dns', `${c} ${tool}`);
			assert.equal(A(`${c}-${tool}-refused.txt`).fail.kind, 'refused', `${c} ${tool}`);
			const p = A(`${c}-${tool}-plain.txt`);
			assert.equal(p.fail.kind, 'not-tls', `${c} ${tool}`);
			assert.deepEqual(p.where, 'hello');
			assert.equal(A(`${c}-${tool}-version.txt`).fail.kind, 'protocol-version', `${c} ${tool}`);
		}
	for (const c of CL) {
		const h = A(`${c}-sc-cipher.txt`);
		assert.equal(h.fail.kind, 'handshake-failure', c);
		assert.ok(h.findings[0].causes[0].includes('AES128-SHA'), c);
	}
});

t('체인: 만료·자체 서명·사설 루트·중간 인증서 누락·약한 키를 구분', () => {
	for (const c of CL)
		for (const tool of ['sc', 'curl']) {
			const e = A(`${c}-${tool}-expired.txt`);
			assert.equal(e.verifyCode, 10, `${c} ${tool}`);
			assert.equal(st(e), 'ooofuuu', `${c} ${tool}`);
			assert.equal(A(`${c}-${tool}-self.txt`).verifyCode, 18, `${c} ${tool}`);
			assert.equal(A(`${c}-${tool}-weak.txt`).verifyCode, 66, `${c} ${tool}`);
			assert.equal(A(`${c}-${tool}-untrusted.txt`).verifyCode, 20, `${c} ${tool}`);
		}
	for (const c of CL) {
		// s_client 는 서버가 보낸 체인을 보여 주므로 둘을 구분할 수 있다
		const n = A(`${c}-sc-nochain.txt`);
		assert.equal(n.verifyCode, 21, c);
		assert.equal(n.chain.length, 1, c);
		assert.ok(n.findings[0].facts.some((x) => /말단 인증서만 보냈고/.test(x)), c);
		assert.match(n.findings[0].causes[0], /fullchain/);
		const u = A(`${c}-sc-untrusted.txt`);
		assert.equal(u.chain.length, 2, c);
		assert.ok(u.findings[0].facts.some((x) => /루트를 클라이언트가 신뢰하지 않습니다/.test(x)), c);
		assert.ok(u.findings[0].facts.some((x) => /-CAfile \/ --cacert 없음/.test(x)), c);
		const e = A(`${c}-sc-expired.txt`);
		assert.ok(e.findings[0].facts.some((x) => x.includes('2024-01-01 00:00:00 UTC ~ 2025-01-01 00:00:00 UTC')), c);
	}
});

t('호스트 이름: curl 은 확인, s_client 는 -verify_hostname 때만 — 아니면 인증서로 직접 비교', () => {
	for (const c of [...CL, 'mac']) {
		const k = A(`${c}-curl-mismatch.txt`);
		assert.equal(k.fail.kind, 'hostname', c);
		assert.equal(k.stages[3].status, 'ok', c);
	}
	for (const c of CL) {
		assert.equal(A(`${c}-sc-mismatch-verify.txt`).fail.kind, 'hostname', c);
		const s = A(`${c}-sc-mismatch.txt`);
		assert.equal(s.verifyCode, 0, c);
		assert.equal(s.outcome, 'warn', c);
		assert.equal(s.stages[4].status, 'warn', c);
		assert.match(s.stages[4].summary, /SAN 에 wrong\.example\.test 없음 \(인증서 이름: other\.example\.test\)/);
		assert.match(s.findings[0].title, /s_client 는 확인하지 않았음/);
		// SNI 없이: 기본 인증서(default.example.test)를 받음
		const ns = A(`${c}-sc-nosni.txt`);
		assert.equal(ns.command.noSni, true);
		assert.equal(ns.stages[4].status, 'warn', c);
		assert.ok(ns.findings.some((f) => /SNI 를 보내지 않았음/.test(f.title)), c);
	}
});

t('클라이언트 인증서(mTLS): 요청·미전송·nginx 400·성공', () => {
	for (const c of CL) {
		const s = A(`${c}-sc-mtls.txt`);
		assert.equal(s.clientCertRequested, true, c);
		assert.deepEqual(s.clientCaNames.map((x) => x.replace(/ /g, '')), ['C=KR,O=ExampleTest,CN=ExampleTestIntermediateCA', 'C=KR,O=ExampleTest,CN=ExampleTestRootCA'], c);
		assert.equal(s.stages[5].status, 'warn', c);
		const k = A(`${c}-curl-mtls.txt`);
		assert.equal(k.fail.kind, 'client-cert-required', c);
		assert.equal(k.httpStatus, 400, c);
		assert.equal(k.clientCertSent, false, c);
		const ok = A(`${c}-curl-mtls-ok.txt`);
		assert.equal(ok.outcome, 'success', c);
		assert.equal(ok.stages[5].summary, '요청받아 보냄', c);
	}
});

t('명령 줄·예시·여러 실행·진행 표시가 섞인 curl 줄', () => {
	const c = T.parseCommand('openssl s_client -connect api.example.com:8443 -servername api.example.com -CAfile ca.pem -verify_hostname api.example.com -tls1_2 -showcerts');
	assert.deepEqual([c.host, c.port, c.sni, c.caFile, c.verifyHostname, c.versionFlags[0], c.showcerts], ['api.example.com', 8443, 'api.example.com', 'ca.pem', 'api.example.com', '-tls1_2', true]);
	const k = T.parseCommand('curl -vk --cacert x.pem --cert c.pem https://user@api.example.com:9443/path?q=1');
	assert.deepEqual([k.host, k.port, k.insecure, k.clientCert, k.caFile], ['api.example.com', 9443, true, true, 'x.pem']);
	for (const s of SAMPLES) assert.ok(T.analyze(s.text).findings.length, s.id);
	assert.equal(T.splitRuns(read('u2404-curl-refused.txt') + '\n' + read('u2404-sc-ok.txt')).length, 2);
	// "  0  0 ... 0* Host x was resolved." 처럼 진행 표시 뒤에 붙은 줄도 읽음
	const ok = A('u2404-curl-ok.txt');
	assert.ok(ok.lines.some((l) => l.text.startsWith('* Host ok.example.test:443 was resolved') && l.stage === 'connect'));
	// stdout·stderr 가 한 줄에 섞인 s_client 출력 (depth=0 CONNECTED(...))
	const self = read('u2404-sc-self.txt');
	if (/depth=0 CONNECTED/.test(self)) assert.equal(A('u2404-sc-self.txt').stages[0].inferred, undefined);
});

t('가리기: 호스트·IP·인증서 이름·PEM 본문', () => {
	const text = read('u2404-sc-ok.txt');
	const out = T.makeMasker(text)(text);
	for (const s of ['ok.example.test', '172.19.0.2', 'Example Test Root CA', 'Example Test']) assert.ok(!out.includes(s), s);
	assert.ok(!/^MII/m.test(out));
	assert.match(out, /-----BEGIN CERTIFICATE-----\n\(가림\)\n-----END CERTIFICATE-----/);
	assert.ok(out.includes('TLS_AES_256_GCM_SHA384') && out.includes('TLSv1.3'));
	const k = read('u2404-curl-mismatch.txt');
	const ko = T.makeMasker(k)(k);
	assert.ok(!ko.includes('wrong.example.test') && !ko.includes('other.example.test'));
});
