// curl 명령 ↔ 코드 변환. curl 명령을 셸처럼 쪼개 옵션을 해석하고, 같은 요청을 보내는 fetch·Java·Spring·Python 코드를 만든다.

export class CurlError extends Error {}

// ── 셸 토큰 분리 (bash·zsh 문법, Windows cmd의 ^ 이스케이프) ──

const ANSI: Record<string, string> = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };

export function shellSplit(cmd: string): string[] {
	// cmd.exe ("Copy as cURL (cmd)"): ^ 가 이스케이프 문자
	const isCmd = /\^\r?\n|\^"/.test(cmd) && !/\\\r?\n/.test(cmd);
	if (isCmd) return cmdSplit(cmd);
	const out: string[] = [];
	let cur = '';
	let has = false;
	let i = 0;
	const n = cmd.length;
	while (i < n) {
		const c = cmd[i];
		if (c === '\\') {
			if (cmd[i + 1] === '\n') i += 2;
			else if (cmd[i + 1] === '\r' && cmd[i + 2] === '\n') i += 3;
			else {
				if (i + 1 < n) cur += cmd[i + 1];
				has = true;
				i += 2;
			}
		} else if (c === "'") {
			const e = cmd.indexOf("'", i + 1);
			if (e < 0) throw new CurlError('작은따옴표가 닫히지 않았습니다');
			cur += cmd.slice(i + 1, e);
			has = true;
			i = e + 1;
		} else if (c === '$' && cmd[i + 1] === "'") {
			// $'...' ANSI-C 따옴표 (크롬 "Copy as cURL"이 특수 문자가 있는 본문에 쓴다)
			let j = i + 2;
			while (j < n && cmd[j] !== "'") {
				if (cmd[j] === '\\') {
					const d = cmd[j + 1];
					let m: RegExpExecArray | null;
					if (d in ANSI) {
						cur += ANSI[d];
						j += 2;
					} else if ((m = /^x([0-9a-fA-F]{1,2})/.exec(cmd.slice(j + 1)))) {
						cur += String.fromCharCode(parseInt(m[1], 16));
						j += 1 + m[0].length;
					} else if ((m = /^u([0-9a-fA-F]{1,4})/.exec(cmd.slice(j + 1))) || (m = /^U([0-9a-fA-F]{1,8})/.exec(cmd.slice(j + 1)))) {
						cur += String.fromCodePoint(parseInt(m[1], 16));
						j += 1 + m[0].length;
					} else if ((m = /^([0-7]{1,3})/.exec(cmd.slice(j + 1)))) {
						cur += String.fromCharCode(parseInt(m[1], 8) & 0xff);
						j += 1 + m[0].length;
					} else if ((m = /^c(.)/.exec(cmd.slice(j + 1)))) {
						cur += String.fromCharCode(m[1].charCodeAt(0) & 0x1f);
						j += 3;
					} else {
						cur += '\\' + (d ?? '');
						j += 2;
					}
				} else cur += cmd[j++];
			}
			if (j >= n) throw new CurlError("$'…' 따옴표가 닫히지 않았습니다");
			has = true;
			i = j + 1;
		} else if (c === '"') {
			let j = i + 1;
			while (j < n && cmd[j] !== '"') {
				if (cmd[j] === '\\' && '"\\$`\n'.includes(cmd[j + 1])) {
					if (cmd[j + 1] !== '\n') cur += cmd[j + 1];
					j += 2;
				} else cur += cmd[j++];
			}
			if (j >= n) throw new CurlError('큰따옴표가 닫히지 않았습니다');
			has = true;
			i = j + 1;
		} else if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
			if (has) out.push(cur);
			cur = '';
			has = false;
			i++;
		} else if (c === '#' && !has) {
			// 주석
			while (i < n && cmd[i] !== '\n') i++;
		} else if ((c === '|' || c === ';' || c === '&' || c === '>') && !has) {
			// 파이프·리다이렉트 뒤는 curl 인자가 아니다
			break;
		} else {
			cur += c;
			has = true;
			i++;
		}
	}
	if (has) out.push(cur);
	return out;
}

/**
 * Windows cmd 형식: ① cmd가 ^ 이스케이프를 풀고(따옴표 안에서는 ^ 도 글자) ② curl.exe가 MSVCRT 규칙으로 인자를 나눈다
 * (따옴표로 묶기, \" → ", 따옴표 앞 백슬래시 2n개 → n개)
 */
function cmdSplit(cmd: string): string[] {
	let s = '';
	let q = false;
	for (let i = 0; i < cmd.length; i++) {
		const c = cmd[i];
		if (c === '^' && !q) {
			const d = cmd[i + 1];
			if (d === '\r' && cmd[i + 2] === '\n') i += 2;
			else if (d === '\n') i++;
			else if (d !== undefined) {
				s += d;
				i++;
			}
		} else {
			if (c === '"') q = !q;
			s += c;
		}
	}
	const out: string[] = [];
	let cur = '';
	let has = false;
	let inq = false;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c === '\\') {
			let n = 0;
			while (s[i] === '\\') {
				n++;
				i++;
			}
			if (s[i] === '"') {
				cur += '\\'.repeat(Math.floor(n / 2));
				if (n % 2) cur += '"';
				else inq = !inq;
			} else {
				cur += '\\'.repeat(n);
				i--;
			}
			has = true;
		} else if (c === '"') {
			inq = !inq;
			has = true;
		} else if (!inq && /\s/.test(c)) {
			if (has) out.push(cur);
			cur = '';
			has = false;
		} else {
			cur += c;
			has = true;
		}
	}
	if (has) out.push(cur);
	return out;
}

// ── 요청 모델 ──

export interface Part {
	name: string;
	/** 값 또는 파일 경로 */
	value: string;
	file?: boolean;
	filename?: string;
	type?: string;
}

export interface Req {
	method: string;
	url: string;
	headers: [string, string][];
	body?: { kind: 'text'; text: string; file?: string } | { kind: 'multipart'; parts: Part[] };
	user?: [string, string];
	follow: boolean;
	insecure: boolean;
	compressed: boolean;
	timeout?: number;
	connectTimeout?: number;
	proxy?: string;
	warnings: string[];
}

/** curl -F name=@file 이 type= 없을 때 붙이는 Content-Type (curl의 확장자 표) */
export function curlFileType(path: string): string {
	const ext = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
	const t: Record<string, string> = { gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml', txt: 'text/plain', htm: 'text/html', html: 'text/html', pdf: 'application/pdf', xml: 'application/xml' };
	return t[ext] ?? 'application/octet-stream';
}

const header = (r: Req, name: string) => r.headers.find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

/** curl --data-urlencode 규칙 */
function dataUrlencode(v: string, warnings: string[]): string {
	// curl은 [A-Za-z0-9-._~] 밖을 모두 %XX로, 공백은 + 로 바꾼다
	const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, '+');
	const eq = v.indexOf('=');
	const at = v.indexOf('@');
	if (eq === 0) return enc(v.slice(1));
	if (eq > 0 && (at < 0 || eq < at)) return v.slice(0, eq) + '=' + enc(v.slice(eq + 1));
	if (at >= 0) {
		warnings.push(`--data-urlencode ${v}: 파일 내용은 읽을 수 없어 자리만 표시했습니다`);
		return (at > 0 ? v.slice(0, at) + '=' : '') + `<${v.slice(at + 1)} 내용>`;
	}
	return enc(v);
}

const SHORT_WITH_ARG = new Set('XHdFuAebmxoTEKrwCcyYzQUPt'.split(''));
const LONG_WITH_ARG = new Set(
	'request header data data-raw data-binary data-ascii data-urlencode json form form-string user user-agent referer cookie max-time connect-timeout proxy output upload-file cert key range write-out url oauth2-bearer retry cookie-jar config resolve connect-to interface cacert capath limit-rate max-redirs proxy-user dns-servers aws-sigv4 variable expand-url'.split(' ')
);
const SHORT_ALIAS: Record<string, string> = { X: 'request', H: 'header', d: 'data', F: 'form', u: 'user', A: 'user-agent', e: 'referer', b: 'cookie', m: 'max-time', x: 'proxy', o: 'output', T: 'upload-file', G: 'get', I: 'head', L: 'location', k: 'insecure', s: 'silent', S: 'show-error', v: 'verbose', i: 'include', f: 'fail', 'Z': 'parallel', '0': 'http1.0', '2': 'sslv2', '3': 'sslv3', '4': 'ipv4', '6': 'ipv6', '#': 'progress-bar', N: 'no-buffer', O: 'remote-name', J: 'remote-header-name', g: 'globoff', n: 'netrc', q: 'disable', R: 'remote-time', l: 'list-only', a: 'append', B: 'use-ascii', V: 'version', h: 'help', M: 'manual', p: 'proxytunnel', P: 'ftp-port', t: 'telnet-option', U: 'proxy-user', w: 'write-out', C: 'continue-at', c: 'cookie-jar', y: 'speed-time', Y: 'speed-limit', z: 'time-cond', Q: 'quote', E: 'cert', K: 'config', r: 'range' };

export function parseCurl(cmd: string): Req {
	const toks = shellSplit(cmd.trim());
	if (!toks.length) throw new CurlError('비어 있습니다');
	if (!/^curl(\.exe)?$/i.test(toks[0].replace(/^.*[\\/]/, ''))) throw new CurlError('curl 명령으로 시작해야 합니다');
	const r: Req = { method: '', url: '', headers: [], follow: false, insecure: false, compressed: false, warnings: [] };
	const data: string[] = [];
	let dataFile: string | undefined;
	const parts: Part[] = [];
	let get = false;
	let head = false;
	let json = false;
	let upload = false;
	const urls: string[] = [];
	// 짧은 옵션 묶음(-sSL), 붙여 쓴 값(-XPOST, -H'x: y') 풀기
	const args: [string, string | undefined][] = [];
	for (let i = 1; i < toks.length; i++) {
		const t = toks[i];
		if (t === '--') {
			urls.push(...toks.slice(i + 1));
			break;
		}
		if (t.startsWith('--')) {
			let name = t.slice(2);
			let val: string | undefined;
			const eq = name.indexOf('=');
			if (eq > 0 && LONG_WITH_ARG.has(name.slice(0, eq))) {
				val = name.slice(eq + 1);
				name = name.slice(0, eq);
			} else if (LONG_WITH_ARG.has(name)) val = toks[++i];
			args.push([name, val]);
		} else if (t.startsWith('-') && t.length > 1) {
			for (let k = 1; k < t.length; k++) {
				const c = t[k];
				const name = SHORT_ALIAS[c] ?? c;
				if (SHORT_WITH_ARG.has(c)) {
					const val = k + 1 < t.length ? t.slice(k + 1) : toks[++i];
					args.push([name, val]);
					break;
				}
				args.push([name, undefined]);
			}
		} else urls.push(t);
	}
	for (const [name, val] of args) {
		const need = () => {
			if (val === undefined) throw new CurlError(`--${name}에 값이 없습니다`);
			return val;
		};
		switch (name) {
			case 'request':
				r.method = need().toUpperCase();
				break;
			case 'header': {
				const v = need();
				if (v.startsWith('@')) {
					r.warnings.push(`-H ${v}: 파일에서 헤더를 읽는 옵션은 지원하지 않습니다`);
					break;
				}
				const c = v.indexOf(':');
				const semi = v.indexOf(';');
				if (c > 0) {
					const value = v.slice(c + 1).trim();
					// "X-Foo:" 는 curl 기본 헤더를 지우라는 뜻 → 코드에서는 무시
					if (value) r.headers.push([v.slice(0, c).trim(), value]);
				} else if (semi > 0 && semi === v.length - 1) r.headers.push([v.slice(0, semi).trim(), '']);
				break;
			}
			case 'data':
			case 'data-ascii':
			case 'data-binary':
			case 'data-raw': {
				const v = need();
				if (name !== 'data-raw' && v.startsWith('@')) {
					dataFile = v.slice(1);
					data.push('');
					if (name !== 'data-binary') r.warnings.push(`-d @파일은 curl이 파일의 줄바꿈을 지우고 보냅니다. 생성된 코드는 파일을 그대로 보냅니다 (curl에서도 같게 하려면 --data-binary)`);
				} else data.push(v);
				break;
			}
			case 'data-urlencode':
				data.push(dataUrlencode(need(), r.warnings));
				break;
			case 'json': {
				const v = need();
				json = true;
				if (v.startsWith('@')) {
					dataFile = v.slice(1);
					data.push('');
				} else data.push(v);
				break;
			}
			case 'form':
			case 'form-string': {
				const v = need();
				const eq = v.indexOf('=');
				if (eq < 0) throw new CurlError(`-F ${v}: name=value 형식이어야 합니다`);
				const p: Part = { name: v.slice(0, eq), value: v.slice(eq + 1) };
				if (name === 'form' && p.value.startsWith('"')) {
					// name="값" — 따옴표 안의 \" \\ 를 풀고, 닫는 따옴표 뒤는 ;type= 만 본다
					let j = 1;
					let v = '';
					while (j < p.value.length && p.value[j] !== '"') {
						if (p.value[j] === '\\' && (p.value[j + 1] === '"' || p.value[j + 1] === '\\')) j++;
						v += p.value[j++];
					}
					const t = /;\s*type=([^;]+)/.exec(p.value.slice(j + 1));
					p.value = v;
					if (t) p.type = t[1].trim();
				} else if (name === 'form') {
					// name=@file;type=x;filename=y · name=<file (파일 내용을 값으로)
					const segs = p.value.split(';');
					if (segs[0].startsWith('@') || segs[0].startsWith('<')) {
						p.file = segs[0].startsWith('@');
						p.value = segs[0].slice(1);
						if (!p.file) {
							r.warnings.push(`-F ${v}: 파일 내용을 값으로 읽는 < 는 파일 첨부로 바꿨습니다`);
							p.file = true;
						}
						for (const s of segs.slice(1)) {
							const [k, x] = [s.slice(0, s.indexOf('=')).trim(), s.slice(s.indexOf('=') + 1)];
							if (k === 'type') p.type = x;
							else if (k === 'filename') p.filename = x.replace(/^"|"$/g, '');
						}
					} else if (segs.length > 1 && /^type=/.test(segs[segs.length - 1].trim())) {
						p.type = segs.pop()!.trim().slice(5);
						p.value = segs.join(';');
					}
					// curl -F는 텍스트 값 끝의 공백을 잘라낸다 (--form-string은 그대로)
					if (!p.file) p.value = p.value.replace(/[ \t\r\n]+$/, '');
				}
				parts.push(p);
				break;
			}
			case 'url':
				urls.push(need());
				break;
			case 'get':
				get = true;
				break;
			case 'head':
				head = true;
				break;
			case 'user': {
				const v = need();
				const c = v.indexOf(':');
				r.user = c < 0 ? [v, ''] : [v.slice(0, c), v.slice(c + 1)];
				if (c < 0) r.warnings.push('-u에 비밀번호가 없어 빈 비밀번호로 넣었습니다 (curl은 이때 비밀번호를 물어봅니다)');
				break;
			}
			case 'user-agent':
				r.headers.push(['User-Agent', need()]);
				break;
			case 'referer':
				r.headers.push(['Referer', need().replace(/;auto$/, '')]);
				break;
			case 'cookie': {
				const v = need();
				if (v.includes('=')) r.headers.push(['Cookie', v]);
				else r.warnings.push(`-b ${v}: 쿠키 파일은 읽을 수 없어 뺐습니다`);
				break;
			}
			case 'oauth2-bearer':
				r.headers.push(['Authorization', `Bearer ${need()}`]);
				break;
			case 'location':
				r.follow = true;
				break;
			case 'insecure':
				r.insecure = true;
				break;
			case 'compressed':
				r.compressed = true;
				break;
			case 'max-time':
				r.timeout = Number(need());
				break;
			case 'connect-timeout':
				r.connectTimeout = Number(need());
				break;
			case 'proxy':
				r.proxy = need();
				break;
			case 'upload-file':
				dataFile = need();
				data.push('');
				upload = true;
				break;
			case 'output':
			case 'write-out':
			case 'silent':
			case 'show-error':
			case 'verbose':
			case 'include':
			case 'fail':
			case 'http1.1':
			case 'http2':
			case 'http2-prior-knowledge':
			case 'http3':
			case 'progress-bar':
			case 'no-buffer':
			case 'globoff':
			case 'remote-name':
			case 'max-redirs':
			case 'retry':
			case 'fail-with-body':
			case 'path-as-is':
			case 'tlsv1.2':
			case 'tlsv1.3':
			case 'ipv4':
			case 'ipv6':
				break;
			default:
				r.warnings.push(`--${name} 옵션은 코드로 옮기지 않았습니다`);
		}
	}
	if (!urls.length) throw new CurlError('URL이 없습니다');
	if (urls.length > 1) r.warnings.push(`URL이 여러 개라 첫 번째만 썼습니다: ${urls.slice(1).join(' ')}`);
	let url = urls[0];
	if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = 'http://' + url;
	if (json) {
		if (!header(r, 'Content-Type')) r.headers.push(['Content-Type', 'application/json']);
		if (!header(r, 'Accept')) r.headers.push(['Accept', 'application/json']);
	}
	// curl은 앞에 쌓인 내용이 있을 때만 & 를 붙인다 (-d '' -d a → a, -d a -d '' → a&)
	const body = data.reduce((acc, d) => (acc ? acc + '&' + d : d), '');
	if (get && data.length) {
		url += (url.includes('?') ? '&' : '?') + body;
		r.method ||= head ? 'HEAD' : 'GET';
	} else if (data.length) {
		if (upload && !r.method) r.method = 'PUT';
		r.body = { kind: 'text', text: body, file: dataFile };
		if (dataFile && data.length > 1) r.warnings.push('파일 본문과 다른 -d 값을 함께 쓰면 파일 쪽만 코드로 옮깁니다');
		// curl은 -d 계열에 Content-Type을 주지 않으면 폼 형식으로 보낸다 (-T 업로드는 제외)
		if (!header(r, 'Content-Type') && !upload) r.headers.push(['Content-Type', 'application/x-www-form-urlencoded']);
		r.method ||= 'POST';
	} else if (parts.length) {
		r.body = { kind: 'multipart', parts };
		r.method ||= 'POST';
	}
	if (upload && !r.method) r.method = 'PUT';
	r.method ||= head ? 'HEAD' : 'GET';
	if (r.compressed && !header(r, 'Accept-Encoding')) r.headers.push(['Accept-Encoding', 'deflate, gzip']);
	try {
		new URL(url);
	} catch {
		throw new CurlError(`URL 형식이 아닙니다: ${url}`);
	}
	r.url = url;
	return r;
}

// ── fetch(…) / HTTP 원문 → Req ──

/** 크롬 "Copy as fetch" · "Copy as fetch (Node.js)" 형식 */
export function parseFetch(src: string): Req {
	const at = src.search(/\bfetch\s*\(/);
	if (at < 0) throw new CurlError('fetch( 호출을 찾지 못했습니다');
	let i = src.indexOf('(', at) + 1;
	const skipWs = () => {
		while (/\s/.test(src[i] ?? '')) i++;
	};
	const readStr = (): string => {
		skipWs();
		const q = src[i];
		if (q !== '"' && q !== "'" && q !== '`') throw new CurlError('URL 문자열을 찾지 못했습니다');
		let j = i + 1;
		while (j < src.length && src[j] !== q) j += src[j] === '\\' ? 2 : 1;
		const raw = src.slice(i + 1, j);
		i = j + 1;
		return q === '"' ? JSON.parse(`"${raw}"`) : JSON.parse(`"${raw.replace(/\\'/g, "'").replace(/"/g, '\\"')}"`);
	};
	const url = readStr();
	skipWs();
	let init: Record<string, unknown> = {};
	if (src[i] === ',') {
		i++;
		skipWs();
		if (src[i] === '{') {
			// 괄호 짝 맞추기 (문자열 안은 건너뛴다)
			let depth = 0;
			let j = i;
			for (; j < src.length; j++) {
				const c = src[j];
				if (c === '"' || c === "'" || c === '`') {
					const q = c;
					j++;
					while (j < src.length && src[j] !== q) j += src[j] === '\\' ? 2 : 1;
				} else if (c === '{') depth++;
				else if (c === '}' && --depth === 0) break;
			}
			const objText = src.slice(i, j + 1);
			try {
				init = JSON.parse(objText);
			} catch {
				try {
					// 따옴표 없는 키, 작은따옴표, 끝 쉼표를 JSON으로 고쳐 본다
					init = JSON.parse(
						objText
							.replace(/'((?:\\.|[^'\\])*)'/g, (_, s: string) => JSON.stringify(s.replace(/\\'/g, "'")))
							.replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
							.replace(/,(\s*[}\]])/g, '$1')
					);
				} catch {
					throw new CurlError('fetch 두 번째 인자를 읽지 못했습니다 (JSON 형태의 객체만 지원)');
				}
			}
		}
	}
	const r: Req = { method: String(init.method ?? 'GET').toUpperCase(), url, headers: [], follow: true, insecure: false, compressed: false, warnings: [] };
	const h = init.headers;
	if (h && typeof h === 'object') for (const [k, v] of Object.entries(h as Record<string, string>)) r.headers.push([k, String(v)]);
	if (typeof init.body === 'string') r.body = { kind: 'text', text: init.body };
	else if (init.body != null) r.warnings.push('문자열이 아닌 body는 옮기지 못했습니다');
	if (typeof init.referrer === 'string' && init.referrer && !header(r, 'Referer')) r.headers.push(['Referer', init.referrer]);
	if (init.credentials === 'include') r.warnings.push('credentials: "include" — 브라우저 쿠키는 fetch 코드에 들어 있지 않아 빠졌습니다. 필요하면 Cookie 헤더를 넣으세요');
	return r;
}

/** HTTP 요청 원문 (GET /path HTTP/1.1 + 헤더 + 본문) */
export function parseRawHttp(src: string): Req {
	const text = src.replace(/\r\n/g, '\n');
	const sep = text.indexOf('\n\n');
	const headPart = sep < 0 ? text : text.slice(0, sep);
	const body = sep < 0 ? '' : text.slice(sep + 2);
	const [first, ...lines] = headPart.split('\n');
	const m = /^([A-Z]+)\s+(\S+)(?:\s+HTTP\/[\d.]+)?\s*$/.exec(first.trim());
	if (!m) throw new CurlError('요청 줄(예: GET /path HTTP/1.1)을 찾지 못했습니다');
	const headers: [string, string][] = [];
	for (const l of lines) {
		const c = l.indexOf(':');
		if (c > 0) headers.push([l.slice(0, c).trim(), l.slice(c + 1).trim()]);
	}
	const host = headers.find(([k]) => k.toLowerCase() === 'host')?.[1];
	let url = m[2];
	if (!/^https?:\/\//.test(url)) {
		if (!host) throw new CurlError('Host 헤더가 없어 주소를 알 수 없습니다');
		url = `${/:80$/.test(host) ? 'http' : 'https'}://${host.replace(/:(80|443)$/, '')}${url}`;
	}
	const r: Req = {
		method: m[1],
		url,
		headers: headers.filter(([k]) => !/^(host|content-length|connection)$/i.test(k)),
		follow: false,
		insecure: false,
		compressed: false,
		warnings: host && !/^https?:\/\//.test(m[2]) ? ['원문에는 http/https 구분이 없어 https로 가정했습니다 (Host에 :80이 있으면 http)'] : []
	};
	if (body) r.body = { kind: 'text', text: body };
	return r;
}

export type InputKind = 'curl' | 'fetch' | 'http';
export function detectInput(s: string): InputKind {
	const t = s.trim();
	if (/^curl(\.exe)?\s/i.test(t) || /^curl$/i.test(t)) return 'curl';
	if (/\bfetch\s*\(/.test(t)) return 'fetch';
	if (/^[A-Z]+\s+\S+(\s+HTTP\/[\d.]+)?\s*(\r?\n|$)/.test(t)) return 'http';
	return 'curl';
}

export function parseAny(s: string): { req: Req; kind: InputKind } {
	const kind = detectInput(s);
	const req = kind === 'fetch' ? parseFetch(s) : kind === 'http' ? parseRawHttp(s) : parseCurl(s);
	return { req, kind };
}

// ── 코드 생성 ──

const js = (s: string) => JSON.stringify(s);
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const basic = (r: Req) => (r.user ? `Basic ${b64(r.user.join(':'))}` : undefined);
const isJson = (r: Req) => /json/i.test(header(r, 'Content-Type') ?? '');
const ind = (s: string, n: number) => s.replace(/\n/g, '\n' + ' '.repeat(n));

/** 요청 헤더 (Basic 인증 포함) */
function allHeaders(r: Req): [string, string][] {
	const h = [...r.headers];
	const b = basic(r);
	if (b && !header(r, 'Authorization')) h.push(['Authorization', b]);
	return h;
}

/** 공백만 빼고 다시 직렬화한 결과가 원문과 같을 때만 객체로 풀어 쓴다 — 큰 정수·1.0·\u 이스케이프는 값이 바뀌므로 문자열 그대로 */
function jsonValue(text: string): object | null {
	let v: unknown;
	try {
		v = JSON.parse(text);
	} catch {
		return null;
	}
	if (typeof v !== 'object' || v === null) return null;
	let min = '';
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c === '"') {
			let j = i + 1;
			while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
			min += text.slice(i, j + 1);
			i = j;
		} else if (!/\s/.test(c)) min += c;
	}
	return min === JSON.stringify(v) ? v : null;
}

function prettyJson(text: string): string | null {
	const v = jsonValue(text);
	return v ? JSON.stringify(v, null, 2) : null;
}

export interface GenOptions {
	/** JSON 본문을 언어의 객체로 풀어 쓴다 (fetch: JSON.stringify({...}), Python: json=) */
	jsonObject: boolean;
}

export function toFetch(r: Req, o: GenOptions): string {
	const lines: string[] = [];
	const init: string[] = [];
	if (r.method !== 'GET') init.push(`method: ${js(r.method)}`);
	const h = allHeaders(r);
	if (h.length) init.push(`headers: {\n${h.map(([k, v]) => `  ${js(k)}: ${js(v)}`).join(',\n')}\n}`);
	const pre: string[] = [];
	if (r.body?.kind === 'text') {
		const pj = o.jsonObject && isJson(r) && !r.body.file ? prettyJson(r.body.text) : null;
		if (r.body.file) {
			pre.push(`import { readFile } from 'node:fs/promises';`);
			init.push(`body: await readFile(${js(r.body.file)})`);
		} else init.push(pj ? `body: JSON.stringify(${ind(pj, 0)})` : `body: ${js(r.body.text)}`);
	} else if (r.body?.kind === 'multipart') {
		pre.push('const form = new FormData();');
		let fs = false;
		for (const p of r.body.parts) {
			if (p.file) {
				fs = true;
				// 타입을 안 주면 fetch 는 application/octet-stream 으로 보낸다 → curl 처럼 확장자로 정한 타입
				const opts = `, { type: ${js(p.type ?? curlFileType(p.filename ?? p.value))} }`;
				pre.push(`form.append(${js(p.name)}, new Blob([await readFile(${js(p.value)})]${opts}), ${js(p.filename ?? p.value.replace(/^.*[\\/]/, ''))});`);
			} else if (p.type) pre.push(`form.append(${js(p.name)}, new Blob([${js(p.value)}], { type: ${js(p.type)} }));`);
			else pre.push(`form.append(${js(p.name)}, ${js(p.value)});`);
		}
		if (r.body.parts.some((p) => !p.file && p.type)) pre.unshift('// 주의: 타입을 붙인 글 값은 Blob 으로 넣어야 해서 FormData 가 filename="blob" 을 붙입니다 (curl 은 파일 이름 없이 보냄)');
		if (fs) pre.unshift(`import { readFile } from 'node:fs/promises';`);
		init.push('body: form');
	}
	// curl 은 -L 이 없으면 리다이렉트를 따라가지 않는다 (fetch 기본은 따라감)
	if (!r.follow) init.push(`redirect: "manual"`);
	if (r.timeout) init.push(`signal: AbortSignal.timeout(${Math.round(r.timeout * 1000)})`);
	if (r.body && (r.method === 'GET' || r.method === 'HEAD')) lines.push(`// 주의: fetch는 ${r.method} 요청에 본문을 실을 수 없어 오류가 납니다 (curl -X ${r.method} -d … 는 가능)`);
	if (allHeaders(r).some(([, v]) => /[^\x00-\x7f]/.test(v))) lines.push('// 주의: fetch는 헤더 값의 한글은 오류, é 같은 문자는 Latin-1 바이트로 보내 curl(UTF-8)과 달라집니다 — encodeURIComponent 등으로 인코딩하세요');
	if (r.insecure) lines.push('// -k: Node에서는 NODE_TLS_REJECT_UNAUTHORIZED=0 환경변수로 실행해야 인증서 검사를 끕니다 (권장하지 않음)');
	if (r.proxy) lines.push(`// 프록시 ${r.proxy}: fetch에는 프록시 옵션이 없습니다 (Node는 undici ProxyAgent 사용)`);
	lines.push(...pre);
	lines.push(`const res = await fetch(${js(r.url)}${init.length ? `, {\n  ${ind(init.join(',\n'), 2)}\n}` : ''});`);
	lines.push(r.method === 'HEAD' ? 'console.log(res.status, Object.fromEntries(res.headers));' : 'console.log(res.status, await res.text());');
	return lines.join('\n');
}

const java = (s: string) => JSON.stringify(s);
/** java.net.URI가 받지 않는 문자(공백·`·"·한글 등)를 %XX로 — curl은 그대로 보내지만 서버가 받는 값은 같다 */
function javaUri(url: string): string {
	let seenHash = false;
	return url.replace(/%(?![0-9A-Fa-f]{2})|#|[^A-Za-z0-9\-._~:/?\[\]@!$&'()*+,;=%]/gu, (c) => {
		if (c === '#' && !seenHash) {
			seenHash = true;
			return c;
		}
		return [...new TextEncoder().encode(c)].map((b) => '%' + b.toString(16).toUpperCase().padStart(2, '0')).join('');
	});
}
const JAVA_RESTRICTED = new Set(['host', 'content-length', 'connection', 'expect', 'upgrade']);

export function toJavaHttpClient(r: Req, o: GenOptions): string {
	const imp = new Set(['java.net.URI', 'java.net.http.HttpClient', 'java.net.http.HttpRequest', 'java.net.http.HttpResponse']);
	const L: string[] = [];
	const clientOpts: string[] = [];
	if (r.follow) clientOpts.push('.followRedirects(HttpClient.Redirect.NORMAL)');
	if (r.connectTimeout) {
		imp.add('java.time.Duration');
		clientOpts.push(`.connectTimeout(Duration.ofMillis(${Math.round(r.connectTimeout * 1000)}))`);
	}
	if (r.proxy) {
		imp.add('java.net.ProxySelector');
		imp.add('java.net.InetSocketAddress');
		const u = new URL(/^\w+:\/\//.test(r.proxy) ? r.proxy : 'http://' + r.proxy);
		clientOpts.push(`.proxy(ProxySelector.of(new InetSocketAddress(${java(u.hostname)}, ${u.port || 1080})))`);
	}
	let body = 'HttpRequest.BodyPublishers.noBody()';
	const pre: string[] = [];
	if (r.body?.kind === 'text') {
		if (r.body.file) {
			imp.add('java.nio.file.Path');
			body = `HttpRequest.BodyPublishers.ofFile(Path.of(${java(r.body.file)}))`;
		} else {
			const pj = o.jsonObject && isJson(r) ? prettyJson(r.body.text) : null;
			if (pj) {
				pre.push(`String body = """\n        ${ind(pj.replace(/\\/g, '\\\\').replace(/"""/g, '\\"""'), 8)}\n        """;`);
				body = 'HttpRequest.BodyPublishers.ofString(body)';
			} else body = `HttpRequest.BodyPublishers.ofString(${java(r.body.text)})`;
		}
	} else if (r.body?.kind === 'multipart') {
		// HttpClient에는 multipart가 없어 직접 만든다
		imp.add('java.util.ArrayList');
		imp.add('java.util.List');
		imp.add('java.nio.charset.StandardCharsets');
		imp.add('java.util.UUID');
		pre.push('String boundary = "----" + UUID.randomUUID();', 'List<byte[]> parts = new ArrayList<>();');
		for (const p of r.body.parts) {
			if (p.file) {
				imp.add('java.nio.file.Files');
				imp.add('java.nio.file.Path');
				const fname = p.filename ?? p.value.replace(/^.*[\\/]/, '');
				pre.push(
					`parts.add(("--" + boundary + "\\r\\nContent-Disposition: form-data; name=\\"" + ${java(p.name)} + "\\"; filename=\\"" + ${java(fname)} + "\\"\\r\\nContent-Type: ${p.type ?? curlFileType(p.filename ?? p.value)}\\r\\n\\r\\n").getBytes(StandardCharsets.UTF_8));`,
					`parts.add(Files.readAllBytes(Path.of(${java(p.value)})));`,
					`parts.add("\\r\\n".getBytes(StandardCharsets.UTF_8));`
				);
			} else {
				pre.push(
					`parts.add(("--" + boundary + "\\r\\nContent-Disposition: form-data; name=\\"" + ${java(p.name)} + "\\"\\r\\n${p.type ? `Content-Type: ${p.type}\\r\\n` : ''}\\r\\n" + ${java(p.value)} + "\\r\\n").getBytes(StandardCharsets.UTF_8));`
				);
			}
		}
		pre.push('parts.add(("--" + boundary + "--\\r\\n").getBytes(StandardCharsets.UTF_8));');
		body = 'HttpRequest.BodyPublishers.ofByteArrays(parts)';
	}
	const reqLines = [`HttpRequest request = HttpRequest.newBuilder()`, `        .uri(URI.create(${java(javaUri(r.url))}))`];
	const skipped: string[] = [];
	for (const [k, v] of allHeaders(r)) {
		if (JAVA_RESTRICTED.has(k.toLowerCase())) skipped.push(k);
		else if (k.toLowerCase() === 'accept-encoding') skipped.push(k + ' (HttpClient는 압축을 풀지 않음)');
		else reqLines.push(`        .header(${java(k)}, ${java(v)})`);
	}
	if (r.body?.kind === 'multipart') reqLines.push('        .header("Content-Type", "multipart/form-data; boundary=" + boundary)');
	if (r.timeout) {
		imp.add('java.time.Duration');
		reqLines.push(`        .timeout(Duration.ofMillis(${Math.round(r.timeout * 1000)}))`);
	}
	reqLines.push(
		r.method === 'GET' && !r.body ? '        .GET()' : r.method === 'DELETE' && !r.body ? '        .DELETE()' : `        .method(${java(r.method)}, ${body})`,
		'        .build();'
	);
	L.push(...[...imp].sort().map((x) => `import ${x};`), '');
	if (r.insecure) L.push('// -k: 인증서 검사를 끄려면 모든 인증서를 믿는 SSLContext를 .sslContext()로 넘겨야 합니다 (권장하지 않음)');
	if (skipped.length) L.push(`// HttpClient가 직접 정하는 헤더라 뺐습니다: ${skipped.join(', ')}`);
	L.push(`HttpClient client = HttpClient.newBuilder()${clientOpts.map((x) => '\n        ' + x).join('')}\n        .build();`);
	L.push(...pre);
	L.push(...reqLines);
	L.push('HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());', 'System.out.println(response.statusCode() + " " + response.body());');
	return L.join('\n');
}

export function toSpringRestClient(r: Req, o: GenOptions): string {
	const imp = new Set(['org.springframework.web.client.RestClient', 'org.springframework.http.ResponseEntity']);
	const L: string[] = [];
	const pre: string[] = [];
	const chain: string[] = [];
	// get()·delete()·head()는 본문을 받는 메서드가 없다 → 본문이 있으면 method(...)로
	const shortcut = ['POST', 'PUT', 'PATCH'].includes(r.method) || (!r.body && ['GET', 'DELETE', 'HEAD', 'OPTIONS'].includes(r.method));
	const std = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'TRACE'].includes(r.method);
	const method = shortcut ? `.${r.method.toLowerCase()}()` : std ? `.method(HttpMethod.${r.method})` : `.method(HttpMethod.valueOf(${java(r.method)}))`;
	if (!shortcut) imp.add('org.springframework.http.HttpMethod');
	// 문자열로 넘기면 URI 템플릿으로 다시 조립돼 {·%XX·같은 이름의 쿼리 순서가 바뀔 수 있다 → URI 그대로
	imp.add('java.net.URI');
	chain.push(`.uri(URI.create(${java(javaUri(r.url))}))`);
	let contentType: string | undefined;
	for (const [k, v] of r.headers) {
		if (k.toLowerCase() === 'content-type' && r.body?.kind === 'text') contentType = v;
		else if (k.toLowerCase() === 'content-type' && r.body) continue;
		else chain.push(`.header(${java(k)}, ${java(v)})`);
	}
	if (r.user && !header(r, 'Authorization')) {
		// curl처럼 UTF-8로 (setBasicAuth 기본값은 ISO-8859-1)
		imp.add('java.nio.charset.StandardCharsets');
		chain.push(`.headers(h -> h.setBasicAuth(${java(r.user[0])}, ${java(r.user[1])}, StandardCharsets.UTF_8))`);
	}
	if (contentType) {
		imp.add('org.springframework.http.MediaType');
		chain.push(`.contentType(MediaType.parseMediaType(${java(contentType)}))`);
	}
	if (r.body?.kind === 'text') {
		if (r.body.file) {
			imp.add('org.springframework.core.io.FileSystemResource');
			chain.push(`.body(new FileSystemResource(${java(r.body.file)}))`);
		} else {
			const pj = o.jsonObject && isJson(r) ? prettyJson(r.body.text) : null;
			if (pj) {
				pre.push(`String body = """\n        ${ind(pj.replace(/\\/g, '\\\\').replace(/"""/g, '\\"""'), 8)}\n        """;`);
				if (/[^\x00-\x7f]/.test(pj)) {
					imp.add('java.nio.charset.StandardCharsets');
					chain.push('.body(body.getBytes(StandardCharsets.UTF_8))');
				} else chain.push('.body(body)');
			} else if (/[^\x00-\x7f]/.test(r.body.text)) {
				// String 본문은 Content-Type에 따라 ISO-8859-1로 보내질 수 있어 UTF-8 바이트로 넘긴다
				imp.add('java.nio.charset.StandardCharsets');
				chain.push(`.body(${java(r.body.text)}.getBytes(StandardCharsets.UTF_8))`);
			} else chain.push(`.body(${java(r.body.text)})`);
		}
	} else if (r.body?.kind === 'multipart') {
		// MultipartBodyBuilder는 reactive-streams가 필요해서, MVC 앱에도 있는 MultiValueMap을 쓴다
		imp.add('org.springframework.util.LinkedMultiValueMap');
		imp.add('org.springframework.util.MultiValueMap');
		imp.add('org.springframework.http.MediaType');
		pre.push('MultiValueMap<String, Object> form = new LinkedMultiValueMap<>();');
		r.body.parts.forEach((p, k) => {
			let value: string;
			if (p.file) {
				imp.add('org.springframework.core.io.FileSystemResource');
				value = p.filename
					? `new FileSystemResource(${java(p.value)}) {\n    @Override\n    public String getFilename() {\n        return ${java(p.filename)};\n    }\n}`
					: `new FileSystemResource(${java(p.value)})`;
			} else value = java(p.value);
			// 파일은 Spring이 확장자로 짐작한 타입 대신 curl과 같은 타입을 붙인다
			const type = p.type ?? (p.file ? curlFileType(p.filename ?? p.value) : undefined);
			if (type) {
				imp.add('org.springframework.http.HttpEntity');
				imp.add('org.springframework.http.HttpHeaders');
				pre.push(`HttpHeaders part${k} = new HttpHeaders();`, `part${k}.setContentType(MediaType.parseMediaType(${java(type)}));`);
				value = `new HttpEntity<>(${value}, part${k})`;
			}
			pre.push(`form.add(${java(p.name)}, ${value});`);
		});
		chain.push('.contentType(MediaType.MULTIPART_FORM_DATA)', '.body(form)');
	}
	if (r.follow) {
		// RestClient 기본(JDK HttpClient)은 리다이렉트를 따라가지 않는다
		imp.add('java.net.http.HttpClient');
		imp.add('org.springframework.http.client.JdkClientHttpRequestFactory');
	}
	L.push(...[...imp].sort().map((x) => `import ${x};`), '');
	const notes: string[] = [];
	if (r.insecure) notes.push('// -k: 인증서 검사를 끄려면 requestFactory에 SSL 설정을 따로 해야 합니다 (권장하지 않음)');
	if (r.timeout || r.connectTimeout || r.proxy) notes.push('// 타임아웃·프록시는 RestClient.builder().requestFactory(...)에서 설정합니다');
	L.push(...notes);
	if (r.follow) {
		L.push('RestClient client = RestClient.builder()', '        .requestFactory(new JdkClientHttpRequestFactory(HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NORMAL).build()))', '        .build();', ...pre);
	} else L.push('RestClient client = RestClient.create();', ...pre);
	L.push(`ResponseEntity<String> response = client${method}\n        ${chain.join('\n        ')}\n        .retrieve()\n        .toEntity(String.class);`);
	L.push('System.out.println(response.getStatusCode() + " " + response.getBody());');
	return L.join('\n');
}

const py = (s: string) => JSON.stringify(s);
function pyValue(v: unknown, depth = 0): string {
	const pad = '    '.repeat(depth + 1);
	const end = '    '.repeat(depth);
	if (v === null) return 'None';
	if (v === true) return 'True';
	if (v === false) return 'False';
	if (typeof v === 'number') return JSON.stringify(v);
	if (typeof v === 'string') return py(v);
	if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => pad + pyValue(x, depth + 1)).join(',\n')},\n${end}]` : '[]';
	const e = Object.entries(v as object);
	return e.length ? `{\n${e.map(([k, x]) => `${pad}${py(k)}: ${pyValue(x, depth + 1)}`).join(',\n')},\n${end}}` : '{}';
}

export function toPythonRequests(r: Req, o: GenOptions): string {
	const L = ['import requests', ''];
	if (r.headers.some(([, v]) => /[^\x00-\x7f]/.test(v)))
		L.push('# 주의: requests는 헤더 값을 Latin-1로 보내서 ASCII 밖 문자는 오류가 나거나 curl과 다른 바이트가 됩니다 — 인코딩해서 넣으세요', '');
	const args: string[] = [py(r.url)];
	const h = r.headers.filter(([k]) => !(r.body?.kind === 'multipart' && k.toLowerCase() === 'content-type'));
	let jsonArg: unknown;
	if (o.jsonObject && r.body?.kind === 'text' && !r.body.file && isJson(r)) {
		// json=은 다시 직렬화하므로 공백·\u 이스케이프가 원문과 다를 수 있다 (값은 같다)
		jsonArg = jsonValue(r.body.text) ?? undefined;
	}
	const hs = jsonArg !== undefined ? h.filter(([k, v]) => !(k.toLowerCase() === 'content-type' && /^application\/json\s*$/i.test(v))) : h;
	if (hs.length) {
		L.push(`headers = {\n${hs.map(([k, v]) => `    ${py(k)}: ${py(v)},`).join('\n')}\n}`, '');
		args.push('headers=headers');
	}
	if (r.body?.kind === 'text') {
		if (r.body.file) {
			args.push(`data=open(${py(r.body.file)}, "rb")`);
		} else if (jsonArg !== undefined) {
			L.push(`json_data = ${pyValue(jsonArg)}`, '');
			args.push('json=json_data');
		} else {
			L.push(`data = ${py(r.body.text)}`, '');
			args.push('data=data.encode("utf-8")');
		}
	} else if (r.body?.kind === 'multipart') {
		const files = r.body.parts.map((p) =>
			p.file
				? `    (${py(p.name)}, (${py(p.filename ?? p.value.replace(/^.*[\\/]/, ''))}, open(${py(p.value)}, "rb"), ${py(p.type ?? curlFileType(p.filename ?? p.value))})),`
				: `    (${py(p.name)}, (None, ${py(p.value)}${p.type ? `, ${py(p.type)}` : ''})),`
		);
		L.push(`files = [\n${files.join('\n')}\n]`, '');
		args.push('files=files');
	}
	if (r.user && !header(r, 'Authorization')) {
		// 문자열이면 requests 가 Latin-1 로 바꾸다 한글에서 오류가 난다. curl 처럼 UTF-8 바이트로
		if (/[^\x00-\x7f]/.test(r.user.join(''))) args.push(`auth=(${py(r.user[0])}.encode("utf-8"), ${py(r.user[1])}.encode("utf-8"))`);
		else args.push(`auth=(${py(r.user[0])}, ${py(r.user[1])})`);
	}
	// requests 는 HEAD 말고는 리다이렉트를 따라간다. curl 은 -L 이 있어야 따라간다
	if (!r.follow && r.method !== 'HEAD') args.push('allow_redirects=False');
	else if (r.follow && r.method === 'HEAD') args.push('allow_redirects=True');
	if (r.timeout || r.connectTimeout) args.push(`timeout=${r.connectTimeout && r.timeout ? `(${r.connectTimeout}, ${r.timeout})` : r.timeout ?? r.connectTimeout}`);
	if (r.insecure) args.push('verify=False');
	if (r.proxy) args.push(`proxies={"http": ${py(r.proxy)}, "https": ${py(r.proxy)}}`);
	const m = r.method.toLowerCase();
	const call = ['get', 'post', 'put', 'delete', 'patch', 'head', 'options'].includes(m) ? `requests.${m}(` : `requests.request(${py(r.method)}, `;
	L.push(`response = ${call}${args.length > 2 ? '\n    ' + args.join(',\n    ') + ',\n' : args.join(', ')})`);
	L.push('print(response.status_code, response.text)');
	return L.join('\n');
}

// ── curl로 되돌리기 ──

export function shellQuote(s: string): string {
	if (s === '') return "''";
	if (/^[A-Za-z0-9_\-.,/:=@%+]+$/.test(s)) return s;
	if (/[\x00-\x1f\x7f]/.test(s)) {
		return (
			"$'" +
			s.replace(/[\\'\x00-\x1f\x7f]/g, (c) => {
				const m: Record<string, string> = { '\\': '\\\\', "'": "\\'", '\n': '\\n', '\t': '\\t', '\r': '\\r' };
				return m[c] ?? '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0');
			}) +
			"'"
		);
	}
	return "'" + s.replace(/'/g, "'\\''") + "'";
}

export function toCurl(r: Req): string {
	// URL에 [ ] { } 가 있으면 curl이 글로브 패턴으로 해석하므로 -g
	const a: string[] = [`curl ${/[[\]{}]/.test(r.url) ? '-g ' : ''}${shellQuote(r.url)}`];
	const hasBody = !!r.body;
	// curl은 본문이 있으면 POST, 없으면 GET이 기본
	if (r.method === 'HEAD') {
		if (hasBody) a.push('-X HEAD');
	} else if (r.method !== (hasBody ? 'POST' : 'GET')) a.push(`-X ${r.method}`);
	if (r.method === 'HEAD' && !hasBody) a.push('-I');
	for (const [k, v] of r.headers) {
		if (k.toLowerCase() === 'content-type' && r.body?.kind === 'multipart') continue;
		if (k.toLowerCase() === 'accept-encoding' && r.compressed) continue;
		a.push(`-H ${shellQuote(`${k}: ${v}`)}`);
	}
	if (r.user) a.push(`-u ${shellQuote(r.user.join(':'))}`);
	if (r.body?.kind === 'text') a.push(r.body.file ? `--data-binary ${shellQuote('@' + r.body.file)}` : `--data-raw ${shellQuote(r.body.text)}`);
	else if (r.body?.kind === 'multipart')
		for (const p of r.body.parts)
			a.push(p.file ? `-F ${shellQuote(`${p.name}=@${p.value}${p.type ? `;type=${p.type}` : ''}${p.filename ? `;filename=${p.filename}` : ''}`)}` : `--form-string ${shellQuote(`${p.name}=${p.value}`)}`);
	if (r.follow) a.push('-L');
	if (r.insecure) a.push('-k');
	if (r.compressed) a.push('--compressed');
	if (r.timeout) a.push(`-m ${r.timeout}`);
	if (r.connectTimeout) a.push(`--connect-timeout ${r.connectTimeout}`);
	if (r.proxy) a.push(`-x ${shellQuote(r.proxy)}`);
	return a.join(' \\\n  ');
}

export type Target = 'fetch' | 'java' | 'spring' | 'python' | 'curl';
export const TARGETS: { key: Target; label: string; lang: string }[] = [
	{ key: 'fetch', label: 'fetch (JS)', lang: 'javascript' },
	{ key: 'java', label: 'Java HttpClient', lang: 'java' },
	{ key: 'spring', label: 'Spring RestClient', lang: 'java' },
	{ key: 'python', label: 'Python requests', lang: 'python' },
	{ key: 'curl', label: 'curl', lang: 'bash' }
];

export function generate(r: Req, t: Target, o: GenOptions): string {
	switch (t) {
		case 'fetch':
			return toFetch(r, o);
		case 'java':
			return toJavaHttpClient(r, o);
		case 'spring':
			return toSpringRestClient(r, o);
		case 'python':
			return toPythonRequests(r, o);
		case 'curl':
			return toCurl(r);
	}
}
