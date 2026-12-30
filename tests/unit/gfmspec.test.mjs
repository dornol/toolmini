import { it } from 'vitest';
// Markdown → PDF 의 Markdown 해석(md-render.ts: marked + 하이라이트 + mermaid·그림 확장)을 GFM 스펙 예제 672개로 cmark-gfm 과 맞춘다
// (tests/fixtures/gfmspec/spec-examples.json: cmark-gfm 0.29.0.gfm.13 의 spec.txt 예제와 cmark-gfm 이 그린 HTML, make.sh·Docker 시험 gfmspec 이 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Marked } from 'marked';
import { createMarked, renderMarkdown } from '../../src/lib/md-render.ts';

const EX = JSON.parse(fs.readFileSync(new URL('../fixtures/gfmspec/spec-examples.json', import.meta.url), 'utf8'));

// 하이라이트가 붙인 class·span 을 걷어 (빈 코드 블록에 넣는 줄바꿈 하나도) marked 기본 출력과 같은 꼴로
const unHighlight = (h) =>
	h.replace(/<code class="hljs(?: language-([^"]*))?">([\s\S]*?)<\/code>/g, (m, l, body) => (l && l !== 'plaintext' ? `<code class="language-${l}">` : '<code>') + (body === '\n' ? '' : body).replace(/<\/?span[^>]*>/g, '') + '</code>').replace(/<\/code><\/pre>(?!\n)/g, '</code></pre>\n'); // marked-highlight 는 </pre> 뒤 줄바꿈을 뺀다

// 화면에 보이는 것만 남긴다: 태그 사이·앞뒤 공백, 엔티티 표기, 같은 꼴 겹침(<strong><strong>), URL 의 퍼센트 인코딩
const ENT = { nbsp: ' ', copy: '©', AElig: 'Æ', Dcaron: 'Ď', frac34: '¾', HilbertSpace: 'ℋ', DifferentialD: 'ⅆ', ClockwiseContourIntegral: '∲', ngE: '≧̸', ouml: 'ö', auml: 'ä', quot: '"', '#39': "'" };
const BLOCK = /\s*(<\/?(?:p|li|ul|ol|blockquote|br|div|table|thead|tbody|tr|td|th|pre|h\d|hr)\b[^>]*>)\s*/g;
function visible(h) {
	let s = h
		.replace(/ \/>/g, '>')
		.replace(/<input ([^>]*)>/g, (m, a) => '<input ' + a.split(' ').sort().join(' ') + '>')
		.replace(/&(#?\w+);/g, (m, n) => ENT[n] ?? (/^(amp|lt|gt)$/.test(n) ? m : '&amp;' + n + ';'))
		.replace(/%C3%B6/g, 'ö')
		.replace(/%C3%A4/g, 'ä')
		.replace(/\s+/g, ' ')
		.replace(BLOCK, '$1')
		.trim();
	// <strong> 안의 <strong> 은 굵기가 같다
	let depth = 0;
	s = s.replace(/<(\/?)strong>/g, (m, close) => (close ? (--depth === 0 ? m : '') : depth++ === 0 ? m : ''));
	return s;
}

it('우리 설정(하이라이트·mermaid·![[그림]])이 marked 기본 GFM 결과를 하나도 바꾸지 않는다 (672개)', () => {
	const plain = new Marked({ gfm: true });
	const ours = createMarked();
	assert.equal(EX.length, 672);
	const changed = EX.filter((e) => unHighlight(ours.parse(e.md)) !== plain.parse(e.md)).map((e) => e.n);
	assert.deepEqual(changed, []);
});

it('cmark-gfm 과 보이는 결과가 다른 예제가 없다 (marked 18.4.4 까지는 614 <foo\\+@bar.example.com>, 역슬래시 든 이메일 autolink 하나가 달랐다)', () => {
	const plain = new Marked({ gfm: true });
	const diff = EX.filter((e) => visible(e.cmark) !== visible(plain.parse(e.md))).map((e) => e.n);
	// 앞뒤 공백·<br> 뒤 줄바꿈·엔티티 표기·<strong> 겹침만 다른 것은 48개 (marked 가 HTML 을 덜 다듬을 뿐 그려지는 모양은 같다)
	assert.deepEqual(diff, []);
	assert.equal(EX.filter((e) => e.cmark !== plain.parse(e.md)).length > 0, true);
});

it('\\pagebreak: 한 줄이면 페이지 나눔(문단 중간 줄이어도), 코드 블록·인라인 코드·4칸 들여쓰기 안이면 글자 그대로', () => {
	const PB = '<div class="pagebreak"></div>';
	assert.equal(renderMarkdown('a\n\n\\pagebreak\n\nb\n'), `<p>a</p>\n${PB}\n<p>b</p>\n`);
	assert.equal(renderMarkdown('a\n\\pagebreak\nb\n'), `<p>a</p>\n${PB}\n<p>b</p>\n`);
	assert.equal(renderMarkdown('  \\pagebreak  \n'), `${PB}\n`);
	// 예전에는 원문을 정규식으로 바꿔서 코드 블록 안에 <div class="pagebreak"> 가 글자로 찍혔다
	assert.match(renderMarkdown('```\n\\pagebreak\n```\n'), /<code class="hljs">\\pagebreak\n<\/code>/);
	assert.match(renderMarkdown('    \\pagebreak\n'), /<code class="hljs">\\pagebreak\n<\/code>/);
	assert.match(renderMarkdown('`\\pagebreak`\n'), /<code>\\pagebreak<\/code>/);
	assert.match(renderMarkdown('see \\pagebreak here\n'), /<p>see \\pagebreak here<\/p>/);
	// 목록·인용 안에서도
	assert.ok(renderMarkdown('- a\n\n  \\pagebreak\n- b\n').includes(PB));
	assert.ok(renderMarkdown('> a\n>\n> \\pagebreak\n').includes(PB));
});
