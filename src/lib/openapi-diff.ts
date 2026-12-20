// OpenAPI 두 버전 비교: 기존 클라이언트를 깨뜨리는 변경(breaking)을 먼저 찾는다.
// Swagger 2.0·OpenAPI 3.0·3.1 을 같은 모양(작업 → 파라미터·본문·응답)으로 바꿔 비교한다. 섞어 비교해도 된다 (2.0 → 3.x 이전 확인).
// 같은 스키마라도 방향에 따라 판정이 다르다: 요청은 "서버가 더 까다로워지면", 응답은 "클라이언트가 모르는 것을 받으면" 깨진다.
import { parseDoc } from './openapi.js';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type Severity = 'breaking' | 'warning' | 'info';
export type Change = {
	sev: Severity;
	/** "GET /api/items/{id}" (문서 전체에 대한 것이면 없음) */
	op?: string;
	/** 바뀐 곳: "query 파라미터 page", "요청 본문 items[].price", "응답 200 name" */
	where: string;
	msg: string;
};
export type DocInfo = { kind: string; title?: string; version?: string; ops: number };
export type DiffResult = { changes: Change[]; before: DocInfo; after: DocInfo; counts: Record<Severity, number> };

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

// ── 문서를 같은 모양으로 ──

type Media = Map<string, J | undefined>;
type Param = { in: string; name: string; required: boolean; schema?: J; deprecated: boolean };
type Op = {
	key: string;
	label: string;
	operationId?: string;
	deprecated: boolean;
	params: Map<string, Param>;
	body?: { required: boolean; content: Media };
	responses: Map<string, Media>;
	security?: string[];
};
type Model = { info: DocInfo; ops: Map<string, Op>; resolve: (o: unknown) => J | undefined };

function makeResolve(doc: J) {
	return (o: unknown): J | undefined => {
		let cur = o as J | undefined;
		for (let i = 0; cur && typeof cur === 'object' && typeof cur.$ref === 'string' && i < 20; i++) {
			const ref: string = cur.$ref;
			if (!ref.startsWith('#/')) return { 'x-external-ref': ref };
			let t: unknown = doc;
			for (const p of ref.slice(2).split('/')) t = t && typeof t === 'object' ? (t as J)[decodeURIComponent(p).replace(/~1/g, '/').replace(/~0/g, '~')] : undefined;
			if (t === undefined) return undefined;
			const { $ref: _r, ...rest } = cur;
			void _r;
			cur = Object.keys(rest).length ? { ...(t as J), ...rest } : (t as J);
		}
		return cur;
	};
}

/** 경로 변수 이름은 달라도 같은 경로: /items/{id} = /items/{itemId} */
const pathKey = (p: string) => p.replace(/\{[^}]+\}/g, '{}').replace(/\/+$/, '') || '/';

function securityOf(s: unknown): string[] | undefined {
	if (!Array.isArray(s)) return;
	// [{}] 는 "인증 없이도 됨"
	return s.map((req: J) => Object.keys(req ?? {}).sort().join('+') || '(없음)').sort();
}

function model(doc: J): Model {
	const v2 = typeof doc.swagger === 'string';
	if (!v2 && typeof doc.openapi !== 'string') throw new Error('openapi·swagger 버전 필드가 없습니다');
	const resolve = makeResolve(doc);
	const ops = new Map<string, Op>();
	const globalSec = securityOf(doc.security);
	for (const [path, item0] of Object.entries((doc.paths ?? {}) as Record<string, J>)) {
		const item = resolve(item0) ?? {};
		for (const m of METHODS) {
			const op = item[m] as J | undefined;
			if (!op) continue;
			const params = new Map<string, Param>();
			let body: Op['body'];
			const formProps: Record<string, J> = {};
			const formReq: string[] = [];
			for (const p0 of [...((item.parameters ?? []) as J[]), ...((op.parameters ?? []) as J[])]) {
				const p = resolve(p0);
				if (!p?.name || !p.in) continue;
				if (v2 && p.in === 'body') {
					const types: string[] = op.consumes ?? doc.consumes ?? ['application/json'];
					body = { required: !!p.required, content: new Map(types.map((t) => [t, p.schema])) };
					continue;
				}
				if (v2 && p.in === 'formData') {
					formProps[p.name] = v2Schema(p);
					if (p.required) formReq.push(p.name);
					continue;
				}
				const { name, in: where, required, deprecated, schema, content } = p;
				const sch = v2 ? v2Schema(p) : (schema ?? (content ? (Object.values(content)[0] as J)?.schema : undefined));
				params.set(`${where}:${where === 'header' ? String(name).toLowerCase() : name}`, { in: where, name, required: !!required || where === 'path', schema: sch, deprecated: !!deprecated });
			}
			if (v2 && Object.keys(formProps).length) {
				const types: string[] = (op.consumes ?? doc.consumes ?? []).filter((t: string) => /form/.test(t));
				const schema = { type: 'object', properties: formProps, required: formReq };
				body = { required: formReq.length > 0, content: new Map((types.length ? types : ['application/x-www-form-urlencoded']).map((t) => [t, schema])) };
			}
			if (!v2 && op.requestBody) {
				const rb = resolve(op.requestBody) ?? {};
				body = { required: !!rb.required, content: new Map(Object.entries((rb.content ?? {}) as Record<string, J>).map(([t, mt]) => [t, mt?.schema])) };
			}
			const responses = new Map<string, Media>();
			for (const [code, r0] of Object.entries((op.responses ?? {}) as Record<string, J>)) {
				const r = resolve(r0) ?? {};
				if (v2) {
					const types: string[] = op.produces ?? doc.produces ?? ['application/json'];
					responses.set(code, r.schema ? new Map(types.map((t) => [t, r.schema])) : new Map());
				} else responses.set(code, new Map(Object.entries((r.content ?? {}) as Record<string, J>).map(([t, mt]) => [t, mt?.schema])));
			}
			const key = `${m.toUpperCase()} ${pathKey(path)}`;
			ops.set(key, { key, label: `${m.toUpperCase()} ${path}`, operationId: op.operationId, deprecated: !!op.deprecated, params, body, responses, security: securityOf(op.security) ?? globalSec });
		}
	}
	return { info: { kind: v2 ? `Swagger ${doc.swagger}` : `OpenAPI ${doc.openapi}`, title: doc.info?.title, version: doc.info?.version, ops: ops.size }, ops, resolve };
}

/** Swagger 2 의 query·formData 파라미터는 스키마 키를 파라미터에 바로 둔다 */
function v2Schema(p: J): J {
	const { name: _n, in: _i, required: _r, description: _d, allowEmptyValue: _a, collectionFormat: _c, ...rest } = p;
	void _n, _i, _r, _d, _a, _c;
	return rest.schema ?? rest;
}

// ── 스키마 비교 ──

/** param: 경로·query·헤더·쿠키 값 (글자로 오가므로 string 으로 넓히는 것은 문제없음) */
type Dir = 'req' | 'res' | 'param';

function typesOf(s: J): { types: string[]; nullable: boolean } {
	let types: string[] = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
	let nullable = s.nullable === true || types.includes('null') || s['x-nullable'] === true;
	// 3.1: anyOf/oneOf 에 {type: 'null'} 이 섞인 경우
	for (const k of ['anyOf', 'oneOf']) {
		const xs = s[k] as J[] | undefined;
		if (xs?.some((x) => x?.type === 'null')) nullable = true;
	}
	types = types.filter((t) => t !== 'null');
	// type 이 없어도 모양으로 짐작
	if (!types.length) {
		if (s.properties || s.additionalProperties) types = ['object'];
		else if (s.items) types = ['array'];
	}
	return { types: types.sort(), nullable };
}

function nonNullVariants(s: J, k: 'anyOf' | 'oneOf'): J[] | undefined {
	const xs = s[k] as J[] | undefined;
	return xs?.filter((x) => x?.type !== 'null');
}

/** allOf 를 합친 속성·필수 목록 */
function flatten(s: J, resolve: Model['resolve'], depth = 0): { props: Record<string, J>; required: Set<string>; additional?: unknown } {
	let props: Record<string, J> = { ...((s.properties ?? {}) as Record<string, J>) };
	const required = new Set<string>((s.required ?? []) as string[]);
	let additional = s.additionalProperties;
	if (depth < 10)
		for (const part0 of (s.allOf ?? []) as J[]) {
			const part = resolve(part0);
			if (!part) continue;
			const f = flatten(part, resolve, depth + 1);
			props = { ...props, ...f.props };
			for (const r of f.required) required.add(r);
			additional ??= f.additional;
		}
	return { props, required, additional };
}

const label = (v: unknown) => (v === undefined ? '없음' : JSON.stringify(v));

type Ctx = { out: Change[]; op?: string; a: Model; b: Model };

function add(c: Ctx, sev: Severity, where: string, msg: string) {
	// "요청 본문.items" → "요청 본문 items"
	c.out.push({ sev, op: c.op, where: where.replace(/^(요청 본문|응답 [^\s.[]+|query 파라미터 [^\s.[]+|헤더 [^\s.[]+|쿠키 [^\s.[]+)\./, '$1 '), msg });
}

function diffSchema(c: Ctx, dir: Dir, where: string, s0a: unknown, s0b: unknown, depth = 0, refs: string[] = []) {
	const sa = c.a.resolve(s0a);
	const sb = c.b.resolve(s0b);
	if (!sa && !sb) return;
	if (!sa || !sb) {
		if (!sb) add(c, dir === 'res' ? 'breaking' : 'warning', where, '스키마가 없어졌습니다');
		return;
	}
	// 순환 참조 끊기: 지금 내려온 길에 같은 $ref 쌍이 있으면 그만
	const ra = (s0a as J)?.$ref;
	const rb = (s0b as J)?.$ref;
	if (ra || rb) {
		const k = `${ra}|${rb}`;
		if (refs.includes(k)) return;
		refs = [...refs, k];
	}
	if (depth > 25) return;

	const ta = typesOf(sa);
	const tb = typesOf(sb);
	const req = dir !== 'res';
	if (ta.types.length && tb.types.length && ta.types.join('|') !== tb.types.join('|')) {
		// integer → number 는 요청에선 넓어지는 것 (응답이면 정수를 기대하던 클라이언트가 깨짐).
		// 파라미터는 글자로 오가므로 무엇이든 → string 도 넓어지는 것 (JSON 본문은 3 과 "3" 이 달라 깨짐)
		const widen = (ta.types.join() === 'integer' && tb.types.join() === 'number') || (dir === 'param' && tb.types.join() === 'string' && ['integer', 'number', 'boolean'].includes(ta.types.join()));
		add(c, widen && req ? 'info' : 'breaking', where, `타입이 바뀜: ${ta.types.join('|')} → ${tb.types.join('|')}`);
		return;
	}
	if (ta.nullable !== tb.nullable) {
		if (tb.nullable) add(c, req ? 'info' : 'warning', where, req ? 'null 을 보내도 됨' : 'null 이 올 수 있게 됨 (non-null 타입으로 만든 클라이언트는 확인)');
		else add(c, req ? 'breaking' : 'info', where, req ? 'null 을 더는 받지 않음' : 'null 이 더는 오지 않음');
	}
	if ((sa.format ?? '') !== (sb.format ?? '') && (sa.format || sb.format)) {
		// 정수 폭: 요청은 넓어지면, 응답은 좁아지면 문제없음
		const widen = sa.format === 'int32' && sb.format === 'int64';
		const narrow = sa.format === 'int64' && sb.format === 'int32';
		add(c, (req && widen) || (!req && narrow) ? 'info' : 'warning', where, `format 이 바뀜: ${sa.format ?? '없음'} → ${sb.format ?? '없음'}${sa.format === 'int32' && sb.format === 'int64' && !req ? ' (int 로 받던 클라이언트가 넘칠 수 있음)' : ''}`);
	}

	// enum
	if (Array.isArray(sa.enum) || Array.isArray(sb.enum)) {
		const ea: unknown[] = sa.enum ?? [];
		const eb: unknown[] = sb.enum ?? [];
		const removed = Array.isArray(sb.enum) ? ea.filter((v) => !eb.some((x) => JSON.stringify(x) === JSON.stringify(v))) : [];
		const added = Array.isArray(sa.enum) ? eb.filter((v) => !ea.some((x) => JSON.stringify(x) === JSON.stringify(v))) : [];
		if (!Array.isArray(sa.enum) && Array.isArray(sb.enum)) add(c, req ? 'breaking' : 'info', where, `값이 enum 으로 제한됨: ${eb.map(label).join(', ')}`);
		else if (Array.isArray(sa.enum) && !Array.isArray(sb.enum)) add(c, req ? 'info' : 'warning', where, 'enum 제한이 없어짐');
		else {
			if (removed.length) add(c, req ? 'breaking' : 'info', where, `enum 값이 빠짐: ${removed.map(label).join(', ')}`);
			if (added.length) add(c, req ? 'info' : 'warning', where, `enum 값이 늘어남: ${added.map(label).join(', ')}${req ? '' : ' (모르는 값에 실패하는 클라이언트는 확인. Jackson 기본값은 실패)'}`);
		}
	}

	// 제약: 요청은 좁아지면, 응답은 넓어지면 문제
	const tighter: [string, 'up' | 'down', string][] = [
		['maxLength', 'down', '최대 길이'],
		['minLength', 'up', '최소 길이'],
		['maximum', 'down', '최댓값'],
		['minimum', 'up', '최솟값'],
		['maxItems', 'down', '최대 개수'],
		['minItems', 'up', '최소 개수']
	];
	for (const [k, d, name] of tighter) {
		const va = sa[k];
		const vb = sb[k];
		if (va === vb) continue;
		const narrowed = vb !== undefined && (va === undefined || (d === 'down' ? vb < va : vb > va));
		const msg = `${name} ${va ?? '없음'} → ${vb ?? '없음'}`;
		add(c, narrowed ? (req ? 'breaking' : 'info') : req ? 'info' : 'warning', where, msg);
	}
	if ((sa.pattern ?? '') !== (sb.pattern ?? '')) add(c, req && sb.pattern ? 'breaking' : 'warning', where, `pattern 이 바뀜: ${sa.pattern ?? '없음'} → ${sb.pattern ?? '없음'}`);
	if (!sa.readOnly && sb.readOnly && req) add(c, 'warning', where, 'readOnly 가 됨 (보내도 무시)');

	// 배열
	if (sa.items || sb.items) diffSchema(c, dir, `${where}[]`, sa.items, sb.items, depth + 1, refs);

	// oneOf·anyOf: 개수만 본다
	for (const k of ['oneOf', 'anyOf'] as const) {
		const va = nonNullVariants(sa, k);
		const vb = nonNullVariants(sb, k);
		if ((va?.length ?? 0) !== (vb?.length ?? 0)) add(c, 'warning', where, `${k} 후보가 ${va?.length ?? 0}개 → ${vb?.length ?? 0}개`);
		else if (va && vb) va.forEach((x, i) => diffSchema(c, dir, `${where}<${k}${i + 1}>`, x, vb[i], depth + 1, refs));
	}

	// 객체 속성
	const fa = flatten(sa, c.a.resolve);
	const fb = flatten(sb, c.b.resolve);
	const join = (k: string) => (where ? `${where}.${k}` : k);
	for (const [k, pa] of Object.entries(fa.props)) {
		const pb = fb.props[k];
		if (!pb) {
			const ro = c.a.resolve(pa)?.readOnly;
			if (req) add(c, ro ? 'info' : 'warning', join(k), '속성이 없어짐 (보내면 무시되거나, 모르는 속성을 막는 서버면 400)');
			else if (fa.required.has(k)) add(c, 'breaking', join(k), '속성이 없어짐 (필수였음)');
			else add(c, 'warning', join(k), '속성이 없어짐 (선택이었지만 읽던 클라이언트는 확인)');
			continue;
		}
		const wasReq = fa.required.has(k);
		const isReq = fb.required.has(k);
		if (wasReq !== isReq) {
			if (isReq) add(c, req ? 'breaking' : 'info', join(k), req ? '필수가 됨' : '언제나 오게 됨 (필수)');
			else add(c, req ? 'info' : 'warning', join(k), req ? '선택이 됨' : '필수가 아니게 됨 (빠져서 올 수 있음)');
		}
		diffSchema(c, dir, join(k), pa, pb, depth + 1, refs);
	}
	for (const [k, pb] of Object.entries(fb.props)) {
		if (fa.props[k]) continue;
		const r = c.b.resolve(pb);
		if (req && fb.required.has(k) && !r?.readOnly && r?.default === undefined) add(c, 'breaking', join(k), '필수 속성이 생김');
		else add(c, 'info', join(k), `속성이 생김${fb.required.has(k) ? ' (필수)' : ''}`);
	}
	// 맵 값
	if (fa.additional && fb.additional && typeof fa.additional === 'object' && typeof fb.additional === 'object') diffSchema(c, dir, `${where}{*}`, fa.additional, fb.additional, depth + 1, refs);
	else if (req && fa.additional !== false && fb.additional === false) add(c, 'warning', where || '(본문)', '모르는 속성을 더는 받지 않음 (additionalProperties: false)');
}

/** 미디어 타입 맞추기: 같은 것끼리, 남은 것이 하나씩이면 서로 (*\/* ↔ application/json 등) */
function diffContent(c: Ctx, dir: Dir, where: string, ma: Media, mb: Media) {
	const left = [...ma.keys()].filter((t) => !mb.has(t));
	const right = [...mb.keys()].filter((t) => !ma.has(t));
	for (const [t, s] of ma) if (mb.has(t)) diffSchema(c, dir, where, s, mb.get(t));
	if (left.length === 1 && right.length === 1) {
		const generic = (t: string) => t === '*/*' || t === 'application/*';
		// 응답도: application/json 을 기대(Accept)하던 클라이언트는 406 이나 해석 실패
		if (!generic(left[0]) && !generic(right[0])) add(c, 'breaking', where, `미디어 타입이 바뀜: ${left[0]} → ${right[0]}`);
		diffSchema(c, dir, where, ma.get(left[0]), mb.get(right[0]));
		return;
	}
	for (const t of left) add(c, 'breaking', where, `${t} 를 더는 ${dir === 'req' ? '받지' : '주지'} 않음`);
	for (const t of right) add(c, 'info', where, `${t} 도 ${dir === 'req' ? '받음' : '줄 수 있음'}`);
}

const PARAM_LABEL: Record<string, string> = { path: '경로 변수', query: 'query 파라미터', header: '헤더', cookie: '쿠키' };
const is2xx = (s: string) => /^2/.test(s);

function diffOp(c: Ctx, a: Op, b: Op) {
	if (!a.deprecated && b.deprecated) add(c, 'warning', '작업', 'deprecated 가 됨');
	if (a.deprecated && !b.deprecated) add(c, 'info', '작업', 'deprecated 가 풀림');
	if (a.operationId && b.operationId && a.operationId !== b.operationId) add(c, 'warning', 'operationId', `${a.operationId} → ${b.operationId} (생성한 클라이언트의 메서드 이름이 바뀜)`);
	const sa = (a.security ?? []).join(', ');
	const sb = (b.security ?? []).join(', ');
	if (sa !== sb) {
		const noneBefore = !a.security?.length || a.security.includes('(없음)');
		add(c, noneBefore && b.security?.length && !b.security.includes('(없음)') ? 'breaking' : 'warning', '보안', `인증 요구가 바뀜: ${sa || '없음'} → ${sb || '없음'}`);
	}

	// 파라미터
	for (const [k, pa] of a.params) {
		const pb = b.params.get(k);
		const w = `${PARAM_LABEL[pa.in] ?? pa.in} ${pa.name}`;
		if (!pb) {
			if (pa.in === 'path') continue; // 경로 이름이 바뀐 것은 경로 비교에서
			add(c, pa.required ? 'warning' : 'warning', w, '파라미터가 없어짐 (보내도 무시됨. 동작이 달라지는지 확인)');
			continue;
		}
		if (!pa.required && pb.required) add(c, 'breaking', w, '필수가 됨');
		if (pa.required && !pb.required) add(c, 'info', w, '선택이 됨');
		if (!pa.deprecated && pb.deprecated) add(c, 'info', w, 'deprecated 가 됨');
		diffSchema(c, 'param', w, pa.schema, pb.schema);
	}
	for (const [k, pb] of b.params) {
		if (a.params.has(k) || pb.in === 'path') continue;
		const def = c.b.resolve(pb.schema)?.default;
		const w = `${PARAM_LABEL[pb.in] ?? pb.in} ${pb.name}`;
		if (pb.required && def === undefined) add(c, 'breaking', w, '필수 파라미터가 생김');
		else add(c, 'info', w, `파라미터가 생김${pb.required ? ' (필수지만 기본값 있음)' : ''}`);
	}
	// 경로 변수 이름 (경로는 같은데 {id} → {itemId}) 은 클라이언트에 영향 없음: 알려만 준다
	const pathNames = (o: Op) => [...o.params.values()].filter((p) => p.in === 'path').map((p) => p.name);
	if (a.label !== b.label && pathNames(a).join() !== pathNames(b).join()) add(c, 'info', '경로', `경로 변수 이름: ${a.label.split(' ')[1]} → ${b.label.split(' ')[1]}`);

	// 요청 본문
	if (!a.body && b.body) add(c, b.body.required ? 'breaking' : 'info', '요청 본문', b.body.required ? '필수 본문이 생김' : '본문을 받게 됨 (선택)');
	else if (a.body && !b.body) add(c, 'warning', '요청 본문', '본문을 더는 받지 않음');
	else if (a.body && b.body) {
		if (!a.body.required && b.body.required) add(c, 'breaking', '요청 본문', '본문이 필수가 됨');
		if (a.body.required && !b.body.required) add(c, 'info', '요청 본문', '본문이 선택이 됨');
		diffContent(c, 'req', '요청 본문', a.body.content, b.body.content);
	}

	// 응답
	const okA = [...a.responses.keys()].filter(is2xx);
	const okB = [...b.responses.keys()].filter(is2xx);
	for (const [code, ma] of a.responses) {
		const mb = b.responses.get(code);
		if (mb) diffContent(c, 'res', `응답 ${code}`, ma, mb);
		else if (is2xx(code)) {
			// 성공 코드가 바뀜 (200 → 201): 상태 코드를 확인하던 클라이언트는 깨진다
			const to = okB.filter((x) => !a.responses.has(x));
			add(c, 'breaking', `응답 ${code}`, to.length ? `성공 상태 코드가 바뀜: ${code} → ${to.join(', ')}` : `성공 응답 ${code} 가 없어짐`);
			if (to.length === 1 && okA.filter((x) => !b.responses.has(x)).length === 1) diffContent(c, 'res', `응답 ${code}→${to[0]}`, ma, b.responses.get(to[0])!);
		} else add(c, 'info', `응답 ${code}`, '문서에서 빠짐');
	}
	for (const code of b.responses.keys()) {
		if (a.responses.has(code)) continue;
		if (is2xx(code) && okA.some((x) => !b.responses.has(x))) continue; // 위에서 "바뀜"으로 알림
		add(c, is2xx(code) ? 'warning' : 'info', `응답 ${code}`, is2xx(code) ? '성공 응답이 하나 더 생김' : '새 응답 코드');
	}
}

export function diffDocs(beforeText: string, afterText: string): DiffResult {
	const a = model(parseDoc(beforeText));
	const b = model(parseDoc(afterText));
	const out: Change[] = [];
	for (const [k, oa] of a.ops) {
		const ob = b.ops.get(k);
		if (!ob) {
			out.push(oa.deprecated ? { sev: 'warning', op: oa.label, where: '작업', msg: '없어짐 (deprecated 로 예고했던 것)' } : { sev: 'breaking', op: oa.label, where: '작업', msg: '없어짐' });
			continue;
		}
		diffOp({ out, op: ob.label, a, b }, oa, ob);
	}
	for (const [k, ob] of b.ops) if (!a.ops.has(k)) out.push({ sev: 'info', op: ob.label, where: '작업', msg: '새로 생김' });
	// 같은 변경이 여러 경로(공용 스키마)로 두 번 잡히면 하나만
	const seen = new Set<string>();
	const changes = out.filter((x) => {
		const k = `${x.op}|${x.where}|${x.msg}`;
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
	const counts = { breaking: 0, warning: 0, info: 0 } as Record<Severity, number>;
	for (const x of changes) counts[x.sev]++;
	return { changes, before: a.info, after: b.info, counts };
}

/** Markdown 보고서 (PR 설명·릴리스 노트에 붙이기) */
export function toMarkdown(r: DiffResult): string {
	const name = (i: DocInfo) => `${i.title ?? ''} ${i.version ?? ''}`.trim() || i.kind;
	const lines = [`## API 변경: ${name(r.before)} → ${name(r.after)}`, '', `깨지는 변경 ${r.counts.breaking} · 확인 필요 ${r.counts.warning} · 참고 ${r.counts.info}`, ''];
	const SEV: Record<Severity, string> = { breaking: '깨지는 변경', warning: '확인 필요', info: '참고' };
	for (const sev of ['breaking', 'warning', 'info'] as Severity[]) {
		const xs = r.changes.filter((x) => x.sev === sev);
		if (!xs.length) continue;
		lines.push(`### ${SEV[sev]}`, '');
		for (const x of xs) lines.push(`- ${x.op ? `\`${x.op}\` ` : ''}${x.where !== '작업' ? `${x.where}: ` : ''}${x.msg}`);
		lines.push('');
	}
	return lines.join('\n');
}
