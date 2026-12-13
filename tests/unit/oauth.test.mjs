import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { pkceChallenge, checkVerifier, randomToken, buildAuthUrl, parseOAuthUrl, tokenCurl, readDiscovery, checkIdToken, halfHash } from '../../src/lib/oauth.ts';

// keycloak/ 는 실제 Keycloak 26 에서 합성 렐름으로 인가 코드 + PKCE 흐름을 돌린 결과 (fixtures/oauth/make.sh)
const kc = (f) => readFileSync(new URL('../fixtures/oauth/keycloak/' + f, import.meta.url), 'utf8');
const flow = JSON.parse(kc('flow.json'));
const tokens = JSON.parse(kc('token-response.json'));

describe('PKCE', () => {
	test('openssl dgst -sha256 | base64url 과 같다', () => {
		expect(pkceChallenge('dBjftJeZ4CVP-mJ92K3P8uCqJoSrJ2usnnr0vDiQ9wQ')).toBe('SAa7WFWV1D4sGvmT_shb6xgNFYM7nqEW4X4zr0YNTH8');
		expect(pkceChallenge('abc', 'plain')).toBe('abc');
	});
	test('openssl 로 만든 값과 같다 (make.sh)', () => {
		expect(pkceChallenge(flow.codeVerifier)).toBe(flow.codeChallenge);
	});
	test('verifier 규칙', () => {
		expect(checkVerifier(randomToken())).toEqual([]);
		expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(checkVerifier('short').map((i) => i.msg)).toEqual(['너무 짧습니다 (5자, 최소 43자)']);
		expect(checkVerifier('a'.repeat(43) + '+/').map((i) => i.msg)).toEqual([expect.stringContaining('"+" "/"')]);
	});
});

describe('인가 URL', () => {
	test('만들기: Keycloak 에 보낸 것과 같은 URL', () => {
		const u = buildAuthUrl({
			endpoint: 'http://localhost:18080/realms/demo/protocol/openid-connect/auth',
			responseType: 'code',
			clientId: 'web-app',
			redirectUri: 'http://localhost:3000/callback',
			scope: 'openid profile email',
			state: flow.state,
			nonce: flow.nonce,
			codeChallenge: flow.codeChallenge
		});
		expect(u).toBe(flow.authorizeUrl);
	});
	test('요청 읽기: 문제 없는 요청', () => {
		const r = parseOAuthUrl(flow.authorizeUrl);
		expect(r.kind).toBe('authorize');
		expect(r.issues).toEqual([]);
		expect(r.params.find((p) => p.key === 'scope').value).toBe('openid profile email');
	});
	test('요청 읽기: implicit·PKCE 없음·state 없음·http redirect', () => {
		const r = parseOAuthUrl('https://as.example.com/authorize?response_type=id_token%20token&client_id=spa&redirect_uri=http://app.example.com/cb&scope=openid');
		const msgs = r.issues.map((i) => `${i.level}:${i.msg}`);
		expect(msgs).toEqual([
			expect.stringMatching(/^warning:state 가 없습니다/),
			expect.stringMatching(/^warning:response_type 에 token/),
			expect.stringMatching(/^error:id_token 을 URL 로/),
			expect.stringMatching(/^warning:redirect_uri 가 http/)
		]);
	});
	test('base64 로 만든 잘못된 code_challenge', () => {
		const r = parseOAuthUrl('https://as.example.com/authorize?response_type=code&client_id=a&state=s&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw%2BcM%3D&code_challenge_method=S256');
		expect(r.issues.map((i) => i.msg)).toEqual([expect.stringContaining('redirect_uri 가 없습니다'), expect.stringContaining('일반 base64 글자')]);
	});
});

describe('콜백 읽기 (Keycloak 이 돌려준 것)', () => {
	test('성공: state·iss 확인', () => {
		const r = parseOAuthUrl(flow.callbackUrl, { state: flow.state, issuer: flow.issuer });
		expect(r.kind).toBe('callback');
		expect(r.params.map((p) => p.key)).toEqual(['state', 'session_state', 'iss', 'code']);
		expect(r.issues.map((i) => i.level)).toEqual(['ok', 'info']);
		expect(parseOAuthUrl(flow.callbackUrl, { state: 'other' }).issues[0]).toMatchObject({ level: 'error' });
		expect(parseOAuthUrl(flow.callbackUrl, { issuer: 'https://evil.example' }).issues.some((i) => /mix-up/.test(i.msg))).toBe(true);
	});
	test('prompt=none → login_required', () => {
		const r = parseOAuthUrl(flow.loginRequiredUrl, { state: flow.state });
		expect(r.kind).toBe('error');
		expect(r.issues[0].msg).toMatch(/^login_required: prompt=none 인데 로그인돼 있지 않습니다/);
	});
	test('PKCE 없이 → invalid_request', () => {
		const r = parseOAuthUrl(flow.noPkceUrl);
		expect(r.issues[0].msg).toMatch(/^invalid_request:/);
		expect(r.params.find((p) => p.key === 'error_description').value).toBe('Missing parameter: code_challenge_method');
	});
	test('쿼리만 붙여 넣어도', () => {
		expect(parseOAuthUrl('code=abc&state=x', { state: 'x' }).kind).toBe('callback');
		expect(parseOAuthUrl('#access_token=t&token_type=Bearer').issues[0].msg).toMatch(/implicit/);
	});
});

test('토큰 요청 curl: 시크릿은 환경 변수로', () => {
	const base = { tokenEndpoint: 'https://as.example.com/token', clientId: 'web', redirectUri: 'https://app.example.com/cb', code: 'C', codeVerifier: 'V' };
	expect(tokenCurl({ ...base, auth: 'none' })).toBe(
		"curl -X POST 'https://as.example.com/token' \\\n  -d grant_type=authorization_code \\\n  --data-urlencode code='C' \\\n  --data-urlencode redirect_uri='https://app.example.com/cb' \\\n  --data-urlencode client_id='web' \\\n  --data-urlencode code_verifier='V'"
	);
	expect(tokenCurl({ ...base, auth: 'basic' })).toContain(`-u 'web'":$CLIENT_SECRET"`);
	expect(tokenCurl({ ...base, auth: 'post' })).toContain('"client_secret=$CLIENT_SECRET"');
});

describe('discovery', () => {
	test('Keycloak', () => {
		const d = readDiscovery(kc('discovery.json'));
		expect(d).toMatchObject({ kind: 'oidc', issuer: flow.issuer });
		expect(d.endpoints.slice(0, 4)).toEqual([
			['인가', 'http://localhost:18080/realms/demo/protocol/openid-connect/auth'],
			['토큰', 'http://localhost:18080/realms/demo/protocol/openid-connect/token'],
			['UserInfo', 'http://localhost:18080/realms/demo/protocol/openid-connect/userinfo'],
			['JWKS (공개 키)', 'http://localhost:18080/realms/demo/protocol/openid-connect/certs']
		]);
		expect(d.lists.find(([k]) => k === 'PKCE 방식')[1]).toContain('S256');
		const msgs = d.issues.map((i) => i.msg);
		expect(msgs).toContain('PKCE S256 지원');
		expect(msgs).toContain('콜백에 iss 파라미터를 붙입니다 (RFC 9207). 콜백의 iss 를 issuer 와 비교하세요.');
		expect(d.issues.filter((i) => i.level === 'error')).toEqual([]);
	});
	test('문제 있는 문서 (합성)', () => {
		const d = readDiscovery(JSON.stringify({ issuer: 'http://as.example.com/', authorization_endpoint: 'http://as.example.com/auth', jwks_uri: 'http://as.example.com/jwks', id_token_signing_alg_values_supported: ['none', 'RS256'], response_types_supported: ['code', 'token'], code_challenge_methods_supported: ['plain'] }));
		const levels = Object.fromEntries(d.issues.map((i) => [i.msg.slice(0, 15), i.level]));
		expect(Object.values(levels)).toContain('error');
		expect(d.issues.map((i) => i.msg).join('\n')).toMatch(/https 가 아닙니다[\s\S]*\/ 로 끝납니다[\s\S]*subject_types_supported 가 없습니다[\s\S]*S256 을 지원하지 않습니다[\s\S]*implicit[\s\S]*none 을 허용/);
		expect(() => readDiscovery('{}')).toThrow(/discovery/);
	});
});

describe('id_token 검사 (Keycloak 이 발급한 토큰)', () => {
	const x = { issuer: flow.issuer, clientId: 'web-app', nonce: flow.nonce, accessToken: tokens.access_token, now: flow.now + 5, keys: kc('jwks.json') };
	test('모두 통과', () => {
		const r = checkIdToken(tokens.id_token, x);
		expect(r.payload).toMatchObject({ preferred_username: 'alice', email: 'alice@example.test', azp: 'web-app' });
		expect(r.checks.filter((c) => c.ok === false)).toEqual([]);
		expect(r.checks.map((c) => c.label)).toEqual(['서명', 'iss', 'aud', 'azp', 'exp', 'iat', 'auth_time', 'nonce', 'at_hash']);
		expect(r.checks[0].detail).toMatch(/^RS256 서명이 맞습니다 \(kid /);
	});
	test('틀린 값은 잡는다', () => {
		const bad = (o) => checkIdToken(tokens.id_token, { ...x, ...o }).checks.filter((c) => c.ok === false).map((c) => c.label);
		expect(bad({ issuer: flow.issuer + '/' })).toEqual(['iss']);
		expect(bad({ clientId: 'other' })).toEqual(['aud', 'azp']);
		expect(bad({ nonce: 'x' })).toEqual(['nonce']);
		expect(bad({ accessToken: tokens.access_token + 'x' })).toEqual(['at_hash']);
		expect(bad({ now: flow.now + 3600 })).toEqual(['exp']);
		expect(bad({ now: flow.now - 3600 })).toEqual(['iat']);
		expect(bad({ maxAge: 10, now: flow.now + 600 })).toEqual(['exp', 'auth_time']);
		// 서명 바꾸기
		const [h, p, s] = tokens.id_token.split('.');
		const tampered = `${h}.${p}.${s.slice(0, -4)}AAAA`;
		expect(checkIdToken(tampered, x).checks[0]).toMatchObject({ ok: false, label: '서명' });
	});
	test('JWKS 없이도 클레임은 본다', () => {
		const r = checkIdToken(tokens.id_token, { now: flow.now });
		expect(r.checks[0]).toMatchObject({ ok: null, label: '서명' });
		expect(r.checks.filter((c) => c.ok === false)).toEqual([]);
	});
	test('access token 을 넣으면 typ 이 다르다고', () => {
		// Keycloak access token 헤더 typ 은 JWT 라 typ 대신 at_hash 가 없음을 본다
		const r = checkIdToken(tokens.access_token, { ...x, nonce: undefined });
		expect(r.payload.typ).toBe('Bearer');
	});
	test('형식 오류', () => {
		expect(() => checkIdToken('a.b')).toThrow(/세 부분/);
		expect(() => checkIdToken('a.b.c.d.e')).toThrow(/JWE/);
	});
});

test('halfHash: OIDC 규격 예시 (at_hash)', () => {
	// OIDC Core A.3 의 access_token 과 at_hash
	expect(halfHash('RS256', 'jHkWEdUXMU1BwAsC4vtUsZwnNvTIxEl0z9K3vx5KF0Y')).toBe('77QmUPtjPfzWtF2AnpK9RQ');
});
