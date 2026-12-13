/**
 * CREATE TABLE (MySQL·MariaDB·PostgreSQL·Oracle·SQL Server) → 테이블 모델.
 * pg_dump 처럼 키·기본값을 뒤의 ALTER TABLE 에서 거는 형식, COMMENT ON COLUMN 도 읽는다.
 * 이해하지 못하는 문장(INSERT, CREATE INDEX 밖의 것 등)은 건너뛴다.
 */

export type Column = {
	name: string;
	/** 소문자 기본 타입 이름 (varchar, bigint, timestamp with time zone …) */
	type: string;
	/** 괄호 안 숫자 (길이·정밀도·소수 자릿수). max 는 -1 */
	args: number[];
	/** 원문 타입 (columnDefinition 용) */
	raw: string;
	unsigned: boolean;
	notNull: boolean;
	pk: boolean;
	unique: boolean;
	autoInc: boolean;
	default?: string;
	onUpdate?: string;
	comment?: string;
	/** MySQL ENUM('a','b') 의 값 */
	enumValues?: string[];
	/** 배열 타입 (PostgreSQL int[]) */
	array: boolean;
	/** 컬럼에 바로 붙은 REFERENCES */
	ref?: { table: string; cols: string[] };
};
export type ForeignKey = { cols: string[]; table: string; refCols: string[] };
export type Index = { name: string; cols: string[]; unique: boolean };
export type Table = { name: string; schema?: string; columns: Column[]; pk: string[]; uniques: string[][]; indexes: Index[]; fks: ForeignKey[]; comment?: string };
export type ParseResult = { tables: Table[]; warnings: string[] };

type Tok = { k: 'id' | 'qid' | 'str' | 'num' | 'p'; v: string };

function tokenize(sql: string): Tok[] {
	const out: Tok[] = [];
	let i = 0;
	const n = sql.length;
	while (i < n) {
		const c = sql[i];
		if (/\s/.test(c)) {
			i++;
		} else if (c === '-' && sql[i + 1] === '-') {
			while (i < n && sql[i] !== '\n') i++;
		} else if (c === '#' && (i === 0 || sql[i - 1] === '\n')) {
			while (i < n && sql[i] !== '\n') i++;
		} else if (c === '/' && sql[i + 1] === '*') {
			const e = sql.indexOf('*/', i + 2);
			i = e < 0 ? n : e + 2;
		} else if (/[bBxX]/.test(c) && sql[i + 1] === "'") {
			// b'0' · x'FF' 비트·16진 리터럴은 원문 그대로
			const e = sql.indexOf("'", i + 2);
			out.push({ k: 'num', v: sql.slice(i, e < 0 ? n : e + 1) });
			i = e < 0 ? n : e + 1;
		} else if (c === "'" || ((c === 'N' || c === 'n' || c === 'E' || c === 'e') && sql[i + 1] === "'")) {
			if (c !== "'") i++;
			let s = '';
			i++;
			while (i < n) {
				if (sql[i] === "'" && sql[i + 1] === "'") {
					s += "'";
					i += 2;
				} else if (sql[i] === '\\' && i + 1 < n) {
					const e = sql[i + 1];
					s += e === 'n' ? '\n' : e === 't' ? '\t' : e;
					i += 2;
				} else if (sql[i] === "'") {
					i++;
					break;
				} else s += sql[i++];
			}
			out.push({ k: 'str', v: s });
		} else if (c === '[' && sql[i + 1] === ']') {
			// PostgreSQL 배열 int[] (SQL Server 의 [이름] 과 다르게)
			out.push({ k: 'p', v: '[' }, { k: 'p', v: ']' });
			i += 2;
		} else if (c === '`' || c === '"' || c === '[') {
			const close = c === '[' ? ']' : c;
			const e = sql.indexOf(close, i + 1);
			out.push({ k: 'qid', v: sql.slice(i + 1, e < 0 ? n : e) });
			i = e < 0 ? n : e + 1;
		} else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
			const m = /^[0-9]*\.?[0-9]+(e[+-]?[0-9]+)?/i.exec(sql.slice(i))!;
			out.push({ k: 'num', v: m[0] });
			i += m[0].length;
		} else if (/[\p{L}_$@]/u.test(c)) {
			const m = /^[\p{L}\p{N}_$#@]+/u.exec(sql.slice(i))!;
			out.push({ k: 'id', v: m[0] });
			i += m[0].length;
		} else if (c === ':' && sql[i + 1] === ':') {
			out.push({ k: 'p', v: '::' });
			i += 2;
		} else {
			out.push({ k: 'p', v: c });
			i++;
		}
	}
	return out;
}

/** 문장 나누기 (최상위 ;) */
function statements(toks: Tok[]): Tok[][] {
	const out: Tok[][] = [];
	let cur: Tok[] = [];
	for (const t of toks) {
		if (t.k === 'p' && t.v === ';') {
			if (cur.length) out.push(cur);
			cur = [];
		} else cur.push(t);
	}
	if (cur.length) out.push(cur);
	return out;
}

const up = (t: Tok | undefined) => (t && t.k === 'id' ? t.v.toUpperCase() : '');
const isP = (t: Tok | undefined, v: string) => !!t && t.k === 'p' && t.v === v;

class Cursor {
	i = 0;
	constructor(public t: Tok[]) {}
	peek(o = 0) {
		return this.t[this.i + o];
	}
	next() {
		return this.t[this.i++];
	}
	done() {
		return this.i >= this.t.length;
	}
	/** 키워드들이 차례로 오면 먹는다 */
	eat(...words: string[]) {
		for (let k = 0; k < words.length; k++) if (up(this.peek(k)) !== words[k]) return false;
		this.i += words.length;
		return true;
	}
	eatP(v: string) {
		if (isP(this.peek(), v)) {
			this.i++;
			return true;
		}
		return false;
	}
	/** 이름 (schema.table 이면 마지막과 그 앞) */
	name(): { name: string; schema?: string } {
		const parts: string[] = [];
		do {
			const t = this.next();
			if (!t || (t.k !== 'id' && t.k !== 'qid')) break;
			parts.push(t.v);
		} while (this.eatP('.'));
		return { name: parts[parts.length - 1] ?? '', schema: parts.length > 1 ? parts[parts.length - 2] : undefined };
	}
	/** ( … ) 를 통째로 건너뛰고 안쪽 토큰을 돌려준다 */
	group(): Tok[] {
		if (!this.eatP('(')) return [];
		const start = this.i;
		let depth = 1;
		while (!this.done()) {
			const t = this.next();
			if (isP(t, '(')) depth++;
			else if (isP(t, ')') && --depth === 0) return this.t.slice(start, this.i - 1);
		}
		return this.t.slice(start);
	}
}

/** 최상위 쉼표로 나누기 */
function splitTop(toks: Tok[]): Tok[][] {
	const out: Tok[][] = [];
	let cur: Tok[] = [];
	let depth = 0;
	for (const t of toks) {
		if (isP(t, '(')) depth++;
		if (isP(t, ')')) depth--;
		if (depth === 0 && isP(t, ',')) {
			out.push(cur);
			cur = [];
		} else cur.push(t);
	}
	if (cur.length) out.push(cur);
	return out;
}

/** (a, b(10) ASC, c) → [a, b, c] */
function colList(toks: Tok[]): string[] {
	return splitTop(toks)
		.map((p) => p.find((t) => t.k === 'id' || t.k === 'qid')?.v ?? '')
		.filter(Boolean);
}

const text = (toks: Tok[]) =>
	toks
		.map((t) => (t.k === 'str' ? `'${t.v.replace(/'/g, "''")}'` : t.v))
		.join(' ')
		.replace(/ ?([(),]) ?/g, '$1')
		.replace(/,/g, ', ')
		.replace(/ :: /g, '::')
		.replace(/ ?\[ \]/g, '[]');

/** 타입 이름의 둘째 낱말부터 올 수 있는 것 (character varying, double precision, timestamp with time zone, int unsigned …) */
const TYPE_CONT = new Set(['UNSIGNED', 'SIGNED', 'ZEROFILL', 'VARYING', 'PRECISION', 'WITH', 'WITHOUT', 'TIME', 'ZONE', 'LOCAL', 'LARGE', 'OBJECT', 'RAW']);
/** 컬럼 이름이 key·index 일 때 인덱스 정의와 가르려고 */
const TYPE_NAME = /^(tiny|small|medium|big)?int(eger)?\d?$|^(var)?char(acter)?2?$|^n(var)?char2?$|^(tiny|medium|long)?text$|^n?clob$|^(tiny|medium|long)?blob$|^(numeric|decimal|number|float\d?|double|real|bool(ean)?|bit|date(time2?)?|time(stamp(tz)?)?|timestamptz|uuid|jsonb?|bytea|binary|varbinary|serial|bigserial|smallserial|enum|set|year|money|inet|cidr|xml|raw|uniqueidentifier|datetimeoffset)$/i;

function parseColumn(toks: Tok[]): Column | null {
	const c = new Cursor(toks);
	const nameTok = c.next();
	if (!nameTok || (nameTok.k !== 'id' && nameTok.k !== 'qid')) return null;
	const typeWords: string[] = [];
	const args: number[] = [];
	let enumValues: string[] | undefined;
	let unsigned = false;
	let array = false;
	const rawStart = c.i;
	// 타입: 낱말들 + 괄호 인자
	while (!c.done()) {
		const t = c.peek();
		if (t.k === 'id') {
			const w = t.v.toUpperCase();
			if (typeWords.length && !TYPE_CONT.has(w)) break;
			if (w === 'UNSIGNED') unsigned = true;
			else if (w !== 'SIGNED' && w !== 'ZEROFILL') typeWords.push(t.v.toLowerCase());
			c.next();
		} else if (t.k === 'qid' && !typeWords.length) {
			typeWords.push(t.v.toLowerCase());
			c.next();
		} else if (isP(t, '(')) {
			const g = c.group();
			if (/^(enum|set)$/.test(typeWords[0] ?? '')) enumValues = g.filter((x) => x.k === 'str').map((x) => x.v);
			else
				for (const x of g) {
					if (x.k === 'num') args.push(Number(x.v));
					else if (up(x) === 'MAX') args.push(-1);
				}
		} else if (isP(t, '[')) {
			c.next();
			c.eatP(']');
			array = true;
		} else break;
	}
	if (!typeWords.length) return null;
	const raw = text(toks.slice(rawStart, c.i));
	const col: Column = { name: nameTok.v, type: typeWords.join(' '), args, raw, unsigned, notNull: false, pk: false, unique: false, autoInc: false, enumValues, array };
	// 제약
	while (!c.done()) {
		if (c.eat('NOT', 'NULL')) col.notNull = true;
		else if (c.eat('NULL')) col.notNull = false;
		else if (c.eat('PRIMARY', 'KEY')) col.pk = col.notNull = true;
		else if (c.eat('UNIQUE')) {
			c.eat('KEY');
			col.unique = true;
		} else if (c.eat('AUTO_INCREMENT') || c.eat('AUTOINCREMENT')) col.autoInc = true;
		else if (c.eat('IDENTITY')) {
			c.group();
			col.autoInc = true;
		} else if (c.eat('GENERATED')) {
			// GENERATED {ALWAYS | BY DEFAULT [ON NULL]} AS IDENTITY [(…)] | GENERATED ALWAYS AS (식) [STORED]
			c.eat('ALWAYS');
			c.eat('BY', 'DEFAULT');
			c.eat('ON', 'NULL');
			if (c.eat('AS', 'IDENTITY')) {
				col.autoInc = true;
				c.group();
			} else if (c.eat('AS')) c.group();
		} else if (c.eat('DEFAULT')) {
			const start = c.i;
			if (isP(c.peek(), '(')) c.group();
			else {
				if (isP(c.peek(), '-')) c.next();
				c.next();
				if (isP(c.peek(), '(')) c.group();
				while (isP(c.peek(), '::')) {
					c.next();
					c.name();
					if (isP(c.peek(), '(')) c.group();
				}
			}
			col.default = defaultText(toks.slice(start, c.i));
			if (/^nextval\(/i.test(col.default)) col.autoInc = true;
		} else if (c.eat('ON', 'UPDATE')) {
			const start = c.i;
			c.next();
			if (isP(c.peek(), '(')) c.group();
			col.onUpdate = text(toks.slice(start, c.i));
		} else if (c.eat('COMMENT')) {
			const t = c.next();
			if (t?.k === 'str') col.comment = t.v;
		} else if (c.eat('REFERENCES')) {
			const ref = c.name();
			const cols = colList(c.group());
			col.ref = { table: ref.name, cols };
			skipFkActions(c);
		} else if (c.eat('CHECK')) c.group();
		else if (c.eat('CONSTRAINT')) c.name();
		else if (c.eat('COLLATE') || c.eat('CHARACTER', 'SET') || c.eat('CHARSET')) c.next();
		else c.next();
	}
	return col;
}

/** DEFAULT 값을 글자로. 문자열은 '…', 함수·식은 그대로 */
function defaultText(toks: Tok[]): string {
	if (toks.length === 1 && toks[0].k === 'str') return `'${toks[0].v}'`;
	let s = text(toks).replace(/^- /, '-').replace(/::[\w ]+$/, '');
	// SQL Server 의 ((0)) 처럼 겹친 괄호를 벗긴다 (짝이 맞을 때만)
	while (/^\(.*\)$/.test(s) && balanced(s.slice(1, -1))) s = s.slice(1, -1);
	return s;
}

function balanced(s: string): boolean {
	let d = 0;
	for (const ch of s) {
		if (ch === '(') d++;
		else if (ch === ')' && --d < 0) return false;
	}
	return d === 0;
}

function skipFkActions(c: Cursor) {
	for (;;) {
		if (c.eat('ON', 'DELETE') || c.eat('ON', 'UPDATE')) {
			if (!c.eat('SET', 'NULL') && !c.eat('SET', 'DEFAULT') && !c.eat('NO', 'ACTION')) c.next();
		} else if (c.eat('MATCH')) c.next();
		else if (c.eat('DEFERRABLE') || c.eat('NOT', 'DEFERRABLE') || c.eat('INITIALLY', 'DEFERRED') || c.eat('INITIALLY', 'IMMEDIATE')) continue;
		else return;
	}
}

/** 표 수준 제약 하나를 적용. 처리했으면 true */
function tableConstraint(toks: Tok[], t: Table): boolean {
	const c = new Cursor(toks);
	let cname = '';
	if (c.eat('CONSTRAINT')) cname = c.name().name;
	if (c.eat('PRIMARY', 'KEY')) {
		if (!isP(c.peek(), '(')) c.name();
		t.pk = colList(c.group());
		return true;
	}
	if (c.eat('UNIQUE')) {
		if (!c.eat('KEY')) c.eat('INDEX');
		const name = isP(c.peek(), '(') ? cname : c.name().name;
		const cols = colList(c.group());
		t.uniques.push(cols);
		t.indexes.push({ name: name || cname, cols, unique: true });
		return true;
	}
	if (c.eat('FOREIGN', 'KEY')) {
		if (!isP(c.peek(), '(')) c.name();
		const cols = colList(c.group());
		if (!c.eat('REFERENCES')) return true;
		const ref = c.name();
		t.fks.push({ cols, table: ref.name, refCols: colList(c.group()) });
		return true;
	}
	if (c.eat('CHECK') || c.eat('EXCLUDE')) return true;
	if (cname) return true;
	// key varchar(50) 처럼 key·index 라는 이름의 컬럼이면 컬럼 정의
	if (/^(KEY|INDEX)$/.test(up(c.peek())) && c.peek(1)?.k === 'id' && TYPE_NAME.test(c.peek(1).v)) return false;
	if (c.eat('KEY') || c.eat('INDEX') || c.eat('FULLTEXT') || c.eat('SPATIAL')) {
		c.eat('KEY');
		c.eat('INDEX');
		const name = isP(c.peek(), '(') ? '' : c.name().name;
		if (c.eat('USING')) c.next();
		const cols = colList(c.group());
		t.indexes.push({ name, cols, unique: false });
		return true;
	}
	return false;
}

export function parseDdl(sql: string): ParseResult {
	const tables: Table[] = [];
	const warnings: string[] = [];
	const find = (name: string) => tables.find((t) => t.name.toLowerCase() === name.toLowerCase());
	for (const st of statements(tokenize(sql))) {
		const c = new Cursor(st);
		if (c.eat('CREATE')) {
			c.eat('OR', 'REPLACE');
			c.eat('GLOBAL');
			c.eat('LOCAL');
			if (!c.eat('TEMPORARY')) c.eat('TEMP');
			c.eat('UNLOGGED');
			if (c.eat('TABLE')) {
				c.eat('IF', 'NOT', 'EXISTS');
				const { name, schema } = c.name();
				if (!isP(c.peek(), '(')) {
					warnings.push(`${name}: CREATE TABLE … AS / LIKE 는 컬럼을 알 수 없어 건너뜁니다`);
					continue;
				}
				const t: Table = { name, schema, columns: [], pk: [], uniques: [], indexes: [], fks: [] };
				for (const def of splitTop(c.group())) {
					if (!def.length || tableConstraint(def, t)) continue;
					const col = parseColumn(def);
					if (col) t.columns.push(col);
				}
				// 표 옵션: COMMENT='…'
				while (!c.done()) {
					if (c.eat('COMMENT')) {
						c.eatP('=');
						const s = c.next();
						if (s?.k === 'str') t.comment = s.v;
					} else c.next();
				}
				finish(t);
				const old = tables.findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
				if (old >= 0) tables.splice(old, 1, t);
				else tables.push(t);
				continue;
			}
			// CREATE [UNIQUE] INDEX name ON table (cols)
			const unique = c.eat('UNIQUE');
			if (c.eat('INDEX')) {
				c.eat('CONCURRENTLY');
				c.eat('IF', 'NOT', 'EXISTS');
				const iname = up(c.peek()) === 'ON' ? '' : c.name().name;
				if (!c.eat('ON')) continue;
				c.eat('ONLY');
				const t = find(c.name().name);
				if (c.eat('USING')) c.next();
				if (t) {
					const cols = colList(c.group());
					t.indexes.push({ name: iname, cols, unique });
					if (unique) t.uniques.push(cols);
					finish(t);
				}
			}
			continue;
		}
		if (c.eat('ALTER', 'TABLE')) {
			c.eat('IF', 'EXISTS');
			c.eat('ONLY');
			const t = find(c.name().name);
			if (!t) continue;
			for (const part of splitTop(st.slice(c.i))) {
				const p = new Cursor(part);
				if (p.eat('ADD')) {
					if (p.eat('COLUMN')) {
						const col = parseColumn(part.slice(p.i));
						if (col) t.columns.push(col);
					} else if (!tableConstraint(part.slice(p.i), t)) {
						const col = parseColumn(part.slice(p.i));
						if (col) t.columns.push(col);
					}
				} else if (p.eat('ALTER', 'COLUMN') || p.eat('ALTER')) {
					const col = t.columns.find((x) => x.name.toLowerCase() === p.peek()?.v.toLowerCase());
					p.next();
					if (!col) continue;
					if (p.eat('SET', 'DEFAULT')) {
						col.default = defaultText(part.slice(p.i));
						if (/^nextval\(/i.test(col.default)) col.autoInc = true;
					} else if (p.eat('SET', 'NOT', 'NULL')) col.notNull = true;
					else if (p.eat('ADD', 'GENERATED')) col.autoInc = true;
				} else if (p.eat('MODIFY')) {
					p.eat('COLUMN');
					const col = parseColumn(part.slice(p.i));
					const i = col ? t.columns.findIndex((x) => x.name.toLowerCase() === col.name.toLowerCase()) : -1;
					if (col && i >= 0) {
						if (t.columns[i].pk) col.pk = true;
						t.columns[i] = col;
					}
				}
			}
			finish(t);
			continue;
		}
		if (c.eat('COMMENT', 'ON')) {
			if (c.eat('TABLE')) {
				const t = find(c.name().name);
				c.eat('IS');
				const s = c.next();
				if (t && s?.k === 'str') t.comment = s.v;
			} else if (c.eat('COLUMN')) {
				const parts: string[] = [];
				do {
					const x = c.next();
					if (x) parts.push(x.v);
				} while (c.eatP('.'));
				c.eat('IS');
				const s = c.next();
				const t = find(parts[parts.length - 2] ?? '');
				const col = t?.columns.find((x) => x.name.toLowerCase() === (parts[parts.length - 1] ?? '').toLowerCase());
				if (col && s?.k === 'str') col.comment = s.v;
			}
		}
	}
	if (!tables.length) warnings.push('CREATE TABLE 문을 찾지 못했습니다');
	return { tables, warnings };
}

/** 컬럼 수준 PK·UNIQUE·REFERENCES 를 표 수준으로 모으고, 표 수준 PK·UNIQUE 를 컬럼에 표시 */
function finish(t: Table) {
	const colPk = t.columns.filter((c) => c.pk).map((c) => c.name);
	if (!t.pk.length && colPk.length) t.pk = colPk;
	for (const c of t.columns) {
		const lc = c.name.toLowerCase();
		c.pk = t.pk.some((p) => p.toLowerCase() === lc);
		if (c.pk) c.notNull = true;
		if (t.uniques.some((u) => u.length === 1 && u[0].toLowerCase() === lc)) c.unique = true;
		if (c.ref && !t.fks.some((f) => f.cols.length === 1 && f.cols[0].toLowerCase() === lc)) t.fks.push({ cols: [c.name], table: c.ref.table, refCols: c.ref.cols });
	}
}
