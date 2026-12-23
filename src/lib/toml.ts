// TOML 1.0 읽기·쓰기 (/yaml 의 TOML 입력·출력).
// 읽기 규칙(표 다시 정의하기, 점 키, 인라인 표 잠금)은 Python tomllib 와 같게 짰고, 공식 toml-test 의 1.0 시험 모음과 tomllib 로 맞춘다 (tests/fixtures/toml).
// 정수는 bigint (64비트 범위 검사), 실수는 number, 날짜·시각은 TomlDate (적힌 글 그대로), 표는 프로토타입 없는 객체.

export class TomlError extends Error {
	constructor(
		message: string,
		public line: number,
		public col: number
	) {
		super(`${line}줄 ${col}칸: ${message}`);
	}
}

export type DateKind = 'datetime' | 'datetime-local' | 'date-local' | 'time-local';
export class TomlDate {
	constructor(
		public kind: DateKind,
		public text: string
	) {}
	toString() {
		return this.text;
	}
	toJSON() {
		return this.text;
	}
}
export type TomlValue = string | bigint | number | boolean | TomlDate | TomlValue[] | TomlTable;
export type TomlTable = { [k: string]: TomlValue };

const table = (): TomlTable => Object.create(null);
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isTable = (v: unknown): v is TomlTable => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof TomlDate);

const WS = ' \t';
const BARE = /[A-Za-z0-9_-]/;
const isCtrl = (c: string) => {
	const n = c.charCodeAt(0);
	return n < 0x20 || n === 0x7f;
};

// tomllib 의 Flags: 키 경로마다 EXPLICIT_NEST(표 머리·점 키로 정한 표), FROZEN(인라인 표·배열 값)
const FROZEN = 0, EXPLICIT = 1;
type FlagNode = { flags: Set<number>; rec: Set<number>; nested: Map<string, FlagNode> };
class Flags {
	root = new Map<string, FlagNode>();
	pending: [string[], number][] = [];
	addPending(key: string[], f: number) {
		this.pending.push([key, f]);
	}
	finalize() {
		for (const [k, f] of this.pending) this.set(k, f, false);
		this.pending = [];
	}
	unsetAll(key: string[]) {
		let cont = this.root;
		for (const k of key.slice(0, -1)) {
			const n = cont.get(k);
			if (!n) return;
			cont = n.nested;
		}
		cont.delete(key.at(-1)!);
	}
	set(key: string[], f: number, recursive: boolean) {
		let cont = this.root;
		let node: FlagNode | undefined;
		for (const k of key) {
			node = cont.get(k);
			if (!node) cont.set(k, (node = { flags: new Set(), rec: new Set(), nested: new Map() }));
			cont = node.nested;
		}
		(recursive ? node!.rec : node!.flags).add(f);
	}
	is(key: string[], f: number): boolean {
		if (!key.length) return false;
		let cont = this.root;
		for (const k of key.slice(0, -1)) {
			const n = cont.get(k);
			if (!n) return false;
			if (n.rec.has(f)) return true;
			cont = n.nested;
		}
		const n = cont.get(key.at(-1)!);
		return !!n && (n.flags.has(f) || n.rec.has(f));
	}
}

function getOrCreateNest(root: TomlTable, key: string[], accessLists = true): TomlTable | null {
	let cont: TomlValue = root;
	for (const k of key) {
		const t: TomlTable = cont as TomlTable;
		if (!has(t, k)) t[k] = table();
		cont = t[k];
		if (accessLists && Array.isArray(cont)) cont = cont.at(-1)!;
		if (!isTable(cont)) return null;
	}
	return cont as TomlTable;
}

const TIME = '([01][0-9]|2[0-3]):([0-5][0-9]):([0-5][0-9])(?:\\.([0-9]+))?';
const RE_DATETIME = new RegExp(`^([0-9]{4})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])(?:([Tt ])${TIME}(?:([Zz])|([+-])([01][0-9]|2[0-3]):([0-5][0-9]))?)?`);
const RE_TIME = new RegExp(`^${TIME}`);
const RE_NUMBER = /^(?:0(?:x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*|b[01](?:_?[01])*|o[0-7](?:_?[0-7])*)|[+-]?(?:0|[1-9](?:_?[0-9])*)((?:\.[0-9](?:_?[0-9])*)?(?:[eE][+-]?[0-9](?:_?[0-9])*)?))/;
const I64_MIN = -(2n ** 63n), I64_MAX = 2n ** 63n - 1n;

export const MAX_NEST = 1000;
class Parser {
	nest = 0;
	pos = 0;
	constructor(public src: string) {}
	fail(msg: string, at = this.pos): never {
		const before = this.src.slice(0, at);
		const line = (before.match(/\n/g)?.length ?? 0) + 1;
		const col = at - (before.lastIndexOf('\n') + 1) + 1;
		throw new TomlError(msg, line, col);
	}
	ch(): string {
		return this.src[this.pos] ?? '';
	}
	startsWith(s: string) {
		return this.src.startsWith(s, this.pos);
	}
	skipWs() {
		while (this.ch() && WS.includes(this.ch())) this.pos++;
	}
	skipComment() {
		if (this.ch() !== '#') return;
		this.pos++;
		while (this.pos < this.src.length && this.ch() !== '\n') {
			if (isCtrl(this.ch()) && this.ch() !== '\t') this.fail('주석에 쓸 수 없는 제어 문자가 있습니다');
			this.pos++;
		}
	}
	skipArrayWs() {
		for (;;) {
			const p = this.pos;
			while (this.ch() && ' \t\n'.includes(this.ch())) this.pos++;
			this.skipComment();
			if (this.pos === p) return;
		}
	}

	document(): TomlTable {
		const out = table();
		const flags = new Flags();
		let header: string[] = [];
		const src = this.src;
		while (this.pos < src.length) {
			this.skipWs();
			const ch = this.ch();
			if (ch === '\n') {
				this.pos++;
				continue;
			}
			if (ch === '') break;
			if (BARE.test(ch) || ch === '"' || ch === "'") {
				this.keyValueRule(out, flags, header);
				this.skipWs();
			} else if (ch === '[') {
				flags.finalize();
				header = src[this.pos + 1] === '[' ? this.listRule(out, flags) : this.dictRule(out, flags);
				this.skipWs();
			} else if (ch !== '#') this.fail(ch === '\r' ? '줄바꿈 \\r 다음에 \\n 이 없습니다' : `여기에 올 수 없는 글자 "${ch}" (키 = 값, [표], # 주석만 됩니다)`);
			this.skipComment();
			if (this.pos < src.length && this.ch() !== '\n') this.fail('한 줄에는 문장 하나만 씁니다 (뒤에 줄바꿈이 필요합니다)');
			this.pos++;
		}
		return out;
	}
	dictRule(out: TomlTable, flags: Flags): string[] {
		const at = this.pos;
		this.pos++;
		this.skipWs();
		const key = this.key();
		if (flags.is(key, EXPLICIT) || flags.is(key, FROZEN)) this.fail(`[${key.join('.')}] 표를 두 번 정의했습니다`, at);
		flags.set(key, EXPLICIT, false);
		if (!getOrCreateNest(out, key)) this.fail(`${key.join('.')} 에 이미 값이 있어 표로 쓸 수 없습니다`, at);
		if (this.ch() !== ']') this.fail('표 머리 끝에 ] 가 없습니다');
		this.pos++;
		return key;
	}
	listRule(out: TomlTable, flags: Flags): string[] {
		const at = this.pos;
		this.pos += 2;
		this.skipWs();
		const key = this.key();
		if (flags.is(key, FROZEN)) this.fail(`${key.join('.')} 는 값(배열·인라인 표)으로 정해져 [[…]] 로 늘릴 수 없습니다`, at);
		flags.unsetAll(key);
		flags.set(key, EXPLICIT, false);
		const parent = getOrCreateNest(out, key.slice(0, -1));
		const last = key.at(-1)!;
		if (!parent) this.fail(`${key.slice(0, -1).join('.')} 에 이미 값이 있습니다`, at);
		if (has(parent, last)) {
			const l = parent[last];
			if (!Array.isArray(l)) this.fail(`${key.join('.')} 는 이미 표나 값이라 [[…]] 로 쓸 수 없습니다`, at);
			l.push(table());
		} else parent[last] = [table()];
		if (!this.startsWith(']]')) this.fail('표 배열 머리 끝에 ]] 가 없습니다');
		this.pos += 2;
		return key;
	}
	keyValueRule(out: TomlTable, flags: Flags, header: string[]) {
		const at = this.pos;
		const [key, value] = this.keyValue();
		const parentKey = [...header, ...key.slice(0, -1)];
		for (let i = 1; i < key.length; i++) {
			const cont = [...header, ...key.slice(0, i)];
			if (flags.is(cont, EXPLICIT)) this.fail(`${cont.join('.')} 표는 이미 정의돼 점 키로 다시 열 수 없습니다`, at);
			flags.addPending(cont, EXPLICIT);
		}
		if (flags.is(parentKey, FROZEN)) this.fail(`${parentKey.join('.')} 는 인라인 표·배열이라 바꿀 수 없습니다`, at);
		const nest = getOrCreateNest(out, parentKey);
		if (!nest) this.fail(`${parentKey.join('.')} 에 이미 값이 있습니다`, at);
		const stem = key.at(-1)!;
		if (has(nest, stem)) this.fail(`키 "${[...header, ...key].join('.')}" 를 두 번 정의했습니다`, at);
		if (typeof value === 'object' && !(value instanceof TomlDate)) flags.set([...header, ...key], FROZEN, true);
		nest[stem] = value;
	}
	keyValue(): [string[], TomlValue] {
		const key = this.key();
		if (this.ch() !== '=') this.fail(this.ch() === '\n' || this.ch() === '' ? `키 "${key.join('.')}" 다음에 = 가 없습니다` : `키 다음에 = 가 와야 하는데 "${this.ch()}" 가 있습니다`);
		this.pos++;
		this.skipWs();
		return [key, this.value()];
	}
	key(): string[] {
		const parts = [this.keyPart()];
		this.skipWs();
		while (this.ch() === '.') {
			this.pos++;
			this.skipWs();
			parts.push(this.keyPart());
			this.skipWs();
		}
		return parts;
	}
	keyPart(): string {
		const ch = this.ch();
		if (ch === '"') return this.basicString(false);
		if (ch === "'") return this.literalString(false);
		const st = this.pos;
		while (this.ch() && BARE.test(this.ch())) this.pos++;
		if (st === this.pos) this.fail(ch === '' || ch === '\n' ? '키가 없습니다' : `키에 쓸 수 없는 글자 "${ch}" (따옴표로 감싸세요)`);
		return this.src.slice(st, this.pos);
	}
	value(): TomlValue {
		const ch = this.ch();
		if (ch === '"') return this.startsWith('"""') ? this.multiBasic() : this.basicString(false);
		if (ch === "'") return this.startsWith("'''") ? this.multiLiteral() : this.literalString(false);
		if (this.startsWith('true')) return (this.pos += 4), true;
		if (this.startsWith('false')) return (this.pos += 5), false;
		if (ch === '[' || ch === '{') {
			// 호출 스택을 넘기 전에 (Python 3.13 tomllib 은 배열 약 500겹·인라인 표 약 330겹에서 RecursionError — tests/fixtures/limits)
			if (++this.nest > MAX_NEST) this.fail(`배열·인라인 표 중첩이 너무 깊습니다 (${MAX_NEST}단계 넘음)`);
			try {
				return ch === '[' ? this.array() : this.inlineTable();
			} finally {
				this.nest--;
			}
		}
		const rest = this.src.slice(this.pos, this.pos + 64);
		const dm = RE_DATETIME.exec(rest);
		if (dm) return this.datetime(dm);
		const tm = RE_TIME.exec(rest);
		if (tm) {
			this.pos += tm[0].length;
			return new TomlDate('time-local', tm[0]);
		}
		const nm = RE_NUMBER.exec(rest);
		if (nm) {
			const at = this.pos;
			this.pos += nm[0].length;
			const t = nm[0].replace(/_/g, '');
			if (nm[1]) return parseFloat(t);
			const v = /^0[xob]/.test(t) ? BigInt(t) : BigInt(t);
			if (v < I64_MIN || v > I64_MAX) this.fail(`정수 ${nm[0]} 가 64비트 범위를 넘습니다`, at);
			return v;
		}
		for (const [s, v] of [
			['inf', Infinity],
			['+inf', Infinity],
			['-inf', -Infinity],
			['nan', NaN],
			['+nan', NaN],
			['-nan', NaN]
		] as const)
			if (this.startsWith(s)) return (this.pos += s.length), v;
		this.fail(ch === '' || ch === '\n' ? '= 다음에 값이 없습니다' : `값으로 읽을 수 없습니다: ${rest.split('\n')[0].slice(0, 20)} (문자열이면 따옴표로 감싸세요)`);
	}
	datetime(m: RegExpExecArray): TomlDate {
		const at = this.pos;
		this.pos += m[0].length;
		const [y, mo, d] = [+m[1], +m[2], +m[3]];
		const days = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
		if (d > days[mo - 1]) this.fail(`${m[1]}-${m[2]} 에는 ${d}일이 없습니다`, at);
		if (!m[4]) return new TomlDate('date-local', m[0]);
		const offset = m[9] || m[10];
		return new TomlDate(offset ? 'datetime' : 'datetime-local', m[0]);
	}
	array(): TomlValue[] {
		this.pos++;
		const out: TomlValue[] = [];
		this.skipArrayWs();
		if (this.ch() === ']') return this.pos++, out;
		for (;;) {
			out.push(this.value());
			this.skipArrayWs();
			if (this.ch() === ']') return this.pos++, out;
			if (this.ch() !== ',') this.fail('배열이 닫히지 않았습니다 (, 나 ] 가 필요합니다)');
			this.pos++;
			this.skipArrayWs();
			if (this.ch() === ']') return this.pos++, out;
		}
	}
	inlineTable(): TomlTable {
		this.pos++;
		const out = table();
		const flags = new Flags();
		this.skipWs();
		if (this.ch() === '}') return this.pos++, out;
		for (;;) {
			const at = this.pos;
			const [key, value] = this.keyValue();
			if (flags.is(key, FROZEN)) this.fail(`${key.join('.')} 는 바꿀 수 없습니다`, at);
			const nest = getOrCreateNest(out, key.slice(0, -1), false);
			if (!nest) this.fail(`${key.slice(0, -1).join('.')} 에 이미 값이 있습니다`, at);
			const stem = key.at(-1)!;
			if (has(nest, stem)) this.fail(`인라인 표에 키 "${stem}" 가 두 번 있습니다`, at);
			nest[stem] = value;
			this.skipWs();
			if (this.ch() === '}') return this.pos++, out;
			if (this.ch() !== ',') this.fail(this.ch() === '\n' ? '인라인 표는 한 줄에 써야 합니다 (TOML 1.0)' : '인라인 표가 닫히지 않았습니다 (, 나 } 가 필요합니다)');
			if (typeof value === 'object' && !(value instanceof TomlDate)) flags.set(key, FROZEN, true);
			this.pos++;
			this.skipWs();
			if (this.ch() === '\n') this.fail('인라인 표는 한 줄에 써야 합니다 (TOML 1.0)');
			if (this.ch() === '}') this.fail('인라인 표 끝에 , 를 둘 수 없습니다 (TOML 1.0)');
		}
	}
	escape(multi: boolean): string {
		const at = this.pos;
		const e = this.src.slice(this.pos, this.pos + 2);
		if (multi && (e === '\\ ' || e === '\\\t' || e === '\\\n')) {
			this.pos++;
			this.skipWs();
			if (this.ch() !== '\n') this.fail('줄 끝이 아닌 곳의 \\ 는 이스케이프가 아닙니다', at);
			while (this.ch() && ' \t\n'.includes(this.ch())) this.pos++;
			return '';
		}
		const map: Record<string, string> = { '\\b': '\b', '\\t': '\t', '\\n': '\n', '\\f': '\f', '\\r': '\r', '\\"': '"', '\\\\': '\\' };
		if (map[e]) return (this.pos += 2), map[e];
		if (e === '\\u' || e === '\\U') {
			const n = e === '\\u' ? 4 : 8;
			const hex = this.src.slice(this.pos + 2, this.pos + 2 + n);
			if (!new RegExp(`^[0-9A-Fa-f]{${n}}$`).test(hex)) this.fail(`${e} 다음에 16진수 ${n}자리가 필요합니다`, at);
			const cp = parseInt(hex, 16);
			if ((cp >= 0xd800 && cp <= 0xdfff) || cp > 0x10ffff) this.fail(`${e}${hex} 는 유니코드 글자가 아닙니다`, at);
			this.pos += 2 + n;
			return String.fromCodePoint(cp);
		}
		this.fail(`알 수 없는 이스케이프 ${e}`, at);
	}
	basicString(multi: boolean): string {
		this.pos++;
		let out = '';
		for (;;) {
			const ch = this.ch();
			if (ch === '') this.fail('문자열이 닫히지 않았습니다');
			if (ch === '"') return this.pos++, out;
			if (ch === '\n') this.fail('한 줄 문자열 안에 줄바꿈이 있습니다 (""" 를 쓰세요)');
			if (ch === '\\') out += this.escape(multi);
			else {
				if (isCtrl(ch) && ch !== '\t') this.fail(`문자열에 쓸 수 없는 제어 문자 U+${ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}`);
				out += ch;
				this.pos++;
			}
		}
	}
	literalString(_multi: boolean): string {
		this.pos++;
		const st = this.pos;
		for (;;) {
			const ch = this.ch();
			if (ch === '') this.fail('문자열이 닫히지 않았습니다');
			if (ch === "'") return this.pos++, this.src.slice(st, this.pos - 1);
			if (ch === '\n') this.fail("한 줄 문자열 안에 줄바꿈이 있습니다 (''' 를 쓰세요)");
			if (isCtrl(ch) && ch !== '\t') this.fail(`문자열에 쓸 수 없는 제어 문자 U+${ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}`);
			this.pos++;
		}
	}
	multiEnd(delim: string, out: string): string {
		// 끝 따옴표 뒤의 따옴표 2개까지는 내용
		this.pos += 3;
		if (this.startsWith(delim)) {
			this.pos++;
			out += delim;
			if (this.startsWith(delim)) {
				this.pos++;
				out += delim;
			}
		}
		return out;
	}
	multiBasic(): string {
		this.pos += 3;
		if (this.ch() === '\n') this.pos++;
		let out = '';
		for (;;) {
			if (this.pos >= this.src.length) this.fail('""" 문자열이 닫히지 않았습니다');
			if (this.startsWith('"""')) return this.multiEnd('"', out);
			const ch = this.ch();
			if (ch === '\\') out += this.escape(true);
			else {
				if (isCtrl(ch) && ch !== '\t' && ch !== '\n') this.fail(`문자열에 쓸 수 없는 제어 문자 U+${ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}`);
				out += ch;
				this.pos++;
			}
		}
	}
	multiLiteral(): string {
		this.pos += 3;
		if (this.ch() === '\n') this.pos++;
		const st = this.pos;
		for (;;) {
			if (this.pos >= this.src.length) this.fail("''' 문자열이 닫히지 않았습니다");
			if (this.startsWith("'''")) return this.multiEnd("'", this.src.slice(st, this.pos));
			const ch = this.ch();
			if (isCtrl(ch) && ch !== '\t' && ch !== '\n') this.fail(`문자열에 쓸 수 없는 제어 문자 U+${ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}`);
			this.pos++;
		}
	}
}

export function parseToml(text: string): TomlTable {
	return new Parser(text.replace(/^﻿/, '').replace(/\r\n/g, '\n')).document();
}

/** toml-test 의 꼴: 값마다 {type, value} */
export function tagged(v: TomlValue): unknown {
	if (Array.isArray(v)) return v.map(tagged);
	if (v instanceof TomlDate) return { type: v.kind, value: v.text };
	if (typeof v === 'bigint') return { type: 'integer', value: String(v) };
	if (typeof v === 'number') return { type: 'float', value: floatText(v) };
	if (typeof v === 'boolean') return { type: 'bool', value: String(v) };
	if (typeof v === 'string') return { type: 'string', value: v };
	return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tagged(x)]));
}

/** JSON 으로: 안전한 범위의 정수는 number, 넘으면 글자, 날짜는 글자, inf·nan 은 글자 */
export function toPlain(v: TomlValue): unknown {
	if (Array.isArray(v)) return v.map(toPlain);
	if (v instanceof TomlDate) return v.text;
	if (typeof v === 'bigint') return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : String(v);
	if (typeof v === 'number' && !Number.isFinite(v)) return String(v).replace('Infinity', 'inf').replace('NaN', 'nan');
	if (isTable(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toPlain(x)]));
	return v;
}

// ── 쓰기 ──
const bareKey = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : quote(k));
function quote(s: string): string {
	let o = '"';
	for (const ch of s) {
		const n = ch.codePointAt(0)!;
		if (ch === '"') o += '\\"';
		else if (ch === '\\') o += '\\\\';
		else if (ch === '\n') o += '\\n';
		else if (ch === '\t') o += '\\t';
		else if (ch === '\r') o += '\\r';
		else if (ch === '\b') o += '\\b';
		else if (ch === '\f') o += '\\f';
		else if (n < 0x20 || n === 0x7f) o += '\\u' + n.toString(16).padStart(4, '0').toUpperCase();
		else o += ch;
	}
	return o + '"';
}
function floatText(n: number): string {
	if (Number.isNaN(n)) return 'nan';
	if (!Number.isFinite(n)) return n > 0 ? 'inf' : '-inf';
	if (Object.is(n, -0)) return '-0.0';
	const s = String(n);
	return /[.e]/.test(s) ? s.replace(/e\+?/, 'e') : s + '.0';
}
type W = { notes: string[] };
function inline(v: unknown, path: string, w: W): string | null {
	if (v === null || v === undefined) {
		w.notes.push(`${path}: TOML 에는 null 이 없어 뺐습니다`);
		return null;
	}
	if (typeof v === 'string') return quote(v);
	if (typeof v === 'bigint') return String(v);
	if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 2 ** 63 && !Object.is(v, -0) ? String(v) : floatText(v);
	if (typeof v === 'boolean') return String(v);
	if (v instanceof TomlDate) return v.text;
	if (Array.isArray(v)) return '[' + v.map((x, i) => inline(x, `${path}[${i}]`, w)).filter((x) => x !== null).join(', ') + ']';
	const parts = Object.entries(v as object)
		.map(([k, x]) => {
			const t = inline(x, `${path}.${k}`, w);
			return t === null ? null : `${bareKey(k)} = ${t}`;
		})
		.filter((x) => x !== null);
	return parts.length ? `{ ${parts.join(', ')} }` : '{}';
}
const isPlainObj = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof TomlDate);
const isTableArray = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(isPlainObj);

function writeTable(obj: Record<string, unknown>, path: string[], out: string[], w: W, isArrayItem: boolean) {
	const entries = Object.entries(obj);
	const simple = entries.filter(([, v]) => !isPlainObj(v) && !isTableArray(v));
	const subs = entries.filter(([, v]) => isPlainObj(v) || isTableArray(v));
	const name = path.map(bareKey).join('.');
	if (path.length && (isArrayItem || simple.length || !subs.length)) {
		if (out.length) out.push('');
		out.push(isArrayItem ? `[[${name}]]` : `[${name}]`);
	}
	for (const [k, v] of simple) {
		const t = inline(v, [...path, k].join('.'), w);
		if (t !== null) out.push(`${bareKey(k)} = ${t}`);
	}
	for (const [k, v] of subs) {
		if (Array.isArray(v)) for (const item of v) writeTable(item as Record<string, unknown>, [...path, k], out, w, true);
		else writeTable(v as Record<string, unknown>, [...path, k], out, w, false);
	}
}

/** JSON·YAML 에서 온 값 → TOML 글. 맨 바깥은 표여야 한다 */
export function stringifyToml(value: unknown): { text: string; notes: string[] } {
	const w: W = { notes: [] };
	if (!isPlainObj(value)) throw new Error('TOML 문서의 맨 바깥은 표(키·값 묶음)여야 합니다');
	const out: string[] = [];
	writeTable(value as Record<string, unknown>, [], out, w, false);
	return { text: out.join('\n') + (out.length ? '\n' : ''), notes: w.notes };
}
