import { it } from 'vitest';
// Markdown → PDF 를 실제 Chromium 에서 돌린 결과 (tests/fixtures/mdpdf/results.json, make.sh·Docker 시험 mdpdf 가 만듦):
// md·그림을 함께 올리고, mermaid 예제를 모두 그리고, 「HTML 저장」 파일을 PDF 로 인쇄
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EXAMPLES } from '../../src/lib/mermaid.ts';

const R = JSON.parse(fs.readFileSync(new URL('../fixtures/mdpdf/results.json', import.meta.url), 'utf8'));

it('mermaid 예제가 종류마다 오류 없이 SVG 로 그려진다', () => {
	assert.equal(R.status, `다이어그램 ${EXAMPLES.length}개`);
	assert.equal(R.diagrams.length, EXAMPLES.length);
	R.diagrams.forEach((d, i) => assert.deepEqual(d, { svg: true, error: false, wide: true, text: true }, EXAMPLES[i].name));
	assert.deepEqual(R.errors, []);
});

it('함께 올린 그림(경로·![[이름]])이 보이고, 없는 그림은 표시, 저장한 HTML 에 data: 로 들어가 PDF 에도 찍힌다', () => {
	assert.deepEqual(R.images, [
		{ alt: '빨강', loaded: true, w: 12 },
		{ alt: 'shape.svg', loaded: true, w: 40 }
	]);
	assert.deepEqual(R.missing, ['없는 그림: img/none.png']);
	assert.deepEqual(R.saved, { dataImages: 2, blob: false, svgs: EXAMPLES.length });
	assert.equal(R.savedTitle, 'doc');
	assert.equal(R.pdf.pngImage, true); // 12×8 PNG 가 그림으로
	assert.equal(R.pdf.svgVector, true); // SVG 그림은 벡터로
	assert.ok(R.pdf.pages >= 2);
});

it('\\pagebreak 는 페이지 나눔 하나, 코드 블록 안의 \\pagebreak 는 글자 그대로', () => {
	assert.equal(R.pagebreaks, 1);
	assert.equal(R.codePagebreak, true);
});

it('mermaid: 다이어그램마다 넣은 테마가 먹고, strict 보안이 라벨의 HTML(script·on* 속성)·javascript: 링크·click 콜백을 막는다 (mermaid 13 으로 올릴 때 다시 확인)', () => {
	assert.deepEqual(R.mermaidSafety, { themeDiffers: true, scriptElements: 0, eventAttrs: false, jsLinks: false, labelText: true, dialogs: 0 });
});
