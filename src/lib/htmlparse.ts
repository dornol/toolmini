// 너그러운 HTML 파서 (브라우저·node 양쪽): 붙여 넣은 조각·페이지를 트리로. 브라우저 DOMParser 와 같은 결과를 목표로 하지는 않고,
// 변환(HTML → Markdown·OG 메타 읽기·SVG 줄이기)에 필요한 만큼만: 빈 요소, 저절로 닫히는 p·li·td·tr·option, 원문 그대로인 script·style·textarea·title,
// 주석·doctype·CDATA, 이름 있는·숫자 문자 참조.
export type Node = Elem | Text | Comment;
export type Elem = { type: 'el'; name: string; attrs: [string, string][]; kids: Node[]; parent?: Elem; selfClosed?: boolean };
export type Text = { type: 'text'; text: string };
export type Comment = { type: 'comment'; text: string };

export const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);
/** 이 태그가 열리면 앞의 것이 저절로 닫힌다 */
const CLOSES: Record<string, string[]> = {
	p: ['p'],
	li: ['li'],
	dt: ['dt', 'dd'],
	dd: ['dt', 'dd'],
	tr: ['tr', 'td', 'th'],
	td: ['td', 'th'],
	th: ['td', 'th'],
	thead: ['tbody', 'tfoot'],
	tbody: ['thead', 'tbody', 'tfoot'],
	tfoot: ['thead', 'tbody'],
	option: ['option'],
	optgroup: ['optgroup', 'option'],
	rt: ['rt', 'rp'],
	rp: ['rt', 'rp']
};
const BLOCK_CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);

/** HTML 에서 흔한 이름 있는 문자 참조 (나머지는 그대로 둔다) */
export const ENTITIES: Record<string, string> = {
	amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', sbquo: '‚', bdquo: '„',
	laquo: '«', raquo: '»', middot: '·', bull: '•', times: '×', divide: '÷', deg: '°', plusmn: '±', micro: 'µ', para: '¶', sect: '§', euro: '€', pound: '£', yen: '¥', cent: '¢', larr: '←', rarr: '→', uarr: '↑', darr: '↓',
	harr: '↔', lArr: '⇐', rArr: '⇒', hArr: '⇔', le: '≤', ge: '≥', ne: '≠', asymp: '≈', infin: '∞', minus: '−', frac12: '½', frac14: '¼', frac34: '¾', sup2: '²', sup3: '³', iexcl: '¡', iquest: '¿', shy: '­', zwj: '‍',
	zwnj: '‌', ensp: ' ', emsp: ' ', thinsp: ' ', dagger: '†', Dagger: '‡', permil: '‰', prime: '′', Prime: '″', check: '✓', hearts: '♥', star: '☆', starf: '★', AElig: 'Æ', aelig: 'æ', szlig: 'ß',
	eacute: 'é', Eacute: 'É', egrave: 'è', agrave: 'à', aacute: 'á', uuml: 'ü', ouml: 'ö', auml: 'ä', Uuml: 'Ü', Ouml: 'Ö', Auml: 'Ä', ntilde: 'ñ', ccedil: 'ç', oslash: 'ø', aring: 'å', alpha: 'α', beta: 'β', gamma: 'γ',
	delta: 'δ', pi: 'π', sigma: 'σ', omega: 'ω', lambda: 'λ', mu: 'μ', Delta: 'Δ', Omega: 'Ω', Sigma: 'Σ', colon: ':', comma: ',', period: '.', excl: '!', num: '#', dollar: '$', percnt: '%', lpar: '(', rpar: ')', ast: '*',
	plus: '+', sol: '/', bsol: '\\', semi: ';', equals: '=', quest: '?', commat: '@', lsqb: '[', rsqb: ']', lowbar: '_', grave: '`', lcub: '{', rcub: '}', verbar: '|', vert: '|', tilde: '˜', Hat: '^', NewLine: '\n', Tab: '\t'
};

export function decodeEntities(s: string): string {
	if (!s.includes('&')) return s;
	return s.replace(/&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[A-Za-z][A-Za-z0-9]{1,31});?/g, (m, e: string) => {
		if (e[0] === '#') {
			let n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			if (n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) n = 0xfffd;
			return String.fromCodePoint(n);
		}
		if (!m.endsWith(';') && !['amp', 'lt', 'gt', 'quot', 'nbsp', 'copy', 'reg'].includes(e)) return m;
		return ENTITIES[e] ?? m;
	});
}

export function parseHtml(html: string, opts: { xml?: boolean } = {}): Elem {
	const root: Elem = { type: 'el', name: '#root', attrs: [], kids: [] };
	let cur = root;
	const xml = !!opts.xml;
	const n = html.length;
	let i = 0;
	const pushText = (t: string) => {
		if (!t) return;
		const last = cur.kids[cur.kids.length - 1];
		if (last?.type === 'text') last.text += t;
		else cur.kids.push({ type: 'text', text: t });
	};
	const open = (name: string) => {
		for (let e: Elem | undefined = cur; e && e !== root; e = e.parent) if (e.name === name) return true;
		return false;
	};
	const closeTo = (name: string) => {
		for (let e: Elem | undefined = cur; e && e !== root; e = e.parent) {
			if (e.name === name) {
				cur = e.parent ?? root;
				return true;
			}
		}
		return false;
	};
	while (i < n) {
		const lt = html.indexOf('<', i);
		if (lt < 0) {
			pushText(decode(html.slice(i), xml));
			break;
		}
		if (lt > i) pushText(decode(html.slice(i, lt), xml));
		i = lt;
		if (html.startsWith('<!--', i)) {
			const end = html.indexOf('-->', i + 4);
			const stop = end < 0 ? n : end;
			cur.kids.push({ type: 'comment', text: html.slice(i + 4, stop) });
			i = end < 0 ? n : end + 3;
			continue;
		}
		if (html.startsWith('<![CDATA[', i)) {
			const end = html.indexOf(']]>', i);
			pushText(html.slice(i + 9, end < 0 ? n : end));
			i = end < 0 ? n : end + 3;
			continue;
		}
		if (html[i + 1] === '!' || html[i + 1] === '?') {
			const end = html.indexOf('>', i);
			// doctype·처리 지시(<?xml …?>)는 주석처럼 남겨 SVG 줄이기가 알 수 있게
			cur.kids.push({ type: 'comment', text: '\u0000' + html.slice(i + 1, end < 0 ? n : end) });
			i = end < 0 ? n : end + 1;
			continue;
		}
		const m = /^<\/?([A-Za-z][^\s/>]*)/.exec(html.slice(i, i + 200));
		if (!m) {
			pushText('<');
			i++;
			continue;
		}
		const closing = html[i + 1] === '/';
		const rawName = m[1];
		const name = xml ? rawName : rawName.toLowerCase();
		let j = i + m[0].length;
		// 속성
		const attrs: [string, string][] = [];
		let selfClosed = false;
		while (j < n) {
			while (j < n && /\s/.test(html[j])) j++;
			if (html[j] === '>') {
				j++;
				break;
			}
			if (html[j] === '/' && html[j + 1] === '>') {
				selfClosed = true;
				j += 2;
				break;
			}
			if (html[j] === '/') {
				j++;
				continue;
			}
			const am = /^[^\s=>/]+/.exec(html.slice(j, j + 500));
			if (!am) {
				j++;
				continue;
			}
			const an = xml ? am[0] : am[0].toLowerCase();
			j += am[0].length;
			while (j < n && /\s/.test(html[j])) j++;
			let av = '';
			if (html[j] === '=') {
				j++;
				while (j < n && /\s/.test(html[j])) j++;
				const q = html[j];
				if (q === '"' || q === "'") {
					const e = html.indexOf(q, j + 1);
					av = html.slice(j + 1, e < 0 ? n : e);
					j = e < 0 ? n : e + 1;
				} else {
					const vm = /^[^\s>]*/.exec(html.slice(j))!;
					av = vm[0];
					j += av.length;
				}
			}
			if (!attrs.some((a) => a[0] === an)) attrs.push([an, decode(av, xml)]);
		}
		i = j;
		if (closing) {
			if (!xml && name === 'p' && !open('p')) {
				// </p> 만 있으면 빈 p
				cur.kids.push({ type: 'el', name: 'p', attrs: [], kids: [], parent: cur });
			} else if (!xml && name === 'br') {
				cur.kids.push({ type: 'el', name: 'br', attrs: [], kids: [], parent: cur });
			} else closeTo(name);
			continue;
		}
		if (!xml) {
			const auto = CLOSES[name];
			if (auto) {
				// 바로 위가 그 태그(또는 그 안)면 닫는다. 표·목록 경계는 넘지 않는다
				// tr 이면 열린 td 와 tr 을 함께 닫는다 (이어진 것 중 가장 바깥까지)
				let hit: Elem | undefined;
				for (let e: Elem | undefined = cur; e && e !== root; e = e.parent) {
					if (auto.includes(e.name)) hit = e;
					else if (hit || ['ul', 'ol', 'table', 'dl', 'select', 'div', 'blockquote', 'section', 'article', 'td', 'th', 'li', 'tr'].includes(e.name)) break;
				}
				if (hit) cur = hit.parent ?? root;
			}
			if (BLOCK_CLOSES_P.has(name)) {
				for (let e: Elem | undefined = cur; e && e !== root; e = e.parent) {
					if (e.name === 'p') {
						cur = e.parent ?? root;
						break;
					}
					if (!['span', 'a', 'em', 'strong', 'b', 'i', 'code', 'u', 's', 'small', 'font'].includes(e.name)) break;
				}
			}
		}
		const el: Elem = { type: 'el', name, attrs, kids: [], parent: cur, selfClosed };
		cur.kids.push(el);
		if ((!xml && VOID.has(name)) || selfClosed) continue;
		if (!xml && RAW.has(name)) {
			const re = new RegExp(`</${name}\\s*>`, 'i');
			const rest = html.slice(i);
			const mm = re.exec(rest);
			const body = mm ? rest.slice(0, mm.index) : rest;
			if (body) el.kids.push({ type: 'text', text: name === 'textarea' || name === 'title' ? decodeEntities(body) : body });
			i += mm ? mm.index + mm[0].length : rest.length;
			continue;
		}
		cur = el;
	}
	// 부모 연결 (위에서 다 했지만 자식으로 옮긴 것 없음)
	return root;
}

function decode(s: string, xml: boolean): string {
	return xml ? s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m) => decodeEntities(m)) : decodeEntities(s);
}

export const attr = (e: Elem, name: string): string | undefined => e.attrs.find((a) => a[0] === name)?.[1];
export const elems = (e: Elem): Elem[] => e.kids.filter((k): k is Elem => k.type === 'el');
export function* walk(e: Elem): Generator<Elem> {
	for (const k of e.kids)
		if (k.type === 'el') {
			yield k;
			yield* walk(k);
		}
}
export const textOf = (e: Node): string => (e.type === 'text' ? e.text : e.type === 'el' ? e.kids.map(textOf).join('') : '');

const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 다시 HTML 로 (xml: 빈 요소를 <x/> 로) */
export function serialize(e: Node, opts: { xml?: boolean } = {}): string {
	if (e.type === 'text') return e.text.length && e.text !== undefined ? escText(e.text) : '';
	if (e.type === 'comment') return e.text.startsWith('\u0000') ? `<${e.text.slice(1)}>` : `<!--${e.text}-->`;
	if (e.name === '#root') return e.kids.map((k) => serialize(k, opts)).join('');
	const a = e.attrs.map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('');
	if (opts.xml ? !e.kids.length : VOID.has(e.name)) return `<${e.name}${a}${opts.xml ? '/' : ''}>`;
	const inner = RAW.has(e.name) && !opts.xml ? e.kids.map((k) => (k.type === 'text' ? k.text : '')).join('') : e.kids.map((k) => serialize(k, opts)).join('');
	return `<${e.name}${a}>${inner}</${e.name}>`;
}
