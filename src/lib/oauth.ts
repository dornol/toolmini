// OAuth 2 · OpenID Connect 도우미: PKCE 만들기, 인가 URL 만들기·읽기(콜백 오류 설명 포함), discovery 문서 읽기, id_token 클레임 검사.
// 서명은 jwt.ts 로 검증한다 (JWKS 에서 kid 로 키 고르기). 아무것도 서버로 보내지 않는다.
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import { b64url, unb64url, parseKey, verifyToken } from './jwt.js';

const utf8 = (s: string) => new TextEncoder().encode(s);
type Level = 'error' | 'warning' | 'info' | 'ok';
export type Issue = { level: Level; msg: string };

// ── PKCE (RFC 7636) ──

/** 무작위 바이트를 base64url 로 (32바이트 → 43자) */
export function randomToken(bytes = 32, rnd: (b: Uint8Array<ArrayBuffer>) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
	return b64url(rnd(new Uint8Array(bytes)));
}

export function pkceChallenge(verifier: string, method: 'S256' | 'plain' = 'S256'): string {
	return method === 'plain' ? verifier : b64url(sha256(utf8(verifier)));
}

/** code_verifier 규칙: 43~128자, A-Z a-z 0-9 - . _ ~ */
export function checkVerifier(v: string): Issue[] {
	const out: Issue[] = [];
	if (v.length < 43) out.push({ level: 'error', msg: `너무 짧습니다 (${v.length}자, 최소 43자)` });
	if (v.length > 128) out.push({ level: 'error', msg: `너무 깁니다 (${v.length}자, 최대 128자)` });
	const bad = [...new Set(v.replace(/[A-Za-z0-9\-._~]/g, ''))];
	if (bad.length) out.push({ level: 'error', msg: `쓸 수 없는 글자: ${bad.map((c) => JSON.stringify(c)).join(' ')} (A-Z a-z 0-9 - . _ ~ 만)` });
	return out;
}

// ── 인가 요청 URL ──

export type AuthRequest = {
	endpoint: string;
	clientId: string;
	redirectUri: string;
	scope: string;
	responseType: string;
	state?: string;
	nonce?: string;
	codeChallenge?: string;
	codeChallengeMethod?: 'S256' | 'plain';
	prompt?: string;
	extra?: [string, string][];
};

export function buildAuthUrl(r: AuthRequest): string {
	let u: URL;
	try {
		u = new URL(r.endpoint);
	} catch {
		throw new Error('authorization_endpoint 가 URL 이 아닙니다');
	}
	const set = (k: string, v: string | undefined) => {
		if (v) u.searchParams.set(k, v);
	};
	set('response_type', r.responseType);
	set('client_id', r.clientId);
	set('redirect_uri', r.redirectUri);
	set('scope', r.scope);
	set('state', r.state);
	set('nonce', r.nonce);
	if (r.codeChallenge) {
		set('code_challenge', r.codeChallenge);
		set('code_challenge_method', r.codeChallengeMethod ?? 'S256');
	}
	set('prompt', r.prompt);
	for (const [k, v] of r.extra ?? []) if (k) u.searchParams.set(k, v);
	// URLSearchParams 는 공백을 + 로 쓴다: scope 의 공백은 %20 이 더 널리 통한다
	return u.toString().replace(/\+/g, '%20');
}

// ── URL 읽기 (인가 요청 · 콜백) ──

const PARAM_DESC: Record<string, string> = {
	response_type: '받을 것: code(인가 코드), id_token·token(implicit), 조합은 hybrid',
	client_id: '앱(클라이언트) ID',
	redirect_uri: '로그인 뒤 돌아올 주소. 인가 서버에 등록한 값과 글자 하나까지 같아야 함',
	scope: '요청 권한. openid 가 있어야 OIDC(id_token)',
	state: 'CSRF 막기: 보낸 값과 돌아온 값이 같은지 앱이 확인',
	nonce: 'id_token 재사용 막기: id_token 의 nonce 클레임과 비교',
	code_challenge: 'PKCE: code_verifier 의 SHA-256 (base64url)',
	code_challenge_method: 'PKCE 방식: S256 권장, plain 은 쓰지 말 것',
	prompt: 'none(화면 없이) · login(다시 로그인) · consent(동의 다시) · select_account',
	max_age: '이 초 안에 로그인한 것만 인정 (id_token 의 auth_time 확인)',
	login_hint: '로그인 화면에 미리 채울 아이디',
	response_mode: '결과를 돌려주는 방식: query · fragment · form_post',
	acr_values: '요청하는 인증 강도',
	ui_locales: '로그인 화면 언어',
	audience: '(Auth0 등) access token 의 대상 API',
	resource: 'RFC 8707: access token 을 쓸 리소스 서버',
	code: '인가 코드: 토큰 엔드포인트에서 한 번만 바꿀 수 있고 곧 만료됨 (보통 1분 안팎)',
	access_token: 'access token (implicit 흐름: 주소창·기록에 남으므로 권장하지 않음)',
	id_token: 'ID 토큰 (JWT)',
	token_type: '토큰 종류 (보통 Bearer)',
	expires_in: 'access token 유효 시간(초)',
	iss: 'RFC 9207: 응답을 보낸 인가 서버. 기대한 issuer 와 같아야 함 (mix-up 공격 막기)',
	session_state: 'OIDC 세션 관리용 값',
	error: '오류 코드',
	error_description: '오류 설명 (사람이 읽는 글)',
	error_uri: '오류 설명 페이지'
};

export const ERROR_DESC: Record<string, string> = {
	invalid_request: '필수 파라미터가 빠졌거나 값이 잘못됐습니다. redirect_uri·response_type·PKCE 값을 확인하세요.',
	unauthorized_client: '이 클라이언트는 이 방식(grant·response_type)을 쓸 수 없게 설정돼 있습니다. 인가 서버의 클라이언트 설정에서 허용 흐름을 확인하세요.',
	access_denied: '사용자가 동의를 거절했거나 정책이 막았습니다.',
	unsupported_response_type: '인가 서버가 이 response_type 을 지원하지 않거나 이 클라이언트에 허용하지 않습니다.',
	invalid_scope: '모르는 scope 이거나 이 클라이언트에 허용되지 않은 scope 입니다.',
	server_error: '인가 서버 내부 오류입니다. 서버 로그를 보세요.',
	temporarily_unavailable: '인가 서버가 잠시 응답할 수 없습니다.',
	interaction_required: 'prompt=none 인데 사용자 화면(동의·추가 인증)이 필요합니다. prompt 없이 다시 보내세요.',
	login_required: 'prompt=none 인데 로그인돼 있지 않습니다 (세션 없음·쿠키 차단). 로그인 화면으로 다시 보내세요.',
	account_selection_required: 'prompt=none 인데 계정을 골라야 합니다.',
	consent_required: 'prompt=none 인데 동의가 필요합니다.',
	invalid_request_uri: 'request_uri 를 읽을 수 없습니다.',
	invalid_request_object: 'request 객체(JWT)가 잘못됐습니다.',
	request_not_supported: 'request 파라미터를 지원하지 않습니다.',
	registration_not_supported: 'registration 파라미터를 지원하지 않습니다.',
	invalid_client: '클라이언트 인증 실패: client_id·client_secret·인증 방식(basic/post)을 확인하세요.',
	invalid_grant: '인가 코드가 만료·재사용됐거나, redirect_uri 가 인가 요청 때와 다르거나, code_verifier 가 맞지 않습니다.',
	unsupported_grant_type: '이 grant_type 을 지원하지 않습니다.'
};

export type UrlParam = { key: string; value: string; where: 'query' | 'fragment'; desc?: string };
export type UrlInfo = { kind: 'authorize' | 'callback' | 'error' | 'unknown'; base: string; params: UrlParam[]; issues: Issue[] };

export function parseOAuthUrl(input: string, expect: { state?: string; issuer?: string } = {}): UrlInfo {
	const s = input.trim();
	let u: URL;
	try {
		u = new URL(s);
	} catch {
		// 쿼리만 붙여 넣은 경우: ?code=…&state=…
		u = new URL('https://callback.invalid/' + (s.startsWith('?') || s.startsWith('#') ? s : '?' + s));
	}
	const params: UrlParam[] = [];
	for (const [k, v] of u.searchParams) params.push({ key: k, value: v, where: 'query', desc: PARAM_DESC[k] });
	if (u.hash.length > 1) for (const [k, v] of new URLSearchParams(u.hash.slice(1))) params.push({ key: k, value: v, where: 'fragment', desc: PARAM_DESC[k] });
	const get = (k: string) => params.find((p) => p.key === k)?.value;
	const has = (k: string) => params.some((p) => p.key === k);
	const issues: Issue[] = [];
	const base = u.hostname === 'callback.invalid' ? '' : `${u.origin}${u.pathname}`;

	if (has('error')) {
		const e = get('error')!;
		issues.push({ level: 'error', msg: `${e}: ${ERROR_DESC[e] ?? '표준에 없는 오류 코드입니다. error_description 을 보세요.'}` });
		checkState(issues, get('state'), expect.state);
		return { kind: 'error', base, params, issues };
	}
	if (has('code') || has('access_token') || has('id_token')) {
		if (has('access_token')) issues.push({ level: 'warning', msg: 'access token 이 URL 로 왔습니다 (implicit 흐름). 브라우저 기록·Referer 로 샐 수 있어 OAuth 2.1·보안 BCP 는 쓰지 말라고 합니다. code + PKCE 로 바꾸세요.' });
		checkState(issues, get('state'), expect.state);
		const iss = get('iss');
		if (iss && expect.issuer && iss !== expect.issuer) issues.push({ level: 'error', msg: `iss(${iss})가 기대한 issuer(${expect.issuer})와 다릅니다. 다른 인가 서버의 응답일 수 있습니다 (mix-up).` });
		if (has('code')) issues.push({ level: 'info', msg: '인가 코드는 한 번만, 보통 1분 안에 토큰으로 바꿔야 합니다. 토큰 요청에는 인가 요청 때와 같은 redirect_uri 와 code_verifier 를 보내세요.' });
		return { kind: 'callback', base, params, issues };
	}
	if (has('response_type') || has('client_id')) {
		const rt = (get('response_type') ?? '').split(/\s+/);
		const scope = (get('scope') ?? '').split(/\s+/);
		if (!has('response_type')) issues.push({ level: 'error', msg: 'response_type 이 없습니다.' });
		if (!has('client_id')) issues.push({ level: 'error', msg: 'client_id 가 없습니다.' });
		if (!has('redirect_uri')) issues.push({ level: 'warning', msg: 'redirect_uri 가 없습니다. 등록된 주소가 하나뿐이면 생략할 수 있지만 OIDC 는 필수입니다.' });
		if (!has('state')) issues.push({ level: 'warning', msg: 'state 가 없습니다. 로그인 CSRF 를 막으려면 무작위 값을 넣고 콜백에서 비교하세요 (PKCE 를 쓰면 위험이 줄지만 여전히 권장).' });
		if (rt.includes('token')) issues.push({ level: 'warning', msg: 'response_type 에 token 이 있습니다 (implicit). 보안 BCP·OAuth 2.1 은 code + PKCE 를 권장합니다.' });
		if (rt.includes('code') && !has('code_challenge')) issues.push({ level: 'warning', msg: 'PKCE(code_challenge)가 없습니다. 공개 클라이언트(SPA·모바일)는 필수, 서버 앱에도 권장됩니다.' });
		if (get('code_challenge_method') === 'plain') issues.push({ level: 'warning', msg: 'code_challenge_method=plain 은 verifier 를 그대로 보냅니다. S256 을 쓰세요.' });
		if (has('code_challenge') && !has('code_challenge_method')) issues.push({ level: 'warning', msg: 'code_challenge_method 가 없으면 plain 으로 봅니다. S256 을 명시하세요.' });
		const cc = get('code_challenge');
		if (cc && !/^[A-Za-z0-9_-]{43}$/.test(cc) && get('code_challenge_method') !== 'plain') issues.push({ level: 'error', msg: `S256 code_challenge 는 base64url 43자여야 합니다 (지금 ${cc.length}자${/[+/=]/.test(cc) ? ', 일반 base64 글자(+ / =)가 섞임' : ''}).` });
		if (rt.includes('id_token') && !has('nonce')) issues.push({ level: 'error', msg: 'id_token 을 URL 로 받는 흐름(implicit·hybrid)은 nonce 가 필수입니다.' });
		if (!scope.includes('openid') && (rt.includes('id_token') || has('nonce'))) issues.push({ level: 'warning', msg: 'scope 에 openid 가 없어 OIDC 요청이 아닙니다 (id_token 이 오지 않음).' });
		const ru = get('redirect_uri');
		if (ru) {
			try {
				const r = new URL(ru);
				if (r.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(r.hostname)) issues.push({ level: 'warning', msg: 'redirect_uri 가 http 입니다 (localhost 외에는 https 를 쓰세요).' });
				if (r.hash) issues.push({ level: 'error', msg: 'redirect_uri 에 #fragment 가 있으면 안 됩니다.' });
			} catch {
				if (!/^[a-z][\w+.-]*:/.test(ru)) issues.push({ level: 'error', msg: 'redirect_uri 가 절대 URL 이 아닙니다.' });
			}
		}
		if (get('prompt') === 'none') issues.push({ level: 'info', msg: 'prompt=none: 화면 없이 처리하고, 로그인·동의가 필요하면 login_required 등의 오류로 돌아옵니다.' });
		return { kind: 'authorize', base, params, issues };
	}
	return { kind: 'unknown', base, params, issues: [{ level: 'info', msg: 'OAuth 인가 요청이나 콜백 파라미터(code·state·error …)가 보이지 않습니다.' }] };
}

function checkState(issues: Issue[], got: string | undefined, want: string | undefined) {
	if (!want) return;
	if (got === undefined) issues.push({ level: 'error', msg: '보낸 state 가 돌아오지 않았습니다.' });
	else if (got !== want) issues.push({ level: 'error', msg: 'state 가 보낸 값과 다릅니다. 다른 요청의 응답이거나 CSRF 일 수 있으니 버리세요.' });
	else issues.push({ level: 'ok', msg: 'state 가 보낸 값과 같습니다.' });
}

/** 인가 코드 → 토큰 요청 curl. 시크릿은 환경 변수로 둔다 */
export function tokenCurl(o: { tokenEndpoint: string; clientId: string; redirectUri: string; code: string; codeVerifier?: string; auth: 'basic' | 'post' | 'none' }): string {
	const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
	const lines = [`curl -X POST ${q(o.tokenEndpoint)}`];
	if (o.auth === 'basic') lines.push(`-u ${q(o.clientId)}":$CLIENT_SECRET"`);
	lines.push(`-d grant_type=authorization_code`);
	lines.push(`--data-urlencode code=${q(o.code)}`);
	lines.push(`--data-urlencode redirect_uri=${q(o.redirectUri)}`);
	if (o.auth !== 'basic') lines.push(`--data-urlencode client_id=${q(o.clientId)}`);
	if (o.auth === 'post') lines.push(`--data-urlencode "client_secret=$CLIENT_SECRET"`);
	if (o.codeVerifier) lines.push(`--data-urlencode code_verifier=${q(o.codeVerifier)}`);
	return lines.join(' \\\n  ');
}

// ── discovery (.well-known/openid-configuration · oauth-authorization-server) ──

export type Discovery = {
	issuer?: string;
	kind: 'oidc' | 'oauth';
	endpoints: [string, string][];
	lists: [string, string[]][];
	issues: Issue[];
	raw: Record<string, unknown>;
};

const ENDPOINTS: [string, string][] = [
	['authorization_endpoint', '인가'],
	['token_endpoint', '토큰'],
	['userinfo_endpoint', 'UserInfo'],
	['jwks_uri', 'JWKS (공개 키)'],
	['end_session_endpoint', '로그아웃'],
	['revocation_endpoint', '토큰 폐기'],
	['introspection_endpoint', '토큰 검사(introspection)'],
	['device_authorization_endpoint', '기기 인가'],
	['pushed_authorization_request_endpoint', 'PAR'],
	['registration_endpoint', '동적 클라이언트 등록'],
	['backchannel_authentication_endpoint', 'CIBA']
];
const LISTS: [string, string][] = [
	['scopes_supported', 'scope'],
	['response_types_supported', 'response_type'],
	['grant_types_supported', 'grant_type'],
	['code_challenge_methods_supported', 'PKCE 방식'],
	['token_endpoint_auth_methods_supported', '클라이언트 인증'],
	['id_token_signing_alg_values_supported', 'id_token 서명'],
	['response_modes_supported', 'response_mode'],
	['subject_types_supported', 'subject 종류'],
	['claims_supported', '클레임'],
	['prompt_values_supported', 'prompt']
];

export function readDiscovery(text: string): Discovery {
	let j: Record<string, unknown>;
	try {
		j = JSON.parse(text);
	} catch {
		throw new Error('JSON 이 아닙니다. /.well-known/openid-configuration 응답을 그대로 넣으세요.');
	}
	if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('JSON 객체가 아닙니다.');
	if (!j.issuer && !j.authorization_endpoint && !j.token_endpoint) throw new Error('issuer·authorization_endpoint 가 없습니다. discovery 문서가 맞나요?');
	const oidc = !!j.jwks_uri && (!!j.id_token_signing_alg_values_supported || !!j.userinfo_endpoint || !!j.subject_types_supported);
	const arr = (k: string) => (Array.isArray(j[k]) ? (j[k] as unknown[]).map(String) : undefined);
	const issues: Issue[] = [];
	const issuer = typeof j.issuer === 'string' ? j.issuer : undefined;
	if (!issuer) issues.push({ level: 'error', msg: 'issuer 가 없습니다.' });
	else {
		if (!/^https:\/\//.test(issuer) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(issuer)) issues.push({ level: 'warning', msg: 'issuer 가 https 가 아닙니다.' });
		if (issuer.endsWith('/')) issues.push({ level: 'info', msg: 'issuer 가 / 로 끝납니다. id_token 의 iss 는 글자 그대로 같아야 하므로 앱 설정(spring.security.oauth2.client.provider.*.issuer-uri 등)도 / 까지 맞추세요.' });
	}
	for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'userinfo_endpoint']) {
		const v = j[k];
		if (typeof v === 'string' && issuer) {
			try {
				if (new URL(v).origin !== new URL(issuer).origin) issues.push({ level: 'info', msg: `${k} 가 issuer 와 다른 호스트입니다 (${new URL(v).host}). 프록시·게이트웨이 뒤라면 X-Forwarded-* 설정을 확인하세요.` });
			} catch {
				issues.push({ level: 'error', msg: `${k} 가 URL 이 아닙니다.` });
			}
		}
	}
	if (oidc) for (const k of ['authorization_endpoint', 'jwks_uri', 'response_types_supported', 'subject_types_supported', 'id_token_signing_alg_values_supported']) if (j[k] === undefined) issues.push({ level: 'warning', msg: `OIDC 필수 항목 ${k} 가 없습니다.` });
	const pkce = arr('code_challenge_methods_supported');
	if (!pkce) issues.push({ level: 'info', msg: 'code_challenge_methods_supported 가 없어 PKCE 지원 여부를 문서로는 알 수 없습니다 (지원하지만 안 적는 서버도 많음).' });
	else if (!pkce.includes('S256')) issues.push({ level: 'warning', msg: 'PKCE S256 을 지원하지 않습니다.' });
	else issues.push({ level: 'ok', msg: 'PKCE S256 지원' });
	const rts = arr('response_types_supported') ?? [];
	if (rts.some((r) => r.split(' ').includes('token'))) issues.push({ level: 'info', msg: 'implicit(response_type=token) 을 지원합니다. 새 앱은 code + PKCE 를 쓰세요.' });
	const algs = arr('id_token_signing_alg_values_supported') ?? [];
	if (algs.includes('none')) issues.push({ level: 'error', msg: 'id_token 서명 none 을 허용합니다. 클라이언트에서 none 을 거절하세요.' });
	if (algs.length && algs.every((a) => a.startsWith('HS'))) issues.push({ level: 'info', msg: 'id_token 을 HS(공유 비밀) 로만 서명합니다. client_secret 으로 검증해야 합니다.' });
	const grants = arr('grant_types_supported');
	if (grants?.includes('password')) issues.push({ level: 'info', msg: 'password grant 를 지원합니다 (OAuth 2.1 에서 빠짐).' });
	if (j.authorization_response_iss_parameter_supported === true) issues.push({ level: 'ok', msg: '콜백에 iss 파라미터를 붙입니다 (RFC 9207). 콜백의 iss 를 issuer 와 비교하세요.' });
	if (j.require_pushed_authorization_requests === true) issues.push({ level: 'info', msg: 'PAR 이 필수입니다: 인가 요청을 먼저 pushed_authorization_request_endpoint 로 보내고 request_uri 로 이동하세요.' });

	return {
		issuer,
		kind: oidc ? 'oidc' : 'oauth',
		endpoints: ENDPOINTS.filter(([k]) => typeof j[k] === 'string').map(([k, label]) => [label, String(j[k])]),
		lists: LISTS.filter(([k]) => Array.isArray(j[k])).map(([k, label]) => [label, arr(k)!]),
		issues,
		raw: j
	};
}

// ── id_token 검사 (OIDC Core 3.1.3.7) ──

export type Check = { ok: boolean | null; label: string; detail: string };
export type IdTokenReport = { header: Record<string, unknown>; payload: Record<string, unknown>; checks: Check[] };

export type IdTokenExpect = {
	issuer?: string;
	clientId?: string;
	nonce?: string;
	accessToken?: string;
	code?: string;
	maxAge?: number;
	/** 초 */
	now?: number;
	/** 허용하는 시계 차이(초) */
	skew?: number;
	/** JWKS·JWK·PEM */
	keys?: string;
};

/** at_hash·c_hash: 서명 알고리즘의 해시로 값을 해시해 앞쪽 절반을 base64url */
export function halfHash(alg: string, value: string, crv?: string): string | undefined {
	const bits = /(\d{3})$/.exec(alg)?.[1];
	const h = bits === '256' ? sha256 : bits === '384' ? sha384 : bits === '512' ? sha512 : alg === 'EdDSA' ? (crv === 'Ed448' ? undefined : sha512) : undefined;
	if (!h) return;
	const d = h(utf8(value));
	return b64url(d.slice(0, d.length / 2));
}

const fmtDelta = (s: number) => {
	const a = Math.abs(s);
	const t = a < 120 ? `${Math.round(a)}초` : a < 7200 ? `${Math.round(a / 60)}분` : a < 172800 ? `${(a / 3600).toFixed(1)}시간` : `${(a / 86400).toFixed(1)}일`;
	return s >= 0 ? `${t} 뒤` : `${t} 전`;
};
const iso = (sec: number) => new Date(sec * 1000).toISOString().replace('.000Z', 'Z');

export function checkIdToken(token: string, x: IdTokenExpect = {}): IdTokenReport {
	const parts = token.trim().split('.');
	if (parts.length === 5) throw new Error('JWE(암호화된 토큰, 다섯 부분)입니다. 클라이언트 개인 키로 먼저 풀어야 합니다.');
	if (parts.length !== 3) throw new Error('JWT 는 점(.)으로 나뉜 세 부분이어야 합니다.');
	let header: Record<string, unknown>;
	let payload: Record<string, unknown>;
	try {
		header = JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
		payload = JSON.parse(new TextDecoder().decode(unb64url(parts[1])));
	} catch {
		throw new Error('헤더·페이로드를 읽지 못했습니다 (base64url JSON 이 아님).');
	}
	const now = x.now ?? Math.floor(Date.now() / 1000);
	const skew = x.skew ?? 60;
	const checks: Check[] = [];
	const add = (ok: boolean | null, label: string, detail: string) => checks.push({ ok, label, detail });
	const alg = String(header.alg ?? '');

	// 서명
	if (alg === 'none' || !alg) add(false, '서명', 'alg 가 none 입니다. 서명 없는 id_token 은 받으면 안 됩니다.');
	else if (x.keys?.trim()) {
		try {
			const k = parseKey(x.keys, typeof header.kid === 'string' ? header.kid : undefined);
			const ok = verifyToken(token, k.key);
			add(ok, '서명', ok ? `${alg} 서명이 맞습니다${k.kid ? ` (kid ${k.kid})` : ''}.` : `${alg} 서명이 맞지 않습니다. 키가 바뀌었거나(JWKS 다시 받기) 토큰이 변조됐습니다.`);
		} catch (e) {
			add(false, '서명', (e as Error).message);
		}
	} else add(null, '서명', `${alg}${header.kid ? ` · kid ${header.kid}` : ''}. JWKS 를 넣으면 검증합니다.`);
	if (header.typ && !/^(JWT|application\/jwt)$/i.test(String(header.typ))) add(false, 'typ', `typ 이 ${header.typ} 입니다. at+jwt 면 access token 이지 id_token 이 아닙니다.`);

	// iss
	const iss = payload.iss;
	if (typeof iss !== 'string') add(false, 'iss', 'iss 클레임이 없습니다.');
	else if (x.issuer) add(iss === x.issuer, 'iss', iss === x.issuer ? `${iss}` : `${iss} ≠ 기대한 ${x.issuer}${iss.replace(/\/$/, '') === x.issuer.replace(/\/$/, '') ? ' (끝의 / 만 다름: 글자 그대로 같아야 함)' : ''}`);
	else add(null, 'iss', `${iss} (기대한 issuer 를 넣으면 비교)`);

	// aud · azp
	const aud = Array.isArray(payload.aud) ? payload.aud.map(String) : typeof payload.aud === 'string' ? [payload.aud] : [];
	if (!aud.length) add(false, 'aud', 'aud 클레임이 없습니다.');
	else if (x.clientId) add(aud.includes(x.clientId), 'aud', aud.includes(x.clientId) ? `${aud.join(', ')} 에 client_id 가 있습니다.` : `${aud.join(', ')} 에 client_id(${x.clientId})가 없습니다. 다른 앱에 발급된 토큰입니다.`);
	else add(null, 'aud', `${aud.join(', ')} (client_id 를 넣으면 비교)`);
	if (aud.length > 1 || payload.azp !== undefined) {
		if (payload.azp === undefined) add(null, 'azp', 'aud 가 여럿인데 azp 가 없습니다 (OIDC 는 있어야 한다고 권장).');
		else if (x.clientId) add(payload.azp === x.clientId, 'azp', payload.azp === x.clientId ? `${payload.azp}` : `${payload.azp} ≠ client_id(${x.clientId})`);
	}

	// 시각
	const num = (k: string) => (typeof payload[k] === 'number' ? (payload[k] as number) : undefined);
	const exp = num('exp');
	if (exp === undefined) add(false, 'exp', 'exp 클레임이 없습니다.');
	else add(exp + skew > now, 'exp', `${iso(exp)} (${fmtDelta(exp - now)})${exp + skew > now ? '' : ': 만료됨'}`);
	const iat = num('iat');
	if (iat === undefined) add(false, 'iat', 'iat 클레임이 없습니다.');
	else add(iat - skew <= now, 'iat', `${iso(iat)} (${fmtDelta(iat - now)})${iat - skew > now ? ': 미래 시각 (서버·이 컴퓨터 시계 차이)' : ''}`);
	const nbf = num('nbf');
	if (nbf !== undefined) add(nbf - skew <= now, 'nbf', `${iso(nbf)} (${fmtDelta(nbf - now)})`);
	const authTime = num('auth_time');
	if (x.maxAge !== undefined) {
		if (authTime === undefined) add(false, 'auth_time', 'max_age 를 보냈는데 auth_time 이 없습니다.');
		else add(now - authTime <= x.maxAge + skew, 'auth_time', `${iso(authTime)} 로그인 (${fmtDelta(authTime - now)}), max_age ${x.maxAge}초`);
	} else if (authTime !== undefined) add(null, 'auth_time', `${iso(authTime)} 로그인 (${fmtDelta(authTime - now)})`);

	// nonce
	if (x.nonce) add(payload.nonce === x.nonce, 'nonce', payload.nonce === undefined ? 'nonce 클레임이 없습니다.' : payload.nonce === x.nonce ? '보낸 nonce 와 같습니다.' : '보낸 nonce 와 다릅니다. 재사용·다른 요청의 토큰입니다.');
	else if (payload.nonce !== undefined) add(null, 'nonce', `${payload.nonce} (보낸 값을 넣으면 비교)`);

	// at_hash · c_hash
	for (const [k, v, name] of [
		['at_hash', x.accessToken, 'access token'],
		['c_hash', x.code, '인가 코드']
	] as const) {
		const claim = payload[k];
		if (!v?.trim()) {
			if (claim !== undefined) add(null, k, `${claim} (${name}을 넣으면 비교)`);
			continue;
		}
		const h = halfHash(alg, v.trim());
		if (!h) add(null, k, `${alg} 의 해시를 알 수 없습니다.`);
		else if (claim === undefined) add(null, k, `${k} 클레임이 없습니다 (code 흐름에서는 선택).`);
		else add(claim === h, k, claim === h ? `${name}과 맞습니다.` : `${name}과 맞지 않습니다 (계산 ${h}).`);
	}

	if (typeof payload.sub !== 'string') add(false, 'sub', 'sub 클레임이 없습니다.');
	return { header, payload, checks };
}

/** 표준 클레임 설명 */
export const CLAIM_DESC: Record<string, string> = {
	iss: '발급자',
	sub: '사용자 고유 ID (발급자 안에서)',
	aud: '대상 (client_id)',
	exp: '만료 시각',
	iat: '발급 시각',
	nbf: '이 시각 전에는 무효',
	auth_time: '사용자가 로그인한 시각',
	nonce: '인가 요청 때 보낸 nonce',
	acr: '인증 강도',
	amr: '인증 방법 (pwd, otp, mfa …)',
	azp: '토큰을 받은 클라이언트',
	at_hash: 'access token 해시',
	c_hash: '인가 코드 해시',
	sid: '세션 ID',
	jti: '토큰 고유 ID',
	typ: '(Keycloak) 토큰 종류',
	scope: '부여된 scope',
	email: '이메일',
	email_verified: '이메일 확인 여부',
	name: '이름',
	preferred_username: '사용자 이름',
	given_name: '이름',
	family_name: '성',
	locale: '언어',
	picture: '프로필 사진',
	realm_access: '(Keycloak) 렐름 역할',
	resource_access: '(Keycloak) 클라이언트별 역할',
	groups: '그룹'
};
