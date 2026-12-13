import { it } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as D from '../../src/lib/docx.ts';
import * as H from '../../src/lib/hwp.ts';

// tests/fixtures/docx/make.sh: python-docx 로 만든 가상 회의록과 LibreOffice 가 다시 저장한 것, LibreOffice 가 뽑은 텍스트(정답)
const F = new URL('../fixtures/docx/', import.meta.url).pathname;
const load = (f) => D.readDocx(new Uint8Array(fs.readFileSync(F + f)));

/** LibreOffice 텍스트 내보내기와 같은 모양: 표는 줄마다 칸을 탭으로, 목록 들여쓰기는 뺀다 */
function loLike(p) {
	const out = [];
	for (const b of p.json.sections[0].content) {
		if ('Paragraph' in b) out.push(H.paragraphText(b.Paragraph));
		else for (const r of H.tableGrid(b.Table)) out.push(r.join('\t'));
	}
	return out.join('\n').split('\n').map((l) => l.trimEnd());
}
const loText = (f) => fs.readFileSync(F + f, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n').trimEnd().split('\n').map((l) => l.replace(/^\s+(•|\d+\.)/, '$1').trimEnd());

for (const [docx, txt] of [
	['minutes.docx', 'minutes.txt'],
	['minutes-lo.docx', 'minutes-lo.txt']
]) {
	it(`${docx}: 글이 LibreOffice 가 뽑은 텍스트와 같다`, async () => {
		const p = await load(docx);
		assert.deepEqual(loLike(p), loText(txt));
	});

	it(`${docx}: 모양·표 병합·머리글·그림·정보`, async () => {
		const p = await load(docx);
		const s = p.json.sections[0];
		const paras = s.content.filter((b) => 'Paragraph' in b).map((b) => b.Paragraph);
		// 제목 수준
		assert.deepEqual(
			paras.filter((x) => x.style?.heading_level).map((x) => [x.style.heading_level, H.paragraphText(x)]),
			[
				[1, '주간 회의록'],
				[2, '안건'],
				[2, '담당 표']
			]
		);
		// 굵게·기울임·아래/위 첨자
		const runs = paras[1].content.filter((c) => c.Text?.style).map((c) => [c.Text.text, Object.keys(c.Text.style).join()]);
		assert.deepEqual(runs, [
			['굵게', 'bold'],
			['기울임', 'italic'],
			['2', 'subscript'],
			['2', 'superscript']
		]);
		// 가운데 정렬, 링크, 줄 바꿈
		assert.equal(paras.find((x) => H.paragraphText(x) === '가운데 줄').style.alignment, 'Center');
		assert.deepEqual(paras.flatMap((x) => x.content).find((c) => c.Link)?.Link, { text: '위키 문서', url: 'https://example.com/wiki' });
		assert.ok(paras.some((x) => x.content.includes('LineBreak')));
		// 표: 세로 병합(백엔드 2줄), 가로 병합(합계 3칸), 머리글 줄
		const t = s.content.find((b) => 'Table' in b).Table;
		assert.deepEqual(
			t.rows.map((r) => r.cells.map((c) => [c.rowspan, c.colspan])),
			[[[1, 1], [1, 1], [1, 1]], [[2, 1], [1, 1], [1, 1]], [[1, 1], [1, 1]], [[1, 3]]]
		);
		assert.equal(t.rows[0].is_header, true);
		assert.deepEqual(H.tableGrid(t, true)[2], ['백엔드', '이서연', '두 줄\n둘째 줄']);
		// 머리글·바닥글
		assert.equal(H.paragraphText(s.header[0]), '사내 문서 · 머리글');
		assert.equal(H.paragraphText(s.footer[0]), '바닥글 1쪽');
		// 그림: 본문 참조와 그림 목록이 이어진다 (PNG 서명)
		const img = paras.flatMap((x) => x.content).find((c) => c.Image).Image;
		const im = H.findImage(p.images, img.id);
		assert.equal(im.mimeType, 'image/png');
		assert.deepEqual([...im.bytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
		// 문서 정보
		assert.equal(p.json.metadata.title, '주간 회의록');
		assert.equal(p.json.metadata.author, '가상 작성자');
		assert.equal(p.json.metadata.format_version, 'DOCX');
		// 한글 도구의 통계·표 목록이 그대로 쓰인다
		const st = H.stats(p);
		assert.equal(st.tables, 1);
		assert.equal(st.images, 1);
	});

	it(`${docx}: Markdown`, async () => {
		const { markdown } = await load(docx);
		for (const want of [
			'# 주간 회의록\n',
			'**굵게** 와 *기울임* 과 H<sub>2</sub>O, x<sup>2</sup>',
			'## 안건\n\n- 배포 일정 확인\n- 장애 회고\n1. 첫째 할 일\n2. 둘째 할 일\n',
			'줄 바꿈 앞  \n줄 바꿈 뒤',
			'[위키 문서](https://example.com/wiki)',
			'| 구분 | 담당 | 비고 |\n| --- | --- | --- |\n| 백엔드 | 김민준 | 쉼표, "따옴표" |',
			'![](assets/image1.png)'
		])
			assert.ok(markdown.includes(want), want);
	});
}

it('isDocx·잘못된 파일', async () => {
	assert.equal(D.isDocx(new Uint8Array(fs.readFileSync(F + 'minutes.docx'))), true);
	assert.equal(D.isDocx(new Uint8Array(fs.readFileSync(new URL('../fixtures/csv/orders-lo.xlsx', import.meta.url)))), false);
	await assert.rejects(D.readDocx(new Uint8Array(fs.readFileSync(new URL('../fixtures/csv/orders-lo.xlsx', import.meta.url)))), /엑셀/);
	await assert.rejects(D.readDocx(new TextEncoder().encode('hello')), /zip|\.doc/);
});

it('XML 읽개: 엔티티·CDATA·자기 닫는 태그·네임스페이스', () => {
	const x = D.parseXml('<?xml version="1.0"?><w:p a="1 &amp; 2"><w:t xml:space="preserve"> A&lt;B&#x20;&#44; </w:t><w:br/><![CDATA[<raw>]]></w:p>');
	const p = x.kids[0];
	assert.equal(p.name, 'w:p');
	assert.equal(p.attrs.a, '1 & 2');
	assert.equal(p.kids[0].kids[0], ' A<B , ');
	assert.equal(p.kids[1].name, 'w:br');
	assert.equal(p.kids[2], '<raw>');
});
