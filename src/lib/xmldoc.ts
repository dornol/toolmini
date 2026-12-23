// XML 읽기·정렬·압축, XML ↔ JSON. 브라우저 DOMParser 에 기대지 않는 작은 파서라 줄·칸 위치를 알려 주고 node 에서도 시험한다.
// 잘 짜였는지(well-formed) 판정은 libxml2(xmllint)와, XML ↔ JSON 은 Python xmltodict 의 규칙(@속성·#text·되풀이는 배열)과 맞춘다 (tests/fixtures/xml)
// DTD 로 정의한 엔티티는 풀지 않고 그대로 둔다(외부 파일을 읽지 않음: XXE 걱정 없음)

export type Attr = { name: string; value: string };
export type XNode =
	| { type: 'element'; name: string; attrs: Attr[]; children: XNode[]; line: number; col: number; selfClosing: boolean }
	| { type: 'text'; value: string }
	| { type: 'cdata'; value: string }
	| { type: 'comment'; value: string }
	| { type: 'pi'; target: string; data: string };
export type XmlDoc = {
	/** <?xml version="1.0" encoding="UTF-8"?> 의 속성 (없으면 null) */
	decl: { version: string; encoding?: string; standalone?: string } | null;
	doctype: string | null;
	/** 뿌리 요소 앞뒤의 주석·PI (공백은 버림) */
	before: XNode[];
	/** before 가운데 DOCTYPE 앞에 온 것의 수 */
	beforeDoctype: number;
	root: Extract<XNode, { type: 'element' }>;
	after: XNode[];
	/** DTD 엔티티처럼 풀지 않고 둔 것, 알려 줄 것 */
	notes: string[];
	stats: { elements: number; attributes: number; depth: number; namespaces: string[] };
};

export class XmlError extends Error {
	constructor(
		message: string,
		public line: number,
		public col: number
	) {
		super(`${line}줄 ${col}칸: ${message}`);
	}
}

const NAME_START = /[A-Za-z_:À-ÖØ-öø-˿Ͱ-ͽͿ-῿‌-‍⁰-↏Ⰰ-⿯、-퟿豈-﷏ﷰ-�]/;
const NAME_CHAR = /[A-Za-z0-9_:.\-·À-ÖØ-öø-ͽͿ-῿‌-‍‿⁀⁰-↏Ⰰ-⿯、-퟿豈-﷏ﷰ-�]/;
const PREDEF: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** 풀지 않은 엔티티 &name; 을 글 안에 표시하는 자리 (사용 영역 문자) */
const ENT_OPEN = '';
const ENT_CLOSE = '';

/** XML 1.0 에 쓸 수 있는 문자 */
function legalChar(c: number): boolean {
	return c === 0x9 || c === 0xa || c === 0xd || (c >= 0x20 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0xfffd) || (c >= 0x10000 && c <= 0x10ffff);
}

/** 호출 스택을 넘기 전에 멈춘다 (JSON 의 1000단계와 같게) */
export const MAX_XML_DEPTH = 1000;

export function parseXml(input: string): XmlDoc {
	// XML 은 줄 끝을 \n 하나로 읽는다
	const s = input.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
	let i = 0;
	const notes = new Set<string>();
	const entities = new Set<string>();
	const lineStarts = [0];
	for (let k = 0; k < s.length; k++) if (s[k] === '\n') lineStarts.push(k + 1);
	const pos = (at: number) => {
		let lo = 0;
		let hi = lineStarts.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (lineStarts[mid] <= at) lo = mid;
			else hi = mid - 1;
		}
		return { line: lo + 1, col: at - lineStarts[lo] + 1 };
	};
	const fail = (msg: string, at = i): never => {
		const p = pos(Math.min(at, s.length));
		throw new XmlError(msg, p.line, p.col);
	};
	for (let k = 0; k < s.length; k++) {
		const c = s.codePointAt(k)!;
		if (!legalChar(c)) fail(`XML 에 쓸 수 없는 문자 U+${c.toString(16).toUpperCase().padStart(4, '0')}`, k);
		if (c > 0xffff) k++;
	}
	const startsWith = (t: string) => s.startsWith(t, i);
	const skipWs = () => {
		while (i < s.length && /[ \t\n]/.test(s[i])) i++;
	};
	const readName = (what: string) => {
		const st = i;
		if (!NAME_START.test(s[i] ?? '')) fail(`${what} 이름이 와야 할 자리에 ${s[i] === undefined ? '끝' : JSON.stringify(s[i])}`);
		i++;
		while (i < s.length && NAME_CHAR.test(s[i])) i++;
		return s.slice(st, i);
	};
	/** &…; 풀기. 속성 값이면 <, 그 밖의 공백 문자는 공백으로 */
	const decode = (raw: string, at: number, attr: boolean) => {
		let out = '';
		for (let k = 0; k < raw.length; k++) {
			const c = raw[k];
			if (c === '<') fail('속성 값 안에 < 는 &lt; 로 써야 합니다', at + k);
			if (c === '&') {
				const m = /^&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z_:][\w.:-]*);/.exec(raw.slice(k));
				if (!m) fail('& 는 &amp; 로 쓰거나 &이름; · &#숫자; 꼴이어야 합니다', at + k);
				const ref = m![1];
				if (ref[0] === '#') {
					const cp = ref[1] === 'x' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
					if (!legalChar(cp)) fail(`문자 참조 &${ref}; 는 XML 에 쓸 수 없는 문자`, at + k);
					out += String.fromCodePoint(cp);
				} else if (ref in PREDEF) out += PREDEF[ref];
				else if (entities.has(ref)) {
					out += ENT_OPEN + ref + ENT_CLOSE;
					notes.add(`DTD 에서 정의한 엔티티 &${ref}; 는 풀지 않고 그대로 둡니다`);
				} else fail(`정의하지 않은 엔티티 &${ref};`, at + k);
				k += m![0].length - 1;
			} else if (attr && (c === '\n' || c === '\t')) out += ' ';
			else out += c;
		}
		return out;
	};
	const readUntil = (end: string, what: string) => {
		const e = s.indexOf(end, i);
		if (e < 0) fail(`${what} 이 끝나지 않았습니다 (${end} 없음)`);
		const v = s.slice(i, e);
		i = e + end.length;
		return v;
	};
	const readComment = (): XNode => {
		const st = i;
		i += 4;
		const v = readUntil('-->', '주석');
		if (v.includes('--')) fail('주석 안에 -- 를 쓸 수 없습니다', st + 4 + v.indexOf('--'));
		if (v.endsWith('-')) fail('주석은 ---> 로 끝날 수 없습니다', i - 4);
		return { type: 'comment', value: v };
	};
	const readPi = (): XNode => {
		i += 2;
		const target = readName('처리 명령');
		if (/^xml$/i.test(target)) fail('<?xml ...?> 선언은 문서 맨 앞에만 올 수 있습니다', i - 3);
		const data = readUntil('?>', '처리 명령').replace(/^[ \t\n]+/, '');
		return { type: 'pi', target, data };
	};
	const misc = (into: XNode[]) => {
		for (;;) {
			skipWs();
			if (startsWith('<!--')) into.push(readComment());
			else if (startsWith('<?')) into.push(readPi());
			else return;
		}
	};

	// 선언
	let decl: XmlDoc['decl'] = null;
	if (/^<\?xml[ \t\n]/.test(s)) {
		i = 5;
		const body = readUntil('?>', 'XML 선언');
		const attrs = Object.fromEntries([...body.matchAll(/([a-z]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], m[2] ?? m[3]]));
		if (!attrs.version) fail('XML 선언에 version 이 없습니다', 0);
		if (!/^1\.\d+$/.test(attrs.version)) fail(`지원하지 않는 XML 버전 ${attrs.version}`, 0);
		decl = { version: attrs.version, ...(attrs.encoding ? { encoding: attrs.encoding } : {}), ...(attrs.standalone ? { standalone: attrs.standalone } : {}) };
	} else if (/^\s+<\?xml[ \t\n]/.test(s)) fail('<?xml ...?> 선언 앞에 아무것도 (공백도) 올 수 없습니다', s.indexOf('<?xml'));
	const before: XNode[] = [];
	misc(before);
	let doctype: string | null = null;
	let beforeDoctype = before.length;
	if (startsWith('<!DOCTYPE')) {
		beforeDoctype = before.length;
		const st = i;
		// 내부 부분집합 [ ... ] 안의 > 는 건너뛴다
		let depth = 0;
		let q = '';
		for (; i < s.length; i++) {
			const c = s[i];
			if (q) {
				if (c === q) q = '';
			} else if (c === '"' || c === "'") q = c;
			else if (c === '[') depth++;
			else if (c === ']') depth--;
			else if (c === '>' && depth === 0) break;
		}
		if (i >= s.length) fail('<!DOCTYPE 이 끝나지 않았습니다', st);
		i++;
		doctype = s.slice(st, i);
		for (const m of doctype.matchAll(/<!ENTITY\s+(?!%)([A-Za-z_:][\w.:-]*)/g)) entities.add(m[1]);
		if (/<!ENTITY\s[^>]*\b(SYSTEM|PUBLIC)\b/.test(doctype)) notes.add('바깥 파일을 가리키는 엔티티(SYSTEM·PUBLIC)는 읽지 않습니다 (XXE 공격에 쓰이는 꼴입니다)');
		misc(before);
	}
	if (!startsWith('<')) fail(i >= s.length ? '뿌리 요소가 없습니다' : '뿌리 요소 밖에 글이 있습니다');

	let elements = 0;
	let attributes = 0;
	let maxDepth = 0;
	const nss = new Set<string>();
	type El = Extract<XNode, { type: 'element' }>;
	const readElement = (depth: number): El => {
		const at = i;
		const p = pos(at);
		i++;
		const name = readName('요소');
		const attrs: Attr[] = [];
		elements++;
		maxDepth = Math.max(maxDepth, depth);
		if (depth > MAX_XML_DEPTH) fail(`요소 중첩이 너무 깊습니다 (${MAX_XML_DEPTH}단계 넘음 — libxml2 는 기본 256, XML_PARSE_HUGE 로 2048 에서 멈춤)`, at);
		for (;;) {
			const hadWs = /[ \t\n]/.test(s[i] ?? '');
			skipWs();
			if (startsWith('/>') || s[i] === '>') break;
			if (i >= s.length) fail(`<${name}> 시작 태그가 끝나지 않았습니다`, at);
			if (!hadWs) fail('속성 앞에는 공백이 있어야 합니다');
			const aAt = i;
			const an = readName('속성');
			skipWs();
			if (s[i] !== '=') fail(`속성 ${an} 뒤에 = 이 없습니다`);
			i++;
			skipWs();
			const qc = s[i];
			if (qc !== '"' && qc !== "'") fail(`속성 ${an} 의 값은 따옴표로 감싸야 합니다`);
			i++;
			const vs = i;
			const ve = s.indexOf(qc, i);
			if (ve < 0) fail(`속성 ${an} 의 값이 끝나지 않았습니다`, vs - 1);
			const value = decode(s.slice(vs, ve), vs, true);
			i = ve + 1;
			if (attrs.some((a) => a.name === an)) fail(`속성 ${an} 이 두 번 있습니다`, aAt);
			attrs.push({ name: an, value });
			attributes++;
			if (an === 'xmlns' || an.startsWith('xmlns:')) nss.add(value);
		}
		if (startsWith('/>')) {
			i += 2;
			return { type: 'element', name, attrs, children: [], line: p.line, col: p.col, selfClosing: true };
		}
		i++;
		const children: XNode[] = [];
		for (;;) {
			if (i >= s.length) fail(`<${name}> 의 닫는 태그 </${name}> 가 없습니다`, at);
			if (startsWith('</')) {
				const cAt = i;
				i += 2;
				const cn = readName('닫는 태그');
				skipWs();
				if (s[i] !== '>') fail(`닫는 태그 </${cn} 가 > 로 끝나지 않았습니다`);
				i++;
				if (cn !== name) fail(`닫는 태그 </${cn}> 가 여는 태그 <${name}>(${p.line}줄)와 맞지 않습니다`, cAt);
				return { type: 'element', name, attrs, children, line: p.line, col: p.col, selfClosing: false };
			}
			if (startsWith('<!--')) children.push(readComment());
			else if (startsWith('<![CDATA[')) {
				i += 9;
				children.push({ type: 'cdata', value: readUntil(']]>', 'CDATA') });
			} else if (startsWith('<?')) children.push(readPi());
			else if (startsWith('<!')) fail('요소 안에 <! 로 시작하는 것은 주석·CDATA 만 올 수 있습니다');
			else if (s[i] === '<') children.push(readElement(depth + 1));
			else {
				const st = i;
				const e = s.indexOf('<', i);
				i = e < 0 ? s.length : e;
				const raw = s.slice(st, i);
				const bad = raw.indexOf(']]>');
				if (bad >= 0) fail('글 안에 ]]> 는 ]]&gt; 로 써야 합니다', st + bad);
				const v = decode(raw, st, false);
				const last = children.at(-1);
				if (last?.type === 'text') last.value += v;
				else children.push({ type: 'text', value: v });
			}
		}
	};
	const root = readElement(1);
	if (maxDepth > 256) notes.add(`요소가 ${maxDepth}단계로 중첩되어 libxml2(xmllint·lxml·PHP) 기본 한도 256단계를 넘습니다 — 그쪽에서는 Excessive depth 오류 (XML_PARSE_HUGE·huge_tree 로 2048 까지)`);
	const after: XNode[] = [];
	misc(after);
	if (i < s.length) fail(startsWith('<') && !startsWith('<!') && !startsWith('<?') ? '뿌리 요소는 하나여야 합니다' : '뿌리 요소 뒤에 글이 있습니다');
	return { decl, doctype, before, beforeDoctype, root, after, notes: [...notes], stats: { elements, attributes, depth: maxDepth, namespaces: [...nss] } };
}

// ── 쓰기 ──
const restoreEnt = (t: string) => t.replace(/([^]*)/g, '&$1;');
export const escText = (t: string) => restoreEnt(t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;'));
export const escAttr = (t: string) => restoreEnt(t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;').replace(/\t/g, '&#9;'));
const openTag = (e: Extract<XNode, { type: 'element' }>) => `<${e.name}${e.attrs.map((a) => ` ${a.name}="${escAttr(a.value)}"`).join('')}`;
const isBlank = (n: XNode) => n.type === 'text' && !/[^ \t\n]/.test(n.value);

export type WriteOptions = {
	/** 들여쓰기 (빈 문자열이면 한 줄로 압축) */
	indent: string;
	/** 압축할 때 주석을 뺀다 */
	dropComments?: boolean;
	/** 빈 요소를 <a/> 로 (아니면 <a></a>) */
	selfClose?: boolean;
};

function writeNode(n: XNode, o: WriteOptions, depth: number, out: string[], pretty: boolean) {
	const pad = pretty ? o.indent.repeat(depth) : '';
	const nl = pretty ? '\n' : '';
	switch (n.type) {
		case 'text':
			out.push(escText(n.value));
			return;
		case 'cdata':
			out.push(`<![CDATA[${n.value}]]>`);
			return;
		case 'comment':
			if (!o.dropComments) out.push(`${pad}<!--${n.value}-->${nl}`);
			return;
		case 'pi':
			out.push(`${pad}<?${n.target}${n.data ? ' ' + n.data : ''}?>${nl}`);
			return;
	}
	const kids = n.children.filter((c) => !(o.dropComments && c.type === 'comment'));
	// 글이 섞인 요소(혼합 내용)는 공백이 뜻을 가지므로 안을 그대로 쓴다 (xmllint --format 과 같음)
	// 공백만 든 잎 요소(<c>  </c>)도 libxml2 처럼 그 공백을 둔다
	const mixed = kids.some((c) => (c.type === 'text' && !isBlank(c)) || c.type === 'cdata') || (kids.length > 0 && kids.every((c) => c.type === 'text'));
	const content = mixed ? kids : kids.filter((c) => !isBlank(c));
	if (!content.length) {
		out.push(`${pad}${openTag(n)}${o.selfClose === false ? `></${n.name}>` : '/>'}${nl}`);
		return;
	}
	if (mixed || !pretty) {
		out.push(`${pad}${openTag(n)}>`);
		const inner: string[] = [];
		for (const c of content) writeNode(c, o, 0, inner, false);
		out.push(inner.join(''), `</${n.name}>${nl}`);
		return;
	}
	out.push(`${pad}${openTag(n)}>${nl}`);
	for (const c of content) writeNode(c, o, depth + 1, out, true);
	out.push(`${pad}</${n.name}>${nl}`);
}

export function writeXml(doc: XmlDoc, o: WriteOptions): string {
	const pretty = o.indent !== '';
	const out: string[] = [];
	const nl = pretty ? '\n' : '';
	if (doc.decl) out.push(`<?xml version="${doc.decl.version}"${doc.decl.encoding ? ` encoding="${doc.decl.encoding}"` : ''}${doc.decl.standalone ? ` standalone="${doc.decl.standalone}"` : ''}?>${pretty ? '\n' : ''}`);
	const misc = (ns: XNode[]) => ns.forEach((n) => writeNode(n, o, 0, out, pretty));
	misc(doc.before.slice(0, doc.beforeDoctype));
	if (doc.doctype) out.push(doc.doctype + nl);
	misc(doc.before.slice(doc.beforeDoctype));
	writeNode(doc.root, o, 0, out, pretty);
	misc(doc.after);
	const s = out.join('');
	return pretty ? s.replace(/\n?$/, '\n') : s;
}

export const formatXml = (src: string, indent = '  ', selfClose = true) => writeXml(parseXml(src), { indent, selfClose });
export const minifyXml = (src: string, dropComments = false) => writeXml(parseXml(src), { indent: '', dropComments });

// ── XML ↔ JSON (xmltodict 규칙) ──
export type JsonValue = null | string | number | boolean | JsonValue[] | { [k: string]: JsonValue };

/** xmltodict.parse 와 같은 모양: 속성은 "@이름", 글은 자식·속성이 있으면 "#text", 같은 이름이 되풀이되면 배열, 빈 요소는 null.
 *  글은 앞뒤 공백을 지우고(strip_whitespace), 주석·PI 는 버린다 */
export function xmlToJson(src: string | XmlDoc): { [k: string]: JsonValue } {
	const doc = typeof src === 'string' ? parseXml(src) : src;
	const conv = (e: Extract<XNode, { type: 'element' }>): JsonValue => {
		const o: { [k: string]: JsonValue } = {};
		for (const a of e.attrs) o['@' + a.name] = restoreEnt(a.value);
		let text = '';
		for (const c of e.children) {
			if (c.type === 'element') {
				const v = conv(c);
				if (c.name in o) {
					const cur = o[c.name];
					o[c.name] = Array.isArray(cur) && arrays.has(cur) ? (cur.push(v), cur) : mark([cur, v]);
				} else o[c.name] = v;
			} else if (c.type === 'text' || c.type === 'cdata') text += c.value;
		}
		text = restoreEnt(text).trim();
		const keys = Object.keys(o);
		if (!keys.length) return text || null;
		if (text) o['#text'] = text;
		return o;
	};
	const arrays = new WeakSet<JsonValue[]>();
	const mark = (a: JsonValue[]) => (arrays.add(a), a);
	return { [doc.root.name]: conv(doc.root) };
}

export class JsonXmlError extends Error {}

/** xmltodict.unparse 와 같은 규칙으로 JSON → XML (빈 요소도 <a></a>, 글(#text)은 자식 요소 뒤). 뿌리 키는 하나여야 한다 */
export function jsonToXml(value: unknown, indent = '  ', decl = true): string {
	if (!value || typeof value !== 'object' || Array.isArray(value)) throw new JsonXmlError('JSON 맨 바깥은 {"뿌리이름": …} 꼴의 객체여야 합니다');
	const keys = Object.keys(value);
	if (keys.length !== 1) throw new JsonXmlError(`XML 은 뿌리 요소가 하나라 맨 바깥 객체의 키도 하나여야 합니다 (지금 ${keys.length}개${keys.length ? ': ' + keys.slice(0, 5).join(', ') : ''})`);
	const root = (value as Record<string, unknown>)[keys[0]];
	if (Array.isArray(root)) throw new JsonXmlError(`뿌리 "${keys[0]}" 의 값이 배열이면 뿌리 요소가 여럿이 됩니다`);
	const pretty = indent !== '';
	const out: string[] = [];
	if (decl) out.push('<?xml version="1.0" encoding="utf-8"?>\n');
	const checkName = (n: string) => {
		if (!NAME_START.test(n[0] ?? '') || ![...n.slice(1)].every((c) => NAME_CHAR.test(c))) throw new JsonXmlError(`"${n}" 는 XML 요소·속성 이름으로 쓸 수 없습니다`);
	};
	const scalar = (v: unknown) => (v === true ? 'true' : v === false ? 'false' : String(v));
	const emit = (name: string, v: unknown, depth: number) => {
		if (Array.isArray(v)) return v.forEach((x) => emit(name, x, depth));
		checkName(name);
		const o: Record<string, unknown> = v === null || v === undefined ? {} : typeof v === 'object' ? (v as Record<string, unknown>) : { '#text': scalar(v) };
		const attrs = Object.keys(o).filter((k) => k.startsWith('@'));
		const kids = Object.keys(o).filter((k) => !k.startsWith('@') && k !== '#text');
		let open = `<${name}`;
		for (const k of attrs) {
			checkName(k.slice(1));
			if (o[k] !== null && typeof o[k] === 'object') throw new JsonXmlError(`속성 ${k} 의 값은 글·숫자여야 합니다`);
			open += ` ${k.slice(1)}="${escAttr(scalar(o[k] ?? ''))}"`;
		}
		if (pretty && depth) out.push(indent.repeat(depth));
		out.push(open + '>');
		if (pretty && kids.length) out.push('\n');
		for (const k of kids) emit(k, o[k], depth + 1);
		if (o['#text'] !== undefined && o['#text'] !== null) out.push(escText(scalar(o['#text'])));
		if (pretty && kids.length) out.push(indent.repeat(depth));
		out.push(`</${name}>`);
		if (pretty && depth) out.push('\n');
	};
	emit(keys[0], root, 0);
	return out.join('');
}

/** 붙여 넣은 글이 XML 같은지 (홈 화면 추천용): < 로 시작해 > 로 끝나고 실제로 읽힌다 */
export function looksLikeXml(s: string): boolean {
	const t = s.replace(/^\uFEFF/, '').trim();
	if (!t.startsWith('<') || !t.endsWith('>') || t.length > 5_000_000) return false;
	try {
		parseXml(t);
		return true;
	} catch {
		return false;
	}
}

// ── XPath (브라우저의 document.evaluate: XPath 1.0) ──
export type XPathResult = { kind: 'nodes'; items: { type: string; text: string; xml: string }[] } | { kind: 'string' | 'number' | 'boolean'; value: string };

/** 문서에 선언된 접두사 → 네임스페이스. 기본 네임스페이스(xmlns="…")는 XPath 에서 접두사 없이 고를 수 없어 defaultPrefix 로 묶는다 */
export function namespacesOf(doc: XmlDoc, defaultPrefix = 'd'): Record<string, string> {
	const m: Record<string, string> = {};
	const walk = (e: Extract<XNode, { type: 'element' }>) => {
		for (const a of e.attrs) {
			if (a.name.startsWith('xmlns:')) m[a.name.slice(6)] ??= a.value;
			else if (a.name === 'xmlns' && a.value) m[defaultPrefix] ??= a.value;
		}
		e.children.forEach((c) => c.type === 'element' && walk(c));
	};
	walk(doc.root);
	return m;
}

/** dom: 브라우저 Document (DOMParser 로 읽은 것) */
export function evalXPath(dom: Document, expr: string, ns: Record<string, string>): XPathResult {
	const r = dom.evaluate(expr, dom, (p) => (p ? (ns[p] ?? null) : null), 0 /* ANY_TYPE */, null);
	switch (r.resultType) {
		case 1:
			return { kind: 'number', value: String(r.numberValue) };
		case 2:
			return { kind: 'string', value: r.stringValue };
		case 3:
			return { kind: 'boolean', value: String(r.booleanValue) };
	}
	const items: { type: string; text: string; xml: string }[] = [];
	const ser = new XMLSerializer();
	for (let n = r.iterateNext(); n; n = r.iterateNext()) {
		const type = n.nodeType === 1 ? 'element' : n.nodeType === 2 ? 'attribute' : n.nodeType === 3 || n.nodeType === 4 ? 'text' : n.nodeType === 8 ? 'comment' : n.nodeType === 7 ? 'pi' : 'other';
		const attr = n.nodeType === 2 ? (n as unknown as Attr) : null;
		const text = attr ? attr.value : (n.textContent ?? '');
		items.push({ type, text, xml: attr ? `${attr.name}="${escAttr(attr.value)}"` : ser.serializeToString(n) });
	}
	return { kind: 'nodes', items };
}
