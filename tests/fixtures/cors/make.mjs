// CORS 점검 정답표: 사례마다 서버 응답을 그대로 돌려주는 작은 서버(127.0.0.1:4802)를 띄우고,
// 다른 출처(http://localhost:4801) 페이지에서 실제 Chromium 이 fetch 하게 해서
// 통과 여부·사전 요청 여부·콘솔 오류 문구를 chrome.json 에 남긴다.
// 사용: PLAYWRIGHT=<playwright-core 의 index.mjs 경로> node tests/fixtures/cors/make.mjs
import http from 'node:http';
import { writeFileSync } from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');

const PAGE = 'http://localhost:4801';
const API = 'http://127.0.0.1:4802';
const O = PAGE;
// [이름, 요청{method, headers, credentials}, 사전 요청 상태, 사전 요청 헤더, 실제 응답 상태, 실제 응답 헤더]
const CASES = [
	['no-acao', {}, 200, '', 200, ''],
	['star', {}, 200, '', 200, 'Access-Control-Allow-Origin: *'],
	['exact', {}, 200, '', 200, `Access-Control-Allow-Origin: ${O}`],
	['mismatch', {}, 200, '', 200, 'Access-Control-Allow-Origin: https://other.example'],
	['trailing-slash', {}, 200, '', 200, `Access-Control-Allow-Origin: ${O}/`],
	['scheme-diff', {}, 200, '', 200, 'Access-Control-Allow-Origin: https://localhost:4801'],
	['duplicate', {}, 200, '', 200, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Origin: ${O}`],
	['comma-list', {}, 200, '', 200, `Access-Control-Allow-Origin: ${O}, https://other.example`],
	['cred-star', { credentials: 'include' }, 200, '', 200, 'Access-Control-Allow-Origin: *'],
	['cred-no-acac', { credentials: 'include' }, 200, '', 200, `Access-Control-Allow-Origin: ${O}`],
	['cred-acac-True', { credentials: 'include' }, 200, '', 200, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Credentials: True`],
	['cred-ok', { credentials: 'include' }, 200, '', 200, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Credentials: true`],
	['actual-500-no-acao', {}, 200, '', 500, ''],
	['put-not-allowed', { method: 'PUT' }, 204, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Methods: GET, POST`, 200, `Access-Control-Allow-Origin: ${O}`],
	['put-ok', { method: 'PUT' }, 204, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Methods: GET, PUT`, 200, `Access-Control-Allow-Origin: ${O}`],
	['put-methods-star', { method: 'PUT' }, 204, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Methods: *`, 200, `Access-Control-Allow-Origin: ${O}`],
	['cred-put-methods-star', { method: 'PUT', credentials: 'include' }, 204, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Credentials: true\nAccess-Control-Allow-Methods: *`, 200, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Credentials: true`],
	['patch-lowercase', { method: 'patch' }, 204, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Methods: GET, PATCH, patch`, 200, `Access-Control-Allow-Origin: ${O}`],
	['preflight-401', { headers: 'Authorization: Bearer x' }, 401, '', 200, `Access-Control-Allow-Origin: ${O}`],
	['preflight-401-with-acao', { headers: 'Authorization: Bearer x' }, 401, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Headers: Authorization`, 200, `Access-Control-Allow-Origin: ${O}`],
	['preflight-403-spring', { method: 'DELETE' }, 403, '', 200, `Access-Control-Allow-Origin: ${O}`],
	['preflight-404', { method: 'DELETE' }, 404, '', 200, `Access-Control-Allow-Origin: ${O}`],
	['preflight-redirect', { method: 'PUT' }, 302, `Location: ${API}/elsewhere\nAccess-Control-Allow-Origin: ${O}`, 200, `Access-Control-Allow-Origin: ${O}`],
	['preflight-no-acao', { method: 'PUT' }, 200, 'Access-Control-Allow-Methods: PUT', 200, `Access-Control-Allow-Origin: ${O}`],
	['header-not-allowed', { headers: 'X-Token: a' }, 204, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Headers: Content-Type`, 200, `Access-Control-Allow-Origin: ${O}`],
	['header-ok', { headers: 'X-Token: a' }, 204, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Headers: x-token`, 200, `Access-Control-Allow-Origin: ${O}`],
	['json-no-allow-headers', { method: 'POST', headers: 'Content-Type: application/json' }, 204, `Access-Control-Allow-Origin: ${O}`, 200, `Access-Control-Allow-Origin: ${O}`],
	['json-form-simple', { method: 'POST', headers: 'Content-Type: text/plain' }, 200, '', 200, `Access-Control-Allow-Origin: ${O}`],
	['auth-headers-star', { headers: 'Authorization: Bearer x' }, 204, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Headers: *`, 200, `Access-Control-Allow-Origin: ${O}`],
	['cred-headers-star', { headers: 'X-Token: a', credentials: 'include' }, 204, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Credentials: true\nAccess-Control-Allow-Headers: *`, 200, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Credentials: true`],
	['preflight-ok-actual-missing', { method: 'PUT' }, 204, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Methods: PUT`, 200, ''],
	['cred-preflight-no-acac', { method: 'PUT', credentials: 'include' }, 204, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Methods: PUT`, 200, `Access-Control-Allow-Origin: ${O}\nAccess-Control-Allow-Credentials: true`]
];

const lines = (s) => s.split('\n').filter(Boolean).flatMap((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]);
const seen = {};
const api = http.createServer((req, res) => {
	const name = decodeURIComponent(req.url.split('/')[2] ?? '');
	const c = CASES.find((x) => x[0] === name);
	if (!c) return res.writeHead(404).end();
	(seen[name] ??= []).push(req.method);
	if (req.method === 'OPTIONS') res.writeHead(c[2], lines(c[3])).end();
	else res.writeHead(c[4], lines(c[5]) ).end('ok');
});
const page = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>p</title>'));
await new Promise((r) => api.listen(4802, '127.0.0.1', r));
await new Promise((r) => page.listen(4801, 'localhost', r));

const browser = await chromium.launch();
const ctx = await browser.newContext();
const p = await ctx.newPage();
await p.goto(PAGE + '/');
const out = [];
for (const [name, req, pst, ph, rst, rh] of CASES) {
	const msgs = [];
	const on = (m) => m.type() === 'error' && /CORS|Access-Control/.test(m.text()) && msgs.push(m.text());
	p.on('console', on);
	const headers = Object.fromEntries((req.headers ?? '').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
	const url = `${API}/c/${name}`;
	const r = await p.evaluate(async ([url, init]) => {
		try {
			const res = await fetch(url, init);
			return { ok: true, status: res.status };
		} catch (e) {
			return { ok: false, error: String(e) };
		}
	}, [url, { method: req.method ?? 'GET', headers, credentials: req.credentials ?? 'same-origin', cache: 'no-store' }]);
	await p.waitForTimeout(150);
	p.off('console', on);
	out.push({
		name,
		input: { pageOrigin: PAGE, url, method: req.method ?? 'GET', headers: req.headers ?? '', credentials: req.credentials ?? 'same-origin', preflightStatus: pst, preflightHeaders: ph, responseHeaders: rh, readHeaders: '' },
		actualStatus: rst,
		chrome: { allowed: r.ok, requests: seen[name] ?? [], console: msgs.map((m) => m.replaceAll(API, 'http://127.0.0.1:4802').trim()) }
	});
}
const version = browser.version();
await browser.close();
api.close();
page.close();
writeFileSync(new URL('./chrome.json', import.meta.url), JSON.stringify({ chromium: version, cases: out }, null, 1) + '\n');
for (const c of out) console.log(c.chrome.allowed ? 'PASS' : 'FAIL', c.name.padEnd(28), c.chrome.requests.join(','), '|', (c.chrome.console[0] ?? '').replace(/^.*blocked by CORS policy: /, '').slice(0, 150));
