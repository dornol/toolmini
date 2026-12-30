<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { onFileHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import PageView from './PageView.svelte';
	import { formatBytes } from '#lib/utils.js';
	import {
		loadUnhwp,
		parseWith,
		errorMessage,
		collectTables,
		tableGrid,
		toDelimited,
		toMarkdownTable,
		stats,
		isRestricted,
		findImage,
		outName,
		paragraphText,
		type Parsed,
		type Paragraph,
		type Inline,
		type Table
	} from '#lib/hwp.js';
	import { isDocx, readDocx } from '#lib/docx.js';
	import { fillHwpxEquations } from '#lib/hwpx-eq.js';
	import { saveFile } from '#lib/download.js';

	type Tab = 'original' | 'preview' | 'text' | 'markdown' | 'tables' | 'images' | 'info';
	// 원본 보기 엔진을 한 번 받아 둔 사람은 원본 보기부터
	let tab = $state<Tab>(typeof localStorage !== 'undefined' && localStorage.getItem('toolmini-rhwp-ready') === '1' ? 'original' : 'preview');
	urlTab(['original', 'preview', 'text', 'markdown', 'tables', 'images', 'info'], () => tab, (t) => (tab = t));
	let rawBytes = $state.raw<Uint8Array | null>(null);
	let fileName = $state('');
	let fileSize = $state(0);
	let busy = $state(false);
	let error = $state('');
	let parsed = $state.raw<Parsed | null>(null);
	let fillMerged = $state(false);
	let showLayout = $state(false);
	let imageUrls = $state.raw<Map<string, string>>(new Map());

	const tables = $derived(parsed ? collectTables(parsed.json) : []);
	const dataTables = $derived(tables.filter((t) => showLayout || !t.layout));
	const st = $derived(parsed ? stats(parsed) : null);
	const meta = $derived(parsed?.json.metadata);
	const isWord = $derived(meta?.format_version === 'DOCX');
	const formatName = $derived(isWord ? 'Word (DOCX)' : meta?.format_version === 'HWPX' ? 'HWPX' : `HWP ${meta?.format_version ?? ''}`);

	let pending = $state('');
	const pendingWord = $derived(/\.docx$/i.test(pending));
	let seq = 0;
	onFileHandoff('hwp', (h) => open(h.file));
	async function open(file: File) {
		const my = ++seq;
		error = '';
		busy = true;
		pending = file.name;
		try {
			const bytes = new Uint8Array(await file.arrayBuffer());
			// 워드(.docx)는 해석기 없이 바로 읽는다
			const docx = /\.docx$/i.test(file.name) || isDocx(bytes);
			// HWPX 수식은 unhwp 가 버려서 zip 안 XML 에서 채운다
			const p = docx ? await readDocx(bytes) : (await fillHwpxEquations(bytes, parseWith(await loadUnhwp(), bytes))).parsed;
			// 읽는 사이에 다른 파일을 열었으면 이 결과는 버린다
			if (my !== seq) return;
			for (const u of imageUrls.values()) URL.revokeObjectURL(u);
			imageUrls = new Map(p.images.map((i) => [i.id, URL.createObjectURL(new Blob([i.bytes as BlobPart], { type: i.mimeType }))]));
			// 이름·크기는 결과와 함께 바꿔야 이전 문서 내용 옆에 새 이름이 붙지 않는다
			fileName = file.name;
			fileSize = file.size;
			rawBytes = docx ? null : bytes;
			parsed = p;
			// 원본 보기는 한글 문서만
			if (docx && tab === 'original') tab = 'preview';
		} catch (e) {
			if (my !== seq) return;
			parsed = null;
			rawBytes = null;
			error = `${file.name}: ${errorMessage(e)}`;
		} finally {
			if (my === seq) busy = false;
		}
	}

	function imgUrl(id: string): string | undefined {
		const im = parsed && findImage(parsed.images, id);
		return im ? imageUrls.get(im.id) : undefined;
	}

	const ALIGN: Record<string, string> = { Center: 'center', Right: 'right', Justify: 'justify', Left: 'left' };
	const align = (a?: string) => ALIGN[a ?? ''] ?? 'left';
	const isBreak = (c: Inline) => c === 'LineBreak' || (typeof c === 'object' && 'LineBreak' in c);
	const fmtDate = (s?: string | null) => (s ? new Date(s).toLocaleString('ko-KR') : '—');
	// 엑셀은 BOM 이 있어야 UTF-8 CSV 의 한글을 제대로 연다
	const BOM = '﻿';
</script>

{#snippet inline(c: Inline)}
	{#if isBreak(c)}<br />{:else if typeof c === 'object' && 'Text' in c}{const s = $derived(c.Text.style)}<span
			class={{ 'font-bold': s?.bold, italic: s?.italic, underline: s?.underline, 'line-through': s?.strikethrough }}>{#if s?.superscript}<sup>{c.Text.text}</sup>{:else if s?.subscript}<sub>{c.Text.text}</sub>{:else}{c.Text.text}{/if}</span
		>{:else if typeof c === 'object' && 'Link' in c}<a class="link" href={/^https?:/i.test(c.Link.url) ? c.Link.url : undefined} rel="noopener noreferrer" target="_blank">{c.Link.text}</a
		>{:else if typeof c === 'object' && 'Image' in c}{const u = $derived(imgUrl(c.Image.id))}{#if u}<img src={u} alt={c.Image.alt_text ?? '문서 속 그림'} class="my-1 inline-block max-h-96 max-w-full" />{:else}<span class="badge badge-ghost badge-sm">그림</span>{/if}{:else if typeof c === 'object' && 'Equation' in c}<code
			class="bg-base-200 rounded px-1 text-xs"
			title="수식">{c.Equation.latex ?? c.Equation.script}</code
		>{:else if typeof c === 'object' && 'Footnote' in c}<sup class="text-base-content/70" title={c.Footnote}>[주]</sup
		>{:else if typeof c === 'object' && 'Comment' in c}<span class="hwp-memo text-base-content/70 text-xs" title="숨은 설명">[메모: {c.Comment.text}]</span>{/if}
{/snippet}

{#snippet para(p: Paragraph)}
	{const h = $derived(p.style?.heading_level ?? 0)}
	<p class={['min-h-[1.25em] whitespace-pre-wrap', { 'text-lg': h === 1, 'font-semibold': h > 0 }]} style:text-align={align(p.style?.alignment)}>
		{#each p.content as c, i (i)}{@render inline(c)}{/each}
	</p>
{/snippet}

{#snippet table(t: Table)}
	<div class="overflow-x-auto">
		<table class="hwp-table my-2">
			<tbody>
				{#each t.rows as row, r (r)}
					<tr>
						{#each row.cells as cell, c (c)}
							<td rowspan={cell.rowspan} colspan={cell.colspan} style:background-color={cell.background_color ?? undefined}>
								{#each cell.content as p, i (i)}{@render para(p)}{/each}
							</td>
						{/each}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/snippet}

<h1 class="page-title">한글 · 워드 문서 보기 · 내용 꺼내기</h1>
<p class="page-lead">
	한글(.hwp · .hwpx) 파일을 한글 프로그램 없이 원본 모양 그대로 보고, 글·표·그림을 꺼냅니다. 워드(.docx)도 글·표·그림을 꺼낼 수 있습니다. 텍스트·Markdown 으로 복사하거나 표를 CSV 로 받을 수 있습니다. 문서는 브라우저 안에서만 읽고 밖으로 보내지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<h2 id="in-h" class="font-semibold">문서</h2>
		<DropZone onfiles={(f) => open(f[0])} accept=".hwp,.hwpx,.hwt,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" label="HWP · HWPX · DOCX 파일을 끌어다 놓거나 클릭해서 선택" />
		{#if busy}<p class="text-sm" aria-live="polite">{pending} 읽는 중…{pendingWord ? '' : ' (한글 문서는 처음 한 번 해석기 약 2MB 를 받습니다)'}</p>{/if}
		{#if error}<div role="alert" class="alert alert-error alert-soft text-sm">{error}</div>{/if}
		{#if parsed && st}
			<div class="flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
				<span class="font-medium break-all">{fileName}</span>
				<span class="text-base-content/70">{formatBytes(fileSize)} · {formatName} · 구역 {st.sections} · 문단 {st.paragraphs} · 글자 {st.chars.toLocaleString()} · 표 {st.tables} · 그림 {st.images}</span>
				{#if meta?.is_distribution}<span class="badge badge-warning badge-soft badge-sm">배포용 문서</span>{/if}
				{#if parsed.lenient}<span class="badge badge-warning badge-soft badge-sm" title="손상된 부분을 건너뛰고 읽었습니다">일부 손상</span>{/if}
			</div>
		{/if}
	</div>
</section>

{#if parsed && st}
	<section class="panel" aria-label="문서 내용">
		<div class="card-body gap-3">
			{#if isRestricted(parsed)}
				<div role="alert" class="alert alert-warning alert-soft text-sm">
					<span>배포용 문서(복사·인쇄 제한)라 본문이 암호화되어 있어 글·표를 꺼내지 못했습니다. 다른 탭의 글은 한글이 배포용 문서에 넣어 두는 안내문입니다. 내용은 <b>원본 보기</b>에서 볼 수만 있습니다.</span>
				</div>
			{/if}
			<div role="tablist" class="tabs tabs-lift" aria-label="보기">
				{#each [...(isWord ? [] : [['original', '원본 보기']]), ['preview', '간단 보기'], ['text', '텍스트'], ['markdown', 'Markdown'], ['tables', `표 ${dataTables.length}`], ['images', `그림 ${st.images}`], ['info', '문서 정보']] as [k, l] (k)}
					<button role="tab" aria-selected={tab === k} class={['tab', { 'tab-active': tab === k }]} onclick={() => (tab = k as Tab)}>{l}</button>
				{/each}
			</div>

			{#if tab === 'original' && rawBytes}
				<PageView bytes={rawBytes} restricted={isRestricted(parsed)} {fileName} />
			{:else if tab === 'preview'}
				<p class="text-base-content/70 text-xs">가벼운 보기입니다. 글꼴·쪽 나눔·개체 위치는 원본과 다릅니다{isWord ? '' : ' (원본 모양은 원본 보기)'}.</p>
				<article id="hwp-preview" class="bg-base-100 border-base-300 rounded-box max-w-4xl border p-4 text-sm leading-relaxed sm:p-6">
					{#each parsed.json.sections as s (s.index)}
						{#if s.header?.length}<div class="text-base-content/60 mb-2 border-b border-dashed text-xs">{#each s.header as p, i (i)}{@render para(p)}{/each}</div>{/if}
						{#each s.content as b, i (i)}
							{#if 'Paragraph' in b}{@render para(b.Paragraph)}{:else}{@render table(b.Table)}{/if}
						{/each}
						{#if s.footer?.length}<div class="text-base-content/60 mt-2 border-t border-dashed text-xs">{#each s.footer as p, i (i)}{@render para(p)}{/each}</div>{/if}
						{#if s.index < parsed.json.sections.length - 1}<hr class="border-base-300 my-4" />{/if}
					{/each}
				</article>
			{:else if tab === 'text' || tab === 'markdown'}
				{const body = $derived(tab === 'text' ? parsed.text : parsed.markdown)}
				<div class="flex flex-wrap items-center gap-2">
					<span class="text-base-content/70 text-xs">{tab === 'text' ? '표는 칸마다 한 줄로 풉니다' : '표는 Markdown 표로, 그림은 assets/ 경로로 적습니다'}</span>
					<div class="ml-auto flex gap-2">
						<CopyButton text={body} />
						<button class="btn btn-sm" onclick={() => saveFile(body, outName(fileName, tab === 'text' ? '.txt' : '.md'), tab === 'text' ? 'text/plain' : 'text/markdown')}>받기</button>
					</div>
				</div>
				<textarea id="hwp-out" class="textarea h-[28rem] w-full font-mono text-sm" readonly value={body} aria-label={tab === 'text' ? '텍스트' : 'Markdown'}></textarea>
			{:else if tab === 'tables'}
				<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
					<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={fillMerged} /> 병합된 칸에 값 채우기</label>
					{#if tables.some((t) => t.layout)}
						<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={showLayout} /> 한 칸짜리 틀 표도 보기 ({tables.filter((t) => t.layout).length})</label>
					{/if}
				</div>
				{#if !dataTables.length}
					<p class="text-base-content/70 text-sm">꺼낼 표가 없습니다.</p>
				{/if}
				{#each dataTables as t, n (t)}
					{const grid = $derived(tableGrid(t.table, fillMerged))}
					<div class="border-base-300 rounded-box border p-3">
						<div class="mb-2 flex flex-wrap items-center gap-2">
							<h3 class="text-sm font-medium">표 {n + 1} <span class="text-base-content/70 font-normal">{t.rows}×{t.cols} · {t.caption}</span></h3>
							<div class="ml-auto flex flex-wrap gap-2">
								<CopyButton text={toDelimited(grid, '\t')} label="엑셀용 복사" />
								<CopyButton text={toMarkdownTable(grid)} label="Markdown 복사" />
								<button class="btn btn-sm" onclick={() => saveFile(BOM + toDelimited(grid, ','), outName(fileName, `-표${n + 1}.csv`), 'text/csv')}>CSV 받기</button>
							</div>
						</div>
						<div class="overflow-x-auto">
							<table class="table-xs table">
								<tbody>
									{#each grid as row, r (r)}
										<tr>{#each row as v, c (c)}<td class="border-base-300 max-w-sm min-w-16 border align-top whitespace-pre-wrap">{v}</td>{/each}</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>
				{/each}
			{:else if tab === 'images'}
				{#if !parsed.images.length}
					<p class="text-base-content/70 text-sm">문서에 그림이 없습니다.</p>
				{:else}
					<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
						{#each parsed.images as im (im.id)}
							<figure class="border-base-300 rounded-box flex flex-col gap-2 border p-2">
								<img src={imageUrls.get(im.id)} alt={im.filename} class="bg-base-200 h-32 w-full object-contain" />
								<figcaption class="flex items-center gap-2 text-xs">
									<span class="truncate" title={im.filename}>{im.filename}</span>
									<span class="text-base-content/70">{formatBytes(im.bytes.length)}</span>
									<button class="btn btn-xs ml-auto" onclick={() => saveFile(im.bytes as BlobPart, im.filename, im.mimeType)} aria-label="{im.filename} 받기">받기</button>
								</figcaption>
							</figure>
						{/each}
					</div>
				{/if}
			{:else if tab === 'info'}
				<dl class="grid max-w-2xl grid-cols-[8rem_1fr] gap-x-4 gap-y-1 text-sm">
					<dt class="text-base-content/70">제목</dt><dd>{meta?.title || '—'}</dd>
					<dt class="text-base-content/70">작성자</dt><dd>{meta?.author || '—'}</dd>
					<dt class="text-base-content/70">주제</dt><dd>{meta?.subject || '—'}</dd>
					<dt class="text-base-content/70">키워드</dt><dd>{meta?.keywords?.length ? meta.keywords.join(', ') : '—'}</dd>
					<dt class="text-base-content/70">만든 날</dt><dd>{fmtDate(meta?.created)}</dd>
					<dt class="text-base-content/70">고친 날</dt><dd>{fmtDate(meta?.modified)}</dd>
					<dt class="text-base-content/70">형식</dt><dd>{isWord ? 'Word (DOCX, XML)' : meta?.format_version === 'HWPX' ? 'HWPX (XML)' : `HWP ${meta?.format_version ?? ''} (바이너리)`}</dd>
					{#if meta?.creator_app}<dt class="text-base-content/70">만든 프로그램</dt><dd>{meta.creator_app}</dd>{/if}
					{#if !isWord}<dt class="text-base-content/70">배포용 문서</dt><dd>{meta?.is_distribution ? '예' : '아니오'}</dd>{/if}
					<dt class="text-base-content/70">첫 문단</dt><dd class="truncate">{parsed.json.sections[0]?.content.map((b) => ('Paragraph' in b ? paragraphText(b.Paragraph).trim() : '')).find(Boolean) || '—'}</dd>
				</dl>
				<p class="text-base-content/70 text-xs">작성자·날짜는 문서 안에 저장된 값입니다. 문서를 보내기 전에 남기고 싶지 않은 정보가 있는지 확인해 보세요.</p>
			{/if}
		</div>
	</section>
{/if}

<style>
	.hwp-table {
		border-collapse: collapse;
	}
	.hwp-table td {
		border: 1px solid var(--color-base-300);
		padding: 0.25rem 0.5rem;
		vertical-align: top;
	}
</style>
