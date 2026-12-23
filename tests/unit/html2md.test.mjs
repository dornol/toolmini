import { it } from 'vitest';
// html2md.ts: HTML → Markdown. GFM 명세 예제 672개의 cmark-gfm HTML 을 Markdown 으로 바꿔 cmark-gfm 0.29.0.gfm.13 으로 다시 그리면 같은 HTML 이 나오는지
// (tests/fixtures/html2md, make.sh 가 다시 그린 것), 붙여 넣는 페이지 꼴은 글이 빠지지 않는지와 결과 Markdown 자체
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { htmlToMarkdown } from '../../src/lib/html2md.ts';
import { parseHtml, serialize, decodeEntities, textOf } from '../../src/lib/htmlparse.ts';
import { compare, norm } from '../fixtures/html2md/check.mjs';
import { PAGES } from '../fixtures/html2md/cases.mjs';

const FX = new URL('../fixtures/html2md/', import.meta.url);
const rendered = JSON.parse(fs.readFileSync(new URL('rendered.json', FX), 'utf8'));
const spec = Object.fromEntries(JSON.parse(fs.readFileSync(new URL('../fixtures/gfmspec/spec-examples.json', import.meta.url), 'utf8')).map((e) => [`spec-${e.n}`, e]));
// 명세의 Markdown 에 날 HTML 이 있으면 cmark 가 그 HTML 을 그대로 내보낸 것이라, 다시 Markdown 으로 쓸 수 있는 꼴이 아니다
const rawHtml = (md) => /<\/?[A-Za-z][A-Za-z0-9-]*(?=[\s/>]|$)|<!--|<\?|<!\[CDATA|<![A-Z]/m.test(md.replace(/`[^`\n]*`/g, '').replace(/^( {4}|\t).*$/gm, ''));

it('GFM 명세 예제: Markdown 으로 바꿔 cmark-gfm 으로 다시 그리면 원래 HTML 과 같다 (날 HTML 이 든 예제 빼고 전부)', () => {
	const r = compare(htmlToMarkdown, rendered);
	const specs = r.filter((x) => x.k.startsWith('spec-'));
	assert.equal(specs.length, 672);
	const plain = specs.filter((x) => !rawHtml(spec[x.k].md));
	const bad = plain.filter((x) => !x.same).map((x) => `${x.k} (${x.section}): ${norm(x.html)} ≠ ${norm(x.got)}\n${JSON.stringify(x.md)}`);
	assert.deepEqual(bad, []);
	assert.ok(plain.length >= 570, `${plain.length}`);
	// 날 HTML 이 든 것도 일부는 같다 (u·sup·kbd 같은 태그는 그대로 남기므로)
	const raw = specs.filter((x) => rawHtml(spec[x.k].md));
	assert.ok(raw.filter((x) => x.same).length >= 13, `${raw.filter((x) => x.same).length}/${raw.length}`);
	// 절마다 (날 HTML 없는 것): 표·취소선·할 일·자동 링크 확장 포함
	for (const sec of ['Tables (extension)', 'Strikethrough (extension)', 'Task list items (extension)', 'Autolinks', 'Emphasis and strong emphasis', 'Links', 'Images', 'Code spans', 'Fenced code blocks', 'Lists', 'Block quotes', 'Backslash escapes', 'Entity and numeric character references', 'Hard line breaks'])
		assert.ok(plain.some((x) => x.section === sec), sec);
});

it('붙여 넣는 페이지: 다시 그려도 보이는 글은 그대로 (script·style·제목 고리 빼고)', () => {
	const r = compare(htmlToMarkdown, rendered).filter((x) => x.k.startsWith('page-'));
	assert.equal(r.length, Object.keys(PAGES).length);
	const visible = (h) => {
		const root = parseHtml(h);
		const drop = (e) => {
			e.kids = e.kids.filter((k) => !(k.type === 'el' && (['script', 'style', 'head', 'title', 'input'].includes(k.name) || (k.name === 'a' && k.attrs.some(([n, v]) => n === 'class' && v === 'anchor')))));
			for (const k of e.kids) if (k.type === 'el') drop(k);
		};
		drop(root);
		const alt = [...h.matchAll(/alt="([^"]*)"/g)].map((m) => decodeEntities(m[1])).join('');
		return (textOf(root) + alt).replace(/\s+/g, '');
	};
	for (const x of r) assert.equal(visible(x.got), visible(x.html), x.k);
});

it('위키 페이지: 제목·번호 시작·중첩 목록·인용·언어 코드·정렬 표·할 일·그림', () => {
	assert.equal(
		htmlToMarkdown(PAGES.wiki),
		`# 배포 절차

운영 서버는 **순서대로** 내립니다. 자세한 건 [배포 문서](https://example.com/docs/deploy?a=1&b=2 "문서")를 보세요.

3. 트래픽을 뺀다
4. 새 버전을 올린다
   - 헬스 체크 \`/actuator/health\`
   - 로그 확인
5. 트래픽을 넣는다

> 주의: 금요일 배포 금지

\`\`\`bash
kubectl rollout restart deploy/api
kubectl rollout status deploy/api
\`\`\`

| 환경 | 노드 | 메모리 |
| :-- | :-: | --: |
| dev | 1 | 2Gi |
| prod \\| main | 3 | 8Gi |

- [x] 백업
- [ ] 공지

줄바꿈\\
둘째 줄 · *기울임* · ~~취소~~ · ![그림 \\[1\\]](<https://example.com/a b.png>)

***
`
	);
	// 다시 그린 표는 정렬이 그대로
	assert.match(rendered['page-wiki'].html, /<th align="left">환경<\/th>\n<th align="center">노드<\/th>\n<th align="right">메모리<\/th>/);
	assert.match(rendered['page-wiki'].html, /<li><input type="checkbox" checked="" disabled="" \/> 백업<\/li>/);
});

it('기호 막기·코드 펜스·Markdown 에 없는 태그', () => {
	assert.equal(htmlToMarkdown(PAGES.escape), '\\* 별표로 시작, 1. 번호처럼, # 샵, a_b_c 와 \\_강조\\_ 아님, \\[대괄호\\] 와 \\`백틱\\` 과 \\<태그\\>, 2\\*3\\*4\n\n\\+ 더하기\n\n\\---\n\n## 제목 \\#\n');
	assert.match(htmlToMarkdown(PAGES.code), /^코드 ``a `b` c`` 와 `` `x ``\n\n````\n```\n안의 펜스\n```\n````/);
	assert.equal(htmlToMarkdown(PAGES.keep), 'H<sub>2</sub>O, x<sup>2</sup>, <kbd>Ctrl</kbd>+<kbd>C</kbd>, <u>밑줄</u>, <mark>표시</mark>\n\n<details><summary>펼치기</summary>\n\n숨은 내용\n\n</details>\n');
	assert.equal(htmlToMarkdown(PAGES.keep, { unknown: 'text' }), 'H2O, x2, Ctrl+C, 밑줄, 표시\n\n**펼치기**\n\n숨은 내용\n'.replace('**펼치기**', '펼치기'));
	assert.equal(htmlToMarkdown('<ul><li>a</li></ul>', { bullet: '*' }), '* a\n');
	assert.equal(htmlToMarkdown('<p><a href="https://x.test">https://x.test</a></p>', { autolink: false }), '[https://x.test](https://x.test)\n');
	// 이어 붙은 같은 종류 목록은 기호를 바꿔 하나로 합쳐지지 않게
	assert.equal(htmlToMarkdown('<ul><li>a</li></ul><ul><li>b</li></ul><ol><li>c</li></ol><ol start="5"><li>d</li></ol>'), '- a\n\n* b\n\n1. c\n\n5) d\n');
	// ! 뒤 링크, 기울임 안 기울임
	assert.equal(htmlToMarkdown('<p>!<a href="/u">x</a> <em><em>y</em></em></p>'), '\\![x](/u) *_y_*\n');
	assert.equal(htmlToMarkdown(''), '\n');
	// 문서 편집기에서 복사: 감싼 <b style="font-weight:normal"> 는 굵게가 아니고, span 의 style 로 굵게·기울임·취소선, 항목마다 든 <p dir> 는 촘촘한 목록
	assert.equal(htmlToMarkdown(PAGES.docs), '## 회의록\n\n**결정**: 배포는 *목요일*, ~~금요일~~\n\n- 담당 A\n- 담당 B\n');
});

it('HTML 파서: 저절로 닫히는 태그·빈 요소·원문 태그·문자 참조', () => {
	const s = (h) => serialize(parseHtml(h));
	assert.equal(s('<p>a<p>b'), '<p>a</p><p>b</p>');
	assert.equal(s('<ul><li>a<li>b</ul>'), '<ul><li>a</li><li>b</li></ul>');
	assert.equal(s('<table><tr><td>1<td>2<tr><td>3</table>'), '<table><tr><td>1</td><td>2</td></tr><tr><td>3</td></tr></table>');
	assert.equal(s('<p>x<div>y</div>'), '<p>x</p><div>y</div>');
	assert.equal(s('<IMG SRC=a.png ALT="x &amp; y"><br/>'), '<img src="a.png" alt="x &amp; y"><br>');
	assert.equal(s('<script>if (a<b) x="</p>"</script>'), '<script>if (a<b) x="</p>"</script>');
	assert.equal(s('a</p>b'), 'a<p></p>b');
	assert.equal(decodeEntities('&lt;&#x41;&#66;&nbsp;&copy &unknown; &amp'), '<AB\u00a0© &unknown; &');
	assert.equal(decodeEntities('&#0;&#xD800;'), '\ufffd\ufffd');
	const x = parseHtml('<svg viewBox="0 0 1 1"><linearGradient id="g"/><path d="M0 0"/></svg>', { xml: true });
	assert.equal(serialize(x, { xml: true }), '<svg viewBox="0 0 1 1"><linearGradient id="g"/><path d="M0 0"/></svg>');
});
