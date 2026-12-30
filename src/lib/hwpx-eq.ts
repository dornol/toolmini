/**
 * HWPX 수식 채우기: unhwp(0.29 까지)는 HWPX 의 수식(<hp:equation><hp:script>)을 버린다.
 * zip 안 Contents/section*.xml 을 직접 읽어, 수식이 든 문단을 unhwp 결과에서 글로 찾아 그 자리에 Equation 을 넣는다.
 * 문단 순서는 unhwp 와 XML 이 1:1 로 맞지 않아서(표·글상자 앞뒤로 문단을 나눈다) 위치가 아니라 글로 맞춘다:
 * 문서 순서로 앞에서부터, 글(공백 빼고)이 같은 문단. 못 찾으면 그 수식은 넣지 않는다.
 */
import { isZip, listEntries, readText } from './zip.js';
import { parseXml, els, find, type El } from './xml.js';
import { jsonText, type Parsed, type Paragraph, type Inline, type HwpJson } from './hwp.js';
import { jsonMarkdown } from './docx.js';

type Piece = { text: string } | { script: string };

/** 문단 하나의 글과 수식 (안에 든 표·글상자 문단은 건너뛴다: 그 문단은 따로 센다) */
function pieces(p: El): Piece[] {
	const out: Piece[] = [];
	const walk = (e: El) => {
		for (const k of e.kids) {
			if (typeof k === 'string') continue;
			if (k.name === 'hp:t') out.push({ text: k.kids.map((x) => (typeof x === 'string' ? x : x.name === 'hp:tab' ? '\t' : x.name === 'hp:lineBreak' ? '\n' : '')).join('') });
			else if (k.name === 'hp:equation') {
				const s = find(k, 'hp:script');
				if (s) out.push({ script: s.kids.filter((x): x is string => typeof x === 'string').join('').trim() });
			} else if (k.name === 'hp:run' || k.name === 'hp:ctrl') walk(k);
		}
	};
	walk(p);
	return out;
}

/** 문서 순서로 모든 문단 (표 칸·글상자 안 문단도) */
function xmlParagraphs(e: El, out: El[] = []): El[] {
	for (const k of els(e)) {
		if (k.name === 'hp:p') out.push(k);
		xmlParagraphs(k, out);
	}
	return out;
}

function jsonParagraphs(j: HwpJson): Paragraph[] {
	const out: Paragraph[] = [];
	for (const s of j.sections)
		for (const b of s.content) {
			if ('Paragraph' in b) out.push(b.Paragraph);
			else for (const r of b.Table.rows) for (const c of r.cells) out.push(...c.content);
		}
	return out;
}

const plain = (s: string) => s.replace(/\s+/g, '');
const inlineText = (c: Inline) => (typeof c === 'object' && 'Text' in c ? c.Text.text : typeof c === 'object' && 'Link' in c ? c.Link.text : '');

/**
 * p 의 글 at 번째 글자 자리에 수식을 끼운다. Text 는 그 자리에서 둘로 나눈다.
 * raw 면 공백까지 세고(글이 XML 과 똑같을 때), 아니면 공백을 빼고 센다
 */
function insertAt(p: Paragraph, at: number, eq: Inline, raw: boolean): void {
	const len = (t: string) => (raw ? [...t].length : plain(t).length);
	let seen = 0;
	for (let i = 0; i < p.content.length; i++) {
		const c = p.content[i];
		if (at <= seen) {
			p.content.splice(i, 0, eq);
			return;
		}
		const t = inlineText(c);
		const n = len(t);
		if (at < seen + n && typeof c === 'object' && 'Text' in c) {
			let k = 0;
			let cut = 0;
			for (const ch of t) {
				if (k === at - seen && (raw || !/\s/.test(ch))) break;
				cut += ch.length;
				if (raw || !/\s/.test(ch)) k++;
			}
			p.content.splice(i, 1, { Text: { ...c.Text, text: t.slice(0, cut) } }, eq, { Text: { ...c.Text, text: t.slice(cut) } });
			return;
		}
		seen += n;
	}
	p.content.push(eq);
}

/** HWPX 면 수식을 채운 결과를, 아니면 그대로. 넣은 수식 수도 돌려준다 */
export async function fillHwpxEquations(bytes: Uint8Array, parsed: Parsed): Promise<{ parsed: Parsed; added: number }> {
	if (!isZip(bytes)) return { parsed, added: 0 };
	const sections = listEntries(bytes)
		.filter((e) => /^Contents\/section\d+\.xml$/i.test(e.name))
		.sort((a, b) => +a.name.replace(/\D/g, '') - +b.name.replace(/\D/g, ''));
	if (!sections.length) return { parsed, added: 0 };
	const xml: El[] = [];
	for (const e of sections) xml.push(...xmlParagraphs(parseXml(await readText(bytes, e))));
	if (!xml.some((p) => pieces(p).some((x) => 'script' in x))) return { parsed, added: 0 };

	const json: HwpJson = structuredClone(parsed.json);
	const jps = jsonParagraphs(json);
	let from = 0;
	let added = 0;
	for (const p of xml) {
		const ps = pieces(p);
		if (!ps.some((x) => 'script' in x)) continue;
		const text = plain(ps.map((x) => ('text' in x ? x.text : '')).join(''));
		// 이미 수식이 든 문단(unhwp 가 읽은 것)은 건드리지 않는다
		const i = jps.findIndex((q, k) => k >= from && plain(q.content.map(inlineText).join('')) === text && !q.content.some((c) => typeof c === 'object' && 'Equation' in c));
		if (i < 0) continue;
		from = i + 1;
		// 글이 XML 과 똑같으면 공백까지 세어 자리를 정한다 (unhwp 가 수식 앞뒤 글을 한 덩이로 합쳐도 공백이 제자리에)
		const raw = jps[i].content.map(inlineText).join('') === ps.map((x) => ('text' in x ? x.text : '')).join('');
		let at = 0;
		const eqs: { at: number; script: string }[] = [];
		for (const x of ps) {
			if ('text' in x) at += raw ? [...x.text].length : plain(x.text).length;
			else eqs.push({ at, script: x.script });
		}
		// 뒤에서부터 끼워야 앞 수식의 자리가 그대로다
		for (const e of eqs.reverse()) insertAt(jps[i], e.at, { Equation: { script: e.script, latex: null } }, raw);
		added += eqs.length;
	}
	if (!added) return { parsed, added: 0 };
	// 텍스트·Markdown 도 다시 (unhwp 의 Markdown 은 바뀐 JSON 으로 다시 만들 수 없어 워드 꺼내기의 것으로: 목록은 list_style 있는 문단만)
	type HwpStyle = Paragraph['style'] & { list_style?: unknown };
	const forMd: HwpJson = {
		...json,
		sections: json.sections.map((s) => ({
			...s,
			content: s.content.map((b) => ('Paragraph' in b ? { Paragraph: { ...b.Paragraph, style: { heading_level: b.Paragraph.style?.heading_level || undefined, indent_level: (b.Paragraph.style as HwpStyle)?.list_style ? b.Paragraph.style?.indent_level : undefined } } } : b))
		}))
	};
	return { parsed: { ...parsed, json, text: jsonText(json), markdown: jsonMarkdown(forMd) }, added };
}
