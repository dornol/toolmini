// SQL 포맷과 바인딩 값 채우기 — MyBatis·Hibernate·Spring JdbcTemplate 로그에서 SQL과 파라미터를 뽑아 실제 실행할 수 있는 SQL로 만든다.

export type Dialect = 'mysql' | 'mariadb' | 'postgresql' | 'plsql' | 'transactsql' | 'sqlite' | 'sql';

export const DIALECTS: { key: Dialect; label: string }[] = [
	{ key: 'mysql', label: 'MySQL' },
	{ key: 'mariadb', label: 'MariaDB' },
	{ key: 'postgresql', label: 'PostgreSQL' },
	{ key: 'plsql', label: 'Oracle' },
	{ key: 'transactsql', label: 'SQL Server' },
	{ key: 'sqlite', label: 'SQLite' },
	{ key: 'sql', label: '표준 SQL' }
];

// ── 렉서: 문자열·주석·식별자 따옴표 안의 ? 는 자리표시자가 아니다 ──

export type TokKind = 'str' | 'ident' | 'comment' | 'ws' | 'ph' | 'other';
export interface Tok {
	kind: TokKind;
	text: string;
	start: number;
	/** 자리표시자: '?' · '$1' · ':name' */
	ph?: { style: '?' | '$' | ':'; name?: string; index?: number };
}

const isIdent = (c: string | undefined) => !!c && /[\p{L}\p{N}_$]/u.test(c);

export function lex(sql: string, dialect: Dialect): Tok[] {
	const out: Tok[] = [];
	const backslash = dialect === 'mysql' || dialect === 'mariadb';
	let i = 0;
	let other = -1;
	const flush = () => {
		if (other >= 0) out.push({ kind: 'other', text: sql.slice(other, i), start: other });
		other = -1;
	};
	const push = (kind: TokKind, end: number, ph?: Tok['ph']) => {
		flush();
		out.push({ kind, text: sql.slice(i, end), start: i, ph });
		i = end;
	};
	const quoted = (q: string, esc: boolean) => {
		let j = i + 1;
		while (j < sql.length) {
			const c = sql[j];
			if (esc && c === '\\') j += 2;
			else if (c === q) {
				if (sql[j + 1] === q) j += 2;
				else return j + 1;
			} else j++;
		}
		return sql.length;
	};
	while (i < sql.length) {
		const c = sql[i];
		const n = sql[i + 1];
		if (/\s/.test(c)) {
			let j = i + 1;
			while (j < sql.length && /\s/.test(sql[j])) j++;
			push('ws', j);
		} else if (c === '-' && n === '-') {
			const e = sql.indexOf('\n', i);
			push('comment', e < 0 ? sql.length : e);
		} else if (c === '#' && backslash) {
			const e = sql.indexOf('\n', i);
			push('comment', e < 0 ? sql.length : e);
		} else if (c === '/' && n === '*') {
			// PostgreSQL은 블록 주석을 중첩할 수 있다
			let depth = 1;
			let j = i + 2;
			while (j < sql.length && depth > 0) {
				if (sql[j] === '*' && sql[j + 1] === '/') {
					depth--;
					j += 2;
				} else if (dialect === 'postgresql' && sql[j] === '/' && sql[j + 1] === '*') {
					depth++;
					j += 2;
				} else j++;
			}
			push('comment', j);
		} else if (c === "'") {
			// PostgreSQL E'...' 는 백슬래시 이스케이프
			const prev = sql[i - 1];
			const eStr = dialect === 'postgresql' && (prev === 'E' || prev === 'e') && !isIdent(sql[i - 2]);
			push('str', quoted("'", backslash || eStr));
		} else if (c === '"') {
			push(backslash ? 'str' : 'ident', quoted('"', backslash));
		} else if (c === '`') {
			push('ident', quoted('`', false));
		} else if (c === '[' && dialect === 'transactsql') {
			const e = sql.indexOf(']', i);
			push('ident', e < 0 ? sql.length : e + 1);
		} else if (c === '$' && dialect === 'postgresql' && !isIdent(sql[i - 1])) {
			// $1 자리표시자, $tag$...$tag$ 문자열
			const num = /^\$(\d+)/.exec(sql.slice(i));
			const tag = /^\$([A-Za-z_]\w*)?\$/.exec(sql.slice(i));
			if (num) push('ph', i + num[0].length, { style: '$', index: Number(num[1]) });
			else if (tag) {
				const e = sql.indexOf(tag[0], i + tag[0].length);
				push('str', e < 0 ? sql.length : e + tag[0].length);
			} else {
				if (other < 0) other = i;
				i++;
			}
		} else if (c === '?') {
			// PostgreSQL JDBC 드라이버: ?? 는 연산자 ? 를 뜻한다
			if (n === '?' && dialect === 'postgresql') {
				if (other < 0) other = i;
				i += 2;
			} else push('ph', i + 1, { style: '?' });
		} else if (c === ':' && n !== ':' && sql[i - 1] !== ':' && /[A-Za-z_]/.test(n ?? '') && !isIdent(sql[i - 1])) {
			const m = /^:([A-Za-z_][\w.]*)/.exec(sql.slice(i))!;
			push('ph', i + m[0].length, { style: ':', name: m[1] });
		} else {
			if (other < 0) other = i;
			i++;
		}
	}
	flush();
	return out;
}

/** 실제로 채울 자리표시자 목록. ?가 하나라도 있으면 ?만, 아니면 $n, 아니면 :name */
export function placeholders(sql: string, dialect: Dialect) {
	const toks = lex(sql, dialect).filter((t) => t.kind === 'ph');
	const q = toks.filter((t) => t.ph!.style === '?');
	if (q.length) return { style: '?' as const, toks: q, names: [] as string[] };
	const d = toks.filter((t) => t.ph!.style === '$');
	if (d.length) return { style: '$' as const, toks: d, names: [] as string[] };
	const named = toks.filter((t) => t.ph!.style === ':');
	const names = [...new Set(named.map((t) => t.ph!.name!))];
	return { style: ':' as const, toks: named, names };
}

// ── 값 → SQL 리터럴 ──

export interface Param {
	value: string | null;
	/** 로그에 찍힌 타입: MyBatis는 Java 단순 이름(String·Long), Hibernate는 JDBC 타입(VARCHAR·BIGINT) */
	type?: string;
	/** 로그에 값이 없어 채울 수 없음 */
	unknown?: boolean;
}

const NUMERIC_TYPES = new Set(
	'Integer Long Short Byte Double Float BigDecimal BigInteger AtomicInteger AtomicLong int long short byte double float BIGINT INTEGER INT SMALLINT TINYINT NUMERIC DECIMAL DOUBLE FLOAT REAL'.split(' ')
);
const BOOL_TYPES = new Set(['Boolean', 'boolean', 'BOOLEAN', 'BIT']);
const DATE_TYPES = new Set(['Date', 'LocalDate', 'DATE']);
const TS_TYPES = new Set(['Timestamp', 'LocalDateTime', 'TIMESTAMP', 'OffsetDateTime', 'ZonedDateTime', 'Instant', 'TIMESTAMP_UTC', 'TIMESTAMP_WITH_TIMEZONE']);
const NUM = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;

export function quote(s: string, dialect: Dialect): string {
	let v = s.replace(/'/g, "''");
	if (dialect === 'mysql' || dialect === 'mariadb') v = v.replace(/\\/g, '\\\\');
	// SQL Server: N 없는 문자열은 DB 코드 페이지(보통 CP1252)로 바뀌어 한글·이모지가 ? 가 된다. ASCII 만이면 varchar 열 인덱스를 위해 N 을 붙이지 않는다
	if (dialect === 'transactsql' && /[^\x00-\x7f]/.test(v)) return `N'${v}'`;
	return `'${v}'`;
}

function hexBytes(list: string): string | null {
	const m = /^\[(-?\d+(?:, -?\d+)*)?\]$/.exec(list.trim());
	if (!m) return null;
	if (!m[1]) return '';
	return m[1]
		.split(', ')
		.map((b) => (Number(b) & 0xff).toString(16).padStart(2, '0'))
		.join('');
}

export function literal(p: Param, dialect: Dialect): string {
	if (p.value === null) return 'NULL';
	const t = (p.type ?? '').replace(/^java\.(?:lang|math|sql|time|util)\./, '');
	const v = p.value;
	if (NUMERIC_TYPES.has(t) && NUM.test(v.trim())) return v.trim();
	if (BOOL_TYPES.has(t) && /^(true|false|0|1)$/i.test(v)) {
		const on = /^(true|1)$/i.test(v);
		return dialect === 'plsql' || dialect === 'transactsql' || dialect === 'sqlite' ? (on ? '1' : '0') : on ? 'TRUE' : 'FALSE';
	}
	if (t === 'byte[]' || t === 'VARBINARY' || t === 'BINARY' || t === 'LONGVARBINARY' || t === 'BLOB') {
		const hex = hexBytes(v) ?? (/^[0-9a-fA-F]*$/.test(v) && v.length % 2 === 0 ? v.toLowerCase() : null);
		if (hex !== null) {
			if (dialect === 'postgresql') return `'\\x${hex}'::bytea`;
			if (dialect === 'transactsql') return `0x${hex}`;
			if (dialect === 'plsql') return `HEXTORAW('${hex}')`;
			return `X'${hex}'`;
		}
	}
	if (DATE_TYPES.has(t) && dialect === 'plsql' && /^\d{4}-\d\d-\d\d$/.test(v)) return `DATE '${v}'`;
	// LocalDateTime.toString()은 2026-01-01T10:00 처럼 T와 초 생략 → 모든 DB가 받는 2026-01-01 10:00:00 으로
	if (TS_TYPES.has(t) && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(v)) {
		const s = v.replace('T', ' ');
		const norm = /\d\d:\d\d$/.test(s) && s.length === 16 ? s + ':00' : s;
		return dialect === 'plsql' ? `TIMESTAMP '${norm}'` : `'${norm}'`;
	}
	return quote(v, dialect);
}

/** 값 하나를 사람이 입력한 대로 해석: 따옴표 없는 숫자·true/false·NULL은 그대로, 나머지는 문자열 */
export function guessParam(raw: string): Param {
	const s = raw.trim();
	if (/^null$/i.test(s)) return { value: null };
	const q = /^'(.*)'$/s.exec(s) ?? /^"(.*)"$/s.exec(s);
	if (q) return { value: q[1].replace(/''/g, "'"), type: 'String' };
	if (NUM.test(s) && !/^[-+]?0\d/.test(s)) return { value: s, type: 'BigDecimal' };
	if (/^(true|false)$/i.test(s)) return { value: s, type: 'Boolean' };
	return { value: raw, type: 'String' };
}

// ── 바인딩 ──

export interface Bound {
	sql: string;
	/** 자리표시자 수 */
	count: number;
	/** 값이 없어 그대로 남긴 자리표시자 수 */
	missing: number;
	/** 로그에 값이 없어 남긴 자리표시자 수 (MyBatis byte[]) */
	unknown: number;
	/** 남는 값 수 */
	extra: number;
	style: '?' | '$' | ':' | null;
	/** :name 방식일 때 이름 순서 */
	names: string[];
}

export function bind(sql: string, params: Param[], dialect: Dialect, named?: Record<string, Param>): Bound {
	const { style, toks, names } = placeholders(sql, dialect);
	if (!toks.length) return { sql, count: 0, missing: 0, unknown: 0, extra: params.length, style: null, names };
	let out = '';
	let pos = 0;
	let missing = 0;
	let unknown = 0;
	let used = 0;
	toks.forEach((t, k) => {
		let p: Param | undefined;
		if (style === '?') p = params[k];
		else if (style === '$') p = params[t.ph!.index! - 1];
		else p = named?.[t.ph!.name!] ?? params[names.indexOf(t.ph!.name!)];
		out += sql.slice(pos, t.start) + (p && !p.unknown ? literal(p, dialect) : t.text);
		pos = t.start + t.text.length;
		if (!p) missing++;
		else if (p.unknown) unknown++;
	});
	out += sql.slice(pos);
	if (style === '?') used = toks.length;
	else if (style === '$') used = Math.max(...toks.map((t) => t.ph!.index!));
	else used = names.length;
	return { sql: out, count: toks.length, missing, unknown, extra: Math.max(0, params.length - used), style, names };
}

// ── 로그 파싱 ──

export type Source = 'mybatis' | 'hibernate' | 'jdbc' | 'p6spy';
export interface Stmt {
	sql: string;
	params: Param[];
	source: Source;
	/** 로그에서 SQL이 나온 줄 (1부터) */
	line: number;
}

/** MyBatis Parameters: 1(Long), kim(String), null, [1, 2](byte[]) */
export function parseMybatisParams(s: string): Param[] {
	const out: Param[] = [];
	if (!s.trim()) return out;
	const re = /(null|[\s\S]*?\(([\w$.]+(?:\[\])*)\))(?:, |$)/y;
	let m: RegExpExecArray | null;
	let pos = 0;
	while (pos < s.length && (re.lastIndex = pos, (m = re.exec(s)))) {
		if (m[1] === 'null') out.push({ value: null });
		else {
			const value = m[1].slice(0, m[1].length - m[2].length - 2);
			// MyBatis는 byte[]를 [B@1a2b3c 처럼 찍어서 값을 알 수 없다
			out.push(m[2] === 'byte[]' && /^\[B@[0-9a-f]+$/.test(value) ? { value: null, type: 'byte[]', unknown: true } : { value, type: m[2] });
		}
		pos = re.lastIndex;
		if (m[0] === '') break;
	}
	if (pos < s.length) out.push({ value: s.slice(pos), type: 'String' });
	return out;
}

/** 로그 한 건의 첫 줄인가: 시각·레벨이 앞에 있거나, 알려진 표시가 있는 줄 */
const LEVEL = /^\S.{0,120}?\b(?:TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FINE|FINEST)\b/;
const MARK = /Preparing:|Parameters:|binding parameter|Hibernate:|org\.hibernate\.SQL|Executing prepared SQL|Setting SQL statement parameter|<==/;
const isRecordStart = (l: string) => LEVEL.test(l) || /^\d{4}-\d\d-\d\d|^\d\d:\d\d:\d\d/.test(l) || MARK.test(l);

/** 줄을 로그 단위로 묶는다 — 값이나 SQL 안의 줄바꿈은 다음 로그 줄이 나올 때까지 이어 붙인다 */
function records(text: string): { text: string; line: number }[] {
	const out: { text: string; line: number }[] = [];
	text.split(/\r\n|\r|\n/).forEach((l, i) => {
		if (!out.length || isRecordStart(l)) out.push({ text: l, line: i + 1 });
		else out[out.length - 1].text += '\n' + l;
	});
	return out;
}

export function parseLog(text: string): Stmt[] {
	const out: Stmt[] = [];
	let lastMybatis: Stmt | null = null;
	let lastOrm: Stmt | null = null;
	for (const r of records(text)) {
		const t = r.text.replace(/\s+$/, '');
		let m: RegExpExecArray | null;
		if ((m = /Preparing: ?([\s\S]*)$/.exec(t))) {
			lastMybatis = { sql: m[1].trim(), params: [], source: 'mybatis', line: r.line };
			out.push(lastMybatis);
		} else if ((m = /Parameters: ?([\s\S]*)$/.exec(r.text)) && lastMybatis) {
			lastMybatis.params = parseMybatisParams(m[1].replace(/\n$/, ''));
		} else if ((m = /binding parameter \((\d+):([\w ]+)\) <- \[([\s\S]*)\]$/.exec(t)) || (m = /binding parameter \[(\d+)\] as \[(\w+)\] - \[([\s\S]*)\]$/.exec(t))) {
			if (lastOrm) lastOrm.params[Number(m[1]) - 1] = { value: m[3] === 'null' ? null : m[3], type: m[2].trim() };
		} else if ((m = /Setting SQL statement parameter value: column index (\d+), parameter value \[([\s\S]*)\], value class \[([^\]]*)\]/.exec(t))) {
			// byte[] 는 [B@1a2b3c 처럼 찍혀 값을 알 수 없다
			if (lastOrm) lastOrm.params[Number(m[1]) - 1] = m[3] === '[B' ? { value: null, type: 'byte[]', unknown: true } : { value: m[3] === 'null' ? null : m[2], type: m[3].replace(/^.*\./, '') };
		} else if ((m = /Executing prepared SQL statement \[([\s\S]*)\]$/.exec(t))) {
			lastOrm = { sql: m[1], params: [], source: 'jdbc', line: r.line };
			out.push(lastOrm);
		} else if ((m = /\belapsed=\d+ms\b.*?\bsql=([\s\S]*)$/.exec(t))) {
			// p6spy 사용자 형식: "... elapsed=13606ms sql=SELECT ..."
			lastOrm = { sql: m[1].trim(), params: [], source: 'p6spy', line: r.line };
			out.push(lastOrm);
		} else if ((m = /(?:\bHibernate:|\bSQL\s+-|\bSQL\s*:)[ \t]?([\s\S]*)$/.exec(t))) {
			lastOrm = { sql: dedent(m[1]), params: [], source: 'hibernate', line: r.line };
			out.push(lastOrm);
		}
	}
	for (const s of out) {
		if (s.source !== 'mybatis') {
			// 바인딩 줄이 빠진 번호 (로그를 일부만 붙여 넣은 경우)는 값을 모른다
			const n = Math.max(s.params.length, placeholders(s.sql, 'sql').toks.length);
			for (let k = 0; k < n; k++) s.params[k] ??= { value: null, type: '(로그에 없음)', unknown: true };
		}
	}
	return out;
}

function dedent(s: string): string {
	const lines = s.split('\n');
	const rest = lines.slice(1).filter((l) => l.trim());
	const ind = rest.length ? Math.min(...rest.map((l) => /^\s*/.exec(l)![0].length)) : 0;
	return [lines[0].trim(), ...lines.slice(1).map((l) => l.slice(ind))].filter((l, k) => k > 0 || l).join('\n').trim();
}

// ── 한 줄 로그의 -- 주석 ──

/**
 * 로그가 줄바꿈을 공백으로 바꿔 한 줄이 되면 -- 주석이 뒤의 SQL까지 삼킨다.
 * 줄바꿈이 하나도 없는 SQL에서, 줄 주석 뒤 공백 2칸 이상(원래 줄바꿈+들여쓰기) 자리를 줄 끝으로 보고 줄바꿈을 되살린다.
 * 주석 안에 공백이 2칸 이상 있으면 그 뒤를 SQL로 잘못 볼 수 있다.
 */
export function restoreLineComments(sql: string, dialect: Dialect): { sql: string; restored: number } {
	if (sql.includes('\n')) return { sql, restored: 0 };
	let restored = 0;
	for (;;) {
		const c = lex(sql, dialect).find((t) => t.kind === 'comment' && !t.text.startsWith('/*') && /\s{2,}\S/.test(t.text));
		if (!c) return { sql, restored };
		const at = c.start + /\s{2,}\S/.exec(c.text)!.index;
		sql = `${sql.slice(0, at).trimEnd()}\n${sql.slice(at).replace(/^\s+/, '')}`;
		restored++;
	}
}

// ── 한 줄로 압축 ──

export function compact(sql: string, dialect: Dialect, keepComments = false): string {
	let out = '';
	for (const t of lex(sql, dialect)) {
		if (t.kind === 'ws') out += out.endsWith(' ') ? '' : ' ';
		else if (t.kind === 'comment') {
			if (!keepComments) out += out.endsWith(' ') ? '' : ' ';
			else out += t.text.startsWith('/*') ? t.text : `/* ${t.text.replace(/^(--|#)\s?/, '').replace(/\*\//g, '* /').trim()} */`;
		} else out += t.text;
	}
	return out.trim();
}
