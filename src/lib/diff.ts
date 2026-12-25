/** 텍스트 / JSON diff 모델 (렌더링은 컴포넌트에서) */
import { diffArrays, diffWordsWithSpace, diffChars, createTwoFilesPatch, parsePatch } from 'diff';
import { pushTo } from './utils.js';

export type Part = { value: string; changed: boolean };
export type Cell = { no: number; text: string; parts?: Part[] } | null;
export type Row = { type: 'same' | 'add' | 'del' | 'mod'; left: Cell; right: Cell };

export type TextDiffOptions = {
	ignoreWhitespace: boolean;
	ignoreCase: boolean;
	inline: 'word' | 'char';
};

function splitLines(v: string): string[] {
	const lines = v.split('\n');
	if (lines.at(-1) === '') lines.pop();
	return lines;
}

function inlineParts(a: string, b: string, mode: 'word' | 'char', ignoreCase: boolean): [Part[], Part[]] {
	// 아주 긴 줄(한 줄짜리 JSON·로그) 끼리 많이 다르면 글자 단위 비교가 몇 초씩 걸리므로 바뀐 줄 전체로 표시
	const lim = { ignoreCase, maxEditLength: 2000, timeout: 200 };
	const changes = mode === 'char' ? diffChars(a, b, lim) : diffWordsWithSpace(a, b, lim);
	if (!changes) return [[{ value: a, changed: true }], [{ value: b, changed: true }]];
	const left: Part[] = [];
	const right: Part[] = [];
	for (const c of changes) {
		if (!c.added) left.push({ value: c.value, changed: !!c.removed });
		if (!c.removed) right.push({ value: c.value, changed: !!c.added });
	}
	return [left, right];
}

/** 줄바꿈을 붙인 채로 줄 단위 토큰 (diffLines 와 같음: 마지막 줄에 줄바꿈이 없으면 있는 줄과 다르다) */
function lineTokens(s: string): string[] {
	const out: string[] = [];
	let i = 0;
	while (i < s.length) {
		const j = s.indexOf('\n', i);
		const e = j < 0 ? s.length : j + 1;
		out.push(s.slice(i, e));
		i = e;
	}
	return out;
}

type LineOp = { kind: 'same' | 'del' | 'add'; n: number };

/**
 * 줄 단위 비교. 보통은 Myers(diffArrays) 그대로이고, 바뀐 줄이 아주 많아(순서가 뒤바뀐 파일, 전혀 다른 파일) Myers 가
 * 줄 수 × 바뀐 줄 수만큼 걸릴 때는 git 의 patience 처럼 양쪽에 한 번씩만 나오는 줄을 기준점으로 나눠 그 사이만 비교한다.
 * 그래도 시간이 넘으면 남은 구간은 통째로 바뀐 것으로 본다 (예전에는 2만 줄을 뒤집으면 30초 넘게 멈춤).
 */
export function lineOps(a: string[], b: string[], budgetMs = 1500): LineOp[] {
	const deadline = Date.now() + budgetMs;
	const ops: LineOp[] = [];
	const push = (kind: LineOp['kind'], n: number) => {
		if (!n) return;
		const last = ops.at(-1);
		if (last?.kind === kind) last.n += n;
		else ops.push({ kind, n });
	};
	const solve = (a0: number, a1: number, b0: number, b1: number, depth = 0): void => {
		// 먼저 Myers 그대로 (보통의 비교는 예전 diffLines 와 똑같은 결과)
		if (a0 < a1 && b0 < b1 && Date.now() <= deadline) {
			const r = diffArrays(a.slice(a0, a1), b.slice(b0, b1), { maxEditLength: 1000, timeout: Math.min(Math.max(1, deadline - Date.now()), 300) });
			if (r) {
				for (const c of r) push(c.added ? 'add' : c.removed ? 'del' : 'same', c.count ?? c.value.length);
				return;
			}
		}
		// 앞뒤 같은 줄
		let p = 0;
		while (a0 + p < a1 && b0 + p < b1 && a[a0 + p] === b[b0 + p]) p++;
		let q = 0;
		while (a1 - q > a0 + p && b1 - q > b0 + p && a[a1 - q - 1] === b[b1 - q - 1]) q++;
		push('same', p);
		const A0 = a0 + p, A1 = a1 - q, B0 = b0 + p, B1 = b1 - q;
		if (A0 === A1 || B0 === B1) {
			push('del', A1 - A0);
			push('add', B1 - B0);
		} else if (Date.now() > deadline || depth > 500) {
			push('del', A1 - A0);
			push('add', B1 - B0);
		} else {
			// 양쪽 구간에 한 번씩만 나오는 줄 → 순서를 지키는 가장 긴 것(LIS)을 기준점으로
			const ca = new Map<string, number>();
			const cb = new Map<string, number>();
			for (let i = A0; i < A1; i++) ca.set(a[i], ca.has(a[i]) ? -1 : i);
			for (let j = B0; j < B1; j++) cb.set(b[j], cb.has(b[j]) ? -1 : j);
			const pairs: [number, number][] = [];
			for (const [line, i] of ca) {
				const j = cb.get(line);
				if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]);
			}
			const anchors = lis(pairs);
			if (!anchors.length) {
				push('del', A1 - A0);
				push('add', B1 - B0);
			} else {
				let pa = A0, pb = B0;
				for (const [i, j] of anchors) {
					solve(pa, i, pb, j, depth + 1);
					push('same', 1);
					pa = i + 1;
					pb = j + 1;
				}
				solve(pa, A1, pb, B1, depth + 1);
			}
		}
		push('same', q);
	};
	solve(0, a.length, 0, b.length);
	// 한 바뀐 구간 안에서는 지운 줄을 먼저, 넣은 줄을 뒤에 (짝 지어 줄 안 비교를 하도록)
	const out: LineOp[] = [];
	for (let i = 0; i < ops.length; ) {
		if (ops[i].kind === 'same') {
			out.push(ops[i++]);
			continue;
		}
		let d = 0, ad = 0;
		while (i < ops.length && ops[i].kind !== 'same') (ops[i].kind === 'del' ? (d += ops[i].n) : (ad += ops[i].n)), i++;
		if (d) out.push({ kind: 'del', n: d });
		if (ad) out.push({ kind: 'add', n: ad });
	}
	return out;
}

/** b 가 오름차순인 가장 긴 부분열 (a 는 이미 오름차순인 순서로 들어오지 않으므로 a 로 정렬한 뒤) */
function lis(pairs: [number, number][]): [number, number][] {
	pairs.sort((x, y) => x[0] - y[0]);
	const tails: number[] = [];
	const prev: number[] = new Array(pairs.length);
	for (let k = 0; k < pairs.length; k++) {
		const v = pairs[k][1];
		let lo = 0, hi = tails.length;
		while (lo < hi) {
			const m = (lo + hi) >> 1;
			if (pairs[tails[m]][1] < v) lo = m + 1;
			else hi = m;
		}
		prev[k] = lo ? tails[lo - 1] : -1;
		tails[lo] = k;
	}
	const out: [number, number][] = [];
	for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) out.push(pairs[k]);
	return out.reverse();
}

function lineChanges(a: string, b: string): { count: number; value: string; added?: boolean; removed?: boolean }[] {
	return lineOps(lineTokens(a), lineTokens(b)).map((o) => ({ count: o.n, value: '', added: o.kind === 'add', removed: o.kind === 'del' }));
}

export function textDiff(a: string, b: string, opts: TextDiffOptions) {
	const na = a.replace(/\r\n/g, '\n');
	const nb = b.replace(/\r\n/g, '\n');
	const aLines = splitLines(na);
	const bLines = splitLines(nb);
	// 무시 옵션은 정규화한 사본끼리 비교하고, 줄 번호로 원문을 되찾는다
	// (diffLines에는 ignoreCase가 없고, ignoreWhitespace는 줄 양 끝만 무시하므로 직접 처리: 공백 덩어리는 하나로 보고(git diff -b)
	// 줄 앞뒤 공백은 지운다 — -b 와 달리 들여쓰기만 생기거나 없어진 줄도 같다고 본다)
	const norm = (line: string) => {
		let l = line;
		if (opts.ignoreWhitespace) l = l.replace(/\s+/g, ' ').trim();
		if (opts.ignoreCase) l = l.toLowerCase();
		return l;
	};
	const normalize = (lines: string[], src: string) =>
		opts.ignoreWhitespace || opts.ignoreCase ? lines.map(norm).join('\n') + (src.endsWith('\n') ? '\n' : '') : src;
	const changes = lineChanges(normalize(aLines, na), normalize(bLines, nb));

	const rows: Row[] = [];
	let ai = 0;
	let bi = 0;
	let added = 0;
	let removed = 0;

	for (let i = 0; i < changes.length; i++) {
		const c = changes[i];
		const n = c.count ?? splitLines(c.value).length;
		if (!c.added && !c.removed) {
			// 무시 옵션이 켜져 있으면 양쪽 원문이 다를 수 있으므로 각자의 줄을 쓴다
			for (let k = 0; k < n; k++) {
				rows.push({ type: 'same', left: { no: ai + 1, text: aLines[ai] }, right: { no: bi + 1, text: bLines[bi] } });
				ai++;
				bi++;
			}
			continue;
		}
		if (c.removed && changes[i + 1]?.added) {
			const m = changes[i + 1].count ?? splitLines(changes[i + 1].value).length;
			removed += n;
			added += m;
			for (let k = 0; k < Math.max(n, m); k++) {
				if (k < n && k < m) {
					const [lp, rp] = inlineParts(aLines[ai], bLines[bi], opts.inline, opts.ignoreCase);
					rows.push({ type: 'mod', left: { no: ai + 1, text: aLines[ai], parts: lp }, right: { no: bi + 1, text: bLines[bi], parts: rp } });
					ai++;
					bi++;
				} else if (k < n) {
					rows.push({ type: 'del', left: { no: ai + 1, text: aLines[ai] }, right: null });
					ai++;
				} else {
					rows.push({ type: 'add', left: null, right: { no: bi + 1, text: bLines[bi] } });
					bi++;
				}
			}
			i++;
			continue;
		}
		for (let k = 0; k < n; k++) {
			if (c.removed) {
				removed++;
				rows.push({ type: 'del', left: { no: ai + 1, text: aLines[ai] }, right: null });
				ai++;
			} else {
				added++;
				rows.push({ type: 'add', left: null, right: { no: bi + 1, text: bLines[bi] } });
				bi++;
			}
		}
	}
	return { rows, added, removed, identical: added === 0 && removed === 0 };
}

/** 변경 주변 context줄만 남기고 나머지는 접는다 */
export type Block = { kind: 'rows'; rows: Row[] } | { kind: 'fold'; count: number; rows: Row[] };

export function foldRows(rows: Row[], context = 3): Block[] {
	const keep = new Array(rows.length).fill(false);
	rows.forEach((r, i) => {
		if (r.type !== 'same') for (let k = Math.max(0, i - context); k <= Math.min(rows.length - 1, i + context); k++) keep[k] = true;
	});
	const blocks: Block[] = [];
	let i = 0;
	while (i < rows.length) {
		const start = i;
		const k = keep[i];
		while (i < rows.length && keep[i] === k) i++;
		const slice = rows.slice(start, i);
		if (k || slice.length <= 2) blocks.push({ kind: 'rows', rows: slice });
		else blocks.push({ kind: 'fold', count: slice.length, rows: slice });
	}
	return blocks;
}

export function unifiedPatch(a: string, b: string, nameA = 'a', nameB = 'b', context = 3): string {
	return createTwoFilesPatch(nameA, nameB, a, b, undefined, undefined, { context, maxEditLength: 1000, timeout: 300 }) ?? ownPatch(a, b, nameA, nameB, context);
}

/** jsdiff 가 시간 안에 못 끝낸 큰 비교: lineOps 결과로 같은 꼴(GNU diff -u)의 패치를 만든다 */
export function ownPatch(a: string, b: string, nameA: string, nameB: string, context: number): string {
	const A = lineTokens(a), B = lineTokens(b);
	const ops = lineOps(A, B);
	// 줄마다 [종류, 옛 번호, 새 번호]
	const rows: ['same' | 'del' | 'add', number, number][] = [];
	let i = 0, j = 0;
	for (const o of ops) for (let k = 0; k < o.n; k++) rows.push([o.kind, o.kind === 'add' ? -1 : i++, o.kind === 'del' ? -1 : j++]);
	const out = ['===================================================================', `--- ${nameA}`, `+++ ${nameB}`];
	const line = (t: string, s: string) => (s.endsWith('\n') ? t + s.slice(0, -1) : t + s + '\n\\ No newline at end of file');
	let r = 0;
	while (r < rows.length) {
		while (r < rows.length && rows[r][0] === 'same') r++;
		if (r >= rows.length) break;
		const start = Math.max(0, r - context);
		let end = r;
		// 바뀐 줄 사이의 같은 줄이 context*2 이하면 한 hunk
		for (;;) {
			while (end < rows.length && rows[end][0] !== 'same') end++;
			let s = end;
			while (s < rows.length && rows[s][0] === 'same') s++;
			if (s < rows.length && s - end <= context * 2) end = s;
			else {
				end = Math.min(rows.length, end + context);
				break;
			}
		}
		const h = rows.slice(start, end);
		const oldLines = h.filter((x) => x[0] !== 'add').length, newLines = h.filter((x) => x[0] !== 'del').length;
		const o0 = h.find((x) => x[1] >= 0)?.[1], n0 = h.find((x) => x[2] >= 0)?.[2];
		const os = oldLines ? o0! + 1 : (rows.slice(0, start).filter((x) => x[0] !== 'add').length), ns = newLines ? n0! + 1 : (rows.slice(0, start).filter((x) => x[0] !== 'del').length);
		out.push(`@@ -${os},${oldLines} +${ns},${newLines} @@`);
		for (const [k, oi, ni] of h) out.push(k === 'same' ? line(' ', A[oi]) : k === 'del' ? line('-', A[oi]) : line('+', B[ni]));
		r = end;
	}
	return out.join('\n') + '\n';
}

/**
 * unified diff(git diff·diff -u) → 왼쪽(옛)·오른쪽(새) 글. 패치에 든 줄만 있으므로 hunk 사이는 `@@ … @@` 줄로,
 * 파일이 여럿이면 `=== 파일 이름` 줄로 양쪽에 똑같이 표시한다. 패치로 읽지 못하면 던진다.
 */
/**
 * git format-patch 의 서명("-- " 다음 줄에 git 버전)을 뺀다: diff 9 의 parsePatch 는 이것을 hunk 의 줄로 세다가 오류를 낸다 (10 에서 고쳐짐, jsdiff #729).
 * 내용이 "- " 인 줄을 지운 진짜 "-- " 줄은 남긴다: 다음 줄이 diff 줄(공백·+·-·@·\\·diff )이거나 끝이면 서명이 아니다. 여러 패치를 이어 붙인 것(가운데 서명)도
 */
export const stripPatchSignature = (patch: string) => patch.replace(/^-- \n(?!(?:[ +\-@\\]|diff ))[^\n]+(?:\n|$)/gm, '');

export function patchSides(patch: string): { left: string; right: string; files: number; hunks: number } {
	const files = parsePatch(stripPatchSignature(patch.replace(/\r\n?/g, '\n'))).filter((f) => f.hunks.length);
	if (!files.length) throw new Error('hunk(@@ … @@) 가 없습니다');
	const L: string[] = [];
	const R: string[] = [];
	const both = (x: string) => (L.push(x), R.push(x));
	let hunks = 0;
	for (const f of files) {
		if (files.length > 1) {
			const name = f.newFileName && f.newFileName !== '/dev/null' ? f.newFileName : (f.oldFileName ?? '');
			both(`=== ${name.replace(/^[ab]\//, '')}`);
		}
		for (const h of f.hunks) {
			hunks++;
			if (f.hunks.length > 1) both(`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`);
			for (const line of h.lines) {
				const body = line.slice(1);
				if (line[0] === '-') L.push(body);
				else if (line[0] === '+') R.push(body);
				else if (line[0] !== '\\') both(body); // '\ No newline at end of file' 은 뺀다
			}
		}
	}
	return { left: L.join('\n'), right: R.join('\n'), files: files.length, hunks };
}

// ── JSON ─────────────────────────────────────

export type JsonChange = {
	path: string;
	kind: 'added' | 'removed' | 'changed' | 'type';
	before?: unknown;
	after?: unknown;
};

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const typeOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

function keyPath(base: string, key: string) {
	return /^[A-Za-z_$][\w$]*$/.test(key) ? `${base}.${key}` : `${base}[${JSON.stringify(key)}]`;
}

/** 키를 정렬한 정규형 (ignoreArrayOrder면 배열도 정렬) */
export function canonical(v: Json, sortArrays = false): Json {
	if (Array.isArray(v)) {
		const items = v.map((x) => canonical(x, sortArrays));
		return sortArrays ? items.sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : JSON.stringify(x) > JSON.stringify(y) ? 1 : 0)) : items;
	}
	if (v && typeof v === 'object') {
		return Object.fromEntries(
			Object.keys(v)
				.sort()
				.map((k) => [k, canonical((v as Record<string, Json>)[k], sortArrays)])
		);
	}
	return v;
}

export function jsonDiff(a: Json, b: Json, ignoreArrayOrder = false): JsonChange[] {
	const out: JsonChange[] = [];

	const walk = (x: Json, y: Json, path: string) => {
		const tx = typeOf(x);
		const ty = typeOf(y);
		if (tx !== ty) {
			out.push({ path, kind: 'type', before: x, after: y });
			return;
		}
		if (tx === 'array') {
			const xa = x as Json[];
			const ya = y as Json[];
			if (ignoreArrayOrder) {
				// 다중집합 비교: 짝이 없는 원소만 추가/삭제로 보고
				const key = (v: Json) => JSON.stringify(canonical(v, true));
				const pool = new Map<string, number[]>();
				ya.forEach((v, j) => pushTo(pool, key(v), j));
				const matched = new Set<number>();
				xa.forEach((v, i) => {
					const js = pool.get(key(v));
					if (js?.length) matched.add(js.shift()!);
					else out.push({ path: `${path}[${i}]`, kind: 'removed', before: v });
				});
				ya.forEach((v, j) => {
					if (!matched.has(j)) out.push({ path: `${path}[${j}]`, kind: 'added', after: v });
				});
				return;
			}
			const n = Math.max(xa.length, ya.length);
			for (let i = 0; i < n; i++) {
				if (i >= xa.length) out.push({ path: `${path}[${i}]`, kind: 'added', after: ya[i] });
				else if (i >= ya.length) out.push({ path: `${path}[${i}]`, kind: 'removed', before: xa[i] });
				else walk(xa[i], ya[i], `${path}[${i}]`);
			}
			return;
		}
		if (tx === 'object') {
			const xo = x as Record<string, Json>;
			const yo = y as Record<string, Json>;
			const keys = [...new Set([...Object.keys(xo), ...Object.keys(yo)])].sort();
			for (const k of keys) {
				const p = keyPath(path, k);
				if (!(k in yo)) out.push({ path: p, kind: 'removed', before: xo[k] });
				else if (!(k in xo)) out.push({ path: p, kind: 'added', after: yo[k] });
				else walk(xo[k], yo[k], p);
			}
			return;
		}
		if (x !== y) out.push({ path, kind: 'changed', before: x, after: y });
	};

	walk(a, b, '$');
	return out;
}

export function parseJson(s: string): { ok: true; value: Json } | { ok: false; error: string } {
	try {
		const value = JSON.parse(s) as Json;
		// 정규화·비교가 재귀라 너무 깊으면 호출 스택을 넘는다 (json.ts 와 같은 한도)
		const d = maxDepth(value);
		if (d > 1000) return { ok: false, error: `중첩이 너무 깊습니다 (${d}단계, 1000단계까지)` };
		return { ok: true, value };
	} catch (e) {
		return { ok: false, error: (e as Error).message };
	}
}

function maxDepth(v: Json): number {
	// {·[ 겹 수 (Jackson 의 nesting depth 와 같게: [] 는 1)
	let max = 0;
	const stack: [Json, number][] = [[v, v && typeof v === 'object' ? 1 : 0]];
	while (stack.length) {
		const [x, d] = stack.pop()!;
		if (d > max) max = d;
		if (x && typeof x === 'object') for (const c of Object.values(x)) if (c && typeof c === 'object') stack.push([c, d + 1]);
	}
	return max;
}
