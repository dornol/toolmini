// 웹 자산 확인 자료 (합성). SVG 는 편집기가 내보내는 꼴과 줄이기가 틀리기 쉬운 것(상속되는 기본값·참조되는 id·<style>·xml:space·호 플래그),
// HTML 은 메타 읽기가 틀리기 쉬운 것(대소문자·따옴표 없는 속성·문자 참조·body 안의 meta·svg 안의 title·주석 속 meta)
export const SVGS = {
  inkscape: null, // webasset.ts 의 SAMPLE_SVG
  illustrator: `<?xml version="1.0" encoding="utf-8"?>
<!-- Generator: Adobe Illustrator 27.0.0, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<svg version="1.1" id="Layer_1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px"
	 viewBox="0 0 100 100" style="enable-background:new 0 0 100 100;" xml:space="preserve">
<style type="text/css">
	.st0{fill:#E11D48;}
	.st1{fill:none;stroke:#0F172A;stroke-width:4.0000;stroke-miterlimit:10.0000;}
</style>
<g>
	<circle class="st0" cx="50.000000" cy="50.000000" r="30.123456"/>
	<polyline class="st1" points="20.000000,80.000000 50.000000,20.000000 80.000000,80.000000 	"/>
</g>
</svg>`,
  inherit: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40">
  <g fill-opacity="0.3" stroke-width="6" stroke="#000">
    <rect x="2" y="2" width="16" height="16" fill="#f00" fill-opacity="1" stroke-width="1"/>
    <rect x="22" y="2" width="16" height="16" fill="#00f"/>
  </g>
  <g stroke="#0a0" stroke-width="3"><line x1="2" y1="30" x2="38" y2="30" stroke="none"/><line x1="2" y1="36" x2="38" y2="36" stroke-linecap="butt"/></g>
</svg>`,
  refs: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 60 60">
  <defs>
    <clipPath id="c"><circle cx="30" cy="30" r="20"/></clipPath>
    <marker id="arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="#333"/></marker>
    <g id="dot"><circle r="3" fill="#f59e0b"/></g>
    <radialGradient id="rg"><stop offset="0%" stop-color="rgb(255,255,255)"/><stop offset="100%" stop-color="#0000ff"/></radialGradient>
    <g id="unused"></g>
  </defs>
  <rect width="60" height="60" fill="url(#rg)" clip-path="url(#c)"/>
  <use xlink:href="#dot" x="10" y="10"/>
  <use href="#dot" x="50" y="50" transform="rotate(45.000000 50 50) translate(0.0000,0)"/>
  <path d="M5 55 L 30 40" stroke="#333" stroke-width="2" marker-end="url(#arrow)"/>
</svg>`,
  style: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30"><style>#a{fill:#16a34a} .b{opacity:.5}</style><rect id="a" width="14" height="30"/><rect class="b" id="z" x="16" width="14" height="30" fill="#000"/></svg>`,
  arcs: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><path fill="none" stroke="#7c3aed" stroke-width="3" d="M10,40 a15,15 0 0,1 30,0 a15 15 0 1 0 30 0 A 10.5 10.5 0 0 1 95.25 40"/><path d="M10 10h20v5h-20zM40 10c5-5 15-5 20 0s15 5 20 0" stroke="#000" fill="none"/><polygon points="85,5 95,5 90,15" fill="#dc2626"/></svg>`,
  text: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 30" xml:space="preserve"><rect width="120" height="30" fill="#fde68a"/><text x="4" y="20" font-family="monospace" font-size="14" fill="#111">a    b  <tspan fill="#b91c1c">c</tspan></text></svg>`,
  sketch: `<svg width="48px" height="48px" viewBox="0 0 48 48" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:sketch="http://www.bohemiancoding.com/sketch/ns">
    <title>icon/check</title>
    <desc>Created with Sketch.</desc>
    <g id="Page-1" stroke="none" stroke-width="1" fill="none" fill-rule="evenodd" sketch:type="MSPage">
        <g id="check" sketch:type="MSArtboardGroup" fill="#059669">
            <path d="M18.0000001,32.1700001 L9.8300001,24.0000001 L7.0000001,26.8300001 L18.0000001,37.8300001 L42.0000001,13.8300001 L39.1700001,11.0000001 Z" id="Shape" sketch:type="MSShapeGroup"></path>
        </g>
    </g>
</svg>`
};

export const HTMLS = {
  basic: `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>제목 &amp; 부제</title>
<meta name="description" content="설명입니다">
<meta property="og:title" content="OG &quot;제목&quot;"><meta property="og:image" content="https://example.com/a.png">
<meta property="og:image" content="https://example.com/b.png"><meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="/page"><link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="apple-touch-icon" href="/apple.png">
<base href="https://example.com/dir/"></head><body><p>x</p></body></html>`,
  messy: `<HTML LANG=en><HEAD><META CHARSET=euc-kr><TITLE>  여러
  줄 제목 </TITLE>
<META PROPERTY=og:title CONTENT=따옴표없음>
<meta property='og:description' content='작은따옴표 &lt;b&gt;'>
<meta name="OG:Image" content="/rel.png">
<!-- <meta property="og:url" content="https://comment.example/"> -->
<meta content="https://example.com/x" property="og:url">
<meta property="og:locale" content=""><meta property="og:type">
<link REL="Shortcut Icon" HREF="fav.png">
<svg><title>svg 안 제목</title></svg>
</HEAD><body><div><meta name="twitter:title" content="본문 속"></div><script type="application/ld+json">{"@type":"Article"}</script><title>두 번째</title></body></HTML>`,
  noHead: `<meta property="og:title" content="머리 없음"><p>글 <meta name="description" content="문단 속"></p>`,
  equiv: `<html><head><meta http-equiv="Content-Type" content="text/html; charset=Shift_JIS"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#0ea5e9"><link rel="manifest" href="/m.json"></head></html>`
};
