// HTTP 보안 헤더 점검: 응답 헤더(curl -I·-i·-v, 개발자 도구 복사)를 읽어 CSP(지시어마다)·HSTS·X-Frame-Options·Referrer-Policy·
// Permissions-Policy·X-Content-Type-Options·쿠키 속성·버전 노출을 짚고, Spring Security·nginx 설정을 만든다.
// 브라우저가 실제로 무엇을 막는지(cspAllows·frameAllowed·referrerSent·cookieVerdict)는 tests/fixtures/sechead 에서
// Chromium·Firefox·WebKit 에 같은 헤더를 걸어 잰 결과와 맞춘다.
import { sha256 } from '@noble/hashes/sha2.js';

export type Level = 'ok' | 'info' | 'warn' | 'bad';
export type Finding = { header: string; level: Level; title: string; detail?: string; fix?: string };
export type HeaderLine = { name: string; value: string };
export type Parsed = { status?: string; headers: HeaderLine[]; responses: number; https?: boolean; notes: string[] };

// ── 헤더 읽기 ──

const STATUS_RE = /^(?:<\s*)?HTTP\/[\d.]+\s+\d{3}/i;
const NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/**
 * 붙여 넣은 응답 헤더. curl -i·-I·-v(줄 앞 "< "), -L 로 여러 응답이 이어지면 마지막 응답만 본다.
 * 개발자 도구에서 이름·값이 따로 줄에 있는 꼴(이름: 다음 줄에 값)도 읽는다.
 */
export function parseResponse(text: string): Parsed {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const blocks: { status?: string; headers: HeaderLine[] }[] = [];
	let cur: { status?: string; headers: HeaderLine[] } | null = null;
	const notes: string[] = [];
	let https: boolean | undefined;
	for (let i = 0; i < lines.length; i++) {
		let l = lines[i];
		const verbose = /^<\s/.test(l) || l === '<';
		if (/^>\s/.test(l) || /^\*\s/.test(l) || /^\{|^\}/.test(l)) {
			// curl -v 의 요청·연결 줄: https 인지만 본다
			if (/^\*\s+(SSL connection using|TLSv1\.[23]|ALPN|Server certificate)/i.test(l)) https = true;
			continue;
		}
		if (verbose) l = l.replace(/^<\s?/, '');
		if (STATUS_RE.test(l)) {
			cur = { status: l.replace(/^<\s*/, '').trim(), headers: [] };
			blocks.push(cur);
			continue;
		}
		if (!l.trim()) continue;
		const m = /^([^:\s][^:]*?):\s*(.*)$/.exec(l.trim());
		if (m && NAME_RE.test(m[1])) {
			let value = m[2];
			// 이름: (값은 다음 줄) — 개발자 도구 복사
			if (!value && i + 1 < lines.length && lines[i + 1].trim() && !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+:/.test(lines[i + 1].trim())) value = lines[++i].trim();
			if (!cur) {
				cur = { headers: [] };
				blocks.push(cur);
			}
			cur.headers.push({ name: m[1], value: value.trim() });
		} else if (cur && /^[ \t]/.test(lines[i]) && cur.headers.length) {
			// 접힌 줄 (obs-fold)
			cur.headers[cur.headers.length - 1].value += ' ' + l.trim();
		}
	}
	const withHeaders = blocks.filter((b) => b.headers.length);
	const last = withHeaders[withHeaders.length - 1] ?? { headers: [] };
	if (withHeaders.length > 1) notes.push(`응답이 ${withHeaders.length}개 있어(리다이렉트·100 Continue) 마지막 응답${last.status ? ` (${last.status})` : ''}만 봅니다.`);
	if (/^HTTP\/[23]/i.test(last.status ?? '')) https = https ?? true;
	return { status: last.status, headers: last.headers, responses: withHeaders.length, https, notes };
}

const all = (h: HeaderLine[], name: string) => h.filter((x) => x.name.toLowerCase() === name).map((x) => x.value);

// ── CSP ──

export type Directive = { name: string; values: string[]; raw: string };
export type Policy = { directives: Directive[]; map: Map<string, string[]>; duplicates: string[]; unknown: string[]; reportOnly: boolean; raw: string };

/** CSP 3 지시어 (알 수 없는 이름은 브라우저가 무시하므로 오타로 짚는다) */
export const CSP_DIRECTIVES: Record<string, string> = {
	'default-src': '따로 정하지 않은 -src 지시어의 기본값',
	'script-src': '스크립트 (요소·속성·eval)',
	'script-src-elem': '<script> 요소',
	'script-src-attr': 'onclick= 같은 이벤트 속성',
	'style-src': '스타일',
	'style-src-elem': '<style>·<link rel=stylesheet>',
	'style-src-attr': 'style= 속성',
	'img-src': '그림',
	'font-src': '글꼴',
	'connect-src': 'fetch·XHR·WebSocket·EventSource',
	'media-src': '<audio>·<video>',
	'object-src': '<object>·<embed> (플러그인)',
	'frame-src': '이 페이지가 담는 iframe',
	'child-src': 'iframe·worker (frame-src·worker-src 가 없을 때)',
	'worker-src': 'Worker·SharedWorker·ServiceWorker',
	'manifest-src': '웹 앱 manifest',
	'base-uri': '<base href> (기본값 없음: default-src 를 따르지 않음)',
	'form-action': '폼을 보낼 곳 (default-src 를 따르지 않음)',
	'frame-ancestors': '이 페이지를 iframe 으로 담을 수 있는 곳 (클릭재킹, default-src 를 따르지 않음)',
	'sandbox': 'iframe sandbox 처럼 제한',
	'upgrade-insecure-requests': 'http: 하위 요청을 https: 로',
	'report-uri': '위반 보고 주소 (옛 방식)',
	'report-to': '위반 보고 (Reporting API 그룹 이름)',
	'require-trusted-types-for': "Trusted Types 강제 ('script')",
	'trusted-types': 'Trusted Types 정책 이름',
	'fenced-frame-src': 'fencedframe',
	'webrtc': 'WebRTC 허용 여부',
	'block-all-mixed-content': '(폐지) 혼합 콘텐츠 막기',
	'prefetch-src': '(폐지) 미리 받기',
	'navigate-to': '(폐지 제안) 이동할 곳',
	'plugin-types': '(폐지) 플러그인 MIME'
};
const DEPRECATED_DIRECTIVES = new Set(['block-all-mixed-content', 'prefetch-src', 'navigate-to', 'plugin-types']);

export function parsePolicy(raw: string, reportOnly = false): Policy {
	const directives: Directive[] = [];
	const map = new Map<string, string[]>();
	const duplicates: string[] = [];
	const unknown: string[] = [];
	for (const part of raw.split(';')) {
		const toks = part.trim().split(/[ \t\n\r\f]+/).filter(Boolean);
		if (!toks.length) continue;
		const name = toks[0].toLowerCase();
		const d = { name, values: toks.slice(1), raw: part.trim() };
		directives.push(d);
		if (map.has(name)) {
			duplicates.push(name);
			continue;
		}
		if (!(name in CSP_DIRECTIVES)) unknown.push(name);
		map.set(name, d.values);
	}
	return { directives, map, duplicates, unknown, reportOnly, raw };
}

const lc = (s: string) => s.toLowerCase();
const isNonce = (v: string) => /^'nonce-[A-Za-z0-9+/_=-]+'$/.test(v);
const isHash = (v: string) => /^'(sha256|sha384|sha512)-[A-Za-z0-9+/_=-]+'$/i.test(v);
const has = (vals: string[], k: string) => vals.some((v) => lc(v) === k);

/** 이 종류의 요청에 쓰이는 지시어 (없으면 다음으로) */
export const FALLBACK: Record<string, string[]> = {
	'script-elem': ['script-src-elem', 'script-src', 'default-src'],
	'script-attr': ['script-src-attr', 'script-src', 'default-src'],
	eval: ['script-src', 'default-src'],
	'style-elem': ['style-src-elem', 'style-src', 'default-src'],
	'style-attr': ['style-src-attr', 'style-src', 'default-src'],
	img: ['img-src', 'default-src'],
	font: ['font-src', 'default-src'],
	connect: ['connect-src', 'default-src'],
	media: ['media-src', 'default-src'],
	object: ['object-src', 'default-src'],
	frame: ['frame-src', 'child-src', 'default-src'],
	worker: ['worker-src', 'child-src', 'script-src', 'default-src'],
	manifest: ['manifest-src', 'default-src'],
	'base-uri': ['base-uri'],
	'form-action': ['form-action'],
	'frame-ancestors': ['frame-ancestors']
};

export function effective(p: Policy, kind: string): { name: string; values: string[] } | null {
	for (const n of FALLBACK[kind] ?? []) {
		const v = p.map.get(n);
		if (v) return { name: n, values: v };
	}
	return null;
}

const DEFAULT_PORT: Record<string, string> = { 'http:': '80', 'https:': '443', 'ws:': '80', 'wss:': '443' };

/** CSP 3 「URL 이 출처 목록과 맞나」 (self: 보호받는 문서의 출처). 경로는 끝이 / 면 앞부분, 아니면 그대로 */
export function urlMatches(values: string[], url: string, self: string): boolean {
	const u = new URL(url);
	const s = new URL(self);
	for (const raw of values) {
		const v = lc(raw);
		if (v === "'none'") continue;
		if (v === '*') {
			if (/^(https?|wss?):$/.test(u.protocol) || u.protocol === s.protocol) return true;
			continue;
		}
		if (v === "'self'") {
			const schemeOk = u.protocol === s.protocol || (s.protocol === 'http:' && u.protocol === 'https:') || (s.protocol === 'ws:' && u.protocol === 'wss:');
			if (schemeOk && u.hostname === s.hostname && (u.port || DEFAULT_PORT[u.protocol]) === (s.port || DEFAULT_PORT[s.protocol])) return true;
			// http → https 로 올라가면 기본 포트끼리는 같은 곳으로 본다
			if (schemeOk && u.hostname === s.hostname && !u.port && !s.port) return true;
			continue;
		}
		if (/^[a-z][a-z0-9+.-]*:$/.test(v)) {
			if (u.protocol === v || (v === 'http:' && u.protocol === 'https:') || (v === 'ws:' && u.protocol === 'wss:')) return true;
			continue;
		}
		if (v.startsWith("'")) continue;
		const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*|(?:\*\.)?[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::(\*|\d+))?(\/[^?#]*)?$/.exec(v);
		if (!m) continue;
		const [, scheme, host, port, path] = m;
		const proto = scheme ? scheme + ':' : s.protocol;
		const schemeOk = u.protocol === proto || (proto === 'http:' && u.protocol === 'https:') || (proto === 'ws:' && u.protocol === 'wss:');
		if (!schemeOk) continue;
		if (host === '*') {
			/* 어느 호스트나 */
		} else if (host.startsWith('*.')) {
			if (!u.hostname.endsWith(host.slice(1))) continue;
		} else if (u.hostname !== host) continue;
		if (port !== '*') {
			const want = port ?? DEFAULT_PORT[proto];
			const got = u.port || DEFAULT_PORT[u.protocol];
			// 기본 포트는 http↔https 로 올라가도 맞는다
			if (want !== got && !(port === undefined && !u.port)) continue;
		}
		if (path) {
			const p = decodeURIComponent(u.pathname);
			if (path.endsWith('/') ? !p.startsWith(path) : p !== path) continue;
		}
		return true;
	}
	return false;
}

/** 'sha256-…' 와 맞는지 */
function hashOf(alg: 'sha256', text: string): string {
	const b = sha256(new TextEncoder().encode(text));
	let s = '';
	for (const x of b) s += String.fromCharCode(x);
	return `'${alg}-${btoa(s)}'`;
}

/** 시험·설명용 요청 종류 (tests/fixtures/sechead 의 페이지가 하나씩 해 본다) */
export type Probe =
	| { kind: 'inline-script'; text: string; nonce?: string }
	| { kind: 'script'; url: string; nonce?: string; parserInserted: boolean }
	| { kind: 'attr'; text: string }
	| { kind: 'eval' }
	| { kind: 'inline-style'; text: string }
	| { kind: 'style-attr'; text: string }
	| { kind: 'img' | 'connect' | 'font' | 'frame' | 'object' | 'media'; url: string };

/** 인라인을 모두 허용하나 ('unsafe-inline' 이 있고 nonce·hash·'strict-dynamic' 이 없을 때) */
function allowsAllInline(values: string[], script: boolean): boolean {
	if (!has(values, "'unsafe-inline'")) return false;
	if (values.some((v) => isNonce(v) || isHash(v))) return false;
	if (script && has(values, "'strict-dynamic'")) return false;
	return true;
}

function policyAllows(p: Policy, probe: Probe, self: string): boolean {
	switch (probe.kind) {
		case 'inline-script': {
			const d = effective(p, 'script-elem');
			if (!d) return true;
			if (probe.nonce && d.values.includes(`'nonce-${probe.nonce}'`)) return true;
			if (d.values.some((v) => isHash(v) && v.toLowerCase().startsWith("'sha256-") && v === hashOf('sha256', probe.text))) return true;
			return allowsAllInline(d.values, true);
		}
		case 'script': {
			const d = effective(p, 'script-elem');
			if (!d) return true;
			if (probe.nonce && d.values.includes(`'nonce-${probe.nonce}'`)) return true;
			if (has(d.values, "'strict-dynamic'")) return !probe.parserInserted;
			return urlMatches(d.values, probe.url, self);
		}
		case 'attr': {
			const d = effective(p, 'script-attr');
			if (!d) return true;
			if (has(d.values, "'unsafe-hashes'") && d.values.includes(hashOf('sha256', probe.text))) return true;
			return allowsAllInline(d.values, true);
		}
		case 'eval': {
			const d = effective(p, 'eval');
			return !d || has(d.values, "'unsafe-eval'");
		}
		case 'inline-style': {
			const d = effective(p, 'style-elem');
			if (!d) return true;
			if (d.values.includes(hashOf('sha256', probe.text))) return true;
			return allowsAllInline(d.values, false);
		}
		case 'style-attr': {
			const d = effective(p, 'style-attr');
			if (!d) return true;
			if (has(d.values, "'unsafe-hashes'") && d.values.includes(hashOf('sha256', probe.text))) return true;
			return allowsAllInline(d.values, false);
		}
		default: {
			const d = effective(p, probe.kind);
			return !d || urlMatches(d.values, probe.url, self);
		}
	}
}

/** 정책 여럿(헤더 여러 개·쉼표로 이은 것)은 모두가 허용해야 한다. Report-Only 는 막지 않는다 */
export function cspAllows(policies: Policy[], probe: Probe, self: string): boolean {
	return policies.filter((p) => !p.reportOnly).every((p) => policyAllows(p, probe, self));
}

/** 헤더 값 하나에 쉼표로 정책 여럿을 이어 쓸 수 있다 (CSP 3) */
export function splitPolicies(value: string, reportOnly = false): Policy[] {
	return value
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean)
		.map((s) => parsePolicy(s, reportOnly));
}

/** iframe 으로 담기나: frame-ancestors 가 있으면 그것만, 없으면 X-Frame-Options (DENY·SAMEORIGIN, 그 밖의 값은 무시) */
export function frameAllowed(h: { csp: Policy[]; xfo: string[] }, page: string, parent: string): boolean {
	const fa = h.csp.filter((p) => !p.reportOnly && p.map.has('frame-ancestors'));
	if (fa.length) return fa.every((p) => urlMatches(p.map.get('frame-ancestors')!, parent, page));
	const vals = xfoValues(h.xfo);
	if (vals.includes('DENY')) return false;
	if (vals.includes('SAMEORIGIN')) return new URL(page).origin === new URL(parent).origin;
	return true;
}

/** X-Frame-Options 값들 (여러 헤더·쉼표 목록을 펼침, 대문자) */
export function xfoValues(xfo: string[]): string[] {
	return xfo.flatMap((v) => v.split(',')).map((s) => s.trim().toUpperCase()).filter(Boolean);
}

// ── Referrer-Policy ──

export const REFERRER_POLICIES = ['no-referrer', 'no-referrer-when-downgrade', 'same-origin', 'origin', 'strict-origin', 'origin-when-cross-origin', 'strict-origin-when-cross-origin', 'unsafe-url'] as const;
export type ReferrerPolicy = (typeof REFERRER_POLICIES)[number];
export const DEFAULT_REFERRER: ReferrerPolicy = 'strict-origin-when-cross-origin';

/** 헤더 값: 쉼표로 여럿이면 알아듣는 것 중 마지막. 하나도 없으면 null (브라우저 기본값) */
export function referrerPolicy(values: string[]): { policy: ReferrerPolicy | null; unknown: string[] } {
	let policy: ReferrerPolicy | null = null;
	const unknown: string[] = [];
	for (const t of values.flatMap((v) => v.split(',')).map((s) => s.trim().toLowerCase()).filter(Boolean)) {
		if ((REFERRER_POLICIES as readonly string[]).includes(t)) policy = t as ReferrerPolicy;
		else unknown.push(t);
	}
	return { policy, unknown };
}

/** from 페이지에서 to 로 갈 때 보내는 Referer (없으면 null). 주소의 #조각·사용자 정보는 늘 뺀다 */
export function referrerSent(policy: ReferrerPolicy | null, from: string, to: string): string | null {
	const f = new URL(from);
	const t = new URL(to);
	f.hash = '';
	f.username = f.password = '';
	const full = f.href;
	const origin = f.origin + '/';
	const same = f.origin === t.origin;
	const downgrade = f.protocol === 'https:' && t.protocol === 'http:';
	switch (policy ?? DEFAULT_REFERRER) {
		case 'no-referrer':
			return null;
		case 'no-referrer-when-downgrade':
			return downgrade ? null : full;
		case 'same-origin':
			return same ? full : null;
		case 'origin':
			return origin;
		case 'strict-origin':
			return downgrade ? null : origin;
		case 'origin-when-cross-origin':
			return same ? full : origin;
		case 'strict-origin-when-cross-origin':
			return same ? full : downgrade ? null : origin;
		case 'unsafe-url':
			return full;
	}
}

// ── 쿠키 ──

export type Cookie = { name: string; value: string; attrs: Map<string, string>; raw: string; order: string[] };

export function parseSetCookie(raw: string): Cookie | null {
	const parts = raw.split(';');
	const first = parts.shift()!.trim();
	const eq = first.indexOf('=');
	if (eq < 0) return null;
	const name = first.slice(0, eq).trim();
	if (!name) return null;
	const attrs = new Map<string, string>();
	const order: string[] = [];
	for (const p of parts) {
		const s = p.trim();
		if (!s) continue;
		const i = s.indexOf('=');
		const k = (i < 0 ? s : s.slice(0, i)).trim().toLowerCase();
		const v = i < 0 ? '' : s.slice(i + 1).trim();
		// 같은 속성이 여럿이면 마지막 것 (RFC 6265bis)
		attrs.set(k, v);
		order.push(k);
	}
	return { name, value: first.slice(eq + 1).trim(), attrs, raw, order };
}

/** 쿠키 이름 앞 붙임은 대소문자를 가리지 않는다 (RFC 6265bis, 브라우저들이 2024~2025 에 맞춤) */
const prefix = (n: string) => (/^__host-/i.test(n) ? '__Host-' : /^__secure-/i.test(n) ? '__Secure-' : null);

export type Engine = 'chromium' | 'firefox' | 'webkit';
export const ENGINE_LABEL: Record<Engine, string> = { chromium: 'Chrome', firefox: 'Firefox', webkit: 'Safari' };
/** https: 그 응답이 https 로 왔는지. host: 응답한 호스트 */
export type CookieContext = { https: boolean; host: string };
const isIp = (h: string) => /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':');
const isLocal = (h: string) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|::1)$/i.test(h) || /\.localhost$/i.test(h);

/**
 * 브라우저가 이 Set-Cookie 를 저장하나. tests/fixtures/sechead 에서 세 브라우저에 실제로 걸어 본 것과 맞춘다:
 * Chrome·Firefox 는 http://localhost·127.0.0.1 을 안전한 곳으로 보아 Secure 쿠키를 받지만 Safari(WebKit)는 받지 않고,
 * Secure 없는 Partitioned 는 Chrome 만 거부한다(Firefox·Safari 는 Partitioned 를 무시하고 저장).
 */
export function cookieVerdict(c: Cookie, ctx: CookieContext, engine: Engine = 'chromium'): { stored: boolean; reason?: string } {
	const a = c.attrs;
	const secure = a.has('secure');
	const host = ctx.host.toLowerCase();
	const secureOk = ctx.https || (isLocal(host) && engine !== 'webkit');
	if (secure && !secureOk) return { stored: false, reason: isLocal(host) ? 'Safari 는 http://localhost 에서도 Secure 쿠키를 받지 않음' : 'Secure 쿠키는 https 에서만 저장' };
	// Domain 이 이 호스트의 IP 와 같으면 Domain 이 없는 것(호스트 전용)으로 본다
	const domain = a.has('domain') ? a.get('domain')!.replace(/^\./, '').toLowerCase() : '';
	const hostOnly = !domain || (isIp(host) && domain === host);
	const p = prefix(c.name);
	if (p === '__Secure-' && !secure) return { stored: false, reason: '__Secure- 쿠키는 Secure 가 있어야 함' };
	if (p === '__Host-') {
		if (!secure) return { stored: false, reason: '__Host- 쿠키는 Secure 가 있어야 함' };
		if (!hostOnly) return { stored: false, reason: '__Host- 쿠키는 Domain 을 쓰면 안 됨' };
		if (a.get('path') !== '/') return { stored: false, reason: '__Host- 쿠키는 Path=/ 이어야 함' };
	}
	if (domain && !hostOnly && host !== domain && !(host.endsWith('.' + domain) && !isIp(host))) return { stored: false, reason: `Domain=${domain} 는 이 호스트(${host})의 것이 아님` };
	const ss = a.get('samesite')?.toLowerCase();
	if (ss === 'none' && !secure) return { stored: false, reason: 'SameSite=None 은 Secure 가 있어야 함' };
	if (a.has('partitioned') && !secure && engine === 'chromium') return { stored: false, reason: 'Partitioned 는 Secure 가 있어야 함 (Chrome, Firefox·Safari 는 Partitioned 를 무시하고 저장)' };
	const maxAge = a.get('max-age');
	if (maxAge !== undefined && /^-?\d+$/.test(maxAge) && Number(maxAge) <= 0) return { stored: false, reason: 'Max-Age=0 이하는 지우기' };
	if (maxAge === undefined && a.has('expires')) {
		const t = Date.parse(a.get('expires')!);
		if (!Number.isNaN(t) && t < Date.now()) return { stored: false, reason: '지난 Expires 는 지우기' };
	}
	return { stored: true };
}

const SESSIONISH = /^(jsessionid|session|sessionid|sid|connect\.sid|phpsessid|asp\.net_sessionid|remember-me|xsrf-token|access_token|refresh_token|token|auth.*)$/i;

export function cookieFindings(c: Cookie, https: boolean | undefined): Finding[] {
	const f: Finding[] = [];
	const H = `Set-Cookie: ${c.name}`;
	const a = c.attrs;
	const secure = a.has('secure');
	const ss = a.get('samesite')?.toLowerCase();
	const sessionish = SESSIONISH.test(c.name) || /^__(host|secure)-/i.test(c.name);
	// https 사이트에서 세 브라우저가 저장하는지 (지우기용 Max-Age=0·지난 Expires 는 뺌)
	const rejected = (['chromium', 'firefox', 'webkit'] as Engine[]).map((e) => [e, cookieVerdict(c, { https: https !== false, host: 'example.com' }, e)] as const).filter(([, v]) => !v.stored && !/Max-Age|Expires/.test(v.reason ?? ''));
	if (rejected.length) f.push({ header: H, level: 'bad', title: `${rejected.length === 3 ? '브라우저가' : rejected.map(([e]) => ENGINE_LABEL[e]).join('·') + ' 가'} 저장하지 않음: ${rejected[0][1].reason}` });
	if (secure && https !== false) f.push({ header: H, level: 'info', title: 'Secure — 개발 중 http://localhost 에서는 Safari 가 이 쿠키를 저장하지 않음 (Chrome·Firefox 는 저장)' });
	if (!secure) f.push({ header: H, level: sessionish ? 'bad' : 'warn', title: 'Secure 없음 — http 로도 보냄', detail: '공용 와이파이·프록시에서 평문으로 보일 수 있습니다.', fix: 'Secure 를 붙이세요 (Spring: server.servlet.session.cookie.secure=true)' });
	if (!a.has('httponly')) f.push({ header: H, level: sessionish ? 'warn' : 'info', title: 'HttpOnly 없음 — JS(document.cookie)로 읽힘', detail: sessionish ? '세션·토큰 쿠키는 XSS 한 번으로 빼앗깁니다.' : 'JS 가 읽어야 하는 쿠키(XSRF-TOKEN 등)가 아니면 붙이세요.', fix: 'HttpOnly 를 붙이세요' });
	if (!ss) f.push({ header: H, level: 'info', title: 'SameSite 없음', detail: 'Chrome 은 Lax 로 보지만(만든 지 2분 안의 POST 는 예외로 보냄), Firefox·Safari 는 None 처럼 다른 사이트 요청에도 보냅니다.', fix: 'SameSite=Lax (다른 사이트에서 쓰는 쿠키면 SameSite=None; Secure)' });
	else if (!['lax', 'strict', 'none'].includes(ss)) f.push({ header: H, level: 'warn', title: `SameSite=${a.get('samesite')} 는 알 수 없는 값 — 없는 것으로 봄`, fix: 'Lax·Strict·None 중 하나' });
	else if (ss === 'none') f.push({ header: H, level: secure ? 'info' : 'bad', title: secure ? 'SameSite=None — 다른 사이트의 요청에도 보냄 (CSRF 방어는 따로)' : 'SameSite=None 인데 Secure 없음 — Chrome·Firefox 가 저장하지 않음' });
	if (a.has('domain')) f.push({ header: H, level: 'info', title: `Domain=${a.get('domain')} — 모든 하위 도메인에도 보냄`, detail: '없으면 이 호스트에만 보냅니다(더 좁음).' });
	const p = prefix(c.name);
	if (p && !/^__(Host|Secure)-/.test(c.name)) f.push({ header: H, level: 'info', title: `${c.name.slice(0, p.length)} 앞 붙임은 대소문자를 가리지 않고 ${p} 규칙이 걸림` });
	if (!p && sessionish && secure && !a.has('domain') && a.get('path') === '/') f.push({ header: H, level: 'info', title: `이름을 __Host-${c.name} 로 하면 하위 도메인이 덮어쓰지 못함` });
	const maxAge = Number(a.get('max-age'));
	if (Number.isFinite(maxAge) && maxAge > 400 * 86400) f.push({ header: H, level: 'info', title: `Max-Age ${Math.round(maxAge / 86400)}일 — 브라우저는 400일로 줄임` });
	return f;
}

// ── 그 밖의 헤더 ──

export type HstsInfo = { maxAge: number | null; includeSubDomains: boolean; preload: boolean; errors: string[] };
export function parseHsts(v: string): HstsInfo {
	const errors: string[] = [];
	let maxAge: number | null = null;
	let includeSubDomains = false;
	let preload = false;
	const seen = new Set<string>();
	for (const part of v.split(';')) {
		const s = part.trim();
		if (!s) continue;
		const [k0, ...rest] = s.split('=');
		const k = k0.trim().toLowerCase();
		const val = rest.join('=').trim().replace(/^"(.*)"$/, '$1');
		if (seen.has(k)) errors.push(`${k} 가 두 번 — 헤더 전체가 무시됨`);
		seen.add(k);
		if (k === 'max-age') {
			if (/^\d+$/.test(val)) maxAge = Number(val);
			else errors.push(`max-age=${val} 는 숫자가 아님`);
		} else if (k === 'includesubdomains') includeSubDomains = true;
		else if (k === 'preload') preload = true;
	}
	if (maxAge === null && !errors.length) errors.push('max-age 가 없음 — 헤더 전체가 무시됨');
	return { maxAge, includeSubDomains, preload, errors };
}

/** Permissions-Policy (구조화 필드 사전): camera=(), geolocation=(self "https://a.example") */
export function parsePermissions(v: string): { features: { name: string; allow: string[] }[]; error?: string } {
	const features: { name: string; allow: string[] }[] = [];
	const items = v.split(',').map((s) => s.trim()).filter(Boolean);
	for (const it of items) {
		const m = /^([a-z][a-z0-9_*.-]*)\s*=\s*(.+)$/.exec(it);
		if (!m) {
			const fp = /^([a-z][a-z0-9-]*)\s+('[^']*'|\*)/.exec(it);
			if (fp) return { features, error: `「${it}」 는 Feature-Policy 의 'none' 꼴 — Permissions-Policy 는 ${fp[1]}=() 처럼 써야 하고, 지금은 헤더 전체가 무시됨` };
			return { features, error: `「${it}」 은 이름=값 꼴이 아님 — 헤더 전체가 무시됨` };
		}
		const val = m[2].trim();
		let allow: string[];
		if (val === '*') allow = ['*'];
		else if (val === 'self') allow = ['self'];
		else if (/^\((.*)\)$/.test(val)) {
			const inner = val.slice(1, -1).trim();
			allow = inner ? inner.split(/\s+/) : [];
			for (const a of allow) if (!/^(self|src|\*|"[^"]*")$/.test(a)) return { features, error: `「${a}」 는 목록에 쓸 수 없음 (출처는 "https://…" 처럼 큰따옴표) — 헤더 전체가 무시됨` };
		} else if (/^"[^"]*"$/.test(val)) allow = [val];
		else return { features, error: `「${it}」 의 값은 *·self·( … ) 이어야 함 (Feature-Policy 의 'none' 꼴은 안 됨) — 헤더 전체가 무시됨` };
		features.push({ name: m[1], allow });
	}
	return { features };
}

const LEAK = ['server', 'x-powered-by', 'x-aspnet-version', 'x-aspnetmvc-version', 'x-runtime', 'x-version', 'x-generator'];

export type Report = {
	parsed: Parsed;
	findings: Finding[];
	policies: Policy[];
	directives: { name: string; values: string[]; policy: number; reportOnly: boolean; notes: Finding[] }[];
	cookies: { cookie: Cookie; findings: Finding[] }[];
	score: { bad: number; warn: number; ok: number };
};

const RISKY_HOSTS = [/(^|\.)googleapis\.com$/, /(^|\.)gstatic\.com$/, /^cdn\.jsdelivr\.net$/, /^unpkg\.com$/, /^cdnjs\.cloudflare\.com$/, /^www\.google\.com$/, /(^|\.)google-analytics\.com$/, /^raw\.githubusercontent\.com$/];

function directiveNotes(p: Policy, d: Directive): Finding[] {
	const f: Finding[] = [];
	const H = `CSP ${d.name}`;
	const v = d.values;
	const script = ['script-src', 'script-src-elem', 'script-src-attr', 'default-src'].includes(d.name);
	if (!(d.name in CSP_DIRECTIVES)) {
		const near = Object.keys(CSP_DIRECTIVES).find((k) => lev(k, d.name) <= 2);
		f.push({ header: H, level: 'warn', title: `알 수 없는 지시어 — 브라우저가 무시`, fix: near ? `${near} 의 오타?` : undefined });
		return f;
	}
	if (DEPRECATED_DIRECTIVES.has(d.name)) f.push({ header: H, level: 'info', title: '폐지된 지시어 — 브라우저가 무시하거나 곧 무시' });
	if (d.name === 'report-uri') f.push({ header: H, level: 'info', title: 'report-uri 는 옛 방식 (아직 다 됨). report-to 와 Reporting-Endpoints 를 함께 두면 새 브라우저는 그쪽을 씀' });
	for (const x of v) {
		const k = lc(x);
		if (/^(self|none|unsafe-inline|unsafe-eval|strict-dynamic|unsafe-hashes|report-sample|wasm-unsafe-eval)$/.test(k)) f.push({ header: H, level: 'bad', title: `${x} 는 작은따옴표가 있어야 키워드 ('${k}') — 지금은 호스트 이름으로 읽힘` });
		if (/^'nonce-/.test(k) && x.length < 24) f.push({ header: H, level: 'warn', title: `nonce 가 짧음 (${x.length - 8}자) — 요청마다 새로 만든 128비트 이상 무작위 값이어야 함` });
		if (x.startsWith('http:') && x.length > 5) f.push({ header: H, level: 'warn', title: `${x} — http 출처 (중간에서 바꿔치기 가능)`, fix: 'https: 로' });
	}
	if (script && d.name !== 'script-src-attr') {
		const nonceOrHash = v.some((x) => isNonce(x) || isHash(x));
		const strict = has(v, "'strict-dynamic'");
		if (has(v, "'unsafe-inline'")) {
			if (nonceOrHash || strict) f.push({ header: H, level: 'ok', title: "'unsafe-inline' 은 nonce·hash·'strict-dynamic' 이 있어 무시됨 (옛 브라우저용으로 남겨 둔 것)" });
			else f.push({ header: H, level: 'bad', title: "'unsafe-inline' — 인라인 스크립트·onclick= 을 모두 실행: XSS 를 막지 못함", fix: "요청마다 nonce 를 만들어 <script nonce> 에 붙이고 'unsafe-inline' 을 빼세요" });
		}
		if (has(v, "'unsafe-eval'")) f.push({ header: H, level: 'warn', title: "'unsafe-eval' — eval·new Function·setTimeout(문자열) 허용", fix: "라이브러리가 요구하지 않으면 빼세요. WebAssembly 만이면 'wasm-unsafe-eval'" });
		if (strict && !nonceOrHash) f.push({ header: H, level: 'bad', title: "'strict-dynamic' 인데 nonce·hash 가 없음 — HTML 에 적은 스크립트가 하나도 실행되지 않음" });
		if (!strict) {
			if (v.includes('*')) f.push({ header: H, level: 'bad', title: '* — 어느 사이트의 스크립트든 실행', fix: "'self' 와 쓰는 호스트만" });
			for (const s of ['http:', 'https:', 'data:', 'blob:']) if (has(v, s)) f.push({ header: H, level: s === 'blob:' ? 'warn' : 'bad', title: `${s} — 그 스킴의 스크립트를 모두 실행${s === 'data:' ? ' (data: URL 스크립트 주입)' : ''}` });
			for (const x of v) {
				const host = /^(?:https?:\/\/)?(\*\.)?([a-z0-9.-]+)/i.exec(x)?.[0].replace(/^https?:\/\//, '').replace(/^\*\./, '');
				if (host && !x.startsWith("'") && RISKY_HOSTS.some((r) => r.test(host))) f.push({ header: H, level: 'warn', title: `${x} — 누구나 올린 파일·JSONP 를 내주는 곳이라 CSP 를 우회할 수 있음`, fix: "nonce + 'strict-dynamic' 으로 바꾸거나 정확한 경로까지" });
			}
		} else if (v.some((x) => !x.startsWith("'") || has(v, "'self'"))) f.push({ header: H, level: 'info', title: "'strict-dynamic' 이 있어 'self'·호스트·스킴은 무시됨 (옛 브라우저용)" });
	}
	if (d.name === 'frame-ancestors' && v.some((x) => /^'(unsafe|nonce|sha)/.test(lc(x)))) f.push({ header: H, level: 'warn', title: 'frame-ancestors 에는 출처만 — 키워드는 무시' });
	if (d.name === 'object-src' && !has(v, "'none'")) f.push({ header: H, level: 'warn', title: "object-src 는 'none' 이 안전 (플러그인으로 스크립트 실행)" });
	if (v.length === 0 && !['upgrade-insecure-requests', 'block-all-mixed-content', 'sandbox'].includes(d.name)) f.push({ header: H, level: 'info', title: "값이 없음 — 'none' 과 같음" });
	return f;
}

function lev(a: string, b: string): number {
	const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
	for (let j = 1; j <= b.length; j++) m[0][j] = j;
	for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
	return m[a.length][b.length];
}

function cspFindings(policies: Policy[]): Finding[] {
	const f: Finding[] = [];
	const enforced = policies.filter((p) => !p.reportOnly);
	if (!policies.length) {
		f.push({ header: 'Content-Security-Policy', level: 'warn', title: 'CSP 없음 — XSS 가 나면 막을 장치가 없음', fix: "처음엔 Content-Security-Policy-Report-Only 로 위반만 모아 보고 맞춘 뒤 바꾸세요. 아래 설정에 시작점이 있습니다." });
		return f;
	}
	if (!enforced.length) f.push({ header: 'Content-Security-Policy-Report-Only', level: 'warn', title: 'Report-Only 만 있음 — 위반을 보고만 하고 막지는 않음' });
	for (const [i, p] of enforced.entries()) {
		const n = enforced.length > 1 ? ` (정책 ${i + 1})` : '';
		for (const d of p.duplicates) f.push({ header: 'Content-Security-Policy', level: 'warn', title: `${d} 가 두 번${n} — 뒤의 것은 무시됨` });
		if (!effective(p, 'script-elem')) f.push({ header: 'Content-Security-Policy', level: 'bad', title: `script-src·default-src 가 없음${n} — 스크립트를 막지 않음` });
		const obj = effective(p, 'object');
		if (!obj || !has(obj.values, "'none'")) f.push({ header: 'Content-Security-Policy', level: 'warn', title: `object-src 'none' 없음${n}`, detail: '<object>·<embed> 로 스크립트를 실행할 수 있는 브라우저가 있습니다.', fix: "object-src 'none'" });
		const sv = effective(p, 'script-elem')?.values ?? [];
		if (!p.map.has('base-uri')) f.push({ header: 'Content-Security-Policy', level: sv.some((x) => isNonce(x)) || has(sv, "'strict-dynamic'") ? 'warn' : 'info', title: `base-uri 없음${n}`, detail: '<base href> 를 끼워 넣으면 상대 주소 스크립트가 다른 곳에서 옵니다 (nonce 를 쓸 때 특히). default-src 는 base-uri 를 대신하지 않습니다.', fix: "base-uri 'self' (또는 'none')" });
		if (!p.map.has('frame-ancestors')) f.push({ header: 'Content-Security-Policy', level: 'info', title: `frame-ancestors 없음${n} — 클릭재킹은 X-Frame-Options 에 맡김`, fix: "frame-ancestors 'self'" });
		if (!p.map.has('form-action')) f.push({ header: 'Content-Security-Policy', level: 'info', title: `form-action 없음${n} — 끼워 넣은 폼이 다른 곳으로 보낼 수 있음 (default-src 가 대신하지 않음)`, fix: "form-action 'self'" });
	}
	return f;
}

/** 응답 헤더 전체 점검. https: 그 사이트가 https 인지 (모르면 헤더·상태 줄로 짐작) */
export function analyze(text: string, opts: { https?: boolean } = {}): Report {
	const parsed = parseResponse(text);
	const h = parsed.headers;
	const https = opts.https ?? parsed.https;
	const f: Finding[] = [];
	const policies = [...all(h, 'content-security-policy').flatMap((v) => splitPolicies(v)), ...all(h, 'content-security-policy-report-only').flatMap((v) => splitPolicies(v, true))];
	f.push(...cspFindings(policies));
	const directives = policies.flatMap((p, i) => p.directives.map((d) => ({ name: d.name, values: d.values, policy: i, reportOnly: p.reportOnly, notes: directiveNotes(p, d) })));
	if (all(h, 'x-content-security-policy').length || all(h, 'x-webkit-csp').length) f.push({ header: 'X-Content-Security-Policy', level: 'warn', title: 'X-Content-Security-Policy·X-WebKit-CSP 는 옛 이름 — 지금 브라우저는 무시', fix: 'Content-Security-Policy 로' });

	// HSTS
	const hsts = all(h, 'strict-transport-security');
	if (!hsts.length) f.push({ header: 'Strict-Transport-Security', level: https === false ? 'info' : 'warn', title: https === false ? 'HSTS 없음 (http 응답에는 붙여도 브라우저가 무시)' : 'HSTS 없음 — 처음 접속·주소창 입력이 http 로 가로채일 수 있음', fix: 'Strict-Transport-Security: max-age=31536000; includeSubDomains' });
	else {
		if (hsts.length > 1) f.push({ header: 'Strict-Transport-Security', level: 'warn', title: `HSTS 헤더가 ${hsts.length}개 — 브라우저는 첫째만 봄` });
		const s = parseHsts(hsts[0]);
		for (const e of s.errors) f.push({ header: 'Strict-Transport-Security', level: 'bad', title: e });
		if (https === false) f.push({ header: 'Strict-Transport-Security', level: 'info', title: 'http 응답의 HSTS 는 브라우저가 무시 (https 응답에 붙어야 함)' });
		if (s.maxAge === 0) f.push({ header: 'Strict-Transport-Security', level: 'warn', title: 'max-age=0 — HSTS 를 지움 (끄는 중이 아니면 실수)' });
		else if (s.maxAge !== null && s.maxAge < 15552000) f.push({ header: 'Strict-Transport-Security', level: 'warn', title: `max-age ${fmtDays(s.maxAge)} — 짧음 (권장 1년 31536000)` });
		else if (s.maxAge !== null) f.push({ header: 'Strict-Transport-Security', level: 'ok', title: `max-age ${fmtDays(s.maxAge)}${s.includeSubDomains ? ' · includeSubDomains' : ''}${s.preload ? ' · preload' : ''}` });
		if (!s.includeSubDomains && s.maxAge) f.push({ header: 'Strict-Transport-Security', level: 'info', title: 'includeSubDomains 없음 — 하위 도메인은 http 로 열릴 수 있음 (하위 도메인이 모두 https 면 붙이세요)' });
		if (s.preload && (!s.includeSubDomains || (s.maxAge ?? 0) < 31536000)) f.push({ header: 'Strict-Transport-Security', level: 'warn', title: 'preload 목록(hstspreload.org)은 max-age 1년 이상·includeSubDomains 가 있어야 받아 줌' });
	}

	// 클릭재킹
	const xfo = all(h, 'x-frame-options');
	const fa = policies.some((p) => !p.reportOnly && p.map.has('frame-ancestors'));
	if (!xfo.length && !fa) f.push({ header: 'X-Frame-Options', level: 'warn', title: '클릭재킹 방어 없음 (X-Frame-Options 도 CSP frame-ancestors 도 없음)', fix: "X-Frame-Options: SAMEORIGIN 또는 CSP frame-ancestors 'self'" });
	if (xfo.length) {
		const vals = xfoValues(xfo);
		if (fa) f.push({ header: 'X-Frame-Options', level: 'info', title: 'CSP frame-ancestors 가 있어 X-Frame-Options 는 무시됨 (옛 브라우저용)' });
		for (const v of vals) if (!['DENY', 'SAMEORIGIN'].includes(v)) f.push({ header: 'X-Frame-Options', level: 'warn', title: `${v} — 지금 브라우저는 모르는 값이라 무시 (ALLOW-FROM 은 폐지)`, fix: "다른 사이트에 허용하려면 CSP frame-ancestors https://그사이트" });
		if (new Set(vals).size > 1) f.push({ header: 'X-Frame-Options', level: 'warn', title: `값이 여럿 (${vals.join(', ')}) — 브라우저는 DENY 가 있으면 DENY 로 봄`, detail: '서버(nginx)와 앱(Spring Security)이 둘 다 붙이는 경우가 흔합니다. 한 곳에서만 붙이세요.' });
		else if (vals.length && ['DENY', 'SAMEORIGIN'].includes(vals[0]) && !fa) f.push({ header: 'X-Frame-Options', level: 'ok', title: vals[0] });
	}

	// nosniff
	const xcto = all(h, 'x-content-type-options');
	if (!xcto.length) f.push({ header: 'X-Content-Type-Options', level: 'warn', title: 'nosniff 없음 — 브라우저가 내용을 보고 형식을 짐작(올린 파일이 스크립트로 실행될 수 있음)', fix: 'X-Content-Type-Options: nosniff' });
	else if (xcto[0].trim().toLowerCase() !== 'nosniff') f.push({ header: 'X-Content-Type-Options', level: 'warn', title: `값은 nosniff 하나뿐 ("${xcto[0]}" 는 무시)` });
	else f.push({ header: 'X-Content-Type-Options', level: 'ok', title: 'nosniff' });

	// Referrer-Policy
	const rp = all(h, 'referrer-policy');
	if (!rp.length) f.push({ header: 'Referrer-Policy', level: 'info', title: `없음 — 브라우저 기본값 ${DEFAULT_REFERRER} (다른 사이트에는 출처만)` });
	else {
		const r = referrerPolicy(rp);
		for (const u of r.unknown) f.push({ header: 'Referrer-Policy', level: 'warn', title: `「${u}」 는 모르는 값 — 무시` });
		if (!r.policy) f.push({ header: 'Referrer-Policy', level: 'warn', title: `알아듣는 값이 없어 기본값 ${DEFAULT_REFERRER}` });
		else if (r.policy === 'unsafe-url') f.push({ header: 'Referrer-Policy', level: 'bad', title: 'unsafe-url — 쿼리까지 든 전체 주소를 http 사이트에도 보냄 (주소의 토큰·개인정보가 샘)', fix: 'strict-origin-when-cross-origin' });
		else if (r.policy === 'no-referrer-when-downgrade' || r.policy === 'origin-when-cross-origin') f.push({ header: 'Referrer-Policy', level: 'warn', title: `${r.policy} — 다른 사이트에 ${r.policy === 'origin-when-cross-origin' ? 'http 로 내려가도 출처를' : '전체 주소(쿼리 포함)를'} 보냄`, fix: 'strict-origin-when-cross-origin' });
		else f.push({ header: 'Referrer-Policy', level: 'ok', title: r.policy + (rp.join(',').includes(',') ? ` (여럿 중 알아듣는 마지막 값)` : '') });
	}

	// Permissions-Policy
	const pp = all(h, 'permissions-policy');
	if (all(h, 'feature-policy').length) f.push({ header: 'Feature-Policy', level: 'info', title: 'Feature-Policy 는 옛 이름 — Permissions-Policy 로 (문법이 다름: camera=())' });
	if (!pp.length) f.push({ header: 'Permissions-Policy', level: 'info', title: '없음 — 카메라·마이크·위치 등은 기본값(이 사이트와 같은 출처 iframe 은 허용)', fix: 'Permissions-Policy: camera=(), microphone=(), geolocation=()' });
	else {
		const r = parsePermissions(pp.join(', '));
		if (r.error) f.push({ header: 'Permissions-Policy', level: 'bad', title: r.error });
		else {
			for (const x of r.features) if (x.name === 'interest-cohort') f.push({ header: 'Permissions-Policy', level: 'info', title: 'interest-cohort (FLoC) 는 없어진 기능 — 빼도 됨' });
			const open = r.features.filter((x) => x.allow.includes('*')).map((x) => x.name);
			f.push({ header: 'Permissions-Policy', level: open.length ? 'warn' : 'ok', title: open.length ? `${open.join(', ')}=* — 모든 iframe 에 허용` : `기능 ${r.features.length}개 제한` });
		}
	}

	// 격리
	const coop = all(h, 'cross-origin-opener-policy')[0];
	if (coop && !/^(same-origin|same-origin-allow-popups|unsafe-none|noopener-allow-popups)\b/i.test(coop)) f.push({ header: 'Cross-Origin-Opener-Policy', level: 'warn', title: `「${coop}」 는 모르는 값` });
	const coep = all(h, 'cross-origin-embedder-policy')[0];
	if (coep && !/^(require-corp|credentialless|unsafe-none)\b/i.test(coep)) f.push({ header: 'Cross-Origin-Embedder-Policy', level: 'warn', title: `「${coep}」 는 모르는 값` });
	if (coop && coep && /^same-origin/i.test(coop) && /^(require-corp|credentialless)/i.test(coep)) f.push({ header: 'Cross-Origin-Opener-Policy', level: 'ok', title: '교차 출처 격리 (SharedArrayBuffer·정밀 타이머 사용 가능)' });

	// 폐지된 것
	const xxss = all(h, 'x-xss-protection')[0];
	if (xxss !== undefined && xxss.trim() !== '0') f.push({ header: 'X-XSS-Protection', level: 'info', title: `${xxss} — 지금 브라우저는 무시하고, 옛 IE·Chrome 에서는 오히려 정보가 새는 구멍이 있었음`, fix: 'X-XSS-Protection: 0 이나 빼기 (막는 일은 CSP 가)' });
	if (all(h, 'expect-ct').length) f.push({ header: 'Expect-CT', level: 'info', title: 'Expect-CT 는 폐지 — 빼도 됨' });
	if (all(h, 'public-key-pins').length) f.push({ header: 'Public-Key-Pins', level: 'warn', title: 'HPKP 는 폐지 (잘못 걸면 사이트가 몇 달 막혔음) — 빼세요' });

	// 버전 노출
	for (const n of LEAK) {
		for (const v of all(h, n)) {
			const ver = /\d/.test(v);
			if (n === 'server' && !ver) continue;
			f.push({ header: h.find((x) => x.name.toLowerCase() === n)!.name, level: 'warn', title: `${v} — ${ver ? '제품·버전' : '쓰는 기술'}이 드러남 (알려진 취약점을 골라 공격)`, fix: n === 'server' ? 'nginx: server_tokens off; · Tomcat: server.server-header= (빈 값) · Apache: ServerTokens Prod' : n === 'x-powered-by' ? 'Express: app.disable("x-powered-by") · PHP: expose_php=Off · nginx 뒤라면 proxy_hide_header X-Powered-By;' : 'proxy_hide_header 로 지우세요' });
		}
	}

	// CORS 짧게
	const acao = all(h, 'access-control-allow-origin')[0];
	const acac = all(h, 'access-control-allow-credentials')[0];
	if (acao === '*' && acac?.toLowerCase() === 'true') f.push({ header: 'Access-Control-Allow-Origin', level: 'warn', title: '* 와 Allow-Credentials: true 는 함께 쓸 수 없음 — 브라우저가 응답을 버림 (CORS 탭에서 자세히)' });
	if (acao === 'null') f.push({ header: 'Access-Control-Allow-Origin', level: 'bad', title: 'null 출처 허용 — sandbox iframe·file: 페이지 누구나 읽음' });

	// 쿠키
	const cookies = all(h, 'set-cookie')
		.map((v) => parseSetCookie(v))
		.filter((c): c is Cookie => !!c)
		.map((c) => ({ cookie: c, findings: cookieFindings(c, https) }));
	if (cookies.length) {
		const cc = all(h, 'cache-control').join(',').toLowerCase();
		if (!/no-store|private/.test(cc)) f.push({ header: 'Cache-Control', level: 'warn', title: 'Set-Cookie 응답인데 Cache-Control 에 private·no-store 가 없음 — 중간 캐시(CDN)가 다른 사람에게 이 응답(과 쿠키)을 줄 수 있음', fix: 'Cache-Control: no-store (로그인·개인 화면)' });
	}

	const score = { bad: 0, warn: 0, ok: 0 };
	for (const x of [...f, ...directives.flatMap((d) => d.notes), ...cookies.flatMap((c) => c.findings)]) if (x.level === 'bad' || x.level === 'warn' || x.level === 'ok') score[x.level]++;
	return { parsed: { ...parsed, https }, findings: f, policies, directives, cookies, score };
}

const fmtDays = (s: number) => (s >= 86400 ? `${Math.round((s / 86400) * 10) / 10}일` : `${s}초`);

// ── 권장 헤더 · 설정 만들기 ──

export type Recommend = { csp: string; hsts: string; xfo: 'DENY' | 'SAMEORIGIN'; referrer: ReferrerPolicy; permissions: string; reportOnly: boolean };
export const BASE_CSP = "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'";

/** 지금 정책에서 빠진 base-uri·object-src·frame-ancestors·form-action 만 채운다 (없으면 시작점) */
export function recommend(r: Report): Recommend {
	const p = r.policies.find((x) => !x.reportOnly) ?? r.policies[0];
	let csp = BASE_CSP;
	if (p) {
		// 겹친 것·모르는 지시어는 빼고 나머지는 그대로 ('unsafe-inline' 을 nonce 로 바꾸는 건 앱 몫이라 경고로만 알림)
		const parts = p.directives.filter((d, i, a) => a.findIndex((x) => x.name === d.name) === i && d.name in CSP_DIRECTIVES).map((d) => d.raw);
		const names = new Set(p.directives.map((d) => d.name));
		if (!names.has('object-src') && !has(effective(p, 'object')?.values ?? [], "'none'")) parts.push("object-src 'none'");
		if (!names.has('base-uri')) parts.push("base-uri 'self'");
		if (!names.has('frame-ancestors')) parts.push("frame-ancestors 'self'");
		if (!names.has('form-action')) parts.push("form-action 'self'");
		csp = parts.join('; ');
	}
	const hsts = r.parsed.headers.find((x) => x.name.toLowerCase() === 'strict-transport-security');
	const hs = hsts ? parseHsts(hsts.value) : null;
	const xfo = xfoValues(all(r.parsed.headers, 'x-frame-options')).includes('DENY') ? 'DENY' : 'SAMEORIGIN';
	const rp = referrerPolicy(all(r.parsed.headers, 'referrer-policy')).policy;
	const pp = all(r.parsed.headers, 'permissions-policy').join(', ');
	return {
		csp,
		hsts: `max-age=${Math.max(31536000, hs?.maxAge ?? 0)}; includeSubDomains${hs?.preload ? '; preload' : ''}`,
		xfo,
		referrer: rp && !['unsafe-url', 'no-referrer-when-downgrade', 'origin-when-cross-origin'].includes(rp) ? rp : 'strict-origin-when-cross-origin',
		permissions: pp && !parsePermissions(pp).error ? pp : 'camera=(), microphone=(), geolocation=()',
		reportOnly: !p
	};
}

const javaStr = (s: string) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const REF_ENUM: Record<ReferrerPolicy, string> = {
	'no-referrer': 'NO_REFERRER',
	'no-referrer-when-downgrade': 'NO_REFERRER_WHEN_DOWNGRADE',
	'same-origin': 'SAME_ORIGIN',
	origin: 'ORIGIN',
	'strict-origin': 'STRICT_ORIGIN',
	'origin-when-cross-origin': 'ORIGIN_WHEN_CROSS_ORIGIN',
	'strict-origin-when-cross-origin': 'STRICT_ORIGIN_WHEN_CROSS_ORIGIN',
	'unsafe-url': 'UNSAFE_URL'
};

/**
 * Spring Security 6.4+·7 의 SecurityFilterChain (Spring Boot 3.4+·4). 버전마다 실제로 컴파일해 띄우고 curl 로 헤더를 본다 (tests/fixtures/sechead/app).
 * HSTS 는 Spring Security 가 https 요청에만 붙인다 — nginx 뒤라면 server.forward-headers-strategy 를 켜야 붙는다.
 */
export function springSnippet(r: Recommend): string {
	const hsts = /max-age=(\d+)/.exec(r.hsts)![1];
	return `import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy;
import org.springframework.security.web.header.writers.XXssProtectionHeaderWriter.HeaderValue;

@Configuration
public class SecurityHeadersConfig {

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
            // .authorizeHttpRequests(...) 등 원래 설정은 그대로
            .headers(headers -> headers
                .contentSecurityPolicy(csp -> csp
                    .policyDirectives(${javaStr(r.csp)})${r.reportOnly ? '\n                    .reportOnly()' : ''})
                .httpStrictTransportSecurity(hsts -> hsts
                    .maxAgeInSeconds(${hsts})
                    .includeSubDomains(${r.hsts.includes('includeSubDomains')})${r.hsts.includes('preload') ? '\n                    .preload(true)' : ''})
                .frameOptions(frame -> frame.${r.xfo === 'DENY' ? 'deny' : 'sameOrigin'}())
                .referrerPolicy(ref -> ref.policy(ReferrerPolicy.${REF_ENUM[r.referrer]}))
                .permissionsPolicyHeader(pp -> pp.policy(${javaStr(r.permissions)}))
                .xssProtection(xss -> xss.headerValue(HeaderValue.DISABLED))
                // X-Content-Type-Options: nosniff 와 Cache-Control: no-store 는 기본으로 붙는다
            );
        return http.build();
    }
}
`;
}

/** nginx: server(또는 http) 블록에. location 에 add_header 가 하나라도 있으면 위 단계 것은 상속되지 않는다 (nginx -t·curl 로 확인) */
export function nginxSnippet(r: Recommend, opts: { hideUpstream?: boolean } = { hideUpstream: true }): string {
	const q = (s: string) => '"' + s.replace(/"/g, '\\"') + '"';
	const lines = [
		'# server { ... } 안 (location 에 add_header 가 따로 있으면 거기에도 다시 적어야 함)',
		'server_tokens off;',
		`add_header Content-Security-Policy${r.reportOnly ? '-Report-Only' : ''} ${q(r.csp)} always;`,
		`add_header Strict-Transport-Security ${q(r.hsts)} always;`,
		`add_header X-Frame-Options ${q(r.xfo)} always;`,
		'add_header X-Content-Type-Options "nosniff" always;',
		`add_header Referrer-Policy ${q(r.referrer)} always;`,
		`add_header Permissions-Policy ${q(r.permissions)} always;`
	];
	if (opts.hideUpstream)
		lines.push(
			'# 뒤 서버(Spring Security 등)가 같은 헤더를 붙이면 두 번 나가므로 지운다',
			'proxy_hide_header X-Powered-By;',
			'proxy_hide_header X-Frame-Options;',
			'proxy_hide_header Content-Security-Policy;',
			'proxy_hide_header Strict-Transport-Security;',
			'proxy_hide_header X-Content-Type-Options;',
			'proxy_hide_header Referrer-Policy;',
			'proxy_hide_header Permissions-Policy;',
			'# 뒤 서버 쿠키에 Secure·HttpOnly·SameSite 붙이기 (nginx 1.19.3+)',
			'proxy_cookie_flags ~ secure httponly samesite=lax;'
		);
	return lines.join('\n') + '\n';
}

/** Spring Boot 세션 쿠키 설정 (application.properties) */
export const SPRING_COOKIE = `server.servlet.session.cookie.secure=true
server.servlet.session.cookie.http-only=true
server.servlet.session.cookie.same-site=lax
# nginx·로드밸런서 뒤 (X-Forwarded-Proto 로 https 를 알아야 HSTS·Secure 쿠키·리다이렉트가 맞음)
server.forward-headers-strategy=native
`;

/** 예시: 흔한 응답 (Spring Boot + Spring Security 기본, nginx 앞단) */
export const SAMPLE = `HTTP/2 200
server: nginx/1.24.0
content-type: text/html;charset=UTF-8
x-powered-by: Express
content-security-policy: default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src * data:
strict-transport-security: max-age=86400
x-frame-options: DENY
x-frame-options: SAMEORIGIN
x-xss-protection: 1; mode=block
referrer-policy: no-referrer-when-downgrade
permissions-policy: camera 'none'
set-cookie: JSESSIONID=8F2C1A; Path=/; HttpOnly
set-cookie: theme=dark; Path=/; SameSite=None
cache-control: no-cache
`;

/** Spring Security 6.5·7.2 가 아무 설정 없이 붙이는 헤더 (tests/fixtures/sechead/boot3·boot4.plain.txt 에서 잰 것) */
export const SPRING_DEFAULTS: { name: string; value: string; note?: string }[] = [
	{ name: 'Cache-Control', value: 'no-cache, no-store, max-age=0, must-revalidate' },
	{ name: 'Expires', value: '0' },
	{ name: 'Pragma', value: 'no-cache' },
	{ name: 'Strict-Transport-Security', value: 'max-age=31536000 ; includeSubDomains', note: 'https 요청에만 (nginx 뒤면 server.forward-headers-strategy=native 와 X-Forwarded-Proto 가 있어야)' },
	{ name: 'X-Content-Type-Options', value: 'nosniff' },
	{ name: 'X-Frame-Options', value: 'DENY' },
	{ name: 'X-XSS-Protection', value: '0' }
];
