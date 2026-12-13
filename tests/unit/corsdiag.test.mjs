import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { checkCors } from '../../src/lib/http.ts';
import { parseCorsMessages, fillFromPaste, nginxCors } from '../../src/lib/corsdiag.ts';

// tests/fixtures/cors/make.mjs: 사례마다 실제 Chromium 이 막았는지와 콘솔 문구
const F = (f) => readFileSync(new URL(`../fixtures/cors/${f}`, import.meta.url), 'utf8');
const chrome = JSON.parse(F('chrome.json'));

describe('실제 Chromium 과 같은 판정', () => {
	it('checkCors 의 통과·차단과 사전 요청 여부', () => {
		expect(chrome.cases.length).toBeGreaterThan(30);
		const want = chrome.cases.map((c) => `${c.name} ${c.chrome.allowed ? '통과' : '차단'} ${c.chrome.requests[0] === 'OPTIONS' ? '사전요청' : '-'}`);
		const got = chrome.cases.map((c) => {
			const r = checkCors(c.input);
			return `${c.name} ${r.allowed ? '통과' : '차단'} ${r.preflight ? '사전요청' : '-'}`;
		});
		expect(got).toEqual(want);
	});
	it('콘솔 문구를 모두 알아봄', () => {
		const KIND = {
			'no-acao': 'no-acao', mismatch: 'acao-mismatch', 'trailing-slash': 'acao-mismatch', 'scheme-diff': 'acao-mismatch', duplicate: 'acao-multiple', 'comma-list': 'acao-multiple',
			'cred-star': 'acao-wildcard-cred', 'cred-no-acac': 'acac-not-true', 'cred-acac-True': 'acac-not-true', 'actual-500-no-acao': 'no-acao', 'put-not-allowed': 'method-not-allowed',
			'cred-put-methods-star': 'method-not-allowed', 'patch-lowercase': 'no-acao', 'preflight-401': 'no-acao', 'preflight-401-with-acao': 'preflight-status', 'preflight-403-spring': 'no-acao',
			'preflight-404': 'no-acao', 'preflight-redirect': 'preflight-redirect', 'preflight-no-acao': 'no-acao', 'header-not-allowed': 'header-not-allowed', 'json-no-allow-headers': 'header-not-allowed',
			'cred-headers-star': 'header-not-allowed', 'preflight-ok-actual-missing': 'no-acao', 'cred-preflight-no-acac': 'acac-not-true'
		};
		const failed = chrome.cases.filter((c) => !c.chrome.allowed);
		expect(failed.map((c) => c.name).sort()).toEqual(Object.keys(KIND).sort());
		for (const c of failed) {
			const [m] = parseCorsMessages(c.chrome.console.join('\n'));
			expect(`${c.name} ${m?.kind}`).toBe(`${c.name} ${KIND[c.name]}`);
			expect(m.url).toBe(c.input.url);
			expect(m.origin).toBe(c.input.pageOrigin);
		}
	});
	it('값과 사전 요청 구분', () => {
		const byName = Object.fromEntries(chrome.cases.map((c) => [c.name, parseCorsMessages(c.chrome.console.join('\n'))[0]]));
		expect(byName['trailing-slash']).toMatchObject({ value: 'http://localhost:4801/', preflight: false });
		expect(byName['trailing-slash'].detail).toMatch(/끝의 \//);
		expect(byName['put-not-allowed']).toMatchObject({ value: 'PUT', preflight: true });
		expect(byName['json-no-allow-headers']).toMatchObject({ value: 'content-type' });
		expect(byName['preflight-401']).toMatchObject({ kind: 'no-acao', preflight: true });
		expect(byName['preflight-401'].title).toMatch(/사전 요청/);
		expect(byName['actual-500-no-acao'].preflight).toBe(false);
		expect(byName['cred-acac-True'].value).toBe('True');
	});
	it('메시지로 입력 채우기', () => {
		const f = fillFromPaste(chrome.cases.find((c) => c.name === 'json-no-allow-headers').chrome.console[0] + '\nTypeError: Failed to fetch');
		expect(f.patch).toMatchObject({ pageOrigin: 'http://localhost:4801', url: 'http://127.0.0.1:4802/c/json-no-allow-headers', headers: 'Content-Type: application/json' });
		expect(f.messages).toHaveLength(1);
		expect(fillFromPaste(chrome.cases.find((c) => c.name === 'cred-star').chrome.console[0]).patch.credentials).toBe('include');
	});
});

describe('다른 브라우저 문구', () => {
	it('Firefox Reason', () => {
		const m = parseCorsMessages(
			[
				"Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at https://api.example.test/items. (Reason: CORS header 'Access-Control-Allow-Origin' missing). Status code: 403.",
				"Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at https://api.example.test/items. (Reason: missing token 'x-token' in CORS header 'Access-Control-Allow-Headers' from CORS preflight channel).",
				"Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at https://api.example.test/items. (Reason: Credential is not supported if the CORS header 'Access-Control-Allow-Origin' is '*')."
			].join('\n')
		);
		expect(m.map((x) => `${x.browser} ${x.kind} ${x.value ?? ''}`)).toEqual(['Firefox no-acao ', 'Firefox header-not-allowed x-token', 'Firefox acao-wildcard-cred ']);
		expect(m[0].url).toBe('https://api.example.test/items');
	});
	it('Safari', () => {
		const m = parseCorsMessages('Preflight response is not successful. Status code: 401\nFetch API cannot load https://api.example.test/items due to access control checks.');
		expect(m.map((x) => `${x.kind} ${x.value ?? ''}`)).toEqual(['preflight-status 401', 'unknown ']);
	});
	it('Failed to fetch 만 있으면', () => {
		expect(parseCorsMessages('TypeError: Failed to fetch')[0].kind).toBe('network');
		expect(parseCorsMessages('그냥 글')).toEqual([]);
	});
});

describe('curl 출력으로 채우기', () => {
	it('curl -v 사전 요청 (출처가 허용 목록에 없음)', () => {
		const f = fillFromPaste(F('curl-preflight-denied.txt'));
		expect(f.patch).toMatchObject({ pageOrigin: 'http://127.0.0.1:4804', url: 'http://127.0.0.1/api/items', method: 'PUT', preflightStatus: 204, sameHeaders: true });
		expect(f.patch.headers).toBe('authorization: …\ncontent-type: application/json');
		expect(f.patch.preflightHeaders).not.toMatch(/Allow-Origin/);
		const r = checkCors({ credentials: 'include', readHeaders: '', responseHeaders: '', ...f.patch });
		expect(r.allowed).toBe(false);
		expect(r.steps.find((s) => s.ok === false).title).toMatch(/Access-Control-Allow-Origin 이 없음/);
	});
	it('curl -v 실제 요청', () => {
		const f = fillFromPaste(F('curl-put-ok.txt'));
		expect(f.patch).toMatchObject({ pageOrigin: 'http://localhost:4801', method: 'PUT', sameHeaders: false });
		expect(f.patch.headers).toMatch(/Authorization: Bearer x/);
		expect(f.patch.responseHeaders).toMatch(/^Access-Control-Allow-Origin: http:\/\/localhost:4801$/m);
	});
	it('curl 명령 + -i 응답', () => {
		const text = "curl -i -X OPTIONS 'http://127.0.0.1/api/items' -H 'Origin: http://localhost:4801' -H 'Access-Control-Request-Method: DELETE'\n" + F('curl-i-preflight.txt');
		const f = fillFromPaste(text);
		expect(f.patch).toMatchObject({ method: 'DELETE', preflightStatus: 204, pageOrigin: 'http://localhost:4801' });
		expect(f.patch.preflightHeaders).toMatch(/Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS/);
	});
	it('응답 헤더만', () => {
		const f = fillFromPaste(F('curl-i-preflight.txt'));
		expect(f.patch.preflightStatus).toBe(204);
		expect(f.patch.preflightHeaders).not.toMatch(/Server|Date/);
		const g = fillFromPaste('access-control-allow-origin: *\ncontent-type: text/plain');
		expect(g.patch.responseHeaders).toBe('access-control-allow-origin: *');
		expect(g.notes.join()).toMatch(/200/);
	});
});

describe('nginx 설정', () => {
	it('nginx.mjs 로 Chromium 에서 확인한 설정과 같음', () => {
		const conf = nginxCors({ pageOrigin: 'http://localhost:4801', url: 'http://127.0.0.1:4803/api/items', method: 'PUT', headers: 'Authorization: Bearer x\nContent-Type: application/json', credentials: 'include', preflightStatus: 200, preflightHeaders: '', responseHeaders: '', readHeaders: 'X-Total-Count' }, { upstream: 'http://127.0.0.1:8080' });
		expect(conf + '\n').toBe(F('nginx-cors.conf'));
		const res = JSON.parse(F('nginx-chrome.json'));
		expect(Object.fromEntries(res.cases.map((c) => [c.name, c.ok]))).toEqual({ 'allowed-origin': true, 'other-origin': false, 'error-response': true, 'simple-get': true });
		expect(res.duplicateCheck).toHaveLength(1);
	});
	it('credentials 없으면 Allow-Credentials 없음, 출처 여럿', () => {
		const c = nginxCors({ pageOrigin: 'https://a.test', url: 'https://api.test/x', method: 'GET', headers: '', credentials: 'omit', preflightStatus: 200, preflightHeaders: '', responseHeaders: '', readHeaders: '' }, { origins: ['https://a.test', 'https://b.test'] });
		expect(c).not.toMatch(/add_header Access-Control-Allow-Credentials/);
		expect(c).toMatch(/"https:\/\/b\.test" \$http_origin;/);
		expect(c).toMatch(/Allow-Headers "Authorization, Content-Type"/);
	});
});
