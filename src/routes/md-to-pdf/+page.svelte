<script lang="ts">
	import { tabFromUrl, writeTabUrl } from '#lib/tab-url.js';
	import { onHandoff } from '#lib/handoff.js';
	import { tick, untrack } from 'svelte';
	import { browser } from '$app/env';
	import { renderMarkdown } from '#lib/md-render.js';
	import hljsCss from 'highlight.js/styles/github.css?raw';
	import DOMPurify from 'dompurify';
	import DropZone from '#lib/DropZone.svelte';
	import { docStyle } from './doc-style';
	import { renderMermaid, MERMAID_START, EXAMPLES, withInit } from '#lib/mermaid.js';
	import MermaidPanel from '#lib/MermaidPanel.svelte';
	import { onMount } from 'svelte';
	import { saveFile } from '#lib/download.js';
	import { standaloneHtml } from '#lib/md-html.js';
	import { IMAGE_EXT, MD_EXT, dirOf, imagesSettled, isDirect, resolveImage, rewriteImages, toDataUrl, type ImageReport } from '#lib/md-images.js';

	const SAMPLE = `# 문서 제목

Markdown을 작성하면 오른쪽에 바로 미리보기가 나오고, **PDF로 저장** 버튼으로 내보낼 수 있습니다.

## 기능
- GFM 지원: 표, 체크리스트, ~~취소선~~
- 코드 하이라이팅, mermaid 다이어그램
- 한 줄에 \`\\pagebreak\` 를 쓰면 페이지 나눔
- 그림 \`![](images/a.png)\` 은 md 와 그림 파일(또는 폴더)을 함께 올리면 보입니다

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

	// 미리보기는 글자마다 문서 전체를 다시 그려서 긴 문서(1만 줄)는 한 글자에 0.5초 걸렸다:
	// 2만 글자가 넘으면 입력이 0.25초 멈춘 뒤에 그린다 (내보내기·인쇄 전에는 바로 맞춘다)
	const PREVIEW_DELAY_CHARS = 20000;
	let previewSource = $state(untrack(() => source));
	$effect(() => {
		const s = source;
		if (s.length < PREVIEW_DELAY_CHARS) {
			previewSource = s;
			return;
		}
		const t = setTimeout(() => (previewSource = s), 250);
		return () => clearTimeout(t);
	});
	async function flushPreview() {
		if (previewSource === source) return;
		previewSource = source;
		await tick();
	}
	let html = $derived.by(() => {
		if (!browser) return '';
		return DOMPurify.sanitize(renderMarkdown(previewSource));
	});
	let css = $derived(hljsCss + docStyle({ pageSize, margin, fontSize, pageNumbers }));

	let frame = $state<HTMLIFrameElement>();
	let frameReady = $state(false);
	const shell = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>document</title><style id="s"></style></head><body></body></html>`;

	// hydration 전에 iframe 로드가 끝나 onload를 놓친 경우 대비
	$effect(() => {
		if (frame?.contentDocument?.getElementById('s')) frameReady = true;
	});

	// 미리보기에 Tab 으로 들어오면 초점은 iframe 안 문서로 가서 iframe 요소의 :focus 가 걸리지 않는다:
	// 안 창의 focus·blur 로 테두리를 켠다
	let frameFocus = $state(false);
	$effect(() => {
		const w = frameReady ? frame?.contentWindow : null;
		if (!w) return;
		const on = () => (frameFocus = true);
		const off = () => (frameFocus = false);
		w.addEventListener('focus', on);
		w.addEventListener('blur', off);
		return () => {
			w.removeEventListener('focus', on);
			w.removeEventListener('blur', off);
		};
	});

	// 내용/스타일이 바뀌면 iframe 문서만 갱신 (srcdoc 재로드 없이 → 스크롤 유지)
	$effect(() => {
		const doc = frame?.contentDocument;
		const style = frameReady ? doc?.getElementById('s') : null;
		if (!doc || !style) return;
		style.textContent = css;
		// template 안에서는 그림을 불러오지 않는다: 주소를 올린 파일로 바꾼 뒤에 붙인다
		const tpl = doc.createElement('template');
		tpl.innerHTML = html;
		imageReport = rewriteImages(tpl.content, assetPaths, baseDir, urlFor);
		doc.body.replaceChildren(tpl.content);
		// 렌더 상태(diagramStatus)를 읽고 쓰므로 이 effect의 의존성이 되지 않게 한다
		pending = untrack(() => renderDiagrams(doc));
	});

	// ── mermaid: 다이어그램이 있을 때만 라이브러리를 불러온다 (#lib/mermaid.ts) ──
	const svgCache = new Map<string, { svg: string } | { error: string }>();
	let generation = 0;
	let pending: Promise<void> = Promise.resolve();
	let diagramStatus = $state<{ total: number; errors: number; loading: boolean }>({ total: 0, errors: 0, loading: false });

	async function renderDiagrams(doc: Document) {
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
			for (const [el, code] of todo) {
				if (gen !== generation) return; // 더 새로운 내용이 들어왔다
				const result = await renderMermaid(code);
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

	// ── 함께 올린 그림 (#lib/md-images.ts) ──
	type Asset = { path: string; file: File };
	let assets = $state.raw<Asset[]>([]);
	let baseDir = $state(''); // 연 md 파일의 폴더 ('docs/')
	let imageReport = $state<ImageReport>({ found: 0, missing: [], remote: 0 });
	let note = $state('');
	let assetPaths = $derived(assets.map((a) => a.path));
	let assetByPath = $derived(new Map(assets.map((a) => [a.path, a.file])));
	const blobUrls = new Map<File, string>();
	function urlFor(path: string) {
		const f = assetByPath.get(path)!;
		let u = blobUrls.get(f);
		if (!u) blobUrls.set(f, (u = URL.createObjectURL(f)));
		return u;
	}
	function setAssets(next: Asset[]) {
		const keep = new Set(next.map((a) => a.file));
		for (const [f, u] of blobUrls) if (!keep.has(f)) (URL.revokeObjectURL(u), blobUrls.delete(f));
		assets = next;
	}
	onMount(() => () => setAssets([]));

	async function printPdf() {
		await flushPreview();
		await pending;
		const win = frame?.contentWindow;
		if (!win) return;
		await imagesSettled(win.document.body);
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

	let htmlToc = $state(true);
	let htmlNote = $state('');
	/** 내보낼 본문: iframe 본문(mermaid 는 SVG 로 그려짐)에 올린 그림을 data: 로 */
	async function exportBody() {
		await flushPreview();
		await pending;
		// iframe 본문에는 mermaid가 SVG로 그려져 있다
		const live = frame?.contentDocument?.body;
		let body = html;
		if (live) {
			// 올린 그림(blob:)은 저장한 파일 밖에선 안 보이므로 data: 로 넣어 파일 하나로 만든다
			const copy = live.cloneNode(true) as HTMLElement;
			for (const img of copy.querySelectorAll<HTMLImageElement>('img[data-path]')) {
				const f = assetByPath.get(img.dataset.path!);
				if (f) img.setAttribute('src', await toDataUrl(f));
				img.removeAttribute('data-path');
			}
			body = copy.innerHTML;
		}
		return body;
	}
	async function downloadHtml() {
		const doc = standaloneHtml({ title: filename, css, body: await exportBody(), toc: htmlToc });
		saveFile(doc, `${filename.trim() || 'document'}.html`, 'text/html;charset=utf-8');
	}
	/** 블로그·위키·메일에 붙일 본문: 서식(text/html)과 글자(text/plain)를 함께 */
	async function copyHtml() {
		const body = await exportBody();
		try {
			if (typeof ClipboardItem === 'undefined') throw new Error('no ClipboardItem');
			const text = frame?.contentDocument?.body.innerText ?? source;
			await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([body], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
			htmlNote = '본문을 서식째 복사했습니다';
		} catch {
			await navigator.clipboard.writeText(body);
			htmlNote = '본문 HTML 코드를 복사했습니다';
		}
	}

	// ── DOCX 저장 (#lib/md-docx.ts): 누를 때만 docx 라이브러리를 불러온다 ──
	let docxBusy = $state(false);
	let docxNote = $state('');
	async function downloadDocx() {
		docxBusy = true;
		docxNote = '';
		try {
			await pending;
			const [{ markdownToDocx }, { blobToDocxImage, svgToDocxImage }] = await Promise.all([import('#lib/md-docx.js'), import('#lib/docx-image.js')]);
			const { data, notes } = await markdownToDocx(source, {
				title: filename.trim() || 'document',
				pageSize,
				margin,
				fontSize,
				pageNumbers,
				// 올린 그림만 넣는다 (웹 주소 그림은 받지 않는다: 바깥으로 요청이 나가므로)
				async image(href) {
					if (/^data:image\//i.test(href)) return blobToDocxImage(await (await fetch(href)).blob());
					if (isDirect(href)) return null;
					const path = resolveImage(href, assetPaths, baseDir);
					const f = path ? assetByPath.get(path) : undefined;
					return f ? blobToDocxImage(f, f.name) : null;
				},
				// 미리보기에 그린 SVG 를 PNG 로. 글자를 HTML(foreignObject)로 그린 그림을 canvas 가 막는 브라우저면 SVG 글자로 다시 그린다
				async mermaid(code) {
					const hit = svgCache.get(code) ?? (await renderMermaid(code));
					if (!('svg' in hit)) return null;
					try {
						return await svgToDocxImage(hit.svg);
					} catch {
						const plain = await renderMermaid(withInit(code, { htmlLabels: false, flowchart: { htmlLabels: false } }));
						return 'svg' in plain ? svgToDocxImage(plain.svg) : null;
					}
				}
			});
			saveFile(data as BlobPart, `${filename.trim() || 'document'}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
			docxNote = notes.join(' · ');
		} catch (e) {
			docxNote = `DOCX 를 만들지 못했습니다: ${e instanceof Error ? e.message : e}`;
		} finally {
			docxBusy = false;
		}
	}

	/**
	 * md 와 그림을 함께 받는다. md 가 있으면 그 문서를 열고 그림 목록을 새로 채우고,
	 * 그림만 오면 지금 문서의 그림 목록에 더한다 (같은 경로는 새 파일로)
	 */
	async function onfiles(files: File[], paths?: string[]) {
		const items = files.map((file, i) => ({ file, path: paths?.[i] ?? file.name }));
		const mds = items
			.filter((x) => MD_EXT.test(x.path))
			.sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path));
		const imgs = items.filter((x) => IMAGE_EXT.test(x.path));
		const skipped = items.length - imgs.length - mds.length;
		const notes: string[] = [];
		if (mds.length) {
			const md = mds[0];
			source = await md.file.text();
			filename = md.file.name.replace(MD_EXT, '');
			baseDir = dirOf(md.path);
			setAssets(imgs);
			if (mds.length > 1) notes.push(`문서 ${mds.length}개 중 ${md.path} 를 열었습니다`);
		} else if (imgs.length) {
			const added = new Set(imgs.map((x) => x.path));
			setAssets([...assets.filter((a) => !added.has(a.path)), ...imgs]);
		}
		if (skipped) notes.push(`md·그림이 아닌 파일 ${skipped}개는 건너뜀`);
		note = notes.join(' · ');
	}
	let folderInput = $state<HTMLInputElement>();

	// ── 탭: 문서 / Mermaid 편집기 (?tab=mermaid) ──
	type Tab = 'doc' | 'mermaid';
	let tab = $state<Tab>('doc');
	let mermaidCode = $state(EXAMPLES[0].code);
	onMount(() => {
		tab = tabFromUrl<Tab>(['doc', 'mermaid']) ?? tab;
	});
	function setTab(t: Tab) {
		tab = t;
		writeTabUrl(t, 'doc');
	}
	/** 편집기에서 만든 다이어그램을 문서 끝에 붙이고 문서 탭으로 */
	function insertBlock(block: string) {
		source = source.replace(/\s*$/, '') + '\n\n' + block;
		setTab('doc');
		queueMicrotask(() => {
			const ta = document.querySelector<HTMLTextAreaElement>('textarea.md-source');
			if (ta) ta.scrollTop = ta.scrollHeight;
		});
	}

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts). mermaid 코드만 왔으면 편집기 탭으로
	onHandoff('md-to-pdf', (h) => {
		if (h.target === 'mermaid' || MERMAID_START.test(h.text)) {
			mermaidCode = h.text;
			setTab('mermaid');
		} else source = h.text;
	});
</script>

<h1 class="page-title">Markdown → PDF · DOCX</h1>
<p class="page-lead">
	작성하거나 .md 파일을 올린 뒤 <strong>PDF로 저장</strong>을 누르면 인쇄 대화상자가 열립니다. 대상을
	<strong>「PDF로 저장」</strong>으로 고르세요. (텍스트 선택·검색이 되는 진짜 PDF)
	<strong>DOCX 저장</strong>은 Word 문서로 내보냅니다: 제목은 Word 제목 스타일(목차·탐색 창), 목록·표·코드는 Word 서식, 그림과 다이어그램은 PNG 로 들어갑니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" aria-selected={tab === 'doc'} class={['tab', { 'tab-active': tab === 'doc' }]} onclick={() => setTab('doc')}>문서 → PDF · DOCX</button>
	<button role="tab" aria-selected={tab === 'mermaid'} class={['tab', { 'tab-active': tab === 'mermaid' }]} onclick={() => setTab('mermaid')}>Mermaid 편집기</button>
</div>

<!-- 탭을 바꿔도 쓰던 글을 잃지 않도록 숨기기만 한다 -->
<div class={{ hidden: tab !== 'mermaid' }}>
	<MermaidPanel bind:code={mermaidCode} active={tab === 'mermaid'} oninsert={insertBlock} />
</div>

<div class={{ hidden: tab !== 'doc' }}>
<section class="panel rounded-tl-none">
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
			<label class="label text-sm" title="HTML 저장 때 제목(h1~h3)으로 목차를 붙입니다"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={htmlToc} /> 목차</label>
			<button class="btn btn-sm" onclick={downloadHtml}>HTML 저장</button>
			<button class="btn btn-sm" onclick={copyHtml} title="블로그·위키·메일에 붙여 넣을 본문">본문 복사</button>
			<button class="btn btn-sm" onclick={downloadDocx} disabled={docxBusy}>
				{#if docxBusy}<span class="loading loading-spinner loading-xs"></span>{/if}DOCX 저장
			</button>
			<button class="btn btn-sm btn-primary" onclick={printPdf} disabled={!frameReady}>PDF로 저장</button>
		</div>
		<DropZone
			{onfiles}
			multiple
			folders
			accept=".md,.markdown,.txt,text/markdown,text/plain,image/*,.svg,.avif"
			label=".md 파일을 끌어다 놓거나 클릭해서 열기. 그림이 있으면 그림 파일이나 폴더째 함께"
		/>
		<div class="flex flex-wrap items-center gap-2 text-xs">
			<button class="btn btn-xs" onclick={() => folderInput?.click()}>폴더 열기</button>
			<input
				bind:this={folderInput}
				type="file"
				webkitdirectory
				hidden
				onchange={(e) => {
					const fs = [...(e.currentTarget.files ?? [])];
					if (fs.length) onfiles(fs, fs.map((f) => f.webkitRelativePath || f.name));
					e.currentTarget.value = '';
				}}
			/>
			{#if assets.length}
				<span class="badge badge-ghost badge-sm img-count">올린 그림 {assets.length}개</span>
				<button class="btn btn-ghost btn-xs" onclick={() => setAssets([])}>그림 비우기</button>
			{/if}
			{#if imageReport.missing.length}
				<span class="badge badge-warning badge-soft badge-sm img-missing-count" title={imageReport.missing.join('\n')}>
					없는 그림 {imageReport.missing.length}개: {imageReport.missing.slice(0, 3).join(', ')}{imageReport.missing.length > 3 ? ' …' : ''}
				</span>
				<span class="text-base-content/70">그림 파일을 여기에 더 끌어다 놓으면 이름으로 찾아 넣습니다</span>
			{/if}
			{#if imageReport.remote}
				<span class="text-base-content/70">웹 주소 그림 {imageReport.remote}개는 그 서버에서 바로 불러옵니다</span>
			{/if}
			{#if note}<span class="text-base-content/70">{note}</span>{/if}
			{#if docxNote}<span class="text-base-content/70 docx-note">{docxNote}</span>{/if}
			{#if htmlNote}<span class="text-base-content/70 html-note" role="status">{htmlNote}</span>{/if}
		</div>
		<p class="text-base-content/70 text-xs">
			인쇄 대화상자에 날짜·URL 머리글이 보이면 (Firefox, 구버전 브라우저) 「머리글과 바닥글」 옵션을 꺼주세요.
		</p>
	</div>
</section>

<div class="grid h-auto gap-4 lg:h-[calc(100vh-330px)] lg:min-h-[480px] lg:grid-cols-2">
	<textarea
		class="editor md-source textarea bg-base-100 h-[60vh] w-full resize-none p-4 font-mono leading-relaxed lg:h-full"
		bind:value={source}
		spellcheck="false"
		aria-label="Markdown"
	></textarea>
	<iframe
		bind:this={frame}
		srcdoc={shell}
		title="미리보기"
		onload={() => (frameReady = true)}
		class="border-base-300 rounded-box h-[60vh] w-full border bg-white lg:h-full {frameFocus ? 'outline-primary outline-2 outline-offset-2' : ''}"
	></iframe>
</div>
</div>
