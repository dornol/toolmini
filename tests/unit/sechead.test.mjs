import { it } from 'vitest';
// sechead.ts: 보안 헤더 점검. 브라우저가 실제로 막은 것(Chromium·Firefox·WebKit), 만든 설정을 Spring Boot 3.5·4.2 와 nginx 1.24·최신에 넣은 응답과 맞춘다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as S from '../../src/lib/sechead.ts';

const FX = 'tests/fixtures/sechead/';
const blocks = (f) =>
	Object.fromEntries(
		fs
			.readFileSync(FX + f, 'utf8')
			.split(/^### /m)
			.slice(1)
			.map((b) => [b.slice(0, b.indexOf('\n')).trim(), b.slice(b.indexOf('\n') + 1)])
	);
const hdr = (text, name) => S.parseResponse(text).headers.filter((h) => h.name.toLowerCase() === name.toLowerCase()).map((h) => h.value);
const levels = (r, header) => [...r.findings, ...r.directives.flatMap((d) => d.notes), ...r.cookies.flatMap((c) => c.findings)].filter((f) => !header || f.header.startsWith(header));

it('세 브라우저 저장본: CSP·iframe·Referer·쿠키가 예상과 같다 (make-browser.sh)', async () => {
	const { checkBrowsers, BROWSERS } = await import('../fixtures/sechead/check.mjs');
	const all = checkBrowsers(FX);
	assert.equal(all.length, 3);
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-sh-'));
	try {
		const J = (b) => JSON.parse(fs.readFileSync(`${FX}browser-${b}.json`, 'utf8'));
		const breaks = [
			(o) => (o.csp['inline-with-nonce'].got.inline = 1),
			(o) => (o.csp['nonce-strict-dynamic'].got.dyn = 0),
			(o) => (o.frame['xfo-allow-from'].cross = 0),
			(o) => (o.referrer['"origin"']['nav-cross'] = 'http://127.0.0.1:8001/ref?p=origin&secret=s3cret&n=1'),
			(o) => (o.cookies.localhost['__Host-path'] = 1),
			(o) => (o.csp['default-none'].violations = [])
		];
		for (const [i, f] of breaks.entries()) {
			for (const b of BROWSERS) {
				const o = J(b);
				f(o);
				fs.writeFileSync(path.join(dir, `browser-${b}.json`), JSON.stringify(o));
			}
			assert.throws(() => checkBrowsers(dir), assert.AssertionError, `고장 ${i}`);
		}
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
	// 브라우저마다 갈린 것은 쿠키뿐이고, 그 차이를 sechead 가 안다
	const [c, f, w] = all;
	assert.deepEqual(c.csp, f.csp);
	assert.deepEqual(c.frame, w.frame);
	assert.deepEqual(c.referrer, w.referrer);
	assert.equal(w.cookies.localhost.c_secure, 0);
	assert.equal(c.cookies.localhost.c_secure, 1);
	assert.equal(f.cookies['127.0.0.1'].c_partitioned, 1);
	assert.equal(c.cookies['127.0.0.1'].c_partitioned, 0);
});

it('만든 Spring Security 설정을 Boot 3.5·4.2 에 넣으면 권장 헤더가 그대로 나간다 (make.sh)', async () => {
	const { generated } = await import('../fixtures/sechead/gen.mjs');
	const { rec } = generated();
	assert.match(fs.readFileSync(FX + 'versions.txt', 'utf8'), /Spring Boot 3\.5\.\d+ · Spring Security 6\.5\.\d+\nSpring Boot 4\.2\.\d+ · Spring Security 7\.2\.\d+/);
	for (const v of ['boot3', 'boot4']) {
		const b = blocks(`${v}.custom.txt`);
		for (const k of ['https /', 'https /missing', 'http /']) {
			const t = b[k];
			assert.deepEqual(hdr(t, 'content-security-policy'), [rec.csp], `${v} ${k}`);
			assert.deepEqual(hdr(t, 'x-frame-options'), [rec.xfo]);
			assert.deepEqual(hdr(t, 'referrer-policy'), [rec.referrer]);
			assert.deepEqual(hdr(t, 'permissions-policy'), [rec.permissions]);
			assert.deepEqual(hdr(t, 'x-content-type-options'), ['nosniff']);
			assert.deepEqual(hdr(t, 'x-xss-protection'), ['0']);
			// HSTS 는 https 요청에만 (Spring Security 의 기본 RequestMatcher)
			if (k.startsWith('https')) {
				const h = S.parseHsts(hdr(t, 'strict-transport-security')[0]);
				assert.equal(h.maxAge, 31536000);
				assert.equal(h.includeSubDomains, true);
				assert.deepEqual(h.errors, []);
			} else assert.deepEqual(hdr(t, 'strict-transport-security'), []);
			const r = S.analyze(t, { https: true });
			// 남는 경고는 예시 CSP 를 그대로 둔 데서 온 것뿐
			const left = levels(r).filter((f) => f.level === 'bad' || f.level === 'warn');
			for (const f of left) assert.match(f.header, /^CSP (script-src|style-src)|^Strict-Transport-Security$/, `${v} ${k}: ${f.header} ${f.title}`);
		}
		// 세션 쿠키 속성 (application.properties)
		assert.deepEqual(hdr(b['https /'], 'set-cookie'), ['JSESSIONID=X; Path=/; Secure; HttpOnly; SameSite=Lax']);
		// 아무 설정 없을 때 Spring Security 기본값
		const p = blocks(`${v}.plain.txt`);
		const got = S.parseResponse(p['https /']).headers.filter((h) => !/^(content-type|set-cookie|transfer-encoding|vary)$/i.test(h.name));
		assert.deepEqual(
			got.map((h) => [h.name.toLowerCase(), h.value]),
			S.SPRING_DEFAULTS.map((h) => [h.name.toLowerCase(), h.value]).sort((a, b) => a[0].localeCompare(b[0])),
			v
		);
		assert.deepEqual(hdr(p['http /'], 'strict-transport-security'), []);
		// Tomcat 은 https 요청이면 세션 쿠키에 Secure 를 스스로 붙인다
		assert.deepEqual(hdr(p['http /'], 'set-cookie'), ['JSESSIONID=X; Path=/; HttpOnly']);
		assert.deepEqual(hdr(p['https /'], 'set-cookie'), ['JSESSIONID=X; Path=/; Secure; HttpOnly']);
	}
});

it('만든 nginx 조각: nginx -t 통과, 오류 응답에도(always), 뒤 서버 헤더는 지우고 쿠키에 속성, location 의 add_header 는 상속을 끊음', async () => {
	const { generated } = await import('../fixtures/sechead/gen.mjs');
	const { rec, nginx } = generated();
	for (const l of nginx.split('\n').filter((l) => l.startsWith('add_header'))) assert.match(l, / always;$/, l);
	for (const v of ['1.24', 'latest']) {
		const t = fs.readFileSync(`${FX}nginx-${v}.txt`, 'utf8');
		assert.match(t, /syntax is ok[\s\S]*test is successful/);
		const b = blocks(`nginx-${v}.txt`);
		for (const k of ['/', '/missing', '/app']) {
			assert.deepEqual(hdr(b[k], 'content-security-policy'), [rec.csp], `${v} ${k}`);
			assert.deepEqual(hdr(b[k], 'strict-transport-security'), [rec.hsts]);
			assert.deepEqual(hdr(b[k], 'x-frame-options'), [rec.xfo], `${v} ${k}: 뒤 서버의 X-Frame-Options 가 남으면 둘`);
			assert.deepEqual(hdr(b[k], 'x-content-type-options'), ['nosniff']);
			assert.deepEqual(hdr(b[k], 'server'), ['nginx']);
		}
		assert.match(b['/missing'], /^HTTP\/1\.1 404/);
		assert.deepEqual(hdr(b['/app'], 'x-powered-by'), []);
		assert.deepEqual(hdr(b['/app'], 'set-cookie'), ['sid=abc; Path=/; Secure; HttpOnly; SameSite=Lax']);
		// location 에 add_header 가 있으면 server 의 것이 하나도 안 붙는다 — 점검이 그것을 잡는다
		assert.deepEqual(hdr(b['/own'], 'content-security-policy'), []);
		const r = S.analyze(b['/own'], { https: true });
		for (const h of ['Content-Security-Policy', 'Strict-Transport-Security', 'X-Frame-Options', 'X-Content-Type-Options']) assert.ok(r.findings.some((f) => f.header === h && f.level !== 'ok' && f.level !== 'info'), h);
	}
});

it('헤더 읽기: curl -i·-v·-L, 개발자 도구 복사, 접힌 줄', () => {
	const v = S.parseResponse('* Connected to example.com\n* SSL connection using TLSv1.3\n> GET / HTTP/2\n> Host: example.com\n>\n< HTTP/2 301\n< location: /a\n<\n< HTTP/2 200\n< x-frame-options: DENY\n< set-cookie: a=1\n< set-cookie: b=2\n<\n{ [5 bytes data]\n');
	assert.equal(v.status, 'HTTP/2 200');
	assert.equal(v.responses, 2);
	assert.equal(v.https, true);
	assert.deepEqual(v.headers, [{ name: 'x-frame-options', value: 'DENY' }, { name: 'set-cookie', value: 'a=1' }, { name: 'set-cookie', value: 'b=2' }]);
	assert.match(v.notes[0], /마지막 응답 \(HTTP\/2 200\)/);
	const d = S.parseResponse('content-security-policy:\ndefault-src \'self\'\nx-content-type-options:\nnosniff\n');
	assert.deepEqual(d.headers.map((h) => [h.name, h.value]), [['content-security-policy', "default-src 'self'"], ['x-content-type-options', 'nosniff']]);
	const f = S.parseResponse("HTTP/1.1 200 OK\r\nContent-Security-Policy: default-src 'self';\r\n  img-src *\r\n\r\n");
	assert.equal(f.headers[0].value, "default-src 'self'; img-src *");
	assert.equal(f.https, undefined);
	assert.equal(S.parseResponse('HTTP/1.1 100 Continue\n\nHTTP/1.1 200 OK\nA: 1\n').responses, 1);
});

it('예시: 흔한 실수를 다 짚는다', () => {
	const r = S.analyze(S.SAMPLE);
	const has = (header, re, level) => assert.ok(levels(r).some((f) => f.header === header && re.test(f.title) && (!level || f.level === level)), `${header} ${re}`);
	has('CSP script-src', /'unsafe-inline' — 인라인 스크립트/, 'bad');
	has('CSP script-src', /cdn\.jsdelivr\.net — 누구나 올린/, 'warn');
	has('Content-Security-Policy', /object-src 'none' 없음/, 'warn');
	has('Content-Security-Policy', /base-uri 없음/);
	has('Strict-Transport-Security', /max-age 1일 — 짧음/, 'warn');
	has('X-Frame-Options', /값이 여럿 \(DENY, SAMEORIGIN\)/, 'warn');
	has('X-XSS-Protection', /1; mode=block/, 'info');
	has('Referrer-Policy', /no-referrer-when-downgrade/, 'warn');
	has('Permissions-Policy', /Feature-Policy 의 'none' 꼴/, 'bad');
	has('x-powered-by', /Express — 쓰는 기술/, 'warn');
	has('server', /nginx\/1\.24\.0 — 제품·버전/, 'warn');
	has('Set-Cookie: theme', /저장하지 않음: SameSite=None 은 Secure/, 'bad');
	has('Set-Cookie: JSESSIONID', /Secure 없음/, 'bad');
	has('Cache-Control', /private·no-store 가 없음/, 'warn');
	assert.equal(r.parsed.https, true, 'HTTP/2 면 https 로 짐작');
	assert.ok(r.score.bad >= 5);
	// 권장 설정: 빠진 지시어만 채우고 나머지는 그대로
	const rec = S.recommend(r);
	assert.equal(rec.csp, "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src * data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'");
	assert.equal(rec.referrer, 'strict-origin-when-cross-origin');
	assert.equal(rec.permissions, 'camera=(), microphone=(), geolocation=()');
	assert.equal(rec.xfo, 'DENY');
	// CSP 가 없으면 Report-Only 시작점
	const empty = S.recommend(S.analyze('HTTP/2 200\nx: 1\n'));
	assert.equal(empty.csp, S.BASE_CSP);
	assert.equal(empty.reportOnly, true);
	assert.match(S.springSnippet(empty), /\.reportOnly\(\)/);
	assert.match(S.nginxSnippet(empty), /Content-Security-Policy-Report-Only/);
});

it('좋은 설정은 경고가 없다', () => {
	const good = `HTTP/2 200
content-security-policy: default-src 'self'; script-src 'nonce-r4nd0mN0nceValue123' 'strict-dynamic'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'
strict-transport-security: max-age=63072000; includeSubDomains; preload
x-content-type-options: nosniff
referrer-policy: strict-origin-when-cross-origin
permissions-policy: camera=(), geolocation=(self "https://maps.example.com")
cross-origin-opener-policy: same-origin
set-cookie: __Host-SID=1; Path=/; Secure; HttpOnly; SameSite=Lax
cache-control: no-store
`;
	const r = S.analyze(good);
	const bad = levels(r).filter((f) => f.level === 'bad' || f.level === 'warn');
	assert.deepEqual(bad, []);
	assert.equal(r.score.bad + r.score.warn, 0);
});

it('CSP 해석: 지시어 이름은 대소문자 무시·겹치면 앞의 것, 쉼표는 정책 여럿, 오타와 따옴표 빠진 키워드', () => {
	const p = S.parsePolicy("SCRIPT-SRC 'self'; script-src *; scirpt-src 'none'; img-src");
	assert.deepEqual(p.map.get('script-src'), ["'self'"]);
	assert.deepEqual(p.duplicates, ['script-src']);
	assert.deepEqual(p.unknown, ['scirpt-src']);
	assert.deepEqual(p.map.get('img-src'), []);
	assert.equal(S.splitPolicies("a-src 'self', b-src 'none'").length, 2);
	const r = S.analyze("HTTP/2 200\ncontent-security-policy: scirpt-src 'none'; script-src self 'unsafe-inline' 'nonce-abc'\n");
	assert.ok(r.directives.find((d) => d.name === 'scirpt-src').notes.some((n) => n.fix === 'script-src 의 오타?'));
	const sn = r.directives.find((d) => d.name === 'script-src').notes;
	assert.ok(sn.some((n) => /self 는 작은따옴표/.test(n.title) && n.level === 'bad'));
	assert.ok(sn.some((n) => /nonce 가 짧음/.test(n.title)));
	assert.ok(sn.some((n) => /무시됨 \(옛 브라우저용/.test(n.title) && n.level === 'ok'));
});

it('출처 맞추기 (CSP 3): *·스킴·호스트·포트·경로·self 의 https 올리기', () => {
	const self = 'http://a.example:8080';
	const m = (vals, url) => S.urlMatches(vals, url, self);
	assert.equal(m(['*'], 'https://x.test/a.js'), true);
	assert.equal(m(['*'], 'data:text/javascript,1'), false);
	assert.equal(m(["'self'"], 'http://a.example:8080/x'), true);
	assert.equal(m(["'self'"], 'http://a.example:8081/x'), false);
	assert.equal(m(['http:'], 'https://b.test/'), true);
	assert.equal(m(['https:'], 'http://b.test/'), false);
	assert.equal(m(['*.cdn.test'], 'http://x.cdn.test/a.js'), true);
	assert.equal(m(['*.cdn.test'], 'http://cdn.test/a.js'), false);
	assert.equal(m(['cdn.test:*'], 'http://cdn.test:9999/a.js'), true);
	assert.equal(m(['https://cdn.test/js/'], 'https://cdn.test/js/a.js'), true);
	assert.equal(m(['https://cdn.test/js/'], 'https://cdn.test/jsx/a.js'), false);
	assert.equal(m(['https://cdn.test/js/a.js'], 'https://cdn.test/js/a.js'), true);
	assert.equal(m(['https://cdn.test/js/a.js'], 'https://cdn.test/js/b.js'), false);
	assert.equal(m(['cdn.test'], 'https://cdn.test/a.js'), true, 'http 문서의 스킴 없는 호스트는 https 도');
	assert.equal(m(["'none'"], 'http://a.example:8080/'), false);
});

it('Referrer-Policy: 마지막으로 알아듣는 값, 기본값, https → http 로 내려갈 때', () => {
	assert.deepEqual(S.referrerPolicy(['no-referrer, origin']), { policy: 'origin', unknown: [] });
	assert.deepEqual(S.referrerPolicy(['origin, foo']), { policy: 'origin', unknown: ['foo'] });
	assert.deepEqual(S.referrerPolicy(['ORIGIN']), { policy: 'origin', unknown: [] });
	assert.deepEqual(S.referrerPolicy(['']), { policy: null, unknown: [] });
	const from = 'https://a.test/p?q=1#x';
	assert.equal(S.referrerSent(null, from, 'http://b.test/'), null);
	assert.equal(S.referrerSent(null, from, 'https://b.test/'), 'https://a.test/');
	assert.equal(S.referrerSent(null, from, 'https://a.test/z'), 'https://a.test/p?q=1');
	assert.equal(S.referrerSent('no-referrer-when-downgrade', from, 'https://b.test/'), 'https://a.test/p?q=1');
	assert.equal(S.referrerSent('no-referrer-when-downgrade', from, 'http://b.test/'), null);
	assert.equal(S.referrerSent('origin-when-cross-origin', from, 'http://b.test/'), 'https://a.test/');
	assert.equal(S.referrerSent('strict-origin', from, 'http://a.test/'), null);
	assert.equal(S.referrerSent('unsafe-url', 'https://u:p@a.test/p#x', 'http://b.test/'), 'https://a.test/p');
});

it('쿠키: 앞 붙임 규칙(대소문자 무시), 브라우저마다 다른 것, 지우기', () => {
	const v = (raw, ctx, e) => S.cookieVerdict(S.parseSetCookie(raw), ctx, e);
	const https = { https: true, host: 'app.example.com' };
	assert.equal(v('__Host-a=1; Path=/; Secure', https).stored, true);
	assert.equal(v('__HOST-a=1; Path=/; Secure; Domain=example.com', https).stored, false);
	assert.equal(v('__host-a=1; Path=/x; Secure', https).stored, false);
	assert.equal(v('__secure-a=1', https).stored, false);
	assert.equal(v('a=1; Domain=example.com', https).stored, true);
	assert.equal(v('a=1; Domain=other.com', https).stored, false);
	assert.equal(v('a=1; Domain=.example.com', https).stored, true);
	assert.equal(v('a=1; SameSite=None', https).stored, false);
	assert.equal(v('a=1; Max-Age=0', https).stored, false);
	assert.equal(v('a=1; Max-Age=10; Expires=Thu, 01 Jan 2004 00:00:00 GMT', https).stored, true, 'Max-Age 가 이김');
	for (const e of ['chromium', 'firefox', 'webkit']) assert.equal(v('a=1; Secure', { https: false, host: 'localhost' }, e).stored, e !== 'webkit', e);
	assert.equal(v('a=1; Secure', { https: false, host: 'app.test' }, 'chromium').stored, false);
	for (const e of ['chromium', 'firefox', 'webkit']) assert.equal(v('a=1; Partitioned', https, e).stored, e !== 'chromium', e);
	const c = S.parseSetCookie('sid=1; path=/; secure; SAMESITE=strict; Max-Age=999999999');
	assert.equal(c.attrs.get('samesite'), 'strict');
	const f = S.cookieFindings(c, true);
	assert.ok(f.some((x) => /HttpOnly 없음/.test(x.title) && x.level === 'warn'));
	assert.ok(f.some((x) => /400일로 줄임/.test(x.title)));
	assert.ok(f.some((x) => /__Host-sid/.test(x.title)));
	// 일부 브라우저만 거부하면 그 이름을
	assert.ok(S.cookieFindings(S.parseSetCookie('p=1; Partitioned'), true).some((x) => x.level === 'bad' && /^Chrome 가 저장하지 않음/.test(x.title)));
	assert.equal(S.parseSetCookie('novalue'), null);
});

it('HSTS·Permissions-Policy·X-Frame-Options 해석', () => {
	assert.deepEqual(S.parseHsts('max-age="31536000"; includeSubDomains'), { maxAge: 31536000, includeSubDomains: true, preload: false, errors: [] });
	assert.match(S.parseHsts('includeSubDomains').errors[0], /max-age 가 없음/);
	assert.match(S.parseHsts('max-age=1; max-age=2').errors[0], /두 번/);
	assert.match(S.parseHsts('max-age=abc').errors[0], /숫자가 아님/);
	assert.deepEqual(S.parsePermissions('camera=(), geolocation=(self "https://a.test"), fullscreen=*').features.map((f) => [f.name, f.allow]), [['camera', []], ['geolocation', ['self', '"https://a.test"']], ['fullscreen', ['*']]]);
	assert.match(S.parsePermissions("camera 'none'").error, /Feature-Policy 의 'none' 꼴 — Permissions-Policy 는 camera=\(\)/);
	assert.match(S.parsePermissions('camera').error, /이름=값/);
	assert.match(S.parsePermissions('camera=(https://a.test)').error, /큰따옴표/);
	assert.deepEqual(S.xfoValues(['sameorigin, deny', 'DENY']), ['SAMEORIGIN', 'DENY', 'DENY']);
	const r = S.analyze('HTTP/2 200\nstrict-transport-security: max-age=31536000; preload\npermissions-policy: camera=*\n');
	assert.ok(r.findings.some((f) => /preload 목록/.test(f.title)));
	assert.ok(r.findings.some((f) => /camera=\* — 모든 iframe/.test(f.title)));
	assert.ok(S.analyze('HTTP/1.1 200\nstrict-transport-security: max-age=31536000\n', { https: false }).findings.some((f) => /http 응답의 HSTS 는 브라우저가 무시/.test(f.title)));
});
