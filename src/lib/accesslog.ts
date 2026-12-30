// access log 분석: nginx·Apache(combined·common), Tomcat·Spring Boot(AccessLogValve, %D·%T), AWS ALB, Envoy 기본 형식(응답 플래그), JSON 한 줄 로그,
// 직접 정한 nginx log_format·Tomcat pattern → 요청 수·상태 코드·응답 시간 추이, 경로별 p50/p95/p99, 느린 요청, IP·스캐너, 502·504·499 원인 짚기.
import { maxOf, pushTo } from './utils';
import { summarize, type UaSummary } from './useragent';
import { labeler, replacer, ipv4Like } from './masker';

export type Rec = {
	/** 원문 줄 번호 (1부터) */
	n: number;
	/** ms (epoch) */
	t?: number;
	ip?: string;
	method?: string;
	path?: string;
	query?: string;
	proto?: string;
	status?: number;
	bytes?: number;
	/** 요청 처리 시간 (초) */
	rt?: number;
	/** 업스트림(백엔드) 응답 시간 (초). nginx $upstream_response_time, ALB target_processing_time */
	urt?: number;
	/** 업스트림 연결 시간 (초) */
	uct?: number;
	ua?: string;
	ref?: string;
	/** ALB 등: 백엔드 상태 코드 */
	ustatus?: number;
	host?: string;
	/** ALB error_reason 등 */
	note?: string;
	/** Envoy 응답 플래그 (UF·UH·UT·DC …, 여럿이면 쉼표) */
	flags?: string;
	/** Envoy: 고른 백엔드 주소 */
	upstream?: string;
};

export type FormatId = 'combined' | 'common' | 'alb' | 'envoy' | 'json' | 'custom';
export type TimeUnit = 's' | 'ms' | 'us';
export type ParseResult = { recs: Rec[]; format: FormatId; formatLabel: string; skipped: number[]; total: number; rtUnit?: TimeUnit; rtSource?: string };

const MON: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };

/** 12/Dec/2026:09:19:23 +0000 (nginx $time_local, Apache %t, Tomcat %t) */
export function parseClf(s: string): number | undefined {
	const m = /^(\d{1,2})\/(\w{3})\/(\d{4}):(\d\d):(\d\d):(\d\d)(?:[.,](\d+))? ([+-])(\d\d):?(\d\d)$/.exec(s.trim());
	if (!m || MON[m[2]] === undefined) return;
	const utc = Date.UTC(+m[3], MON[m[2]], +m[1], +m[4], +m[5], +m[6], m[7] ? +m[7].slice(0, 3).padEnd(3, '0') : 0);
	const off = (+m[9] * 60 + +m[10]) * 60000 * (m[8] === '+' ? 1 : -1);
	return utc - off;
}
function parseAnyTime(s: string | number | undefined): number | undefined {
	if (s === undefined || s === null || s === '') return;
	if (typeof s === 'number') return s > 1e12 ? s : s > 1e9 ? s * 1000 : undefined;
	const clf = parseClf(s);
	if (clf !== undefined) return clf;
	if (/^\d{10}(\.\d+)?$/.test(s)) return parseFloat(s) * 1000;
	if (/^\d{13}$/.test(s)) return +s;
	const t = Date.parse(s.replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1'));
	return Number.isNaN(t) ? undefined : t;
}
const num = (s: string | undefined) => (s === undefined || s === '-' || s === '' ? undefined : Number.isNaN(+s) ? undefined : +s);
/** nginx 업스트림 시간 "0.010, 0.020" (여러 업스트림을 거친 경우) → 합 */
const upstreamSec = (s: string | undefined) => {
	if (!s || s === '-') return;
	const xs = s.split(/[,:]\s*/).map((x) => +x).filter((x) => !Number.isNaN(x));
	return xs.length ? xs.reduce((a, b) => a + b, 0) : undefined;
};
const unq = (s: string) => s.replace(/\\x([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\"/g, '"');

function splitRequest(r: Rec, req: string) {
	const m = /^([A-Z]+) (\S+)(?: (HTTP\/[\d.]+))?$/.exec(req);
	if (!m) {
		r.method = req === '-' ? undefined : '?';
		r.path = req === '-' ? undefined : req.slice(0, 200);
		return;
	}
	r.method = m[1];
	r.proto = m[3];
	let url = m[2];
	const abs = /^https?:\/\/[^/]+(\/.*)?$/.exec(url);
	if (abs) url = abs[1] ?? '/';
	const q = url.indexOf('?');
	r.path = q >= 0 ? url.slice(0, q) : url;
	if (q >= 0) r.query = url.slice(q + 1);
}

// ── combined / common (+ 뒤에 붙은 값) ──
const CLF = /^(\S+) (\S+) (\S+) \[([^\]]+)\] "((?:[^"\\]|\\.)*)" (\d{3}|-) (\d+|-)(?: "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)")?(.*)$/;

function parseClfLine(line: string, n: number): Rec | undefined {
	const m = CLF.exec(line);
	if (!m) return;
	const r: Rec = { n, ip: m[1], t: parseClf(m[4]), status: num(m[6]), bytes: num(m[7]) };
	splitRequest(r, unq(m[5]));
	if (m[8] !== undefined) {
		r.ref = m[8] === '-' ? undefined : unq(m[8]);
		r.ua = m[9] === '-' ? undefined : unq(m[9]);
	}
	const rest = (m[10] ?? '').trim();
	if (rest) extras(r, rest);
	return r;
}

/** 줄 끝에 붙은 값: rt=0.001 uct="0.000" urt="0.002" 또는 그냥 숫자들 */
function extras(r: Rec & { bare?: string[] }, rest: string) {
	const kvs = [...rest.matchAll(/([\w.-]+)[=:]("([^"]*)"|\S+)/g)];
	if (kvs.length) {
		for (const k of kvs) {
			const key = k[1].toLowerCase();
			const v = k[3] ?? k[2];
			if (/^(rt|request_?time|reqtime|req_time|duration|took)$/.test(key)) r.rt = num(v);
			else if (/^(urt|upstream_?response_?time|ut|upstream_time)$/.test(key)) r.urt = upstreamSec(v);
			else if (/^(uct|upstream_?connect_?time)$/.test(key)) r.uct = upstreamSec(v);
			else if (/^(us|upstream_?status)$/.test(key)) r.ustatus = num(v.split(/[, ]/)[0]);
			else if (/^(host|server_name|vhost)$/.test(key)) r.host = v;
		}
		return;
	}
	// 따옴표 없는 숫자들: 첫째를 처리 시간으로 본다 (단위는 나중에 정함)
	const bare = rest.split(/\s+/).filter((x) => /^\d+(\.\d+)?$/.test(x));
	if (bare.length) r.bare = bare;
}

// ── AWS ALB ──
function tokenize(line: string): string[] {
	const out: string[] = [];
	const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(line))) out.push(m[1] !== undefined ? m[1] : m[2]);
	return out;
}
function parseAlb(line: string, n: number): Rec | undefined {
	if (!/^(http|https|h2|grpcs|ws|wss) \d{4}-\d\d-\d\dT/.test(line)) return;
	const f = tokenize(line);
	if (f.length < 15) return;
	const sec = (s: string) => (s === '-1' ? undefined : num(s));
	const r: Rec = { n, t: parseAnyTime(f[1]), ip: f[3].replace(/:\d+$/, ''), status: num(f[8]), ustatus: num(f[9]), bytes: num(f[11]), ua: f[13] === '-' ? undefined : f[13] };
	const a = sec(f[5]), b = sec(f[6]), c = sec(f[7]);
	r.urt = b;
	r.rt = a !== undefined && b !== undefined && c !== undefined ? a + b + c : undefined;
	splitRequest(r, f[12].replace(/^(\w+) https?:\/\/[^/ ]+(?::\d+)?/, '$1 '));
	if (f[18]) r.host = f[18] === '-' ? undefined : f[18];
	if (f[24] && f[24] !== '-') r.note = f[24];
	return r;
}

// ── Envoy 기본 접속 로그 ──
// [%START_TIME%] "%REQ(:METHOD)% %REQ(X-ENVOY-ORIGINAL-PATH?:PATH)% %PROTOCOL%" %RESPONSE_CODE% %RESPONSE_FLAGS% %BYTES_RECEIVED% %BYTES_SENT%
// %DURATION% %RESP(X-ENVOY-UPSTREAM-SERVICE-TIME)% "%REQ(X-FORWARDED-FOR)%" "%REQ(USER-AGENT)%" "%REQ(X-REQUEST-ID)%" "%REQ(:AUTHORITY)%" "%UPSTREAM_HOST%"
const ENVOY_SELF = /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+\]\[\d+\]\[\w+\]/;
const ENVOY = /^\[(\d{4}-\d\d-\d\dT[^\]]+)\] "(\S+) (\S+) (\S+)" (\d+) (\S+) (\d+) (\d+) (\d+|-) (\d+|-) "([^"]*)" "([^"]*)" "([^"]*)" "([^"]*)" "([^"]*)"/;
function parseEnvoy(line: string, n: number): Rec | undefined {
	const m = ENVOY.exec(line);
	if (!m) return;
	const dash = (v: string) => (v === '-' || v === '' ? undefined : v);
	const r: Rec = { n, t: parseAnyTime(m[1]), status: +m[5], bytes: +m[8], ua: dash(m[12]), host: dash(m[14]), upstream: dash(m[15]), flags: dash(m[6]) };
	splitRequest(r, `${m[2]} ${m[3]}`);
	r.proto = m[4];
	r.ip = dash(m[11])?.split(',')[0].trim();
	r.rt = m[9] === '-' ? undefined : +m[9] / 1000;
	r.urt = m[10] === '-' ? undefined : +m[10] / 1000;
	// 응답을 보내기 전에 클라이언트가 끊으면 Envoy 는 응답 코드 0 에 DC 를 적는다: nginx 의 499 와 같은 일이라 499 로 센다
	if (r.status === 0 && r.flags?.split(',').includes('DC')) {
		r.status = 499;
		r.note = '응답 코드 0 (DC)';
	}
	return r;
}

/** Envoy 응답 플래그: 뜻, 흔한 원인, 심각도 */
export const ENVOY_FLAGS: Record<string, { what: string; causes: string[]; level: 'error' | 'warning' | 'info' }> = {
	UH: { what: '살아 있는 백엔드가 하나도 없음 (503)', causes: ['백엔드가 모두 죽었거나 헬스체크(health_checks)에 실패했습니다', '이상 감지(outlier_detection)가 연속 오류로 모두 뺐습니다 (base_ejection_time 뒤에 돌아옴)', 'STRICT_DNS 이름을 못 찾아 끝점이 비었습니다 (컨테이너 이름·네트워크 확인)'], level: 'error' },
	UF: { what: '백엔드에 연결하지 못함 (503)', causes: ['백엔드 프로세스가 꺼졌거나 포트가 틀렸습니다 (connection refused)', '방화벽·보안 그룹이 막았거나 connect_timeout 안에 연결되지 않았습니다', '배포 중 재시작 순간입니다: 백엔드가 여럿이면 retry_policy 의 connect-failure 로 다른 서버에 다시 보냅니다'], level: 'error' },
	UT: { what: '백엔드가 제한 시간 안에 응답하지 않음 (504)', causes: ['route 의 timeout(기본 15초)에 걸렸습니다: 걸린 시간이 모두 비슷하면 그 값이 제한 시간입니다', '백엔드에서 그 요청이 느립니다 (느린 쿼리·외부 API 대기·스레드 풀 고갈)'], level: 'error' },
	URX: { what: '다시 시도 횟수를 다 씀', causes: ['retry_policy 의 num_retries 만큼 다시 보냈지만 모두 실패했습니다: 다른 플래그(UF·UT·UC)가 첫 실패 원인입니다'], level: 'error' },
	UO: { what: '서킷 브레이커에 걸림 (503, 백엔드 쪽 연결·요청 한도 초과)', causes: ['cluster 의 circuit_breakers 기본값(연결 1024, 대기 요청 1024, 동시 요청 1024)을 넘었습니다', '백엔드가 느려 요청이 쌓였습니다'], level: 'error' },
	UC: { what: '백엔드가 연결을 끊음', causes: ['백엔드의 keep-alive 시간이 Envoy 보다 짧아 다시 쓰려던 연결이 닫혔습니다 (common_http_protocol_options.idle_timeout 을 백엔드보다 짧게)', '백엔드가 응답 도중 죽었습니다'], level: 'error' },
	UR: { what: '백엔드가 스트림을 리셋함', causes: ['백엔드가 응답 도중 연결을 리셋했습니다 (재시작·메모리 부족·HTTP/2 오류)'], level: 'error' },
	UPE: { what: '백엔드 응답이 HTTP 규칙에 어긋남', causes: ['백엔드가 HTTP 가 아닌 것을 보냈거나(HTTPS 포트에 평문 등) 잘못된 헤더를 보냈습니다'], level: 'error' },
	DF: { what: '백엔드 이름을 DNS 에서 찾지 못함', causes: ['STRICT_DNS·LOGICAL_DNS 의 이름이 틀렸거나 DNS 서버가 응답하지 않습니다'], level: 'error' },
	NC: { what: '라우트가 가리킨 클러스터가 없음', causes: ['route 의 cluster 이름이 clusters 에 없습니다'], level: 'error' },
	NR: { what: '맞는 라우트가 없음 (404)', causes: ['Host 가 virtual_hosts 의 domains 와 맞지 않습니다 (IP 로 접속, 다른 도메인, 스캐너)', '경로가 어떤 route 의 match 에도 맞지 않습니다'], level: 'info' },
	DC: { what: '클라이언트가 응답 전에 연결을 끊음 (nginx 499 와 같음)', causes: ['클라이언트(앱·브라우저·다른 서버)의 제한 시간이 서버 처리 시간보다 짧습니다', '사용자가 페이지를 떠났거나 새로고침했습니다'], level: 'warning' },
	SI: { what: '스트림이 한동안 아무것도 주고받지 않아 끊음 (stream_idle_timeout, 기본 5분)', causes: ['WebSocket·SSE·긴 다운로드가 조용히 오래 있었습니다: route 나 HCM 의 idle_timeout 을 늘리세요'], level: 'warning' },
	DPE: { what: '클라이언트 요청이 HTTP 규칙에 어긋남', causes: ['잘못된 요청 줄·헤더, HTTPS 포트에 평문 요청, 스캐너'], level: 'info' },
	LR: { what: 'Envoy 가 스스로 연결을 리셋함', causes: ['Envoy 쪽 제한(헤더 크기·버퍼)에 걸렸습니다'], level: 'warning' },
	RL: { what: '초당 요청 제한에 걸림 (429)', causes: ['local_ratelimit·ratelimit 필터의 한도를 넘었습니다'], level: 'warning' },
	DT: { what: '요청·연결이 최대 지속 시간을 넘음', causes: ['max_stream_duration·max_connection_duration 에 걸렸습니다'], level: 'warning' },
	OM: { what: '과부하 관리자(overload manager)가 거절함', causes: ['Envoy 메모리·연결 수가 과부하 기준을 넘었습니다'], level: 'error' }
};

// ── JSON 한 줄 ──
const JSON_KEYS: Record<keyof Rec | 'request' | 'url', string[]> = {
	t: ['time', '@timestamp', 'timestamp', 'time_iso8601', 'time_local', 'ts', 'date', 'datetime', 'msec', 'start_time'],
	ip: ['remote_addr', 'client_ip', 'clientip', 'ip', 'remote_ip', 'remoteaddr', 'x_forwarded_for', 'http_x_forwarded_for', 'client'],
	method: ['method', 'request_method', 'http_method', 'verb'],
	path: ['uri', 'request_uri', 'path', 'url_path', 'requesturi'],
	url: ['url'],
	request: ['request'],
	status: ['status', 'status_code', 'statuscode', 'response_code', 'code', 'http_status'],
	bytes: ['bytes', 'body_bytes_sent', 'bytes_sent', 'size', 'response_size', 'content_length'],
	rt: ['request_time', 'duration', 'latency', 'rt', 'response_time', 'elapsed', 'took', 'responsetime', 'duration_ms', 'elapsed_ms', 'latency_ms', 'time_taken'],
	urt: ['upstream_response_time', 'upstream_time', 'urt'],
	uct: ['upstream_connect_time', 'uct'],
	ua: ['user_agent', 'http_user_agent', 'useragent', 'ua', 'agent'],
	ref: ['referer', 'http_referer', 'referrer'],
	host: ['host', 'server_name', 'http_host'],
	ustatus: ['upstream_status'],
	n: [],
	query: ['query', 'args', 'query_string'],
	proto: ['protocol', 'server_protocol', 'proto'],
	note: [],
	flags: [],
	upstream: []
};
function flatten(o: Record<string, unknown>, pre = '', out: Record<string, unknown> = {}) {
	for (const [k, v] of Object.entries(o)) {
		if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v as Record<string, unknown>, `${pre}${k}.`, out);
		else out[`${pre}${k}`.toLowerCase()] = v;
	}
	return out;
}
function parseJsonRec(line: string, n: number): (Rec & { rtKey?: string }) | undefined {
	if (!line.startsWith('{')) return;
	let o: Record<string, unknown>;
	try {
		o = flatten(JSON.parse(line));
	} catch {
		return;
	}
	const get = (k: keyof typeof JSON_KEYS) => {
		for (const name of JSON_KEYS[k]) {
			const hit = Object.keys(o).find((x) => x === name || x.endsWith('.' + name) || x.replace(/[.-]/g, '_') === name);
			if (hit !== undefined && o[hit] !== undefined && o[hit] !== null && o[hit] !== '') return { key: hit, v: o[hit] };
		}
	};
	const r: Rec & { rtKey?: string } = { n };
	const tv = get('t');
	r.t = tv ? parseAnyTime(tv.v as string) : undefined;
	r.ip = get('ip')?.v as string | undefined;
	if (r.ip?.includes(',')) r.ip = r.ip.split(',')[0].trim();
	const req = get('request');
	if (req && typeof req.v === 'string' && / /.test(req.v)) splitRequest(r, req.v);
	r.method ??= get('method')?.v as string | undefined;
	const p = get('path')?.v ?? get('url')?.v;
	if (typeof p === 'string' && !r.path) splitRequest(r, `${r.method ?? 'GET'} ${p}`);
	const s = get('status');
	r.status = s ? Number(s.v) : undefined;
	const b = get('bytes');
	r.bytes = b ? Number(b.v) : undefined;
	const rt = get('rt');
	if (rt) {
		r.rt = Number(rt.v);
		r.rtKey = rt.key;
	}
	const u = get('urt');
	r.urt = u ? upstreamSec(String(u.v)) : undefined;
	r.ua = get('ua')?.v as string | undefined;
	r.ref = get('ref')?.v as string | undefined;
	r.host = get('host')?.v as string | undefined;
	if (r.status === undefined && !r.path) return;
	return r;
}

// ── 직접 정한 형식: nginx log_format · Tomcat pattern ──

const NGINX_VARS: Record<string, keyof Rec | 'request' | 'time_iso' | 'skip'> = {
	remote_addr: 'ip', realip_remote_addr: 'ip', http_x_forwarded_for: 'ip', binary_remote_addr: 'skip',
	time_local: 't', time_iso8601: 'time_iso', msec: 'time_iso',
	request: 'request', request_method: 'method', request_uri: 'path', uri: 'path', document_uri: 'path', args: 'query', query_string: 'query', server_protocol: 'proto',
	status: 'status', body_bytes_sent: 'bytes', bytes_sent: 'bytes',
	request_time: 'rt', upstream_response_time: 'urt', upstream_connect_time: 'uct', upstream_status: 'ustatus',
	http_user_agent: 'ua', http_referer: 'ref', host: 'host', server_name: 'host', http_host: 'host'
};
// Tomcat AccessLogValve: %h 원격 호스트, %t 시각, %r 요청 줄, %s 상태, %b 바이트, %D 처리 시간(Tomcat 10+ µs, 9 이하 ms), %T 초, %{ms}T, %{User-Agent}i
const TOMCAT_CODES: Record<string, keyof Rec | 'request' | 'skip' | 'rt_ms' | 'rt_us' | 'rt_s' | 'rt_D'> = {
	h: 'ip', a: 'ip', t: 't', r: 'request', s: 'status', b: 'bytes', B: 'bytes', m: 'method', U: 'path', q: 'query', H: 'proto', D: 'rt_D', T: 'rt_s', v: 'host', l: 'skip', u: 'skip', S: 'skip', I: 'skip', p: 'skip', A: 'skip', F: 'skip'
};

export type CustomFormat = { re: RegExp; fields: string[]; kind: 'nginx' | 'tomcat'; source: string };

/** log_format 문자열(따옴표 조각 이어 붙인 것 포함) 또는 Tomcat pattern → 정규식 */
export function compileFormat(src: string): CustomFormat | undefined {
	let s = src.trim();
	// nginx: log_format main '...' '...';
	const nm = /^log_format\s+\S+\s+(?:escape=\w+\s+)?([\s\S]+?);?\s*$/.exec(s);
	if (nm) s = [...nm[1].matchAll(/'([^']*)'|"([^"]*)"/g)].map((x) => x[1] ?? x[2]).join('') || nm[1];
	s = s.replace(/^'(.*)'$|^"(.*)"$/s, '$1$2');
	if (/^(combined|common)$/.test(s)) return;
	const isNginx = /\$[a-z_]+/.test(s);
	const isTomcat = !isNginx && /%(\{[^}]+\})?[a-zA-Z]/.test(s);
	if (!isNginx && !isTomcat) return;
	const fields: string[] = [];
	let re = '^';
	const tokenRe = isNginx ? /\$\{?([a-z_][a-z0-9_]*)\}?/g : /%(?:\{([^}]+)\})?([a-zA-Z])/g;
	let last = 0;
	let m: RegExpExecArray | null;
	while ((m = tokenRe.exec(s))) {
		const lit = s.slice(last, m.index);
		re += lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ +/g, '\\s+');
		const before = s[m.index - 1];
		const after = s[m.index + m[0].length];
		let field: string;
		if (isNginx) field = NGINX_VARS[m[1]] ?? (/^(http_|sent_http_|cookie_|arg_)/.test(m[1]) ? 'skip' : 'skip');
		else {
			const code = m[2];
			const arg = m[1];
			if (code === 'i' && arg && /^user-agent$/i.test(arg)) field = 'ua';
			else if (code === 'i' && arg && /^referer$/i.test(arg)) field = 'ref';
			else if (code === 'i' && arg && /^x-forwarded-for$/i.test(arg)) field = 'ip';
			else if (code === 'T' && arg === 'ms') field = 'rt_ms';
			else if (code === 'T' && arg === 'us') field = 'rt_us';
			else if (code === 't' && arg) field = 'time_iso';
			else field = TOMCAT_CODES[code] ?? 'skip';
		}
		fields.push(field);
		// Tomcat %t 는 [ ] 까지 찍는다
		if (!isNginx && m[2] === 't' && !m[1]) {
			re += '\\[([^\\]]*)\\]';
			last = m.index + m[0].length;
			continue;
		}
		// 따옴표·대괄호 안이면 그 안 전부, 아니면 공백 없는 덩어리
		re += before === '"' && after === '"' ? '((?:[^"\\\\]|\\\\.)*)' : before === '[' && after === ']' ? '([^\\]]*)' : '(\\S*)';
		last = m.index + m[0].length;
	}
	re += s.slice(last).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ +/g, '\\s+');
	try {
		return { re: new RegExp(re.replace(/\\s\+$/, '') + '\\s*$'), fields, kind: isNginx ? 'nginx' : 'tomcat', source: s };
	} catch {
		return;
	}
}

function parseCustom(cf: CustomFormat, line: string, n: number): (Rec & { rtD?: number }) | undefined {
	const m = cf.re.exec(line);
	if (!m) return;
	const r: Rec & { rtD?: number } = { n };
	cf.fields.forEach((f, i) => {
		const v = m[i + 1];
		if (v === undefined || v === '-' || f === 'skip') return;
		switch (f) {
			case 't': r.t = parseClf(v) ?? parseAnyTime(v); break;
			case 'time_iso': r.t = parseAnyTime(v); break;
			case 'request': splitRequest(r, unq(v)); break;
			case 'status': r.status = num(v); break;
			case 'bytes': r.bytes = num(v); break;
			case 'rt': r.rt = num(v); break;
			case 'rt_s': r.rt = num(v); break;
			case 'rt_ms': r.rt = num(v) !== undefined ? num(v)! / 1000 : undefined; break;
			case 'rt_us': r.rt = num(v) !== undefined ? num(v)! / 1e6 : undefined; break;
			case 'rt_D': r.rtD = num(v); break;
			case 'urt': r.urt = upstreamSec(v); break;
			case 'uct': r.uct = upstreamSec(v); break;
			case 'ustatus': r.ustatus = num(v.split(/[, ]/)[0]); break;
			case 'path': {
				const q = v.indexOf('?');
				r.path = q >= 0 ? v.slice(0, q) : v;
				if (q >= 0) r.query = v.slice(q + 1);
				break;
			}
			case 'ip': r.ip = v.split(',')[0].trim(); break;
			case 'ua': r.ua = unq(v); break;
			case 'ref': r.ref = unq(v); break;
			default: (r as Record<string, unknown>)[f] = v;
		}
	});
	return r;
}

/** 단위 없는 처리 시간 숫자 → 초. 소수점이 있으면 초(nginx), 정수면 ms(Tomcat 9 이하 %D) 또는 µs(Tomcat 10.1+ = Spring Boot 3+ 의 %D).
 *  보통 요청은 수 ms 라서, 중앙값이 500 이상이면 µs 로 본다. 화면에서 바꿀 수 있다 */
export function guessUnit(values: number[], hasDecimals: boolean): TimeUnit {
	if (hasDecimals) return 's';
	const sorted = [...values].sort((a, b) => a - b);
	const med = sorted[Math.floor(sorted.length / 2)] ?? 0;
	return med >= 500 ? 'us' : 'ms';
}
const toSec = (v: number, u: TimeUnit) => (u === 's' ? v : u === 'ms' ? v / 1000 : v / 1e6);

export function parseLog(text: string, opts: { format?: string; unit?: TimeUnit } = {}): ParseResult {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const custom = opts.format?.trim() ? compileFormat(opts.format) : undefined;
	// 형식 정하기: 앞쪽 줄 몇 개로
	const sample = lines.filter((l) => l.trim()).slice(0, 50);
	let format: FormatId;
	if (custom) format = 'custom';
	else if (sample.some((l) => parseAlb(l, 0))) format = 'alb';
	else if (sample.some((l) => parseEnvoy(l, 0))) format = 'envoy';
	else if (sample.filter((l) => parseJsonRec(l.trim(), 0)).length > sample.length / 2) format = 'json';
	else format = sample.some((l) => CLF.exec(l)?.[8] !== undefined) ? 'combined' : 'common';
	const recs: (Rec & { bare?: string[]; rtD?: number; rtKey?: string })[] = [];
	const skipped: number[] = [];
	let total = 0;
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		if (!l.trim() || l.startsWith('#')) continue;
		// docker logs envoy 에 섞여 나오는 Envoy 자체 로그 ([2026-12-30 15:37:28.054][1][info][main] …) 는 접속 로그가 아니다
		if (format === 'envoy' && ENVOY_SELF.test(l)) continue;
		total++;
		const r = custom ? parseCustom(custom, l, i + 1) : format === 'alb' ? parseAlb(l, i + 1) : format === 'envoy' ? parseEnvoy(l, i + 1) : format === 'json' ? parseJsonRec(l.trim(), i + 1) : parseClfLine(l, i + 1);
		if (r) recs.push(r);
		else skipped.push(i + 1);
	}
	// 단위 없는 처리 시간 (Tomcat %D, 줄 끝 숫자, JSON duration)
	let rtUnit: TimeUnit | undefined;
	let rtSource: string | undefined;
	const bare = recs.filter((r) => r.bare?.length || r.rtD !== undefined);
	if (bare.length) {
		const raw = bare.map((r) => (r.rtD !== undefined ? String(r.rtD) : r.bare![0]));
		rtUnit = opts.unit ?? guessUnit(raw.map(Number), raw.some((x) => x.includes('.')));
		rtSource = custom ? (custom.kind === 'tomcat' ? 'Tomcat %D' : '처리 시간') : '줄 끝 숫자';
		for (const r of bare) {
			const v = r.rtD ?? +r.bare![0];
			r.rt = toSec(v, rtUnit);
		}
	} else if (format === 'json') {
		const k = recs.find((r) => r.rtKey)?.rtKey;
		if (k) {
			const vals = recs.map((r) => r.rt).filter((x): x is number => x !== undefined);
			rtUnit = opts.unit ?? (/ms|millis/.test(k) ? 'ms' : /us|micro/.test(k) ? 'us' : vals.some((v) => !Number.isInteger(v)) ? 's' : guessUnit(vals, false));
			rtSource = k;
			if (rtUnit !== 's') for (const r of recs) if (r.rt !== undefined) r.rt = toSec(r.rt, rtUnit);
		}
	} else if (recs.some((r) => r.rt !== undefined)) {
		rtUnit = 's';
		rtSource = format === 'alb' ? 'request + target + response processing time' : format === 'envoy' ? '%DURATION% (ms)' : 'request_time';
	}
	for (const r of recs) delete r.bare, delete r.rtD, delete r.rtKey;
	const LABEL: Record<FormatId, string> = { combined: 'combined (nginx·Apache 기본)', common: 'common (Tomcat·Spring Boot 기본)', alb: 'AWS ALB', envoy: 'Envoy 기본 접속 로그', json: 'JSON 한 줄 로그', custom: custom ? `직접 정한 형식 (${custom.kind === 'nginx' ? 'nginx log_format' : 'Tomcat pattern'})` : '' };
	return { recs, format, formatLabel: LABEL[format], skipped, total, rtUnit, rtSource };
}

// ── 분석 ──

/** /api/orders/1001 → /api/orders/{n}, UUID·긴 16진수·이메일도 */
export function normalizePath(p: string): string {
	return (
		p
			.split('/')
			.map((s) =>
				/^\d+$/.test(s)
					? '{n}'
					: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)
						? '{uuid}'
						: /^[0-9a-f]{16,}$/i.test(s) || /^[A-Za-z0-9_-]{24,}$/.test(s)
							? '{id}'
							: /^[^@/]+@[^@/]+\.\w+$/.test(s)
								? '{email}'
								: s
			)
			.join('/') || '/'
	);
}

export const pct = (sorted: number[], q: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] : undefined);

export type EndpointStat = { key: string; method: string; path: string; count: number; s4: number; s5: number; p50?: number; p95?: number; p99?: number; max?: number; bytes: number; statuses: Record<number, number> };
export type IpStat = { ip: string; count: number; s4: number; s5: number; first?: number; last?: number; peakPerSec: number; ua?: string; scan: number };
export type Bucket = { t: number; n: number; s2: number; s3: number; s4: number; s5: number; p95?: number };
export type Finding = { level: 'error' | 'warning' | 'info' | 'success'; title: string; facts: string[]; causes: string[]; checks: { label: string; cmd: string }[]; lines: number[] };

export type Analysis = {
	count: number;
	from?: number;
	to?: number;
	statusClass: Record<'1' | '2' | '3' | '4' | '5', number>;
	statuses: { code: number; count: number; paths: [string, number][] }[];
	endpoints: EndpointStat[];
	ips: IpStat[];
	uas: [string, number][];
	/** User-Agent 를 브라우저·OS·종류(사람·봇·도구·모니터링·스캐너)로 묶은 건수 (useragent.ts) */
	uaSummary: UaSummary;
	slow: Rec[];
	buckets: Bucket[];
	bucketSec: number;
	hasRt: boolean;
	hasUpstream: boolean;
	rt?: { p50: number; p95: number; p99: number; max: number };
	bytes: number;
	findings: Finding[];
};

const SCAN_PATH = /(^|\/)(\.env|\.git|\.aws|\.ssh|wp-admin|wp-login|wp-content|xmlrpc\.php|phpmyadmin|pma|cgi-bin|boaform|HNAP1|actuator|\.DS_Store|config\.json|server-status|vendor\/phpunit|owa|solr|shell|setup\.cgi|\.well-known\/security\.txt)|\.(php|asp|aspx|jsp|cgi)$/i;
const BOT_UA = /(zgrab|masscan|nmap|nikto|sqlmap|nuclei|censys|expanse|Go-http-client|python-requests|python-urllib|aiohttp|curl\/|Wget|libwww|okhttp|Java\/|bot\b|spider|crawler|scanner|HeadlessChrome)/i;

export function analyze(p: ParseResult): Analysis {
	const recs = p.recs;
	const ts = recs.map((r) => r.t).filter((x): x is number => x !== undefined);
	const from = ts.length ? ts.reduce((a, b) => Math.min(a, b)) : undefined;
	const to = ts.length ? ts.reduce((a, b) => Math.max(a, b)) : undefined;
	const statusClass = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 } as Analysis['statusClass'];
	const byStatus = new Map<number, Map<string, number>>();
	const eps = new Map<string, EndpointStat & { rts: number[] }>();
	const ips = new Map<string, IpStat & { secs: Map<number, number> }>();
	const uas = new Map<string, number>();
	let bytes = 0;
	const allRt: number[] = [];
	for (const r of recs) {
		const sc = r.status ? String(r.status)[0] : '';
		if (sc in statusClass) statusClass[sc as keyof typeof statusClass]++;
		const np = r.path ? normalizePath(r.path) : '(없음)';
		if (r.status) {
			const m = byStatus.get(r.status) ?? new Map();
			m.set(np, (m.get(np) ?? 0) + 1);
			byStatus.set(r.status, m);
		}
		const k = `${r.method ?? '-'} ${np}`;
		let e = eps.get(k);
		if (!e) eps.set(k, (e = { key: k, method: r.method ?? '-', path: np, count: 0, s4: 0, s5: 0, bytes: 0, statuses: {}, rts: [] }));
		e.count++;
		if (sc === '4') e.s4++;
		if (sc === '5') e.s5++;
		if (r.status) e.statuses[r.status] = (e.statuses[r.status] ?? 0) + 1;
		e.bytes += r.bytes ?? 0;
		if (r.rt !== undefined) e.rts.push(r.rt), allRt.push(r.rt);
		bytes += r.bytes ?? 0;
		if (r.ip) {
			let ip = ips.get(r.ip);
			if (!ip) ips.set(r.ip, (ip = { ip: r.ip, count: 0, s4: 0, s5: 0, peakPerSec: 0, scan: 0, secs: new Map() }));
			ip.count++;
			if (sc === '4') ip.s4++;
			if (sc === '5') ip.s5++;
			if (r.t !== undefined) {
				ip.first = Math.min(ip.first ?? r.t, r.t);
				ip.last = Math.max(ip.last ?? r.t, r.t);
				const s = Math.floor(r.t / 1000);
				ip.secs.set(s, (ip.secs.get(s) ?? 0) + 1);
			}
			ip.ua ??= r.ua;
			if (r.path && SCAN_PATH.test(r.path)) ip.scan++;
		}
		if (r.ua) uas.set(r.ua, (uas.get(r.ua) ?? 0) + 1);
	}
	const endpoints: EndpointStat[] = [...eps.values()].map(({ rts, ...e }) => {
		const s = rts.sort((a, b) => a - b);
		return { ...e, p50: pct(s, 0.5), p95: pct(s, 0.95), p99: pct(s, 0.99), max: s.at(-1) };
	});
	endpoints.sort((a, b) => b.count - a.count);
	const ipList: IpStat[] = [...ips.values()].map(({ secs, ...x }) => ({ ...x, peakPerSec: secs.size ? maxOf(secs.values()) : 0 }));
	ipList.sort((a, b) => b.count - a.count);
	const statuses = [...byStatus.entries()].map(([code, m]) => ({ code, count: [...m.values()].reduce((a, b) => a + b, 0), paths: [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5) })).sort((a, b) => a.code - b.code);
	allRt.sort((a, b) => a - b);
	const hasRt = allRt.length > 0;
	const slow = hasRt ? [...recs].filter((r) => r.rt !== undefined).sort((a, b) => b.rt! - a.rt!).slice(0, 30) : [];

	// 시간 구간
	const span = from !== undefined && to !== undefined ? (to - from) / 1000 : 0;
	const bucketSec = span <= 120 ? 1 : span <= 7200 ? 60 : span <= 2 * 86400 ? 600 : 3600;
	const bm = new Map<number, Bucket & { rts: number[] }>();
	if (from !== undefined) {
		for (const r of recs) {
			if (r.t === undefined) continue;
			const k = Math.floor((r.t - from) / 1000 / bucketSec) * bucketSec;
			let b = bm.get(k);
			if (!b) bm.set(k, (b = { t: k, n: 0, s2: 0, s3: 0, s4: 0, s5: 0, rts: [] }));
			b.n++;
			const c = r.status ? Math.floor(r.status / 100) : 0;
			if (c === 2) b.s2++;
			else if (c === 3) b.s3++;
			else if (c === 4) b.s4++;
			else if (c === 5) b.s5++;
			if (r.rt !== undefined) b.rts.push(r.rt);
		}
	}
	const buckets: Bucket[] = [...bm.values()].sort((a, b) => a.t - b.t).map(({ rts, ...b }) => ({ ...b, p95: rts.length ? pct(rts.sort((x, y) => x - y), 0.95) : undefined }));

	const a: Analysis = {
		count: recs.length,
		from,
		to,
		statusClass,
		statuses,
		endpoints,
		ips: ipList,
		uas: [...uas.entries()].sort((x, y) => y[1] - x[1]).slice(0, 15),
		uaSummary: summarize(uas),
		slow,
		buckets,
		bucketSec,
		hasRt,
		hasUpstream: recs.some((r) => r.urt !== undefined),
		rt: hasRt ? { p50: pct(allRt, 0.5)!, p95: pct(allRt, 0.95)!, p99: pct(allRt, 0.99)!, max: allRt.at(-1)! } : undefined,
		bytes,
		findings: []
	};
	a.findings = findings(a, p);
	return a;
}

const fmtS = (s: number) => (s >= 1 ? `${s.toFixed(s >= 10 ? 0 : 2)}초` : `${Math.round(s * 1000)}ms`);
const pctStr = (x: number, n: number) => `${((x / n) * 100).toFixed(x / n < 0.01 ? 2 : 1)}%`;

function findings(a: Analysis, p: ParseResult): Finding[] {
	const out: Finding[] = [];
	const recs = p.recs;
	const n = a.count;
	if (!n) return out;
	const of = (code: number) => recs.filter((r) => r.status === code);
	const topPaths = (rs: Rec[], k = 3) => {
		const m = new Map<string, number>();
		for (const r of rs) {
			const key = `${r.method ?? ''} ${normalizePath(r.path ?? '')}`;
			m.set(key, (m.get(key) ?? 0) + 1);
		}
		return [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, k).map(([x, c]) => `${x} (${c})`);
	};
	const isNginx = p.format !== 'alb' && recs.some((r) => r.urt !== undefined || r.uct !== undefined);
	const s5 = a.statusClass['5'];
	if (s5) out.push({ level: s5 / n >= 0.01 ? 'error' : 'warning', title: `5xx 오류 ${s5}건 (${pctStr(s5, n)})`, facts: a.statuses.filter((s) => s.code >= 500).map((s) => `${s.code}: ${s.count}건 — ${s.paths.slice(0, 3).map(([x, c]) => `${x} (${c})`).join(', ')}`), causes: [], checks: [], lines: recs.filter((r) => (r.status ?? 0) >= 500).slice(0, 5).map((r) => r.n) });

	// Envoy: 응답 플래그가 실패 이유를 바로 적는다
	if (p.format === 'envoy') {
		const by = new Map<string, Rec[]>();
		for (const r of recs) for (const f of r.flags?.split(',') ?? []) pushTo(by, f, r);
		const order = { error: 0, warning: 1, info: 2 };
		for (const [f, rs] of [...by].sort((x, y) => order[(ENVOY_FLAGS[x[0]]?.level ?? 'info')] - order[(ENVOY_FLAGS[y[0]]?.level ?? 'info')] || y[1].length - x[1].length)) {
			const d = ENVOY_FLAGS[f];
			const ups = new Map<string, number>();
			for (const r of rs) if (r.upstream) ups.set(r.upstream, (ups.get(r.upstream) ?? 0) + 1);
			const codes = [...new Set(rs.map((r) => (r.note === '응답 코드 0 (DC)' ? 0 : r.status)))].join('·');
			out.push({
				level: d?.level ?? 'info',
				title: `Envoy ${f} ${rs.length}건: ${d?.what ?? '응답 플래그 (Envoy 문서의 access log 응답 플래그 참고)'}`,
				facts: [`응답 코드 ${codes}`, `경로: ${topPaths(rs).join(', ')}`, ...(ups.size ? [`백엔드: ${[...ups].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([u, c]) => `${u} (${c})`).join(', ')}`] : ['고른 백엔드 없음 (백엔드까지 가지 않음)'])],
				causes: d?.causes ?? [],
				checks: f === 'UH' || f === 'UF' || f === 'UO' ? [{ label: '클러스터·끝점 상태 (admin 을 열었다면)', cmd: 'curl -s localhost:9901/clusters | grep -E "health_flags|cx_connect_fail|rq_error"' }] : [],
				lines: rs.slice(0, 5).map((r) => r.n)
			});
		}
	}

	const r502 = of(502);
	if (r502.length) {
		const fast = r502.filter((r) => r.rt !== undefined && r.rt < 0.5).length;
		const noUp = r502.filter((r) => r.urt === undefined).length;
		out.push({
			level: 'error',
			title: `502 Bad Gateway ${r502.length}건: 프록시가 백엔드에서 정상 응답을 받지 못함`,
			facts: [`경로: ${topPaths(r502).join(', ')}`, ...(fast ? [`그중 ${fast}건은 0.5초 안에 실패 (연결 단계에서 바로 거절됨)`] : []), ...(isNginx && noUp ? [`${noUp}건은 업스트림 응답 시간이 없음 (백엔드에 연결조차 못 함)`] : []), ...(p.format === 'alb' ? r502.filter((r) => r.note).slice(0, 2).map((r) => `error_reason: ${r.note}`) : [])],
			causes: [
				...(p.format === 'alb' ? ['ALB: 대상 상태 코드가 없고 시간이 -1 이면 대상에 연결하지 못한 것입니다. 배포 중이면 등록 해제 지연(deregistration delay)·헬스 체크를 확인하세요. 백엔드 keep-alive 시간 초과는 ALB idle timeout(기본 60초)보다 길어야 합니다'] : []),
				'백엔드 프로세스가 죽었거나 재시작 중입니다 (배포 중 순간적인 502)', 'proxy_pass 의 주소·포트가 틀렸거나 DNS 이름을 못 찾습니다 (nginx error.log 에 connect() failed·no resolver·host not found)', '백엔드가 응답 중에 연결을 끊었습니다 (keepalive 시간 초과가 프록시보다 짧음, 응답 헤더가 너무 큼)'],
			checks: [{ label: 'nginx 오류 로그에서 원인', cmd: 'grep -E "upstream|connect\\(\\) failed|prematurely" /var/log/nginx/error.log | tail -20' }, { label: '백엔드가 떠 있는지', cmd: 'curl -sv http://백엔드:포트/actuator/health' }],
			lines: r502.slice(0, 5).map((r) => r.n)
		});
	}
	const r504 = of(504);
	if (r504.length) {
		const rts = r504.map((r) => r.rt).filter((x): x is number => x !== undefined).sort((x, y) => x - y);
		const med = pct(rts, 0.5);
		const same = rts.length >= 2 && rts.at(-1)! - rts[0] < Math.max(0.2, (med ?? 0) * 0.05);
		out.push({
			level: 'error',
			title: `504 Gateway Timeout ${r504.length}건: 백엔드가 제한 시간 안에 응답하지 않음`,
			facts: [`경로: ${topPaths(r504).join(', ')}`, ...(med !== undefined ? [`걸린 시간 ${same ? '거의 같음' : '중앙값'}: ${fmtS(med)}${same ? ' — 프록시의 제한 시간에 걸린 것' : ''}`] : [])],
			causes: [
				...(p.format === 'alb' ? ['ALB: 대상이 idle timeout(기본 60초) 안에 응답하지 않았거나 연결이 끊겼습니다'] : []),
				...(p.format === 'envoy' && med !== undefined && Math.abs(med - 15) < 1 ? ['Envoy route timeout 기본값(15초)에 걸렸습니다'] : []),
				...(med !== undefined && Math.abs(med - 60) < 2 ? ['nginx proxy_read_timeout 기본값(60초)에 걸렸습니다'] : med !== undefined && same ? [`프록시 제한 시간(약 ${fmtS(med)})에 걸렸습니다: ${p.format === 'envoy' ? 'Envoy route 의 timeout' : 'nginx proxy_read_timeout·ALB idle timeout'} 을 확인하세요`] : []),
				'백엔드에서 그 요청이 느립니다 (느린 쿼리·외부 API 대기·스레드 풀 고갈)',
				'오래 걸리는 작업이면 제한 시간을 늘리기보다 비동기(작업 접수 후 상태 조회)로 바꾸는 것이 낫습니다'
			],
			checks: [{ label: '그 시간대 백엔드 스레드 덤프', cmd: 'jcmd <PID> Thread.print > dump.txt' }],
			lines: r504.slice(0, 5).map((r) => r.n)
		});
	}
	const r499 = of(499);
	if (r499.length) {
		const rts = r499.map((r) => r.rt).filter((x): x is number => x !== undefined).sort((x, y) => x - y);
		const med = pct(rts, 0.5);
		out.push({
			level: 'warning',
			title: `499 ${r499.length}건: 클라이언트가 응답을 기다리다 먼저 끊음 (${p.format === 'envoy' ? 'Envoy 는 응답 코드 0 · DC' : 'nginx'})`,
			facts: [`경로: ${topPaths(r499).join(', ')}`, ...(med !== undefined ? [`끊기까지 중앙값 ${fmtS(med)}`] : [])],
			causes: ['클라이언트(앱·브라우저·다른 서버)의 제한 시간이 서버 처리 시간보다 짧습니다. 끊기까지 걸린 시간이 비슷하면 그것이 클라이언트 제한 시간입니다', '사용자가 페이지를 떠났거나 새로고침했습니다', '앞단 로드 밸런서의 idle timeout 이 nginx 보다 짧습니다'],
			checks: [],
			lines: r499.slice(0, 5).map((r) => r.n)
		});
	}
	const r460 = of(460);
	if (r460.length) out.push({ level: 'warning', title: `460 ${r460.length}건: 클라이언트가 ALB 의 응답 전에 연결을 끊음`, facts: [`경로: ${topPaths(r460).join(', ')}`], causes: ['클라이언트 제한 시간이 대상(백엔드) 처리 시간보다 짧습니다 (nginx 의 499 와 같음)'], checks: [], lines: r460.slice(0, 5).map((r) => r.n) });
	const r413 = of(413);
	if (r413.length) out.push({ level: 'warning', title: `413 요청 본문이 너무 큼 ${r413.length}건`, facts: [`경로: ${topPaths(r413).join(', ')}`], causes: [p.format === 'envoy' ? 'Envoy buffer 필터의 max_request_bytes 보다 큰 업로드입니다 (필터가 없으면 per_connection_buffer_limit_bytes)' : 'nginx client_max_body_size(기본 1m)보다 큰 업로드입니다', 'Spring 은 spring.servlet.multipart.max-file-size·max-request-size 도 함께 늘려야 합니다'], checks: [p.format === 'envoy' ? { label: 'Envoy buffer 필터', cmd: 'max_request_bytes: 20971520' } : { label: 'nginx 설정', cmd: 'client_max_body_size 20m;' }], lines: r413.slice(0, 5).map((r) => r.n) });
	const r429 = of(429);
	if (r429.length) out.push({ level: 'warning', title: `429 요청이 너무 많음 ${r429.length}건`, facts: [`경로: ${topPaths(r429).join(', ')}`, `IP: ${[...new Set(r429.map((r) => r.ip))].slice(0, 5).join(', ')}`], causes: ['초당 요청 제한(limit_req 등)에 걸렸습니다. 정상 사용자라면 burst 를 늘리세요'], checks: [], lines: r429.slice(0, 5).map((r) => r.n) });
	const s4 = a.statusClass['4'];
	const r404 = of(404);
	if (r404.length && r404.length / n >= 0.05) out.push({ level: 'info', title: `404 ${r404.length}건 (${pctStr(r404.length, n)})`, facts: [`많은 경로: ${topPaths(r404, 5).join(', ')}`], causes: ['스캐너가 흔한 경로를 찔러 본 것이면 무시해도 됩니다', '정상 경로가 404 면 context-path·프록시 경로(proxy_pass 끝의 /)를 확인하세요'], checks: [], lines: r404.slice(0, 3).map((r) => r.n) });
	const r401 = of(401).length + of(403).length;
	if (r401 && r401 / n >= 0.05) out.push({ level: 'info', title: `401·403 ${r401}건 (${pctStr(r401, n)})`, facts: [`경로: ${topPaths([...of(401), ...of(403)]).join(', ')}`], causes: ['토큰 만료·누락, CORS 사전 요청(OPTIONS)이 인증 필터에 걸림, CSRF'], checks: [], lines: [] });
	void s4;

	// 느린 경로
	if (a.hasRt) {
		const slowEps = a.endpoints.filter((e) => e.count >= 3 && (e.p95 ?? 0) >= 1).sort((x, y) => (y.p95 ?? 0) - (x.p95 ?? 0));
		if (slowEps.length) out.push({ level: 'warning', title: `p95 가 1초를 넘는 경로 ${slowEps.length}개`, facts: slowEps.slice(0, 5).map((e) => `${e.method} ${e.path}: p95 ${fmtS(e.p95!)}, 최대 ${fmtS(e.max!)} (${e.count}건)`), causes: ['느린 쿼리(실행 계획 도구)·외부 API 대기·큰 응답'], checks: [], lines: [] });
		// 프록시 전체 시간과 업스트림 시간 차이
		const gap = recs.filter((r) => r.rt !== undefined && r.urt !== undefined && r.rt - r.urt >= 1 && r.status !== 499);
		if (gap.length) out.push({ level: 'info', title: `백엔드는 빨랐는데 전체 시간이 1초 넘게 더 걸린 요청 ${gap.length}건`, facts: gap.slice(0, 3).map((r) => `${r.n}번 줄: 전체 ${fmtS(r.rt!)}, 백엔드 ${fmtS(r.urt!)} — ${r.method} ${r.path}`), causes: ['클라이언트가 느리게 받거나 올림 (모바일 망, 큰 응답·업로드)', '요청 본문을 받는 데 오래 걸림'], checks: [], lines: gap.slice(0, 3).map((r) => r.n) });
	}
	// 스캐너·몰린 IP
	const scanners = a.ips.filter((x) => x.scan >= 3 || (x.ua && BOT_UA.test(x.ua) && x.count >= 20));
	if (scanners.length) out.push({ level: 'info', title: `스캐너·봇으로 보이는 IP ${scanners.length}개`, facts: scanners.slice(0, 5).map((x) => `${x.ip}: ${x.count}건${x.scan ? `, 취약 경로 ${x.scan}건` : ''}${x.ua ? ` — ${x.ua.slice(0, 60)}` : ''}`), causes: ['/.env·/.git·/wp-login.php 같은 경로를 찔러 보는 자동 스캐너는 흔합니다. 응답이 404·403 이면 문제없습니다', '자주 오면 방화벽·WAF·fail2ban 으로 막으세요'], checks: [], lines: [] });
	const heavy = a.ips.filter((x) => x.count >= 50 && x.count / n >= 0.2);
	if (heavy.length && n >= 100) out.push({ level: 'info', title: '한 IP 의 요청이 많습니다', facts: heavy.slice(0, 3).map((x) => `${x.ip}: ${x.count}건 (${pctStr(x.count, n)}), 초당 최대 ${x.peakPerSec}건`), causes: ['프록시·NAT 뒤의 여러 사용자이거나(그러면 X-Forwarded-For 를 로그에 남기세요), 크롤러·부하 시험·재시도 고리'], checks: [], lines: [] });
	// 5xx 몰린 시간
	const worst = [...a.buckets].sort((x, y) => y.s5 - x.s5)[0];
	if (worst && worst.s5 >= 3 && a.buckets.length > 3 && a.from !== undefined) out.push({ level: 'info', title: '5xx 가 가장 많았던 때', facts: [`${new Date(a.from + worst.t * 1000).toISOString().replace('T', ' ').slice(0, 19)} UTC 부터 ${a.bucketSec}초 동안 ${worst.s5}건 (전체 요청 ${worst.n}건)`], causes: ['그 시각의 배포·재시작·DB 장애를 확인하세요'], checks: [], lines: [] });
	if (p.skipped.length) out.push({ level: 'info', title: `읽지 못한 줄 ${p.skipped.length}개`, facts: p.skipped.slice(0, 5).map((x) => `${x}번 줄`), causes: ['형식이 다른 줄입니다. log_format·pattern 을 넣으면 정확히 읽습니다'], checks: [], lines: p.skipped.slice(0, 5) });
	if (!out.some((f) => f.level === 'error' || f.level === 'warning')) out.unshift({ level: 'success', title: '눈에 띄는 문제가 없습니다', facts: [`요청 ${n}건, 5xx ${s5}건`], causes: [], checks: [], lines: [] });
	return out;
}

export function makeMasker(text: string): (s: string) => string {
	const { map, add } = labeler({ ip: (n) => `ip-${n}`, ip6: (n) => `ip6-${n}` }, /^(127\.0\.0\.1|0\.0\.0\.0|0:0:0:0:0:0:0:1)$/);
	for (const m of ipv4Like(text)) add(m[0], 'ip');
	for (const m of text.matchAll(/(?<![\w:])(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}(?![\w:])/gi)) add(m[0], 'ip6');
	// IPv6 의 콜론, 포트(1.2.3.4:443), 더 긴 숫자(1.2.3.4.5)는 값의 일부로 보지 않는다
	return replacer(map, { before: '[\\w.:]', after: '[\\w:]|\\.\\d' });
}
