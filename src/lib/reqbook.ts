// API 요청 모음: 요청을 폼으로 편집하고 환경 변수({{name}})를 바꿔 끼우며, 모음(폴더)으로 저장한다.
// 보내기는 하지 않는다 — curl·fetch·Java·Python 코드로 뽑아 사용자가 실행한다.
// 가져오기: Postman Collection v2.0/v2.1·Postman 환경·Insomnia v4 내보내기·HAR·OpenAPI 3.x·Swagger 2.0(openapi.ts)·curl 명령·이 도구의 내보내기 파일.
// 내보내기: 이 도구 형식, Postman Collection v2.1·Postman 환경.
import * as C from './curl';
import { looksLikeOpenApi, parseDoc, importOpenApi } from './openapi';

export type KV = { key: string; value: string; on: boolean; desc?: string; secret?: boolean };
export type FormField = KV & { file?: boolean };
export type Auth =
	| { type: 'inherit' }
	| { type: 'none' }
	| { type: 'bearer'; token: string }
	| { type: 'basic'; user: string; pass: string }
	| { type: 'apikey'; key: string; value: string; in: 'header' | 'query' };
export type RawLang = 'json' | 'text' | 'xml' | 'html' | 'javascript';
export type Body =
	| { mode: 'none' }
	| { mode: 'raw'; lang: RawLang; text: string }
	| { mode: 'urlencoded'; fields: KV[] }
	| { mode: 'formdata'; fields: FormField[] }
	| { mode: 'file'; path: string };

export type Request = {
	kind: 'request';
	id: string;
	name: string;
	method: string;
	/** 쿼리 없는 주소 ({{변수}} 그대로) */
	url: string;
	query: KV[];
	headers: KV[];
	body: Body;
	auth: Auth;
	follow: boolean;
	insecure: boolean;
	timeout?: number;
	desc?: string;
};
export type Folder = { kind: 'folder'; id: string; name: string; items: Item[]; auth: Auth; desc?: string };
export type Item = Request | Folder;
export type Collection = { kind: 'collection'; id: string; name: string; items: Item[]; vars: KV[]; auth: Auth; desc?: string };
export type Env = { id: string; name: string; vars: KV[] };
export type Workspace = { v: 1; collections: Collection[]; envs: Env[]; activeEnv?: string; selected?: string; open: string[] };

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

export function newId(): string {
	if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
	return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
export const kv = (key = '', value = '', on = true): KV => ({ key, value, on });
export function newRequest(name = '새 요청', over: Partial<Request> = {}): Request {
	return { kind: 'request', id: newId(), name, method: 'GET', url: '', query: [], headers: [], body: { mode: 'none' }, auth: { type: 'inherit' }, follow: false, insecure: false, ...over };
}
export const newFolder = (name = '새 폴더'): Folder => ({ kind: 'folder', id: newId(), name, items: [], auth: { type: 'inherit' } });
export const newCollection = (name = '새 모음'): Collection => ({ kind: 'collection', id: newId(), name, items: [], vars: [], auth: { type: 'none' } });
export const emptyWorkspace = (): Workspace => ({ v: 1, collections: [], envs: [], open: [] });

// ── 트리 ──

export type Node = Collection | Item;
/** id 까지의 경로 [모음, 폴더..., 대상] */
export function findPath(ws: Workspace, id: string): Node[] | undefined {
	const walk = (items: Item[], path: Node[]): Node[] | undefined => {
		for (const it of items) {
			if (it.id === id) return [...path, it];
			if (it.kind === 'folder') { const r = walk(it.items, [...path, it]); if (r) return r; }
		}
	};
	for (const c of ws.collections) {
		if (c.id === id) return [c];
		const r = walk(c.items, [c]);
		if (r) return r;
	}
}
export function* walkRequests(items: Item[], path: (Collection | Folder)[] = []): Generator<{ req: Request; path: (Collection | Folder)[] }> {
	for (const it of items) {
		if (it.kind === 'request') yield { req: it, path };
		else yield* walkRequests(it.items, [...path, it]);
	}
}
export function countRequests(items: Item[]): number {
	return [...walkRequests(items)].length;
}
/** 부모의 items 에서 빼고, 뺀 것을 돌려준다 */
export function removeNode(ws: Workspace, id: string): Node | undefined {
	const i = ws.collections.findIndex((c) => c.id === id);
	if (i >= 0) return ws.collections.splice(i, 1)[0];
	const path = findPath(ws, id);
	if (!path || path.length < 2) return;
	const parent = path[path.length - 2] as Collection | Folder;
	const j = parent.items.findIndex((x) => x.id === id);
	return j >= 0 ? parent.items.splice(j, 1)[0] : undefined;
}
/** 새 id 로 깊은 복사 */
export function cloneNode<T extends Node>(n: T): T {
	const c = structuredClone(n) as T;
	const re = (x: Node) => { x.id = newId(); if (x.kind !== 'request') x.items.forEach(re); };
	re(c);
	return c;
}
/** 같은 부모 안에서 위·아래로 */
export function moveNode(ws: Workspace, id: string, dir: -1 | 1): boolean {
	const list: { id: string }[] | undefined = ws.collections.some((c) => c.id === id) ? ws.collections : (() => { const p = findPath(ws, id); return p && p.length >= 2 ? (p[p.length - 2] as Folder).items : undefined; })();
	if (!list) return false;
	const i = list.findIndex((x) => x.id === id);
	const j = i + dir;
	if (i < 0 || j < 0 || j >= list.length) return false;
	[list[i], list[j]] = [list[j], list[i]];
	return true;
}

// ── 주소·쿼리 ──

/** "https://h/p?a=1&b" → 주소 + 쿼리 (값은 원문 그대로, 디코딩하지 않음) */
export function splitUrl(full: string): { url: string; query: KV[] } {
	const hash = full.indexOf('#');
	const noHash = hash >= 0 ? full.slice(0, hash) : full;
	const q = noHash.indexOf('?');
	if (q < 0) return { url: noHash, query: [] };
	const query = noHash.slice(q + 1).split('&').filter((p) => p !== '').map((p) => { const e = p.indexOf('='); return e < 0 ? kv(p, '') : kv(p.slice(0, e), p.slice(e + 1)); });
	return { url: noHash.slice(0, q), query };
}
export function joinUrl(url: string, query: KV[]): string {
	const q = query.filter((x) => x.on && x.key !== '').map((x) => (x.value === '' ? x.key : `${x.key}=${x.value}`));
	return q.length ? `${url}${url.includes('?') ? '&' : '?'}${q.join('&')}` : url;
}

// ── 변수 ──

const VAR = /\{\{\s*([^{}\s]+?)\s*\}\}/g;
export type VarSource = { name: string; value: string; from: string; secret?: boolean };

/** 우선순위: 환경 > 모음 변수 (Postman 과 같음) */
export function varScope(ws: Workspace, col?: Collection): Map<string, VarSource> {
	const m = new Map<string, VarSource>();
	for (const v of col?.vars ?? []) if (v.on && v.key) m.set(v.key, { name: v.key, value: v.value, from: '모음 변수', secret: v.secret });
	const env = ws.envs.find((e) => e.id === ws.activeEnv);
	for (const v of env?.vars ?? []) if (v.on && v.key) m.set(v.key, { name: v.key, value: v.value, from: `환경 ${env!.name}`, secret: v.secret });
	return m;
}

function dynamicVar(name: string): string | undefined {
	switch (name) {
		case '$guid': case '$randomUUID': return newId();
		case '$timestamp': return String(Math.floor(Date.now() / 1000));
		case '$isoTimestamp': return new Date().toISOString();
		case '$randomInt': return String(Math.floor(Math.random() * 1001));
	}
}

/** {{이름}} 을 값으로. 못 찾은 이름은 그대로 두고 missing 에 모은다 */
export function resolveVars(s: string, scope: Map<string, VarSource>, missing?: Set<string>, used?: Set<string>, depth = 0): string {
	return s.replace(VAR, (m, name: string) => {
		const v = scope.get(name);
		if (v) { used?.add(name); return depth < 5 ? resolveVars(v.value, scope, missing, used, depth + 1) : v.value; }
		const d = dynamicVar(name);
		if (d !== undefined) return d;
		missing?.add(name);
		return m;
	});
}
export function varsIn(s: string): string[] {
	return [...s.matchAll(VAR)].map((m) => m[1]);
}

// ── Req (curl.ts 모델) 로 ──

export function effectiveAuth(path: Node[]): { auth: Auth; from?: string } {
	for (let i = path.length - 1; i >= 0; i--) {
		const n = path[i];
		if (n.kind === 'request' || n.kind === 'folder' || n.kind === 'collection') {
			if (n.auth.type !== 'inherit') return { auth: n.auth, from: i === path.length - 1 ? undefined : n.name };
		}
	}
	return { auth: { type: 'none' } };
}

const LANG_TYPE: Record<RawLang, string> = { json: 'application/json', text: 'text/plain', xml: 'application/xml', html: 'text/html', javascript: 'application/javascript' };
/** form 인코딩. 변수를 살리는 경우 {{x}} 는 인코딩하지 않는다 */
function formEncode(s: string, keepVars: boolean): string {
	const enc = encodeURIComponent(s).replace(/%20/g, '+');
	return keepVars ? enc.replace(/%7B%7B(.+?)%7D%7D/g, (_m, v) => `{{${decodeURIComponent(v)}}}`) : enc;
}

export type Built = { req: C.Req; missing: string[]; used: string[]; secrets: string[]; authFrom?: string };

/** 편집 중인 요청 → curl.ts 의 Req (코드 생성용). resolve=false 면 {{변수}} 를 그대로 둔다 */
export function buildReq(ws: Workspace, id: string, resolve = true): Built | undefined {
	const path = findPath(ws, id);
	const r = path?.[path.length - 1];
	if (!path || !r || r.kind !== 'request') return;
	const col = path[0] as Collection;
	const scope = varScope(ws, col);
	const missing = new Set<string>();
	const used = new Set<string>();
	const R = (s: string) => (resolve ? resolveVars(s, scope, missing, used) : (varsIn(s).forEach((v) => (scope.has(v) ? used.add(v) : dynamicVar(v) === undefined && missing.add(v))), s));
	const { auth, from } = effectiveAuth(path);
	const query = r.query.filter((q) => q.on && q.key).map((q) => kv(R(q.key), R(q.value)));
	if (auth.type === 'apikey' && auth.in === 'query' && auth.key) query.push(kv(R(auth.key), R(auth.value)));
	let url = joinUrl(R(r.url.trim()), query);
	if (url && !/^[a-z][\w+.-]*:\/\//i.test(url) && !/^\{\{/.test(url)) url = 'https://' + url;
	const headers: [string, string][] = r.headers.filter((h) => h.on && h.key).map((h) => [R(h.key), R(h.value)]);
	const hasH = (n: string) => headers.some(([k]) => k.toLowerCase() === n.toLowerCase());
	const req: C.Req = { method: r.method, url, headers, follow: r.follow, insecure: r.insecure, compressed: false, timeout: r.timeout, warnings: [] };
	if (auth.type === 'bearer' && !hasH('authorization')) headers.push(['Authorization', `Bearer ${R(auth.token)}`]);
	if (auth.type === 'basic') req.user = [R(auth.user), R(auth.pass)];
	if (auth.type === 'apikey' && auth.in === 'header' && auth.key && !hasH(auth.key)) headers.push([R(auth.key), R(auth.value)]);
	const b = r.body;
	if (b.mode === 'raw' && (b.text !== '' || r.method !== 'GET')) {
		req.body = { kind: 'text', text: R(b.text) };
		if (!hasH('content-type')) headers.push(['Content-Type', LANG_TYPE[b.lang]]);
	} else if (b.mode === 'urlencoded') {
		const f = b.fields.filter((x) => x.on && x.key);
		if (f.length) {
			req.body = { kind: 'text', text: f.map((x) => `${formEncode(R(x.key), true)}=${formEncode(R(x.value), true)}`).join('&') };
			if (!hasH('content-type')) headers.push(['Content-Type', 'application/x-www-form-urlencoded']);
		}
	} else if (b.mode === 'formdata') {
		const f = b.fields.filter((x) => x.on && x.key);
		if (f.length) req.body = { kind: 'multipart', parts: f.map((x) => ({ name: R(x.key), value: R(x.value), file: x.file || undefined })) };
	} else if (b.mode === 'file' && b.path) {
		req.body = { kind: 'text', text: '', file: R(b.path) };
	}
	if (req.body && (r.method === 'GET' || r.method === 'HEAD')) req.warnings.push(`${r.method} 에 본문이 있습니다. 서버·라이브러리에 따라 무시하거나 거부합니다.`);
	if (!url) req.warnings.push('주소가 비어 있습니다.');
	if (missing.size) req.warnings.push(`값이 없는 변수: ${[...missing].map((m) => `{{${m}}}`).join(', ')}`);
	const secrets = [...used].map((n) => scope.get(n)).filter((v): v is VarSource => !!v?.secret && v.value.length >= 3).map((v) => v.value);
	if (auth.type === 'bearer' && auth.token && !varsIn(auth.token).length) secrets.push(auth.token);
	if (auth.type === 'basic' && auth.pass && !varsIn(auth.pass).length) secrets.push(auth.pass);
	return { req, missing: [...missing], used: [...used], secrets, authFrom: from };
}

/** 코드에서 비밀 값 가리기 */
export function maskSecrets(code: string, secrets: string[]): string {
	let out = code;
	for (const s of [...new Set(secrets)].sort((a, b) => b.length - a.length)) if (s.length >= 3) out = out.split(s).join('•••');
	// Basic 인증 헤더는 base64 로 바뀌어 있다
	return out.replace(/(Basic\s+)[A-Za-z0-9+/=]{6,}/g, '$1•••');
}

/** curl.ts 의 Req (변환 탭에서 읽은 명령) → 요청 */
export function fromCurlReq(c: C.Req, name?: string): Request {
	const { url, query } = splitUrl(c.url);
	const headers: KV[] = [];
	let auth: Auth = { type: 'inherit' };
	for (const [k, v] of c.headers) {
		const m = /^Bearer\s+(.+)$/i.exec(v);
		if (k.toLowerCase() === 'authorization' && m && auth.type === 'inherit') { auth = { type: 'bearer', token: m[1] }; continue; }
		headers.push(kv(k, v));
	}
	if (c.user) auth = { type: 'basic', user: c.user[0], pass: c.user[1] };
	let body: Body = { mode: 'none' };
	const ct = headers.find((h) => h.key.toLowerCase() === 'content-type')?.value ?? '';
	if (c.body?.kind === 'multipart') body = { mode: 'formdata', fields: c.body.parts.map((p) => ({ ...kv(p.name, p.value), file: p.file || undefined })) };
	else if (c.body?.kind === 'text' && c.body.file) body = { mode: 'file', path: c.body.file };
	else if (c.body?.kind === 'text') {
		const t = c.body.text;
		if (/x-www-form-urlencoded/i.test(ct) || (!ct && /^[\w.%+-]+=[^&]*(&[\w.%+-]+=[^&]*)*$/.test(t) && !/^\s*[[{]/.test(t))) {
			body = { mode: 'urlencoded', fields: t.split('&').filter(Boolean).map((p) => { const e = p.indexOf('='); const dec = (s: string) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } }; return e < 0 ? kv(dec(p), '') : kv(dec(p.slice(0, e)), dec(p.slice(e + 1))); }) };
			const i = headers.findIndex((h) => h.key.toLowerCase() === 'content-type' && /x-www-form-urlencoded/i.test(h.value));
			if (i >= 0) headers.splice(i, 1);
		} else {
			const lang: RawLang = /json/i.test(ct) || /^\s*[[{]/.test(t) ? 'json' : /xml/i.test(ct) ? 'xml' : /html/i.test(ct) ? 'html' : 'text';
			body = { mode: 'raw', lang, text: t };
			const i = headers.findIndex((h) => h.key.toLowerCase() === 'content-type' && h.value.toLowerCase().split(';')[0].trim() === LANG_TYPE[lang]);
			if (i >= 0) headers.splice(i, 1);
		}
	}
	return newRequest(name ?? autoName(c.method, url), { method: c.method, url, query, headers, body, auth, follow: c.follow, insecure: c.insecure, timeout: c.timeout });
}
export function autoName(method: string, url: string): string {
	const p = url.replace(/^[a-z]+:\/\/[^/]+/i, '').replace(/^\{\{[^}]+\}\}/, '') || '/';
	return `${method} ${p.length > 48 ? p.slice(0, 47) + '…' : p}`;
}

// ── 가져오기 ──

export type ImportResult = { collections: Collection[]; envs: Env[]; warnings: string[]; kind: string };

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const str = (v: unknown) => (v === undefined || v === null ? '' : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Postman auth 파라미터: v2.1 은 [{key,value}], v2.0 은 {key: value} */
function pmParam(p: unknown, key: string): string {
	if (Array.isArray(p)) return str(p.find((x: J) => x?.key === key)?.value);
	if (p && typeof p === 'object') return str((p as J)[key]);
	return '';
}
function pmAuth(a: J | undefined | null, warn: (s: string) => void, where: string): Auth {
	if (!a) return { type: 'inherit' };
	switch (a.type) {
		case 'noauth': return { type: 'none' };
		case 'bearer': return { type: 'bearer', token: pmParam(a.bearer, 'token') };
		case 'basic': return { type: 'basic', user: pmParam(a.basic, 'username'), pass: pmParam(a.basic, 'password') };
		case 'apikey': return { type: 'apikey', key: pmParam(a.apikey, 'key') || 'X-API-Key', value: pmParam(a.apikey, 'value'), in: pmParam(a.apikey, 'in') === 'query' ? 'query' : 'header' };
		case 'oauth2': {
			const t = pmParam(a.oauth2, 'accessToken');
			warn(`${where}: OAuth 2.0 인증은 토큰 발급 과정을 옮기지 못해 Bearer 토큰${t ? '(저장된 accessToken)' : ''}으로 바꿨습니다.`);
			return { type: 'bearer', token: t || '{{accessToken}}' };
		}
		default:
			warn(`${where}: ${a.type} 인증은 지원하지 않아 뺐습니다.`);
			return { type: 'none' };
	}
}
function pmUrl(u: unknown): { url: string; query: KV[]; pathVars: J[] } {
	if (typeof u === 'string') return { ...splitUrl(u), pathVars: [] };
	if (!u || typeof u !== 'object') return { url: '', query: [], pathVars: [] };
	const o = u as J;
	let raw = str(o.raw);
	if (!raw) {
		const host = Array.isArray(o.host) ? o.host.join('.') : str(o.host);
		const path = Array.isArray(o.path) ? o.path.map((p: unknown) => (typeof p === 'string' ? p : str((p as J)?.value))).join('/') : str(o.path);
		raw = `${o.protocol ? o.protocol + '://' : ''}${host}${o.port ? ':' + o.port : ''}${path ? '/' + path.replace(/^\//, '') : ''}`;
	}
	const sp = splitUrl(raw);
	const query = Array.isArray(o.query) ? o.query.filter((q: J) => q && q.key !== null && q.key !== undefined).map((q: J) => ({ ...kv(str(q.key), str(q.value), !q.disabled), ...(q.description ? { desc: str(q.description?.content ?? q.description) } : {}) })) : sp.query;
	return { url: sp.url, query, pathVars: Array.isArray(o.variable) ? o.variable : [] };
}
function pmHeaders(h: unknown): KV[] {
	if (typeof h === 'string') return h.split(/\r?\n/).map((l) => { const i = l.indexOf(':'); return i > 0 ? kv(l.slice(0, i).trim(), l.slice(i + 1).trim()) : null; }).filter((x): x is KV => !!x);
	if (!Array.isArray(h)) return [];
	return h.filter((x: J) => x && x.key).map((x: J) => kv(str(x.key), str(x.value), !x.disabled));
}
function pmBody(b: J | undefined, warn: (s: string) => void, where: string): Body {
	if (!b || b.disabled) return { mode: 'none' };
	switch (b.mode) {
		case 'raw': {
			const l = str(b.options?.raw?.language);
			const lang: RawLang = (['json', 'xml', 'html', 'javascript', 'text'] as RawLang[]).includes(l as RawLang) ? (l as RawLang) : /^\s*[[{]/.test(str(b.raw)) ? 'json' : 'text';
			return { mode: 'raw', lang, text: str(b.raw) };
		}
		case 'urlencoded': return { mode: 'urlencoded', fields: (b.urlencoded ?? []).filter((x: J) => x?.key !== undefined).map((x: J) => kv(str(x.key), str(x.value), !x.disabled)) };
		case 'formdata': return { mode: 'formdata', fields: (b.formdata ?? []).filter((x: J) => x?.key !== undefined).map((x: J) => (x.type === 'file' ? { ...kv(str(x.key), Array.isArray(x.src) ? str(x.src[0]) : str(x.src), !x.disabled), file: true } : kv(str(x.key), str(x.value), !x.disabled))) };
		case 'file': return { mode: 'file', path: str(b.file?.src) };
		case 'graphql': {
			let vars: unknown;
			try { vars = b.graphql?.variables ? JSON.parse(b.graphql.variables) : undefined; } catch { vars = undefined; }
			warn(`${where}: GraphQL 본문을 JSON({"query", "variables"})으로 바꿨습니다.`);
			return { mode: 'raw', lang: 'json', text: JSON.stringify({ query: str(b.graphql?.query), ...(vars ? { variables: vars } : {}) }, null, 2) };
		}
		default: return { mode: 'none' };
	}
}
const pmDesc = (d: unknown) => (typeof d === 'string' ? d : d && typeof d === 'object' ? str((d as J).content) : '') || undefined;

export function importPostman(j: J): ImportResult {
	const warnings: string[] = [];
	const warn = (s: string) => warnings.push(s);
	let scripts = 0;
	const items = (arr: J[], where: string): Item[] =>
		(arr ?? []).map((it: J): Item => {
			if (it.event?.some((e: J) => e?.script?.exec?.join?.('').trim())) scripts++;
			const name = str(it.name) || '이름 없음';
			if (Array.isArray(it.item)) return { kind: 'folder', id: newId(), name, items: items(it.item, `${where}/${name}`), auth: pmAuth(it.auth, warn, name), desc: pmDesc(it.description) };
			const rq: J = typeof it.request === 'string' ? { url: it.request, method: 'GET' } : (it.request ?? {});
			const { url: u0, query, pathVars } = pmUrl(rq.url);
			let url = u0;
			for (const v of pathVars) {
				if (!v?.key) continue;
				if (str(v.value) !== '') url = url.replace(new RegExp(`/:${v.key}(?=/|$)`), '/' + str(v.value));
				else warn(`${name}: 경로 변수 :${v.key} 의 값이 없어 그대로 뒀습니다.`);
			}
			const pb = it.protocolProfileBehavior ?? {};
			return newRequest(name, { method: str(rq.method || 'GET').toUpperCase(), url, query, headers: pmHeaders(rq.header), body: pmBody(rq.body, warn, name), auth: pmAuth(rq.auth, warn, name), follow: pb.followRedirects !== false, insecure: pb.strictSSL === false, desc: pmDesc(rq.description) });
		});
	const col: Collection = {
		kind: 'collection',
		id: newId(),
		name: str(j.info?.name) || 'Postman 모음',
		items: items(j.item, ''),
		vars: (j.variable ?? []).filter((v: J) => v?.key).map((v: J) => ({ ...kv(str(v.key), str(v.value), !v.disabled), ...(v.type === 'secret' ? { secret: true } : {}) })),
		auth: j.auth ? pmAuth(j.auth, warn, '모음') : { type: 'none' },
		desc: pmDesc(j.info?.description)
	};
	if (col.auth.type === 'inherit') col.auth = { type: 'none' };
	if (scripts || j.event?.length) warn(`스크립트(pre-request·test) ${scripts + (j.event?.length ?? 0)}개는 옮기지 않았습니다. 스크립트가 만드는 변수(토큰 등)는 환경에 직접 넣어 주세요.`);
	return { collections: [col], envs: [], warnings, kind: `Postman Collection ${/v2\.0/.test(str(j.info?.schema)) ? 'v2.0' : 'v2.1'}` };
}

export function importPostmanEnv(j: J): ImportResult {
	const env: Env = { id: newId(), name: str(j.name) || '환경', vars: (j.values ?? []).filter((v: J) => v?.key).map((v: J) => ({ ...kv(str(v.key), str(v.value), v.enabled !== false), ...(v.type === 'secret' ? { secret: true } : {}) })) };
	return { collections: [], envs: [env], warnings: [], kind: 'Postman 환경' };
}

/** Insomnia v4 내보내기 (resources[]). {{ _.name }} → {{name}} */
export function importInsomnia(j: J): ImportResult {
	const warnings: string[] = [];
	const res: J[] = j.resources ?? [];
	const fix = (s: unknown) => str(s).replace(/\{\{\s*_\.([\w.-]+)\s*\}\}/g, '{{$1}}');
	const byParent = new Map<string, J[]>();
	for (const r of res) { const a = byParent.get(r.parentId) ?? []; a.push(r); byParent.set(r.parentId, a); }
	const auth = (a: J | undefined): Auth => {
		if (!a || !a.type) return { type: 'inherit' };
		if (a.disabled) return { type: 'none' };
		if (a.type === 'bearer') return { type: 'bearer', token: fix(a.token) };
		if (a.type === 'basic') return { type: 'basic', user: fix(a.username), pass: fix(a.password) };
		if (a.type === 'apikey') return { type: 'apikey', key: fix(a.key), value: fix(a.value), in: a.addTo === 'queryParams' ? 'query' : 'header' };
		if (a.type === 'none') return { type: 'none' };
		warnings.push(`${a.type} 인증은 지원하지 않아 뺐습니다.`);
		return { type: 'none' };
	};
	const children = (pid: string): Item[] =>
		(byParent.get(pid) ?? []).sort((a, b) => (a.metaSortKey ?? 0) - (b.metaSortKey ?? 0)).flatMap((r): Item[] => {
			if (r._type === 'request_group') return [{ kind: 'folder', id: newId(), name: str(r.name), items: children(r._id), auth: auth(r.authentication), desc: r.description || undefined }];
			if (r._type !== 'request') return [];
			const { url, query: q0 } = splitUrl(fix(r.url));
			const query = [...q0, ...(r.parameters ?? []).filter((p: J) => p?.name).map((p: J) => kv(fix(p.name), fix(p.value), !p.disabled))];
			const headers = (r.headers ?? []).filter((h: J) => h?.name).map((h: J) => kv(fix(h.name), fix(h.value), !h.disabled));
			const b: J = r.body ?? {};
			let body: Body = { mode: 'none' };
			const mt = str(b.mimeType);
			if (mt === 'application/x-www-form-urlencoded') body = { mode: 'urlencoded', fields: (b.params ?? []).map((p: J) => kv(fix(p.name), fix(p.value), !p.disabled)) };
			else if (mt === 'multipart/form-data') body = { mode: 'formdata', fields: (b.params ?? []).map((p: J) => (p.type === 'file' ? { ...kv(fix(p.name), str(p.fileName), !p.disabled), file: true } : kv(fix(p.name), fix(p.value), !p.disabled))) };
			else if (b.fileName) body = { mode: 'file', path: str(b.fileName) };
			else if (b.text !== undefined) body = { mode: 'raw', lang: /json|graphql/.test(mt) ? 'json' : /xml/.test(mt) ? 'xml' : 'text', text: fix(b.text) };
			if (body.mode !== 'none' && body.mode !== 'formdata') { const i = headers.findIndex((h: KV) => h.key.toLowerCase() === 'content-type' && (body.mode !== 'raw' || h.value.split(';')[0].trim() === LANG_TYPE[body.lang])); if (i >= 0) headers.splice(i, 1); }
			return [newRequest(str(r.name) || autoName(r.method, url), { method: str(r.method || 'GET').toUpperCase(), url, query, headers, body, auth: auth(r.authentication), desc: r.description || undefined })];
		});
	const out: ImportResult = { collections: [], envs: [], warnings, kind: 'Insomnia v4' };
	for (const w of res.filter((r) => r._type === 'workspace')) {
		const col = newCollection(str(w.name) || 'Insomnia');
		col.items = children(w._id);
		// 기본 환경(워크스페이스 바로 아래) → 모음 변수, 하위 환경 → 환경
		for (const e of res.filter((r) => r._type === 'environment' && r.parentId === w._id)) {
			col.vars = Object.entries(e.data ?? {}).map(([k, v]) => kv(k, str(v)));
			for (const sub of res.filter((r) => r._type === 'environment' && r.parentId === e._id)) out.envs.push({ id: newId(), name: str(sub.name), vars: Object.entries(sub.data ?? {}).map(([k, v]) => kv(k, str(v))) });
		}
		out.collections.push(col);
	}
	if (res.some((r) => r._type === 'request' && /\{%/.test(JSON.stringify(r)))) warnings.push('Insomnia 템플릿 태그({% ... %})는 풀지 못하고 그대로 뒀습니다.');
	return out;
}

/** 브라우저가 스스로 붙이는 헤더 — curl 등으로 옮길 때는 뺀다 */
const BROWSER_ONLY = /^(?:sec-|priority$|upgrade-insecure-requests$|connection$|host$|content-length$|keep-alive$|te$|accept-encoding$)/i;
const formDecode = (s: string) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };
/** multipart 본문 원문 → 필드 (파일은 파일 이름만) */
export function parseMultipart(text: string, boundary?: string): FormField[] {
	const b = boundary ?? /^--(\S+)/.exec(text)?.[1];
	if (!b) return [];
	const out: FormField[] = [];
	for (const part of text.split('--' + b).slice(1)) {
		if (/^--\s*$/.test(part) || !part.trim()) continue;
		const sep = part.search(/\r?\n\r?\n/);
		if (sep < 0) continue;
		const head = part.slice(0, sep);
		const val = part.slice(sep).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '');
		const name = /name="([^"]*)"/i.exec(head)?.[1];
		if (name === undefined) continue;
		const fn = /filename="([^"]*)"/i.exec(head)?.[1];
		out.push(fn !== undefined ? { ...kv(name, fn), file: true } : kv(name, val));
	}
	return out;
}

/** HAR(브라우저 개발자 도구 Network → Save all as HAR). 기본은 XHR·fetch·문서 요청만 */
export function importHar(j: J, opts: { all?: boolean } = {}): ImportResult {
	const warnings: string[] = [];
	const entries: J[] = j.log?.entries ?? [];
	const STATIC = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|map|woff2?|ttf|otf|eot|mp4|webm|mp3)(?:\?|$)/i;
	const keepType = (e: J) => {
		if (opts.all) return true;
		const t = e._resourceType;
		if (t) return ['xhr', 'fetch', 'document', 'eventsource', 'other'].includes(t);
		const mt = str(e.response?.content?.mimeType);
		return !STATIC.test(str(e.request?.url)) && !/^(image|font|video|audio)\/|css|javascript/.test(mt);
	};
	const kept = entries.filter((e) => e.request && keepType(e) && /^https?:/i.test(str(e.request.url)));
	const seen = new Set<string>();
	const byHost = new Map<string, Request[]>();
	let dup = 0;
	let dropped = 0;
	let noBody = 0;
	for (const e of kept) {
		const rq = e.request;
		const { url, query } = splitUrl(str(rq.url));
		const all = (rq.headers ?? []).filter((h: J) => h?.name && !h.name.startsWith(':'));
		const headers = all.filter((h: J) => !BROWSER_ONLY.test(h.name)).map((h: J) => kv(str(h.name), str(h.value)));
		dropped += all.length - headers.length;
		let body: Body = { mode: 'none' };
		const pd: J | undefined = rq.postData;
		if (pd) {
			const mt = str(pd.mimeType) || str(all.find((h: J) => /^content-type$/i.test(h.name))?.value);
			const params: J[] = Array.isArray(pd.params) ? pd.params : [];
			if (/x-www-form-urlencoded/.test(mt) && (params.length || pd.text)) body = { mode: 'urlencoded', fields: params.length ? params.map((p: J) => kv(formDecode(str(p.name)), formDecode(str(p.value)))) : str(pd.text).split('&').filter(Boolean).map((x) => { const i = x.indexOf('='); return i < 0 ? kv(formDecode(x), '') : kv(formDecode(x.slice(0, i)), formDecode(x.slice(i + 1))); }) };
			else if (/multipart\/form-data/.test(mt) && params.length) body = { mode: 'formdata', fields: params.map((p: J) => (p.fileName ? { ...kv(str(p.name), str(p.fileName)), file: true } : kv(str(p.name), str(p.value)))) };
			else if (/multipart\/form-data/.test(mt) && pd.text) body = { mode: 'formdata', fields: parseMultipart(str(pd.text), /boundary=("?)([^";]+)\1/.exec(mt)?.[2]) };
			else if (pd.text !== undefined) body = { mode: 'raw', lang: /json/.test(mt) ? 'json' : /xml/.test(mt) ? 'xml' : 'text', text: str(pd.text) };
			const bb: Body = body;
			const ci = headers.findIndex((h: KV) => h.key.toLowerCase() === 'content-type');
			if (ci >= 0 && (bb.mode === 'urlencoded' || (bb.mode === 'raw' && headers[ci].value.split(';')[0].trim() === LANG_TYPE[bb.lang]))) headers.splice(ci, 1);
			if (body.mode === 'formdata') { const i = headers.findIndex((h: KV) => h.key.toLowerCase() === 'content-type'); if (i >= 0) headers.splice(i, 1); }
		}
		if (!pd && /^multipart\//i.test(headers.find((h: KV) => h.key.toLowerCase() === 'content-type')?.value ?? '')) {
			noBody++;
			headers.splice(headers.findIndex((h: KV) => h.key.toLowerCase() === 'content-type'), 1);
		}
		const method = str(rq.method || 'GET').toUpperCase();
		const key = `${method} ${rq.url} ${pd?.text ?? ''}`;
		if (seen.has(key)) { dup++; continue; }
		seen.add(key);
		const host = /^[a-z]+:\/\/([^/]+)/i.exec(url)?.[1] ?? '?';
		const list = byHost.get(host) ?? [];
		list.push(newRequest(autoName(method, url), { method, url, query, headers, body, follow: false }));
		byHost.set(host, list);
	}
	const title = str(j.log?.pages?.[0]?.title);
	const col = newCollection(title && !/^https?:/.test(title) ? `HAR: ${title.slice(0, 40)}` : `HAR: ${[...byHost.keys()][0] ?? '요청'}`);
	col.items = byHost.size === 1 ? [...byHost.values()][0] : [...byHost].map(([h, reqs]) => ({ ...newFolder(h), items: reqs }));
	const skipped = entries.length - kept.length;
	if (skipped && !opts.all) warnings.push(`정적 파일(이미지·CSS·JS·글꼴) 등 ${skipped}개는 뺐습니다.`);
	if (dup) warnings.push(`똑같은 요청 ${dup}개는 하나만 남겼습니다.`);
	if (dropped) warnings.push(`브라우저가 붙이는 헤더(Sec-Fetch-*, sec-ch-ua*, Host, Content-Length, Connection, Accept-Encoding 등) ${dropped}개는 뺐습니다.`);
	if (noBody) warnings.push(`multipart 본문이 HAR 에 없는 요청 ${noBody}개는 본문 없이 가져왔습니다 (파일 업로드는 HAR 에 담기지 않는 경우가 많음).`);
	if (kept.some((e) => (e.request.headers ?? []).some((h: J) => /^(cookie|authorization)$/i.test(h?.name)))) warnings.push('HAR 에는 쿠키·토큰이 그대로 들어 있습니다. 모음을 내보내 공유하기 전에 Cookie·Authorization 헤더를 확인하세요.');
	return { collections: [col], envs: [], warnings, kind: 'HAR' };
}

/** 이 도구의 내보내기 파일 */
export const BOOK_FORMAT = 'toolmini-requests';
export function exportBook(ws: Workspace, opts: { collections?: string[]; envs?: boolean; secrets?: boolean } = {}): string {
	const strip = (vars: KV[]) => vars.map((v) => (v.secret && !opts.secrets ? { ...v, value: '' } : v));
	const cols = ws.collections.filter((c) => !opts.collections || opts.collections.includes(c.id)).map((c) => ({ ...c, vars: strip(c.vars) }));
	const envs = opts.envs === false ? [] : ws.envs.map((e) => ({ ...e, vars: strip(e.vars) }));
	return JSON.stringify({ format: BOOK_FORMAT, version: 1, exportedAt: new Date().toISOString(), collections: cols, envs }, null, 2);
}

/** 붙여 넣거나 올린 글이 무엇인지 보고 가져온다 */
export function importAny(text: string, opts: { harAll?: boolean } = {}): ImportResult {
	const t = text.trim();
	if (!t) throw new Error('비어 있습니다');
	if (/^curl(\.exe)?\s/i.test(t) || /^\$\s*curl\s/.test(t)) {
		// 빈 줄로 나뉜 curl 명령 여러 개
		const cmds = t.split(/\n\s*\n(?=\s*\$?\s*curl\b)/).map((s) => s.replace(/^\s*\$\s*/, ''));
		const col = newCollection('curl 에서 가져옴');
		const warnings: string[] = [];
		for (const c of cmds) {
			try { col.items.push(fromCurlReq(C.parseCurl(c))); } catch (e) { warnings.push(`${c.slice(0, 40)}…: ${(e as Error).message}`); }
		}
		if (!col.items.length) throw new Error(warnings[0] ?? 'curl 명령을 읽지 못했습니다');
		return { collections: [col], envs: [], warnings, kind: 'curl' };
	}
	// OpenAPI 는 YAML 일 수도 있다
	if (looksLikeOpenApi(t)) {
		let doc: J;
		try { doc = parseDoc(t); } catch (e) { throw new Error(`OpenAPI 문서를 읽지 못했습니다: ${(e as Error).message}`); }
		return importOpenApi(doc);
	}
	let j: J;
	try { j = JSON.parse(t); } catch { throw new Error('JSON 이 아니고 curl 명령도 아닙니다. Postman·Insomnia 내보내기 파일, HAR, OpenAPI(JSON·YAML), curl 명령을 넣어 주세요.'); }
	if (j.format === BOOK_FORMAT) {
		const re = <T extends Node>(n: T): T => cloneNode(n);
		return { collections: (j.collections ?? []).map((c: Collection) => re(c)), envs: (j.envs ?? []).map((e: Env) => ({ ...e, id: newId() })), warnings: [], kind: '이 도구의 내보내기' };
	}
	if (j.info && Array.isArray(j.item)) return importPostman(j);
	if (Array.isArray(j.requests) && j.order) throw new Error('Postman v1 모음입니다. Postman 에서 Collection v2.1 로 다시 내보내 주세요.');
	if (Array.isArray(j.values) && (j._postman_variable_scope || j.name !== undefined)) return importPostmanEnv(j);
	if (j._type === 'export' && Array.isArray(j.resources)) return importInsomnia(j);
	if (j.log && Array.isArray(j.log.entries)) return importHar(j, { all: opts.harAll });
	if (j.openapi || j.swagger) return importOpenApi(j);
	throw new Error('알 수 있는 형식이 아닙니다 (Postman Collection v2.x·Postman 환경·Insomnia v4·HAR·OpenAPI·이 도구의 내보내기).');
}

// ── Postman 으로 내보내기 ──

function toPmUrl(url: string, query: KV[]): J {
	const raw = joinUrl(url, query.filter((q) => q.on));
	const m = /^(?:([a-z][\w+.-]*):\/\/)?([^/?#]*)(.*)$/i.exec(url) ?? [];
	const hostPort = m[2] ?? '';
	const pm = /^(.*?)(?::(\d+))?$/.exec(hostPort) ?? [];
	const o: J = { raw };
	if (m[1]) o.protocol = m[1];
	if (pm[1]) o.host = /^\{\{.*\}\}$/.test(pm[1]) ? [pm[1]] : pm[1].split('.');
	if (pm[2]) o.port = pm[2];
	const path = (m[3] ?? '').replace(/^\//, '');
	if (path) o.path = path.split('/');
	if (query.length) o.query = query.map((q) => ({ key: q.key, value: q.value, ...(q.on ? {} : { disabled: true }), ...(q.desc ? { description: q.desc } : {}) }));
	return o;
}
function toPmAuth(a: Auth): J | undefined {
	const p = (o: Record<string, string>) => Object.entries(o).map(([key, value]) => ({ key, value, type: 'string' }));
	switch (a.type) {
		case 'inherit': return undefined;
		case 'none': return { type: 'noauth' };
		case 'bearer': return { type: 'bearer', bearer: p({ token: a.token }) };
		case 'basic': return { type: 'basic', basic: p({ username: a.user, password: a.pass }) };
		case 'apikey': return { type: 'apikey', apikey: p({ key: a.key, value: a.value, in: a.in }) };
	}
}
function toPmBody(b: Body): J | undefined {
	switch (b.mode) {
		case 'none': return undefined;
		case 'raw': return { mode: 'raw', raw: b.text, options: { raw: { language: b.lang } } };
		case 'urlencoded': return { mode: 'urlencoded', urlencoded: b.fields.map((f) => ({ key: f.key, value: f.value, ...(f.on ? {} : { disabled: true }) })) };
		case 'formdata': return { mode: 'formdata', formdata: b.fields.map((f) => (f.file ? { key: f.key, src: f.value, type: 'file' } : { key: f.key, value: f.value, type: 'text' })) };
		case 'file': return { mode: 'file', file: { src: b.path } };
	}
}
export function exportPostman(col: Collection, opts: { secrets?: boolean } = {}): string {
	const items = (arr: Item[]): J[] =>
		arr.map((it) => {
			if (it.kind === 'folder') return { name: it.name, item: items(it.items), ...(toPmAuth(it.auth) ? { auth: toPmAuth(it.auth) } : {}), ...(it.desc ? { description: it.desc } : {}) };
			const req: J = { method: it.method, header: it.headers.map((h) => ({ key: h.key, value: h.value, ...(h.on ? {} : { disabled: true }) })), url: toPmUrl(it.url, it.query) };
			const body = toPmBody(it.body);
			if (body) req.body = body;
			const auth = toPmAuth(it.auth);
			if (auth) req.auth = auth;
			if (it.desc) req.description = it.desc;
			const pb: J = {};
			if (!it.follow) pb.followRedirects = false;
			if (it.insecure) pb.strictSSL = false;
			return { name: it.name, request: req, ...(Object.keys(pb).length ? { protocolProfileBehavior: pb } : {}), response: [] };
		});
	const out: J = {
		info: { _postman_id: col.id, name: col.name, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json', ...(col.desc ? { description: col.desc } : {}) },
		item: items(col.items)
	};
	const auth = toPmAuth(col.auth);
	if (auth && auth.type !== 'noauth') out.auth = auth;
	if (col.vars.length) out.variable = col.vars.map((v) => ({ key: v.key, value: v.secret && !opts.secrets ? '' : v.value, ...(v.on ? {} : { disabled: true }) }));
	return JSON.stringify(out, null, '\t');
}
export function exportPostmanEnv(env: Env, opts: { secrets?: boolean } = {}): string {
	return JSON.stringify({ id: env.id, name: env.name, values: env.vars.map((v) => ({ key: v.key, value: v.secret && !opts.secrets ? '' : v.value, type: v.secret ? 'secret' : 'default', enabled: v.on })), _postman_variable_scope: 'environment' }, null, '\t');
}

// ── 저장 (이 브라우저의 localStorage) ──

export const STORE_KEY = 'requests-workspace';
export function loadWorkspace(): Workspace | undefined {
	try {
		const j = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
		if (j && j.v === 1 && Array.isArray(j.collections)) return { open: [], envs: [], ...j };
	} catch { /* 깨진 저장 값은 무시 */ }
	return undefined;
}
export function saveWorkspace(ws: Workspace): boolean {
	try { localStorage.setItem(STORE_KEY, JSON.stringify(ws)); return true; } catch { return false; }
}

/** 처음 열었을 때 보여 줄 예시 */
export function sampleWorkspace(): Workspace {
	const col = newCollection('예시 API');
	col.vars = [kv('baseUrl', 'https://api.example.com')];
	col.auth = { type: 'bearer', token: '{{token}}' };
	const users = newFolder('사용자');
	users.items = [
		newRequest('사용자 목록', { url: '{{baseUrl}}/v1/users', query: [kv('page', '1'), kv('size', '20'), kv('sort', 'createdAt,desc', false)], headers: [kv('Accept', 'application/json')] }),
		newRequest('사용자 만들기', { method: 'POST', url: '{{baseUrl}}/v1/users', headers: [kv('Accept', 'application/json')], body: { mode: 'raw', lang: 'json', text: '{\n  "name": "홍길동",\n  "email": "hong@example.com"\n}' } }),
		newRequest('사용자 지우기', { method: 'DELETE', url: '{{baseUrl}}/v1/users/{{userId}}' })
	];
	const login = newRequest('로그인 (폼)', { method: 'POST', url: '{{baseUrl}}/auth/login', auth: { type: 'none' }, body: { mode: 'urlencoded', fields: [kv('username', 'demo'), kv('password', '{{password}}')] } });
	const upload = newRequest('파일 올리기', { method: 'POST', url: '{{baseUrl}}/v1/files', body: { mode: 'formdata', fields: [{ ...kv('file', './report.pdf'), file: true }, kv('note', '월간 보고서')] } });
	col.items = [users, login, upload];
	const local: Env = { id: newId(), name: '로컬', vars: [kv('baseUrl', 'http://localhost:8080'), { ...kv('token', 'local-dev-token'), secret: true }, { ...kv('password', 'demo1234'), secret: true }, kv('userId', '1')] };
	const prod: Env = { id: newId(), name: '운영', vars: [kv('baseUrl', 'https://api.example.com'), { ...kv('token', ''), secret: true }, { ...kv('password', ''), secret: true }, kv('userId', '')] };
	return { v: 1, collections: [col], envs: [local, prod], activeEnv: local.id, selected: users.items[0].id, open: [col.id, users.id] };
}
