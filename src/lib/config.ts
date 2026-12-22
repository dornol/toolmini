/**
 * Spring 설정 형식 변환: YAML ↔ properties ↔ JSON ↔ 환경변수 ↔ TOML.
 * YAML 값 해석은 Spring Boot(SnakeYAML, YAML 1.1)와 맞춘다. 따옴표 없는 값이 true·8진수·실수로 바뀌는 경우를 잡아낸다.
 */
import { parseToml, stringifyToml, tagged, TomlError, type TomlValue } from './toml';
import { parseAllDocuments, isMap, isSeq, isScalar, isAlias, isPair, Scalar, LineCounter, stringify, type Node } from 'yaml';

// ── SnakeYAML 리졸버 (snakeyaml 2.4 org.yaml.snakeyaml.resolver.Resolver의 정규식 그대로) ──
const BOOL = /^(?:yes|Yes|YES|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)$/;
const FLOAT =
	/^(?:[-+]?(?:[0-9][0-9_]*)\.[0-9_]*(?:[eE][-+]?[0-9]+)?|[-+]?(?:[0-9][0-9_]*)(?:[eE][-+]?[0-9]+)|[-+]?\.[0-9_]+(?:[eE][-+]?[0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
const INT = /^(?:[-+]?0b_*[0-1][0-1_]*|[-+]?0_*[0-7][0-7_]*|[-+]?(?:0|[1-9][0-9_]*)|[-+]?0x_*[0-9a-fA-F][0-9a-fA-F_]*|[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+)$/;
const NULL = /^(?:~|null|Null|NULL| |)$/;

export type Resolved = { kind: 'bool' | 'int' | 'float' | 'null' | 'str'; text: string };

/** Java Double.toString (JDK 19+, 가장 짧은 표기) */
export function javaDouble(d: number): string {
	if (Number.isNaN(d)) return 'NaN';
	if (d === Infinity) return 'Infinity';
	if (d === -Infinity) return '-Infinity';
	if (d === 0) return Object.is(d, -0) ? '-0.0' : '0.0';
	const abs = Math.abs(d);
	if (abs >= 1e-3 && abs < 1e7) {
		const s = String(d);
		if (s.includes('e')) {
			// 1e-3 근처: JS가 지수 표기를 쓰는 경우는 없지만 안전하게
			return d.toFixed(20).replace(/0+$/, '').replace(/\.$/, '.0');
		}
		return s.includes('.') ? s : s + '.0';
	}
	const [m, e] = d.toExponential().split('e');
	return (m.includes('.') ? m : m + '.0') + 'E' + (e.startsWith('+') ? e.slice(1) : e);
}

function sexagesimal(s: string): { sign: bigint; parts: string[] } {
	let t = s.replace(/_/g, '');
	let sign = 1n;
	if (t[0] === '-' || t[0] === '+') {
		if (t[0] === '-') sign = -1n;
		t = t.slice(1);
	}
	return { sign, parts: t.split(':') };
}

function constructInt(raw: string): string {
	let t = raw.replace(/_/g, '');
	let sign = '';
	if (t[0] === '-' || t[0] === '+') {
		if (t[0] === '-') sign = '-';
		t = t.slice(1);
	}
	let v: bigint;
	if (t.includes(':')) v = t.split(':').reduce((a, p) => a * 60n + BigInt(p), 0n);
	else if (t.startsWith('0b')) v = BigInt('0b' + t.slice(2));
	else if (t.startsWith('0x')) v = BigInt('0x' + t.slice(2));
	else if (t.length > 1 && t[0] === '0') v = BigInt('0o' + t.slice(1));
	else v = BigInt(t);
	return (sign && v !== 0n ? '-' : '') + v.toString();
}

function constructFloat(raw: string): string {
	let t = raw.replace(/_/g, '');
	let sign = 1;
	if (t[0] === '-' || t[0] === '+') {
		if (t[0] === '-') sign = -1;
		t = t.slice(1);
	}
	let d: number;
	if (/^\.inf$/i.test(t)) d = Infinity;
	else if (/^\.nan$/i.test(t)) d = NaN;
	else if (t.includes(':')) {
		const parts = t.split(':');
		const last = parseFloat(parts.pop()!);
		d = parts.reduce((a, p) => a * 60 + Number(p), 0) * 60 + last;
	} else d = parseFloat(t.startsWith('.') ? '0' + t : t);
	return javaDouble(sign * d);
}

/** 따옴표 없는 스칼라를 SnakeYAML처럼 해석해 Java toString 결과를 돌려준다 */
export function resolvePlain(raw: string): Resolved {
	if (BOOL.test(raw)) return { kind: 'bool', text: /^(?:yes|true|on)$/i.test(raw) ? 'true' : 'false' };
	if (INT.test(raw)) return { kind: 'int', text: constructInt(raw) };
	if (FLOAT.test(raw)) return { kind: 'float', text: constructFloat(raw) };
	if (NULL.test(raw)) return { kind: 'null', text: '' };
	return { kind: 'str', text: raw };
}

/** !!int "10" 처럼 태그를 붙인 스칼라 */
function resolveTagged(tag: string, value: string): Resolved {
	const t = tag.replace('tag:yaml.org,2002:', '');
	try {
		if (t === 'str') return { kind: 'str', text: value };
		if (t === 'int' && INT.test(value)) return { kind: 'int', text: constructInt(value) };
		if (t === 'float') {
			if (FLOAT.test(value)) return { kind: 'float', text: constructFloat(value) };
			if (INT.test(value)) return { kind: 'float', text: javaDouble(Number(constructInt(value))) };
		}
		if (t === 'bool' && BOOL.test(value)) return resolvePlain(value);
		if (t === 'null') return { kind: 'null', text: '' };
	} catch {
		/* 아래에서 오류 */
	}
	throw new ConfigError(`!!${t} 태그에 맞지 않는 값입니다: ${value}`);
}

// ── 공통 모델 ──

export type Entry = { key: string; value: string; note?: string };
export type ConfigDoc = { entries: Entry[] };
export type ParseResult = { docs: ConfigDoc[]; warnings: string[] };

export class ConfigError extends Error {
	line?: number;
	constructor(msg: string, line?: number) {
		super(msg);
		this.line = line;
	}
}

// ── YAML → 평탄화 (Spring YamlProcessor.buildFlattenedMap) ──

type Tree = string | null | Tree[] | Map<string, Tree> | { $r: Resolved };

function scalarNote(raw: string, r: Resolved): string | undefined {
	if (r.kind === 'str' || r.text === raw) return undefined;
	if (r.kind === 'bool') return `따옴표 없는 ${raw} → Spring은 불리언 ${r.text}로 읽습니다 (YAML 1.1)`;
	if (r.kind === 'int') {
		if (/^[-+]?0[0-7_]+$/.test(raw)) return `0으로 시작해 8진수로 읽힙니다: ${raw} → ${r.text}. 문자열이면 따옴표로 감싸세요`;
		if (raw.includes(':')) return `콜론이 든 숫자는 60진수로 읽힙니다: ${raw} → ${r.text}`;
		return `${raw} → ${r.text}`;
	}
	if (r.kind === 'float') {
		if (/^[-+]?0\d/.test(raw)) return `0으로 시작하지만 8진수가 아니라 실수로 읽힙니다: ${raw} → ${r.text}`;
		return `실수로 읽혀 표기가 바뀝니다: ${raw} → ${r.text}`;
	}
	if (r.kind === 'null') return raw === '' ? undefined : `${raw}는 null → 빈 값`;
	return undefined;
}

function toTree(node: Node | null | undefined, notes: Map<object, string>, inSeq = false): Tree {
	if (!node) return null;
	if (isScalar(node)) {
		const raw = node.source ?? String(node.value ?? '');
		if (node.tag && node.tag !== '!') return { $r: resolveTagged(node.tag, String(node.value ?? '')) };
		if (node.type === Scalar.PLAIN) {
			const r = resolvePlain(raw);
			const holder = { $r: r };
			const note = scalarNote(raw, r);
			if (note) notes.set(holder, note);
			return holder;
		}
		return String(node.value ?? '');
	}
	if (isSeq(node)) return node.items.map((it) => toTree(it as Node, notes, true));
	if (isMap(node)) {
		const m = new Map<string, Tree>();
		for (const pair of node.items) {
			const k = pair.key as Node;
			let key: string;
			if (isScalar(k)) {
				const raw = k.source ?? String(k.value ?? '');
				const r = k.tag && k.tag !== '!' ? resolveTagged(k.tag, String(k.value ?? '')) : k.type === Scalar.PLAIN ? resolvePlain(raw) : { kind: 'str' as const, text: String(k.value ?? '') };
				// Spring YamlProcessor: 문자열이 아닌 키는 [키]로
				key = r.kind === 'str' ? r.text : `[${r.kind === 'null' ? 'null' : r.text}]`;
				// 목록 안의 맵은 키를 바꾸지 않고 String으로 캐스팅한다 → Spring Boot가 ClassCastException으로 실패
				if (r.kind !== 'str' && inSeq)
					throw new ConfigError(`목록 안의 맵에 문자열이 아닌 키 ${raw}가 있어 Spring Boot가 읽지 못합니다 (ClassCastException). 키를 따옴표로 감싸세요: "${raw}"`);
			} else throw new ConfigError('맵이나 목록을 키로 쓸 수 없습니다');
			// on:과 yes:는 둘 다 true — SnakeYAML은 해석한 키가 같으면 중복 오류를 낸다
			if (m.has(key)) throw new ConfigError(`중복된 키: ${key} — Spring Boot는 이 파일을 읽지 못합니다`);
			m.set(key, toTree(pair.value as Node, notes, inSeq));
		}
		return m;
	}
	return null;
}

function flatten(tree: Tree, path: string, out: Entry[], notes: Map<object, string>) {
	if (tree instanceof Map) {
		for (const [k, v] of tree) {
			const key = path ? (k.startsWith('[') ? path + k : `${path}.${k}`) : k;
			flattenValue(v, key, out, notes);
		}
	}
}
function flattenValue(v: Tree, key: string, out: Entry[], notes: Map<object, string>) {
	if (v instanceof Map) flatten(v, key, out, notes);
	else if (Array.isArray(v)) {
		if (v.length === 0) out.push({ key, value: '' });
		else v.forEach((x, i) => flattenValue(x, `${key}[${i}]`, out, notes));
	} else if (v && typeof v === 'object') out.push({ key, value: v.$r.text, note: notes.get(v) });
	else out.push({ key, value: v ?? '' });
}

export function parseYaml(text: string): ParseResult {
	const warnings: string[] = [];
	const docs: ConfigDoc[] = [];
	// 중복 키는 아래 dupKey 로 직접 본다: yaml 라이브러리의 uniqueKeys 는 형제 키 수의 제곱만큼 걸린다 (한 맵에 키 1만6천 개면 1초 넘게)
	const lc = new LineCounter();
	const all = parseAllDocuments(text, { schema: 'failsafe', uniqueKeys: false, prettyErrors: true, lineCounter: lc });
	const list = Array.isArray(all) ? all : [all];
	for (const d of list) {
		if (d.errors.length) {
			const e = d.errors[0];
			const ko: Record<string, string> = {
				DUPLICATE_KEY: '중복된 키 — Spring Boot는 이 파일을 읽지 못합니다',
				BAD_INDENT: '들여쓰기가 맞지 않습니다',
				TAB_AS_INDENT: '들여쓰기에 탭을 쓸 수 없습니다',
				MISSING_CHAR: '닫는 괄호나 따옴표가 없습니다',
				BLOCK_IN_FLOW: '[ ] { } 안에는 - 목록이나 들여쓴 맵을 쓸 수 없습니다',
				MULTILINE_IMPLICIT_KEY: '키가 여러 줄에 걸쳐 있습니다 (콜론 뒤 공백이 빠졌을 수 있습니다)',
				UNEXPECTED_TOKEN: '예상하지 못한 문자가 있습니다'
			};
			const msg = e.message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '');
			throw new ConfigError(ko[e.code] ? `${ko[e.code]} (${msg})` : msg, e.linePos?.[0]?.line);
		}
		const dup = dupKey(d.contents as Node | null);
		if (dup !== undefined) throw new ConfigError('중복된 키 — Spring Boot는 이 파일을 읽지 못합니다 (Map keys must be unique)', lc.linePos(dup).line);
		// !!int·!!float·!!bool 같은 YAML 1.1 태그는 아래에서 SnakeYAML 처럼 직접 푼다 (yaml 라이브러리의 '모르는 태그' 경고는 버림)
		for (const w of d.warnings) if (!/^Unresolved tag: tag:yaml\.org,2002:(int|float|bool|str|null)\b/.test(w.message)) warnings.push(w.message.split('\n')[0]);
		// 병합 키(<<)와 별칭을 먼저 풀어 둔다
		const notes = new Map<object, string>();
		const resolvedDoc = resolveAliases(d.contents as Node | null);
		const tree = toTree(resolvedDoc, notes);
		const entries: Entry[] = [];
		if (tree instanceof Map) flatten(tree, '', entries, notes);
		else if (tree !== null && !(tree && typeof tree === 'object' && '$r' in tree && tree.$r.kind === 'null')) warnings.push('문서 최상위가 맵이 아니어서 건너뜁니다');
		docs.push({ entries });
	}
	// Spring은 빈 문서를 건너뛴다
	const kept = docs.filter((d) => d.entries.length);
	return { docs: kept.length ? kept : [{ entries: [] }], warnings };
}

/** 한 맵 안에서 같은 키(따옴표 여부와 상관없이 같은 글자)가 두 번 나오면 두 번째 키의 위치. uniqueKeys 와 같은 판정 (<< 도 두 번이면 중복) */
function dupKey(root: Node | null): number | undefined {
	const stack: unknown[] = root ? [root] : [];
	while (stack.length) {
		const n = stack.pop();
		if (isMap(n)) {
			const seen = new Set<string>();
			for (const it of n.items) {
				const k = it.key;
				if (isScalar(k)) {
					const key = String(k.value);
					if (seen.has(key)) return k.range?.[0] ?? 0;
					seen.add(key);
				}
				stack.push(it.key, it.value);
			}
		} else if (isSeq(n)) for (const it of n.items) stack.push(isPair(it) ? it.value : it);
	}
	return undefined;
}

/** 별칭(*a)과 병합 키(<<: *a)를 실제 노드로 바꾼다 */
function resolveAliases(node: Node | null): Node | null {
	return node ? expand(node, new Map()) : node;
}
function expand(node: Node, anchors: Map<string, Node>): Node {
	if (node.anchor && !isAlias(node)) anchors.set(node.anchor, node);
	if (isAlias(node)) {
		const target = anchors.get(node.source);
		if (!target) throw new ConfigError(`정의되지 않은 앵커 *${node.source}`);
		return target;
	}
	if (isSeq(node)) {
		node.items = node.items.map((it) => expand(it as Node, anchors));
		return node;
	}
	if (isMap(node)) {
		const items: typeof node.items = [];
		const merged: typeof node.items = [];
		for (const pair of node.items) {
			const k = pair.key as Node;
			if (isScalar(k) && k.source === '<<' && k.type === Scalar.PLAIN) {
				const v = expand(pair.value as Node, anchors);
				const sources = isSeq(v) ? (v.items as Node[]) : [v];
				for (const src of sources) {
					if (!isMap(src)) throw new ConfigError('병합 키(<<)에는 맵만 올 수 있습니다');
					for (const p of src.items) merged.push(p);
				}
				continue;
			}
			pair.value = pair.value ? expand(pair.value as Node, anchors) : pair.value;
			items.push(pair);
		}
		// SnakeYAML처럼 병합된 키가 앞에 오고, 같은 키는 명시한 값이 이긴다 (병합 원본끼리는 앞의 것이 우선)
		const own = new Map(items.map((p) => [keyText(p.key as Node), p]));
		const used = new Set<string>();
		const result: typeof node.items = [];
		for (const p of merged) {
			const k = keyText(p.key as Node);
			if (used.has(k)) continue;
			used.add(k);
			result.push(own.get(k) ?? p);
		}
		for (const p of items) if (!used.has(keyText(p.key as Node))) result.push(p);
		node.items = result;
		return node;
	}
	return node;
}
const keyText = (k: Node) => (isScalar(k) ? String(k.source ?? k.value) : String(k));

// ── properties (java.util.Properties 문법 + Spring Boot 로더의 차이: 키 trim, 빈 키 무시, #--- 문서 구분) ──

/**
 * Spring Boot 로더는 주석인지 #--- 인지 가리려고 주석 기호 뒤를 이스케이프를 따라 두 글자(하이픈이면 더) 읽는다.
 * 그 사이에 줄 끝 백슬래시(줄 이음)가 걸리면 다음 줄까지 주석으로 먹힌다. 예: `#\`, `#c\`, `# \`
 */
function commentSwallowsNext(rest: string): boolean {
	let p = 0;
	for (let n = 0; n < 5; n++) {
		if (p >= rest.length) return false;
		if (rest[p] === '\\') {
			if (p + 1 >= rest.length) return true;
			p += 2;
			if (n >= 1) return false;
			continue;
		}
		const c = rest[p++];
		if (n >= 1 && c !== '-') return false;
	}
	return false;
}

export function parseProperties(text: string): ParseResult {
	const warnings: string[] = [];
	const docs: ConfigDoc[] = [{ entries: [] }];
	// 문서마다 키 → entries 의 자리 (중복 찾기를 줄 수에 비례하게)
	const seen: Map<string, number>[] = [new Map()];
	const lines = text.split(/\r\n|\r|\n/);
	// Spring Boot 는 .properties 를 ISO-8859-1 로 읽는다 (3.5·4.2 로 확인). UTF-8 로 저장한 한글·é 는 깨진다
	const nonAscii = lines.findIndex((l) => !/^\s*[#!]/.test(l) && /[^\x00-\x7f]/.test(l));
	if (nonAscii >= 0)
		warnings.push(`${nonAscii + 1}행 등에 ASCII 밖의 글자가 있습니다. Spring Boot 는 .properties 를 ISO-8859-1 로 읽어 UTF-8 파일이면 글자가 깨집니다(é → Ã©). \\uXXXX 로 적거나(properties 로 내보낼 때 'ASCII 밖 문자를 \\uXXXX로') YAML 을 쓰세요`);
	let i = 0;
	while (i < lines.length) {
		const startLine = i + 1;
		let line = lines[i++].replace(/^[ \t\f]+/, '');
		if (/^[#!]---\s*$/.test(line)) {
			docs.push({ entries: [] });
			seen.push(new Map());
			continue;
		}
		if (line === '') continue;
		// 주석: # · ! 로 시작 (Spring Boot는 \# · \! 도 주석으로 본다)
		if (/^\\?[#!]/.test(line)) {
			if (commentSwallowsNext(line.slice(line[0] === '\\' ? 2 : 1)) && i < lines.length) i++;
			continue;
		}
		// 줄 끝 백슬래시가 홀수 개면 다음 줄로 이어진다
		while (/(?:^|[^\\])(?:\\\\)*\\$/.test(line) && i <= lines.length) {
			line = line.slice(0, -1) + (i < lines.length ? lines[i].replace(/^[ \t\f]+/, '') : '');
			i++;
		}
		// 키 끝: 이스케이프되지 않은 = : 공백
		let k = 0;
		while (k < line.length) {
			const c = line[k];
			if (c === '\\') k += 2;
			else if (c === '=' || c === ':' || c === ' ' || c === '\t' || c === '\f') break;
			else k++;
		}
		const rawKey = line.slice(0, Math.min(k, line.length));
		let v = k;
		while (v < line.length && /[ \t\f]/.test(line[v])) v++;
		if (v < line.length && (line[v] === '=' || line[v] === ':')) v++;
		while (v < line.length && /[ \t\f]/.test(line[v])) v++;
		// Spring Boot(OriginTrackedPropertiesLoader)는 키 앞뒤의 공백·제어 문자를 잘라내고, 빈 키는 건너뛴다
		const key = unescapeProp(rawKey, startLine).replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '');
		const value = unescapeProp(line.slice(v), startLine);
		if (!key) {
			warnings.push(`${startLine}행: 키가 비어 있어 Spring Boot가 무시합니다`);
			continue;
		}
		const doc = docs[docs.length - 1];
		const at = seen.at(-1)!.get(key);
		const dup = at === undefined ? undefined : doc.entries[at];
		if (dup) {
			warnings.push(`${startLine}행: 키 ${key}가 중복됩니다 — 뒤의 값이 이깁니다`);
			dup.value = value;
		} else seen.at(-1)!.set(key, doc.entries.push({ key, value }) - 1);
	}
	return { docs, warnings };
}

function unescapeProp(s: string, line: number): string {
	let out = '';
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c !== '\\') {
			out += c;
			continue;
		}
		const n = s[++i];
		if (n === undefined) break;
		if (n === 't') out += '\t';
		else if (n === 'n') out += '\n';
		else if (n === 'r') out += '\r';
		else if (n === 'f') out += '\f';
		else if (n === 'u') {
			const h = s.slice(i + 1, i + 5);
			if (!/^[0-9a-fA-F]{4}$/.test(h)) throw new ConfigError(`${line}행: 잘못된 \\u 이스케이프 "\\u${h}"`, line);
			out += String.fromCharCode(parseInt(h, 16));
			i += 4;
		} else out += n;
	}
	return out;
}

/** Properties.store 규칙. unicode면 ASCII 밖 문자를 \uXXXX로 (Spring Boot는 .properties를 ISO-8859-1로 읽는다) */
function escapeProp(s: string, isKey: boolean, unicode: boolean): string {
	let out = '';
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		const code = s.charCodeAt(i);
		if (c === ' ') out += isKey || i === 0 ? '\\ ' : ' ';
		else if (c === '\t') out += '\\t';
		else if (c === '\n') out += '\\n';
		else if (c === '\r') out += '\\r';
		else if (c === '\f') out += '\\f';
		else if (c === '\\') out += '\\\\';
		else if (c === '=' || c === ':' || c === '#' || c === '!') out += isKey || i === 0 ? '\\' + c : c;
		else if (code < 0x20 || (unicode && code > 0x7e)) out += '\\u' + code.toString(16).toUpperCase().padStart(4, '0');
		else out += c;
	}
	return out;
}

export function toProperties(docs: ConfigDoc[], unicode: boolean): string {
	return docs.map((d) => d.entries.map((e) => `${escapeProp(e.key, true, unicode)}=${escapeProp(e.value, false, unicode)}`).join('\n')).join('\n#---\n');
}

// ── .env ──

export function parseEnv(text: string): ParseResult {
	const entries: Entry[] = [];
	const warnings: string[] = [];
	text.split(/\r?\n/).forEach((l, i) => {
		const line = l.trim();
		if (!line || line.startsWith('#')) return;
		const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/.exec(line);
		if (!m) {
			warnings.push(`${i + 1}행을 읽지 못했습니다: ${line}`);
			return;
		}
		let v = m[2];
		if (/^"(.*)"$/.test(v)) v = v.slice(1, -1).replace(/\\(["\\n])/g, (_, c) => (c === 'n' ? '\n' : c));
		else if (/^'(.*)'$/.test(v)) v = v.slice(1, -1);
		else v = v.replace(/\s+#.*$/, '');
		entries.push({ key: envToProperty(m[1]), value: v });
	});
	return { docs: [{ entries }], warnings };
}

/** 환경변수 이름 → 속성 이름 (대시는 복원할 수 없다) */
export function envToProperty(name: string): string {
	return name
		.toLowerCase()
		.split('_')
		.filter(Boolean)
		.map((p) => (/^\d+$/.test(p) ? `[${p}]` : p))
		.join('.')
		.replace(/\.\[/g, '[');
}

/** 속성 이름 → 환경변수 (Spring Boot: . → _, - 제거, 대문자, [0] → _0). 표현할 수 없으면 null */
export function propertyToEnv(key: string): string | null {
	const segs = splitKey(key);
	if (!segs) return null;
	const parts: string[] = [];
	for (const s of segs) {
		if (s.type === 'index') parts.push(String(s.index));
		else {
			const name = s.bracket ? s.name : s.name;
			if (s.bracket && /[^A-Za-z0-9-]/.test(name)) return null;
			// 대괄호 안(맵 키)의 - 는 지우지 않고 _ 로 (Spring SystemEnvironmentPropertyMapper: map[x-y] → MAP_X_Y, MAP_XY 는 못 찾음)
			parts.push((s.bracket ? name.replace(/-/g, '_') : name.replace(/-/g, '')).toUpperCase());
		}
	}
	return parts.join('_');
}

export function toEnv(docs: ConfigDoc[]): { text: string; skipped: string[] } {
	const skipped: string[] = [];
	const text = docs
		.map((d, i) => {
			const lines = d.entries.flatMap((e) => {
				const name = propertyToEnv(e.key);
				if (!name) {
					skipped.push(e.key);
					return [];
				}
				return [`${name}=${envQuote(e.value)}`];
			});
			return docs.length > 1 ? `# --- 문서 ${i + 1}\n${lines.join('\n')}` : lines.join('\n');
		})
		.join('\n\n');
	return { text, skipped };
}
const envQuote = (v: string) => (/^[A-Za-z0-9_./:@%+,-]*$/.test(v) ? v : `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`);

export function toK8sEnv(docs: ConfigDoc[]): string {
	const items = docs[0]?.entries.flatMap((e) => {
		const name = propertyToEnv(e.key);
		return name ? [{ name, value: e.value }] : [];
	});
	return stringify({ env: items }, { lineWidth: 0, defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'PLAIN' });
}

// ── 평탄한 키 → 트리 (properties → YAML·JSON) ──

type Seg = { type: 'name'; name: string; bracket: boolean } | { type: 'index'; index: number };

/** a.b[0].c, a[key.with.dots], a.[x.y] 를 조각으로 */
export function splitKey(key: string): Seg[] | null {
	const out: Seg[] = [];
	let i = 0,
		cur = '';
	const push = () => {
		if (cur) out.push({ type: 'name', name: cur, bracket: false });
		cur = '';
	};
	while (i < key.length) {
		const c = key[i];
		if (c === '.') {
			push();
			i++;
		} else if (c === '[') {
			push();
			const end = key.indexOf(']', i);
			if (end < 0) return null;
			const inner = key.slice(i + 1, end);
			if (/^\d+$/.test(inner)) out.push({ type: 'index', index: Number(inner) });
			else out.push({ type: 'name', name: inner, bracket: true });
			i = end + 1;
		} else {
			cur += c;
			i++;
		}
	}
	push();
	return out;
}

/** 문자열 값을 YAML·JSON에 쓸 때 같은 의미가 되는 타입으로 (Spring이 읽으면 원래 문자열이 그대로 나오는 경우만) */
function typed(v: string): unknown {
	if (v === 'true' || v === 'false') return v === 'true';
	if (/^-?(?:0|[1-9]\d*)$/.test(v)) {
		const n = Number(v);
		return Number.isSafeInteger(n) ? n : v;
	}
	// 1.0은 JS가 1로 써 버리므로 문자열로 둔다. JS 표기와 Java 표기가 모두 원문과 같을 때만 숫자로
	if (/^-?\d+\.\d+$/.test(v) && javaDouble(parseFloat(v)) === v && String(parseFloat(v)) === v) return parseFloat(v);
	return v;
}

export type Built = { trees: unknown[]; conflicts: string[]; gaps: string[] };

export function buildTrees(docs: ConfigDoc[], typedValues = true): Built {
	const conflicts: string[] = [];
	const gaps: string[] = [];
	const trees = docs.map((d) => {
		const root: Record<string, unknown> = {};
		for (const e of d.entries) {
			const segs = splitKey(e.key);
			if (!segs || !segs.length) {
				conflicts.push(`${e.key} (키를 해석할 수 없음)`);
				continue;
			}
			let node: Record<string, unknown> | unknown[] = root;
			let ok = true;
			for (let i = 0; i < segs.length; i++) {
				const s = segs[i];
				const last = i === segs.length - 1;
				const k: string | number = s.type === 'index' ? s.index : s.bracket ? `[${s.name}]` : s.name;
				const nextIsIndex = !last && segs[i + 1].type === 'index';
				if (Array.isArray(node) !== (typeof k === 'number')) {
					conflicts.push(`${e.key} (같은 위치가 ${typeof k === 'number' ? '목록' : '맵'}과 다른 형태로 쓰였습니다)`);
					ok = false;
					break;
				}
				const container = node as Record<string | number, unknown>;
				if (last) {
					if (container[k] !== undefined && typeof container[k] === 'object' && container[k] !== null) {
						conflicts.push(`${e.key} (아래에 하위 키가 있어 값을 함께 둘 수 없습니다)`);
						ok = false;
					} else container[k] = typedValues ? typed(e.value) : e.value;
					break;
				}
				let child = container[k];
				if (child === undefined) child = container[k] = nextIsIndex ? [] : {};
				if (typeof child !== 'object' || child === null) {
					conflicts.push(`${e.key} (상위 키 ${segs.slice(0, i + 1).map((x) => (x.type === 'index' ? `[${x.index}]` : x.name)).join('.')}에 이미 값이 있습니다)`);
					ok = false;
					break;
				}
				node = child as Record<string, unknown> | unknown[];
			}
			void ok;
		}
		// 목록의 빈 자리
		const walk = (x: unknown, path: string) => {
			if (Array.isArray(x)) {
				for (let i = 0; i < x.length; i++) {
					if (!(i in x)) {
						gaps.push(`${path}[${i}]`);
						x[i] = null;
					}
					walk(x[i], `${path}[${i}]`);
				}
			} else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) walk(v, path ? `${path}.${k}` : k);
		};
		walk(root, '');
		return root;
	});
	return { trees, conflicts, gaps };
}

export function toYaml(docs: ConfigDoc[]): { text: string; built: Built } {
	const built = buildTrees(docs);
	const text = built.trees
		.map((t) => (Object.keys(t as object).length ? stringify(t, { version: '1.1', lineWidth: 0, indent: 2 }) : '{}\n'))
		.join('---\n');
	return { text, built };
}

export function toJson(docs: ConfigDoc[]): { text: string; built: Built } {
	const built = buildTrees(docs);
	return { text: JSON.stringify(built.trees.length === 1 ? built.trees[0] : built.trees, null, 2), built };
}

// ── 입력 형식 감지 ──

export type Format = 'yaml' | 'properties' | 'json' | 'env' | 'toml';

export function detect(text: string): Format {
	const t = text.trim();
	if (/^[{[]/.test(t)) return 'json';
	const lines = t.split(/\r?\n/).filter((l) => l.trim() && !/^\s*[#!]/.test(l));
	if (!lines.length) return 'yaml';
	if (lines.every((l) => /^(?:export\s+)?[A-Z_][A-Z0-9_]*=/.test(l.trim()))) return 'env';
	// [표] 머리가 있거나, 키 = "값" 처럼 따옴표·TOML 값이 = 오른쪽에 오면 TOML
	if (lines.some((l) => /^\s*\[\[?[\w."' -]+\]\]?\s*(#.*)?$/.test(l)) || (lines.some((l) => /^[\w.-]+\s*=\s*("|'|\[|\{|true$|false$)/.test(l.trim())) && lines.every((l) => /^\s*([\w."'-]+\s*=|\[|[\]}"'\w-])/.test(l))))
		try {
			parseToml(text);
			return 'toml';
		} catch {
			/* TOML 이 아님 */
		}
	const propLike = lines.filter((l) => /^[^\s:=]+\s*=/.test(l)).length;
	const yamlLike = lines.filter((l) => /^\s*(?:- |[^\s=]+:(?:\s|$))/.test(l)).length;
	return propLike > yamlLike ? 'properties' : 'yaml';
}

export function parseAny(text: string, fmt: Format): ParseResult {
	if (fmt === 'properties') return parseProperties(text);
	if (fmt === 'env') return parseEnv(text);
	if (fmt === 'toml') return parseTomlConfig(text);
	return parseYaml(text); // JSON은 YAML의 부분집합
}

// ── TOML (toml.ts) ──

/** TOML → 평탄한 키. 점·대괄호가 든 키는 Spring 처럼 [키] 로 */
export function parseTomlConfig(text: string): ParseResult {
	let root;
	try {
		root = parseToml(text);
	} catch (e) {
		if (e instanceof TomlError) throw new ConfigError(e.message.replace(/^\d+줄 \d+칸: /, '') + ` (${e.col}칸)`, e.line);
		throw e;
	}
	const entries: Entry[] = [];
	const warnings: string[] = [];
	const walk = (v: TomlValue, key: string) => {
		if (Array.isArray(v)) {
			if (!v.length) entries.push({ key, value: '' });
			else v.forEach((x, i) => walk(x, `${key}[${i}]`));
		} else if (v && typeof v === 'object' && !('kind' in v && 'text' in v && Object.getPrototypeOf(v) !== null)) {
			for (const [k, x] of Object.entries(v)) walk(x, /[.[\]]/.test(k) || !k ? `${key}[${k}]` : key ? `${key}.${k}` : k);
		} else {
			const t = tagged(v) as { type: string; value: string };
			entries.push({ key, value: t.value, note: t.type === 'float' && /^[-+]?(inf|nan)$/.test(t.value) ? `${t.value} 는 Spring 이 숫자로 읽지 못합니다` : undefined });
		}
	};
	walk(root, '');
	return { docs: [{ entries }], warnings };
}

export function toToml(docs: ConfigDoc[]): { text: string; built: Built; notes: string[] } {
	const built = buildTrees(docs);
	const notes: string[] = [];
	if (docs.length > 1) notes.push('TOML 에는 문서 구분(---)이 없어 첫 번째 문서만 옮겼습니다');
	const r = stringifyToml(built.trees[0] ?? {});
	return { text: r.text, built, notes: [...notes, ...r.notes] };
}
