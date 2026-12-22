/**
 * JSON 예시 → Kotlin data class · Java record · TypeScript interface · Go struct · Zod 스키마 · Rust serde struct · C# class (System.Text.Json).
 *
 * 배열 안의 객체들은 합쳐서 하나의 형태로 본다: 어떤 항목에만 있는 키는 「없을 수 있음」, null 이 한 번이라도 나오면 「null 가능」.
 * 숫자는 원문으로 본다 (json.ts 파서): 소수점이 없으면 정수, int 범위를 넘으면 Long, long 도 넘으면 BigInteger.
 * 모양이 같은 객체는 클래스 하나로 합친다 (이름이 달라도).
 */
import { parseJson, type JNode } from './json';
import { camel, goName, javaIdent, kotlinIdent, pascal, singular, words } from './naming';

export type Lang = 'kotlin' | 'java' | 'typescript' | 'go' | 'zod' | 'rust' | 'csharp';
/** 이름이 JSON 키와 다를 때 붙이는 직렬화 어노테이션 */
export type Annot = 'jackson' | 'kotlinx' | 'none';

export type Options = {
	lang: Lang;
	/** 최상위 클래스 이름 */
	root: string;
	annotations: Annot;
	/** 날짜·시각·UUID 문자열을 java.time·UUID·time.Time 으로 */
	richTypes: boolean;
};

export const DEFAULT_OPTIONS: Options = { lang: 'kotlin', root: 'Root', annotations: 'jackson', richTypes: true };

type StrFmt = 'offset' | 'local' | 'date' | 'uuid' | null;
type Ty =
	| { k: 'str'; fmt: StrFmt }
	/** 0: int 범위, 1: long 범위, 2: long 도 넘음 */
	| { k: 'int'; size: 0 | 1 | 2; unsafe: boolean; negZero?: boolean }
	| { k: 'float' }
	| { k: 'bool' }
	/** null 이나 빈 배열만 봐서 모름 */
	| { k: 'unknown' }
	/** 섞여 있음 */
	| { k: 'any' }
	| { k: 'arr'; of: Shape }
	| { k: 'obj'; fields: Map<string, Field>; n: number; hint: string };
type Shape = { ty: Ty; nullable: boolean };
type Field = { shape: Shape; seen: number };

// 시각은 RFC 3339 꼴만: 초까지 있고 시간대는 Z 나 +09:00 (Java OffsetDateTime·Go time.Time 이 읽는 꼴. +0900 은 둘 다 못 읽는다)
const RE_OFFSET = /^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d):(\d\d)(\.\d{1,9})?(Z|[+-](\d\d):(\d\d))$/;
const RE_LOCAL = /^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)(?::(\d\d)(\.\d{1,9})?)?$/;
const RE_DATE = /^(\d{4})-(\d\d)-(\d\d)$/;
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 달력에 있는 날 (2026-02-30·2026-13-01 은 LocalDate 로 못 읽는다) */
function realDate(d: string): boolean {
	const m = RE_DATE.exec(d);
	if (!m) return false;
	const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
	return t.getUTCFullYear() === +m[1] && t.getUTCMonth() === +m[2] - 1 && t.getUTCDate() === +m[3];
}
const realTime = (h: string, mi: string, sec = '0') => +h < 24 && +mi < 60 && +sec < 60;

function strFmt(v: string): StrFmt {
	let m = RE_OFFSET.exec(v);
	if (m) return realDate(m[1]) && realTime(m[2], m[3], m[4]) && (m[6] === 'Z' || (+m[7] < 18 && +m[8] < 60)) ? 'offset' : null;
	if ((m = RE_LOCAL.exec(v))) return realDate(m[1]) && realTime(m[2], m[3], m[4]) ? 'local' : null;
	if (RE_DATE.test(v)) return realDate(v) ? 'date' : null;
	if (RE_UUID.test(v)) return 'uuid';
	return null;
}

const INT_MAX = 2n ** 31n - 1n;
const LONG_MAX = 2n ** 63n - 1n;
const SAFE_MAX = 2n ** 53n - 1n;

function infer(n: JNode, hint: string): Shape {
	switch (n.t) {
		case 'null':
			return { ty: { k: 'unknown' }, nullable: true };
		case 'bool':
			return { ty: { k: 'bool' }, nullable: false };
		case 'str':
			return { ty: { k: 'str', fmt: strFmt(n.v) }, nullable: false };
		case 'num': {
			if (/[.eE]/.test(n.raw)) return { ty: { k: 'float' }, nullable: false };
			const v = BigInt(n.raw);
			const a = v < 0n ? -v : v;
			// -0 은 serde_json 이 부호를 지키려고 실수로 읽는다 (정수 타입이면 실패)
			return { ty: { k: 'int', size: a <= INT_MAX ? 0 : a <= LONG_MAX ? 1 : 2, unsafe: a > SAFE_MAX, ...(/^-0+$/.test(n.raw) ? { negZero: true } : {}) }, nullable: false };
		}
		case 'arr': {
			let of: Shape = { ty: { k: 'unknown' }, nullable: false };
			n.items.forEach((x, i) => (of = i ? merge(of, infer(x, hint)) : infer(x, hint)));
			return { ty: { k: 'arr', of }, nullable: false };
		}
		case 'obj': {
			const fields = new Map<string, Field>();
			for (const [k, v] of n.entries) fields.set(k, { shape: infer(v, k), seen: 1 });
			return { ty: { k: 'obj', fields, n: 1, hint }, nullable: false };
		}
	}
}

function merge(a: Shape, b: Shape): Shape {
	return { ty: mergeTy(a.ty, b.ty), nullable: a.nullable || b.nullable };
}

function mergeTy(a: Ty, b: Ty): Ty {
	if (a.k === 'unknown') return b;
	if (b.k === 'unknown') return a;
	if (a.k === 'str' && b.k === 'str') return { k: 'str', fmt: a.fmt === b.fmt ? a.fmt : null };
	if (a.k === 'int' && b.k === 'int') return { k: 'int', size: Math.max(a.size, b.size) as 0 | 1 | 2, unsafe: a.unsafe || b.unsafe, ...(a.negZero || b.negZero ? { negZero: true } : {}) };
	if ((a.k === 'int' || a.k === 'float') && (b.k === 'int' || b.k === 'float')) return { k: 'float' };
	if (a.k === 'bool' && b.k === 'bool') return a;
	if (a.k === 'arr' && b.k === 'arr') return { k: 'arr', of: merge(a.of, b.of) };
	if (a.k === 'obj' && b.k === 'obj') {
		const fields = new Map<string, Field>();
		for (const [k, f] of a.fields) {
			const g = b.fields.get(k);
			fields.set(k, g ? { shape: merge(f.shape, g.shape), seen: f.seen + g.seen } : f);
		}
		for (const [k, g] of b.fields) if (!a.fields.has(k)) fields.set(k, g);
		return { k: 'obj', fields, n: a.n + b.n, hint: a.hint };
	}
	return { k: 'any' };
}

// ── 클래스 모으기: 모양이 같으면 하나로, 이름이 겹치면 번호 ──

type Cls = { name: string; obj: Extract<Ty, { k: 'obj' }> };

function signature(t: Ty): string {
	switch (t.k) {
		case 'str':
			return 's' + (t.fmt ?? '');
		case 'int':
			return 'i' + t.size;
		case 'arr':
			return `[${signature(t.of.ty)}${t.of.nullable ? '?' : ''}]`;
		case 'obj':
			return '{' + [...t.fields].map(([k, f]) => `${JSON.stringify(k)}:${signature(f.shape.ty)}${f.shape.nullable ? '?' : ''}${f.seen < t.n ? '~' : ''}`).join(',') + '}';
		default:
			return t.k;
	}
}

function collect(root: Extract<Ty, { k: 'obj' }>, rootName: string, extraReserved: readonly string[] = []): { classes: Cls[]; nameOf: Map<Ty, string> } {
	const classes: Cls[] = [];
	const nameOf = new Map<Ty, string>();
	const bySig = new Map<string, string>();
	// 언어 기본 타입·import 하는 타입과 같은 이름이면 그 타입을 가린다 (Kotlin 의 class Map → List<Map> 이 내 클래스를 가리킴)
	const used = new Set<string>([...RESERVED_TYPES, ...extraReserved]);
	const visit = (t: Ty, name: string) => {
		if (t.k === 'arr') return visit(t.of.ty, name);
		if (t.k !== 'obj') return;
		const sig = signature(t);
		const same = bySig.get(sig);
		if (same) {
			nameOf.set(t, same);
			return;
		}
		let n = name;
		for (let i = 2; used.has(n); i++) n = name + i;
		used.add(n);
		bySig.set(sig, n);
		nameOf.set(t, n);
		const cls = { name: n, obj: t };
		classes.push(cls);
		for (const [k, f] of t.fields) visit(f.shape.ty, f.shape.ty.k === 'arr' ? pascal(singularHint(k)) : pascal(k));
	};
	visit(root, rootName);
	return { classes, nameOf };
}

/** 배열 키의 단수형 (items → item). 이미 단수면 + Item */
function singularHint(key: string): string {
	const w = words(key);
	if (!w.length) return 'Item';
	const last = w[w.length - 1];
	const one = singular(last);
	return one === last ? [...w, 'item'].join('_') : [...w.slice(0, -1), one].join('_');
}

const RESERVED_TYPES = [
	// Kotlin·Java·TypeScript 기본 타입
	'Any', 'Unit', 'Nothing', 'String', 'Int', 'Long', 'Short', 'Byte', 'Double', 'Float', 'Boolean', 'Char', 'Number', 'Array', 'List', 'Map', 'Set', 'Pair',
	'Object', 'Integer', 'Character', 'Void', 'Class', 'Enum', 'Record', 'Override', 'Deprecated', 'Iterable', 'Collection', 'Comparable', 'Exception', 'Error', 'Throwable',
	'Date', 'Promise', 'Function', 'Symbol', 'BigInt', 'Partial', 'Readonly', 'JSON', 'Math',
	// 생성 코드가 import 하는 타입
	'OffsetDateTime', 'LocalDateTime', 'LocalDate', 'UUID', 'BigInteger', 'BigDecimal', 'JsonProperty', 'SerialName', 'Serializable', 'JsonElement', 'JsonPrimitive'
];

/** 언어마다 더 피할 타입 이름 (Rust 의 Option·Vec, C# 의 Guid·JsonElement 처럼 생성 코드가 쓰는 것) */
const LANG_RESERVED: Partial<Record<Lang, string[]>> = {
	rust: ['Option', 'Vec', 'Box', 'Result', 'Self', 'Value', 'Serialize', 'Deserialize', 'HashMap', 'Some', 'None', 'Ok', 'Err', 'Default', 'Clone', 'Debug'],
	csharp: ['Guid', 'DateTime', 'DateTimeOffset', 'DateOnly', 'JsonElement', 'JsonPropertyName', 'JsonIgnore', 'Dictionary', 'Decimal', 'Task', 'Nullable', 'Console', 'Program'],
	zod: ['z']
};

/** 한 클래스 안에서 이름이 겹치면 번호를 붙인다 (user_id·userId·user-id → userId, userId2, userId3) */
function uniqueNames(keys: string[], name: (k: string) => string, taken: readonly string[] = []): string[] {
	const used = new Set<string>(taken);
	return keys.map((k) => {
		const base = name(k);
		let n = base;
		for (let i = 2; used.has(n); i++) n = base + i;
		used.add(n);
		return n;
	});
}

/** Jackson 은 @JsonProperty("") 를 「이름 없음」으로 읽어 빈 이름 키를 받을 수 없다: 빼고 알린다 */
function jacksonFields(c: Cls, ctx: Ctx): [string, Field][] {
	const all = [...c.obj.fields];
	if (ctx.opts.annotations !== 'jackson' || !c.obj.fields.has('')) return all;
	ctx.notes.push(`${c.name} 의 빈 이름 키("")는 Jackson @JsonProperty 로 적을 수 없어(빈 이름은 「이름 없음」) @JsonIgnoreProperties("") 로 건너뜁니다: 값이 필요하면 @JsonAnySetter 로 받으세요`);
	ctx.imports.add('com.fasterxml.jackson.annotation.JsonIgnoreProperties');
	return all.filter(([k]) => k !== '');
}
const ignoreEmpty = (c: Cls, ctx: Ctx) => (ctx.opts.annotations === 'jackson' && c.obj.fields.has('') ? '@JsonIgnoreProperties("")\n' : '');

/** Kotlin 문자열 리터럴: JSON 이스케이프에 더해 $ 도 (문자열 템플릿) */
const kString = (s: string) => JSON.stringify(s).replace(/\$/g, '\\$');

// ── 출력 ──

export type Result = { code: string; notes: string[]; classes: number };

export function generate(input: string, opts: Options = DEFAULT_OPTIONS): Result {
	const { node } = parseJson(input, true);
	const notes: string[] = [];
	const rootName = pascal(opts.root || 'Root');
	let root: Shape = infer(node, rootName);
	if (root.ty.k === 'arr') {
		notes.push(`최상위가 배열입니다: 항목 하나를 ${rootName} 로 만들었습니다 (List<${rootName}> 로 받으세요)`);
		root = root.ty.of;
	}
	if (root.ty.k !== 'obj') throw new Error('객체(또는 객체 배열) JSON 을 넣으세요');
	const { classes, nameOf } = collect(root.ty, rootName, LANG_RESERVED[opts.lang]);
	const ctx: Ctx = { opts, nameOf, notes, imports: new Set() };
	let code: string;
	switch (opts.lang) {
		case 'kotlin':
			code = kotlin(classes, ctx);
			break;
		case 'java':
			code = java(classes, ctx);
			break;
		case 'typescript':
			code = typescript(classes, ctx);
			break;
		case 'go':
			code = go(classes, ctx);
			break;
		case 'zod':
			code = zod(classes, ctx);
			break;
		case 'rust':
			code = rust(classes, ctx);
			break;
		case 'csharp':
			code = csharp(classes, ctx);
			break;
	}
	if ((opts.lang === 'kotlin' || opts.lang === 'java') && opts.annotations === 'jackson' && opts.richTypes && /\bOffsetDateTime\b/.test(code))
		notes.push('Jackson 은 OffsetDateTime 을 읽을 때 기본으로 UTC 로 바꿉니다 (+09:00 → Z, 같은 순간). 시간대를 그대로 두려면 DeserializationFeature.ADJUST_DATES_TO_CONTEXT_TIME_ZONE 을 끄세요 (Spring Boot: spring.jackson.deserialization.adjust-dates-to-context-time-zone=false)');
	return { code, notes: [...new Set(notes)], classes: classes.length };
}

type Ctx = { opts: Options; nameOf: Map<Ty, string>; notes: string[]; imports: Set<string> };

const isIdLike = (key: string) => /(^|_|[a-z])(id|Id|ID)$/.test(key) || key.toLowerCase() === 'id';
const optionalOf = (f: Field, obj: { n: number }) => f.seen < obj.n;

function explain(t: Ty, key: string, ctx: Ctx) {
	if (t.k === 'any') ctx.notes.push(`「${key}」 값의 종류가 섞여 있어 아무 값(Any/Object/unknown)으로 두었습니다`);
	if (t.k === 'unknown') ctx.notes.push(`「${key}」 는 null 이나 빈 배열만 있어 종류를 알 수 없습니다: 실제 값이 든 예시를 넣으면 정확해집니다`);
	if (t.k === 'arr') explain(t.of.ty, key, ctx);
}

// Kotlin

function kType(t: Ty, key: string, ctx: Ctx): string {
	const rich = ctx.opts.richTypes && ctx.opts.annotations !== 'kotlinx';
	switch (t.k) {
		case 'str':
			if (rich && t.fmt) {
				const [imp, name] = ({ offset: ['java.time.OffsetDateTime', 'OffsetDateTime'], local: ['java.time.LocalDateTime', 'LocalDateTime'], date: ['java.time.LocalDate', 'LocalDate'], uuid: ['java.util.UUID', 'UUID'] } as const)[t.fmt];
				ctx.imports.add(imp);
				return name;
			}
			return 'String';
		case 'int':
			if (t.size === 2) {
				// kotlinx.serialization 에는 BigInteger 직렬화기가 없다: 숫자 원문을 그대로 담는 JsonPrimitive 로
				if (ctx.opts.annotations === 'kotlinx') {
					ctx.imports.add('kotlinx.serialization.json.JsonPrimitive');
					ctx.notes.push(`「${key}」 는 Long 을 넘는 정수인데 kotlinx.serialization 에는 BigInteger 직렬화기가 없어 JsonPrimitive 로 두었습니다 (.content.toBigInteger()). 다시 쓸 때 kotlinx 는 Long·ULong 을 넘는 음수를 Double 로 써서 값이 바뀝니다`);
					return 'JsonPrimitive';
				}
				ctx.imports.add('java.math.BigInteger');
				return 'BigInteger';
			}
			return t.size === 1 || isIdLike(key) ? 'Long' : 'Int';
		case 'float':
			return 'Double';
		case 'bool':
			return 'Boolean';
		case 'arr':
			return `List<${kType(t.of.ty, key, ctx)}${t.of.nullable ? '?' : ''}>`;
		case 'obj':
			return ctx.nameOf.get(t)!;
		default:
			if (ctx.opts.annotations === 'kotlinx') {
				ctx.imports.add('kotlinx.serialization.json.JsonElement');
				return 'JsonElement';
			}
			return 'Any';
	}
}

function kotlin(classes: Cls[], ctx: Ctx): string {
	const { annotations } = ctx.opts;
	if (annotations === 'kotlinx') {
		ctx.imports.add('kotlinx.serialization.Serializable');
		if (ctx.opts.richTypes) ctx.notes.push('kotlinx.serialization 은 java.time·UUID 를 기본으로 직렬화하지 못해 문자열로 두었습니다');
	}
	const blocks = classes.map((c) => {
		const fields = jacksonFields(c, ctx);
		const names = uniqueNames(fields.map(([k]) => k), camel);
		const lines = fields.map(([key, f], i) => {
			explain(f.shape.ty, key, ctx);
			const name = names[i];
			const ann: string[] = [];
			if (name !== key) {
				if (annotations === 'jackson') {
					ctx.imports.add('com.fasterxml.jackson.annotation.JsonProperty');
					ann.push(`@JsonProperty(${kString(key)})`);
					// aB 의 getter getAB 는 빈 규칙으로 "ab"(Jackson 3 은 "AB") 라 매개변수와 이어지지 않아 쓸 때 키가 하나 더 생긴다
					if (/^[a-z][A-Z]/.test(name)) ann.push(`@get:JsonProperty(${kString(key)})`);
				} else if (annotations === 'kotlinx') {
					ctx.imports.add('kotlinx.serialization.SerialName');
					ann.push(`@SerialName(${kString(key)})`);
				}
			}
			const nullable = f.shape.nullable || optionalOf(f, c.obj) || f.shape.ty.k === 'unknown';
			const type = kType(f.shape.ty, key, ctx) + (nullable ? '?' : '');
			return `${ann.map((a) => `    ${a}\n`).join('')}    val ${kotlinIdent(name)}: ${type}${nullable ? ' = null' : ''},`;
		});
		const head = annotations === 'kotlinx' ? '@Serializable\n' : ignoreEmpty(c, ctx);
		return lines.length ? `${head}data class ${c.name}(\n${lines.join('\n')}\n)` : `${head}class ${c.name}`;
	});
	return withImports(ctx, (i) => `import ${i}`) + blocks.join('\n\n') + '\n';
}

// Java

const BOX: Record<string, string> = { int: 'Integer', long: 'Long', double: 'Double', boolean: 'Boolean' };

function jType(t: Ty, key: string, ctx: Ctx, boxed: boolean): string {
	const prim = (p: string) => (boxed ? BOX[p] : p);
	switch (t.k) {
		case 'str':
			if (ctx.opts.richTypes && t.fmt) {
				const [imp, name] = ({ offset: ['java.time.OffsetDateTime', 'OffsetDateTime'], local: ['java.time.LocalDateTime', 'LocalDateTime'], date: ['java.time.LocalDate', 'LocalDate'], uuid: ['java.util.UUID', 'UUID'] } as const)[t.fmt];
				ctx.imports.add(imp);
				return name;
			}
			return 'String';
		case 'int':
			if (t.size === 2) {
				ctx.imports.add('java.math.BigInteger');
				return 'BigInteger';
			}
			return prim(t.size === 1 || isIdLike(key) ? 'long' : 'int');
		case 'float':
			return prim('double');
		case 'bool':
			return prim('boolean');
		case 'arr':
			ctx.imports.add('java.util.List');
			return `List<${jType(t.of.ty, key, ctx, true)}>`;
		case 'obj':
			return ctx.nameOf.get(t)!;
		default:
			return 'Object';
	}
}

function java(classes: Cls[], ctx: Ctx): string {
	const record = (c: Cls, indent: string, nested: string[]) => {
		const fields = jacksonFields(c, ctx);
		const names = uniqueNames(fields.map(([k]) => k), (k) => javaIdent(camel(k)));
		const params = fields.map(([key, f], i) => {
			explain(f.shape.ty, key, ctx);
			const name = names[i];
			let ann = '';
			if (name !== key && ctx.opts.annotations === 'jackson') {
				ctx.imports.add('com.fasterxml.jackson.annotation.JsonProperty');
				ann = `@JsonProperty(${JSON.stringify(key)}) `;
			}
			const boxed = f.shape.nullable || optionalOf(f, c.obj);
			return `${indent}        ${ann}${jType(f.shape.ty, key, ctx, boxed)} ${name}`;
		});
		const head = `${ignoreEmpty(c, ctx).replace(/^./, (x) => indent + x)}${indent}public record ${c.name}(`;
		const body = nested.length ? ` {\n\n${nested.join('\n\n')}\n${indent}}` : ' {\n' + indent + '}';
		return params.length ? `${head}\n${params.join(',\n')})${body}` : `${head})${body}`;
	};
	const [root, ...rest] = classes;
	const inner = rest.map((c) => record(c, '    ', []));
	const code = record(root, '', inner);
	return withImports(ctx, (i) => `import ${i};`) + code + '\n';
}

// TypeScript

function tsType(t: Ty, ctx: Ctx, key: string): string {
	switch (t.k) {
		case 'str':
			return 'string';
		case 'int':
			if (t.unsafe) ctx.notes.push(`「${key}」 는 2^53 을 넘는 정수라 JavaScript 숫자로 받으면 값이 바뀝니다: 서버에서 문자열로 보내는 것을 고려하세요`);
			return 'number';
		case 'float':
			return 'number';
		case 'bool':
			return 'boolean';
		case 'arr': {
			const inner = tsType(t.of.ty, ctx, key) + (t.of.nullable ? ' | null' : '');
			return /[ |]/.test(inner) ? `(${inner})[]` : `${inner}[]`;
		}
		case 'obj':
			return ctx.nameOf.get(t)!;
		default:
			return 'unknown';
	}
}

function typescript(classes: Cls[], ctx: Ctx): string {
	return (
		classes
			.map((c) => {
				const lines = [...c.obj.fields].map(([key, f]) => {
					explain(f.shape.ty, key, ctx);
					const prop = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
					const opt = optionalOf(f, c.obj) ? '?' : '';
					const type = tsType(f.shape.ty, ctx, key);
					return `  ${prop}${opt}: ${type}${f.shape.nullable && type !== 'unknown' ? ' | null' : ''};`;
				});
				return `export interface ${c.name} {\n${lines.join('\n')}${lines.length ? '\n' : ''}}`;
			})
			.join('\n\n') + '\n'
	);
}

// Go

function goType(t: Ty, ctx: Ctx, key: string): string {
	switch (t.k) {
		case 'str':
			if (ctx.opts.richTypes && t.fmt === 'offset') {
				ctx.imports.add('time');
				return 'time.Time';
			}
			return 'string';
		case 'int':
			if (t.size === 2) {
				ctx.imports.add('encoding/json');
				return 'json.Number';
			}
			return t.size === 1 || isIdLike(key) ? 'int64' : 'int';
		case 'float':
			return 'float64';
		case 'bool':
			return 'bool';
		case 'arr': {
			// null 원소는 포인터여야 null 로 남는다 ([]Item 이면 빈 구조체 {} 가 됨)
			const inner = goType(t.of.ty, ctx, key);
			return '[]' + (t.of.nullable && !/^(\[\]|any$|json\.Number$)/.test(inner) ? '*' : '') + inner;
		}
		case 'obj':
			return ctx.nameOf.get(t)!;
		default:
			return 'any';
	}
}

function go(classes: Cls[], ctx: Ctx): string {
	const blocks = classes.map((c) => {
		const used = new Set<string>();
		const rows = [...c.obj.fields].map(([key, f]) => {
			explain(f.shape.ty, key, ctx);
			let name = goName(key);
			for (let i = 2; used.has(name); i++) name = goName(key) + i;
			used.add(name);
			let type = goType(f.shape.ty, ctx, key);
			const ref = !/^(\[\]|any$|json\.Number$)/.test(type);
			// null 이 올 수 있거나, 일부에만 있는 객체는 포인터 (값 타입 구조체는 omitempty 로도 빠지지 않는다)
			if (ref && (f.shape.nullable || (optionalOf(f, c.obj) && f.shape.ty.k === 'obj'))) type = '*' + type;
			// encoding/json 의 태그 이름에 쓸 수 있는 글자 (isValidTag): 쉼표·따옴표·역슬래시·` 는 안 된다
			const tagOk = key !== '' && [...key].every((ch) => /[\p{L}\p{N}]/u.test(ch) || '!#$%&()*+-./:;<=>?@[]^_{|}~ '.includes(ch));
			if (!tagOk) ctx.notes.push(`「${key}」 는 Go 의 json 태그로 적을 수 없는 이름이라 ${name} 를 json:"-" 로 두었습니다: 이 키는 직접 UnmarshalJSON 으로 읽어야 합니다`);
			const tag = tagOk ? `\`json:"${key}${optionalOf(f, c.obj) || f.shape.nullable ? ',omitempty' : ''}"\`` : '`json:"-"`';
			return [name, type, tag];
		});
		const w0 = Math.max(0, ...rows.map((r) => r[0].length));
		const w1 = Math.max(0, ...rows.map((r) => r[1].length));
		const lines = rows.map(([n, t, g]) => `\t${n.padEnd(w0)} ${t.padEnd(w1)} ${g}`);
		return `type ${c.name} struct {\n${lines.join('\n')}${lines.length ? '\n' : ''}}`;
	});
	const imps = [...ctx.imports].sort();
	const head = imps.length === 1 ? `import "${imps[0]}"\n\n` : imps.length ? `import (\n${imps.map((i) => `\t"${i}"`).join('\n')}\n)\n\n` : '';
	return head + blocks.join('\n\n') + '\n';
}

/** 날짜·시각·UUID 꼴 문자열 필드가 있는지 (richTypes 일 때 언어별 안내용) */
const hasFmt = (classes: Cls[], ctx: Ctx, fmts: StrFmt[]) => ctx.opts.richTypes && classes.some((c) => [...c.obj.fields.values()].some((f) => f.shape.ty.k === 'str' && fmts.includes(f.shape.ty.fmt)));

// Zod 4: 스키마(const)와 같은 이름의 타입(z.infer). 쓰는 클래스가 먼저 나와야 해서 의존 순서로

/** 클래스를 쓰는 쪽보다 먼저 (Zod 는 const 라 정의 전에 쓸 수 없다) */
function dependencyOrder(classes: Cls[], ctx: Ctx): Cls[] {
	const byName = new Map(classes.map((c) => [c.name, c]));
	const done = new Set<string>();
	const out: Cls[] = [];
	const refs = (t: Ty, acc: string[]) => {
		if (t.k === 'arr') refs(t.of.ty, acc);
		else if (t.k === 'obj') acc.push(ctx.nameOf.get(t)!);
		return acc;
	};
	const visit = (c: Cls) => {
		if (done.has(c.name)) return;
		done.add(c.name);
		for (const f of c.obj.fields.values()) for (const n of refs(f.shape.ty, [])) visit(byName.get(n)!);
		out.push(c);
	};
	classes.forEach(visit);
	return out;
}

function zType(t: Ty, ctx: Ctx, key: string): string {
	switch (t.k) {
		case 'str':
			if (ctx.opts.richTypes && t.fmt) return { offset: 'z.iso.datetime({ offset: true })', local: 'z.iso.datetime({ local: true })', date: 'z.iso.date()', uuid: 'z.guid()' }[t.fmt];
			return 'z.string()';
		case 'int':
			// z.number().int() 는 안전한 정수(2^53 미만)만 받는다
			if (t.unsafe) {
				ctx.notes.push(`「${key}」 는 2^53 을 넘는 정수라 JSON.parse 가 값을 바꾸고 z.int() 검사도 통과하지 못해 z.number() 로 두었습니다: 서버에서 문자열로 보내는 것을 고려하세요`);
				return 'z.number()';
			}
			return 'z.number().int()';
		case 'float':
			return 'z.number()';
		case 'bool':
			return 'z.boolean()';
		case 'arr':
			return `z.array(${zType(t.of.ty, ctx, key)}${t.of.nullable && t.of.ty.k !== 'unknown' && t.of.ty.k !== 'any' ? '.nullable()' : ''})`;
		case 'obj':
			return ctx.nameOf.get(t)!;
		default:
			return 'z.unknown()';
	}
}

/** 객체 리터럴 키: 식별자면 그대로, 아니면 따옴표. __proto__ 는 따옴표로도 프로토타입이 되니 계산된 키로 */
const jsKey = (k: string) => (k === '__proto__' ? `[${JSON.stringify(k)}]` : /^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));

function zod(classes: Cls[], ctx: Ctx): string {
	if (hasFmt(classes, ctx, ['uuid'])) ctx.notes.push('UUID 는 z.guid() (8-4-4-4-12 16진수면 통과) 로 두었습니다: z.uuid() 는 RFC 9562 의 버전·변형 비트까지 검사해 임의 값을 거절할 수 있습니다');
	const blocks = dependencyOrder(classes, ctx).map((c) => {
		const lines = [...c.obj.fields].map(([key, f]) => {
			explain(f.shape.ty, key, ctx);
			let t = zType(f.shape.ty, ctx, key);
			const loose = f.shape.ty.k === 'unknown' || f.shape.ty.k === 'any';
			if (f.shape.nullable && !loose) t += '.nullable()';
			if (optionalOf(f, c.obj) && !loose) t += '.optional()';
			return `  ${jsKey(key)}: ${t},`;
		});
		return `export const ${c.name} = z.object({\n${lines.join('\n')}${lines.length ? '\n' : ''}});\nexport type ${c.name} = z.infer<typeof ${c.name}>;`;
	});
	return `import { z } from 'zod';\n\n${blocks.join('\n\n')}\n`;
}

// Rust (serde): 이름이 키와 다르면 #[serde(rename)], 없을 수 있으면 Option + default, 큰 정수는 serde_json::Number

const RUST_KEYWORDS = new Set(['as', 'break', 'const', 'continue', 'crate', 'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self', 'Self', 'static', 'struct', 'super', 'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while', 'async', 'await', 'dyn', 'abstract', 'become', 'box', 'do', 'final', 'macro', 'override', 'priv', 'typeof', 'unsized', 'virtual', 'yield', 'try', 'gen']);
/** r#type 처럼 원시 식별자로. crate·self·super·Self 는 원시 식별자로도 못 써서 _ 를 붙인다 */
const rustIdent = (n: string) => (['crate', 'self', 'super', 'Self'].includes(n) ? n + '_' : RUST_KEYWORDS.has(n) ? 'r#' + n : n);
const snake = (k: string) => {
	const w = words(k);
	return w.length ? (/^[0-9]/.test(w[0]) ? '_' : '') + w.join('_') : 'value';
};

function rType(t: Ty, ctx: Ctx, key: string): string {
	switch (t.k) {
		case 'str':
			return 'String';
		case 'int':
			if (t.size === 2) {
				ctx.notes.push(`「${key}」 는 i64 를 넘는 정수라 serde_json::Number 로 두었습니다: Cargo.toml 의 serde_json 에 features = ["arbitrary_precision"] 를 켜야 값이 그대로 남습니다`);
				return 'serde_json::Number';
			}
			if (t.negZero) {
				ctx.notes.push(`「${key}」 에 -0 이 있어 f64 로 두었습니다: serde_json 은 -0 을 부호를 지키려고 실수로 읽어 정수 타입이면 실패합니다`);
				return 'f64';
			}
			return t.size === 1 || isIdLike(key) ? 'i64' : 'i32';
		case 'float':
			return 'f64';
		case 'bool':
			return 'bool';
		case 'arr': {
			const inner = rType(t.of.ty, ctx, key);
			return `Vec<${t.of.nullable && inner !== 'serde_json::Value' ? `Option<${inner}>` : inner}>`;
		}
		case 'obj':
			return ctx.nameOf.get(t)!;
		default:
			return 'serde_json::Value';
	}
}

function rust(classes: Cls[], ctx: Ctx): string {
	if (hasFmt(classes, ctx, ['offset', 'local', 'date', 'uuid'])) ctx.notes.push('날짜·시각·UUID 는 String 으로 두었습니다: chrono(serde 기능)·uuid 크레이트를 쓰면 DateTime<FixedOffset>·NaiveDateTime·NaiveDate·Uuid 로 바꿀 수 있습니다');
	const blocks = classes.map((c) => {
		const fields = [...c.obj.fields];
		const names = uniqueNames(fields.map(([k]) => k), snake);
		const lines = fields.map(([key, f], i) => {
			explain(f.shape.ty, key, ctx);
			const name = names[i];
			const attrs: string[] = [];
			if (name !== key) attrs.push(`rename = ${JSON.stringify(key)}`);
			let type = rType(f.shape.ty, ctx, key);
			const value = type === 'serde_json::Value';
			const optional = optionalOf(f, c.obj);
			if (!value && (f.shape.nullable || optional)) type = `Option<${type}>`;
			// 일부에만 있는 키: 없으면 None, 쓸 때도 빼서 원래처럼 (null 이 왔던 키도 빠진다)
			if (optional) attrs.push('default', `skip_serializing_if = "${value ? 'serde_json::Value::is_null' : 'Option::is_none'}"`);
			return `${attrs.length ? `    #[serde(${attrs.join(', ')})]\n` : ''}    pub ${rustIdent(name)}: ${type},`;
		});
		return `#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct ${c.name} {\n${lines.join('\n')}${lines.length ? '\n' : ''}}`;
	});
	return `use serde::{Deserialize, Serialize};\n\n${blocks.join('\n\n')}\n`;
}

// C# (System.Text.Json, .NET 8+): 늘 있는 키는 required, 없을 수 있으면 nullable + 쓸 때 null 이면 뺌

function csType(t: Ty, ctx: Ctx, key: string): string {
	switch (t.k) {
		case 'str':
			if (ctx.opts.richTypes && t.fmt) {
				ctx.imports.add('System');
				return { offset: 'DateTimeOffset', local: 'DateTime', date: 'DateOnly', uuid: 'Guid' }[t.fmt];
			}
			return 'string';
		case 'int':
			if (t.size === 2) {
				// System.Text.Json 은 BigInteger 를 읽지 못한다: 원문을 그대로 담는 JsonElement 로
				ctx.imports.add('System.Text.Json');
				ctx.notes.push(`「${key}」 는 long 을 넘는 정수라 JsonElement 로 두었습니다 (System.Text.Json 은 BigInteger 를 바로 읽지 못함: BigInteger.Parse(x.GetRawText()))`);
				return 'JsonElement';
			}
			return t.size === 1 || isIdLike(key) ? 'long' : 'int';
		case 'float':
			return 'double';
		case 'bool':
			return 'bool';
		case 'arr': {
			ctx.imports.add('System.Collections.Generic');
			const inner = csType(t.of.ty, ctx, key);
			return `List<${inner}${t.of.nullable && inner !== 'object?' ? '?' : ''}>`;
		}
		case 'obj':
			return ctx.nameOf.get(t)!;
		default:
			return 'object?';
	}
}

function csharp(classes: Cls[], ctx: Ctx): string {
	if (hasFmt(classes, ctx, ['offset', 'local'])) ctx.notes.push('DateTimeOffset·DateTime 은 100나노초(소수 7자리)까지라 그 아래 자리는 잘리고, 다시 쓸 때 Z 는 +00:00 으로 씁니다 (같은 순간)');
	const blocks = classes.map((c) => {
		const fields = [...c.obj.fields];
		// 클래스와 같은 이름의 속성은 안 된다 (CS0542)
		const names = uniqueNames(fields.map(([k]) => k), pascal, [c.name]);
		const lines = fields.map(([key, f], i) => {
			explain(f.shape.ty, key, ctx);
			const name = names[i];
			const attrs: string[] = [];
			if (name !== key) {
				ctx.imports.add('System.Text.Json.Serialization');
				attrs.push(`[JsonPropertyName(${JSON.stringify(key)})]`);
			}
			let type = csType(f.shape.ty, ctx, key);
			const optional = optionalOf(f, c.obj);
			if ((f.shape.nullable || optional) && !type.endsWith('?')) type += '?';
			if (optional) {
				ctx.imports.add('System.Text.Json.Serialization');
				attrs.push('[JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]');
			}
			const req = optional ? '' : 'required ';
			return `${attrs.map((a) => `    ${a}\n`).join('')}    public ${req}${type} ${name} { get; set; }`;
		});
		return `public class ${c.name}\n{\n${lines.join('\n\n')}${lines.length ? '\n' : ''}}`;
	});
	return '#nullable enable\n' + withImports(ctx, (i) => `using ${i};`) + blocks.join('\n\n') + '\n';
}

function withImports(ctx: Ctx, line: (i: string) => string): string {
	const imps = [...ctx.imports].sort();
	return imps.length ? imps.map(line).join('\n') + '\n\n' : '';
}
