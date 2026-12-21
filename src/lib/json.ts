/**
 * 숫자 원문을 보존하는 JSON 파서/포매터.
 * JSON.parse는 2^53을 넘는 정수(Java long ID 등)를 조용히 바꿔 버리므로 직접 파싱한다.
 * relaxed 모드: 주석(// /* *\/), 끝의 쉼표, 작은따옴표 문자열, 따옴표 없는 키 허용.
 */

export type JNode =
	| { t: 'obj'; entries: [string, JNode][] }
	| { t: 'arr'; items: JNode[] }
	| { t: 'str'; v: string }
	| { t: 'num'; raw: string }
	| { t: 'bool'; v: boolean }
	| { t: 'null' };

export class JsonError extends Error {
	pos: number;
	line: number;
	col: number;
	constructor(message: string, pos: number, line: number, col: number) {
		super(message);
		this.pos = pos;
		this.line = line;
		this.col = col;
	}
}

export type ParseResult = { node: JNode; duplicates: string[]; unsafeNumbers: number; relaxedUsed: string[] };

function lineCol(src: string, pos: number) {
	let line = 1;
	let last = -1;
	for (let i = 0; i < pos && i < src.length; i++)
		if (src.charCodeAt(i) === 10) {
			line++;
			last = i;
		}
	return { line, col: pos - last };
}

export const MAX_DEPTH = 1000;

const NUM = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

export function parseJson(src: string, relaxed = false): ParseResult {
	let i = 0;
	const duplicates: string[] = [];
	const relaxedUsed = new Set<string>();
	let unsafeNumbers = 0;

	const fail = (msg: string, at = i): never => {
		const { line, col } = lineCol(src, at);
		throw new JsonError(`${msg} (${line}행 ${col}열)`, at, line, col);
	};
	const describe = (c: string | undefined) => (c === undefined ? '입력의 끝' : `'${c}'`);

	function ws() {
		for (;;) {
			const c = src[i];
			if (c === ' ' || c === '\t' || c === '\n' || c === '\r') i++;
			else if (c === '﻿' && i === 0) i++;
			else if (c === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) {
				if (!relaxed) fail('주석은 JSON 표준이 아닙니다 — "관대한 파싱"을 켜세요');
				relaxedUsed.add('주석');
				if (src[i + 1] === '/') {
					while (i < src.length && src[i] !== '\n') i++;
				} else {
					const end = src.indexOf('*/', i + 2);
					if (end < 0) fail('닫히지 않은 주석');
					i = end + 2;
				}
			} else return;
		}
	}

	function str(): string {
		const q = src[i];
		if (q === "'") {
			if (!relaxed) fail('작은따옴표 문자열은 JSON 표준이 아닙니다');
			relaxedUsed.add('작은따옴표');
		}
		const start = i;
		i++;
		let out = '';
		for (;;) {
			if (i >= src.length) fail('닫히지 않은 문자열', start);
			const c = src[i];
			if (c === q) {
				i++;
				return out;
			}
			if (c === '\\') {
				const e = src[i + 1];
				const map: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
				if (e in map) {
					out += map[e];
					i += 2;
				} else if (e === 'u') {
					const h = src.slice(i + 2, i + 6);
					if (!/^[0-9a-fA-F]{4}$/.test(h)) fail('잘못된 \\u 이스케이프');
					out += String.fromCharCode(parseInt(h, 16));
					i += 6;
				} else if (relaxed && e === "'") {
					out += "'";
					i += 2;
				} else fail(`잘못된 이스케이프 \\${e ?? ''}`);
				continue;
			}
			if (c.charCodeAt(0) < 0x20) fail(c === '\n' ? '문자열 안에 줄바꿈이 있습니다 (\\n으로 써야 합니다)' : '문자열 안에 제어 문자가 있습니다');
			out += c;
			i++;
		}
	}

	function num(): JNode {
		// 길이 제한 없이 원문에서 바로 읽는다 (예전엔 400자만 잘라 봐서 더 긴 수를 "앞에 0" 오류로 거부했다)
		NUM.lastIndex = i;
		const m = NUM.exec(src);
		if (!m) fail(`잘못된 숫자`);
		const raw = m![0];
		i += raw.length;
		if (/^\d/.test(src[i] ?? '')) fail('숫자 앞에 0을 붙일 수 없습니다', i - raw.length);
		// JS number로 바꾸면 값이 달라지는 숫자 (큰 정수, 범위 초과)
		if (/^-?\d+$/.test(raw) ? !Number.isSafeInteger(Number(raw)) : !Number.isFinite(Number(raw))) unsafeNumbers++;
		return { t: 'num', raw };
	}

	function value(depth: number): JNode {
		// 보기·정렬·경로가 모두 재귀라 그 이상은 브라우저 호출 스택을 넘는다. Jackson(2.15+) 기본 한도도 1000
		ws();
		const c = src[i];
		// depth 는 바깥 {·[ 의 수: 이번 것까지 1001겹이면 거부 (Jackson 2.23 과 같은 경계)
		if ((c === '{' || c === '[') && depth >= MAX_DEPTH) fail(`중첩이 너무 깊습니다 (${MAX_DEPTH}단계 넘음, Jackson 기본 한도도 ${MAX_DEPTH})`);
		if (c === '{') {
			i++;
			const entries: [string, JNode][] = [];
			const seen = new Set<string>();
			ws();
			if (src[i] === '}') {
				i++;
				return { t: 'obj', entries };
			}
			for (;;) {
				ws();
				let key: string;
				if (src[i] === '"' || src[i] === "'") key = str();
				else if (relaxed && /[A-Za-z_$]/.test(src[i] ?? '')) {
					const m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i))!;
					key = m[0];
					i += key.length;
					relaxedUsed.add('따옴표 없는 키');
				} else if (src[i] === '}' && entries.length) {
					if (!relaxed) fail('마지막 항목 뒤에 쉼표가 있습니다');
					relaxedUsed.add('끝의 쉼표');
					i++;
					return { t: 'obj', entries };
				} else fail(`키(문자열)가 와야 하는데 ${describe(src[i])}이(가) 있습니다`);
				if (seen.has(key!)) duplicates.push(key!);
				seen.add(key!);
				ws();
				if (src[i] !== ':') fail(`':'가 와야 하는데 ${describe(src[i])}이(가) 있습니다`);
				i++;
				entries.push([key!, value(depth + 1)]);
				ws();
				if (src[i] === ',') {
					i++;
					continue;
				}
				if (src[i] === '}') {
					i++;
					return { t: 'obj', entries };
				}
				fail(`',' 또는 '}'가 와야 하는데 ${describe(src[i])}이(가) 있습니다`);
			}
		}
		if (c === '[') {
			i++;
			const items: JNode[] = [];
			ws();
			if (src[i] === ']') {
				i++;
				return { t: 'arr', items };
			}
			for (;;) {
				ws();
				if (src[i] === ']' && items.length) {
					if (!relaxed) fail('마지막 항목 뒤에 쉼표가 있습니다');
					relaxedUsed.add('끝의 쉼표');
					i++;
					return { t: 'arr', items };
				}
				items.push(value(depth + 1));
				ws();
				if (src[i] === ',') {
					i++;
					continue;
				}
				if (src[i] === ']') {
					i++;
					return { t: 'arr', items };
				}
				fail(`',' 또는 ']'가 와야 하는데 ${describe(src[i])}이(가) 있습니다`);
			}
		}
		if (c === '"' || c === "'") return { t: 'str', v: str() };
		if (c === '-' || (c >= '0' && c <= '9')) return num();
		if (src.startsWith('true', i)) return (i += 4), { t: 'bool', v: true };
		if (src.startsWith('false', i)) return (i += 5), { t: 'bool', v: false };
		if (src.startsWith('null', i)) return (i += 4), { t: 'null' };
		if (c === undefined) return fail('값이 없습니다');
		return fail(`예상하지 못한 문자 ${describe(c)}`);
	}

	const node = value(0);
	ws();
	if (i < src.length) fail(`값 뒤에 불필요한 내용 ${describe(src[i])}이(가) 있습니다`);
	return { node, duplicates, unsafeNumbers, relaxedUsed: [...relaxedUsed] };
}

// ── 출력 ──────────────────────────────────────

export type FormatOptions = { indent: string; sortKeys: boolean; asciiOnly: boolean };

export function quote(s: string, asciiOnly = false): string {
	let out = JSON.stringify(s);
	if (asciiOnly) out = out.replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
	return out;
}

function sortedEntries(n: Extract<JNode, { t: 'obj' }>, sort: boolean) {
	return sort ? [...n.entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : n.entries;
}

/** indent가 ''이면 한 줄로 압축 */
export function formatJson(node: JNode, o: FormatOptions): string {
	const parts: string[] = [];
	const nl = o.indent ? '\n' : '';
	const colon = o.indent ? ': ' : ':';
	const walk = (n: JNode, pad: string) => {
		switch (n.t) {
			case 'obj': {
				const es = sortedEntries(n, o.sortKeys);
				if (!es.length) return void parts.push('{}');
				const inner = pad + o.indent;
				parts.push('{' + nl);
				es.forEach(([k, v], idx) => {
					parts.push(inner + quote(k, o.asciiOnly) + colon);
					walk(v, inner);
					parts.push((idx < es.length - 1 ? ',' : '') + nl);
				});
				parts.push(pad + '}');
				return;
			}
			case 'arr': {
				if (!n.items.length) return void parts.push('[]');
				const inner = pad + o.indent;
				parts.push('[' + nl);
				n.items.forEach((v, idx) => {
					parts.push(inner);
					walk(v, inner);
					parts.push((idx < n.items.length - 1 ? ',' : '') + nl);
				});
				parts.push(pad + ']');
				return;
			}
			case 'str':
				return void parts.push(quote(n.v, o.asciiOnly));
			case 'num':
				return void parts.push(n.raw);
			case 'bool':
				return void parts.push(String(n.v));
			case 'null':
				return void parts.push('null');
		}
	};
	walk(node, '');
	return parts.join('');
}

export function stats(node: JNode) {
	let nodes = 0;
	let maxDepth = 0;
	const walk = (n: JNode, d: number) => {
		nodes++;
		maxDepth = Math.max(maxDepth, d);
		if (n.t === 'obj') for (const [, v] of n.entries) walk(v, d + 1);
		else if (n.t === 'arr') for (const v of n.items) walk(v, d + 1);
	};
	walk(node, 0);
	return { nodes, maxDepth };
}

/** JS/JSONPath 스타일 경로 조각 */
export function pathKey(base: string, key: string | number) {
	if (typeof key === 'number') return `${base}[${key}]`;
	return /^[A-Za-z_$][\w$]*$/.test(key) ? `${base}.${key}` : `${base}[${JSON.stringify(key)}]`;
}

/** 문자열 값이 그 자체로 JSON(객체/배열)이면 파싱 결과를 돌려준다 — 로그의 "{\"a\":1}" 같은 경우 */
export function nestedJson(node: JNode): JNode | null {
	if (node.t !== 'str') return null;
	const s = node.v.trim();
	if (!/^[[{]/.test(s)) return null;
	try {
		return parseJson(s).node;
	} catch {
		return null;
	}
}

/** 입력 전체가 이스케이프된 JSON 조각(따옴표 없이 {\"a\":1})인 경우 풀어 본다 */
export function tryUnescape(src: string): string | null {
	const s = src.trim();
	if (!/\\"/.test(s)) return null;
	try {
		const un = JSON.parse(s.startsWith('"') ? s : `"${s}"`);
		if (typeof un === 'string' && /^\s*[[{]/.test(un)) return un;
	} catch {
		/* 무시 */
	}
	return null;
}

export function typeLabel(n: JNode): string {
	switch (n.t) {
		case 'obj':
			return `{${n.entries.length}}`;
		case 'arr':
			return `[${n.items.length}]`;
		default:
			return '';
	}
}
