// site.ts: 페이지 메타·JSON-LD·sitemap·robots·llms.txt (가상 도구 목록으로)
import { it } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as S from '../../src/lib/site.ts';

const tools = [
	{ slug: 'alpha', name: 'Alpha 변환', desc: 'A 를 B 로 <바꾸기> & 되돌리기', category: '텍스트', keywords: 'alpha 알파' },
	{ slug: 'beta', name: 'Beta', desc: '두 번째', category: '네트워크' },
	{ slug: 'gamma', name: 'Gamma', desc: '세 번째', category: '텍스트' }
];

it('홈: WebSite, canonical 은 사이트 주소', () => {
	const m = S.pageMeta('/');
	assert.equal(m.canonical, S.SITE_URL + '/');
	assert.equal(m.image, S.SITE_URL + '/og.png');
	assert.equal(JSON.parse(m.jsonLd)['@type'], 'WebSite');
});

it('도구: 제목·설명·canonical, WebApplication JSON-LD 는 </script> 로 끊기지 않는다', () => {
	const m = S.pageMeta('/', tools[0]);
	assert.equal(m.title, 'Alpha 변환 · toolmini');
	assert.equal(m.canonical, S.SITE_URL + '/alpha/');
	assert.match(m.description, /^A 를 B 로 <바꾸기> & 되돌리기 — 서버 없이/);
	assert.ok(!m.jsonLd.includes('<'));
	const ld = JSON.parse(m.jsonLd);
	assert.equal(ld['@type'], 'WebApplication');
	assert.equal(ld.description, tools[0].desc);
	assert.equal(ld.offers.price, '0');
	assert.equal(ld.keywords, 'alpha 알파');
	assert.equal(S.ldJson({ s: '</script><b>' }), '{"s":"\\u003c/script>\\u003cb>"}');
});

it('하위 경로 배포: base 를 붙인다', () => {
	const m = S.pageMeta('/repo/', tools[1]);
	assert.equal(m.canonical, S.SITE_URL + '/repo/beta/');
	assert.equal(m.image, S.SITE_URL + '/repo/og.png');
});

it('sitemap: 홈 + 도구, XML 이스케이프', () => {
	const xml = S.sitemapXml('/', [...tools, { slug: 'a&b', name: 'x', desc: 'x', category: 'x' }]);
	const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
	assert.deepEqual(locs, ['/', '/alpha/', '/beta/', '/gamma/', '/a&amp;b/'].map((p) => S.SITE_URL + p));
	assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
});

it('robots: 모두 허용하고 sitemap 위치', () => {
	const r = S.robotsTxt('/');
	assert.match(r, /^User-agent: \*\nAllow: \/$/m);
	assert.match(r, new RegExp(`^Sitemap: ${S.SITE_URL}/sitemap\\.xml$`, 'm'));
	assert.doesNotMatch(r, /Disallow: \//);
});

it('llms.txt: 분류별 링크 목록', () => {
	const t = S.llmsTxt('/', tools);
	assert.match(t, /^# toolmini\n\n> /);
	assert.ok(t.indexOf('## 텍스트') < t.indexOf('## 네트워크'));
	assert.match(t, new RegExp(`## 텍스트\\n\\n- \\[Alpha 변환\\]\\(${S.SITE_URL}/alpha/\\): A 를 B 로 <바꾸기> & 되돌리기\\n- \\[Gamma\\]`));
});

it('static/robots.txt 를 두지 않는다 (라우트와 겹침), og.png 는 1200×630', () => {
	const root = new URL('../../', import.meta.url).pathname;
	assert.ok(!fs.existsSync(root + 'static/robots.txt'));
	const png = fs.readFileSync(root + 'static/og.png');
	assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
});

it('사이드바 맨 아래: 소스 저장소 링크(새 탭, noopener)와 라이선스', () => {
	assert.match(S.SOURCE_URL, /^https:\/\/github\.com\/[\w.-]+\/toolmini$/);
	const layout = fs.readFileSync(new URL('../../src/routes/+layout.svelte', import.meta.url), 'utf8');
	assert.match(layout, /<a href=\{SOURCE_URL\} target="_blank" rel="noopener noreferrer"[^>]*aria-label="소스 코드 \(GitHub, 새 탭\)"/);
	assert.match(layout, /licenses\.txt/);
});
