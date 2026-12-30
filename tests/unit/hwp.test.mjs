// hwp.ts: 표 격자·CSV·Markdown 표·글자 꺼내기 + unhwp(wasm)로 시험 문서 읽기 (hwplib·hwpxlib 시험 파일, 직접 만든 HWPX)
import { it, beforeAll } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as H from '../../src/lib/hwp.ts';
import { fillHwpxEquations } from '../../src/lib/hwpx-eq.ts';
import { listEntries, readEntry, readText, writeZip } from '../../src/lib/zip.ts';
const t = (name, fn) => it(name, fn);
const FIX = new URL('../fixtures/hwp/', import.meta.url).pathname;

// 브라우저 loadUnhwp() 와 같은 방식으로 접착 코드에 wasm 을 붙인다
let g;
beforeAll(async () => {
	const req = createRequire(import.meta.url);
	const wasmPath = req.resolve('@iyulab/unhwp/unhwp_wasm_bg.wasm');
	g = await import('@iyulab/unhwp/unhwp_wasm_bg.js');
	const { instance } = await WebAssembly.instantiate(fs.readFileSync(wasmPath), { './unhwp_wasm_bg.js': g });
	g.__wbg_set_wasm(instance.exports);
	instance.exports.__wbindgen_start();
});

const P = (...texts) => ({ content: texts.map((x) => (x === '\n' ? 'LineBreak' : { Text: { text: x } })) });
const C = (text, rowspan = 1, colspan = 1) => ({ content: text.split('\n').map((l) => P(l)), rowspan, colspan });

t('병합 풀기: 세로·가로 병합이 섞인 머리글', () => {
	// | 구분(2줄) | 건수(2칸)      | 비고(2줄) |
	// |           | 실패 | 재시도  |           |
	const table = { rows: [{ cells: [C('구분', 2), C('건수', 1, 2), C('비고', 2)] }, { cells: [C('실패'), C('재시도')] }, { cells: [C('결제'), C('312'), C('40'), C('')] }] };
	assert.deepEqual(H.tableGrid(table), [
		['구분', '건수', '', '비고'],
		['', '실패', '재시도', ''],
		['결제', '312', '40', '']
	]);
	assert.deepEqual(H.tableGrid(table, true)[1], ['구분', '실패', '재시도', '비고']);
});

t('병합 풀기: 표 끝을 넘는 rowspan, 칸 수가 모자란 줄', () => {
	const table = { rows: [{ cells: [C('a', 5), C('b')] }, { cells: [] }] };
	assert.deepEqual(H.tableGrid(table), [
		['a', 'b'],
		['', '']
	]);
});

t('CSV·TSV: 구분자·따옴표·줄바꿈이 든 칸만 따옴표', () => {
	const grid = [
		['이름', '메모'],
		['홍길동', '쉼표, "따옴표"'],
		['a\tb', '첫 줄\n둘째 줄']
	];
	assert.equal(H.toDelimited(grid), '이름,메모\r\n홍길동,"쉼표, ""따옴표"""\r\na\tb,"첫 줄\n둘째 줄"');
	assert.equal(H.toDelimited(grid, '\t'), '이름\t메모\r\n홍길동\t"쉼표, ""따옴표"""\r\n"a\tb"\t"첫 줄\n둘째 줄"');
});

t('Markdown 표: | 와 줄바꿈 처리', () => {
	assert.equal(H.toMarkdownTable([['a|b', 'c'], ['x\ny', '\\']]), '| a\\|b | c |\n| --- | --- |\n| x<br>y | \\\\ |');
	assert.equal(H.toMarkdownTable([]), '');
});

t('글자 꺼내기: 줄바꿈·링크·수식·각주', () => {
	const p = { content: [{ Text: { text: '가' } }, 'LineBreak', { Link: { text: '링크', url: 'https://x' } }, { Equation: { script: 'a over b', latex: '\\frac{a}{b}' } }, { Footnote: '주석' }, { Image: { id: 'i1' } }] };
	assert.equal(H.paragraphText(p), '가\n링크\\frac{a}{b}');
	assert.equal(H.inlineText({ Equation: { script: 'x sup 2' } }), 'x sup 2');
	assert.equal(H.cellText(C('첫\n둘\n')), '첫\n둘');
});

t('표 목록: 칸 하나짜리 틀 표 구분, 이름은 표 안 첫 글자', () => {
	const doc = { metadata: {}, sections: [{ index: 0, content: [{ Paragraph: P('앞 문단') }, { Table: { rows: [{ cells: [C('')] }] } }, { Table: { rows: [{ cells: [C('  '), C('이름')] }, { cells: [C('1'), C('2')] }] } }] }] };
	const ts = H.collectTables(doc);
	assert.deepEqual(ts.map((x) => [x.rows, x.cols, x.layout, x.caption]), [
		[1, 1, true, '앞 문단'],
		[2, 2, false, '이름']
	]);
});

t('그림 찾기·받기 이름·오류 문구', () => {
	const ims = [{ id: 'image1.png', filename: 'image1.png' }, { id: 'BIN0002', filename: 'BIN0002.jpg' }];
	assert.equal(H.findImage(ims, 'image1')?.id, 'image1.png');
	assert.equal(H.findImage(ims, 'BIN0002')?.id, 'BIN0002');
	assert.equal(H.findImage(ims, 'nope'), undefined);
	assert.equal(H.outName('보고서.HWP', '.md'), '보고서.md');
	assert.equal(H.outName('a.hwpx', '-표1.csv'), 'a-표1.csv');
	assert.equal(H.outName('.hwp', '.txt'), 'document.txt');
	assert.match(H.errorMessage(new Error('Document is encrypted')), /암호/);
	assert.match(H.errorMessage(new Error('Document is a restricted distribution document')), /배포용/);
	assert.match(H.errorMessage(new Error('Unknown file format')), /HWP·HWPX 문서가 아닙니다/);
	assert.match(H.errorMessage('boom'), /읽지 못했습니다: boom/);
	assert.equal(H.isRestricted({ json: { metadata: { is_distribution: true } } }), true);
	assert.equal(H.isRestricted({ json: { metadata: {} } }), false);
});

t('시험 HWPX 읽기: 정보·본문·병합 표·그림', () => {
	const p = H.parseWith(g, new Uint8Array(fs.readFileSync(FIX + 'report.hwpx')));
	assert.equal(p.lenient, false);
	assert.equal(p.json.metadata.title, '장애 보고서');
	assert.equal(p.json.metadata.author, 'toolmini-test');
	assert.equal(p.json.metadata.format_version, 'HWPX');
	assert.match(p.markdown, /2026-12-10 \*\*오전 10시 15분\*\*부터 \*주문 API\* 가 응답하지 않았습니다\./);
	assert.match(p.text, /조치: 커넥션 풀 크기 조정 · 타임아웃 추가/);
	const [tb] = H.collectTables(p.json);
	assert.deepEqual(H.tableGrid(tb.table), [
		['구분', '건수', '', '비고'],
		['', '실패', '재시도', ''],
		['결제', '312', '40', '쉼표, "따옴표" 포함'],
		['배송', '0', '0', '첫 줄\n둘째 줄'] // 칸 안 줄바꿈은 그대로 (Markdown 출력은 공백으로 합침)
	]);
	assert.equal(H.toDelimited(H.tableGrid(tb.table)).split('\r\n')[2], '결제,312,40,"쉼표, ""따옴표"" 포함"');
	assert.equal(p.images.length, 1);
	assert.deepEqual([...p.images[0].bytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'PNG');
	const ref = p.json.sections[0].content.flatMap((b) => b.Paragraph?.content ?? []).find((c) => c.Image);
	assert.equal(H.findImage(p.images, ref.Image.id), p.images[0]);
	const s = H.stats(p);
	assert.deepEqual([s.sections, s.tables, s.images], [1, 1, 1]);
	assert.ok(s.paragraphs >= 4 + 12, `문단 수(칸 안 포함) ${s.paragraphs}`);
});

t('문서가 아닌 파일 · 잘린 파일', () => {
	assert.throws(() => H.parseWith(g, new TextEncoder().encode('just some text, not a document')), (e) => /HWP·HWPX 문서가 아닙니다/.test(H.errorMessage(e)));
	const cut = fs.readFileSync(FIX + 'report.hwpx').subarray(0, 4000);
	let msg = '';
	try {
		const p = H.parseWith(g, new Uint8Array(cut));
		msg = p.lenient ? 'lenient' : 'ok';
	} catch (e) {
		msg = H.errorMessage(e);
	}
	assert.ok(msg === 'lenient' || /읽지 못했습니다|아닙니다/.test(msg), msg);
});

// ── hwplib · hwpxlib 시험 파일 (Apache-2.0, tests/fixtures/hwp/README.md) ──
const read = (f) => H.parseWith(g, new Uint8Array(fs.readFileSync(FIX + f)));

t('HWP 5.0 표 7×7: 칸마다 "행,열"', () => {
	const p = read('hwplib/merging-cell.hwp');
	assert.equal(p.json.metadata.format_version, '5.0.5.0');
	const [tb] = H.collectTables(p.json);
	assert.deepEqual(H.tableGrid(tb.table), Array.from({ length: 7 }, (_, r) => Array.from({ length: 7 }, (_, c) => `${r},${c}`)));
	assert.equal(H.stats(p).paragraphs, 49);
});

t('HWP 5.0 정렬 · 문단 번호 · 글머리표', () => {
	const p = read('hwplib/문단번호 1-10 수준.hwp');
	assert.equal(p.text.trim(), '양쪽 정렬\n왼쪽 정렬\n중앙정렬\n오른쪽 정렬\n1. 문단번호\n2. 문단번호\n3. 문단번호\n• 글머리표\n• 글머리표');
	const al = p.json.sections[0].content.filter((b) => b.Paragraph).map((b) => b.Paragraph.style?.alignment);
	assert.deepEqual(al.slice(0, 4), ['Justify', 'Left', 'Center', 'Right']);
	assert.equal(p.json.metadata.title, '양쪽 정렬');
});

t('HWP 5.0 차트(OLE 개체)만 있는 문서: 오류 없이 빈 글, 개체는 그림 목록에', () => {
	const p = read('hwplib/차트.hwp');
	assert.equal(p.text.trim(), '');
	assert.deepEqual(p.images.map((i) => i.filename), ['BIN0001.OLE']);
});

t('HWPX 병합 표: 2×2 · 1×2 병합', () => {
	const p = read('hwpxlib/SimpleTable.hwpx');
	const [tb] = H.collectTables(p.json);
	assert.deepEqual(tb.table.rows.map((r) => r.cells.map((c) => `${c.rowspan}x${c.colspan}`)), [['2x2', '1x1'], ['1x1'], ['1x1', '1x2']]);
	assert.deepEqual(H.tableGrid(tb.table), [
		['1', '', '2'],
		['', '', '3'],
		['5', '4', '']
	]);
	assert.deepEqual(H.tableGrid(tb.table, true), [
		['1', '1', '2'],
		['1', '1', '3'],
		['5', '4', '4']
	]);
});

t('HWPX 성적표: 표 앞 제목, 6×4 표, CSV', () => {
	const p = read('hwpxlib/Table.hwpx');
	assert.ok(p.text.trimStart().startsWith('C반 기말고사'));
	const [tb] = H.collectTables(p.json);
	assert.equal(tb.caption, '이름');
	assert.equal(H.toDelimited(H.tableGrid(tb.table)), '이름,국어,영어,수학\r\n개똥이,89,65,78\r\n칠득이,77,77,77\r\n팔푼이,88,88,88\r\n육손이,66,66,66\r\n합계,,,');
});

t('HWPX 다단 · 변경 추적 · 빈 문서', () => {
	const mc = read('hwpxlib/MultiColumn.hwpx');
	assert.equal(H.stats(mc).paragraphs, 126);
	assert.equal(read('hwpxlib/ChangeTrack.hwpx').text.replace(/\s+/g, ' ').trim(), '변경 추적 인간은');
	const blank = read('hwpxlib/blank.hwpx');
	assert.deepEqual([blank.text.trim(), H.stats(blank).tables, blank.images.length], ['', 0, 0]);
});

t('jsonText: 문단·표 칸 글, 각주는 [1] 과 끝의 「[1] 내용」, 숨은 설명은 [메모: …], 머리말·꼬리말은 빼고', () => {
	const j = {
		metadata: {},
		sections: [
			{
				index: 0,
				header: [P('머리')],
				footer: [P('꼬리')],
				content: [
					{ Paragraph: { content: [{ Text: { text: '본문' } }, { Footnote: ' 첫 각주 ' }, { Text: { text: ' 이어' } }, { Footnote: '둘째' }] } },
					{ Table: { rows: [{ cells: [C('가'), C('나\n다')] }] } },
					{ Paragraph: { content: [{ Comment: { text: '숨은 말', author: null } }, 'LineBreak', { Text: { text: '끝' } }] } }
				]
			}
		]
	};
	assert.equal(H.jsonText(j), '본문[1] 이어[2]\n가\n나\n다\n[메모: 숨은 말]\n끝\n\n[1] 첫 각주\n[2] 둘째\n');
	assert.equal(H.jsonText({ metadata: {}, sections: [] }), '\n');
	// 글자 수는 표시([1]·[메모: ])·머리말·꼬리말 빼고: 본문 첫각주 이어 둘째 가 나 다 숨은 말 끝
	assert.equal(H.stats({ json: j, text: H.jsonText(j), markdown: '', images: [], lenient: false }).chars, 16);
	assert.equal(H.paragraphText({ content: [{ Comment: { text: 'x' } }, { Text: { text: 'y' } }] }), 'y', '문단 글(첫 문단·통계)에는 메모를 넣지 않음');
});

// unhwp 0.29 는 HWPX 수식을 버린다: hwpx-eq.ts 가 zip 안 XML 에서 채운다. unhwp 가 고치면 첫 시험이 알려 준다
it.fails('unhwp 0.29 혼자서는 HWPX 수식이 빠짐 (고쳐지면 fillHwpxEquations 를 거둘 때)', () => {
	assert.match(read('hwpxlib/SimpleEquation.hwpx').text, /sqrt \{3466\}/);
});
const SCRIPT = '{"123"} over {123 sqrt {3466}} sum _{34} ^{12}';
const fill = async (bytes) => fillHwpxEquations(bytes, H.parseWith(g, bytes));
/** 저장한 HWPX 의 section0.xml 을 고쳐 다시 묶는다 (mimetype 은 처음에 압축 없이) */
async function variant(f, edit) {
	const b = new Uint8Array(fs.readFileSync(FIX + f));
	const files = [];
	for (const e of listEntries(b)) {
		const data = e.name === 'Contents/section0.xml' ? edit(await readText(b, e)) : await readEntry(b, e);
		files.push({ name: e.name, data, store: e.name === 'mimetype' });
	}
	return writeZip(files);
}
t('HWPX 수식: 수식만 있는 문단 → Equation, 텍스트·Markdown·간단 보기에', async () => {
	const { parsed, added } = await fill(new Uint8Array(fs.readFileSync(FIX + 'hwpxlib/SimpleEquation.hwpx')));
	assert.equal(added, 1);
	assert.deepEqual(parsed.json.sections[0].content[0].Paragraph.content, [{ Equation: { script: SCRIPT, latex: null } }]);
	assert.equal(parsed.text.trim(), SCRIPT);
	assert.equal(parsed.markdown, `$${SCRIPT}$\n`);
});
t('HWPX 수식: 글 사이·한 문단에 둘·표 칸 안, 수식 없는 문서는 그대로', async () => {
	const eq = (x) => `<hp:equation id="9" version="Equation Version 60"><hp:script>${x}</hp:script></hp:equation>`;
	const mid = await variant('hwpxlib/SimpleEquation.hwpx', (x) => x.replace(/(<hp:equation [\s\S]*?<\/hp:equation>)<hp:t\/>/, '<hp:t>넓이는 </hp:t>$1<hp:t> 이고 둘레는 </hp:t>' + eq('2 pi r') + '<hp:t> 이다.</hp:t>'));
	const a = await fill(mid);
	assert.equal(a.added, 2);
	assert.deepEqual(
		a.parsed.json.sections[0].content[0].Paragraph.content.map((c) => c.Text?.text ?? `[${c.Equation.script}]`),
		['넓이는 ', `[${SCRIPT}]`, ' 이고 둘레는 ', '[2 pi r]', ' 이다.']
	);
	assert.equal(a.parsed.text.trim(), `넓이는 ${SCRIPT} 이고 둘레는 2 pi r 이다.`);
	// 표 칸 「4」 뒤에 수식
	const cell = await variant('hwpxlib/SimpleTable.hwpx', (x) => x.replace('<hp:t>4</hp:t>', '<hp:t>4</hp:t>' + eq('x^2')));
	const b = await fill(cell);
	assert.equal(b.added, 1);
	const [tb] = H.collectTables(b.parsed.json);
	assert.ok(H.tableGrid(tb.table).flat().includes('4x^2'), JSON.stringify(H.tableGrid(tb.table)));
	for (const f of ['hwpxlib/Table.hwpx', 'hwpxlib/MultiColumn.hwpx', 'hwpxlib/HeaderFooter.hwpx', 'report.hwpx', 'hwplib/merging-cell.hwp']) {
		const bytes = new Uint8Array(fs.readFileSync(FIX + f));
		const p = H.parseWith(g, bytes);
		const r = await fillHwpxEquations(bytes, p);
		assert.equal(r.added, 0, f);
		assert.equal(r.parsed, p, f);
	}
});
// 0.25 는 머리말을 본문 글에 섞고 꼬리말은 버렸다. 0.26 부터 둘 다 구역의 header·footer 로 따로 나온다:
// 간단 보기는 위아래에 흐리게 그리고, 텍스트·Markdown 에는 본문만 (워드 .docx 꺼내기와 같음)
t('HWPX 머리말·꼬리말은 구역의 header·footer 로, 본문 글에는 섞이지 않음', () => {
	const p = read('hwpxlib/HeaderFooter.hwpx');
	const [s] = p.json.sections;
	assert.deepEqual([s.header.map(H.paragraphText), s.footer.map(H.paragraphText)], [['머리말 테스트'], ['꼬리말']]);
	assert.equal(p.text.trim(), '');
	assert.equal(p.markdown.trim(), '');
	assert.equal(H.stats(p).paragraphs, 0);
});
