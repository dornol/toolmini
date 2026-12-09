<script lang="ts">
	import { browser } from '$app/env';
	import { Marked } from 'marked';
	import { markedHighlight } from 'marked-highlight';
	import hljs from 'highlight.js/lib/common';
	import hljsCss from 'highlight.js/styles/github.css?raw';
	import DOMPurify from 'dompurify';
	import DropZone from '#lib/DropZone.svelte';
	import { docStyle } from './doc-style';

	const marked = new Marked(
		{ gfm: true, breaks: false },
		markedHighlight({
			emptyLangClass: 'hljs',
			langPrefix: 'hljs language-',
			highlight(code, lang) {
				const language = hljs.getLanguage(lang) ? lang : 'plaintext';
				return hljs.highlight(code, { language }).value;
			}
		})
	);

	const SAMPLE = `# 문서 제목

Markdown을 작성하면 오른쪽에 바로 미리보기가 나오고, **PDF로 저장** 버튼으로 내보낼 수 있습니다.

## 기능
- GFM 지원: 표, 체크리스트, ~~취소선~~
- 코드 하이라이팅
- 한 줄에 \`\\pagebreak\` 를 쓰면 페이지 나눔

- [x] 작성
- [ ] 저장

| 이름 | 설명 |
|------|------|
| bcrypt | 비밀번호 해시 |
| sha256 | 범용 해시 |

\`\`\`ts
function hello(name: string) {
  return \`Hello, \${name}!\`;
}
\`\`\`

> 모든 변환은 브라우저 안에서만 처리됩니다.

\\pagebreak

## 두 번째 페이지
내용…
`;

	let source = $state(SAMPLE);
	let filename = $state('document');
	let pageSize = $state('A4');
	let margin = $state('18mm');
	let fontSize = $state(14);
	let pageNumbers = $state(false);

	let html = $derived.by(() => {
		if (!browser) return '';
		const pre = source.replace(/^\s*\\pagebreak\s*$/gm, '\n<div class="pagebreak"></div>\n');
		return DOMPurify.sanitize(marked.parse(pre, { async: false }));
	});
	let css = $derived(hljsCss + docStyle({ pageSize, margin, fontSize, pageNumbers }));

	let frame = $state<HTMLIFrameElement>();
	let frameReady = $state(false);
	const shell = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>document</title><style id="s"></style></head><body></body></html>`;

	// hydration 전에 iframe 로드가 끝나 onload를 놓친 경우 대비
	$effect(() => {
		if (frame?.contentDocument?.getElementById('s')) frameReady = true;
	});

	// 내용/스타일이 바뀌면 iframe 문서만 갱신 (srcdoc 재로드 없이 → 스크롤 유지)
	$effect(() => {
		const doc = frame?.contentDocument;
		const style = frameReady ? doc?.getElementById('s') : null;
		if (!doc || !style) return;
		style.textContent = css;
		doc.body.innerHTML = html;
	});

	function printPdf() {
		const win = frame?.contentWindow;
		if (!win) return;
		const name = filename.trim() || 'document';
		// 브라우저는 인쇄 대화상자의 기본 파일명으로 문서 title을 사용한다
		const prevTitle = document.title;
		win.document.title = name;
		document.title = name;
		const restore = () => {
			document.title = prevTitle;
			win.removeEventListener('afterprint', restore);
		};
		win.addEventListener('afterprint', restore);
		win.focus();
		win.print();
	}

	function downloadHtml() {
		const title = filename.replace(/[<>&]/g, '');
		const doc = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${title}</title><style>${css}</style></head><body>${html}</body></html>`;
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([doc], { type: 'text/html' }));
		a.download = `${filename || 'document'}.html`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	}

	async function onfiles([f]: File[]) {
		source = await f.text();
		filename = f.name.replace(/\.(md|markdown|txt)$/i, '');
	}
</script>

<h1>Markdown → PDF</h1>
<p class="lead">
	작성하거나 .md 파일을 올린 뒤 <strong>PDF로 저장</strong>을 누르면 인쇄 대화상자가 열립니다. 대상을
	<strong>「PDF로 저장」</strong>으로 고르세요. (텍스트 선택·검색이 되는 진짜 PDF)
</p>
<p class="hint" style="margin:-1rem 0 1.25rem">
	인쇄 대화상자에 날짜·URL 머리글이 보이면 (Firefox, 구버전 브라우저) 「머리글과 바닥글」 옵션을 꺼주세요.
</p>

<section class="panel">
	<div class="row">
		<input type="text" bind:value={filename} placeholder="파일명" style="width:14rem" aria-label="파일명" />
		<select bind:value={pageSize} style="width:auto" aria-label="용지">
			<option value="A4">A4</option>
			<option value="A5">A5</option>
			<option value="letter">Letter</option>
			<option value="A4 landscape">A4 가로</option>
		</select>
		<select bind:value={margin} style="width:auto" aria-label="여백">
			<option value="10mm">여백 좁게</option>
			<option value="18mm">여백 보통</option>
			<option value="25mm">여백 넓게</option>
		</select>
		<select bind:value={fontSize} style="width:auto" aria-label="글자 크기">
			{#each [12, 13, 14, 15, 16] as s (s)}<option value={s}>{s}px</option>{/each}
		</select>
		<label class="inline"><input type="checkbox" bind:checked={pageNumbers} /> 페이지 번호</label>
		<span class="spacer"></span>
		<button class="secondary" onclick={downloadHtml}>HTML 저장</button>
		<button onclick={printPdf} disabled={!frameReady}>PDF로 저장</button>
	</div>
	<div style="margin-top:.75rem">
		<DropZone {onfiles} accept=".md,.markdown,.txt,text/markdown,text/plain" label=".md 파일을 끌어다 놓거나 클릭해서 열기" />
	</div>
</section>

<div class="editor">
	<textarea bind:value={source} spellcheck="false" aria-label="Markdown"></textarea>
	<iframe bind:this={frame} srcdoc={shell} title="미리보기" onload={() => (frameReady = true)}></iframe>
</div>

<style>
	.editor {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
		height: calc(100vh - 290px);
		min-height: 480px;
	}
	.editor textarea {
		height: 100%;
		resize: none;
		background: var(--panel);
		line-height: 1.6;
		padding: 1rem;
	}
	iframe {
		width: 100%;
		height: 100%;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: #fff;
	}
	@media (max-width: 900px) {
		.editor {
			grid-template-columns: 1fr;
			height: auto;
		}
		.editor textarea,
		iframe {
			height: 60vh;
		}
	}
</style>
