import { it } from 'vitest';
// webasset.ts: SVG 줄이기·data URI·파비콘 세트·OG 메타. 브라우저 셋(Chromium·Firefox·WebKit)이 원래와 줄인 SVG 를 같게 그리는지, 파비콘을 node 에서 만든 픽셀 그대로 푸는지,
// 메타를 DOMParser 와 같게 읽는지 (tests/fixtures/webasset/make-browser.sh), ICO·PNG 를 Pillow·ImageMagick 이 읽는지 (make.sh)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as W from '../../src/lib/webasset.ts';
import { SVGS, HTMLS } from '../fixtures/webasset/cases.mjs';

const FX = 'tests/fixtures/webasset/';

it('세 브라우저 저장본: 줄인 SVG·data URI 가 같게 그려지고 대조군은 다르게, 파비콘 픽셀, 메타 읽기 (make-browser.sh)', async () => {
	const { checkBrowsers, BROWSERS } = await import('../fixtures/webasset/check.mjs');
	const all = await checkBrowsers(FX);
	assert.equal(all.length, 3);
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-wa-'));
	try {
		const J = (b) => JSON.parse(fs.readFileSync(`${FX}browser-${b}.json`, 'utf8'));
		const breaks = [
			(o) => (o.svg.refs.min = { max: 200, n: 40 }),
			(o) => (o.svg.arcs.uri = { max: 30, n: 1 }),
			(o) => (o.svg.inherit.bad = { max: 0, n: 0 }),
			(o) => (o.svg.sketch.ink = 10),
			(o) => (o.fav['favicon.ico'].w = 32),
			(o) => (o.fav['apple-touch-icon.png'].corner = [0, 0, 0, 0]),
			(o) => o.meta.messy.tags.pop(),
			(o) => (o.meta.noHead.tags[1].inBody = false),
			(o) => (o.meta.basic.title = '제목 &amp; 부제')
		];
		for (const [i, f] of breaks.entries()) {
			for (const b of BROWSERS) {
				const o = J(b);
				f(o);
				fs.writeFileSync(path.join(dir, `browser-${b}.json`), JSON.stringify(o));
			}
			await assert.rejects(checkBrowsers(dir), assert.AssertionError, `고장 ${i}`);
		}
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

it('세 브라우저의 /web 화면: 서식 붙여 넣기·SVG·data URI·파비콘 zip(PNG 는 node 와 바이트까지 같음)·점검 (make-browser.sh 의 page.mjs)', async () => {
	const { checkPages, BROWSERS } = await import('../fixtures/webasset/check.mjs');
	assert.equal((await checkPages(FX)).length, 3);
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-wp-'));
	try {
		const J = (b) => JSON.parse(fs.readFileSync(`${FX}page-${b}.json`, 'utf8'));
		const breaks = [
			(o) => (o.md.md = o.md.md.replace('**', '')),
			(o) => (o.favPng.entries['favicon-32x32.png'].sha256 = '0'),
			(o) => delete o.favSvg.entries['icon.svg'],
			(o) => o.meta.findings.pop(),
			(o) => o.errors.push('x'),
			(o) => (o.svg = { error: 'TimeoutError' })
		];
		for (const [i, f] of breaks.entries()) {
			for (const b of BROWSERS) {
				const o = J(b);
				f(o);
				fs.writeFileSync(path.join(dir, `page-${b}.json`), JSON.stringify(o));
			}
			await assert.rejects(checkPages(dir), assert.AssertionError, `고장 ${i}`);
		}
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

it('파비콘을 Pillow 12·ImageMagick 7 이 읽는다 (make.sh)', () => {
	const t = fs.readFileSync(FX + 'decoders.txt', 'utf8');
	assert.match(t, /^ico sizes \[\(16, 16\), \(32, 32\), \(48, 48\)\]$/m);
	assert.match(t, /^apple-touch-icon\.png PNG \(180, 180\) RGB$/m);
	assert.match(t, /^maskable-512x512\.png PNG \(512, 512\) RGB$/m);
	assert.match(t, /^android-chrome-512x512\.png PNG \(512, 512\) RGBA$/m);
	assert.match(t, /^manifest icons \[\('192x192', 'any'\), \('512x512', 'any'\), \('512x512', 'maskable'\)\]$/m);
	assert.deepEqual(t.match(/^ImageMagick PNG \d+x\d+ srgba/gm).length, 3);
	// Pillow 가 푼 48 의 가운데 = 브라우저가 푼 것
	const chromium = JSON.parse(fs.readFileSync(FX + 'browser-chromium.json', 'utf8'));
	assert.match(t, new RegExp(`^ico \\(48, 48\\) RGBA \\(${chromium.fav['favicon.ico'].mid.join(', ')}\\)$`, 'm'));
});

it('SVG 줄이기: 편집기 흔적·기본값·쓰이지 않는 id 를 지우고, 상속·참조·<style>·글 공백은 지킨다', () => {
	const ink = W.optimizeSvg(W.SAMPLE_SVG);
	assert.equal(ink.svg, '<svg width="64" height="64" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="grad1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:#2563eb;stop-opacity:1"/><stop offset="1" style="stop-color:#7c3aed;stop-opacity:1"/></linearGradient></defs><rect width="64" height="64" rx="14.222" fill="url(#grad1)"/><path d="M18 22 46 22 46 28 35.5 28 35.5 46 28.5 46 28.5 28 18 28Z" fill="#fff"/></svg>');
	assert.ok(ink.after < ink.before / 3);
	assert.ok(ink.removed.includes('<sodipodi:namedview>') && ink.removed.includes('xmlns:inkscape'));
	// 부모가 fill-opacity·stroke-width 를 정했으면 자식의 기본값은 남긴다
	const inh = W.optimizeSvg(SVGS.inherit).svg;
	assert.match(inh, /<rect x="2" y="2" width="16" height="16" fill="#f00" fill-opacity="1" stroke-width="1"\/>/);
	assert.match(inh, /<line x1="2" y1="30" x2="38" y2="30" stroke="none"\/>/);
	assert.match(inh, /<line x1="2" y1="36" x2="38" y2="36"\/>/, 'butt 는 기본값이고 위에서 정하지 않음');
	// 참조되는 id 와 xlink 는 남기고, 쓰이지 않는 빈 g 는 지움
	const refs = W.optimizeSvg(SVGS.refs).svg;
	for (const id of ['c', 'arrow', 'dot', 'rg']) assert.match(refs, new RegExp(`id="${id}"`));
	assert.doesNotMatch(refs, /unused/);
	assert.match(refs, /xmlns:xlink=/);
	assert.match(refs, /stop-color="#fff"/);
	assert.match(refs, /transform="rotate\(45 50 50\) translate\(0,0\)"/);
	// <style> 이 있으면 id 를 건드리지 않음
	assert.match(W.optimizeSvg(SVGS.style).svg, /id="a".*id="z"/);
	// 글 공백
	assert.match(W.optimizeSvg(SVGS.text).svg, />a {4}b {2}<tspan/);
	// Illustrator: enable-background, x·y 0px, version, 빈 xlink
	const ai = W.optimizeSvg(SVGS.illustrator);
	assert.doesNotMatch(ai.svg, /enable-background|version=|x="0px"|xmlns:xlink/);
	assert.match(ai.svg, /points="20,80 50,20 80,80"/);
	// Sketch: <title> 은 남기고(접근성), 옵션이면 지움
	assert.match(W.optimizeSvg(SVGS.sketch).svg, /<title>icon\/check<\/title>/);
	assert.doesNotMatch(W.optimizeSvg(SVGS.sketch, { title: true }).svg, /<title>|<desc>/);
	assert.doesNotMatch(W.optimizeSvg(SVGS.sketch, { dims: true }).svg, /width="48px"/);
	assert.match(W.optimizeSvg('<p>x</p>').error, /<svg> 요소가 없습니다/);
	// 편집기 흔적 끄면 주석·namespace 는 그대로
	assert.match(W.optimizeSvg(W.SAMPLE_SVG, { editor: false }).svg, /sodipodi:namedview/);
});

it('path 줄이기: 같은 명령 글자 빼기, 숫자 붙여 쓰기, 호 플래그, 소수 자리', () => {
	const t = (d, p = 3) => W.minifyPath(d, p);
	assert.equal(t('M 10,20 L 30.5 -0.5 l .5.5 z m1 1'), 'M10 20 30.5-.5l.5.5zm1 1');
	assert.equal(t('M0 0a5 5 0 0 1 10 0a5 5 0 1010 0'), 'M0 0a5 5 0 0 1 10 0 5 5 0 1 0 10 0');
	assert.equal(t('M 0.5 0.5 0.25 0.25'), 'M.5.5.25.25');
	assert.equal(t('M1e2 1E-3 h0.0001'), 'M100 .001h0');
	assert.equal(t('M 1.23456 2', 1), 'M1.2 2');
	assert.equal(t('M0 0 C 1 2 3 4 5 6 C 7 8 9 10 11 12'), 'M0 0C1 2 3 4 5 6 7 8 9 10 11 12');
	assert.equal(t('nonsense'), 'nonsense', '못 읽는 d 는 그대로');
	assert.deepEqual(W.parsePath('M0 0a1 1 0 2 0 1 1'), null, '호 플래그는 0·1 만');
	assert.equal(W.fmtNum(-0.0001, 3), '0');
	assert.equal(W.fmtNum(-0.5, 3), '-.5');
	assert.equal(W.fmtNum(100, 3), '100');
});

it('data URI: SVG 는 % 인코딩(# % " 와 비 ASCII 만), 다른 파일은 base64', () => {
	assert.equal(W.svgDataUri('<svg xmlns="http://www.w3.org/2000/svg">\n  <path fill="#f00" d="M0 0"/>\n</svg>'), "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><path fill='%23f00' d='M0 0'/></svg>");
	assert.equal(W.svgDataUri('<svg><text>한 "a"  b</text></svg>'), 'data:image/svg+xml,<svg><text>%ED%95%9C %22a%22  b</text></svg>');
	assert.equal(W.base64DataUri(new Uint8Array([0, 255, 1]), 'application/octet-stream'), 'data:application/octet-stream;base64,AP8B');
	const uses = W.dataUriUses('data:image/png;base64,AA', 'image/png').map((u) => u.label);
	assert.deepEqual(uses, ['HTML <img>', 'CSS 배경', 'Markdown', 'data URI']);
	assert.ok(W.dataUriUses('data:font/woff2;base64,AA', 'font/woff2').some((u) => u.label === 'CSS @font-face'));
});

it('파비콘 세트: 파일 이름·크기·매니페스트·HTML, 알파를 곱해 줄여 가장자리가 검게 번지지 않음', async () => {
	const { decodePngRgba } = await import('../fixtures/webasset/png.mjs');
	// 빨간 반쪽 + 투명 반쪽: 줄여도 경계의 반투명 점은 빨강 (검게 섞이면 안 됨)
	const src = { w: 64, h: 64, data: new Uint8Array(64 * 64 * 4) };
	for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if (x < 33) src.data.set([255, 0, 0, 255], (y * 64 + x) * 4);
	const s = W.fitSquare(src, 16);
	const edge = s.data.slice((8 * 16 + 8) * 4, (8 * 16 + 8) * 4 + 4);
	assert.deepEqual([...edge], [255, 0, 0, 64]);
	// 가로로 긴 그림은 가운데로, 위아래 투명
	const wide = W.fitSquare({ w: 4, h: 2, data: new Uint8Array(32).fill(255) }, 8);
	assert.equal(wide.data[3], 0);
	assert.equal(wide.data[(4 * 8 + 4) * 4 + 3], 255);
	// 배경 깔기·여백
	const bg = W.fitSquare(src, 20, 0.1, [0, 0, 255]);
	assert.deepEqual([...bg.data.slice(0, 4)], [0, 0, 255, 255]);
	const files = W.faviconSet(src, { name: '내 앱', themeColor: '#123456', svg: '<svg/>', base: '/app' });
	assert.deepEqual(files.map((f) => f.name), ['favicon.ico', 'favicon-16x16.png', 'favicon-32x32.png', 'apple-touch-icon.png', 'android-chrome-192x192.png', 'android-chrome-512x512.png', 'maskable-512x512.png', 'icon.svg', 'site.webmanifest']);
	const png = (n) => decodePngRgba(Buffer.from(files.find((f) => f.name === n).data));
	assert.equal(png('android-chrome-192x192.png').w, 192);
	// apple-touch-icon 은 불투명 (투명하면 iOS 가 검게 채움)
	assert.ok(png('apple-touch-icon.png').data.every((v, i) => i % 4 !== 3 || v === 255));
	const man = JSON.parse(files.at(-1).data);
	assert.equal(man.name, '내 앱');
	assert.equal(man.icons[0].src, '/app/android-chrome-192x192.png');
	assert.equal(man.icons[2].purpose, 'maskable');
	assert.equal(man.start_url, '/app');
	const html = W.faviconHtml({ svg: '<svg/>', base: '/app/', themeColor: '#123456' });
	assert.match(html, /<link rel="icon" href="\/app\/favicon\.ico" sizes="48x48">\n<link rel="icon" href="\/app\/icon\.svg" type="image\/svg\+xml">/);
	assert.match(W.faviconHtml(), /favicon-32x32\.png/);
	assert.match(html, /<meta name="theme-color" content="#123456">/);
	// ICO 머리: 3개, 16·32·48
	const ico = files[0].data;
	assert.deepEqual([ico[4], ico[6], ico[22], ico[38]], [3, 16, 32, 48]);
});

it('OG 메타: 미리보기 카드 값, 흔한 실수, 채운 조각', () => {
	const m = W.readMeta(W.SAMPLE_HTML);
	const c = W.card(m, 'https://blog.example.com/boot4');
	assert.equal(c.title, 'Spring Boot 4 로 올리며 겪은 일');
	assert.equal(c.image, 'https://blog.example.com/images/boot4-cover.png');
	assert.equal(c.site, 'blog.example.com');
	assert.equal(c.large, true);
	const f = W.metaFindings(m);
	const has = (key, re, level) => assert.ok(f.some((x) => x.key === key && re.test(x.title) && (!level || x.level === level)), `${key} ${re}`);
	has('og:image', /상대 주소/, 'bad');
	has('og:url', /<body> 안의 메타/, 'warn');
	has('og:type', /name 으로/, 'info');
	has('og:image:width', /width·height 없음/);
	has('twitter:card', /없음/);
	has('title', /60자/);
	assert.match(f.find((x) => x.key === 'og:image').fix, /https:\/\/도메인\/images\/boot4-cover\.png/);
	assert.match(W.metaFindings(m, 'https://blog.example.com/boot4').find((x) => x.key === 'og:image').fix, /https:\/\/blog\.example\.com\/images\/boot4-cover\.png/);
	const snip = W.metaSnippet(m, 'https://blog.example.com/boot4');
	assert.match(snip, /<meta property="og:image" content="https:\/\/blog\.example\.com\/images\/boot4-cover\.png">/);
	assert.match(snip, /<meta name="twitter:card" content="summary_large_image">/);
	assert.match(snip, /<meta property="og:type" content="article">/);
	// base href 로 상대 주소 풀기, 여러 og:image 는 첫 것
	const b = W.readMeta(HTMLS.basic);
	assert.equal(W.card(b).url, 'https://example.com/page');
	assert.equal(W.card(b).image, 'https://example.com/a.png');
	assert.equal(b.title, '제목 & 부제');
	assert.equal(W.metaValue(b, 'og:title'), 'OG "제목"');
	// 지저분한 HTML: 주석 속 meta 는 없음, svg 안 title 은 셈하지 않음, 대소문자 키
	const x = W.readMeta(HTMLS.messy);
	assert.equal(x.title, '여러 줄 제목');
	assert.equal(x.titles, 2);
	assert.equal(W.metaValue(x, 'og:url'), 'https://example.com/x');
	assert.equal(W.metaValue(x, 'og:image'), '/rel.png');
	assert.equal(x.charset, 'euc-kr');
	assert.equal(x.jsonLd, 1);
	assert.ok(W.metaFindings(x).some((y) => /<title> 이 2개/.test(y.title)));
	const e = W.readMeta(HTMLS.equiv);
	assert.equal(e.charset, 'Shift_JIS');
	assert.equal(e.themeColor, '#0ea5e9');
	assert.equal(e.manifest, '/m.json');
	assert.ok(W.metaFindings(e).some((y) => y.key === 'robots' && y.level === 'warn'));
	// 다 갖춘 페이지
	const good = W.readMeta(`<html lang="ko"><head><title>짧은 제목</title><meta name="viewport" content="width=device-width"><meta name="description" content="설명"><link rel="canonical" href="https://e.com/p"><link rel="icon" href="/f.ico">
<meta property="og:type" content="website"><meta property="og:title" content="t"><meta property="og:url" content="https://e.com/p"><meta property="og:image" content="https://e.com/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="a"><meta name="twitter:card" content="summary_large_image"></head></html>`);
	assert.deepEqual(W.metaFindings(good).map((y) => y.level), ['ok']);
	assert.ok(W.metaFindings(W.readMeta('<meta property="og:image" content="https://e.com/a.svg">')).some((y) => /SVG/.test(y.title) && y.level === 'bad'));
	assert.ok(W.metaFindings(W.readMeta('<meta property="og:image" content="https://e.com/a.png"><meta property="og:image:width" content="100"><meta property="og:image:height" content="100">')).some((y) => /200×200/.test(y.title)));
});
