import { it } from 'vitest';
// mermaid 13 의 render 명령(node_modules/.bin/mermaid, 브라우저 없이 같은 렌더러)으로 실제 SVG 를 그려 본다
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EXAMPLES, labelSvg, errorLine, withInit, MERMAID_START } from '../../src/lib/mermaid.ts';
import { detect } from '../../src/lib/detect.ts';

const BIN = new URL('../../node_modules/.bin/mermaid', import.meta.url).pathname;
const render = (code) => execFileSync(BIN, ['render', '-', '--format', 'svg'], { input: code, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const renderError = (code) => {
	try {
		render(code);
	} catch (e) {
		return String(e.stderr);
	}
	assert.fail('오류가 나야 한다');
};

it('예제 다이어그램은 모두 글자를 SVG 로만 그린다 (foreignObject 없음: canvas 가 더럽혀지지 않아 PNG·DOCX 로 다시 그리는 길이 없다)', () => {
	assert.equal(EXAMPLES.length, 13);
	for (const e of EXAMPLES) {
		// 붙여 넣으면 mermaid 로 알아보고(홈 화면 추천), 텍스트로 그릴 수 있다
		assert.match(e.code, MERMAID_START, e.name);
		assert.equal(detect(e.code + '\n')[0].target, 'mermaid', e.name);
		assert.ok(render(e.code).length > 500, e.name);
		const svg = render(withInit(e.code, { theme: 'dark' }));
		assert.match(svg, /^<svg\b[^>]*role="img"/, e.name);
		assert.doesNotMatch(svg, /<foreignObject/i, e.name);
		// 저장 크기(sizedSvg·svgSize)는 viewBox 와 max-width 로 잰다
		assert.match(svg, /^<svg\b[^>]*viewBox="-?[\d.]+ -?[\d.]+ [\d.]+ [\d.]+"[^>]*width="100%"/, e.name);
	}
});

it('labelSvg: 이름 없는 그림에만 aria-label 을 붙인다 (axe svg-img-alt)', () => {
	const svg = render('erDiagram\n  A ||--o{ B : has\n');
	assert.doesNotMatch(svg, /aria-label(ledby)?=/);
	const out = labelSvg(svg);
	assert.match(out, /^<svg aria-label="Mermaid er 다이어그램" xmlns=/);
	assert.equal(out.replace(' aria-label="Mermaid er 다이어그램"', ''), svg);
	assert.equal(labelSvg(out), out, '두 번 붙이지 않는다');
	// accTitle 을 쓰면 mermaid 가 <title> 과 aria-labelledby 를 넣는다: 그대로
	const titled = render('erDiagram\n  accTitle: 주문\n  A ||--o{ B : has\n');
	assert.match(titled, /aria-labelledby=/);
	assert.equal(labelSvg(titled), titled);
	assert.match(labelSvg(render('graph TD\n  A --> B\n')), /aria-label="Mermaid flowchart 다이어그램"/);
	assert.equal(labelSvg('<svg width="1"></svg>'), '<svg width="1"></svg>', 'role="img" 이 아니면 그대로');
});

it('errorLine: mermaid 13 의 오류 문구에서 줄 번호를 읽는다 (init 지시문을 붙였으면 그만큼 뺀다)', () => {
	const msg = renderError('graph TD\n  A --> B\n  B --> \n');
	assert.match(msg, /line 3\b/);
	assert.equal(errorLine(msg), 3);
	const withDirective = renderError(withInit('graph TD\n  B --> \n', { theme: 'dark' }));
	assert.equal(errorLine(withDirective, 1), 2);
});
