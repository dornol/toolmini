import { it } from 'vitest';
// md-to-pdf: Markdown 속 그림 주소 ↔ 함께 올린 파일 짝짓기 (src/lib/md-images.ts)
import assert from 'node:assert/strict';
import { Marked } from 'marked';
import * as M from '../../src/lib/md-images.ts';

const FILES = ['docs/README.md', 'docs/images/diagram.png', 'docs/images/sub/a b.png', 'docs/logo.svg', 'other/images/diagram.png', 'Screen Shot.PNG'];
const IMGS = FILES.filter((p) => M.IMAGE_EXT.test(p));
const r = (src, base = 'docs/') => M.resolveImage(src, IMGS, base);

it('isDirect: 웹 주소·data:image·blob 만 그대로 둔다', () => {
	for (const s of ['https://x.test/a.png', 'http://x.test/a.png', '//cdn.test/a.png', 'data:image/png;base64,AAAA', 'blob:http://localhost/1']) assert.ok(M.isDirect(s), s);
	for (const s of ['a.png', './a.png', '/a.png', 'images/a.png', 'data:text/html,<b>', 'javascript:alert(1)', 'file:///etc/a.png']) assert.ok(!M.isDirect(s), s);
});

it('normalizePath·dirOf', () => {
	assert.equal(M.normalizePath('./a/./b/../c.png'), 'a/c.png');
	assert.equal(M.normalizePath('/a//b\\c.png'), 'a/b/c.png');
	assert.equal(M.normalizePath('../../x.png'), 'x.png');
	assert.equal(M.dirOf('docs/guide/README.md'), 'docs/guide/');
	assert.equal(M.dirOf('README.md'), '');
});

it('resolveImage: md 위치 기준 → 최상위 기준 → 경로 끝 → 이름', () => {
	assert.equal(r('images/diagram.png'), 'docs/images/diagram.png', 'md 폴더 기준이 other/ 보다 먼저');
	assert.equal(r('./images/diagram.png'), 'docs/images/diagram.png');
	assert.equal(r('../other/images/diagram.png'), 'other/images/diagram.png');
	assert.equal(r('other/images/diagram.png', ''), 'other/images/diagram.png');
	assert.equal(r('logo.svg'), 'docs/logo.svg');
	assert.equal(r('/docs/logo.svg'), 'docs/logo.svg', '앞의 / 는 올린 폴더 최상위');
	assert.equal(r('assets/logo.svg'), 'docs/logo.svg', '폴더가 달라도 이름으로');
	assert.equal(r('images/sub/a%20b.png'), 'docs/images/sub/a b.png', '%20 풀기');
	assert.equal(r('images/sub/a b.png'), 'docs/images/sub/a b.png');
	assert.equal(r('images/diagram.png?raw=1#x'), 'docs/images/diagram.png', '쿼리·해시 무시');
	assert.equal(r('screen shot.png'), 'Screen Shot.PNG', '정확한 것이 없으면 대소문자 무시');
	assert.equal(r('100%.png'), null, '풀 수 없는 % 도 오류 없이');
	assert.equal(r('none.png'), null);
	assert.equal(r('https://x.test/diagram.png'), null, '웹 주소는 찾지 않는다');
	assert.equal(M.resolveImage('a.png', [], ''), null);
});

it('wikiImages: Obsidian ![[그림]] → <img>, 노트·코드는 그대로', () => {
	const md = new Marked().use(M.wikiImages);
	const html = (s) => md.parse(s, { async: false });
	assert.match(html('![[a.png]]'), /<img src="a\.png" alt="a\.png">/);
	assert.match(html('![[img/a b.png|300]]'), /<img src="img\/a b\.png" alt="a b\.png" width="300">/);
	assert.match(html('![[a.png|300x200]]'), /width="300" height="200"/);
	assert.match(html('![[x"><script>.png]]'), /src="x&quot;&gt;&lt;script&gt;\.png"/, '속성 이스케이프');
	assert.doesNotMatch(html('![[노트 제목]]'), /<img/, '그림이 아닌 내장은 그대로');
	assert.doesNotMatch(html('`![[a.png]]`'), /<img/, '인라인 코드 안');
	assert.doesNotMatch(html('```\n![[a.png]]\n```'), /<img/, '코드 블록 안');
	assert.match(html('앞 ![[a.png]] 뒤'), /앞 <img[^>]+> 뒤/);
});

// rewriteImages 는 DOM 이 필요하다: querySelectorAll·replaceWith 만 쓰므로 작은 가짜로 확인
function fakeDoc(srcs) {
	const doc = {
		createElement: () => ({ className: '', textContent: '' })
	};
	const out = [];
	const imgs = srcs.map((src, i) => {
		const attrs = new Map(src == null ? [] : [['src', src]]);
		attrs.set('srcset', 'x 2x');
		const img = {
			ownerDocument: doc,
			getAttribute: (k) => attrs.get(k) ?? null,
			setAttribute: (k, v) => attrs.set(k, v),
			removeAttribute: (k) => attrs.delete(k),
			replaceWith: (n) => (out[i] = n),
			attrs
		};
		out[i] = img;
		return img;
	});
	return { root: { querySelectorAll: () => imgs }, out };
}

it('rewriteImages: 찾은 그림은 blob 주소로, 못 찾은 그림은 표시로, 웹 주소는 그대로', () => {
	const { root, out } = fakeDoc(['images/diagram.png', 'https://x.test/a.png', 'nope.png', 'data:image/png;base64,AA', null, 'nope.png']);
	const rep = M.rewriteImages(root, IMGS, 'docs/', (p) => 'blob:' + p);
	assert.deepEqual(rep, { found: 1, missing: ['nope.png', '(주소 없음)'], remote: 1 });
	assert.equal(out[0].attrs.get('src'), 'blob:docs/images/diagram.png');
	assert.equal(out[0].attrs.get('data-path'), 'docs/images/diagram.png');
	assert.ok(!out[0].attrs.has('srcset'), 'srcset 은 지운다 (상대 주소 요청 방지)');
	assert.equal(out[1].attrs.get('src'), 'https://x.test/a.png');
	assert.equal(out[2].className, 'img-missing');
	assert.equal(out[2].textContent, '없는 그림: nope.png');
	assert.equal(out[4].textContent, '없는 그림: (주소 없음)');
});
