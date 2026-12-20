/** ASCII 표, 문자 ↔ 코드 변환 */

export type Ctrl = { abbr: string; name: string; ko?: string; esc?: string };

/** 0–31, 127 제어 문자. esc 는 C 이스케이프 (Java 는 \b \t \n \f \r 만, JS 는 \v \0 도) */
export const CONTROL: Record<number, Ctrl> = {
	0: { abbr: 'NUL', name: 'Null', ko: '문자열 끝(C), 바이너리 데이터에 섞이면 문자열이 잘림', esc: '\\0' },
	1: { abbr: 'SOH', name: 'Start of Heading' },
	2: { abbr: 'STX', name: 'Start of Text', ko: '전문 통신에서 데이터 시작 표시로 씀' },
	3: { abbr: 'ETX', name: 'End of Text', ko: '전문 끝 표시. 터미널에서 Ctrl+C' },
	4: { abbr: 'EOT', name: 'End of Transmission', ko: '유닉스 터미널에서 Ctrl+D (입력 끝)' },
	5: { abbr: 'ENQ', name: 'Enquiry' },
	6: { abbr: 'ACK', name: 'Acknowledge' },
	7: { abbr: 'BEL', name: 'Bell', ko: '터미널 경고음', esc: '\\a' },
	8: { abbr: 'BS', name: 'Backspace', esc: '\\b' },
	9: { abbr: 'HT', name: 'Horizontal Tab', ko: '탭', esc: '\\t' },
	10: { abbr: 'LF', name: 'Line Feed', ko: '줄바꿈 (유닉스·macOS)', esc: '\\n' },
	11: { abbr: 'VT', name: 'Vertical Tab', esc: '\\v' },
	12: { abbr: 'FF', name: 'Form Feed', ko: '페이지 넘김', esc: '\\f' },
	13: { abbr: 'CR', name: 'Carriage Return', ko: '줄 처음으로. Windows 줄바꿈은 CR LF', esc: '\\r' },
	14: { abbr: 'SO', name: 'Shift Out' },
	15: { abbr: 'SI', name: 'Shift In' },
	16: { abbr: 'DLE', name: 'Data Link Escape' },
	17: { abbr: 'DC1', name: 'Device Control 1 (XON)', ko: '흐름 제어 재개. Ctrl+Q' },
	18: { abbr: 'DC2', name: 'Device Control 2' },
	19: { abbr: 'DC3', name: 'Device Control 3 (XOFF)', ko: '흐름 제어 정지. Ctrl+S 로 터미널이 멈춘 듯 보일 때 원인' },
	20: { abbr: 'DC4', name: 'Device Control 4' },
	21: { abbr: 'NAK', name: 'Negative Acknowledge' },
	22: { abbr: 'SYN', name: 'Synchronous Idle' },
	23: { abbr: 'ETB', name: 'End of Transmission Block' },
	24: { abbr: 'CAN', name: 'Cancel' },
	25: { abbr: 'EM', name: 'End of Medium' },
	26: { abbr: 'SUB', name: 'Substitute', ko: 'Windows 텍스트 파일 끝(EOF) 표시. Ctrl+Z' },
	27: { abbr: 'ESC', name: 'Escape', ko: 'ANSI 색상·커서 제어 시퀀스의 시작 (\\x1b[31m)', esc: '\\e' },
	28: { abbr: 'FS', name: 'File Separator' },
	29: { abbr: 'GS', name: 'Group Separator', ko: 'GS1 바코드에서 항목 구분자' },
	30: { abbr: 'RS', name: 'Record Separator', ko: '레코드 구분자. JSON Text Sequences(RFC 7464)에서 씀' },
	31: { abbr: 'US', name: 'Unit Separator', ko: '필드 구분자. 데이터에 쉼표·탭이 섞일 때 구분자로 쓰기도 함' },
	127: { abbr: 'DEL', name: 'Delete' }
};

/** HTML 이름 있는 엔티티: ASCII 기호 + Latin-1(160–255) */
const LATIN1_NAMES =
	'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(
		' '
	);
export const ENTITY: Record<number, string> = { 34: 'quot', 38: 'amp', 39: 'apos', 60: 'lt', 62: 'gt' };
LATIN1_NAMES.forEach((n, i) => (ENTITY[160 + i] = n));
const ENTITY_CP = new Map(Object.entries(ENTITY).map(([cp, n]) => [n, Number(cp)]));
// 자주 보이는 것 몇 개 더
for (const [n, cp] of [
	['hellip', 0x2026],
	['mdash', 0x2014],
	['ndash', 0x2013],
	['lsquo', 0x2018],
	['rsquo', 0x2019],
	['ldquo', 0x201c],
	['rdquo', 0x201d],
	['bull', 0x2022],
	['middot', 0xb7],
	['trade', 0x2122],
	['euro', 0x20ac],
	['larr', 0x2190],
	['rarr', 0x2192],
	['zwj', 0x200d],
	['zwnj', 0x200c]
] as [string, number][])
	ENTITY_CP.set(n, cp);

/** windows-1252 의 0x80–0x9F (나머지 128–255 는 Latin-1 과 같다). 빈 칸은 정의되지 않음 */
export const CP1252: Record<number, number> = {
	0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d,
	0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178
};

export type Row = {
	dec: number;
	hex: string;
	oct: string;
	bin: string;
	char: string; // 보여 줄 글자 (제어 문자는 약어)
	ctrl?: Ctrl;
	caret?: string; // ^C
	entity?: string;
	kind: 'control' | 'space' | 'digit' | 'upper' | 'lower' | 'symbol' | 'latin1';
	cp1252?: string; // 128–255: windows-1252 로 읽은 글자 (다르면)
	mojibake?: string; // 이 Latin-1 글자를 UTF-8 로 저장하고 windows-1252 로 잘못 읽은 모양
};

/** 정의되지 않은 0x81·0x8D·0x8F·0x90·0x9D 는 브라우저처럼 같은 번호의 C1 제어 문자로 읽는다 */
const cp1252Char = (b: number) => String.fromCodePoint(CP1252[b] ?? b);

export function row(n: number): Row {
	const r: Row = {
		dec: n,
		hex: n.toString(16).toUpperCase().padStart(2, '0'),
		oct: n.toString(8).padStart(3, '0'),
		bin: n.toString(2).padStart(8, '0'),
		char: String.fromCharCode(n),
		kind: 'symbol'
	};
	if (n < 32 || n === 127) {
		r.kind = 'control';
		r.ctrl = CONTROL[n];
		r.char = r.ctrl.abbr;
		r.caret = n === 127 ? '^?' : '^' + String.fromCharCode(n + 64);
	} else if (n === 32) {
		r.kind = 'space';
		r.char = 'SP';
	} else if (n >= 48 && n <= 57) r.kind = 'digit';
	else if (n >= 65 && n <= 90) r.kind = 'upper';
	else if (n >= 97 && n <= 122) r.kind = 'lower';
	else if (n >= 128) {
		r.kind = 'latin1';
		if (n < 160) r.char = '';
		else if (n === 160) r.char = 'NBSP';
		else if (n === 173) r.char = 'SHY';
		const c = cp1252Char(n);
		if (n < 160) r.cp1252 = CP1252[n] ? c : '';
		if (n >= 160) {
			const u8 = new TextEncoder().encode(String.fromCharCode(n));
			r.mojibake = [...u8].map(cp1252Char).join('');
		}
	}
	if (ENTITY[n]) r.entity = `&${ENTITY[n]};`;
	return r;
}

export const ASCII = Array.from({ length: 128 }, (_, i) => row(i));
export const EXTENDED = Array.from({ length: 128 }, (_, i) => row(128 + i));

export function searchRows(q: string, rows: Row[]): Row[] {
	const s = q.trim();
	if (!s) return rows;
	const l = s.toLowerCase();
	// 글자 하나: 그 글자
	if ([...s].length === 1 && !/\d/.test(s)) return rows.filter((r) => String.fromCharCode(r.dec) === s);
	const num = /^0x([0-9a-f]+)$/i.exec(s) ?? /^\\x([0-9a-f]{1,2})$/i.exec(s);
	if (num) return rows.filter((r) => r.dec === parseInt(num[1], 16));
	if (/^\d+$/.test(s)) return rows.filter((r) => r.dec === Number(s) || String(r.dec).startsWith(s));
	if (/^\^.$/.test(s)) return rows.filter((r) => r.caret === s.toUpperCase());
	if (/^\\[0abtnvfre]$/.test(s)) return rows.filter((r) => r.ctrl?.esc === s);
	return rows.filter((r) => [r.ctrl?.abbr, r.ctrl?.name, r.ctrl?.ko, r.entity, r.hex].some((x) => x?.toLowerCase().includes(l)));
}

// ── 문자 → 코드 ──

export type Unit = 'cp' | 'utf8' | 'utf16';
export type Fmt = { key: string; label: string; units: Unit[]; fn: (s: string, unit: Unit) => string; note?: (s: string) => string | null };

/** HTML 숫자 참조로 그대로 되돌아오지 않는 글자: NUL 은 U+FFFD, 0x80–0x9F 는 windows-1252 글자로, 제어 문자는 파싱 오류 */
const htmlNote = (s: string) =>
	/[\0-\x08\x0b\x0e-\x1f\x7f-\x9f]/.test(s) ? 'NUL·제어 문자는 HTML 에서 그대로 읽히지 않습니다 (&#0; → U+FFFD, &#128;–&#159; → €‚ƒ 같은 windows-1252 글자)' : null;

function units(s: string, unit: Unit): number[] {
	if (unit === 'utf8') return [...new TextEncoder().encode(s)];
	if (unit === 'utf16') return Array.from({ length: s.length }, (_, i) => s.charCodeAt(i));
	return [...s].map((c) => c.codePointAt(0)!);
}
const SHORT_ESC: Record<string, number> = { n: 10, r: 13, t: 9, v: 11, f: 12, a: 7, b: 8, e: 27, '"': 34, "'": 39, '\\': 92 };
const JAVA_SHORT: Record<number, string> = { 0x0a: '\\n', 0x0d: '\\r', 0x22: '\\"', 0x5c: '\\\\' };
const hx = (n: number, w = 2) => n.toString(16).toUpperCase().padStart(w, '0');
const join = (xs: number[], f: (n: number) => string, sep = ' ') => xs.map(f).join(sep);

export const FORMATS: Fmt[] = [
	{ key: 'dec', label: '10진수', units: ['cp', 'utf8', 'utf16'], fn: (s, u) => join(units(s, u), String) },
	{ key: 'hex', label: '16진수', units: ['cp', 'utf8', 'utf16'], fn: (s, u) => join(units(s, u), (n) => hx(n, u === 'utf16' ? 4 : 2)) },
	{ key: '0x', label: '0x 배열', units: ['cp', 'utf8', 'utf16'], fn: (s, u) => join(units(s, u), (n) => '0x' + hx(n, u === 'utf16' ? 4 : 2), ', ') },
	{ key: 'oct', label: '8진수', units: ['cp', 'utf8', 'utf16'], fn: (s, u) => join(units(s, u), (n) => n.toString(8)) },
	{ key: 'bin', label: '2진수', units: ['cp', 'utf8', 'utf16'], fn: (s, u) => join(units(s, u), (n) => n.toString(2).padStart(u === 'utf8' ? 8 : n > 0xff ? 16 : 8, '0')) },
	{ key: 'U+', label: 'U+ 코드포인트', units: ['cp'], fn: (s) => join(units(s, 'cp'), (n) => 'U+' + hx(n, 4)) },
	// Java 는 소스를 읽기 전에 \u 부터 풀므로 따옴표·역슬래시·줄바꿈은 \u 로 쓰면 컴파일이 안 된다: 짧은 이스케이프로 (JS 도 같음)
	{ key: '\\u', label: 'Java · JS \\u', units: ['utf16'], fn: (s) => join(units(s, 'utf16'), (n) => JAVA_SHORT[n] ?? '\\u' + hx(n, 4).toLowerCase(), '') },
	{ key: '\\u{}', label: 'JS \\u{…} · Rust', units: ['cp'], fn: (s) => join(units(s, 'cp'), (n) => `\\u{${hx(n, 1).toLowerCase()}}`, '') },
	{ key: '\\U', label: 'Python \\U', units: ['cp'], fn: (s) => join(units(s, 'cp'), (n) => (n > 0xffff ? '\\U' + hx(n, 8).toLowerCase() : n > 0xff ? '\\u' + hx(n, 4).toLowerCase() : n < 0x20 || n > 0x7e ? '\\x' + hx(n).toLowerCase() : n === 0x5c || n === 0x27 || n === 0x22 ? '\\' + String.fromCharCode(n) : String.fromCharCode(n)), '') },
	{ key: '\\x', label: 'C · Python 바이트 \\x', units: ['utf8'], fn: (s) => join(units(s, 'utf8'), (n) => '\\x' + hx(n).toLowerCase(), '') },
	{ key: '%', label: '퍼센트 인코딩', units: ['utf8'], fn: (s) => join(units(s, 'utf8'), (n) => '%' + hx(n), '') },
	{ key: '&#', label: 'HTML 10진 &#…;', units: ['cp'], fn: (s) => join(units(s, 'cp'), (n) => `&#${n};`, ''), note: htmlNote },
	{ key: '&#x', label: 'HTML 16진 &#x…;', units: ['cp'], fn: (s) => join(units(s, 'cp'), (n) => `&#x${hx(n, 1)};`, ''), note: htmlNote },
	{ key: 'css', label: 'CSS content', units: ['cp'], fn: (s) => '"' + join(units(s, 'cp'), (n) => '\\' + hx(n, 1).toLowerCase() + ' ', '').trimEnd() + '"', note: (s) => (s.includes('\0') ? 'CSS 는 \\0 을 U+FFFD 로 읽습니다' : null) }
];

// ── 코드 → 문자 ──

export type Decoded = { text: string; tokens: { src: string; cp?: number; bytes?: number[]; error?: string; note?: string }[]; error?: string };

/** 섞여 있어도 되는 표기들을 차례로 읽는다. 숫자만 있으면 base 진법의 코드포인트(또는 bytes 면 UTF-8 바이트).
 * \ooo 8진은 C·git(core.quotepath)처럼 UTF-8 바이트로 읽는다 ("\355\225\234" → 한) */
export function decode(input: string, opts: { base: 10 | 16 | 8 | 2; bytes: boolean } = { base: 10, bytes: false }): Decoded {
	const tokens: Decoded['tokens'] = [];
	const re =
		/U\+([0-9a-f]{1,6})|\\u\{([0-9a-f]{1,6})\}|\\U([0-9a-f]{8})|\\u([0-9a-f]{4})|\\x\{?([0-9a-f]{1,2})\}?|%([0-9a-f]{2})|&#x([0-9a-f]+);?|&#(\d+);?|&([a-z][a-z0-9]*);|0x([0-9a-f]+)|0b([01]+)|\\([0-7]{1,3})|\\([nrtvfabe"'\\])|([0-9a-f]+)/giy;
	let pending: number[] = []; // UTF-8 바이트 모으기
	let pendingAllX = true; // 모은 바이트가 모두 \x 에서 왔는지 (% 는 언제나 바이트)
	let surrogate: number | null = null;
	let text = '';
	const flushBytes = () => {
		if (!pending.length) return;
		const bytes = pending;
		const allX = pendingAllX;
		pending = [];
		pendingAllX = true;
		const s = new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes));
		// UTF-8 이 아닌 \x 는 Python·JS 문자열의 \xe9 (= U+00E9) 로: 바이트마다 코드포인트
		if (s.includes('�') && allX && !bytes.some((b, i) => b === 0xef && bytes[i + 1] === 0xbf && bytes[i + 2] === 0xbd)) {
			for (const b of bytes) {
				text += String.fromCharCode(b);
				tokens.push({ src: '\\x' + hx(b).toLowerCase(), cp: b, note: 'UTF-8 이 아니라 Python·JS 문자열의 \\x(코드포인트)로 읽음' });
			}
			return;
		}
		text += s;
		tokens.push({ src: bytes.map((b) => hx(b)).join(' '), bytes, cp: s.codePointAt(0), error: s.includes('�') ? '올바른 UTF-8 이 아님' : undefined });
	};
	const pushCp = (cp: number, src: string) => {
		flushBytes();
		if (cp >= 0xd800 && cp <= 0xdbff) {
			if (surrogate !== null) text += '�';
			surrogate = cp;
			tokens.push({ src, cp });
			return;
		}
		if (cp >= 0xdc00 && cp <= 0xdfff && surrogate !== null) {
			const full = (surrogate - 0xd800) * 0x400 + (cp - 0xdc00) + 0x10000;
			surrogate = null;
			text += String.fromCodePoint(full);
			tokens.push({ src, cp: full });
			return;
		}
		if (surrogate !== null) {
			text += '�';
			surrogate = null;
		}
		if (cp > 0x10ffff) {
			tokens.push({ src, error: '유니코드 범위(U+10FFFF)를 넘음' });
			return;
		}
		text += String.fromCodePoint(cp);
		tokens.push({ src, cp });
	};
	let i = 0;
	while (i < input.length) {
		const ch = input[i];
		if (/[\s,;[\]{}()]/.test(ch) || (ch === '"' || ch === "'")) {
			i++;
			continue;
		}
		re.lastIndex = i;
		const m = re.exec(input);
		if (!m) return { text, tokens, error: `${i + 1}번째 글자 "${input.slice(i, i + 12)}" 를 읽을 수 없습니다` };
		i = re.lastIndex;
		const [src, up, ub, bigU, u4, bx, pct, ex, ed, name, h0x, b0b, oct, short, plain] = m;
		if (up) pushCp(parseInt(up, 16), src);
		else if (ub) pushCp(parseInt(ub, 16), src);
		else if (bigU) pushCp(parseInt(bigU, 16), src);
		else if (u4) pushCp(parseInt(u4, 16), src);
		else if (bx) pending.push(parseInt(bx, 16));
		else if (short) pushCp(SHORT_ESC[short], src);
		else if (oct) {
			const n = parseInt(oct, 8);
			if (n > 255) return { text, tokens, error: `\\${oct} 는 바이트(0–377)가 아닙니다` };
			pending.push(n);
			pendingAllX = false;
		}
		else if (pct) {
			pending.push(parseInt(pct, 16));
			pendingAllX = false;
		}
		else if (ex) pushCp(parseInt(ex, 16), src);
		else if (ed) pushCp(parseInt(ed, 10), src);
		else if (name) {
			const cp = ENTITY_CP.get(name);
			if (cp === undefined) return { text, tokens, error: `알 수 없는 HTML 엔티티 &${name};` };
			pushCp(cp, src);
		} else if (h0x || b0b || plain) {
			const n = h0x ? parseInt(h0x, 16) : b0b ? parseInt(b0b, 2) : parseInt(plain, opts.base);
			if (Number.isNaN(n) || (plain && opts.base !== 16 && !new RegExp(`^[0-${Math.min(opts.base, 10) - 1}]+$`).test(plain)))
				return { text, tokens, error: `"${src}" 는 ${opts.base}진수가 아닙니다` };
			if (opts.bytes) {
				if (n > 255) return { text, tokens, error: `${src} 는 바이트(0–255)가 아닙니다` };
				pending.push(n);
				pendingAllX = false;
			} else pushCp(n, src);
		}
	}
	flushBytes();
	if (surrogate !== null) text += '�';
	return { text, tokens };
}

export const codeLabel = (cp: number) => 'U+' + hx(cp, 4);
