import { it } from 'vitest';
// md-html.ts (/md-to-pdf HTML 저장): 제목 앵커가 github-slugger 2.0 과 같은지, 내보낸 문서가 W3C Nu HTML Checker 를 통과하는지 (tests/fixtures/md-html: make.sh·Docker 시험 md-html)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { anchorHeadings, tocHtml, standaloneHtml, textOf, slug } from '../../src/lib/md-html.ts';
import { cases, docs } from '../fixtures/md-html/gen.mjs';

const FX = new URL('../fixtures/md-html/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, FX), 'utf8');

it('제목 앵커 = github-slugger 2.0 (겹침 -1·-2, 한글·이모지·구두점·빈 제목)', () => {
	const c = JSON.parse(read('cases.json'));
	assert.deepEqual(c, cases());
	assert.deepEqual(c.slugs, JSON.parse(read('ref-slug.json')));
	assert.equal(c.slugs.length, 30);
});

it('내보낸 문서는 Nu HTML Checker 오류·경고 없음 (원문이 제목 단계를 건너뛴 skip 문서의 안내만)', () => {
	for (const [k, html] of Object.entries(docs())) assert.equal(read(`docs/${k}.html`), html, k);
	const msgs = JSON.parse(read('ref-vnu.json'));
	assert.ok(msgs.length > 0 && msgs.every((m) => m.file === 'skip.html' && /skipping 1 heading level/.test(m.message)), JSON.stringify(msgs));
});

it('앵커·목차·제목', () => {
	const a = anchorHeadings('<h1>A &amp; B</h1><h2 class="x">둘</h2><h2 id="keep">셋</h2><h4>넷</h4><h1></h1>');
	assert.equal(a.body, '<h1 id="a--b">A &amp; B</h1><h2 class="x" id="둘">둘</h2><h2 id="keep">셋</h2><h4>넷</h4><h1 id="section"></h1>');
	assert.deepEqual(a.headings.map((h) => h.id), ['a--b', '둘', 'keep', 'section']);
	assert.equal(tocHtml([]), '');
	const t = tocHtml([{ level: 2, id: 'a', text: 'A<' }, { level: 3, id: 'b', text: 'B' }, { level: 2, id: 'c"', text: 'C' }]);
	assert.equal(t, '<nav class="toc" aria-label="목차"><p class="toc-title">목차</p><ul><li><a href="#a">A&lt;</a><ul><li><a href="#b">B</a></li></ul></li><li><a href="#c&quot;">C</a></li></ul></nav>');
	assert.equal(textOf('<code>a&lt;b</code> &#xAC00;&#44032; &nbsp;x'), 'a<b 가가 x');
	assert.equal(slug('Hello, World?'), 'hello-world');
	const h = standaloneHtml({ title: '', css: 'p{}', body: '<h1>제목 <em>강조</em></h1><p>x</p>', toc: false });
	assert.match(h, /<title>제목 강조<\/title>/);
	assert.match(h, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
	assert.doesNotMatch(h, /class="toc"/);
	assert.match(standaloneHtml({ title: 'a<b>&', css: '', body: '', toc: true }), /<title>a&lt;b&gt;&amp;<\/title>/);
});
