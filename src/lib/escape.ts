// 문자열 이스케이프·풀기: JSON·Java·JavaScript·Python·HTML·XML·SQL·셸·정규식·CSV.
// 각 언어가 실제로 읽는 결과와 맞춘다 (tests/fixtures/escape: javac·node·Python ast·html·shlex·csv·sqlite·bash·Pattern)

export type EscKey = 'json' | 'java' | 'js' | 'python' | 'html' | 'xml' | 'sql' | 'mysql' | 'shell' | 'regex-js' | 'regex-java' | 'csv';
export type EscOptions = {
	/** ASCII 밖의 문자도 \uXXXX 로 (JSON·Java·JS·Python) */
	ascii?: boolean;
	/** 앞뒤에 따옴표를 붙인다 */
	quote?: boolean;
};
export class UnescapeError extends Error {
	constructor(
		message: string,
		public index: number
	) {
		super(`${index + 1}번째 글자: ${message}`);
	}
}

const hex = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, '0');
const u4 = (c: number) => '\\u' + hex(c, 4);
/** 보충 문자는 서로게이트 두 개로 */
const uEsc = (ch: string) => [...ch].map((c) => (c.length === 2 ? u4(c.charCodeAt(0)) + u4(c.charCodeAt(1)) : u4(c.charCodeAt(0)))).join('');
const isCtl = (c: number) => c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029;

function cStyle(s: string, map: Record<string, string>, o: EscOptions, other: (ch: string, c: number) => string): string {
	let out = '';
	for (const ch of s) {
		const c = ch.codePointAt(0)!;
		if (map[ch] !== undefined) out += map[ch];
		else if (isCtl(c) || (o.ascii && c > 0x7e)) out += other(ch, c);
		else out += ch;
	}
	return out;
}

export function escape(s: string, key: EscKey, o: EscOptions = {}): string {
	switch (key) {
		case 'json': {
			const r = cStyle(s, { '"': '\\"', '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' }, o, (ch) => uEsc(ch));
			return o.quote ? `"${r}"` : r;
		}
		case 'java': {
			const r = cStyle(s, { '"': '\\"', '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' }, o, (ch) => uEsc(ch));
			return o.quote ? `"${r}"` : r;
		}
		case 'js': {
			const r = cStyle(s, { "'": "\\'", '"': '\\"', '`': '\\`', '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\v': '\\v' }, o, (ch, c) => (c <= 0xff ? '\\x' + hex(c, 2) : uEsc(ch)));
			return o.quote ? `'${r}'` : r;
		}
		case 'python': {
			const r = cStyle(s, { "'": "\\'", '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' }, o, (ch, c) => (c <= 0xff ? '\\x' + hex(c, 2).toLowerCase() : c <= 0xffff ? '\\u' + hex(c, 4).toLowerCase() : '\\U' + hex(c, 8).toLowerCase()));
			return o.quote ? `'${r}'` : r;
		}
		case 'html':
			return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
		case 'xml':
			// 탭·줄바꿈·CR 은 속성 값에서 공백으로, CR 은 글에서도 \n 으로 바뀌어 문자 참조로
			return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;').replace(/[\t\n\r]/g, (c) => `&#${c.charCodeAt(0)};`);
		case 'sql': {
			const r = s.replace(/'/g, "''");
			return o.quote ? `'${r}'` : r;
		}
		case 'mysql': {
			// MySQL 기본 모드(NO_BACKSLASH_ESCAPES 꺼짐): 역슬래시도 이스케이프 문자
			const r = s.replace(/[\\'"\0\n\r\x1a]/g, (c) => ({ '\\': '\\\\', "'": "\\'", '"': '\\"', '\0': '\\0', '\n': '\\n', '\r': '\\r', '\x1a': '\\Z' })[c]!);
			return o.quote ? `'${r}'` : r;
		}
		case 'shell':
			// 작은따옴표 안은 아무것도 풀지 않는다. 작은따옴표만 '\'' 로 끊어 넣는다
			return s === '' ? "''" : /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
		case 'regex-js':
			// u 플래그에서 \- 같은 쓸데없는 이스케이프는 문법 오류라 꼭 필요한 것만 (RegExp.escape 와 달리 읽기 쉽게)
			return s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
		case 'regex-java':
			return s.replace(/[\\^$.*+?()[\]{}|<>=!-]/g, '\\$&');
		case 'csv':
			return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
	}
}

/** 그 형식에 담을 수 없거나 조심할 문자 */
export function escapeNotes(s: string, key: EscKey): string[] {
	const n: string[] = [];
	const ctl = [...new Set(s.match(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g) ?? [])];
	if ((key === 'xml' || key === 'html') && ctl.length) n.push(`XML 1.0 에는 제어 문자 ${ctl.map((c) => 'U+' + hex(c.charCodeAt(0), 4)).join(' ')} 를 (문자 참조로도) 넣을 수 없습니다`);
	if ((key === 'shell' || key === 'sql') && s.includes('\0')) n.push(key === 'shell' ? '셸 인자에는 NUL(U+0000)을 담을 수 없습니다' : 'NUL(U+0000)이 든 문자열은 SQL 문 안에 그대로 넣을 수 없습니다 (바인딩 변수를 쓰세요)');
	if (key === 'sql' && s.includes('\\')) n.push("MySQL(기본 sql_mode)에서는 역슬래시도 이스케이프 문자라 'MySQL' 을 고르세요");
	if (key === 'shell' && /\n/.test(s)) n.push('줄바꿈은 작은따옴표 안에 그대로 들어갑니다 (명령을 한 줄로 쓰려면 $\'…\\n…\' 꼴을 쓰세요)');
	return n;
}

// ── 풀기 ──
function readHex(s: string, i: number, n: number, what: string): number {
	const h = s.slice(i, i + n);
	if (h.length < n || !/^[0-9a-fA-F]+$/.test(h)) throw new UnescapeError(`${what} 뒤에 16진수 ${n}자리가 와야 합니다`, i - 2);
	return parseInt(h, 16);
}

/** 감싼 따옴표가 있으면 뗀다 */
function unquote(s: string, qs: string): string {
	const t = s.trim();
	for (const q of qs) if (t.length >= 2 && t[0] === q && t.at(-1) === q) return t.slice(1, -1);
	return s;
}

function cUnescape(s: string, key: 'json' | 'java' | 'js' | 'python'): string {
	let out = '';
	for (let i = 0; i < s.length; i++) {
		const ch = s[i];
		if (ch !== '\\') {
			if (key === 'json' && s.charCodeAt(i) < 0x20) throw new UnescapeError(`JSON 문자열 안에 제어 문자 U+${hex(s.charCodeAt(i), 4)} 는 \\u${hex(s.charCodeAt(i), 4)} 로 써야 합니다`, i);
			out += ch;
			continue;
		}
		const at = i;
		const n = s[++i];
		if (n === undefined) throw new UnescapeError('끝에 역슬래시 하나만 있습니다', at);
		const simple: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/', "'": "'" };
		if (key === 'json' && !'"\\/bfnrtu'.includes(n)) throw new UnescapeError(`JSON 에는 \\${n} 이 없습니다`, at);
		if (key === 'java' && !'btnfrs"\'\\u01234567\n'.includes(n)) throw new UnescapeError(`Java 에는 \\${n} 이 없습니다`, at);
		if (key === 'java' && n === '/') throw new UnescapeError('Java 에는 \\/ 가 없습니다', at);
		if (n === 'u') {
			if (key === 'java') while (s[i + 1] === 'u') i++; // \uuuu0041 도 된다
			if (key === 'js' && s[i + 1] === '{') {
				const e = s.indexOf('}', i);
				const h = s.slice(i + 2, e);
				if (e < 0 || !/^[0-9a-fA-F]{1,6}$/.test(h) || parseInt(h, 16) > 0x10ffff) throw new UnescapeError('\\u{…} 안은 10FFFF 이하의 16진수여야 합니다', at);
				out += String.fromCodePoint(parseInt(h, 16));
				i = e;
				continue;
			}
			out += String.fromCharCode(readHex(s, i + 1, 4, '\\u'));
			i += 4;
		} else if (n === 'x' && (key === 'js' || key === 'python')) {
			out += String.fromCharCode(readHex(s, i + 1, 2, '\\x'));
			i += 2;
		} else if (n === 'U' && key === 'python') {
			const c = readHex(s, i + 1, 8, '\\U');
			if (c > 0x10ffff) throw new UnescapeError('\\U 값이 10FFFF 를 넘습니다', at);
			out += String.fromCodePoint(c);
			i += 8;
		} else if (/[0-7]/.test(n) && (key === 'java' || key === 'python' || (key === 'js' && n === '0' && !/[0-9]/.test(s[i + 1] ?? '')))) {
			// 8진수: Java 는 \0~\377 (첫 자리가 0~3 이면 세 자리까지), Python 은 세 자리까지
			let d = n;
			const max = key === 'java' && n > '3' ? 2 : 3;
			while (d.length < max && /[0-7]/.test(s[i + 1] ?? '')) d += s[++i];
			out += String.fromCharCode(parseInt(d, 8));
		} else if (n === 's' && key === 'java') out += ' ';
		else if (n === 'v' && (key === 'js' || key === 'python')) out += '\v';
		else if (n === 'a' && key === 'python') out += '\x07';
		else if (n === '\n' && key !== 'json') {
			/* 줄 이음 (Java 텍스트 블록·JS·Python) */
		} else if (n in simple && !(n === '/' && key === 'python') && !(n === "'" && key === 'json')) out += simple[n];
		else if (key === 'js') out += n; // JS 는 모르는 이스케이프면 그 글자
		else if (key === 'python') out += '\\' + n; // Python 은 역슬래시째 둔다 (경고)
		else throw new UnescapeError(`\\${n} 은 쓸 수 없는 이스케이프입니다`, at);
	}
	return out;
}

/** HTML 이름 엔티티 (자주 쓰는 것. 다른 이름은 그대로 둔다) */
export const HTML_NAMED: Record<string, string> = {
	amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
	laquo: '«', raquo: '»', middot: '·', bull: '•', times: '×', divide: '÷', plusmn: '±', deg: '°', micro: 'µ', para: '¶', sect: '§', euro: '€', yen: '¥', pound: '£', cent: '¢', curren: '¤',
	iexcl: '¡', iquest: '¿', shy: '\u00ad', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '\u200c', zwj: '\u200d', lrm: '\u200e', rlm: '\u200f', frac12: '½', frac14: '¼', frac34: '¾',
	sup1: '¹', sup2: '²', sup3: '³', larr: '←', rarr: '→', uarr: '↑', darr: '↓', harr: '↔', lArr: '⇐', rArr: '⇒', hArr: '⇔', le: '≤', ge: '≥', ne: '≠', asymp: '≈', infin: '∞', sum: '∑', minus: '−',
	radic: '√', prime: '′', Prime: '″', permil: '‰', dagger: '†', Dagger: '‡', loz: '◊', spades: '♠', clubs: '♣', hearts: '♥', diams: '♦', check: '✓', star: '☆', starf: '★', alpha: 'α', beta: 'β',
	gamma: 'γ', delta: 'δ', pi: 'π', sigma: 'σ', omega: 'ω', lambda: 'λ', mu: 'μ', Omega: 'Ω', Delta: 'Δ', ordf: 'ª', ordm: 'º', not: '¬', macr: '¯', acute: '´', uml: '¨', cedil: '¸', brvbar: '¦', szlig: 'ß',
	eacute: 'é', egrave: 'è', ecirc: 'ê', aacute: 'á', agrave: 'à', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', ntilde: 'ñ', ccedil: 'ç', oslash: 'ø', aring: 'å', aelig: 'æ', tab: '\t', newline: '\n'
};

/** HTML 의 숫자 참조 바꿈표 (브라우저·Python html.unescape 와 같음): 0x80~0x9F 는 windows-1252 로 읽는다 */
const C1: Record<number, number> = { 0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x2c6, 0x89: 0x2030, 0x8a: 0x160, 0x8b: 0x2039, 0x8c: 0x152, 0x8e: 0x17d, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x2dc, 0x99: 0x2122, 0x9a: 0x161, 0x9b: 0x203a, 0x9c: 0x153, 0x9e: 0x17e, 0x9f: 0x178 };

function entityUnescape(s: string, html: boolean, unknown: Set<string>): string {
	return s.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, (m, ref: string) => {
		if (ref[0] === '#') {
			let c = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
			if (html) {
				if (c in C1) c = C1[c];
				if (c === 0 || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) c = 0xfffd;
			} else if (c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) return m;
			return String.fromCodePoint(c);
		}
		const v = html ? HTML_NAMED[ref] : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[ref];
		if (v === undefined) unknown.add(m);
		return v ?? m;
	});
}

function shellUnescape(s: string): string {
	// POSIX 셸 낱말 하나: '…' 는 그대로, "…" 안은 \$ \` \" \\ \<줄바꿈> 만 풀고, 바깥의 \x 는 x
	let out = '';
	let i = 0;
	const t = s.trim();
	while (i < t.length) {
		const c = t[i];
		if (c === "'") {
			const e = t.indexOf("'", i + 1);
			if (e < 0) throw new UnescapeError('작은따옴표가 닫히지 않았습니다', i);
			out += t.slice(i + 1, e);
			i = e + 1;
		} else if (c === '"') {
			i++;
			for (;;) {
				if (i >= t.length) throw new UnescapeError('큰따옴표가 닫히지 않았습니다', i);
				if (t[i] === '"') break;
				if (t[i] === '\\' && '$`"\\\n'.includes(t[i + 1] ?? '')) {
					if (t[i + 1] !== '\n') out += t[i + 1];
					i += 2;
				} else if (t[i] === '$' || t[i] === '`') throw new UnescapeError('큰따옴표 안의 $·` 는 셸이 바꿔 넣으므로 그대로 풀 수 없습니다', i);
				else out += t[i++];
			}
			i++;
		} else if (c === '\\') {
			if (t[i + 1] === undefined) throw new UnescapeError('끝에 역슬래시 하나만 있습니다', i);
			if (t[i + 1] !== '\n') out += t[i + 1];
			i += 2;
		} else if (/\s/.test(c)) throw new UnescapeError('따옴표 밖에 공백이 있어 낱말이 여럿입니다', i);
		else if ('$`;&|<>(){}*?[]#~'.includes(c) && !(c === '#' && i > 0) && !(c === '~' && i > 0)) throw new UnescapeError(`따옴표 밖의 ${c} 는 셸이 특별히 읽습니다`, i);
		else out += t[i++];
	}
	return out;
}

function csvUnescape(s: string): string {
	const t = s.trim();
	if (!t.startsWith('"')) return s;
	if (!t.endsWith('"') || t.length < 2) throw new UnescapeError('큰따옴표가 닫히지 않았습니다', 0);
	const body = t.slice(1, -1);
	const bad = body.replace(/""/g, '').indexOf('"');
	if (bad >= 0) throw new UnescapeError('따옴표 안의 " 는 "" 로 두 번 써야 합니다', bad + 1);
	return body.replace(/""/g, '"');
}

export type Unescaped = { text: string; notes: string[] };

export function unescape(s: string, key: EscKey): Unescaped {
	const notes: string[] = [];
	switch (key) {
		case 'json':
			return { text: cUnescape(unquote(s, '"'), 'json'), notes };
		case 'java':
			return { text: cUnescape(unquote(s, '"'), 'java'), notes };
		case 'js':
			return { text: cUnescape(unquote(s, `"'\``), 'js'), notes };
		case 'python': {
			const t = unquote(s, `"'`);
			const text = cUnescape(t, 'python');
			const odd = t.match(/\\[^\\'"abfnrtvxuUN0-7\n]/g);
			if (odd) notes.push(`Python 이 모르는 이스케이프(${[...new Set(odd)].slice(0, 5).join(' ')})는 역슬래시째 둡니다 (Python 3.12 부터 SyntaxWarning)`);
			return { text, notes };
		}
		case 'html':
		case 'xml': {
			const unknown = new Set<string>();
			const text = entityUnescape(s, key === 'html', unknown);
			if (unknown.size) notes.push(`모르는 엔티티 ${[...unknown].slice(0, 5).join(' ')} 는 그대로 둡니다`);
			return { text, notes };
		}
		case 'sql': {
			const t = unquote(s, "'");
			if (/(^|[^'])'(?!')/.test(t.replace(/''/g, ''))) notes.push("짝이 없는 작은따옴표가 있습니다: SQL 안에서는 '' 로 두 번 써야 합니다");
			return { text: t.replace(/''/g, "'"), notes };
		}
		case 'mysql': {
			const t = unquote(s, `'"`);
			return { text: t.replace(/\\(.)|''/gs, (m, c: string) => (m === "''" ? "'" : ({ '0': '\0', n: '\n', r: '\r', t: '\t', b: '\b', Z: '\x1a', '\\': '\\', "'": "'", '"': '"', '%': '\\%', _: '\\_' } as Record<string, string>)[c] ?? c)), notes };
		}
		case 'shell':
			return { text: shellUnescape(s), notes };
		case 'regex-js':
		case 'regex-java':
			return { text: s.replace(/\\(.)/gs, '$1'), notes: /\\[dDwWsSbBntrfv0-9pPkuxcQE]/.test(s) ? ['\\d·\\w·\\n 같은 정규식 기호가 있어 글자 그대로의 이스케이프가 아닐 수 있습니다'] : [] };
		case 'csv':
			return { text: csvUnescape(s), notes };
	}
}

export const ESC_LIST: { key: EscKey; label: string; hint: string }[] = [
	{ key: 'json', label: 'JSON', hint: '"…" 안의 글: \\" \\\\ \\n \\uXXXX' },
	{ key: 'java', label: 'Java · Kotlin 문자열', hint: '"…" 리터럴: \\" \\\\ \\n \\uXXXX, 8진수 \\0~\\377' },
	{ key: 'js', label: 'JavaScript', hint: "'…' 리터럴: \\' \\x41 \\u{1F600}" },
	{ key: 'python', label: 'Python', hint: "'…' 리터럴: \\x \\u \\U" },
	{ key: 'html', label: 'HTML', hint: '&amp; &lt; &gt; &quot; &#39; (풀 때는 &nbsp; 같은 이름도)' },
	{ key: 'xml', label: 'XML', hint: '&amp; &lt; &gt; &quot; &apos;' },
	{ key: 'sql', label: 'SQL (표준)', hint: "작은따옴표를 '' 로 (PostgreSQL·Oracle·SQL Server·SQLite)" },
	{ key: 'mysql', label: 'MySQL', hint: "역슬래시도 이스케이프: \\' \\\\ \\n (기본 sql_mode)" },
	{ key: 'shell', label: '셸 (bash·sh)', hint: "작은따옴표로 감싸고 ' 는 '\\'' 로" },
	{ key: 'regex-js', label: '정규식 (JS)', hint: '. * + ? ( ) [ ] { } | ^ $ \\ / - 앞에 \\' },
	{ key: 'regex-java', label: '정규식 (Java)', hint: '메타 문자 앞에 \\ (Pattern.quote 대신)' },
	{ key: 'csv', label: 'CSV 칸', hint: ', " 줄바꿈이 있으면 "…" 로 감싸고 " 는 ""' }
];

/** 붙여 넣은 글이 어느 이스케이프로 보이는지 (풀기 쪽 기본값) */
export function guessEscaped(s: string): EscKey | null {
	if (/^\s*"(?:[^"\\]|\\.)*"\s*$/s.test(s) && /\\["\\/bfnrtu]/.test(s)) return 'json';
	if (/\\u[0-9a-fA-F]{4}|\\[nrt"\\]/.test(s) && !/&\w+;/.test(s)) return 'json';
	if (/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/i.test(s)) return 'html';
	if (/'\\''/.test(s)) return 'shell';
	if (/\\x[0-9a-f]{2}/i.test(s)) return 'python';
	return null;
}
