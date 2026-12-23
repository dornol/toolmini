// JSON Schema: 예시 JSON → 스키마 만들기, 스키마로 JSON 검사 (Draft 2020-12, Draft-07 의 items 배열·definitions·dependencies 도).
// 검사는 공식 JSON-Schema-Test-Suite 의 해당 키워드 시험과 Python jsonschema 로 맞춘다 (tests/fixtures/jsonschema).
// 지원하지 않는 것: $dynamicRef·unevaluated*·바깥 $ref(다른 파일·URL). 쓰였으면 알린다.

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Schema = boolean | { [k: string]: unknown };
export type SchemaError = { path: string; schemaPath: string; keyword: string; message: string };
export type ValidateOptions = { assertFormat?: boolean };
export type Validated = { valid: boolean; errors: SchemaError[]; notes: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const typeOf = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number') : typeof v);
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const ptr = (p: (string | number)[]) => (p.length ? '/' + p.map((x) => String(x).replace(/~/g, '~0').replace(/\//g, '~1')).join('/') : '');

/** JSON 값 같음 (1 과 1.0 은 같고, 객체 키 순서는 상관없음) */
export function jsonEqual(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (typeof a === 'number' && typeof b === 'number') return a === b;
	if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => jsonEqual(x, b[i]));
	if (isObj(a) && isObj(b)) {
		const ka = Object.keys(a);
		return ka.length === Object.keys(b).length && ka.every((k) => has(b, k) && jsonEqual(a[k], b[k]));
	}
	return false;
}

const KNOWN = new Set(
	'$schema $id $ref $defs definitions $anchor $comment title description default examples deprecated readOnly writeOnly type enum const multipleOf maximum exclusiveMaximum minimum exclusiveMinimum maxLength minLength pattern format items prefixItems additionalItems contains minContains maxContains maxItems minItems uniqueItems properties patternProperties additionalProperties required minProperties maxProperties dependentRequired dependentSchemas dependencies propertyNames allOf anyOf oneOf not if then else contentEncoding contentMediaType contentSchema $vocabulary'.split(
		' '
	)
);
const UNSUPPORTED = new Set(['$dynamicRef', '$dynamicAnchor', '$recursiveRef', '$recursiveAnchor', 'unevaluatedProperties', 'unevaluatedItems']);

// ── format (assertFormat 일 때만 검사. 2020-12 기본은 주석일 뿐) ──
const FORMATS: Record<string, (s: string) => boolean> = {
	'date-time': (s) => /^\d{4}-\d\d-\d\d[Tt]\d\d:\d\d:\d\d(\.\d+)?([Zz]|[+-]\d\d:\d\d)$/.test(s) && validDate(s.slice(0, 10)) && validTime(s.slice(11)),
	date: (s) => /^\d{4}-\d\d-\d\d$/.test(s) && validDate(s),
	time: (s) => /^\d\d:\d\d:\d\d(\.\d+)?([Zz]|[+-]\d\d:\d\d)$/.test(s) && validTime(s),
	email: (s) => validEmail(s),
	uuid: (s) => /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(s),
	ipv4: (s) => /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(s),
	ipv6: (s) => validIpv6(s),
	uri: (s) => /^[A-Za-z][A-Za-z0-9+.-]*:[^\s<>"{}|\\^`]*$/.test(s),
	hostname: (s) => s.length <= 253 && s.split('.').every((l) => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(l))
};
// RFC 5321 Mailbox: 점 원자 또는 따옴표 로컬, 도메인 또는 [IPv4]·[IPv6:…]
function validEmail(s: string): boolean {
	const at = s.lastIndexOf('@');
	if (at < 1) return false;
	const local = s.slice(0, at), dom = s.slice(at + 1);
	const atom = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+";
	const localOk = new RegExp(`^${atom}(\\.${atom})*$`).test(local) || /^"([\x20\x21\x23-\x5b\x5d-\x7e]|\\[\x20-\x7e])*"$/.test(local);
	if (!localOk) return false;
	const lit = /^\[(.*)\]$/.exec(dom);
	if (lit) return /^IPv6:/i.test(lit[1]) ? validIpv6(lit[1].slice(5)) : FORMATS.ipv4(lit[1]);
	return FORMATS.hostname(dom);
}
function validDate(s: string): boolean {
	const [y, m, d] = s.split('-').map(Number);
	const days = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
	return m >= 1 && m <= 12 && d >= 1 && d <= days[m - 1];
}
function validTime(s: string): boolean {
	const m = /^(\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:[Zz]|([+-])(\d\d):(\d\d))$/.exec(s);
	if (!m) return false;
	const [h, mi, se] = [+m[1], +m[2], +m[3]];
	if (m[4] && (+m[5] > 23 || +m[6] > 59)) return false;
	if (h > 23 || mi > 59 || se > 60) return false;
	if (se === 60) {
		// 윤초는 UTC 23:59:60 일 때만
		const off = m[4] ? (m[4] === '+' ? 1 : -1) * (+m[5] * 60 + +m[6]) : 0;
		const utc = (((h * 60 + mi - off) % 1440) + 1440) % 1440;
		return utc === 23 * 60 + 59;
	}
	return true;
}
function validIpv6(s: string): boolean {
	if (!/^[0-9A-Fa-f:.]+$/.test(s) || s.includes(':::') || (s.match(/::/g)?.length ?? 0) > 1) return false;
	if ((s.startsWith(':') && !s.startsWith('::')) || (s.endsWith(':') && !s.endsWith('::'))) return false;
	let parts = s.split(':');
	let v4 = 0;
	if (parts.at(-1)!.includes('.')) {
		if (!FORMATS.ipv4(parts.at(-1)!)) return false;
		parts = parts.slice(0, -1);
		v4 = 2;
	}
	const dbl = s.includes('::');
	const groups = parts.filter((p, i) => !(p === '' && (dbl || i === 0 || i === parts.length - 1)));
	if (groups.some((g) => !/^[0-9A-Fa-f]{1,4}$/.test(g))) return false;
	if (!dbl && (s.startsWith(':') || (s.endsWith(':') && !v4))) return false;
	return dbl ? groups.length + v4 < 8 : groups.length + v4 === 8;
}

// 배수 검사는 적힌 10진수 그대로 (0.0075 는 0.0001 의 배수, 8.75000000000001 은 0.25 의 배수가 아님): 부동소수점 나눗셈 오차를 피한다
function decimal(x: number): [bigint, number] {
	const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(x))!;
	const frac = m[3] ?? '';
	const exp = Number(m[4] ?? 0) - frac.length;
	return [BigInt(m[1] + m[2] + frac), exp];
}
function isMultiple(x: number, d: number): boolean {
	if (!Number.isFinite(x)) return false;
	const [a, ea] = decimal(x), [b, eb] = decimal(d);
	const e = Math.min(ea, eb);
	const A = a * 10n ** BigInt(ea - e), B = b * 10n ** BigInt(eb - e);
	return A % B === 0n;
}

// ── 검사 ──
// active: 지금 따라가는 중인 ($ref 대상 → 그때의 값들). JSON 값에는 고리가 없어 같은 쌍이 다시 나오면 값은 그대로인데 스키마만 도는 것
// (anyOf 등은 경로를 새로 세므로 경로가 아니라 값 자체로 본다. 원시값은 아래로 내려갈 곳이 없어 같은 값이 다시 나오면 역시 고리)
type Ctx = { root: Schema; anchors: Map<string, Schema>; notes: Set<string>; opts: ValidateOptions; draft7: boolean; depth: number; active: Map<Schema, Set<unknown>> };
/** 재귀 스키마로 따라 들어가는 $ref 단계 한도: 브라우저마다 다른 호출 스택을 넘기 전에 같은 자리에서 멈춘다
 * (Node·Chromium 에서 anyOf 를 낀 재귀는 약 400단계에서 스택이 넘친다. Python jsonschema 4.26 은 약 160단계에서 RecursionError — tests/fixtures/limits) */
export const MAX_REF_DEPTH = 250;

/** uniqueItems 용: jsonEqual 이 같다고 보는 값은 같은 글 (객체 키 순서 무시) */
function canonical(v: unknown): string {
	if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
	if (isObj(v))
		return (
			'{' +
			Object.keys(v)
				.sort()
				.map((k) => JSON.stringify(k) + ':' + canonical(v[k]))
				.join(',') +
			'}'
		);
	return JSON.stringify(v) ?? 'undefined';
}

function resolveRef(ref: string, ctx: Ctx): Schema {
	if (!ref.startsWith('#')) {
		ctx.notes.add(`바깥 $ref "${ref}" 는 읽지 않습니다 (같은 문서 안의 #/… 만): 그 부분은 통과로 봅니다`);
		return true;
	}
	if (/^#[A-Za-z_][\w.-]*$/.test(ref)) {
		const a = ctx.anchors.get(ref.slice(1));
		if (a !== undefined) return a;
		throw new Error(`$ref "${ref}" 의 $anchor 가 없습니다`);
	}
	let cur: unknown = ctx.root;
	for (const raw of ref.slice(1).split('/').slice(1)) {
		const k = decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~');
		if (Array.isArray(cur)) cur = cur[Number(k)];
		else if (isObj(cur)) cur = cur[k];
		else cur = undefined;
		if (cur === undefined) throw new Error(`$ref "${ref}" 가 가리키는 곳이 없습니다`);
	}
	return cur as Schema;
}

function collectAnchors(s: unknown, m: Map<string, Schema>) {
	if (Array.isArray(s)) return s.forEach((x) => collectAnchors(x, m));
	if (!isObj(s)) return;
	if (typeof s.$anchor === 'string') m.set(s.$anchor, s);
	if (typeof s.$id === 'string' && s.$id.startsWith('#')) m.set(s.$id.slice(1), s);
	for (const [k, v] of Object.entries(s)) if (k !== 'enum' && k !== 'const' && k !== 'default' && k !== 'examples') collectAnchors(v, m);
}

function check(schema: Schema, inst: unknown, path: (string | number)[], sp: string, ctx: Ctx, out: SchemaError[]): void {
	if (ctx.depth > MAX_REF_DEPTH) throw new Error(`$ref 를 ${MAX_REF_DEPTH}단계 넘게 따라 들어갔습니다 — 값이 너무 깊어 검사를 멈춥니다 (Python jsonschema 4.26 은 약 160단계에서 RecursionError)`);
	if (schema === true || schema === undefined) return;
	if (schema === false) return void out.push({ path: ptr(path), schemaPath: sp, keyword: 'false', message: '스키마가 false 라 어떤 값도 받지 않습니다' });
	const s = schema;
	const err = (keyword: string, message: string, at = path) => out.push({ path: ptr(at), schemaPath: `${sp}/${keyword}`, keyword, message });
	for (const k of Object.keys(s)) if (UNSUPPORTED.has(k)) ctx.notes.add(`${k} 는 지원하지 않아 건너뜁니다`);
	if (typeof s.$ref === 'string') {
		const target = resolveRef(s.$ref, ctx);
		let seen = ctx.active.get(target as Schema);
		if (seen?.has(inst)) throw new Error(`$ref 가 끝없이 돌고 있습니다 (${s.$ref} 가 값은 그대로인 채 자기 자신을 다시 가리킴)`);
		if (!seen) ctx.active.set(target as Schema, (seen = new Set()));
		seen.add(inst);
		ctx.depth++;
		try {
			check(target, inst, path, `${sp}/$ref`, ctx, out);
		} finally {
			ctx.depth--;
			seen.delete(inst);
		}
		// Draft-07 에서는 $ref 옆의 키워드를 무시한다
		if (ctx.draft7) return;
	}
	const t = typeOf(inst);
	if (s.type !== undefined) {
		const ts = Array.isArray(s.type) ? (s.type as string[]) : [s.type as string];
		const ok = ts.some((x) => x === t || (x === 'number' && t === 'integer') || (x === 'integer' && typeof inst === 'number' && Number.isInteger(inst)));
		if (!ok) err('type', `${ts.join(' 또는 ')} 여야 하는데 ${t === 'integer' ? 'number(정수)' : t} 입니다`);
	}
	if (Array.isArray(s.enum) && !s.enum.some((e) => jsonEqual(e, inst))) err('enum', `${s.enum.map((e) => JSON.stringify(e)).join(', ')} 중 하나여야 합니다`);
	if ('const' in s && !jsonEqual(s.const, inst)) err('const', `${JSON.stringify(s.const)} 이어야 합니다`);
	if (typeof inst === 'number') {
		if (typeof s.minimum === 'number' && inst < s.minimum) err('minimum', `${s.minimum} 이상이어야 합니다`);
		if (typeof s.maximum === 'number' && inst > s.maximum) err('maximum', `${s.maximum} 이하여야 합니다`);
		if (typeof s.exclusiveMinimum === 'number' && inst <= s.exclusiveMinimum) err('exclusiveMinimum', `${s.exclusiveMinimum} 보다 커야 합니다`);
		if (typeof s.exclusiveMaximum === 'number' && inst >= s.exclusiveMaximum) err('exclusiveMaximum', `${s.exclusiveMaximum} 보다 작아야 합니다`);
		if (typeof s.multipleOf === 'number' && s.multipleOf > 0 && !isMultiple(inst, s.multipleOf)) err('multipleOf', `${s.multipleOf} 의 배수여야 합니다`);
	}
	if (typeof inst === 'string') {
		const len = [...inst].length;
		if (typeof s.minLength === 'number' && len < s.minLength) err('minLength', `${s.minLength}글자 이상이어야 합니다 (지금 ${len})`);
		if (typeof s.maxLength === 'number' && len > s.maxLength) err('maxLength', `${s.maxLength}글자 이하여야 합니다 (지금 ${len})`);
		if (typeof s.pattern === 'string') {
			let re: RegExp;
			try {
				re = new RegExp(s.pattern, 'u');
			} catch {
				re = new RegExp(s.pattern);
			}
			if (!re.test(inst)) err('pattern', `정규식 ${s.pattern} 에 맞지 않습니다`);
		}
		if (typeof s.format === 'string' && ctx.opts.assertFormat) {
			const f = FORMATS[s.format];
			if (f && !f(inst)) err('format', `${s.format} 형식이 아닙니다`);
		}
	}
	if (Array.isArray(inst)) {
		if (typeof s.minItems === 'number' && inst.length < s.minItems) err('minItems', `항목이 ${s.minItems}개 이상이어야 합니다 (지금 ${inst.length})`);
		if (typeof s.maxItems === 'number' && inst.length > s.maxItems) err('maxItems', `항목이 ${s.maxItems}개 이하여야 합니다 (지금 ${inst.length})`);
		// 짝마다 비교하면 제곱 시간 (8만 개에 76초): 정규화한 글로 한 번에. 알리는 짝은 예전과 같이 가장 앞의 i 와 그 다음 같은 j
		if (s.uniqueItems === true) {
			const first = new Map<string, number>();
			let best: [number, number] | null = null;
			for (let j = 0; j < inst.length; j++) {
				const k = canonical(inst[j]);
				const i = first.get(k);
				if (i === undefined) first.set(k, j);
				else if (!best || i < best[0]) best = [i, j];
			}
			if (best) err('uniqueItems', `${best[0]}번째와 ${best[1]}번째 항목이 같습니다`);
		}
		// 2020-12: prefixItems + items, Draft-07: items(배열) + additionalItems
		const prefix = Array.isArray(s.prefixItems) ? (s.prefixItems as Schema[]) : Array.isArray(s.items) ? (s.items as Schema[]) : [];
		const rest = Array.isArray(s.items) ? s.additionalItems : s.items;
		inst.forEach((v, i) => {
			if (i < prefix.length) check(prefix[i], v, [...path, i], `${sp}/${Array.isArray(s.prefixItems) ? 'prefixItems' : 'items'}/${i}`, ctx, out);
			else if (rest === false) {
				if (i === prefix.length) err(Array.isArray(s.items) ? 'additionalItems' : 'items', `항목은 ${prefix.length}개까지입니다 (지금 ${inst.length})`);
			} else if (rest !== undefined) check(rest as Schema, v, [...path, i], `${sp}/${Array.isArray(s.items) ? 'additionalItems' : 'items'}`, ctx, out);
		});
		if (s.contains !== undefined) {
			const n = inst.filter((v) => !collect(s.contains as Schema, v, ctx).length).length;
			const min = typeof s.minContains === 'number' ? s.minContains : 1;
			if (n < min) err('contains', min === 1 ? 'contains 에 맞는 항목이 하나도 없습니다' : `contains 에 맞는 항목이 ${min}개 이상이어야 합니다 (지금 ${n})`);
			if (typeof s.maxContains === 'number' && n > s.maxContains) err('maxContains', `contains 에 맞는 항목이 ${s.maxContains}개 이하여야 합니다 (지금 ${n})`);
		}
	}
	if (isObj(inst)) {
		const keys = Object.keys(inst);
		if (Array.isArray(s.required)) for (const k of s.required as string[]) if (!has(inst, k)) err('required', `필수 속성 "${k}" 가 없습니다`);
		if (typeof s.minProperties === 'number' && keys.length < s.minProperties) err('minProperties', `속성이 ${s.minProperties}개 이상이어야 합니다`);
		if (typeof s.maxProperties === 'number' && keys.length > s.maxProperties) err('maxProperties', `속성이 ${s.maxProperties}개 이하여야 합니다`);
		const props = isObj(s.properties) ? s.properties : {};
		const pats = isObj(s.patternProperties) ? Object.entries(s.patternProperties).map(([p, v]) => [new RegExp(p, 'u'), v] as const) : [];
		for (const k of keys) {
			let matched = false;
			if (has(props, k)) {
				matched = true;
				check(props[k] as Schema, inst[k], [...path, k], `${sp}/properties/${k}`, ctx, out);
			}
			for (const [re, v] of pats)
				if (re.test(k)) {
					matched = true;
					check(v as Schema, inst[k], [...path, k], `${sp}/patternProperties/${re.source}`, ctx, out);
				}
			if (!matched && s.additionalProperties !== undefined) {
				if (s.additionalProperties === false) err('additionalProperties', `정의하지 않은 속성 "${k}" 가 있습니다`);
				else check(s.additionalProperties as Schema, inst[k], [...path, k], `${sp}/additionalProperties`, ctx, out);
			}
		}
		if (s.propertyNames !== undefined) for (const k of keys) if (collect(s.propertyNames as Schema, k, ctx).length) err('propertyNames', `속성 이름 "${k}" 가 propertyNames 에 맞지 않습니다`);
		const depReq = isObj(s.dependentRequired) ? s.dependentRequired : {};
		const depSch = isObj(s.dependentSchemas) ? s.dependentSchemas : {};
		if (isObj(s.dependencies)) for (const [k, v] of Object.entries(s.dependencies)) (Array.isArray(v) ? depReq : depSch)[k] = v;
		for (const [k, v] of Object.entries(depReq)) if (has(inst, k)) for (const r of v as string[]) if (!has(inst, r)) err('dependentRequired', `"${k}" 가 있으면 "${r}" 도 있어야 합니다`);
		for (const [k, v] of Object.entries(depSch)) if (has(inst, k)) check(v as Schema, inst, path, `${sp}/dependentSchemas/${k}`, ctx, out);
	}
	if (Array.isArray(s.allOf)) (s.allOf as Schema[]).forEach((x, i) => check(x, inst, path, `${sp}/allOf/${i}`, ctx, out));
	if (Array.isArray(s.anyOf) && !(s.anyOf as Schema[]).some((x) => !collect(x, inst, ctx).length)) err('anyOf', 'anyOf 의 어느 스키마에도 맞지 않습니다');
	if (Array.isArray(s.oneOf)) {
		const n = (s.oneOf as Schema[]).filter((x) => !collect(x, inst, ctx).length).length;
		if (n !== 1) err('oneOf', n === 0 ? 'oneOf 의 어느 스키마에도 맞지 않습니다' : `oneOf 의 스키마 ${n}개에 맞습니다 (하나만 맞아야 함)`);
	}
	if (s.not !== undefined && !collect(s.not as Schema, inst, ctx).length) err('not', 'not 의 스키마에 맞으면 안 됩니다');
	if (s.if !== undefined) {
		const ok = !collect(s.if as Schema, inst, ctx).length;
		if (ok && s.then !== undefined) check(s.then as Schema, inst, path, `${sp}/then`, ctx, out);
		if (!ok && s.else !== undefined) check(s.else as Schema, inst, path, `${sp}/else`, ctx, out);
	}
}
function collect(schema: Schema, inst: unknown, ctx: Ctx): SchemaError[] {
	const out: SchemaError[] = [];
	check(schema, inst, [], '', ctx, out);
	return out;
}

export function validate(schema: Schema, instance: unknown, opts: ValidateOptions = {}): Validated {
	const anchors = new Map<string, Schema>();
	collectAnchors(schema, anchors);
	const draft7 = isObj(schema) && typeof schema.$schema === 'string' && /draft-0[4-7]/.test(schema.$schema);
	const ctx: Ctx = { root: schema, anchors, notes: new Set(), opts, draft7, depth: 0, active: new Map() };
	const errors: SchemaError[] = [];
	try {
		check(schema, instance, [], '#', ctx, errors);
	} catch (e) {
		// $ref 없이 깊은 값(items 만 1만 겹 등) — 호출 스택이 넘치면 알아볼 수 있는 말로
		if (e instanceof RangeError) throw new Error('값이 너무 깊어 검사하다 호출 스택이 넘쳤습니다');
		throw e;
	}
	const unknown = new Set<string>();
	const walk = (s: unknown) => {
		if (Array.isArray(s)) return s.forEach(walk);
		if (!isObj(s)) return;
		for (const [k, v] of Object.entries(s)) {
			if (!KNOWN.has(k) && !UNSUPPORTED.has(k)) unknown.add(k);
			if (k === 'properties' || k === 'patternProperties' || k === '$defs' || k === 'definitions' || k === 'dependentSchemas') Object.values(v as object).forEach(walk);
			else if (k !== 'enum' && k !== 'const' && k !== 'default' && k !== 'examples' && typeof v === 'object') walk(v);
		}
	};
	walk(schema);
	const notes = [...ctx.notes];
	if (unknown.size) notes.push(`모르는 키워드(무시함): ${[...unknown].slice(0, 8).join(', ')}`);
	return { valid: !errors.length, errors, notes };
}

// ── 예시 → 스키마 ──
export type InferOptions = {
	/** 모든 예시에 있는 속성을 required 로 */
	required: boolean;
	/** 정의하지 않은 속성을 막는다 */
	additional: boolean;
	/** 글의 모양으로 format 을 붙인다 (date-time·date·email·uuid·uri·ipv4) */
	formats: boolean;
	/** 배열 예시를 여러 예시로 볼지 (맨 바깥이 배열일 때) */
	draft: '2020-12' | '07';
};
export const DEFAULT_INFER: InferOptions = { required: true, additional: false, formats: true, draft: '2020-12' };

const FORMAT_GUESS: [string, (s: string) => boolean][] = [
	['date-time', FORMATS['date-time']],
	['date', FORMATS.date],
	['uuid', FORMATS.uuid],
	['email', FORMATS.email],
	['ipv4', FORMATS.ipv4],
	['uri', (s) => /^https?:\/\/[^\s]+$/.test(s)]
];

function infer(samples: unknown[], o: InferOptions): Record<string, unknown> {
	const types = new Set(samples.map(typeOf));
	if (types.has('integer') && types.has('number')) types.delete('integer');
	const out: Record<string, unknown> = {};
	const ts = [...types];
	out.type = ts.length === 1 ? ts[0] : ts.sort();
	const strs = samples.filter((x): x is string => typeof x === 'string');
	if (o.formats && strs.length && strs.length === samples.filter((x) => x !== null).length) {
		const f = FORMAT_GUESS.find(([, test]) => strs.every(test));
		if (f) out.format = f[0];
	}
	const objs = samples.filter(isObj);
	if (objs.length) {
		const keys: string[] = [];
		for (const ob of objs) for (const k of Object.keys(ob)) if (!keys.includes(k)) keys.push(k);
		out.properties = Object.fromEntries(keys.map((k) => [k, infer(objs.filter((ob) => k in ob).map((ob) => ob[k]), o)]));
		const req = keys.filter((k) => objs.every((ob) => k in ob));
		if (o.required && req.length) out.required = req;
		if (o.additional === false) out.additionalProperties = false;
	}
	const arrs = samples.filter(Array.isArray);
	if (arrs.length) {
		const items = arrs.flat();
		if (items.length) out.items = infer(items, o);
	}
	return out;
}

export function inferSchema(sample: unknown, o: InferOptions = DEFAULT_INFER, title?: string): Record<string, unknown> {
	const body = infer([sample], o);
	return {
		$schema: o.draft === '07' ? 'http://json-schema.org/draft-07/schema#' : 'https://json-schema.org/draft/2020-12/schema',
		...(title ? { title } : {}),
		...body
	};
}
