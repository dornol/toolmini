<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import { untrack } from 'svelte';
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
				// mermaid는 아래 렌더러가 원문을 직접 이스케이프하므로 손대지 않는다
				if (lang?.trim().toLowerCase() === 'mermaid') return code;
				const language = hljs.getLanguage(lang) ? lang : 'plaintext';
				return hljs.highlight(code, { language }).value;
			}
		})
	);
	// ```mermaid 블록은 나중에 SVG로 바꾸기 위해 원본만 담아 둔다 (false면 기본 코드 렌더러로)
	const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
	marked.use({
		renderer: {
			code(token) {
				if (token.lang?.trim().toLowerCase() !== 'mermaid') return false;
				return `<div class="mermaid-diagram"><pre class="mermaid-src">${escapeHtml(token.text)}</pre></div>\n`;
			}
		}
	});

	const SAMPLE = `# 문서 제목

Markdown을 작성하면 오른쪽에 바로 미리보기가 나오고, **PDF로 저장** 버튼으로 내보낼 수 있습니다.

## 기능
- GFM 지원: 표, 체크리스트, ~~취소선~~
- 코드 하이라이팅, mermaid 다이어그램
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

\`\`\`mermaid
flowchart LR
  A[Markdown 작성] --> B{미리보기 확인}
  B -->|수정| A
  B -->|완료| C[PDF로 저장]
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
		// 렌더 상태(diagramStatus)를 읽고 쓰므로 이 effect의 의존성이 되지 않게 한다
		pending = untrack(() => renderMermaid(doc));
	});

	// ── mermaid: 다이어그램이 있을 때만 라이브러리를 불러온다 ──
	type Mermaid = typeof import('mermaid').default;
	let mermaidLib: Promise<Mermaid> | null = null;
	const svgCache = new Map<string, { svg: string } | { error: string }>();
	let generation = 0;
	let pending: Promise<void> = Promise.resolve();
	let diagramStatus = $state<{ total: number; errors: number; loading: boolean }>({ total: 0, errors: 0, loading: false });

	function loadMermaid() {
		mermaidLib ??= import('mermaid').then(({ default: m }) => {
			m.initialize({
				startOnLoad: false,
				securityLevel: 'strict',
				theme: 'default',
				fontFamily: "-apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif"
			});
			return m;
		});
		return mermaidLib;
	}

	async function renderMermaid(doc: Document) {
		const blocks = [...doc.querySelectorAll<HTMLElement>('.mermaid-diagram')];
		const gen = ++generation;
		diagramStatus = { total: blocks.length, errors: 0, loading: false };
		if (!blocks.length) return;
		// 캐시에 있으면 바로 채워서 타이핑 중 깜빡임을 줄인다
		const todo: [HTMLElement, string][] = [];
		for (const el of blocks) {
			const code = el.querySelector('.mermaid-src')?.textContent ?? '';
			const hit = svgCache.get(code);
			if (hit) fill(el, hit);
			else todo.push([el, code]);
		}
		if (todo.length) {
			diagramStatus.loading = true;
			const m = await loadMermaid();
			for (const [el, code] of todo) {
				if (gen !== generation) return; // 더 새로운 내용이 들어왔다
				let result: { svg: string } | { error: string };
				const id = `mmd-${gen}-${Math.random().toString(36).slice(2, 8)}`;
				try {
					const { svg } = await m.render(id, code);
					result = { svg };
				} catch (e) {
					result = { error: e instanceof Error ? e.message : String(e) };
				} finally {
					// 오류가 나면 mermaid가 측정용 임시 요소를 이 페이지 body에 남긴다
					document.getElementById('d' + id)?.remove();
					document.getElementById(id)?.remove();
				}
				if (svgCache.size > 200) svgCache.clear();
				svgCache.set(code, result);
				if (gen === generation) fill(el, result);
			}
		}
		if (gen === generation) diagramStatus = { total: blocks.length, errors: blocks.filter((b) => b.classList.contains('mermaid-error')).length, loading: false };
	}

	function fill(el: HTMLElement, r: { svg: string } | { error: string }) {
		if ('svg' in r) {
			el.innerHTML = r.svg;
			el.classList.remove('mermaid-error');
		} else {
			const src = el.querySelector('.mermaid-src')?.outerHTML ?? '';
			el.innerHTML = `<div class="mermaid-message">⚠ mermaid 문법 오류: ${r.error.replace(/[<>&]/g, '').split('\n').slice(0, 3).join(' ')}</div>${src}`;
			el.classList.add('mermaid-error');
		}
	}

	async function printPdf() {
		await pending;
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

	async function downloadHtml() {
		await pending;
		const title = filename.replace(/[<>&]/g, '');
		// iframe 본문에는 mermaid가 SVG로 그려져 있다
		const body = frame?.contentDocument?.body.innerHTML ?? html;
		const doc = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${title}</title><style>${css}</style></head><body>${body}</body></html>`;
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

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('md-to-pdf', (h) => {
		source = h.text;
	});
</script>

<h1 class="page-title">Markdown → PDF</h1>
<p class="page-lead">
	작성하거나 .md 파일을 올린 뒤 <strong>PDF로 저장</strong>을 누르면 인쇄 대화상자가 열립니다. 대상을
	<strong>「PDF로 저장」</strong>으로 고르세요. (텍스트 선택·검색이 되는 진짜 PDF)
</p>

<section class="panel">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<label class="input input-sm w-56">
				<span class="label">파일명</span>
				<input type="text" bind:value={filename} placeholder="document" aria-label="파일명" />
			</label>
			<select class="select select-sm w-auto" bind:value={pageSize} aria-label="용지">
				<option value="A4">A4</option>
				<option value="A5">A5</option>
				<option value="letter">Letter</option>
				<option value="A4 landscape">A4 가로</option>
			</select>
			<select class="select select-sm w-auto" bind:value={margin} aria-label="여백">
				<option value="10mm">여백 좁게</option>
				<option value="18mm">여백 보통</option>
				<option value="25mm">여백 넓게</option>
			</select>
			<select class="select select-sm w-auto" bind:value={fontSize} aria-label="글자 크기">
				{#each [12, 13, 14, 15, 16] as s (s)}<option value={s}>{s}px</option>{/each}
			</select>
			<label class="label ml-1 text-sm"><input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={pageNumbers} /> 페이지 번호</label>
			<span class="flex-1"></span>
			{#if diagramStatus.loading}
				<span class="text-base-content/70 flex items-center gap-1 text-xs"><span class="loading loading-spinner loading-xs"></span> 다이어그램 그리는 중</span>
			{:else if diagramStatus.errors}
				<span class="badge badge-warning badge-soft badge-sm mermaid-status">다이어그램 오류 {diagramStatus.errors}개</span>
			{:else if diagramStatus.total}
				<span class="badge badge-ghost badge-sm mermaid-status">다이어그램 {diagramStatus.total}개</span>
			{/if}
			<button class="btn btn-sm" onclick={downloadHtml}>HTML 저장</button>
			<button class="btn btn-sm btn-primary" onclick={printPdf} disabled={!frameReady}>PDF로 저장</button>
		</div>
		<DropZone {onfiles} accept=".md,.markdown,.txt,text/markdown,text/plain" label=".md 파일을 끌어다 놓거나 클릭해서 열기" />
		<p class="text-base-content/70 text-xs">
			인쇄 대화상자에 날짜·URL 머리글이 보이면 (Firefox, 구버전 브라우저) 「머리글과 바닥글」 옵션을 꺼주세요.
		</p>
	</div>
</section>

<div class="grid h-auto gap-4 lg:h-[calc(100vh-330px)] lg:min-h-[480px] lg:grid-cols-2">
	<textarea
		class="editor textarea bg-base-100 h-[60vh] w-full resize-none p-4 font-mono leading-relaxed lg:h-full"
		bind:value={source}
		spellcheck="false"
		aria-label="Markdown"
	></textarea>
	<iframe
		bind:this={frame}
		srcdoc={shell}
		title="미리보기"
		onload={() => (frameReady = true)}
		class="border-base-300 rounded-box h-[60vh] w-full border bg-white lg:h-full"
	></iframe>
</div>
