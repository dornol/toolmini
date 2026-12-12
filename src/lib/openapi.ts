// OpenAPI 3.0·3.1, Swagger 2.0 문서 → API 요청 모음 (reqbook.ts).
// 서버 주소는 {{baseUrl}} 변수로(서버가 여럿이면 서버마다 환경), 경로 변수 {id} 는 {{id}} 로, 태그는 폴더로.
// 본문은 문서의 예시(example·examples)를 쓰고, 없으면 스키마에서 만든다. 보안 스킴은 Bearer·Basic·API 키로 옮긴다.

import { parse as parseYaml } from 'yaml';
import type { Auth, Body, Collection, Env, Folder, ImportResult, KV, Request, RawLang } from './reqbook';
import { newCollection, newFolder, newRequest, newId, kv } from './reqbook';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function looksLikeOpenApi(text: string): boolean {
	const t = text.trimStart();
	return /^\{[\s\S]{0,400}"(openapi|swagger)"\s*:/.test(t) || /^(#[^\n]*\n|\s*\n)*(openapi|swagger)\s*:\s*["']?\d/m.test(t.slice(0, 2000));
}

/** JSON 또는 YAML 문서 */
export function parseDoc(text: string): J {
	const t = text.trim();
	if (t.startsWith('{')) return JSON.parse(t);
	const d = parseYaml(t, { maxAliasCount: 1000 });
	if (!d || typeof d !== 'object') throw new Error('OpenAPI 문서가 아닙니다');
	return d as J;
}

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

export function importOpenApi(doc: J): ImportResult {
	const warnings: string[] = [];
	const warnOnce = new Set<string>();
	const warn = (s: string) => {
		if (!warnOnce.has(s)) warnOnce.add(s), warnings.push(s);
	};
	const v2 = typeof doc.swagger === 'string';
	if (!v2 && typeof doc.openapi !== 'string') throw new Error('openapi·swagger 버전 필드가 없습니다');
	const kind = v2 ? `Swagger ${doc.swagger}` : `OpenAPI ${doc.openapi}`;

	// $ref 풀기 (문서 안의 것만)
	const resolve = (o: unknown): J | undefined => {
		let cur = o as J | undefined;
		for (let i = 0; cur && typeof cur === 'object' && typeof cur.$ref === 'string' && i < 20; i++) {
			const ref: string = cur.$ref;
			if (!ref.startsWith('#/')) {
				warn(`외부 참조(${ref})는 읽지 못해 비워 뒀습니다.`);
				return undefined;
			}
			let t: unknown = doc;
			for (const p of ref.slice(2).split('/')) t = t && typeof t === 'object' ? (t as J)[p.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined;
			if (t === undefined) {
				warn(`참조 ${ref} 를 찾지 못했습니다.`);
				return undefined;
			}
			// $ref 옆 형제 키(3.1)는 덮어쓴다
			const { $ref: _r, ...rest } = cur;
			void _r;
			cur = Object.keys(rest).length ? { ...(t as J), ...rest } : (t as J);
		}
		return cur;
	};

	const col: Collection = newCollection(`${doc.info?.title ?? 'OpenAPI'}${doc.info?.version ? ` ${doc.info.version}` : ''}`);
	if (doc.info?.description) col.desc = String(doc.info.description);
	const envs: Env[] = [];

	// 서버 주소
	const servers: { url: string; name: string }[] = [];
	if (v2) {
		const schemes: string[] = doc.schemes?.length ? doc.schemes : ['https'];
		const host = doc.host ?? 'localhost';
		if (!doc.host) warn('host 가 없어 localhost 로 두었습니다. baseUrl 변수를 고치세요.');
		for (const s of schemes) servers.push({ url: `${s}://${host}${(doc.basePath ?? '').replace(/\/$/, '')}`, name: s });
	} else {
		for (const s of (doc.servers ?? []) as J[]) {
			let url = String(s.url ?? '');
			for (const [k, v] of Object.entries((s.variables ?? {}) as Record<string, J>)) url = url.split(`{${k}}`).join(String(v.default ?? ''));
			url = url.replace(/\/$/, '');
			servers.push({ url, name: String(s.description ?? url) });
		}
		if (!servers.length) servers.push({ url: 'http://localhost:8080', name: 'localhost' }), warn('servers 가 없어 baseUrl 을 http://localhost:8080 으로 두었습니다.');
	}
	for (const s of servers) if (s.url.startsWith('/')) warn(`서버 주소가 상대 경로(${s.url})입니다. 문서를 받은 주소 앞부분을 baseUrl 에 붙이세요.`);
	col.vars.push(kv('baseUrl', servers[0].url));
	if (servers.length > 1) for (const s of servers) envs.push({ id: newId(), name: `${col.name}: ${s.name}`, vars: [kv('baseUrl', s.url)] });

	// 보안 스킴
	const schemes: Record<string, J> = (v2 ? doc.securityDefinitions : doc.components?.securitySchemes) ?? {};
	const secretVars = new Map<string, KV>();
	const addSecret = (name: string) => {
		if (!secretVars.has(name)) secretVars.set(name, { ...kv(name, ''), secret: true });
		return `{{${name}}}`;
	};
	const authOf = (reqs: J[] | undefined): Auth | undefined => {
		if (!reqs) return undefined;
		if (!reqs.length || reqs.every((r) => !Object.keys(r).length)) return { type: 'none' };
		const name = Object.keys(reqs.find((r) => Object.keys(r).length) ?? {})[0];
		const s = resolve(schemes[name]);
		if (!s) return { type: 'none' };
		if (reqs.length > 1 || Object.keys(reqs[0]).length > 1) warn(`인증 방법이 여럿이면 첫째(${name})만 옮겼습니다.`);
		const type = String(s.type ?? '').toLowerCase();
		if (type === 'http' && /^bearer$/i.test(s.scheme)) return { type: 'bearer', token: addSecret('token') };
		if ((type === 'http' && /^basic$/i.test(s.scheme)) || type === 'basic') return { type: 'basic', user: addSecret('username'), pass: addSecret('password') };
		if (type === 'apikey') {
			if (s.in === 'cookie') {
				warn(`쿠키 API 키(${s.name})는 Cookie 헤더로 직접 넣어야 합니다.`);
				return { type: 'none' };
			}
			return { type: 'apikey', key: String(s.name ?? 'X-API-Key'), value: addSecret('apiKey'), in: s.in === 'query' ? 'query' : 'header' };
		}
		if (type === 'oauth2' || type === 'openidconnect') {
			warn(`${name}: OAuth 2.0·OpenID Connect 는 토큰 발급 과정을 옮기지 못해 Bearer {{accessToken}} 으로 두었습니다.`);
			return { type: 'bearer', token: addSecret('accessToken') };
		}
		if (type === 'http') warn(`${name}: HTTP ${s.scheme} 인증은 지원하지 않아 뺐습니다.`);
		return { type: 'none' };
	};
	const globalAuth = authOf(doc.security);
	if (globalAuth) col.auth = globalAuth;
	const sameAuth = (a: Auth, b: Auth) => JSON.stringify(a) === JSON.stringify(b);

	// 태그 → 폴더
	const folders = new Map<string, Folder>();
	for (const t of (doc.tags ?? []) as J[]) {
		const f = newFolder(String(t.name));
		if (t.description) f.desc = String(t.description);
		folders.set(String(t.name), f);
	}
	const pathVars = new Map<string, string>();
	let count = 0;

	for (const [path, item0] of Object.entries((doc.paths ?? {}) as Record<string, J>)) {
		const item = resolve(item0) ?? {};
		const common: J[] = (item.parameters ?? []).map((p: J) => resolve(p)).filter(Boolean);
		for (const m of METHODS) {
			const op = item[m] as J | undefined;
			if (!op) continue;
			count++;
			const params = mergeParams(common, (op.parameters ?? []).map((p: J) => resolve(p)).filter(Boolean));
			const name = String(op.summary ?? op.operationId ?? `${m.toUpperCase()} ${path}`) + (op.deprecated ? ' (deprecated)' : '');
			const r: Request = newRequest(name, { method: m.toUpperCase() });
			const descs = [op.description, op.operationId && op.summary ? `operationId: ${op.operationId}` : ''].filter(Boolean);
			if (descs.length) r.desc = descs.join('\n\n');
			r.url = '{{baseUrl}}' + path.replace(/\{([^}]+)\}/g, (_, n) => `{{${n}}}`);
			const cookies: string[] = [];
			const form: KV[] = [];
			let formFile = false;
			for (const p of params) {
				const schema = resolve(v2 ? p : p.schema) ?? {};
				const val = exampleOf(p, schema, resolve);
				const on = !!p.required;
				if (p.in === 'path') {
					if (!pathVars.has(p.name)) pathVars.set(p.name, val);
				} else if (p.in === 'query') r.query.push({ ...kv(p.name, val, on), ...(p.description ? { desc: String(p.description) } : {}) });
				else if (p.in === 'header') {
					if (/^(accept|content-type|authorization)$/i.test(p.name)) continue;
					r.headers.push({ ...kv(p.name, val, on), ...(p.description ? { desc: String(p.description) } : {}) });
				} else if (p.in === 'cookie') cookies.push(`${p.name}=${val}`);
				else if (p.in === 'formData') {
					if (p.type === 'file') formFile = true;
					form.push({ ...kv(p.name, p.type === 'file' ? '' : val, on), ...(p.type === 'file' ? { file: true } : {}) });
				} else if (p.in === 'body') {
					const consumes: string[] = op.consumes ?? doc.consumes ?? ['application/json'];
					r.body = bodyFor(consumes.find((c) => /json/.test(c)) ?? consumes[0], { schema: p.schema, example: p['x-example'] }, resolve, warn);
				}
			}
			if (cookies.length) r.headers.push(kv('Cookie', cookies.join('; ')));
			if (form.length) {
				const consumes: string[] = op.consumes ?? doc.consumes ?? [];
				r.body = formFile || consumes.some((c) => /multipart/.test(c)) ? { mode: 'formdata', fields: form } : { mode: 'urlencoded', fields: form };
			}
			if (!v2 && op.requestBody) {
				const rb = resolve(op.requestBody) ?? {};
				const content = (rb.content ?? {}) as Record<string, J>;
				const types = Object.keys(content);
				const pick = types.find((t) => /^application\/(.+\+)?json/.test(t)) ?? types.find((t) => /x-www-form-urlencoded/.test(t)) ?? types.find((t) => /multipart\/form-data/.test(t)) ?? types[0];
				if (pick) {
					r.body = bodyFor(pick, content[pick], resolve, warn);
					if (types.length > 1) r.desc = [r.desc, `본문 형식: ${types.join(', ')} (가져온 것: ${pick})`].filter(Boolean).join('\n\n');
				}
			}
			const accept = acceptOf(v2 ? (op.produces ?? doc.produces) : Object.values((op.responses ?? {}) as Record<string, J>).flatMap((x) => Object.keys(resolve(x)?.content ?? {})));
			if (accept) r.headers.unshift(kv('Accept', accept, false));
			const a = authOf(op.security);
			r.auth = !a || sameAuth(a, col.auth) ? { type: 'inherit' } : a;
			const tag = (op.tags?.[0] as string | undefined) ?? undefined;
			if (tag) {
				if (!folders.has(tag)) folders.set(tag, newFolder(tag));
				folders.get(tag)!.items.push(r);
			} else col.items.push(r);
		}
	}
	col.items.unshift(...[...folders.values()].filter((f) => f.items.length));
	for (const [n, v] of pathVars) if (!col.vars.some((x) => x.key === n)) col.vars.push(kv(n, v));
	col.vars.push(...secretVars.values());
	if (!count) throw new Error('paths 에 요청이 없습니다');
	return { collections: [col], envs, warnings, kind };
}

function mergeParams(common: J[], own: J[]): J[] {
	const key = (p: J) => `${p.in}:${p.name}`;
	const m = new Map(common.map((p) => [key(p), p]));
	for (const p of own) m.set(key(p), p);
	return [...m.values()];
}

function acceptOf(types: string[] | undefined): string | undefined {
	if (!types?.length) return;
	const uniq = [...new Set(types)].filter((t) => t !== '*/*');
	return uniq.find((t) => /json/.test(t)) ?? uniq[0];
}

function exampleOf(p: J, schema: J, resolve: (o: unknown) => J | undefined): string {
	const ex = p.example ?? p['x-example'] ?? (p.examples && typeof p.examples === 'object' ? resolve(Object.values(p.examples)[0])?.value : undefined) ?? schema.example ?? schema.default ?? schema.enum?.[0];
	if (ex !== undefined && ex !== null) return Array.isArray(ex) ? ex.map(String).join(',') : typeof ex === 'object' ? JSON.stringify(ex) : String(ex);
	// 파라미터는 형식이 있는 값(uuid·날짜·숫자)만 채우고, 그냥 문자열은 비워 둔다
	const s = sample(schema, resolve);
	if (s === 'string') return '';
	return s === undefined || s === null || typeof s === 'object' ? '' : String(s);
}

function bodyFor(type: string, media: J | undefined, resolve: (o: unknown) => J | undefined, warn: (s: string) => void): Body {
	const m = media ?? {};
	const schema = resolve(m.schema) ?? {};
	let ex: unknown = m.example;
	if (ex === undefined && m.examples && typeof m.examples === 'object') {
		const first = resolve(Object.values(m.examples)[0]);
		if (first?.externalValue) warn(`외부 예시(${first.externalValue})는 가져오지 못했습니다.`);
		ex = first?.value;
	}
	if (ex === undefined) ex = schema.example;
	if (/x-www-form-urlencoded|multipart\/form-data/.test(type)) {
		const obj = (ex && typeof ex === 'object' ? ex : sample(schema, resolve, 0, new Set(), true)) as J | undefined;
		const props = (allProps(schema, resolve) ?? {}) as Record<string, J>;
		const req = new Set<string>(requiredOf(schema, resolve));
		const fields = Object.keys({ ...props, ...(obj ?? {}) }).map((k) => {
			const ps = resolve(props[k]) ?? {};
			const file = ps.format === 'binary' || ps.type === 'file' || (ps.type === 'array' && resolve(ps.items)?.format === 'binary');
			const v = obj?.[k];
			return { ...kv(k, file ? '' : v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v), req.size ? req.has(k) : true), ...(file ? { file: true } : {}) };
		});
		return /multipart/.test(type) ? { mode: 'formdata', fields } : { mode: 'urlencoded', fields: fields.map(({ file: _f, ...f }) => (void _f, f)) };
	}
	if (/octet-stream|^image\/|^application\/pdf/.test(type)) return { mode: 'file', path: '' };
	const lang: RawLang = /json/.test(type) ? 'json' : /xml/.test(type) ? 'xml' : /html/.test(type) ? 'html' : 'text';
	if (ex === undefined) ex = sample(schema, resolve, 0, new Set(), true);
	const text = ex === undefined ? '' : typeof ex === 'string' && lang !== 'json' ? ex : JSON.stringify(ex, null, 2);
	if (lang === 'xml' && typeof ex !== 'string') warn('XML 본문은 예시가 없으면 JSON 모양으로 채웠습니다. 고쳐 쓰세요.');
	return { mode: 'raw', lang, text };
}

function allProps(schema: J, resolve: (o: unknown) => J | undefined): Record<string, J> | undefined {
	const s = resolve(schema);
	if (!s) return;
	let out: Record<string, J> = { ...(s.properties ?? {}) };
	for (const part of (s.allOf ?? []) as J[]) out = { ...out, ...(allProps(part, resolve) ?? {}) };
	return out;
}
function requiredOf(schema: J, resolve: (o: unknown) => J | undefined): string[] {
	const s = resolve(schema);
	if (!s) return [];
	return [...(s.required ?? []), ...((s.allOf ?? []) as J[]).flatMap((p) => requiredOf(p, resolve))];
}

const FORMAT: Record<string, unknown> = {
	'date-time': '2026-01-01T09:00:00Z',
	date: '2026-01-01',
	time: '09:00:00',
	email: 'user@example.com',
	uuid: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
	uri: 'https://example.com',
	url: 'https://example.com',
	hostname: 'example.com',
	ipv4: '192.0.2.1',
	ipv6: '2001:db8::1',
	password: '',
	byte: '',
	binary: ''
};

/** 스키마에서 예시 값 만들기. forRequest 면 readOnly 속성은 뺀다 */
export function sample(schema0: unknown, resolve: (o: unknown) => J | undefined, depth = 0, seen = new Set<unknown>(), forRequest = false): unknown {
	const schema = resolve(schema0);
	if (!schema || depth > 6) return undefined;
	if (seen.has(schema)) return undefined;
	if (schema.example !== undefined) return schema.example;
	if (Array.isArray(schema.examples) && schema.examples.length) return schema.examples[0];
	if (schema.const !== undefined) return schema.const;
	if (schema.default !== undefined) return schema.default;
	if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum.find((x: unknown) => x !== null) ?? schema.enum[0];
	const next = new Set(seen).add(schema);
	if (schema.allOf) {
		const parts = (schema.allOf as J[]).map((p) => sample(p, resolve, depth + 1, next, forRequest));
		if (parts.every((p) => p && typeof p === 'object' && !Array.isArray(p))) return Object.assign({}, ...parts, schema.properties ? sample({ ...schema, allOf: undefined }, resolve, depth + 1, next, forRequest) : {});
		return parts.find((p) => p !== undefined);
	}
	const alt = schema.oneOf ?? schema.anyOf;
	if (Array.isArray(alt) && alt.length) return sample(alt.find((x: J) => resolve(x)?.type !== 'null') ?? alt[0], resolve, depth + 1, next, forRequest);
	let type = schema.type;
	if (Array.isArray(type)) type = type.find((t: string) => t !== 'null') ?? type[0];
	if (!type) type = schema.properties ? 'object' : schema.items ? 'array' : undefined;
	switch (type) {
		case 'object': {
			const o: J = {};
			for (const [k, p] of Object.entries((schema.properties ?? {}) as Record<string, J>)) {
				const ps = resolve(p);
				if (forRequest && ps?.readOnly) continue;
				const v = sample(p, resolve, depth + 1, next, forRequest);
				if (v !== undefined) o[k] = v;
			}
			if (!schema.properties && schema.additionalProperties && typeof schema.additionalProperties === 'object') {
				const v = sample(schema.additionalProperties, resolve, depth + 1, next, forRequest);
				if (v !== undefined) o.key = v;
			}
			return o;
		}
		case 'array': {
			const v = sample(schema.items, resolve, depth + 1, next, forRequest);
			return v === undefined ? [] : [v];
		}
		case 'string':
			return FORMAT[schema.format] ?? (schema.minLength > 6 ? 'x'.repeat(schema.minLength) : 'string');
		case 'integer':
		case 'number':
			return typeof schema.minimum === 'number' ? schema.minimum : typeof schema.exclusiveMinimum === 'number' ? schema.exclusiveMinimum + 1 : 0;
		case 'boolean':
			return true;
		case 'null':
			return null;
	}
	return undefined;
}
