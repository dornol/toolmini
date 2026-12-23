/** URL 퍼센트 인코딩 / 디코딩 / 파싱 */

export type Charset = 'utf-8' | 'euc-kr' | 'cp949';
export const CHARSETS: { id: Charset; label: string }[] = [
	{ id: 'utf-8', label: 'UTF-8' },
	{ id: 'euc-kr', label: 'EUC-KR' },
	{ id: 'cp949', label: 'CP949 (MS949)' }
];
/** EUC-KR 레이블로 디코딩하면 브라우저는 CP949(확장 완성형 포함)로 읽는다 */
const decoderLabel = (c: Charset) => (c === 'utf-8' ? 'utf-8' : 'euc-kr');
export type EncodeMode = 'component' | 'rfc3986' | 'form' | 'uri' | 'all';

export const ENCODE_MODES: { id: EncodeMode; label: string; desc: string }[] = [
	{ id: 'component', label: 'encodeURIComponent', desc: 'JS 기본. 쿼리 값·경로 조각용. ! \' ( ) * ~ 는 그대로' },
	{ id: 'rfc3986', label: 'RFC 3986', desc: '영문·숫자·- . _ ~ 만 남김 (OAuth 서명, AWS SigV4)' },
	{ id: 'form', label: '폼 (Java URLEncoder)', desc: '공백을 +로. application/x-www-form-urlencoded, Java URLEncoder.encode' },
	{ id: 'uri', label: 'encodeURI', desc: 'URL 전체용. : / ? # & = 등 구분 문자는 그대로' },
	{ id: 'all', label: '모든 문자', desc: '영문·숫자까지 전부 %XX' }
];

const UNRESERVED_3986 = /[A-Za-z0-9\-._~]/;
const KEEP: Record<EncodeMode, RegExp> = {
	component: /[A-Za-z0-9\-._~!'()*]/,
	rfc3986: UNRESERVED_3986,
	form: /[A-Za-z0-9\-._*]/,
	uri: /[A-Za-z0-9\-._~!'()*;/?:@&=+$,#]/,
	all: /(?!)/
};

// ── CP949 인코딩 표: 브라우저에 인코더가 없어 디코더로 역표를 만든다.
//    EUC-KR(KS X 1001)은 두 바이트 모두 0xA1 이상인 영역만 쓴다 (Java "EUC-KR"과 같음) ──
let eucKrTable: Map<string, number[]> | null = null;
function eucKr(): Map<string, number[]> {
	if (eucKrTable) return eucKrTable;
	const dec = new TextDecoder('euc-kr');
	const m = new Map<string, number[]>();
	for (let lead = 0x81; lead <= 0xfe; lead++) {
		for (let trail = 0x41; trail <= 0xfe; trail++) {
			const ch = dec.decode(new Uint8Array([lead, trail]));
			if (ch.length === 1 && ch !== '�' && !m.has(ch)) m.set(ch, [lead, trail]);
		}
	}
	return (eucKrTable = m);
}

export function toBytes(s: string, charset: Charset): { bytes: number[]; unmappable: string[] } {
	if (charset === 'utf-8') return { bytes: [...new TextEncoder().encode(s)], unmappable: [] };
	const t = eucKr();
	const strict = charset === 'euc-kr';
	const bytes: number[] = [];
	const unmappable: string[] = [];
	for (const ch of s) {
		const c = ch.codePointAt(0)!;
		if (c < 0x80) bytes.push(c);
		else {
			const b = t.get(ch);
			if (b && !(strict && (b[0] < 0xa1 || b[1] < 0xa1))) bytes.push(...b);
			else {
				unmappable.push(ch);
				bytes.push(0x3f); // '?' — Java String.getBytes()와 같은 대체
			}
		}
	}
	return { bytes, unmappable: [...new Set(unmappable)] };
}

const hex = (b: number) => '%' + b.toString(16).toUpperCase().padStart(2, '0');
// 글자마다 TextEncoder 를 새로 만들고 %XX 를 그때그때 만들면 2만 줄(2MB)에 모드 5개를 돌려 3초 넘게 걸렸다
const HEX_UP = Array.from({ length: 256 }, (_, b) => hex(b));
const HEX_LOW = HEX_UP.map((x) => x.toLowerCase());
const utf8 = new TextEncoder();

/** 쪼개진 서로게이트(짝 없는 반쪽)는 TextEncoder 처럼 U+FFFD 로 */
export function encode(s: string, mode: EncodeMode, charset: Charset = 'utf-8', lowercase = false) {
	const keep = KEEP[mode];
	const H = lowercase ? HEX_LOW : HEX_UP;
	const parts: string[] = [];
	const unmappable = new Set<string>();
	const buf = new Uint8Array(4);
	for (const ch of s) {
		if (ch.length === 1 && keep.test(ch)) parts.push(ch);
		else if (mode === 'form' && ch === ' ') parts.push('+');
		else if (charset === 'utf-8') {
			const { written } = utf8.encodeInto(ch, buf);
			for (let i = 0; i < written; i++) parts.push(H[buf[i]]);
		} else {
			const r = toBytes(ch, charset);
			for (const u of r.unmappable) unmappable.add(u);
			for (const b of r.bytes) parts.push(H[b]);
		}
	}
	return { text: parts.join(''), unmappable: [...unmappable] };
}

export type DecodeResult = { text: string; invalidEscapes: number; invalidBytes: boolean };

/** 잘못된 %는 그대로 두고, 바이트로 모았다가 문자셋으로 디코딩한다 */
export function decode(s: string, plusAsSpace: boolean, charset: Charset = 'utf-8'): DecodeResult {
	const fatal = new TextDecoder(decoderLabel(charset), { fatal: true });
	const lax = new TextDecoder(decoderLabel(charset));
	let out = '';
	let invalidEscapes = 0;
	let invalidBytes = false;
	let buf: number[] = [];
	const flush = () => {
		if (!buf.length) return;
		const u = new Uint8Array(buf);
		try {
			out += fatal.decode(u);
		} catch {
			invalidBytes = true;
			out += lax.decode(u);
		}
		buf = [];
	};
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c === '%' && /^[0-9a-fA-F]{2}$/.test(s.slice(i + 1, i + 3))) {
			buf.push(parseInt(s.slice(i + 1, i + 3), 16));
			i += 2;
			continue;
		}
		flush();
		if (c === '%') invalidEscapes++;
		out += plusAsSpace && c === '+' ? ' ' : c;
	}
	flush();
	return { text: out, invalidEscapes, invalidBytes };
}

/** 여러 번 인코딩된 문자열(%2520 등)을 단계별로 */
export function decodeLayers(s: string, plusAsSpace: boolean, charset: Charset, max = 5): string[] {
	const layers: string[] = [];
	let cur = s;
	for (let i = 0; i < max; i++) {
		if (!/%[0-9a-fA-F]{2}/.test(cur) && !(plusAsSpace && cur.includes('+'))) break;
		const next = decode(cur, plusAsSpace, charset).text;
		if (next === cur) break;
		layers.push(next);
		cur = next;
		plusAsSpace = false; // + → 공백은 첫 단계만 (안쪽 +는 원래 문자)
	}
	return layers;
}

// ── 퓨니코드 (RFC 3492) 디코딩: 한글 도메인 표시용 ──

export function punycodeDecode(input: string): string {
	const base = 36, tMin = 1, tMax = 26, skew = 38, damp = 700;
	const out: number[] = [];
	const d = input.lastIndexOf('-');
	for (let j = 0; j < Math.max(d, 0); j++) out.push(input.charCodeAt(j));
	let n = 128, i = 0, bias = 72;
	const adapt = (delta: number, num: number, first: boolean) => {
		delta = first ? Math.floor(delta / damp) : delta >> 1;
		delta += Math.floor(delta / num);
		let k = 0;
		while (delta > ((base - tMin) * tMax) >> 1) {
			delta = Math.floor(delta / (base - tMin));
			k += base;
		}
		return k + Math.floor(((base - tMin + 1) * delta) / (delta + skew));
	};
	for (let idx = d > 0 ? d + 1 : 0; idx < input.length; ) {
		const oldi = i;
		for (let w = 1, k = base; ; k += base) {
			if (idx >= input.length) throw new Error('잘못된 퓨니코드');
			const c = input.charCodeAt(idx++);
			const digit = c - 48 < 10 ? c - 22 : c - 65 < 26 ? c - 65 : c - 97 < 26 ? c - 97 : base;
			if (digit >= base) throw new Error('잘못된 퓨니코드');
			i += digit * w;
			const t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
			if (digit < t) break;
			w *= base - t;
		}
		bias = adapt(i - oldi, out.length + 1, oldi === 0);
		n += Math.floor(i / (out.length + 1));
		i %= out.length + 1;
		out.splice(i++, 0, n);
	}
	return String.fromCodePoint(...out);
}

export function hostToUnicode(host: string): string {
	return host
		.split('.')
		.map((l) => {
			if (!/^xn--/i.test(l)) return l;
			try {
				return punycodeDecode(l.slice(4).toLowerCase());
			} catch {
				return l;
			}
		})
		.join('.');
}

// ── URL 분해 ──

export type Param = { key: string; value: string; hasEq: boolean; raw: string };

/** 원문을 보존하며 쿼리를 나눈다 (중복 키·빈 값·= 없는 키 유지) */
export function parseQuery(q: string, charset: Charset = 'utf-8'): Param[] {
	const s = q.replace(/^\?/, '');
	if (!s) return [];
	return s
		.split('&')
		.filter((p) => p !== '')
		.map((raw) => {
			const eq = raw.indexOf('=');
			const k = eq < 0 ? raw : raw.slice(0, eq);
			const v = eq < 0 ? '' : raw.slice(eq + 1);
			return { key: decode(k, true, charset).text, value: decode(v, true, charset).text, hasEq: eq >= 0, raw };
		});
}

export function buildQuery(params: { key: string; value: string; hasEq?: boolean }[], spaceAsPlus: boolean, charset: Charset = 'utf-8'): string {
	const enc = (s: string) => encode(s, spaceAsPlus ? 'form' : 'rfc3986', charset).text;
	return params.map((p) => (p.hasEq === false && p.value === '' ? enc(p.key) : `${enc(p.key)}=${enc(p.value)}`)).join('&');
}

export type UrlParts = {
	href: string;
	scheme: string;
	username: string;
	password: string;
	host: string; // ASCII (퓨니코드)
	hostUnicode: string;
	port: string;
	defaultPort: boolean;
	path: string;
	segments: string[];
	query: string; // 원문 (? 제외)
	params: Param[];
	fragment: string;
	origin: string;
	warnings: string[];
};

const DEFAULT_PORT: Record<string, string> = { 'http:': '80', 'https:': '443', 'ws:': '80', 'wss:': '443', 'ftp:': '21' };

export function parseUrl(input: string, charset: Charset = 'utf-8'): { ok: true; parts: UrlParts } | { ok: false; error: string } {
	let s = input.trim();
	if (!s) return { ok: false, error: 'URL을 입력하세요' };
	const warnings: string[] = [];
	if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) {
		if (/^[\w.-]+\.[a-z]{2,}([:/?#]|$)/i.test(s)) {
			s = 'https://' + s;
			warnings.push('스킴이 없어 https://를 붙여 해석했습니다');
		} else return { ok: false, error: '올바른 URL이 아닙니다 (예: https://example.com/path?a=1)' };
	}
	let u: URL;
	try {
		u = new URL(s);
	} catch {
		return { ok: false, error: '올바른 URL이 아닙니다' };
	}
	// 쿼리·프래그먼트 원문은 URL 객체가 정규화하기 전 문자열에서 직접 자른다
	const hashAt = s.indexOf('#');
	const fragmentRaw = hashAt >= 0 ? s.slice(hashAt + 1) : '';
	const beforeHash = hashAt >= 0 ? s.slice(0, hashAt) : s;
	const qAt = beforeHash.indexOf('?');
	const queryRaw = qAt >= 0 ? beforeHash.slice(qAt + 1) : '';
	if (u.password) warnings.push('URL에 비밀번호가 들어 있습니다 — 로그·리퍼러로 유출될 수 있습니다');
	if (/\s/.test(input.trim())) warnings.push('공백 문자가 들어 있습니다 — %20 등으로 인코딩해야 합니다');
	if (/[^\x00-\x7f]/.test(queryRaw + u.pathname)) warnings.push('인코딩되지 않은 비ASCII 문자가 있습니다');
	const path = decode(u.pathname, false, charset).text;
	return {
		ok: true,
		parts: {
			href: u.href,
			scheme: u.protocol.replace(/:$/, ''),
			username: decode(u.username, false, charset).text,
			password: decode(u.password, false, charset).text,
			host: u.hostname,
			hostUnicode: hostToUnicode(u.hostname),
			port: u.port || DEFAULT_PORT[u.protocol] || '',
			defaultPort: !u.port,
			path,
			segments: u.pathname.split('/').slice(1).map((x) => decode(x, false, charset).text),
			query: queryRaw,
			params: parseQuery(queryRaw, charset),
			fragment: decode(fragmentRaw, false, charset).text,
			origin: u.origin,
			warnings
		}
	};
}

/** 편집한 조각으로 URL을 다시 조립 */
export function buildUrl(p: { scheme: string; username: string; password: string; host: string; port: string; path: string; query: string; fragment: string }, charset: Charset = 'utf-8'): string {
	const auth = p.username ? encode(p.username, 'rfc3986', charset).text + (p.password ? ':' + encode(p.password, 'rfc3986', charset).text : '') + '@' : '';
	const port = p.port && p.port !== DEFAULT_PORT[p.scheme + ':'] ? ':' + p.port : '';
	const path = p.path
		.split('/')
		.map((seg) => encode(seg, 'component', charset).text.replace(/%3A/gi, ':').replace(/%40/gi, '@'))
		.join('/');
	const host = /[^\x00-\x7f]/.test(p.host) ? new URL('http://' + p.host).hostname : p.host;
	return `${p.scheme}://${auth}${host}${port}${path.startsWith('/') || !path ? path : '/' + path}${p.query ? '?' + p.query : ''}${p.fragment ? '#' + encode(p.fragment, 'uri', charset).text.replace(/#/g, '%23') : ''}`;
}
