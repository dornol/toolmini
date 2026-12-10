/**
 * JSONPath (RFC 9535) 구현. 결과는 값과 정규화 경로($['a'][0]).
 * 공식 적합성 시험(jsonpath-compliance-test-suite)으로 확인했다.
 */

export class JsonPathError extends Error {
	pos: number;
	constructor(msg: string, pos: number) {
		super(msg);
		this.pos = pos;
	}
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

// ── AST ──

type Selector = { k: 'name'; name: string } | { k: 'wild' } | { k: 'index'; i: number } | { k: 'slice'; start?: number; end?: number; step?: number } | { k: 'filter'; e: Expr };
/** ws: 대괄호 안에 공백이 있었는지 (값이 하나인 질의에서는 공백을 쓸 수 없다) */
type Segment = { desc: boolean; sels: Selector[]; ws?: boolean };
type Query = { root: '$' | '@'; segs: Segment[] };
type Fn = 'length' | 'count' | 'match' | 'search' | 'value';
type Expr =
	| { k: 'or'; a: Expr[] }
	| { k: 'and'; a: Expr[] }
	| { k: 'not'; e: Expr }
	| { k: 'cmp'; op: string; l: Comparable; r: Comparable }
	| { k: 'test'; q: Query }
	| { k: 'fn'; f: FnCall };
type FnCall = { name: Fn; args: Arg[] };
type Arg = { k: 'lit'; v: Json } | { k: 'query'; q: Query } | { k: 'fn'; f: FnCall } | { k: 'logical'; e: Expr };
type Comparable = { k: 'lit'; v: Json } | { k: 'query'; q: Query } | { k: 'fn'; f: FnCall };

const FN_TYPES: Record<Fn, { params: ('value' | 'nodes' | 'logical')[]; result: 'value' | 'logical' }> = {
	length: { params: ['value'], result: 'value' },
	count: { params: ['nodes'], result: 'value' },
	match: { params: ['value', 'value'], result: 'logical' },
	search: { params: ['value', 'value'], result: 'logical' },
	value: { params: ['nodes'], result: 'value' }
};
const MAX_INT = 2 ** 53 - 1;

// ── 파서 ──

class Parser {
	s: string;
	p = 0;
	constructor(s: string) {
		this.s = s;
	}
	err(msg: string): never {
		throw new JsonPathError(`${msg} (위치 ${this.p + 1})`, this.p);
	}
	peek(n = 0) {
		return this.s[this.p + n];
	}
	eat(t: string) {
		if (this.s.startsWith(t, this.p)) {
			this.p += t.length;
			return true;
		}
		return false;
	}
	expect(t: string) {
		if (!this.eat(t)) this.err(`"${t}" 가 와야 합니다`);
	}
	ws() {
		while (this.p < this.s.length && ' \t\n\r'.includes(this.s[this.p])) this.p++;
	}
	query(): Query {
		const c = this.peek();
		if (c !== '$' && c !== '@') this.err('"$" 로 시작해야 합니다');
		this.p++;
		return { root: c as '$' | '@', segs: this.segments() };
	}
	segments(): Segment[] {
		const segs: Segment[] = [];
		while (true) {
			const save = this.p;
			this.ws();
			const c = this.peek();
			if (this.s.startsWith('..', this.p)) {
				this.p += 2;
				if (this.peek() === '[') segs.push({ desc: true, ...this.bracketSeg() });
				else if (this.eat('*')) segs.push({ desc: true, sels: [{ k: 'wild' }] });
				else segs.push({ desc: true, sels: [{ k: 'name', name: this.member() }] });
			} else if (c === '.') {
				this.p++;
				if (this.eat('*')) segs.push({ desc: false, sels: [{ k: 'wild' }] });
				else segs.push({ desc: false, sels: [{ k: 'name', name: this.member() }] });
			} else if (c === '[') segs.push({ desc: false, ...this.bracketSeg() });
			else {
				this.p = save;
				return segs;
			}
		}
	}
	member(): string {
		const start = this.p;
		const first = this.s.codePointAt(this.p);
		if (first === undefined || !nameFirst(first)) this.err('멤버 이름이 와야 합니다');
		while (this.p < this.s.length) {
			const c = this.s.codePointAt(this.p)!;
			if (!(nameFirst(c) || (c >= 0x30 && c <= 0x39))) break;
			this.p += c > 0xffff ? 2 : 1;
		}
		return this.s.slice(start, this.p);
	}
	bracketSeg(): { sels: Selector[]; ws: boolean } {
		this.expect('[');
		const sels: Selector[] = [];
		let ws = false;
		const skip = () => {
			const p = this.p;
			this.ws();
			if (this.p !== p) ws = true;
		};
		do {
			skip();
			sels.push(this.selector());
			skip();
		} while (this.eat(','));
		this.expect(']');
		return { sels, ws };
	}
	selector(): Selector {
		const c = this.peek();
		if (c === "'" || c === '"') return { k: 'name', name: this.string() };
		if (c === '*') {
			this.p++;
			return { k: 'wild' };
		}
		if (c === '?') {
			this.p++;
			this.ws();
			return { k: 'filter', e: this.logicalOr() };
		}
		// 인덱스 또는 슬라이스
		const start = this.optInt();
		this.ws();
		if (this.peek() === ':') {
			this.p++;
			this.ws();
			const end = this.optInt();
			this.ws();
			let step: number | undefined;
			if (this.eat(':')) {
				this.ws();
				step = this.optInt();
			}
			return { k: 'slice', start, end, step };
		}
		if (start === undefined) this.err('선택자가 와야 합니다 (이름·인덱스·*·슬라이스·?필터)');
		return { k: 'index', i: start };
	}
	optInt(): number | undefined {
		const m = /^-?(0|[1-9]\d*)/.exec(this.s.slice(this.p));
		if (!m) return undefined;
		if (m[0] === '-0') this.err('-0 은 쓸 수 없습니다');
		const n = Number(m[0]);
		if (Math.abs(n) > MAX_INT) this.err('정수 범위를 넘었습니다');
		this.p += m[0].length;
		return n;
	}
	string(): string {
		const q = this.s[this.p++];
		let out = '';
		while (true) {
			if (this.p >= this.s.length) this.err('문자열이 닫히지 않았습니다');
			const c = this.s[this.p];
			if (c === q) {
				this.p++;
				return out;
			}
			if (c === '\\') {
				const e = this.s[this.p + 1];
				this.p += 2;
				if (e === 'b') out += '\b';
				else if (e === 'f') out += '\f';
				else if (e === 'n') out += '\n';
				else if (e === 'r') out += '\r';
				else if (e === 't') out += '\t';
				else if (e === '/' || e === '\\') out += e;
				else if (e === q) out += q;
				else if (e === 'u') {
					const hi = this.hex4();
					if (hi >= 0xdc00 && hi <= 0xdfff) this.err('짝 없는 하위 대리 문자');
					if (hi >= 0xd800 && hi <= 0xdbff) {
						if (!this.eat('\\u')) this.err('짝 없는 상위 대리 문자');
						const lo = this.hex4();
						if (lo < 0xdc00 || lo > 0xdfff) this.err('잘못된 대리 문자 짝');
						out += String.fromCharCode(hi, lo);
					} else out += String.fromCharCode(hi);
				} else this.err('잘못된 이스케이프');
				continue;
			}
			if (c.charCodeAt(0) < 0x20) this.err('문자열에 제어 문자');
			out += c;
			this.p++;
		}
	}
	hex4(): number {
		const h = this.s.slice(this.p, this.p + 4);
		if (!/^[0-9a-fA-F]{4}$/.test(h)) this.err('\\u 뒤에 16진수 4자리');
		this.p += 4;
		return parseInt(h, 16);
	}
	// 필터 식
	logicalOr(): Expr {
		const a = [this.logicalAnd()];
		while (true) {
			this.ws();
			if (!this.eat('||')) break;
			this.ws();
			a.push(this.logicalAnd());
		}
		return a.length === 1 ? a[0] : { k: 'or', a };
	}
	logicalAnd(): Expr {
		const a = [this.basic()];
		while (true) {
			this.ws();
			if (!this.eat('&&')) break;
			this.ws();
			a.push(this.basic());
		}
		return a.length === 1 ? a[0] : { k: 'and', a };
	}
	basic(): Expr {
		if (this.peek() === '!') {
			this.p++;
			this.ws();
			if (this.peek() === '(') return { k: 'not', e: this.paren() };
			return { k: 'not', e: this.testExpr(true) };
		}
		if (this.peek() === '(') return this.paren();
		// 비교 또는 테스트
		const save = this.p;
		const left = this.comparableOrTest();
		this.ws();
		const op = /^(==|!=|<=|>=|<|>)/.exec(this.s.slice(this.p))?.[1];
		if (op) {
			if (left.k === 'test' || left.k === 'logicalFn') this.p = save, this.err('비교할 수 없는 값입니다 (단일 값 질의·리터럴·값 함수만)');
			this.p += op.length;
			this.ws();
			const right = this.comparable();
			return { k: 'cmp', op, l: left.c!, r: right };
		}
		if (left.k === 'lit') this.err('리터럴만으로는 조건이 될 수 없습니다');
		if (left.k === 'valueFn') this.err('값을 돌려주는 함수는 비교 없이 쓸 수 없습니다');
		if (left.k === 'logicalFn') return { k: 'fn', f: left.f! };
		return { k: 'test', q: left.q! };
	}
	paren(): Expr {
		this.expect('(');
		this.ws();
		const e = this.logicalOr();
		this.ws();
		this.expect(')');
		return e;
	}
	testExpr(neg: boolean): Expr {
		const t = this.comparableOrTest();
		if (t.k === 'test' || t.k === 'singular') return { k: 'test', q: t.q! };
		if (t.k === 'logicalFn') return { k: 'fn', f: t.f! };
		this.err(neg ? '! 뒤에는 질의나 논리 함수가 와야 합니다' : '조건이 와야 합니다');
	}
	/** 비교의 한쪽 또는 존재 테스트 */
	comparableOrTest(): { k: 'test' | 'lit' | 'valueFn' | 'logicalFn' | 'singular'; c?: Comparable; q?: Query; f?: FnCall } {
		const c = this.peek();
		if (c === '$' || c === '@') {
			const q = this.query();
			if (isSingular(q)) return { k: 'singular', c: { k: 'query', q }, q };
			return { k: 'test', q };
		}
		if (/[a-z]/.test(c ?? '')) {
			const lit = this.literalWord();
			if (lit !== undefined) return { k: 'lit', c: { k: 'lit', v: lit } };
			const f = this.fnCall();
			return FN_TYPES[f.name].result === 'logical' ? { k: 'logicalFn', f } : { k: 'valueFn', c: { k: 'fn', f } };
		}
		const v = this.literal();
		return { k: 'lit', c: { k: 'lit', v } };
	}
	comparable(): Comparable {
		const save = this.p;
		const t = this.comparableOrTest();
		if (t.k === 'test') this.p = save, this.err('비교에는 값이 하나인 질의만 쓸 수 있습니다');
		if (t.k === 'logicalFn') this.p = save, this.err('논리 함수는 비교할 수 없습니다');
		return t.c!;
	}
	literalWord(): Json | undefined {
		for (const [w, v] of [['true', true], ['false', false], ['null', null]] as const) {
			if (this.s.startsWith(w, this.p) && !/[a-z0-9_]/i.test(this.s[this.p + w.length] ?? '')) {
				this.p += w.length;
				return v;
			}
		}
		return undefined;
	}
	literal(): Json {
		const c = this.peek();
		if (c === "'" || c === '"') return this.string();
		const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?/.exec(this.s.slice(this.p));
		if (!m) this.err('값(문자열·숫자·true·false·null·질의)이 와야 합니다');
		if (m[0] === '-0' && !m[2] && !m[3]) {
			/* -0 숫자 리터럴은 허용 (정수 인덱스와 다름) */
		}
		this.p += m[0].length;
		return Number(m[0]);
	}
	fnCall(): FnCall {
		const m = /^[a-z][a-z0-9_]*/.exec(this.s.slice(this.p));
		if (!m) this.err('함수 이름');
		const name = m[0] as Fn;
		if (!(name in FN_TYPES)) this.err(`모르는 함수: ${name} (length·count·match·search·value)`);
		this.p += m[0].length;
		this.expect('(');
		this.ws();
		const args: Arg[] = [];
		const types = FN_TYPES[name].params;
		if (this.peek() !== ')') {
			do {
				this.ws();
				args.push(this.arg(types[args.length] ?? 'value'));
				this.ws();
			} while (this.eat(','));
		}
		this.expect(')');
		if (args.length !== types.length) this.err(`${name}() 는 인자 ${types.length}개`);
		return { name, args };
	}
	arg(type: 'value' | 'nodes' | 'logical'): Arg {
		const save = this.p;
		const c = this.peek();
		if (c === '$' || c === '@') {
			const q = this.query();
			this.ws();
			// 논리식의 일부일 수 있음 (예: @.a && @.b)
			if (/^(==|!=|<=|>=|<|>|&&|\|\|)/.test(this.s.slice(this.p))) {
				this.p = save;
				if (type !== 'logical') this.err('이 함수 인자에는 논리식을 쓸 수 없습니다');
				return { k: 'logical', e: this.logicalOr() };
			}
			if (type === 'value' && !isSingular(q)) this.err('값을 받는 인자에는 값이 하나인 질의만');
			if (type === 'logical') return { k: 'logical', e: { k: 'test', q } };
			return { k: 'query', q };
		}
		if (/[a-z]/.test(c ?? '')) {
			const lit = this.literalWord();
			if (lit !== undefined) {
				if (type !== 'value') this.err('이 인자에는 리터럴을 쓸 수 없습니다');
				return { k: 'lit', v: lit };
			}
			const f = this.fnCall();
			const rt = FN_TYPES[f.name].result;
			if (type === 'value' && rt !== 'value') this.err(`${f.name}() 는 값이 아니라 참·거짓을 돌려줍니다`);
			if (type === 'nodes') this.err('노드 목록 인자에 함수를 쓸 수 없습니다');
			if (type === 'logical' && rt !== 'logical') this.err('논리 인자에 값 함수');
			return type === 'logical' ? { k: 'logical', e: { k: 'fn', f } } : { k: 'fn', f };
		}
		if (c === '(' || c === '!') {
			if (type !== 'logical') this.err('이 함수 인자에는 논리식을 쓸 수 없습니다');
			return { k: 'logical', e: this.logicalOr() };
		}
		if (type !== 'value') this.err('이 인자에는 리터럴을 쓸 수 없습니다');
		return { k: 'lit', v: this.literal() };
	}
}

function nameFirst(c: number) {
	return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f || (c >= 0x80 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0x10ffff);
}
function isSingular(q: Query) {
	return q.segs.every((s) => !s.desc && !s.ws && s.sels.length === 1 && (s.sels[0].k === 'name' || s.sels[0].k === 'index'));
}

export function parse(path: string): Query {
	const p = new Parser(path);
	if (p.peek() !== '$') p.err('JSONPath 는 $ 로 시작합니다');
	const q = p.query();
	if (p.p !== path.length) p.err('알 수 없는 문자');
	return q;
}

// ── 실행 ──

export type Node = { value: Json; path: string };
const NOTHING = Symbol('nothing');
type Val = Json | typeof NOTHING;

export function normalizedName(name: string): string {
	let out = "'";
	for (const ch of name) {
		const c = ch.charCodeAt(0);
		if (ch === "'") out += "\\'";
		else if (ch === '\\') out += '\\\\';
		else if (c === 8) out += '\\b';
		else if (c === 12) out += '\\f';
		else if (c === 10) out += '\\n';
		else if (c === 13) out += '\\r';
		else if (c === 9) out += '\\t';
		else if (c < 0x20) out += '\\u' + c.toString(16).padStart(4, '0');
		else out += ch;
	}
	return out + "'";
}

function select(nodes: Node[], seg: Segment, root: Json): Node[] {
	const out: Node[] = [];
	const apply = (n: Node) => {
		for (const s of seg.sels) selectOne(n, s, root, out);
	};
	for (const n of nodes) {
		if (seg.desc) {
			const visit = (x: Node) => {
				apply(x);
				const v = x.value;
				if (Array.isArray(v)) v.forEach((c, i) => visit({ value: c, path: `${x.path}[${i}]` }));
				else if (v && typeof v === 'object') for (const [k, c] of Object.entries(v)) visit({ value: c, path: `${x.path}[${normalizedName(k)}]` });
			};
			visit(n);
		} else apply(n);
	}
	return out;
}

function selectOne(n: Node, s: Selector, root: Json, out: Node[]) {
	const v = n.value;
	switch (s.k) {
		case 'name':
			if (v && typeof v === 'object' && !Array.isArray(v) && Object.prototype.hasOwnProperty.call(v, s.name)) out.push({ value: v[s.name], path: `${n.path}[${normalizedName(s.name)}]` });
			return;
		case 'wild':
			if (Array.isArray(v)) v.forEach((c, i) => out.push({ value: c, path: `${n.path}[${i}]` }));
			else if (v && typeof v === 'object') for (const [k, c] of Object.entries(v)) out.push({ value: c, path: `${n.path}[${normalizedName(k)}]` });
			return;
		case 'index': {
			if (!Array.isArray(v)) return;
			const i = s.i < 0 ? v.length + s.i : s.i;
			if (i >= 0 && i < v.length) out.push({ value: v[i], path: `${n.path}[${i}]` });
			return;
		}
		case 'slice': {
			if (!Array.isArray(v)) return;
			const len = v.length, step = s.step ?? 1;
			if (step === 0) return;
			const norm = (i: number) => (i >= 0 ? i : len + i);
			let lo: number, hi: number;
			if (step > 0) {
				lo = Math.min(Math.max(norm(s.start ?? 0), 0), len);
				hi = Math.min(Math.max(norm(s.end ?? len), 0), len);
				for (let i = lo; i < hi; i += step) out.push({ value: v[i], path: `${n.path}[${i}]` });
			} else {
				hi = Math.min(Math.max(norm(s.start ?? len - 1), -1), len - 1);
				lo = Math.min(Math.max(s.end === undefined ? -1 : norm(s.end), -1), len - 1);
				for (let i = hi; i > lo; i += step) out.push({ value: v[i], path: `${n.path}[${i}]` });
			}
			return;
		}
		case 'filter': {
			const kids: Node[] = Array.isArray(v) ? v.map((c, i) => ({ value: c, path: `${n.path}[${i}]` })) : v && typeof v === 'object' ? Object.entries(v).map(([k, c]) => ({ value: c, path: `${n.path}[${normalizedName(k)}]` })) : [];
			for (const k of kids) if (evalExpr(s.e, k.value, root)) out.push(k);
			return;
		}
	}
}

function run(q: Query, cur: Json, root: Json): Node[] {
	let nodes: Node[] = [{ value: q.root === '$' ? root : cur, path: '$' }];
	for (const seg of q.segs) nodes = select(nodes, seg, root);
	return nodes;
}

function evalExpr(e: Expr, cur: Json, root: Json): boolean {
	switch (e.k) {
		case 'or':
			return e.a.some((x) => evalExpr(x, cur, root));
		case 'and':
			return e.a.every((x) => evalExpr(x, cur, root));
		case 'not':
			return !evalExpr(e.e, cur, root);
		case 'test':
			return run(e.q, cur, root).length > 0;
		case 'fn':
			return callFn(e.f, cur, root) === true;
		case 'cmp':
			return compare(e.op, valueOf(e.l, cur, root), valueOf(e.r, cur, root));
	}
}

function valueOf(c: Comparable, cur: Json, root: Json): Val {
	if (c.k === 'lit') return c.v;
	if (c.k === 'query') {
		const r = run(c.q, cur, root);
		return r.length === 1 ? r[0].value : NOTHING;
	}
	const v = callFn(c.f, cur, root);
	return v as Val;
}

function argValue(a: Arg, cur: Json, root: Json): Val | Node[] | boolean {
	if (a.k === 'lit') return a.v;
	if (a.k === 'query') return run(a.q, cur, root);
	if (a.k === 'fn') return callFn(a.f, cur, root) as Val;
	return evalExpr(a.e, cur, root);
}

function single(v: Val | Node[] | boolean): Val {
	if (Array.isArray(v) && (v.length === 0 || (typeof v[0] === 'object' && v[0] !== null && 'path' in (v[0] as object)))) {
		const nodes = v as Node[];
		return nodes.length === 1 ? nodes[0].value : NOTHING;
	}
	return v as Val;
}

function callFn(f: FnCall, cur: Json, root: Json): Val | boolean {
	const args = f.args.map((a) => argValue(a, cur, root));
	switch (f.name) {
		case 'length': {
			const v = f.args[0].k === 'query' ? single(args[0]) : (args[0] as Val);
			if (typeof v === 'string') return [...v].length;
			if (Array.isArray(v)) return v.length;
			if (v && typeof v === 'object') return Object.keys(v).length;
			return NOTHING;
		}
		case 'count':
			return (args[0] as Node[]).length;
		case 'value': {
			const n = args[0] as Node[];
			return n.length === 1 ? n[0].value : NOTHING;
		}
		case 'match':
		case 'search': {
			const s = f.args[0].k === 'query' ? single(args[0]) : (args[0] as Val);
			const re = f.args[1].k === 'query' ? single(args[1]) : (args[1] as Val);
			if (typeof s !== 'string' || typeof re !== 'string') return false;
			const rx = iRegexp(re, f.name === 'match');
			return rx ? rx.test(s) : false;
		}
	}
}

const rxCache = new Map<string, RegExp | null>();
/** I-Regexp(RFC 9485) → JS RegExp. "." 는 \n·\r 를 뺀 모든 글자 */
function iRegexp(src: string, full: boolean): RegExp | null {
	const key = (full ? 'm:' : 's:') + src;
	if (rxCache.has(key)) return rxCache.get(key)!;
	let out = '';
	let inClass = false;
	for (let i = 0; i < src.length; i++) {
		const c = src[i];
		if (c === '\\') {
			out += c + (src[i + 1] ?? '');
			i++;
			continue;
		}
		if (inClass) {
			if (c === ']') inClass = false;
			out += c;
			continue;
		}
		if (c === '[') {
			inClass = true;
			out += c;
		} else if (c === '.') out += '[^\\n\\r]';
		// I-Regexp 에는 앵커가 없다: ^ $ 는 보통 글자
		else if (c === '^' || c === '$') out += '\\' + c;
		else out += c;
	}
	let rx: RegExp | null;
	try {
		rx = new RegExp(full ? `^(?:${out})$` : out, 'u');
	} catch {
		rx = null;
	}
	rxCache.set(key, rx);
	return rx;
}

function deepEq(a: Json, b: Json): boolean {
	if (a === b) return true;
	if (typeof a !== typeof b || a === null || b === null) return false;
	if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEq(x, b[i]));
	if (typeof a === 'object') {
		if (Array.isArray(b) || typeof b !== 'object') return false;
		const ka = Object.keys(a), kb = Object.keys(b as object);
		return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEq(a[k], (b as Record<string, Json>)[k]));
	}
	return false;
}

function compare(op: string, a: Val, b: Val): boolean {
	const eq = () => (a === NOTHING || b === NOTHING ? a === b : deepEq(a, b));
	const lt = () => (typeof a === 'number' && typeof b === 'number') || (typeof a === 'string' && typeof b === 'string') ? (typeof a === 'string' ? cpLess(a, b as string) : a < (b as number)) : false;
	switch (op) {
		case '==':
			return eq();
		case '!=':
			return !eq();
		case '<':
			return lt();
		case '<=':
			return lt() || eq();
		case '>':
			return compare('<', b, a);
		case '>=':
			return compare('<', b, a) || eq();
	}
	return false;
}
/** 유니코드 코드 포인트 순서 (JS 의 UTF-16 비교와 대리 문자에서 다름) */
function cpLess(a: string, b: string): boolean {
	const x = [...a], y = [...b];
	for (let i = 0; i < Math.min(x.length, y.length); i++) {
		const p = x[i].codePointAt(0)!, q = y[i].codePointAt(0)!;
		if (p !== q) return p < q;
	}
	return x.length < y.length;
}

export function query(doc: unknown, path: string): Node[] {
	const q = parse(path);
	return run(q, doc as Json, doc as Json);
}
