// curl -v 출력 → 요청·응답 교환(리다이렉트 한 번이 교환 하나) 흐름과 진단.
// 교환마다 연결(새 연결·재사용·프록시 터널)·TLS 요약·요청 줄·헤더·상태·Location 을 모으고,
// 리다이렉트 고리, 쿠키를 저장하지 않아 생기는 로그인 고리, 다른 호스트로 넘어가며 빠진 Authorization,
// POST→GET 전환, HTTPS→HTTP, 프록시, HTTP 오류, curl 오류 코드를 짚는다. TLS 실패는 tlslog.ts 의 진단을 그대로 쓴다.
import * as T from './tlslog';
import { stripAnsi } from './utils.js';

export type LineKind = 'conn' | 'tls' | 'proxy' | 'req' | 'resp' | 'body' | 'info' | 'error' | 'progress' | 'command';
export type Line = { n: number; text: string; kind?: LineKind; ex?: number; key?: boolean };

export type Conn = {
	kind: 'new' | 'reused';
	host?: string;
	port?: number;
	ip?: string;
	/** curl 이 붙인 연결 번호 (#0) */
	no?: number;
	tls?: { protocol?: string; cipher?: string; alpn?: string; subject?: string; issuer?: string; expire?: string; verify?: 'ok' | 'skipped' | 'fail'; verifyNote?: string };
	proxy?: { host: string; port?: number; env?: string; tunnel?: string; status?: number; reason?: string; line?: number };
};

export type Exchange = {
	idx: number;
	method: string;
	url: string;
	scheme: string;
	host: string;
	port: number;
	path: string;
	httpVersion?: string;
	conn?: Conn;
	reqLine?: number;
	reqHeaders: [string, string][];
	status?: number;
	reason?: string;
	respLine?: number;
	respHeaders: [string, string][];
	location?: string;
	/** curl 이 따라간 다음 URL (Issue another request) */
	next?: string;
	switchedToGet?: boolean;
	cookiesAdded: string[];
	body: string[];
	lines: number[];
};

export type Cmd = {
	raw: string;
	url?: string;
	follow: boolean;
	trusted: boolean;
	maxRedirs?: number;
	method?: string;
	data: boolean;
	headers: [string, string][];
	cookieEngine: boolean;
	proxy?: string;
	insecure: boolean;
	fail: boolean;
	head: boolean;
	http1: boolean;
	maxTime?: number;
	connectTimeout?: number;
	user: boolean;
	post30x: number[];
};

export type Finding = {
	level: 'error' | 'warning' | 'info' | 'success';
	title: string;
	facts: string[];
	causes: string[];
	checks: { label: string; cmd: string }[];
	lines: number[];
	/** 관련 교환 번호 (0부터) */
	ex?: number;
};

export type Analysis = {
	lines: Line[];
	command?: Cmd;
	exchanges: Exchange[];
	/** 교환이 되기 전에 끝난 연결 시도 (DNS·연결 거부·TLS 실패) */
	pending?: { conn?: Conn; url?: string; lines: number[] };
	curlError?: { code: number; msg: string; line: number };
	maxRedirsHit?: number;
	tls?: T.Analysis;
	outcome: 'success' | 'http-error' | 'redirect' | 'fail' | 'stopped';
	findings: Finding[];
};

// eslint-disable-next-line no-control-regex
const CTRL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
const TIME = /--:--:--|\d+:\d\d:\d\d/;
/** 진행 표시 앞부분: 숫자·공백·단위·시간만 */
const PROGRESS = /^(\s*\d+\s+[\d.]+[kMGT]?\s+\d+\s+[\d.]+[kMGT]?\s[\s\d.kMGT:-]*)(.*)$/;

export const TLS_CODES = new Set([35, 51, 53, 54, 58, 59, 60, 64, 66, 77, 80, 82, 83, 90, 91, 98]);

/** 명령 줄 낱말: '...', "...", $'...' 를 푼다 */
function words(s: string): string[] {
	const out: string[] = [];
	const re = /\$'((?:[^'\\]|\\.)*)'|'([^']*)'|"((?:[^"\\]|\\.)*)"|(\\\s)|(\S+)/g;
	let cur = '';
	let has = false;
	let last = 0;
	for (const m of s.matchAll(re)) {
		const gap = s.slice(last, m.index);
		if (/\s/.test(gap) && has) { out.push(cur); cur = ''; has = false; }
		cur += m[1] ?? m[2] ?? (m[3] !== undefined ? m[3].replace(/\\(.)/g, '$1') : undefined) ?? (m[4] ? ' ' : m[5]);
		has = true;
		last = m.index + m[0].length;
	}
	if (has) out.push(cur);
	return out;
}

export function parseCommand(raw: string): Cmd | undefined {
	const toks = words(raw.replace(/\\\n/g, ' '));
	const i0 = toks.findIndex((t) => /(^|\/)curl(\.exe)?$/.test(t));
	if (i0 < 0) return undefined;
	const c: Cmd = { raw, follow: false, trusted: false, data: false, headers: [], cookieEngine: false, insecure: false, fail: false, head: false, http1: false, user: false, post30x: [] };
	const withArg = new Set(['-H', '--header', '-d', '--data', '--data-raw', '--data-binary', '--data-urlencode', '--json', '-F', '--form', '-X', '--request', '-b', '--cookie', '-c', '--cookie-jar', '-x', '--proxy', '-u', '--user', '-o', '--output', '-A', '--user-agent', '-e', '--referer', '--cacert', '--capath', '--cert', '--key', '--resolve', '--connect-to', '-m', '--max-time', '--connect-timeout', '--max-redirs', '-w', '--write-out', '--retry', '-T', '--upload-file', '--interface', '--tls-max', '--ciphers', '--proxy-user', '-U', '--noproxy', '-E', '-K', '--config', '-r', '--range', '-z', '--limit-rate', '-C', '--trace', '--trace-ascii', '--stderr']);
	const flag = (f: string, v?: string) => {
		switch (f) {
			case 'L': case '--location': c.follow = true; break;
			case '--location-trusted': c.follow = true; c.trusted = true; break;
			case 'k': case '--insecure': c.insecure = true; break;
			case 'f': case '--fail': case '--fail-with-body': c.fail = true; break;
			case 'I': case '--head': c.head = true; break;
			case '--http1.1': case '--http1.0': case '0': c.http1 = true; break;
			case '--post301': c.post30x.push(301); break;
			case '--post302': c.post30x.push(302); break;
			case '--post303': c.post30x.push(303); break;
			case 'H': case '--header': if (v) { const m = /^([^:]+):\s*(.*)$/.exec(v); if (m) c.headers.push([m[1].trim(), m[2]]); } break;
			case 'd': case '--data': case '--data-raw': case '--data-binary': case '--data-urlencode': case '--json': case 'F': case '--form': case 'T': case '--upload-file': c.data = true; break;
			case 'X': case '--request': c.method = v; break;
			case 'b': case '--cookie': case 'c': case '--cookie-jar': c.cookieEngine = true; break;
			case 'x': case '--proxy': c.proxy = v; break;
			case 'u': case '--user': c.user = true; break;
			case 'm': case '--max-time': c.maxTime = Number(v); break;
			case '--connect-timeout': c.connectTimeout = Number(v); break;
			case '--max-redirs': c.maxRedirs = Number(v); break;
		}
	};
	for (let i = i0 + 1; i < toks.length; i++) {
		const t = toks[i];
		if (t.startsWith('--')) {
			const eq = t.indexOf('=');
			const name = eq > 0 ? t.slice(0, eq) : t;
			if (withArg.has(name)) { flag(name, eq > 0 ? t.slice(eq + 1) : toks[++i]); } else flag(name);
		} else if (/^-[a-zA-Z0-9#:]+$/.test(t)) {
			// 묶음: -sSLv, -XPOST, -HAccept:x
			for (let j = 1; j < t.length; j++) {
				const ch = t[j];
				if (withArg.has('-' + ch)) { const rest = t.slice(j + 1); flag(ch === 'H' ? 'H' : ch, rest || toks[++i]); break; }
				flag(ch);
			}
		} else if (!c.url && /^(https?:\/\/|[\w.-]+\.[a-z]{2,}|localhost)/i.test(t)) c.url = /^https?:\/\//i.test(t) ? t : 'http://' + t;
	}
	return c;
}

function splitUrl(u: string): { scheme: string; host: string; port: number; path: string } {
	const m = /^(\w+):\/\/(?:[^@/]+@)?(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?([^#]*)/.exec(u);
	if (!m) return { scheme: 'http', host: u, port: 80, path: '/' };
	const scheme = m[1].toLowerCase();
	return { scheme, host: m[2].replace(/^\[|\]$/g, '').toLowerCase(), port: m[3] ? Number(m[3]) : scheme === 'https' ? 443 : 80, path: m[4] || '/' };
}
const origin = (e: { scheme: string; host: string; port: number }) => `${e.scheme}://${e.host}${(e.scheme === 'https' && e.port === 443) || (e.scheme === 'http' && e.port === 80) ? '' : ':' + e.port}`;
export const exUrl = (e: Exchange) => origin(e) + e.path;
const hdr = (h: [string, string][], name: string) => h.find(([k]) => k.toLowerCase() === name)?.[1];
const hdrs = (h: [string, string][], name: string) => h.filter(([k]) => k.toLowerCase() === name).map(([, v]) => v);
function resolveUrl(loc: string, base: string): string {
	try { return new URL(loc, base).href; } catch { return loc; }
}

/** 여러 번 실행한 출력은 명령 줄마다 나눈다 */
export function splitRuns(text: string): string[] {
	const lines = stripAnsi(text).replace(/\r\n?/g, '\n').split('\n');
	const runs: string[][] = [];
	let cur: string[] = [];
	for (const l of lines) {
		if (/^(?:\S*[$#%❯»]\s+)?(?:\w+=\S+\s+)*(?:env\s+(?:\w+=\S+\s+)*)?(?:\S*\/)?curl(?:\.exe)?\s+(?:-|['"]?https?:|['"]?[\w-]+(?:\.[\w-]+)+)/.test(l) && /^\S*[$#%❯»]\s|^curl\s|^env\s/.test(l) && cur.some((x) => /^[*<>]|^curl: \(/.test(x))) {
			runs.push(cur);
			cur = [];
		}
		cur.push(l);
	}
	if (cur.some((l) => l.trim())) runs.push(cur);
	return runs.map((r) => r.join('\n').replace(/\n+$/, ''));
}

export function isCurlVerbose(text: string): boolean {
	return /^[\d.kMG\s:-]*\* +(?:Trying|Connected to|Host .* was resolved|Could not resolve)|^> [A-Z]+ \S+ HTTP\/|^curl: \(\d+\)/m.test(text.replace(/\r/g, ''));
}

export function analyze(text: string): Analysis {
	const raw = stripAnsi(text).replace(/\r\n?/g, '\n').split('\n');
	while (raw.length && !raw[raw.length - 1].trim()) raw.pop();
	const lines: Line[] = raw.map((t, i) => {
		let s = t.replace(CTRL, '');
		let kind: LineKind | undefined;
		if (/^\s*% Total\s+% Received|^\s+Dload\s+Upload/.test(s)) kind = 'progress';
		else {
			const pm = PROGRESS.exec(s);
			if (pm && TIME.test(pm[1])) {
				if (!pm[2].trim()) kind = 'progress';
				else s = pm[2];
			}
		}
		return { n: i + 1, text: s, kind };
	});
	let command: Cmd | undefined;
	for (const l of lines.slice(0, 5)) {
		const m = /^(?:\S*[$#%❯»]\s*)?((?:\w+=\S+\s+)*(?:env\s+(?:\w+=\S+\s+)*)?(?:\S*\/)?curl(?:\.exe)?\s.*)$/.exec(l.text);
		if (m && !/^[*<>]/.test(l.text)) { command = parseCommand(m[1]); if (command) { l.kind = 'command'; break; } }
	}
	const a: Analysis = { lines, command, exchanges: [], outcome: 'success', findings: [] };

	// 다음 교환에 붙을 연결 정보 (요청 줄이 나오기 전까지 모은다)
	let conn: Conn | undefined;
	let pendLines: number[] = [];
	let nextUrl = command?.url;
	let switched = false;
	let cur: Exchange | undefined;
	/** CONNECT 요청·응답 중인가 */
	let inConnect = false;
	let afterError = false;
	const newConn = (): Conn => (conn ??= { kind: 'new' });
	const take = (ln: Line, kind: LineKind, key = false) => {
		ln.kind = kind;
		if (key) ln.key = true;
		pendLines.push(ln.n);
	};
	const attach = (ln: Line, kind: LineKind, key = false) => {
		ln.kind = kind;
		if (key) ln.key = true;
		if (cur) { ln.ex = cur.idx; cur.lines.push(ln.n); }
	};

	for (const ln of lines) {
		const t = ln.text;
		if (ln.kind === 'progress' || ln.kind === 'command') continue;
		let m: RegExpExecArray | null;
		if (afterError && !/^[*<>{}]/.test(t)) { ln.kind = 'error'; continue; }
		if ((m = /^curl: \((\d+)\) (.*)$/.exec(t))) {
			a.curlError = { code: Number(m[1]), msg: m[2].trim(), line: ln.n };
			ln.kind = 'error';
			ln.key = true;
			if (cur && !conn && !pendLines.length) { ln.ex = cur.idx; cur.lines.push(ln.n); } else pendLines.push(ln.n);
			afterError = true;
			continue;
		}
		let glued: string | undefined;
		m = null;
		if (!m && (m = /^([A-Z]+) (\S+) (HTTP\/[\d.]+)$/.exec(t))) {
			const prev = lines[ln.n - 2];
			const pm = prev && /^> (.+)$/.exec(prev.text);
			if (pm && !/^[^:\s]+:/.test(pm[1]) && !/^[A-Z]+ \S+ HTTP\//.test(pm[1])) { glued = pm[1]; prev.kind = 'body'; if (cur) { const i = cur.lines.indexOf(prev.n); if (i >= 0) cur.lines.splice(i, 1); const b = cur.body.indexOf(pm[1]); if (b >= 0) cur.body.splice(b, 1); } }
			else m = null;
		}
		if (m || (m = /^> ([A-Z]+) (\S+) (HTTP\/[\d.]+)$/.exec(t))) {
			if (m[1] === 'CONNECT') { inConnect = true; take(ln, 'proxy', true); continue; }
			inConnect = false;
			const url = /^https?:\/\//.test(m[2]) ? m[2] : nextUrl && /^https?:\/\//.test(nextUrl) ? origin(splitUrl(nextUrl)) + m[2] : `http://?${m[2]}`;
			const u = splitUrl(url);
			// 명령 줄 없이 요청 줄만 있으면 호스트는 Host 헤더에서, 경로는 요청 줄 그대로
			if (url.startsWith('http://?')) u.path = m[2];
			const ex: Exchange = { idx: a.exchanges.length, method: m[1], url, ...u, httpVersion: m[3].replace('HTTP/', ''), conn, reqLine: ln.n, reqHeaders: [], respHeaders: [], cookiesAdded: [], body: [], lines: [...pendLines], switchedToGet: switched || undefined };
			// 요청 줄의 Host 가 URL 과 다를 수 있다 (--connect-to 등) → Host 헤더로 바로잡는다
			for (const n of pendLines) lines[n - 1].ex = ex.idx;
			a.exchanges.push(ex);
			if (glued) { ex.body.push(glued); lines[ln.n - 2].ex = ex.idx; ex.lines.push(ln.n - 1); }
			cur = ex;
			conn = undefined;
			pendLines = [];
			switched = false;
			attach(ln, 'req', true);
			continue;
		}
		if ((m = /^> ([^:]+):\s?(.*)$/.exec(t))) {
			if (inConnect) { take(ln, 'proxy'); continue; }
			if (cur) {
				cur.reqHeaders.push([m[1], m[2]]);
				if (m[1].toLowerCase() === 'host' && cur.url.startsWith('http://?')) { cur.host = m[2].replace(/:\d+$/, ''); cur.url = `http://${m[2]}${cur.path}`; }
				attach(ln, 'req', /^(authorization|cookie|content-type|content-length)$/i.test(m[1]));
			}
			continue;
		}
		if (/^> ?$/.test(t)) { if (inConnect) take(ln, 'proxy'); else attach(ln, 'req'); continue; }
		if ((m = /^< (HTTP\/[\d.]+) (\d{3})\s*(.*)$/.exec(t))) {
			if (inConnect) {
				const c = newConn();
				c.proxy = { ...(c.proxy ?? { host: '?' }), status: Number(m[2]), reason: m[3].trim(), line: ln.n };
				take(ln, 'proxy', true);
				continue;
			}
			if (cur) {
				// 100 Continue 는 건너뛴다
				if (m[2] === '100') { attach(ln, 'resp'); continue; }
				cur.status = Number(m[2]);
				cur.reason = m[3].trim() || undefined;
				cur.httpVersion = m[1].replace('HTTP/', '');
				cur.respLine = ln.n;
				attach(ln, 'resp', true);
			}
			continue;
		}
		if ((m = /^< ([^:]+):\s?(.*)$/.exec(t))) {
			if (inConnect) { take(ln, 'proxy'); continue; }
			if (cur) {
				cur.respHeaders.push([m[1], m[2]]);
				if (m[1].toLowerCase() === 'location') cur.location = m[2].trim();
				attach(ln, 'resp', /^(location|set-cookie|www-authenticate|retry-after|allow|strict-transport-security|proxy-authenticate)$/i.test(m[1]));
			}
			continue;
		}
		if (/^< ?$/.test(t)) { if (inConnect) { take(ln, 'proxy'); inConnect = false; } else attach(ln, 'resp'); continue; }
		if (/^[{}] \[[\d.]+ ?\w* ?bytes? data\]$/i.test(t)) { ln.kind = 'tls'; continue; }
		if (t.startsWith('*')) {
			const s = t.replace(/^\*\s*/, '');
			if ((m = /Issue another request to this URL: '([^']*)'/.exec(s))) {
				if (cur) { cur.next = m[1]; attach(ln, 'info', true); }
				nextUrl = m[1];
				continue;
			}
			if (/^Switch (?:from POST )?to GET/i.test(s)) { switched = true; take(ln, 'info', true); continue; }
			if ((m = /^Maximum \((\d+)\) redirects followed/.exec(s))) { a.maxRedirsHit = Number(m[1]); if (cur) attach(ln, 'info', true); else take(ln, 'info', true); continue; }
			if ((m = /^(?:Added|Replaced) cookie (\S+?)="?([^"\s]*)"? for domain/.exec(s))) { if (cur) { cur.cookiesAdded.push(m[1]); attach(ln, 'info', true); } continue; }
			if ((m = /^Uses proxy env variable (\w+) == '([^']*)'/.exec(s))) {
				const c = newConn();
				if (!/no_proxy/i.test(m[1])) c.proxy = { ...(c.proxy ?? { host: '?' }), env: `${m[1]}=${m[2]}` };
				take(ln, 'proxy', !/no_proxy/i.test(m[1]));
				continue;
			}
			if ((m = /^Establish HTTP proxy tunnel to (\S+)/.exec(s))) {
				const c = newConn();
				// 프록시에 연결한 줄(Connected to 프록시)이 터널 줄보다 먼저 나온 경우: 그 정보는 프록시 것이다
				const p = c.proxy ?? { host: '?' };
				if (p.host === '?' && c.host) { p.host = c.host; p.port = c.port; c.host = undefined; c.port = undefined; }
				c.proxy = { ...p, tunnel: m[1] };
				const tm = /^\[?([^\]]+?)\]?:(\d+)$/.exec(m[1]);
				if (tm) { c.host = tm[1]; c.port = Number(tm[2]); }
				take(ln, 'proxy', true);
				continue;
			}
			if (/^(?:CONNECT tunnel failed|Proxy CONNECT aborted|Received HTTP code \d+ from proxy after CONNECT)/.test(s)) { take(ln, 'proxy', true); continue; }
			if (/^(?:CONNECT (?:phase completed|tunnel)|Proxy replied|allocate connect buffer|Proxy auth)/.test(s)) { take(ln, 'proxy'); continue; }
			// 연결 (DNS·TCP)
			if ((m = /^Host (\S+?):(\d+) was resolved/.exec(s))) { const c = newConn(); c.host ??= m[1]; c.port ??= Number(m[2]); take(ln, 'conn'); continue; }
			if (/^IPv[46]: |^TCP_NODELAY|^Connecting to (?:hostname|port)|^Hostname .* was found in DNS cache|^Added .* to DNS cache|^RESOLVE /.test(s)) { newConn(); take(ln, 'conn'); continue; }
			if ((m = /^Trying (\S+?)(?::(\d+))?\.\.\./.exec(s))) { newConn(); take(ln, 'conn'); continue; }
			if ((m = /^Connected to (\S+) \(([^)]*)\) port (\d+)(?: \(#(\d+)\))?/.exec(s))) {
				const c = newConn();
				// 프록시를 거치면 curl 은 프록시에 연결했다고 쓴다
				if (c.proxy?.tunnel || (c.proxy && c.proxy.host === '?')) { c.proxy = { ...c.proxy, host: m[1], port: Number(m[3]) }; c.ip ??= m[2]; }
				else if (c.kind !== 'reused') { c.host = m[1]; c.ip = m[2]; c.port = Number(m[3]); }
				if (m[4]) c.no = Number(m[4]);
				take(ln, 'conn', c.kind !== 'reused');
				continue;
			}
			if ((m = /^Re-using existing (?:\w+: )?connection!?(?: \(#(\d+)\))? with (?:host|proxy) (\S+)/.exec(s)) || (m = /^Reusing existing (?:\w+: )?connection #?(\d+)? ?with host (\S+)/.exec(s))) {
				conn = { kind: 'reused', host: m[2], no: m[1] ? Number(m[1]) : undefined };
				take(ln, 'conn', true);
				continue;
			}
			if (/^Found bundle for host|^Server doesn't support multi-use|^Mark bundle|^Hostname .* was found|^Connection cache|^Using Stream ID|^Connection state changed|^Copying HTTP\/2|^Multiplexed connection found/.test(s)) { if (cur && !conn && !pendLines.length && !/Found bundle|Hostname/.test(s)) attach(ln, 'info'); else take(ln, 'conn'); continue; }
			if ((m = /^Connection #(\d+) to host (\S+) left intact/.exec(s)) || /^Closing connection|^closing connection|^shutting down connection/.test(s)) { if (cur) attach(ln, 'info'); else take(ln, 'info'); continue; }
			if (/^(?:Immediate connect fail|connect to .* failed|Failed to connect|Could not resolve|Connection timed out|Operation timed out|Resolving timed out|After \d+ms connect time|Recv failure|Send failure|Empty reply|OpenSSL SSL_|HTTP\/2 stream \d+ was not closed|The requested URL returned error|Connection died|transfer closed|Received HTTP\/0\.9)/i.test(s)) {
				ln.key = true;
				if (cur && !conn && !pendLines.length) attach(ln, 'error', true); else take(ln, 'error', true);
				continue;
			}
			// TLS
			const c0 = conn;
			const tlsTarget = () => (c0 ?? newConn());
			if ((m = /^SSL connection using (\S+) \/ (\S+)/.exec(s))) { const c = tlsTarget(); c.tls = { ...c.tls, protocol: m[1], cipher: m[2] }; take(ln, 'tls', true); continue; }
			if ((m = /^ALPN(?:, server accepted to use|: server accepted) (\S+)/.exec(s))) { const c = tlsTarget(); c.tls = { ...c.tls, alpn: m[1] }; take(ln, 'tls'); continue; }
			if (/^ALPN(?:, server did not agree| server did not agree)/.test(s)) { take(ln, 'tls'); continue; }
			if ((m = /^\s*subject: (.*)$/.exec(s))) { const c = tlsTarget(); c.tls = { ...c.tls, subject: m[1] }; take(ln, 'tls'); continue; }
			if ((m = /^\s*issuer: (.*)$/.exec(s))) { const c = tlsTarget(); c.tls = { ...c.tls, issuer: m[1] }; take(ln, 'tls'); continue; }
			if ((m = /^\s*expire date: (.*)$/.exec(s))) { const c = tlsTarget(); c.tls = { ...c.tls, expire: m[1] }; take(ln, 'tls'); continue; }
			if (/^\s*SSL certificate verify ok/.test(s)) { const c = tlsTarget(); c.tls = { ...c.tls, verify: 'ok' }; take(ln, 'tls'); continue; }
			if ((m = /^\s*SSL certificate verify result: (.*), continuing anyway/.exec(s))) { const c = tlsTarget(); c.tls = { ...c.tls, verify: 'skipped', verifyNote: m[1] }; take(ln, 'tls', true); continue; }
			if (/^\s*SSL certificate problem|^SSL: no alternative|^TLS connect error|^OpenSSL\/|^error:|^SSL_connect|^LibreSSL|^schannel:|^SecureTransport|^SSL peer|^SSL: certificate subject name/.test(s)) { take(ln, 'tls', true); continue; }
			if (/^(?:TLSv[\d.]+|SSLv3|\(\d+\)) \((?:IN|OUT)\)|^ALPN|^\s*CAfile|^\s*CApath|^successfully set certificate|^Server certificate|^\s*start date|^\s*subjectAltName|^\s*Certificate level|^old SSL session|^SSL re-using session|^TLS handshake|^ (?:subject|issuer)|^using HTTP|^Using HTTP|^\[HTTP\/2\]|^h2 \[|^HTTP\/2 found|^Connected to .* port|^Server auth using|^Request completely sent|^We are completely uploaded|^upload completely sent|^Ignoring the response-body|^Clear auth|^Excess found|^abort upload|^Mark bundle/.test(s) || /^\(\d+\)/.test(s)) {
				const kind: LineKind = /^(?:TLSv|SSLv|\(\d+\)|\s*CA|successfully set|Server certificate|\s*start date|\s*subjectAltName|\s*Certificate level|old SSL|SSL re-using|TLS handshake| (?:subject|issuer))/.test(s) ? 'tls' : 'info';
				const key = /^Clear auth|^\[HTTP\/2\] \[\d+\] \[authorization/.test(s);
				if (kind === 'info' && cur && !conn && !pendLines.length) attach(ln, 'info', key);
				else if (kind === 'info' && cur && /^(?:Ignoring the response|Excess|abort upload)/.test(s)) attach(ln, 'info', key);
				else take(ln, kind, key);
				continue;
			}
			if (cur && !conn && !pendLines.length) attach(ln, 'info'); else take(ln, 'info');
			continue;
		}
		// 본문 (stdout): 마지막 교환에 붙인다
		if (/^More details here: https:\/\/curl\.se|^curl failed to verify|^establish a secure connection|^how to fix it/.test(t)) { ln.kind = 'error'; continue; }
		if (cur && t.trim()) { cur.body.push(t); attach(ln, 'body'); }
		else if (t.trim()) ln.kind = 'body';
	}
	if (pendLines.length || conn) a.pending = { conn, url: nextUrl, lines: pendLines };

	// TLS 실패나 연결 실패는 tlslog 로 따로 분석한다 (실패한 시도 부분만)
	const code = a.curlError?.code;
	const tlsFail = code !== undefined && (TLS_CODES.has(code) || code === 6 || code === 7);
	const anyTlsProblem = lines.some((l) => /SSL certificate problem|SSL: no alternative|SSL certificate verify result/.test(l.text));
	if (tlsFail || anyTlsProblem) {
		const from = a.pending?.lines[0] ?? 1;
		const head = command ? `$ ${command.raw}\n` : '';
		const seg = lines.slice(from - 1).map((l) => l.text).join('\n');
		try { a.tls = T.analyze(head + seg); } catch { /* 무시 */ }
	}
	finalize(a);
	a.findings = diagnose(a);
	return a;
}

function finalize(a: Analysis) {
	const last = a.exchanges[a.exchanges.length - 1];
	if (a.curlError) {
		a.outcome = a.curlError.code === 22 ? 'http-error' : a.curlError.code === 47 ? 'redirect' : 'fail';
		if (a.curlError.code === 22 && last && !last.status) { const m = /error: (\d{3})/.exec(a.curlError.msg); if (m) last.status = Number(m[1]); }
	} else if (!last) a.outcome = 'stopped';
	else if (!last.status) a.outcome = 'stopped';
	else if (last.status >= 400) a.outcome = 'http-error';
	else if (last.status >= 300 && last.status < 400 && last.location) a.outcome = 'redirect';
	else a.outcome = 'success';
}

const STATUS_TEXT: Record<number, string> = {
	200: 'OK', 201: 'Created', 204: 'No Content', 206: 'Partial Content', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect',
	400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 407: 'Proxy Authentication Required', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 411: 'Length Required', 412: 'Precondition Failed', 413: 'Content Too Large', 414: 'URI Too Long', 415: 'Unsupported Media Type', 416: 'Range Not Satisfiable', 421: 'Misdirected Request', 422: 'Unprocessable Content', 425: 'Too Early', 426: 'Upgrade Required', 428: 'Precondition Required', 429: 'Too Many Requests', 431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons',
	494: 'Request Header Too Large (nginx)', 495: 'SSL Certificate Error (nginx)', 496: 'SSL Certificate Required (nginx)', 497: 'HTTP Request Sent to HTTPS Port (nginx)', 499: 'Client Closed Request (nginx)',
	500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout', 505: 'HTTP Version Not Supported', 520: 'Unknown Error (Cloudflare)', 521: 'Web Server Is Down (Cloudflare)', 522: 'Connection Timed Out (Cloudflare)', 523: 'Origin Is Unreachable (Cloudflare)', 524: 'A Timeout Occurred (Cloudflare)', 525: 'SSL Handshake Failed (Cloudflare)', 526: 'Invalid SSL Certificate (Cloudflare)'
};
export const statusText = (s: number, reason?: string) => reason || STATUS_TEXT[s] || '';

/** 상태 코드별 원인 (가능성 높은 순) */
const STATUS_CAUSES: Record<number, string[]> = {
	400: ['요청 본문·쿼리 형식이 서버 기대와 다름 (JSON 문법, 필수 필드 누락)', 'Content-Type 이 본문과 맞지 않음 (-d 는 기본 application/x-www-form-urlencoded)', '헤더 값이 잘못됨 (Host, 너무 긴 쿠키)'],
	401: ['인증 정보를 보내지 않음 (Authorization 헤더·쿠키 없음)', '토큰이 만료되었거나 서명이 맞지 않음', '인증 방식이 다름 (WWW-Authenticate 헤더가 요구하는 방식 확인)'],
	403: ['인증은 됐지만 권한이 없음 (역할·범위)', 'IP·국가 허용 목록, WAF 규칙에 걸림', 'CSRF 토큰·Origin 검사 실패 (브라우저 밖에서 POST)', '웹 서버의 파일 권한·디렉터리 목록 금지 (nginx 정적 파일)'],
	404: ['경로 오타·대소문자 (서버는 대소문자를 구분할 수 있음)', '리버스 프록시의 경로 접두사(location /api/ 와 proxy_pass 끝 /)가 맞지 않음', '다른 가상 호스트로 감 (Host·SNI 가 다름)', 'API 버전 경로가 다름 (/v1 ↔ /v2)'],
	405: ['그 경로가 이 메서드를 받지 않음 (Allow 헤더 확인)', '-d 를 써서 POST 가 됨 (GET 이 필요하면 -G)', '정적 파일 경로에 POST'],
	407: ['프록시가 인증을 요구함 → --proxy-user 사용자:비밀번호', '환경 변수 프록시 설정이 이 대상에도 적용됨 (no_proxy 확인)'],
	408: ['요청을 보내는 데 너무 오래 걸림 (느린 업로드)', '연결을 열어 두고 요청을 보내지 않음'],
	413: ['본문이 서버 허용 크기를 넘음 (nginx client_max_body_size 기본 1m, 프록시·WAF 의 제한)'],
	414: ['URL(쿼리)이 너무 김 → 본문(POST)으로 보내기'],
	415: ['Content-Type 이 서버가 받는 형식이 아님 → -H "Content-Type: application/json"', '-d 로 JSON 을 보내면 기본 Content-Type 이 form 임 (--json 은 자동 지정)'],
	421: ['HTTP/2 연결 재사용 때 다른 호스트로 보냄 (인증서가 여러 이름을 덮을 때) → --http1.1 로 확인'],
	422: ['형식은 맞지만 값 검증 실패 (응답 본문에 필드별 오류가 있는지)'],
	429: ['요청이 너무 잦아 속도 제한에 걸림 (Retry-After 만큼 기다리기)', '같은 IP 에서 여러 클라이언트가 요청'],
	431: ['헤더가 너무 큼 (쿠키 누적, 긴 토큰)'],
	494: ['헤더가 너무 큼 (nginx large_client_header_buffers)'],
	495: ['클라이언트 인증서 검증 실패 (nginx)'],
	496: ['클라이언트 인증서를 보내지 않음 (nginx ssl_verify_client on) → --cert --key'],
	497: ['HTTPS 포트에 평문 HTTP 로 요청함 → https:// 로'],
	500: ['서버 코드 예외 (서버 로그의 스택 트레이스 확인)', '서버가 예상하지 못한 입력 (본문 형식·빈 값)'],
	501: ['서버가 이 메서드를 구현하지 않음'],
	502: ['게이트웨이(nginx·로드밸런서) 뒤의 앱 서버가 꺼져 있거나 다른 포트에서 듣고 있음', '앱 서버가 응답 도중 연결을 끊음 (프로세스 죽음, 메모리 부족)', '업스트림 주소·DNS 설정 오류 (proxy_pass, 서비스 이름)', '업스트림이 HTTPS 인데 HTTP 로 연결 (또는 반대)'],
	503: ['서버가 과부하·점검 중 (Retry-After 확인)', '로드밸런서 뒤에 건강한 서버가 하나도 없음', '속도 제한(limit_req)에 걸림'],
	504: ['게이트웨이 뒤의 앱이 제한 시간 안에 응답하지 않음 (느린 쿼리, 교착)', 'nginx proxy_read_timeout(기본 60초)·로드밸런서 유휴 제한이 처리 시간보다 짧음', '업스트림까지 네트워크가 막혀 연결이 끝나지 않음 (방화벽)'],
	520: ['오리진 서버가 비어 있거나 예상하지 못한 응답을 줌'], 521: ['오리진 웹 서버가 꺼져 있거나 Cloudflare IP 를 막음'], 522: ['Cloudflare 가 오리진에 TCP 연결하지 못함'], 524: ['오리진이 100초 안에 응답하지 않음'], 525: ['Cloudflare ↔ 오리진 TLS 핸드셰이크 실패'], 526: ['오리진 인증서가 유효하지 않음 (Full strict)']
};

const shq = (s: string) => (/^[\w./:@%+=,-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

export function diagnose(a: Analysis): Finding[] {
	const out: Finding[] = [];
	const ex = a.exchanges;
	const last = ex[ex.length - 1];
	const cmd = a.command;
	const firstUrl = ex[0] ? exUrl(ex[0]) : (cmd?.url ?? 'URL');
	const err = a.curlError;
	const redirects = ex.filter((e) => e.status && e.status >= 300 && e.status < 400 && e.location);
	const curlWith = (add: string, url = firstUrl) => {
		if (!cmd) return `curl -v ${add} ${shq(url)}`;
		const toks = words(cmd.raw);
		const i = toks.findIndex((t) => /(^|\/)curl(\.exe)?$/.test(t));
		const rest = toks.slice(i + 1).map(shq).join(' ');
		return `curl ${add} ${rest}`.replace(/\s+/g, ' ').trim();
	};

	// ---- curl 오류
	if (err) {
		const L = [err.line];
		const tl = a.tls;
		const tlsFinding = tl?.findings.find((f) => f.level === 'error');
		if ((TLS_CODES.has(err.code) || err.code === 6 || err.code === 7) && tlsFinding) {
			out.push({ level: 'error', title: tlsFinding.title, facts: [`curl: (${err.code}) ${err.msg}`, ...tlsFinding.facts], causes: tlsFinding.causes, checks: tlsFinding.checks, lines: [...new Set([...tlsFinding.lines.map((n) => n + (a.pending?.lines[0] ?? 1) - (cmd ? 2 : 1)), err.line])].filter((n) => n > 0), ex: ex.length });
		} else {
			const e = (title: string, facts: string[], causes: string[], checks: Finding['checks'] = []) => out.push({ level: 'error', title, facts: [`curl: (${err.code}) ${err.msg}`, ...facts], causes, checks, lines: L, ex: ex.length - (last && !a.pending ? 1 : 0) });
			const target = a.pending?.url ?? (last ? exUrl(last) : firstUrl);
			const u = splitUrl(target);
			const connected = a.lines.some((l) => /^\* +Connected to /.test(l.text) && l.n > (a.pending?.lines[0] ?? 0)) || !!(last && !a.pending);
			switch (err.code) {
				case 28: {
					const sent = last && !a.pending && last.reqLine;
					const zero = /with 0 (?:out of -?\d+ )?bytes received/.test(err.msg);
					if (!connected && !sent) e('연결 제한 시간 초과 (TCP 연결이 끝나지 않음)', [`${u.host}:${u.port} 로 연결하는 중에 시간이 다 됐습니다${cmd?.connectTimeout ? ` (--connect-timeout ${cmd.connectTimeout})` : cmd?.maxTime ? ` (-m ${cmd.maxTime})` : ''}.`], ['방화벽·보안 그룹이 패킷을 버림 (거부가 아니라 무응답)', '서버가 꺼져 있거나 경로가 없음 (VPN 미연결)', '프록시가 필요한 망'], [{ label: '포트가 열려 있는지', cmd: `nc -vz -w 5 ${u.host} ${u.port}` }]);
					else if (zero) e('응답을 기다리다 시간 초과 (요청은 보냈지만 서버가 아무것도 보내지 않음)', [`TCP${u.scheme === 'https' ? '·TLS' : ''} 연결과 요청 전송까지는 끝났고, 응답 첫 바이트가 오지 않았습니다${cmd?.maxTime ? ` (-m ${cmd.maxTime})` : ''}.`], ['서버(앱)가 요청을 처리하느라 오래 걸림 (느린 쿼리·외부 호출·교착)', '서버가 연결만 받고 처리하지 않음 (스레드·워커 고갈)', '그 포트가 HTTP 가 아닌 다른 서비스'], [{ label: '제한 시간을 늘려 얼마나 걸리는지', cmd: curlWith('-o /dev/null -s -w "connect=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}\\n" -m 120') }]);
					else e('전송 중 시간 초과 (응답을 받다가 끊김)', ['응답 일부를 받는 중에 시간이 다 됐습니다.'], ['응답이 커서 -m 시간 안에 다 받지 못함', '서버가 스트리밍 응답을 끝내지 않음 (SSE·롱 폴링)', '네트워크가 느림'], [{ label: '단계별 시간', cmd: curlWith('-o /dev/null -s -w "ttfb=%{time_starttransfer} total=%{time_total} size=%{size_download}\\n"') }]);
					break;
				}
				case 52: e('서버가 응답 없이 연결을 닫음 (Empty reply)', ['요청을 보낸 뒤 서버가 아무것도 보내지 않고 연결을 끊었습니다. HTTP 상태 코드조차 없습니다.'], ['서버가 일부러 끊음 (nginx return 444, 차단 규칙, WAF)', '앱이 요청 처리 중 죽음 (크래시·OOM)', 'HTTPS 포트에 http:// 로, 또는 그 반대로 요청', '프록시·로드밸런서가 백엔드에 연결하지 못하고 그냥 끊음'], [{ label: '서버 오류 로그', cmd: 'sudo tail -n 50 /var/log/nginx/error.log' }]); break;
				case 56: {
					if (/CONNECT tunnel failed|Received HTTP code \d+ from proxy/.test(err.msg)) break; // 프록시 항목에서 다룬다
					const ssl = /SSL_read|unexpected eof|SSL routines/i.test(err.msg);
					e(ssl ? '응답을 받는 중 서버가 TLS 연결을 끊음' : '응답을 받는 중 연결이 끊김 (Recv failure)', [ssl ? 'TLS 종료(close_notify) 없이 서버가 연결을 닫았습니다. HTTP 응답은 받지 못했습니다.' : `수신 오류: ${err.msg}`], ['서버가 일부러 끊음 (nginx return 444, 차단 규칙)', '앱·프록시가 처리 중 죽음', '중간 장비(방화벽·로드밸런서)가 유휴·크기 제한으로 끊음 (Connection reset)'], [{ label: 'HTTP/1.1 로 다시', cmd: curlWith('--http1.1') }]);
					break;
				}
				case 92: case 16: e('HTTP/2 스트림 오류', ['HTTP/2 스트림이 정상 종료 없이 닫혔습니다. 상태 코드를 받지 못했습니다.'], ['서버가 응답 없이 연결을 끊음 (nginx return 444, 앱 크래시) — HTTP/2 에서는 Empty reply 대신 이렇게 보임', '프록시·로드밸런서의 HTTP/2 구현 문제 (헤더 크기 제한, 금지된 헤더)', '서버가 요청 헤더를 거부함 (연결 관련 헤더를 HTTP/2 로 보냄)'], [{ label: 'HTTP/1.1 로 다시 (차이가 나는지)', cmd: curlWith('--http1.1') }]); break;
				case 18: e('응답이 덜 옴 (Content-Length 보다 적게 받음)', ['서버가 알린 길이만큼 받기 전에 연결이 끝났습니다.'], ['서버·프록시가 응답 도중 끊김 (타임아웃, 버퍼 제한, 디스크 가득 참)', 'Content-Length 를 잘못 계산함 (압축 후 길이 등)']); break;
				case 22: break; // HTTP 상태 항목에서 다룬다
				case 47: break; // 리다이렉트 항목에서 다룬다
				case 3: e('URL 형식이 잘못됨', [], ['URL 에 공백·따옴표가 들어감 (셸 따옴표 확인)', '스킴(https://) 오타']); break;
				case 1: e('지원하지 않는 프로토콜', [], ['스킴 오타 (htps://, http//)', 'curl 이 그 프로토콜 없이 빌드됨']); break;
				case 5: e('프록시 이름을 찾지 못함', [cmd?.proxy ? `프록시: ${cmd.proxy}` : '환경 변수(http_proxy·https_proxy)에 설정된 프록시일 수 있습니다.'], ['프록시 주소 오타', '사내 망 밖에서 사내 프록시 설정이 남아 있음'], [{ label: '환경 변수 프록시 보기', cmd: 'env | grep -i _proxy' }, { label: '프록시 없이', cmd: curlWith('--noproxy "*"') }]); break;
				case 26: e('보낼 파일을 읽지 못함', [], ['-d @파일 / -F file=@파일 / -T 의 경로가 틀림 (현재 디렉터리 기준)']); break;
				case 23: e('받은 데이터를 쓰지 못함', [], ['-o 경로의 디렉터리가 없거나 권한이 없음', '파이프 뒤 명령이 먼저 끝남 (| head)']); break;
				case 55: e('요청을 보내는 중 연결이 끊김 (Send failure)', [], ['서버가 본문을 받기 전에 끊음 (크기 제한 초과를 연결 종료로 처리)', '중간 장비가 끊음']); break;
				case 6: e('호스트 이름을 IP 로 바꾸지 못함', [`'${u.host}' 를 찾지 못했습니다.`], ['호스트 이름 오타', '사내 DNS 에만 있는 이름인데 VPN 미연결', '/etc/hosts 항목 없음'], [{ label: 'DNS 조회', cmd: `dig +short ${u.host}` }]); break;
				case 7: e('서버에 연결하지 못함', [`${u.host}:${u.port}`], ['그 포트에서 듣는 서버가 없음', '방화벽'], [{ label: '포트 확인', cmd: `nc -vz ${u.host} ${u.port}` }]); break;
				default: e(`curl 오류 ${err.code}`, [], []);
			}
		}
	}

	// ---- 프록시
	for (const e of [...ex.map((x) => x.conn), a.pending?.conn]) {
		const p = e?.proxy;
		if (!p) continue;
		if (p.status && p.status !== 200) {
			const PC: Record<number, string[]> = { 403: ['프록시가 그 대상(호스트·포트)으로의 CONNECT 를 막음 (허용 포트가 443 뿐인 경우가 흔함)', '사내 정책·URL 필터로 차단'], 407: ['프록시가 인증을 요구함 → --proxy-user 사용자:비밀번호', 'NTLM·Kerberos 프록시 (--proxy-ntlm, --proxy-negotiate)'], 502: ['프록시가 대상 서버에 연결하지 못함 (대상이 꺼짐·이름 없음)'], 503: ['프록시가 대상에 연결하지 못함·과부하'] };
			out.unshift({ level: 'error', title: `프록시가 터널(CONNECT)을 거부함: ${p.status} ${p.reason ?? ''}`.trim(), facts: [`프록시: ${p.host}${p.port ? ':' + p.port : ''}${p.env ? ` (환경 변수 ${p.env.split('=')[0]})` : ''}`, `요청한 터널: ${p.tunnel ?? '?'}`, '대상 서버까지는 가지 못했습니다. 이 응답은 대상 서버가 아니라 프록시가 보낸 것입니다.'], causes: PC[p.status] ?? ['프록시 설정 확인'], checks: [{ label: '프록시 없이 시도 (가능한 망이라면)', cmd: curlWith('--noproxy "*"') }, { label: '환경 변수 프록시 보기', cmd: 'env | grep -i _proxy' }], lines: p.line ? [p.line] : [] });
		} else if (p.env) {
			out.push({ level: 'info', title: `환경 변수 ${p.env.split('=')[0]} 로 프록시를 거침`, facts: [`프록시: ${p.host}${p.port ? ':' + p.port : ''}`, '명령에 -x 가 없어도 curl 은 http_proxy·https_proxy·all_proxy 환경 변수를 씁니다. 응답이 예상과 다르면 프록시를 의심해 보세요.'], causes: [], checks: [{ label: '프록시 없이', cmd: curlWith('--noproxy "*"') }], lines: a.lines.filter((l) => /Uses proxy env variable/.test(l.text)).map((l) => l.n) });
		}
		break;
	}

	// ---- 리다이렉트
	const seen = new Map<string, number>();
	let loop: number[] | undefined;
	for (const e of ex) {
		const k = `${e.method} ${exUrl(e)}`;
		if (seen.has(k) && !loop) loop = [seen.get(k)!, e.idx];
		seen.set(k, e.idx);
	}
	const setCookieAt = ex.findIndex((e, i) => hdrs(e.respHeaders, 'set-cookie').length && ex[i + 1] && !hdr(ex[i + 1].reqHeaders, 'cookie') && ex[i + 1].host === e.host);
	const cookieLost = setCookieAt >= 0 && !cmd?.cookieEngine && !ex[setCookieAt].cookiesAdded.length;
	if (loop || err?.code === 47) {
		const [i, j] = loop ?? [0, ex.length - 1];
		const cyc = ex.slice(i, j + 1).map((e) => e.path);
		const facts = [loop ? `같은 요청이 되풀이됩니다: ${cyc.join(' → ')}` : `${ex.length}번 요청했지만 최종 응답에 닿지 못했습니다.`];
		if (a.maxRedirsHit !== undefined) facts.push(`curl 이 리다이렉트 ${a.maxRedirsHit}번에서 멈췄습니다${cmd?.maxRedirs !== undefined ? ` (--max-redirs ${cmd.maxRedirs})` : ' (기본 50번)'}.`);
		const causes: string[] = [];
		if (cookieLost) {
			const c = ex[setCookieAt];
			facts.push(`${c.idx + 1}번 응답이 쿠키(${hdrs(c.respHeaders, 'set-cookie').map((v) => v.split('=')[0]).join(', ')})를 줬지만, 다음 요청에 Cookie 헤더가 없습니다. -b·-c 가 없으면 curl 은 쿠키를 저장하지 않습니다.`);
			causes.push('curl 이 쿠키를 저장하지 않아서, 서버가 "로그인 안 됨"으로 보고 다시 로그인으로 보냄 → -b "" 또는 -c cookies.txt 로 쿠키 엔진을 켜기');
		}
		causes.push('서버 설정의 리다이렉트 규칙이 서로를 가리킴 (http↔https, www↔비www, 끝 / 붙이기·떼기)', '앞단 프록시가 HTTPS 를 끝내고 백엔드에 HTTP 로 보내는데, 백엔드가 이를 모르고 다시 https 로 보냄 (X-Forwarded-Proto 미전달)', '인증·세션 확인이 실패해 로그인 페이지로 되돌림');
		out.unshift({ level: 'error', title: loop ? '리다이렉트가 고리를 이룸' : '리다이렉트가 너무 많음', facts, causes, checks: [{ label: cookieLost ? '쿠키 엔진을 켜고 다시' : '한 단계씩 보기 (따라가지 않고)', cmd: cookieLost ? curlWith('-b ""') : `curl -sI ${shq(firstUrl)}` }, { label: '리다이렉트 경로만 보기', cmd: `curl -sIL --max-redirs 10 ${shq(firstUrl)} | grep -iE '^(HTTP|location)'` }], lines: [...new Set([...(loop ? [ex[i].reqLine!, ex[j].reqLine!] : []), ...(err?.code === 47 ? [err.line] : [])])], ex: loop ? j : undefined });
	} else if (cookieLost) {
		const c = ex[setCookieAt];
		out.push({ level: 'warning', title: '받은 쿠키를 다음 요청에 보내지 않음', facts: [`${c.idx + 1}번 응답: Set-Cookie ${hdrs(c.respHeaders, 'set-cookie').map((v) => v.split(';')[0].split('=')[0]).join(', ')}`, `${c.idx + 2}번 요청에 Cookie 헤더가 없습니다. -b·-c 가 없으면 curl 은 쿠키를 저장하지 않습니다 (브라우저와 다름).`], causes: [], checks: [{ label: '쿠키 엔진을 켜고', cmd: curlWith('-b ""') }], lines: c.lines.filter((n) => /^< set-cookie/i.test(a.lines[n - 1].text)), ex: c.idx });
	}

	// 따라가지 않은 리다이렉트
	if (last && last.status && last.status >= 300 && last.status < 400 && last.status !== 304 && !err && !cmd?.follow) {
		out.push({ level: 'warning', title: `리다이렉트를 따라가지 않음 (${last.status} → ${last.location ?? '?'})`, facts: [`서버가 ${last.status} ${statusText(last.status, last.reason)} 로 다른 주소를 알려 줬지만, -L 이 없어서 curl 은 여기서 멈췄습니다. 본문은 보통 짧은 안내 HTML 입니다.`], causes: [], checks: [{ label: '따라가기', cmd: curlWith('-L') }], lines: [last.respLine!, ...last.lines.filter((n) => /^< location/i.test(a.lines[n - 1].text))], ex: last.idx });
	}

	for (const e of redirects) {
		const n = ex[e.idx + 1];
		if (!n) continue;
		// POST → GET
		if (e.method === 'POST' && n.method === 'GET' && [301, 302, 303].includes(e.status!)) {
			out.push({ level: 'warning', title: `${e.status} 리다이렉트에서 POST 가 GET 으로 바뀜 (본문이 버려짐)`, facts: [`${e.idx + 1}번: POST ${e.path} → ${e.status}`, `${n.idx + 1}번: GET ${n.path} (본문 없음)`, e.status === 303 ? '303 은 원래 GET 으로 바꾸라는 뜻입니다.' : `curl 은 브라우저처럼 ${e.status} 뒤에 POST 를 GET 으로 바꿉니다.`], causes: e.status === 303 ? [] : ['본문을 유지해야 하는 이동이라면 서버가 307/308 을 써야 함', `curl 에서 POST 를 유지하려면 --post${e.status}`, '로그인 폼 등 POST 후 페이지 이동(PRG 패턴)이라면 정상'], checks: e.status === 303 ? [] : [{ label: 'POST 유지', cmd: curlWith(`--post${e.status}`) }], lines: [e.respLine!, n.reqLine!, ...a.lines.filter((l) => /Switch (from POST )?to GET/.test(l.text)).map((l) => l.n)], ex: n.idx });
		}
		const host1 = e.host, host2 = n.host;
		// HTTPS → HTTP
		if (e.scheme === 'https' && n.scheme === 'http') out.push({ level: 'warning', title: 'HTTPS 에서 HTTP 로 내려감', facts: [`${exUrl(e)} → ${exUrl(n)}`, '이후 요청과 응답은 암호화되지 않습니다. 쿠키·토큰이 평문으로 지나갈 수 있습니다.'], causes: ['서버의 리다이렉트 대상이 http:// 로 적혀 있음 (앞단에서 HTTPS 를 끝내는 프록시 뒤 앱이 자기가 http 라고 생각함 → X-Forwarded-Proto 설정)'], checks: [], lines: [e.lines.find((x) => /^< location/i.test(a.lines[x - 1].text)) ?? e.respLine!], ex: n.idx });
		// Authorization 이 빠짐
		const auth1 = hdr(e.reqHeaders, 'authorization');
		const auth2 = hdr(n.reqHeaders, 'authorization');
		if (auth1 && !auth2 && (host1 !== host2 || e.port !== n.port || e.scheme !== n.scheme)) {
			const final401 = last.status === 401 || last.status === 403;
			out.push({ level: final401 ? 'error' : 'warning', title: `다른 ${host1 !== host2 ? '호스트' : '포트·스킴'}로 넘어가며 Authorization 헤더가 빠짐`, facts: [`${e.idx + 1}번 요청(${host1})에는 Authorization 이 있었고, ${n.idx + 1}번 요청(${host2}${e.port !== n.port ? ':' + n.port : ''})에는 없습니다.`, 'curl 은 토큰이 엉뚱한 곳으로 새지 않도록 리다이렉트로 호스트가 바뀌면 Authorization·Cookie(-H 로 넣은 것)·-u 를 보내지 않습니다.', ...(final401 ? [`그래서 최종 응답이 ${last.status} 입니다.`] : [])], causes: ['대상도 믿을 수 있는 서버라면 --location-trusted (모든 이동 대상에 인증 정보를 보냄)', '처음부터 최종 주소로 요청하기'], checks: [{ label: '최종 주소로 바로', cmd: curlWith('', exUrl(n)).replace(shq(firstUrl), shq(exUrl(n))) }, { label: '이동 대상에도 보내기 (신뢰할 때만)', cmd: curlWith('--location-trusted') }], lines: [e.reqHeaders.length ? e.lines.find((x) => /^> authorization/i.test(a.lines[x - 1].text)) ?? e.reqLine! : e.reqLine!, n.reqLine!], ex: n.idx });
		}
	}

	// ---- HTTP 상태
	if (last?.status && last.status >= 400 && !(err && err.code !== 22)) {
		const s = last.status;
		const facts = [`${last.method} ${exUrl(last)} → ${s} ${statusText(s, last.reason)}`];
		const server = hdr(last.respHeaders, 'server') ?? hdr(last.respHeaders, 'via');
		const bodyTitle = last.body.join('\n').match(/<title>([^<]*)<\/title>/i)?.[1]?.trim();
		const jsonMsg = /^\s*\{/.test(last.body.join('\n')) ? last.body.join(' ').slice(0, 200) : undefined;
		if (server) facts.push(`응답한 서버: ${server}${/^nginx|apache|envoy|cloudflare|awselb|haproxy|traefik|istio/i.test(server) && s >= 500 ? ' (게이트웨이·프록시가 만든 오류 페이지일 가능성이 높음 — 앱 로그보다 이 서버 로그를 먼저 확인)' : ''}`);
		if (bodyTitle) facts.push(`응답 본문 제목: ${bodyTitle}`);
		else if (jsonMsg) facts.push(`응답 본문: ${jsonMsg}`);
		const wa = hdr(last.respHeaders, 'www-authenticate');
		if (wa) facts.push(`요구하는 인증 방식: WWW-Authenticate: ${wa}`);
		const ra = hdr(last.respHeaders, 'retry-after');
		if (ra) facts.push(`Retry-After: ${ra}${/^\d+$/.test(ra) ? '초 뒤에 다시' : ''}`);
		const allow = hdr(last.respHeaders, 'allow');
		if (allow) facts.push(`허용 메서드: ${allow}`);
		if (s === 401) facts.push(hdr(last.reqHeaders, 'authorization') ? `요청에 Authorization 이 있었습니다 (${(hdr(last.reqHeaders, 'authorization') ?? '').split(' ')[0]} …).` : '요청에 Authorization 헤더가 없었습니다.');
		if (s === 413 || s === 415 || s === 400) { const ct = hdr(last.reqHeaders, 'content-type'); const cl = hdr(last.reqHeaders, 'content-length'); if (ct || cl) facts.push(`보낸 본문: ${[ct && `Content-Type ${ct}`, cl && `${cl}바이트`].filter(Boolean).join(', ')}`); }
		if (err?.code === 22) facts.push('-f(--fail) 때문에 curl 이 오류(22)로 끝내고 본문을 출력하지 않았습니다. 본문도 보려면 --fail-with-body.');
		const checks: Finding['checks'] = [];
		if (s === 401 && hdr(last.reqHeaders, 'authorization')) facts.push('토큰이 JWT 라면 JWT 디코더(/jwt)에서 만료(exp)·발급자(iss)·대상(aud)을 확인해 보세요.');
		if (s === 404) checks.push({ label: '서버 접근 로그에서 실제 경로', cmd: `sudo tail -n 20 /var/log/nginx/access.log | grep ${shq(last.path.split('?')[0])}` });
		if (s === 502 || s === 504) checks.push({ label: '게이트웨이 오류 로그 (업스트림 주소·시간 초과가 찍힘)', cmd: 'sudo tail -n 50 /var/log/nginx/error.log' }, { label: '게이트웨이 서버에서 앱으로 직접', cmd: 'curl -v http://127.0.0.1:앱포트/경로' });
		if (s === 413) checks.push({ label: 'nginx 제한 보기', cmd: "sudo nginx -T | grep -n client_max_body_size" });
		if (s === 429 || s === 503) checks.push({ label: '응답 헤더의 제한 정보', cmd: `curl -sI ${shq(exUrl(last))} | grep -iE 'retry-after|ratelimit|x-rate'` });
		if (s === 405) checks.push({ label: '허용 메서드 확인', cmd: `curl -si -X OPTIONS ${shq(exUrl(last))} | grep -i allow` });
		const authDrop = out.some((f) => /Authorization 헤더가 빠짐/.test(f.title));
		out.push({ level: 'error', title: `HTTP ${s} ${statusText(s, last.reason)}`, facts, causes: authDrop && s === 401 ? ['위의 "Authorization 헤더가 빠짐" 때문 (이동한 곳에 토큰을 보내지 않음)', ...STATUS_CAUSES[401].slice(1)] : (STATUS_CAUSES[s] ?? (s >= 500 ? ['서버 쪽 오류: 서버 로그 확인'] : ['요청 내용 확인'])), checks, lines: [last.respLine ?? err?.line ?? last.reqLine!, ...last.lines.filter((n) => /^< (www-authenticate|retry-after|allow):/i.test(a.lines[n - 1].text))], ex: last.idx });
	}

	// ---- 기타 주의
	if (cmd?.insecure) out.push({ level: 'warning', title: '-k 로 인증서 검증을 끔', facts: ['연결은 됐어도 상대가 진짜 서버인지 확인하지 않았습니다. 중간자 공격에 그대로 노출됩니다.'], causes: [], checks: [{ label: '사설 CA 라면 -k 대신', cmd: curlWith('--cacert ca.pem').replace(/ -k\b| --insecure\b/g, '') }], lines: a.lines.filter((l) => /SSL certificate verify result/.test(l.text)).map((l) => l.n) });
	for (const e of ex) {
		if (e.idx > 0) continue;
		if (e.scheme === 'http' && redirects[0]?.idx === 0 && ex[1]?.scheme === 'https' && ex[1].host === e.host) {
			out.push({ level: 'info', title: 'HTTP 로 요청해서 HTTPS 로 옮겨짐', facts: [`${exUrl(e)} → ${exUrl(ex[1])}`, '첫 요청은 평문으로 갔습니다. 처음부터 https:// 로 요청하면 한 번 덜 오갑니다.'], causes: [], checks: [], lines: [e.respLine!], ex: 1 });
		}
	}
	if (ex.length > 1 && !out.some((f) => f.level === 'error') && redirects.length) {
		const stepsOk = redirects.length;
		if (stepsOk >= 3) out.push({ level: 'info', title: `리다이렉트 ${stepsOk}번`, facts: [`${ex.map((e) => e.status).join(' → ')}`, '이동마다 왕복이 더 듭니다. 링크·설정을 최종 주소로 바꾸면 빨라집니다.'], causes: [], checks: [], lines: redirects.map((e) => e.respLine!) });
	}

	// ---- 성공 요약
	if (a.outcome === 'success' && last) {
		const tls = last.conn?.tls ?? ex.slice().reverse().find((e) => e.conn?.tls)?.conn?.tls;
		out.unshift({ level: 'success', title: `HTTP ${last.status} ${statusText(last.status!, last.reason)}${ex.length > 1 ? ` · ${ex.length - 1}번 이동` : ''}`, facts: [`최종: ${last.method} ${exUrl(last)}`, ...(tls?.protocol ? [`TLS: ${tls.protocol} ${tls.cipher ?? ''}${tls.alpn ? ` · ALPN ${tls.alpn}` : ''}`] : []), `HTTP/${last.httpVersion}`], causes: [], checks: [], lines: [last.respLine!], ex: last.idx });
	} else if (a.outcome === 'stopped' && !out.some((f) => f.level === 'error')) {
		out.unshift({ level: 'warning', title: last ? '응답을 받기 전에 로그가 끝남' : '요청을 보내기 전에 로그가 끝남', facts: [last ? `${last.method} ${exUrl(last)} 요청 뒤로 응답 줄(< HTTP/…)이 없습니다.` : '요청 줄(> GET …)이 없습니다.'], causes: ['출력을 중간까지만 복사함', 'curl 이 아직 응답을 기다리는 중 (제한 시간을 걸려면 -m 30)'], checks: [], lines: [] });
	}
	return out.map((f) => ({ ...f, lines: f.lines.filter((n) => typeof n === 'number' && n > 0) }));
}

/** 호스트·IP·인증 정보·쿠키 값 가리기 */
export function makeMasker(text: string): (s: string) => string {
	const hosts = new Map<string, string>();
	const ips = new Map<string, string>();
	const secrets = new Map<string, string>();
	// 이름 중간 (앞 글자가 이름 글자거나 「이름.」 바로 뒤) 에서는 시작하지 않는다: 「*.example.com」 은 되고, a.a.a… 긴 줄에서 자리마다 끝까지 읽지 않는다
	const hostRe = /(?<![a-z0-9-])(?<![a-z0-9.-]\.)((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}))\b/gi;
	const keep = /^(?:curl\.se|example\.(?:com|org|net)|[\w.-]+\.(?:pem|key|crt|txt|json|html|sh|conf|log|cnf)|nginx\.conf|x-www-form-urlencoded)$/i;
	const ipRe = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/g;
	for (const m of text.matchAll(hostRe)) {
		const h = m[1].toLowerCase();
		if (keep.test(h) || /^\d+(\.\d+)+$/.test(h) || /^(?:www\.)?w3\.org$/.test(h)) continue;
		if (!hosts.has(h)) hosts.set(h, `host${hosts.size + 1}.example`);
	}
	for (const m of text.matchAll(ipRe)) if (!ips.has(m[1]) && !/^(?:0|127|255)\./.test(m[1]) && !/^\d+\.\d+\.\d+$/.test(m[1])) ips.set(m[1], `192.0.2.${ips.size + 1}`);
	const secret = (v: string) => { if (!secrets.has(v)) secrets.set(v, `•••${secrets.size + 1}`); return secrets.get(v)!; };
	return (s: string) => {
		let o = s;
		// 인증·쿠키 값
		o = o.replace(/((?:authorization|proxy-authorization)\s*:\s*(?:Bearer|Basic|Token|Digest|Negotiate|NTLM)?\s*)([^\]\s'"][^\]'"]*)/gi, (_m, p, v) => p + secret(v.trim()));
		o = o.replace(/((?:^|[\s[>'"])(?:set-cookie|cookie)\s*:\s*)([^\]'"\n]+)/gi, (_m, p, v: string) => p + v.split(/;\s*/).map((kv) => { const i = kv.indexOf('='); return i > 0 && !/^(path|domain|expires|max-age|samesite)$/i.test(kv.slice(0, i)) ? kv.slice(0, i + 1) + secret(kv.slice(i + 1)) : kv; }).join('; '));
		o = o.replace(/(Added cookie \S+?=)"?([^"\s]+)"?/g, (_m, p, v) => `${p}"${secret(v)}"`);
		if (/\bcurl\s/.test(o)) o = o.replace(/(\s(?:-u|--user|--proxy-user)\s+)('[^']*'|"[^"]*"|[^\s가-힣]+)/g, (_m, p, v) => p + secret(v));
		o = o.replace(/(https?:\/\/)([^@/\s:]+):([^@/\s]+)@/g, (_m, p, u, pw) => `${p}${u}:${secret(pw)}@`);
		o = o.replace(hostRe, (h) => hosts.get(h.toLowerCase()) ?? h);
		o = o.replace(ipRe, (ip) => ips.get(ip) ?? ip);
		return o;
	};
}
