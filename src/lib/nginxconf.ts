import { pushTo } from './utils.js';
// nginx 설정 읽기: 붙여 넣은 설정(nginx -T)과 요청 URL 로 어느 server·location 이 받는지, rewrite·return·proxy_pass 뒤
// 백엔드가 받는 주소, 정적 파일 경로를 nginx 의 규칙대로 따라간다. 흔한 설정 실수도 짚는다.
// 규칙은 nginx 1.31 에 같은 설정을 올려 확인한 결과(tests/fixtures/nginx)에 맞춘다.

export type Node = { name: string; args: string[]; line: number; children?: Node[] };
export type Conf = { nodes: Node[]; errors: { line: number; msg: string }[] };

// ── 파서 ──

export function parseConf(text: string): Conf {
	const errors: Conf['errors'] = [];
	type Tok = { v: string; line: number; quoted?: boolean };
	const toks: Tok[] = [];
	let line = 1;
	let i = 0;
	const n = text.length;
	while (i < n) {
		const c = text[i];
		if (c === '\n') {
			line++;
			i++;
			continue;
		}
		if (/\s/.test(c)) {
			i++;
			continue;
		}
		if (c === '#') {
			while (i < n && text[i] !== '\n') i++;
			continue;
		}
		if (c === '{' || c === '}' || c === ';') {
			toks.push({ v: c, line });
			i++;
			continue;
		}
		if (c === '"' || c === "'") {
			const q = c;
			let v = '';
			const l0 = line;
			i++;
			while (i < n && text[i] !== q) {
				if (text[i] === '\\' && i + 1 < n) {
					v += text[i + 1] === q ? q : text[i] + text[i + 1];
					i += 2;
					continue;
				}
				if (text[i] === '\n') line++;
				v += text[i++];
			}
			i++;
			toks.push({ v, line: l0, quoted: true });
			continue;
		}
		let v = '';
		while (i < n && !/[\s;{}]/.test(text[i])) {
			// ${var} 는 한 단어
			if (text[i] === '$' && text[i + 1] === '{') {
				const e = text.indexOf('}', i);
				if (e > 0) {
					v += text.slice(i, e + 1);
					i = e + 1;
					continue;
				}
			}
			if (text[i] === '\\' && i + 1 < n) {
				v += text[i] + text[i + 1];
				i += 2;
				continue;
			}
			v += text[i++];
		}
		toks.push({ v, line });
	}
	let p = 0;
	const block = (depth: number): Node[] => {
		const out: Node[] = [];
		while (p < toks.length) {
			const t = toks[p];
			if (t.v === '}' && !t.quoted) {
				if (depth === 0) errors.push({ line: t.line, msg: '짝이 없는 }' });
				else {
					p++;
					return out;
				}
				p++;
				continue;
			}
			const node: Node = { name: t.v, args: [], line: t.line };
			p++;
			while (p < toks.length && !((toks[p].v === ';' || toks[p].v === '{' || toks[p].v === '}') && !toks[p].quoted)) node.args.push(toks[p++].v);
			if (p >= toks.length) {
				errors.push({ line: t.line, msg: `"${t.v}" 뒤에 ; 이나 { 가 없음` });
				out.push(node);
				break;
			}
			if (toks[p].v === ';') {
				p++;
				out.push(node);
			} else if (toks[p].v === '{') {
				p++;
				node.children = block(depth + 1);
				out.push(node);
			} else {
				errors.push({ line: t.line, msg: `"${t.v}" 뒤에 ; 가 없음` });
				out.push(node);
			}
		}
		if (depth > 0) errors.push({ line: toks[toks.length - 1]?.line ?? 1, msg: '닫히지 않은 { 가 있음' });
		return out;
	};
	const nodes = block(0);
	return { nodes, errors };
}

// ── 모델 ──

export type Location = { mod: '' | '=' | '^~' | '~' | '~*' | '@'; path: string; node: Node; children: Location[]; re?: RegExp; parent?: Location };
export type Listen = { addr: string; port: number; def: boolean; ssl: boolean; raw: string };
export type Server = { index: number; node: Node; listens: Listen[]; names: string[]; locations: Location[] };
export type Model = { servers: Server[]; upstreams: Map<string, string[]>; http?: Node; errors: Conf['errors'] };

/** PCRE → JS: (?<name>…) 와 (?P<name>…) 는 같게, (?i) 는 플래그로 */
export function toRegExp(pcre: string, insensitive = false): RegExp | undefined {
	let s = pcre.replace(/\(\?P</g, '(?<');
	let flags = insensitive ? 'i' : '';
	if (s.startsWith('(?i)')) {
		s = s.slice(4);
		flags = 'i';
	}
	try {
		return new RegExp(s, flags);
	} catch {
		return undefined;
	}
}

function locationsOf(nodes: Node[] = [], parent?: Location): Location[] {
	const out: Location[] = [];
	for (const nd of nodes) {
		if (nd.name !== 'location') continue;
		let [a, b] = nd.args;
		let mod: Location['mod'] = '';
		if (['=', '^~', '~', '~*'].includes(a)) {
			mod = a as Location['mod'];
			a = b ?? '';
		} else if (a?.startsWith('@')) mod = '@';
		else if (/^(=|\^~|~\*|~)(?=\S)/.test(a ?? '')) {
			const m = /^(=|\^~|~\*|~)(.*)$/.exec(a)!;
			mod = m[1] as Location['mod'];
			a = m[2];
		}
		const loc: Location = { mod, path: a ?? '', node: nd, children: [], parent };
		if (mod === '~' || mod === '~*') loc.re = toRegExp(a, mod === '~*');
		loc.children = locationsOf(nd.children, loc);
		out.push(loc);
	}
	return out;
}

function parseListen(args: string[]): Listen {
	const a = args[0] ?? '80';
	let addr = '*', port = 80;
	const m6 = /^\[([^\]]+)\](?::(\d+))?$/.exec(a);
	if (m6) {
		addr = m6[1];
		port = m6[2] ? +m6[2] : 80;
	} else if (/^\d+$/.test(a)) port = +a;
	else if (/^unix:/.test(a)) {
		addr = a;
		port = 0;
	} else {
		const m = /^(.*?)(?::(\d+))?$/.exec(a)!;
		addr = m[1] || '*';
		port = m[2] ? +m[2] : 80;
	}
	return { addr, port, def: args.includes('default_server') || args.includes('default'), ssl: args.includes('ssl') || args.includes('quic'), raw: args.join(' ') };
}

export function buildModel(conf: Conf): Model {
	const servers: Server[] = [];
	const upstreams = new Map<string, string[]>();
	let http: Node | undefined;
	const walk = (nodes: Node[]) => {
		for (const nd of nodes) {
			if (nd.name === 'http') {
				http = nd;
				walk(nd.children ?? []);
			} else if (nd.name === 'upstream' && nd.args[0]) upstreams.set(nd.args[0], (nd.children ?? []).filter((c) => c.name === 'server').map((c) => c.args.join(' ')));
			else if (nd.name === 'server' && nd.children) {
				const listens = nd.children.filter((c) => c.name === 'listen').map((c) => parseListen(c.args));
				servers.push({ index: servers.length, node: nd, listens: listens.length ? listens : [{ addr: '*', port: 80, def: false, ssl: false, raw: '(listen 없음 → 80)' }], names: nd.children.filter((c) => c.name === 'server_name').flatMap((c) => c.args), locations: locationsOf(nd.children) });
			}
		}
	};
	walk(conf.nodes);
	// location 만 붙여 넣은 경우: 가상의 server 하나로
	if (!servers.length && conf.nodes.some((nd) => nd.name === 'location')) {
		const nd: Node = { name: 'server', args: [], line: 1, children: conf.nodes };
		servers.push({ index: 0, node: nd, listens: [{ addr: '*', port: 80, def: true, ssl: false, raw: '(server 블록 없음)' }], names: [], locations: locationsOf(conf.nodes) });
	}
	return { servers, upstreams, http, errors: conf.errors };
}

// ── URI ──

/** nginx 의 URI 정리: %XX 풀기, 연속 / 합치기, . .. 풀기. 루트 위로 가면 undefined (400) */
export function normalizeUri(raw: string, mergeSlashes = true): string | undefined {
	let s = raw;
	try {
		s = decodeURIComponent(raw.replace(/%(?![0-9a-fA-F]{2})/g, '%25'));
	} catch {
		// 잘못된 UTF-8 은 바이트 그대로 (latin1 로)
		s = raw.replace(/%([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
	}
	if (mergeSlashes) s = s.replace(/\/{2,}/g, '/');
	const out: string[] = [];
	const parts = s.split('/');
	for (let k = 0; k < parts.length; k++) {
		const seg = parts[k];
		if (seg === '.') {
			if (k === parts.length - 1) out.push('');
			continue;
		}
		if (seg === '..') {
			if (out.length <= 1) return undefined;
			out.pop();
			if (k === parts.length - 1) out.push('');
			continue;
		}
		out.push(seg);
	}
	return out.join('/') || '/';
}

/** 백엔드로 보낼 때 다시 이스케이프 (ngx_escape_uri NGX_ESCAPE_URI 에 맞춤) */
export function escapeUri(s: string): string {
	let out = '';
	for (const ch of s) {
		const code = ch.codePointAt(0)!;
		if (code > 0x7e || code <= 0x20 || '"#%?<>\\^`{|}'.includes(ch)) out += [...new TextEncoder().encode(ch)].map((b) => '%' + b.toString(16).toUpperCase().padStart(2, '0')).join('');
		else out += ch;
	}
	return out;
}

// ── 시뮬레이션 ──

export type Req = { scheme: 'http' | 'https'; host: string; port: number; rawPath: string; args: string; hostGiven: boolean };

export function parseRequest(input: string, defHost = 'localhost'): Req | undefined {
	const t = input.trim();
	if (!t) return;
	const m = /^(?:(https?):\/\/([^/?#\s]+))?([^?#\s]*)(?:\?([^#\s]*))?/.exec(t);
	if (!m) return;
	const scheme = (m[1] as 'http' | 'https') ?? 'http';
	let host = defHost;
	let port = scheme === 'https' ? 443 : 80;
	if (m[2]) {
		const h = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(m[2]);
		host = h?.[1] ?? m[2];
		if (h?.[2]) port = +h[2];
	}
	return { scheme, host: host.toLowerCase().replace(/\.$/, ''), port, rawPath: m[3] || '/', args: m[4] ?? '', hostGiven: !!m[2] };
}

export type Step = { kind: 'server' | 'location' | 'rewrite' | 'return' | 'proxy' | 'static' | 'note' | 'error'; text: string; line?: number };
export type Outcome = {
	status?: number;
	location?: string;
	body?: string;
	upstream?: { url: string; target: string; servers?: string[] };
	file?: string;
	tryFiles?: string[];
	/** try_files 의 마지막: =404 같은 응답 코드, @이름, 또는 내부 이동할 URI */
	fallback?: string;
	other?: string;
};
export type SimResult = { server?: Server; serverWhy?: string; location?: Location; uri?: string; steps: Step[]; outcome: Outcome; vars: Record<string, string> };

const labelOf = (l: Location) => `location ${l.mod ? l.mod + ' ' : ''}${l.path}`;
export { labelOf as locationLabel };

function wildcardMatch(name: string, host: string): { kind: 'front' | 'back'; len: number } | undefined {
	if (name.startsWith('*.')) return host.endsWith(name.slice(1)) ? { kind: 'front', len: name.length } : undefined;
	if (name.startsWith('.')) return host === name.slice(1) || host.endsWith(name) ? { kind: 'front', len: name.length } : undefined;
	if (name.endsWith('.*')) return host.startsWith(name.slice(0, -1)) ? { kind: 'back', len: name.length } : undefined;
}

export function chooseServer(m: Model, req: Req, vars: Record<string, string>): { server?: Server; why: string } {
	let cands = m.servers.filter((s) => s.listens.some((l) => l.port === req.port));
	let why = '';
	if (!cands.length) {
		if (!m.servers.length) return { why: 'server 블록이 없습니다' };
		why = `포트 ${req.port} 를 듣는 server 가 없어 모든 server 에서 고름 · `;
		cands = m.servers;
	}
	const host = req.host;
	const exact = cands.find((s) => s.names.some((n) => n.toLowerCase() === host));
	if (exact) return { server: exact, why: why + `server_name ${host} 와 정확히 같음` };
	let best: { s: Server; len: number; n: string } | undefined;
	for (const kind of ['front', 'back'] as const) {
		best = undefined;
		for (const s of cands) for (const n of s.names) {
			const w = wildcardMatch(n.toLowerCase(), host);
			if (w?.kind === kind && (!best || w.len > best.len)) best = { s, len: w.len, n };
		}
		if (best) return { server: best.s, why: why + `와일드카드 server_name ${best.n} (${kind === 'front' ? '앞 * 가 뒤 * 보다 먼저' : '뒤 *'}, 가장 긴 것)` };
	}
	for (const s of cands) for (const n of s.names) {
		if (!n.startsWith('~')) continue;
		const re = toRegExp(n.slice(1));
		const mm = re?.exec(host);
		if (mm) {
			Object.assign(vars, mm.groups ?? {});
			mm.slice(1).forEach((v, k) => (vars[String(k + 1)] = v ?? ''));
			return { server: s, why: why + `정규식 server_name ${n} (설정 순서대로 처음 맞은 것)` };
		}
	}
	const def = cands.find((s) => s.listens.some((l) => l.port === req.port && l.def));
	if (def) return { server: def, why: why + `맞는 server_name 이 없어 default_server` };
	return { server: cands[0], why: why + `맞는 server_name 이 없어 이 포트의 첫 server (default_server 가 없을 때)` };
}

type Found = { loc?: Location; redirect?: string; why: string; captures?: RegExpExecArray };

/** ngx_http_core_find_location 과 같은 순서: 가장 긴 접두사 → (^~ 아니면) 그 안의 중첩 → 같은 층 정규식 순서대로 */
export function findLocation(locs: Location[], uri: string): Found {
	const statics = locs.filter((l) => l.mod === '' || l.mod === '=' || l.mod === '^~');
	const exact = statics.find((l) => l.mod === '=' && l.path === uri);
	if (exact) return { loc: exact, why: `${labelOf(exact)}: = 정확히 같음 (가장 먼저)` };
	// proxy_pass 처럼 *_pass 가 있는 "/x/" 는 "/x" 요청을 301 로 "/x/" 에 보냄
	const autoRedir = statics.find((l) => l.mod !== '=' && l.path === uri + '/' && hasPass(l));
	if (autoRedir && !statics.some((l) => l.mod !== '=' && l.path === uri)) return { redirect: uri + '/', loc: autoRedir, why: `${labelOf(autoRedir)} 는 끝이 / 이고 proxy_pass 가 있어 ${uri} 요청을 ${uri}/ 로 301` };
	let best: Location | undefined;
	for (const l of statics) if (l.mod !== '=' && uri.startsWith(l.path) && (!best || l.path.length > best.path.length)) best = l;
	let cur = best;
	let why = '';
	if (best) {
		why = `가장 긴 접두사 ${labelOf(best)}`;
		// ^~ 는 이 층의 정규식을 건너뛰게 한다 (중첩 location 은 그래도 봄)
		const noregex = best.mod === '^~';
		if (best.children.length) {
			const nested = findLocation(best.children, uri);
			if (nested.redirect || nested.captures || nested.loc?.mod === '=') return { ...nested, why: `${why} → 그 안의 ${nested.why}` };
			if (nested.loc) {
				cur = nested.loc;
				why += ` → 그 안의 ${nested.why}`;
			}
		}
		if (noregex) return { loc: cur, why: `${why} (^~ 라 정규식은 보지 않음)` };
	}
	for (const l of locs) {
		if ((l.mod !== '~' && l.mod !== '~*') || !l.re) continue;
		const mm = l.re.exec(uri);
		if (mm) {
			const nested = l.children.length ? findLocation(l.children, uri) : undefined;
			if (nested?.loc) return { ...nested, why: `${labelOf(l)} → 그 안의 ${nested.why}` };
			return { loc: l, captures: mm, why: `${best ? why + ' 보다 ' : ''}정규식 ${labelOf(l)} 이 먼저 맞음 (정규식은 설정 순서대로, 맞으면 접두사보다 우선)` };
		}
	}
	return cur ? { loc: cur, why: `${why}${locs.some((l) => l.mod === '~' || l.mod === '~*') ? ' (맞는 정규식 없음)' : ''}` } : { why: '맞는 location 이 없음' };
}
function hasPass(l: Location) {
	return (l.node.children ?? []).some((c) => /^(proxy|fastcgi|uwsgi|scgi|grpc|memcached)_pass$/.test(c.name));
}

function subst(s: string, vars: Record<string, string>): string {
	return s.replace(/\$\{(\w+)\}|\$(\w+)/g, (all, a, b) => {
		const k = a ?? b;
		return k in vars ? vars[k] : all;
	});
}

/** 이 블록부터 위로 올라가며 지시어 값 (location → server → http) */
function inherited(name: string, loc: Location | undefined, server: Server, http?: Node): Node | undefined {
	for (let l = loc; l; l = l.parent) {
		const d = (l.node.children ?? []).filter((c) => c.name === name).at(-1);
		if (d) return d;
	}
	return (server.node.children ?? []).filter((c) => c.name === name).at(-1) ?? (http?.children ?? []).filter((c) => c.name === name).at(-1);
}

export function simulate(m: Model, input: string, defHost?: string): SimResult {
	const steps: Step[] = [];
	const vars: Record<string, string> = {};
	const outcome: Outcome = {};
	// 경로만 주면 "본 사이트"의 첫 이름·포트로: ssl server 가 있으면 그쪽(80 은 보통 https 로 보내기만 함), 그다음 location 이 많은 것
	const ssl = (x: Server) => (x.listens.some((l) => l.ssl) ? 1 : 0);
	const main = [...m.servers].sort((a, b) => ssl(b) - ssl(a) || b.locations.length - a.locations.length || a.index - b.index)[0];
	const req = parseRequest(input, defHost ?? (main?.names.find((n) => !/[*~]/.test(n) && n !== '_') || 'localhost'));
	if (!req) return { steps: [{ kind: 'error', text: '요청 URL 을 읽지 못했습니다' }], outcome, vars };
	if (!req.hostGiven && main) {
		const l = main.listens.find((x) => x.ssl) ?? main.listens[0];
		req.port = l.port;
		req.scheme = l.ssl ? 'https' : 'http';
	}
	const { server, why } = chooseServer(m, req, vars);
	if (!server) return { steps: [{ kind: 'error', text: why }], outcome, vars };
	steps.push({ kind: 'server', text: `server #${server.index + 1}${server.names.length ? ` (${server.names.join(' ')})` : ''}: ${why}`, line: server.node.line });
	let uri = normalizeUri(req.rawPath);
	if (uri === undefined) {
		steps.push({ kind: 'error', text: '경로가 루트 위로 올라갑니다 (..) → 400 Bad Request' });
		return { server, serverWhy: why, steps, outcome: { status: 400 }, vars };
	}
	if (uri !== req.rawPath) steps.push({ kind: 'note', text: `URI 정리: ${req.rawPath} → ${uri} (%XX 풀기·// 합치기·. .. 풀기)` });
	let args = req.args;
	const requestUri = req.rawPath + (req.args ? '?' + req.args : '');
	Object.assign(vars, { host: req.host, http_host: req.host + (req.port !== (req.scheme === 'https' ? 443 : 80) ? ':' + req.port : ''), scheme: req.scheme, request_uri: requestUri, server_port: String(req.port), server_name: server.names[0] ?? '' });
	const setUri = () => Object.assign(vars, { uri, document_uri: uri, args, query_string: args, is_args: args ? '?' : '' });
	setUri();
	let uriChanged = false;
	const absolute = (p: string) => (/^[a-z]+:\/\//i.test(p) ? p : `${req.scheme}://${req.host}${req.port !== (req.scheme === 'https' ? 443 : 80) ? ':' + req.port : ''}${p}`);

	/** rewrite 모듈 지시어(rewrite·return) 를 블록 순서대로. 끝나면 'done'(응답), 'last'(다시 찾기), 'break', 'next' */
	const runRewrites = (nodes: Node[], where: string): 'done' | 'last' | 'break' | 'next' => {
		let changed = false;
		for (const d of nodes) {
			if (d.name === 'return') {
				const [a, b] = d.args;
				let code: number, text: string | undefined;
				if (/^\d{3}$/.test(a)) {
					code = +a;
					text = b;
				} else {
					code = 302;
					text = a;
				}
				const t = text !== undefined ? subst(text, vars) : undefined;
				if ([301, 302, 303, 307, 308].includes(code) && t !== undefined) {
					outcome.status = code;
					outcome.location = absolute(t);
					steps.push({ kind: 'return', text: `${where}의 return ${d.args.join(' ')} → ${code} Location: ${outcome.location}`, line: d.line });
				} else {
					outcome.status = code;
					outcome.body = t;
					steps.push({ kind: 'return', text: `${where}의 return ${d.args.join(' ')} → ${code}${t !== undefined ? ` 본문 "${t}"` : ''}`, line: d.line });
				}
				return 'done';
			}
			if (d.name === 'rewrite') {
				const [pat, rep, flag] = d.args;
				const re = toRegExp(pat);
				if (!re) {
					steps.push({ kind: 'error', text: `rewrite 정규식을 읽지 못함: ${pat}`, line: d.line });
					continue;
				}
				const mm = re.exec(uri!);
				if (!mm) {
					steps.push({ kind: 'note', text: `rewrite ${pat} 는 ${uri} 에 안 맞음`, line: d.line });
					continue;
				}
				const local = { ...vars, ...(mm.groups ?? {}) };
				mm.forEach((v, k) => (local[String(k)] = v ?? ''));
				let target = subst(rep, local);
				const redirect = /^(https?:\/\/|\$scheme)/.test(rep) || flag === 'redirect' || flag === 'permanent';
				let newArgs = args;
				if (target.includes('?')) {
					const q = target.indexOf('?');
					const extra = target.slice(q + 1);
					target = target.slice(0, q);
					newArgs = extra ? (args ? `${extra}&${args}` : extra) : '';
					if (!extra) newArgs = '';
				}
				if (redirect) {
					outcome.status = flag === 'permanent' ? 301 : 302;
					outcome.location = absolute(target + (newArgs ? '?' + newArgs : ''));
					steps.push({ kind: 'rewrite', text: `${where}의 rewrite ${pat} ${rep}${flag ? ' ' + flag : ''} → ${outcome.status} Location: ${outcome.location}`, line: d.line });
					return 'done';
				}
				steps.push({ kind: 'rewrite', text: `${where}의 rewrite: ${uri} → ${target}${newArgs ? '?' + newArgs : ''}${flag ? ` (${flag})` : ''}`, line: d.line });
				uri = target;
				args = newArgs;
				uriChanged = true;
				changed = true;
				setUri();
				if (flag === 'last') return 'last';
				if (flag === 'break') return 'break';
				continue;
			}
			if (d.name === 'if' || d.name === 'set') steps.push({ kind: 'note', text: `${d.name} ${d.args.join(' ')}: 조건·변수는 따라가지 않음`, line: d.line });
		}
		return changed ? 'last' : 'next';
	};

	// server 단계의 rewrite·return
	const srvDirectives = (server.node.children ?? []).filter((c) => c.name === 'rewrite' || c.name === 'return' || c.name === 'if' || c.name === 'set');
	const sr = runRewrites(srvDirectives, 'server ');
	if (sr === 'done') return { server, serverWhy: why, uri, steps, outcome, vars };

	let loc: Location | undefined;
	let captures: RegExpExecArray | undefined;
	let rewroteInLoc = false;
	for (let round = 0; round < 11; round++) {
		if (round === 10) {
			steps.push({ kind: 'error', text: 'rewrite 가 10번 넘게 이어짐 → 500 (rewrite or internal redirection cycle)' });
			outcome.status = 500;
			return { server, serverWhy: why, uri, steps, outcome, vars };
		}
		const f = findLocation(server.locations, uri!);
		if (f.redirect) {
			outcome.status = 301;
			outcome.location = absolute(f.redirect + (args ? '?' + args : ''));
			steps.push({ kind: 'location', text: f.why, line: f.loc?.node.line });
			return { server, serverWhy: why, location: f.loc, uri, steps, outcome, vars };
		}
		loc = f.loc;
		captures = f.captures;
		steps.push({ kind: 'location', text: f.why, line: loc?.node.line });
		if (!loc) break;
		if (captures) captures.forEach((v, k) => (vars[String(k)] = v ?? ''));
		if (captures?.groups) Object.assign(vars, captures.groups);
		const lr = runRewrites((loc.node.children ?? []).filter((c) => c.name === 'rewrite' || c.name === 'return' || c.name === 'if' || c.name === 'set'), labelOf(loc) + ' ');
		if (lr === 'done') return { server, serverWhy: why, location: loc, uri, steps, outcome, vars };
		if (lr === 'last') {
			steps.push({ kind: 'note', text: `바뀐 URI ${uri} 로 location 을 다시 찾음` });
			continue;
		}
		if (lr === 'break') rewroteInLoc = true;
		break;
	}

	// 내용 단계
	const own = (name: string) => (loc?.node.children ?? []).filter((c) => c.name === name).at(-1);
	const pass = loc ? (loc.node.children ?? []).find((c) => /^(proxy|fastcgi|uwsgi|scgi|grpc|memcached)_pass$/.test(c.name)) : undefined;
	if (pass?.name === 'proxy_pass') {
		const target = pass.args[0] ?? '';
		const hasVars = /\$/.test(target);
		const mt = /^(\w+:\/\/)([^/]+)(\/.*)?$/.exec(target);
		let url: string;
		if (hasVars) {
			url = subst(target, vars);
			if (!/\$\w/.test(url) && !/^\w+:\/\/[^/]+\//.test(url)) url += escapeUri(uri!) + (args ? '?' + args : '');
			steps.push({ kind: 'proxy', text: `proxy_pass 에 변수가 있어 값을 그대로 씀${/\/$/.test(target) || mt?.[3] ? '' : ' (경로가 없으면 요청 URI 를 붙임)'}`, line: pass.line });
		} else if (!mt) {
			url = target;
			steps.push({ kind: 'error', text: `proxy_pass 주소를 읽지 못함: ${target}`, line: pass.line });
		} else if (mt[3] === undefined) {
			// URI 없는 proxy_pass: 클라이언트가 보낸 그대로 (rewrite 로 바뀌었으면 바뀐 URI)
			url = mt[1] + mt[2] + (uriChanged ? escapeUri(uri!) + (args ? '?' + args : '') : requestUri);
			steps.push({ kind: 'proxy', text: `proxy_pass ${target} 에 경로가 없어 ${uriChanged ? '바뀐 URI' : '클라이언트가 보낸 요청 URI 를 그대로'} 넘김`, line: pass.line });
		} else if (loc && (loc.mod === '~' || loc.mod === '~*' || loc.mod === '@')) {
			url = mt[1] + mt[2] + mt[3];
			steps.push({ kind: 'error', text: `정규식·이름 location 안의 proxy_pass 에는 경로(${mt[3]})를 쓸 수 없습니다. nginx -t 가 "proxy_pass cannot have URI part in location given by regular expression" 로 거부합니다.`, line: pass.line });
		} else if (rewroteInLoc) {
			url = mt[1] + mt[2] + escapeUri(uri!) + (args ? '?' + args : '');
			steps.push({ kind: 'proxy', text: `이 location 에서 rewrite … break 로 URI 를 바꿔 proxy_pass 의 경로(${mt[3]})는 무시되고 바뀐 URI 를 그대로 넘김`, line: pass.line });
		} else {
			const rest = uri!.slice(loc!.path.length);
			url = mt[1] + mt[2] + mt[3] + escapeUri(rest) + (args ? '?' + args : '');
			steps.push({ kind: 'proxy', text: `proxy_pass 에 경로 ${mt[3]} 가 있어 URI 에서 location 접두사 ${loc!.path} 를 떼고 ${mt[3]} 를 붙임: ${uri} → ${mt[3]}${rest}`, line: pass.line });
		}
		const hostPart = mt?.[2] ?? '';
		const up = m.upstreams.get(hostPart.replace(/:\d+$/, '')) ?? m.upstreams.get(hostPart);
		outcome.upstream = { url, target, servers: up };
		return { server, serverWhy: why, location: loc, uri, steps, outcome, vars };
	}
	if (pass) {
		outcome.other = `${pass.name} ${pass.args.join(' ')}`;
		steps.push({ kind: 'proxy', text: `${pass.name} 로 넘김${pass.name === 'fastcgi_pass' ? ` (SCRIPT_FILENAME 은 보통 $document_root$fastcgi_script_name)` : ''}`, line: pass.line });
		return { server, serverWhy: why, location: loc, uri, steps, outcome, vars };
	}

	// 정적 파일
	const alias = own('alias');
	const root = inherited('root', loc, server, m.http);
	let base: (u: string) => string;
	if (alias) {
		const a = subst(alias.args[0] ?? '', vars);
		if (loc && (loc.mod === '~' || loc.mod === '~*')) base = () => a;
		else base = (u) => a + u.slice(loc!.path.length);
		steps.push({ kind: 'static', text: `alias ${alias.args[0]}: location 접두사를 alias 로 바꿈`, line: alias.line });
	} else {
		const r = subst(root?.args[0] ?? 'html', vars).replace(/\/$/, '');
		base = (u) => r + u;
		steps.push({ kind: 'static', text: `root ${root?.args[0] ?? 'html (기본값, 설치 위치 기준)'}${root ? ` (${root.line}행에서 물려받음)` : ''}: 파일 = root + URI`, line: root?.line });
	}
	const tf = inherited('try_files', loc, server, m.http);
	if (tf) {
		const last = tf.args.at(-1) ?? '';
		outcome.tryFiles = tf.args.slice(0, -1).map((a) => base(subst(a, { ...vars, uri: uri! })).replace(/\/{2,}/g, '/'));
		outcome.fallback = subst(last, vars);
		steps.push({ kind: 'static', text: `try_files: 앞에서부터 있는 파일을 씀 (끝이 / 면 디렉터리). 모두 없으면 ${/^=\d+$/.test(last) ? `${last.slice(1)} 응답` : last.startsWith('@') ? `이름 location ${last} 로` : `${outcome.fallback} 로 내부 이동 (location 을 다시 찾음)`}`, line: tf.line });
	} else if (uri!.endsWith('/')) {
		const idx = inherited('index', loc, server, m.http)?.args ?? ['index.html'];
		outcome.tryFiles = idx.map((x) => base(uri!) + x);
		steps.push({ kind: 'static', text: `/ 로 끝나 index 파일(${idx.join(' ')})을 찾음, 없으면 403 (autoindex off)` });
	} else outcome.file = base(uri!);
	return { server, serverWhy: why, location: loc, uri, steps, outcome, vars };
}

// ── 점검 ──

export type Lint = { level: 'error' | 'warning' | 'info'; line: number; msg: string };

export function lint(m: Model): Lint[] {
	const out: Lint[] = [];
	for (const e of m.errors) out.push({ level: 'error', line: e.line, msg: e.msg });
	const names = new Map<string, Server>();
	for (const s of m.servers) {
		for (const port of new Set(s.listens.map((l) => l.port)))
			for (const n of s.names) {
				const k = `${port} ${n.toLowerCase()}`;
				const prev = names.get(k);
				if (prev && n !== '_' && n !== '') out.push({ level: 'warning', line: s.node.line, msg: `server_name ${n} 가 포트 ${port} 에 두 번 있습니다 (${prev.node.line}행). nginx 는 "conflicting server name" 경고를 내고 앞의 것만 씁니다.` });
				else names.set(k, s);
			}
		const walk = (locs: Location[]) => {
			const seen = new Map<string, Location>();
			for (const l of locs) {
				const k = `${l.mod} ${l.path}`;
				if (seen.has(k)) out.push({ level: 'error', line: l.node.line, msg: `${labelOf(l)} 가 같은 곳에 두 번 있습니다. nginx -t 가 "duplicate location" 으로 거부합니다.` });
				seen.set(k, l);
				if ((l.mod === '~' || l.mod === '~*') && !l.re) out.push({ level: 'warning', line: l.node.line, msg: `${labelOf(l)}: 정규식을 이 도구가 읽지 못했습니다 (PCRE 전용 문법일 수 있음).` });
				const pp = (l.node.children ?? []).find((c) => c.name === 'proxy_pass');
				const mt = pp && /^\w+:\/\/[^/$]+(\/[^$]*)?$/.exec(pp.args[0] ?? '');
				if (pp && mt?.[1] !== undefined) {
					const uriPart = mt[1];
					if (l.mod === '~' || l.mod === '~*' || l.mod === '@') out.push({ level: 'error', line: pp.line, msg: `${labelOf(l)} 안의 proxy_pass ${pp.args[0]}: 정규식 location 에서는 경로를 붙일 수 없습니다. nginx -t 가 "proxy_pass cannot have URI part in location given by regular expression" 로 거부합니다. 경로 없이 쓰거나 rewrite … break 로 바꾸세요.` });
					else if (l.mod !== '=' && !l.path.endsWith('/') && uriPart.endsWith('/')) out.push({ level: 'warning', line: pp.line, msg: `${labelOf(l)} 는 / 로 끝나지 않는데 proxy_pass 는 ${uriPart} 로 끝납니다. ${l.path}/users → ${uriPart}/users 처럼 // 가 생기고, ${l.path}x 같은 요청도 이 location 에 걸립니다. location 도 / 로 끝내세요.` });
					else if (l.mod !== '=' && l.path.endsWith('/') && !uriPart.endsWith('/')) out.push({ level: 'warning', line: pp.line, msg: `${labelOf(l)} 는 / 로 끝나는데 proxy_pass 경로 ${uriPart} 는 아닙니다. ${l.path}users → ${uriPart}users 로 / 가 빠집니다.` });
				}
				const al = (l.node.children ?? []).find((c) => c.name === 'alias');
				if (al && l.mod === '' && l.path.endsWith('/') !== (al.args[0] ?? '').endsWith('/')) out.push({ level: 'warning', line: al.line, msg: `${labelOf(l)} 와 alias ${al.args[0]} 의 끝 / 가 다릅니다. ${l.path.endsWith('/') ? '파일 이름 앞의 / 가 빠집니다' : '..%2f 같은 요청으로 alias 밖의 파일이 열릴 수 있습니다 (alias traversal)'}.` });
				if (al && (l.node.children ?? []).some((c) => c.name === 'root')) out.push({ level: 'warning', line: al.line, msg: `${labelOf(l)} 에 root 와 alias 가 함께 있습니다. alias 만 쓰세요.` });
				const ah = (l.node.children ?? []).filter((c) => c.name === 'add_header');
				const sah = (s.node.children ?? []).filter((c) => c.name === 'add_header').concat((m.http?.children ?? []).filter((c) => c.name === 'add_header'));
				if (ah.length && sah.length) out.push({ level: 'warning', line: ah[0].line, msg: `${labelOf(l)} 에 add_header 가 있어 server·http 의 add_header(${sah.map((h) => h.args[0]).join(', ')})는 이 location 에서 빠집니다 (add_header 는 같은 층에 하나라도 있으면 위에서 물려받지 않음).` });
				const ph = (l.node.children ?? []).filter((c) => c.name === 'proxy_set_header');
				const sph = (s.node.children ?? []).filter((c) => c.name === 'proxy_set_header');
				if (ph.length && sph.length) out.push({ level: 'warning', line: ph[0].line, msg: `${labelOf(l)} 에 proxy_set_header 가 있어 server 의 proxy_set_header(${sph.map((h) => h.args[0]).join(', ')})는 물려받지 않습니다.` });
				walk(l.children);
			}
		};
		walk(s.locations);
		if (s.listens.some((l) => l.ssl) && !(s.node.children ?? []).some((c) => c.name === 'ssl_certificate') && !(m.http?.children ?? []).some((c) => c.name === 'ssl_certificate')) out.push({ level: 'error', line: s.node.line, msg: `server #${s.index + 1} 이 ssl 로 듣는데 ssl_certificate 가 없습니다.` });
	}
	const ports = new Map<number, Server[]>();
	for (const s of m.servers) for (const l of s.listens) if (l.def) pushTo(ports, l.port, s);
	for (const [p, ss] of ports) if (ss.length > 1) out.push({ level: 'error', line: ss[1].node.line, msg: `포트 ${p} 에 default_server 가 ${ss.length}개입니다 (nginx -t: "a duplicate default server").` });
	return out.sort((a, b) => a.line - b.line);
}

/** 매칭 순서 설명용: server 마다 location 을 nginx 가 보는 순서로 */
export function locationOrder(s: Server): { group: string; locs: Location[] }[] {
	const all = (ls: Location[]): Location[] => ls.flatMap((l) => [l, ...all(l.children)]);
	const ls = s.locations;
	return [
		{ group: '1. = 정확히 같음', locs: all(ls).filter((l) => l.mod === '=') },
		{ group: '2. 접두사 (가장 긴 것, ^~ 면 여기서 끝)', locs: all(ls).filter((l) => l.mod === '' || l.mod === '^~').sort((a, b) => b.path.length - a.path.length) },
		{ group: '3. 정규식 (설정 순서대로 처음 맞는 것)', locs: all(ls).filter((l) => l.mod === '~' || l.mod === '~*') },
		{ group: '이름 (@, try_files·error_page 로만)', locs: all(ls).filter((l) => l.mod === '@') }
	].filter((g) => g.locs.length);
}

export function looksLikeNginx(text: string): boolean {
	const s = text.slice(0, 20000);
	return /^\s*(server|location\s+\S+|http|upstream\s+\S+)\s*\{/m.test(s) && /;\s*$/m.test(s) && /\b(listen|proxy_pass|server_name|root|location)\b/.test(s);
}
