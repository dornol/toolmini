import { it } from 'vitest';
// curlv.ts 단위 테스트. 실제 curl -v 출력(7.68 · 8.5 · alpine 8.x · macOS, ../fixtures/curlv, make.sh 로 다시 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as V from '../../src/lib/curlv.ts';
import { SAMPLES } from '../../src/lib/curlv-samples.ts';
const D = new URL('../fixtures/curlv/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(D + f, 'utf8');
const A = (f) => V.analyze(read(f));
const CL = ['u2004', 'u2404', 'alpine'];
const ALL = [...CL, 'mac'];
const has = (c, f) => fs.existsSync(D + `${c}-${f}.txt`);
/** "GET /old 301 → GET /old 302 → GET /new 200" 꼴 */
const flow = (a) => a.exchanges.map((e) => `${e.method} ${e.scheme}:${e.path} ${e.status ?? '?'}`).join(' → ');
const titles = (a) => a.findings.map((f) => f.title);
const t = (name, fn) => it(name, fn);

t('모든 출력이 한 번의 실행으로 읽히고 진단이 나옴', () => {
	const files = fs.readdirSync(D).filter((f) => f.endsWith('.txt'));
	assert.ok(files.length >= 85, String(files.length));
	for (const f of files) {
		const text = read(f);
		assert.ok(V.isCurlVerbose(text), f);
		assert.equal(V.splitRuns(text).length, 1, f);
		const a = V.analyze(text);
		assert.ok(a.command?.url, f);
		assert.ok(a.findings.length >= 1, f);
	}
});

t('리다이렉트 흐름: http→https, 여러 번, 진행 표시가 붙은 줄, 줄바꿈 없이 붙은 "Issue another request" (7.68)', () => {
	for (const c of ALL) {
		const a = A(`${c}-http2https.txt`);
		assert.equal(flow(a), 'GET http:/old 301 → GET https:/old 302 → GET https:/new 200', c);
		assert.equal(a.outcome, 'success', c);
		assert.deepEqual(a.exchanges.map((e) => e.conn?.kind), ['new', 'new', 'reused'], c);
		assert.equal(a.exchanges[1].conn.tls.protocol, 'TLSv1.3', c);
		assert.ok(titles(a).includes('HTTP 로 요청해서 HTTPS 로 옮겨짐'), c);
		assert.ok(!titles(a).some((x) => /고리/.test(x)), c);
	}
	for (const c of CL) {
		assert.equal(flow(A(`${c}-chain.txt`)), 'GET https:/chain 301 → GET https:/chain2 302 → GET https:/chain3 200', c);
		const n = A(`${c}-nofollow.txt`);
		assert.equal(n.outcome, 'redirect', c);
		assert.match(n.findings[0].title, /리다이렉트를 따라가지 않음 \(301 → https:\/\/app\.example\.test\/old\)/);
		assert.match(n.findings[0].checks[0].cmd, /^curl -L -v http:\/\/app\.example\.test\/old$/);
		// 진행 표시 뒤에 붙은 "< HTTP/2 504" 도 응답 줄로 읽음
		assert.equal(A(`${c}-504.txt`).exchanges[0].status, 504, c);
	}
});

t('리다이렉트 고리와 쿠키를 저장하지 않아 생기는 로그인 고리', () => {
	for (const c of CL) {
		const l = A(`${c}-loop.txt`);
		assert.equal(l.curlError.code, 47, c);
		assert.equal(l.maxRedirsHit, 5, c);
		assert.equal(l.findings[0].title, '리다이렉트가 고리를 이룸');
		assert.match(l.findings[0].facts[0], /\/loop-a → \/loop-b → \/loop-a/);
		assert.ok(!l.findings[0].causes[0].includes('쿠키'), c);
	}
	for (const c of ALL) {
		const k = A(`${c}-cookie-loop.txt`);
		assert.equal(k.findings[0].title, '리다이렉트가 고리를 이룸', c);
		assert.match(k.findings[0].causes[0], /쿠키를 저장하지 않아서/);
		assert.match(k.findings[0].checks[0].cmd, /^curl -b "" /);
	}
	for (const c of CL) {
		const ok = A(`${c}-cookie-ok.txt`);
		assert.equal(ok.outcome, 'success', c);
		assert.deepEqual(ok.exchanges[0].cookiesAdded, ['SESSION'], c);
		assert.ok(!titles(ok).some((x) => /쿠키/.test(x)), c);
	}
});

t('POST→GET, 307 유지, HTTPS→HTTP, 다른 호스트로 넘어가며 빠진 Authorization', () => {
	for (const c of ALL) {
		if (has(c, 'post302')) {
			const p = A(`${c}-post302.txt`);
			assert.equal(flow(p), 'POST https:/form 302 → GET https:/done 200', c);
			assert.ok(titles(p).includes('302 리다이렉트에서 POST 가 GET 으로 바뀜 (본문이 버려짐)'), c);
		}
		const d = A(`${c}-auth-drop.txt`);
		assert.equal(flow(d), 'GET https:/api-move 302 → GET https:/v1 401', c);
		assert.deepEqual(d.exchanges.map((e) => e.host), ['app.example.test', 'api.example.test'], c);
		assert.equal(d.findings[0].title, '다른 호스트로 넘어가며 Authorization 헤더가 빠짐', c);
		assert.equal(d.findings[0].level, 'error');
		const h = d.findings.find((f) => f.title === 'HTTP 401 Unauthorized');
		assert.match(h.causes[0], /Authorization 헤더가 빠짐/);
		assert.ok(h.facts.includes('요구하는 인증 방식: WWW-Authenticate: Bearer realm="api"'), c);
	}
	for (const c of CL) {
		const s = A(`${c}-post307.txt`);
		assert.equal(flow(s), 'POST https:/form307 307 → POST https:/done 200', c);
		assert.ok(!titles(s).some((x) => /POST 가 GET/.test(x)), c);
		const g = A(`${c}-downgrade.txt`);
		assert.equal(flow(g), 'GET https:/down 302 → GET http:/x 200', c);
		assert.ok(titles(g).includes('HTTPS 에서 HTTP 로 내려감'), c);
		const tr = A(`${c}-auth-trusted.txt`);
		assert.equal(tr.outcome, 'success', c);
		assert.equal(tr.command.trusted, true);
	}
	// alpine: stdout 본문이 "> " 뒤에 끼어든 줄 ("> plain GET /x" + "GET /x HTTP/1.1")
	assert.deepEqual(A('alpine-downgrade.txt').exchanges[1].body, ['plain GET /x']);
});

t('HTTP 오류: 원인 표와 헤더 사실', () => {
	for (const c of CL) {
		for (const [f, s] of [['403', 403], ['404', 404], ['413', 413], ['429', 429], ['502', 502], ['504', 504]]) {
			const a = A(`${c}-${f}.txt`);
			assert.equal(a.outcome, 'http-error', `${c} ${f}`);
			assert.equal(a.findings[0].title.split(' ')[1], String(s), `${c} ${f}`);
		}
		assert.ok(A(`${c}-429.txt`).findings[0].facts.includes('Retry-After: 30초 뒤에 다시'), c);
		assert.match(A(`${c}-502.txt`).findings[0].facts[1], /게이트웨이·프록시가 만든 오류 페이지/);
		assert.ok(A(`${c}-413.txt`).findings[0].facts.some((x) => /2048바이트/.test(x)), c);
		const f = A(`${c}-fail.txt`);
		assert.equal(f.curlError.code, 22, c);
		assert.equal(f.findings[0].title, 'HTTP 404 Not Found', c);
		assert.ok(f.findings[0].facts.some((x) => /--fail-with-body/.test(x)), c);
	}
});

t('연결·전송 오류: 응답 없음(28)·빈 응답(52)·HTTP/2 스트림(92)·TLS 끊김(56)·DNS·거부·인증서', () => {
	for (const c of CL) {
		const to = A(`${c}-timeout.txt`);
		assert.equal(to.curlError.code, 28, c);
		assert.match(to.findings[0].title, /^응답을 기다리다 시간 초과/);
		assert.equal(A(`${c}-empty.txt`).findings[0].title, 'HTTP/2 스트림 오류', c);
		assert.match(A(`${c}-empty-h1.txt`).findings[0].title, /^서버가 응답 없이 연결을 닫음|^응답을 받는 중 서버가 TLS 연결을 끊음/);
		assert.equal(A(`${c}-dns.txt`).findings[0].title, '호스트 이름을 IP 로 바꾸지 못함', c);
		assert.match(A(`${c}-refused.txt`).findings[0].title, /연결 거부/);
		const tl = A(`${c}-tls.txt`);
		assert.equal(tl.curlError.code, 60, c);
		assert.equal(tl.findings[0].title, '인증서 검증 실패: 발급자(로컬) 인증서를 찾지 못함', c);
		assert.equal(tl.exchanges.length, 0, c);
	}
});

t('프록시: -x 와 환경 변수, CONNECT 거부', () => {
	for (const c of CL) {
		const p = A(`${c}-proxy.txt`);
		assert.equal(p.outcome, 'success', c);
		const px = p.exchanges[0].conn.proxy;
		assert.deepEqual([px.host, px.port, px.tunnel, px.status, p.exchanges[0].conn.host], ['proxy.example.test', 8888, 'app.example.test:443', 200, 'app.example.test'], c);
		const e = A(`${c}-proxy-env.txt`);
		assert.equal(e.exchanges[0].conn.proxy.env, 'https_proxy=http://proxy.example.test:8888', c);
		assert.ok(titles(e).includes('환경 변수 https_proxy 로 프록시를 거침'), c);
		const d = A(`${c}-proxy-denied.txt`);
		assert.equal(d.findings[0].title, '프록시가 터널(CONNECT)을 거부함: 403 Access violation', c);
		assert.equal(d.exchanges.length, 0, c);
	}
});

t('명령 줄 해석·예시·여러 실행', () => {
	const c = V.parseCommand(`curl -sSLv -X POST -H 'Authorization: Bearer x' -b '' --max-redirs=3 -x http://p:3128 --post301 "https://api.example.com/a b"`);
	assert.deepEqual([c.follow, c.method, c.headers[0][0], c.cookieEngine, c.maxRedirs, c.proxy, c.post30x[0], c.url], [true, 'POST', 'Authorization', true, 3, 'http://p:3128', 301, 'https://api.example.com/a b']);
	assert.equal(V.parseCommand('curl -d @body.json example.com/x').url, 'http://example.com/x');
	for (const s of SAMPLES) assert.ok(V.analyze(s.text).findings.length, s.id);
	assert.equal(V.splitRuns(read('u2404-ok.txt') + '\n' + read('u2404-404.txt')).length, 2);
	assert.equal(V.splitRuns(read('u2404-tls.txt')).length, 1); // "curl failed to verify ..." 안내문은 명령 줄이 아님
	assert.equal(V.isCurlVerbose("curl -H 'a: b' https://example.com"), false);
});

t('가리기: 호스트·IP·토큰·쿠키 값', () => {
	for (const f of ['u2404-auth-drop.txt', 'u2404-cookie-loop.txt']) {
		const text = read(f);
		const out = V.makeMasker(text)(text);
		for (const s of ['app.example.test', 'api.example.test', '172.19.0.3', 'test-token', 'SESSION=s1', 'SESSION="s1"']) assert.ok(!out.includes(s), `${f} ${s}`);
		assert.ok(out.includes('curl.se') || !text.includes('curl.se'));
		assert.match(out, /HTTP\/2 30\d/);
	}
	const m = V.makeMasker('x');
	assert.equal(m('curl -u admin:pw https://h.example.net/'), 'curl -u •••1 https://h.example.net/');
	assert.equal(m('Cookie(-H 로 넣은 것)·-u 를 보내지'), 'Cookie(-H 로 넣은 것)·-u 를 보내지');
});

it('명령 줄 없이 붙여 넣으면 URL 은 Host 헤더 + 요청 줄 경로', () => {
	const a = V.analyze(fs.readFileSync(new URL('../fixtures/cors/curl-preflight-denied.txt', import.meta.url), 'utf8'));
	assert.equal(a.exchanges[0].url, 'http://127.0.0.1/api/items');
	assert.equal(a.exchanges[0].path, '/api/items');
});
