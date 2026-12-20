/** 텍스트 / JSON diff 모델 (렌더링은 컴포넌트에서) */
import { diffLines, diffWordsWithSpace, diffChars, createTwoFilesPatch, parsePatch } from 'diff';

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
	const changes = mode === 'char' ? diffChars(a, b, { ignoreCase }) : diffWordsWithSpace(a, b, { ignoreCase });
	const left: Part[] = [];
	const right: Part[] = [];
	for (const c of changes) {
		if (!c.added) left.push({ value: c.value, changed: !!c.removed });
		if (!c.removed) right.push({ value: c.value, changed: !!c.added });
	}
	return [left, right];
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
	const changes = diffLines(normalize(aLines, na), normalize(bLines, nb));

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
	return createTwoFilesPatch(nameA, nameB, a, b, undefined, undefined, { context });
}

/**
 * unified diff(git diff·diff -u) → 왼쪽(옛)·오른쪽(새) 글. 패치에 든 줄만 있으므로 hunk 사이는 `@@ … @@` 줄로,
 * 파일이 여럿이면 `=== 파일 이름` 줄로 양쪽에 똑같이 표시한다. 패치로 읽지 못하면 던진다.
 */
export function patchSides(patch: string): { left: string; right: string; files: number; hunks: number } {
	const files = parsePatch(patch.replace(/\r\n?/g, '\n')).filter((f) => f.hunks.length);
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
				ya.forEach((v, j) => pool.set(key(v), [...(pool.get(key(v)) ?? []), j]));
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
		return { ok: true, value: JSON.parse(s) };
	} catch (e) {
		return { ok: false, error: (e as Error).message };
	}
}
