/** 미리보기 iframe / 인쇄 문서에 들어가는 스타일 (사이트 테마와 무관하게 항상 밝은 문서) */
export function docStyle(opts: { pageSize: string; margin: string; fontSize: number; pageNumbers: boolean }) {
	// 페이지 여백 박스(@top-*, @bottom-*)를 직접 지정하면 브라우저 기본 머리글/바닥글(날짜·제목·URL)이 빠진다
	const bottom = opts.pageNumbers
		? `content: counter(page) " / " counter(pages); font-family: sans-serif; font-size: 9pt; color: #8c959f;`
		: `content: "";`;
	return `
@page {
	size: ${opts.pageSize}; margin: ${opts.margin};
	@top-left { content: ""; } @top-center { content: ""; } @top-right { content: ""; }
	@bottom-left { content: ""; } @bottom-center { ${bottom} } @bottom-right { content: ""; }
}
html { background: #fff; }
body {
	margin: 0; color: #1f2328; background: #fff;
	font-family: -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Pretendard', 'Noto Sans KR', 'Malgun Gothic', 'Segoe UI', Helvetica, Arial, sans-serif;
	font-size: ${opts.fontSize}px; line-height: 1.65; word-wrap: break-word;
	-webkit-print-color-adjust: exact; print-color-adjust: exact;
}
@media screen { body { padding: 32px 40px; } }
h1, h2, h3, h4, h5, h6 { margin: 1.4em 0 0.6em; font-weight: 700; line-height: 1.3; break-after: avoid; }
h1 { font-size: 2em; padding-bottom: .3em; border-bottom: 1px solid #d1d9e0; }
h2 { font-size: 1.5em; padding-bottom: .3em; border-bottom: 1px solid #d1d9e0; }
h3 { font-size: 1.25em; }
body > :first-child { margin-top: 0; }
p, ul, ol, blockquote, table, pre { margin: 0 0 1em; }
a { color: #0969da; }
img { max-width: 100%; break-inside: avoid; }
.img-missing { display: inline-block; padding: .3em .7em; border: 1px dashed #cf222e; border-radius: 4px; color: #cf222e; font-size: .85em; }
hr { border: 0; border-top: 1px solid #d1d9e0; margin: 1.5em 0; }
blockquote { padding: 0 1em; color: #59636e; border-left: .25em solid #d1d9e0; }
code { font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace; font-size: .88em; background: #eff1f3; padding: .15em .35em; border-radius: 4px; }
pre { background: #f6f8fa; padding: 14px 16px; border-radius: 6px; overflow-x: auto; break-inside: avoid; }
pre code, pre code.hljs { background: none; padding: 0; overflow: visible; font-size: .85em; white-space: pre-wrap; }
table { border-collapse: collapse; width: auto; break-inside: avoid; }
th, td { border: 1px solid #d1d9e0; padding: 6px 12px; }
th { background: #f6f8fa; font-weight: 600; }
tr:nth-child(2n) td { background: #fafbfc; }
li + li { margin-top: .25em; }
li > input[type=checkbox] { margin-right: .4em; }
.pagebreak { break-after: page; height: 0; }
.mermaid-diagram { break-inside: avoid; text-align: center; margin: 1.2em 0; }
.mermaid-diagram svg { max-width: 100%; height: auto; }
.mermaid-src { text-align: left; }
.mermaid-message { color: #cf222e; font-size: 0.85em; text-align: left; margin-bottom: 0.4em; }
@media screen { .pagebreak { border-top: 2px dashed #c0c7cf; margin: 2em 0; } .pagebreak::after { content: '— 페이지 나눔 —'; display:block; text-align:center; color:#8c959f; font-size:12px; } }
`;
}
