<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { detect, type Candidate } from '#lib/detect.js';
	import { sendTo, sendFileTo } from '#lib/handoff.js';
	import { detectFile, fileNote, withMime, HEAD_BYTES, TEXT_MAX, type FileCandidate, type FileKind } from '#lib/filedetect.js';
	import { formatBytes } from '#lib/utils.js';
	import Paperclip from '@lucide/svelte/icons/paperclip';
	import ClipboardPaste from '@lucide/svelte/icons/clipboard-paste';
	import { tools, categories, searchTools, getRecent, type Tool } from '#lib/tools.js';
	import Search from '@lucide/svelte/icons/search';
	import X from '@lucide/svelte/icons/x';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';

	const home = resolve('/');
	let q = $state('');
	let recent = $state<Tool[]>([]);
	let results = $derived(searchTools(q));
	let searching = $derived(q.trim() !== '');

	// ── 아무거나 붙여 넣기 → 도구 추천 ──
	let pasted = $state('');
	let sendError = $state('');
	const textCands = $derived(detect(pasted));
	const bySlug = (s: string) => tools.find((t) => t.slug === s);
	const sure = (c: Candidate) => (c.score >= 90 ? '확실' : c.score >= 60 ? '아마' : '그럴 수도');

	// ── 파일 넣기 (끌어다 놓기·붙여 넣기·고르기) → 파일째 넘기거나, 글 파일이면 위 칸에 글로 ──
	type Dropped = { file: File; kind: FileKind; cands: FileCandidate[]; note?: string; big: boolean; more: number };
	let dropped = $state.raw<Dropped | null>(null);
	let dragging = $state(false);
	let fileInput = $state<HTMLInputElement>();
	async function takeFiles(files: FileList | File[] | null | undefined) {
		const list = [...(files ?? [])];
		const file = list[0];
		if (!file) return;
		sendError = '';
		const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
		const { kind, cands } = detectFile(file.name, head, file.size);
		const big = kind.text && file.size > TEXT_MAX;
		if (kind.text && !big) pasted = await file.text();
		else pasted = '';
		dropped = { file, kind, cands, note: big ? `글 파일이 ${formatBytes(file.size)} 라 칸에 넣지 않았습니다. 도구를 연 뒤 파일로 여세요${cands.length ? ' (아래 도구는 파일째 받습니다)' : ''}.` : fileNote(kind), big, more: list.length - 1 };
	}
	function clearFile() {
		dropped = null;
		pasted = '';
	}
	function onDrop(e: DragEvent) {
		dragging = false;
		if (!e.dataTransfer?.files.length) return;
		e.preventDefault();
		takeFiles(e.dataTransfer.files);
	}
	function onPaste(e: ClipboardEvent) {
		const files = e.clipboardData?.files;
		if (!files?.length) return;
		e.preventDefault();
		takeFiles(files);
	}
	/** 파일째 넘기는 도구를 앞에, 같은 도구의 글 추천은 뺀다 (파일 쪽이 인코딩·바이너리를 제대로 읽는다) */
	const cands = $derived.by((): (Candidate & { mode?: 'file' })[] => {
		const f = dropped?.cands ?? [];
		const t = dropped && (!dropped.kind.text || dropped.big) ? [] : textCands.filter((c) => !f.some((x) => x.slug === c.slug));
		return [...f, ...t].sort((a, b) => b.score - a.score);
	});
	function open(c: Candidate & { mode?: 'file' }) {
		sendError = '';
		if (c.mode === 'file' && dropped) {
			sendFileTo(c.slug, withMime(dropped.file, dropped.kind), c.target);
			goto(`${home}${c.slug}/`);
			return;
		}
		if (!sendTo(c.slug, pasted, c.target)) {
			sendError = '내용이 너무 커서 넘기지 못했습니다. 도구를 연 뒤 직접 붙여 넣거나 파일로 여세요.';
			return;
		}
		goto(`${home}${c.slug}/`);
	}

	onMount(() => {
		recent = getRecent()
			.map((s) => tools.find((t) => t.slug === s))
			.filter((t): t is Tool => !!t);
	});
</script>

{#snippet card(t: Tool)}
	<a
		class="tool-card card card-border bg-base-100 hover:border-primary/60 group transition-colors duration-150"
		href="{home}{t.slug}/"
	>
		<div class="card-body flex-row items-start gap-3 p-4">
			<span
				class="rounded-field bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-content grid size-9 shrink-0 place-items-center transition-colors duration-150"
			>
				<t.icon class="size-[18px]" aria-hidden="true" />
			</span>
			<span class="min-w-0">
				<span class="block font-semibold">{t.name}</span>
				<span class="text-base-content/70 mt-0.5 block text-sm leading-relaxed">{t.desc}</span>
			</span>
		</div>
	</a>
{/snippet}

<h1 class="page-title">toolmini</h1>
<p class="page-lead">개발하면서 필요한 자잘한 도구 모음.</p>

<p class="border-success/30 bg-success/5 rounded-box mb-6 flex items-start gap-2 border px-4 py-3 text-sm">
	<ShieldCheck class="text-success mt-0.5 size-4 shrink-0" aria-hidden="true" />
	<span>
		모든 처리는 <strong>브라우저 안에서만</strong> 이루어집니다. 입력한 데이터나 파일은 어디에도 전송되지 않습니다.
		<span class="text-base-content/70"
			>(예외: DNS 조회는 질의할 도메인만 DoH 서버로, 취약점 검사(의존성 트리 분석·JAR 분석의 「취약점 전체 검사」, 실제 공격 취약점의 「내 버전 검사」 포함)는 누를 때 제품·패키지 이름과 버전만 공개 취약점 DB(OSV)·endoflife.date 로 보냅니다. 개발 링크 모음·트렌딩·실제 공격 취약점은 공개 자료(endoflife.date·GitHub·Hugging Face·CISA KEV)를 받고, 글자 인식·이미지 편집은
			AI 모델을 처음 한 번 받습니다. OAuth·API 요청 모음은 직접 넣고 누른 주소에서만 받아 옵니다.)</span
		>
	</span>
</p>

<section
	class="panel mb-6 {dragging ? 'outline-primary outline-2' : ''}"
	aria-labelledby="paste-h"
	ondragover={(e) => {
		if (e.dataTransfer?.types.includes('Files')) {
			e.preventDefault();
			dragging = true;
		}
	}}
	ondragleave={() => (dragging = false)}
	ondrop={onDrop}
>
	<div class="card-body gap-3">
		<h2 id="paste-h" class="flex items-center gap-2 font-semibold"><ClipboardPaste class="text-primary size-4" aria-hidden="true" />아무거나 붙여 넣기</h2>
		<textarea
			id="home-paste"
			class="textarea h-24 w-full font-mono text-xs"
			bind:value={pasted}
			oninput={() => {
				sendError = '';
				// 고친 글은 더는 그 파일이 아니다
				if (dropped?.kind.text) dropped = null;
			}}
			onpaste={onPaste}
			spellcheck="false"
			aria-label="붙여 넣을 내용"
			aria-describedby="paste-hint"
			placeholder={'로그·명령·JSON·토큰·인증서·SQL·cron 식 등을 붙여 넣거나 파일(PDF·한글·그림·키스토어·jar·덤프·gzip…)을 끌어다 놓으면 맞는 도구를 골라 드립니다.\n예) eyJhbGciOi… · curl -v 출력 · GC 로그 · APPLICATION FAILED TO START · 1765529400'}
		></textarea>
		<div class="flex flex-wrap items-center gap-2 text-sm">
			<button class="btn btn-sm btn-ghost" onclick={() => fileInput?.click()} id="home-file-btn"><Paperclip class="size-4" aria-hidden="true" />파일 열기</button>
			<input bind:this={fileInput} id="home-file" type="file" class="hidden" aria-label="파일 고르기" onchange={(e) => takeFiles((e.currentTarget as HTMLInputElement).files)} />
			{#if dropped}
				<span class="badge badge-ghost h-auto max-w-full gap-1 py-1 break-all" id="home-file-info">{dropped.file.name || '붙여 넣은 파일'} · {dropped.kind.label} · {formatBytes(dropped.file.size)}{dropped.more ? ` (첫 파일만, ${dropped.more}개 더)` : ''}</span>
				<button class="btn btn-xs btn-ghost" onclick={clearFile} aria-label="파일 지우기"><X class="size-3" aria-hidden="true" /></button>
			{/if}
		</div>
		{#if dropped?.note}<p class="text-base-content/70 text-sm" id="home-file-note">{dropped.note}</p>{/if}
		{#if pasted.trim() || dropped}
			{#if cands.length}
				<ul class="grid gap-2 md:grid-cols-2" aria-label="추천 도구">
					{#each cands as c, i (`${c.mode ?? 'text'}:${c.slug}#${c.target ?? ''}`)}
						{const t = $derived(bySlug(c.slug))}
						{#if t}
							<li>
								<button class="rounded-box border-base-300 hover:border-primary/60 flex w-full items-start gap-3 border p-3 text-left transition-colors {i === 0 ? 'border-primary/50 bg-primary/5' : ''}" data-cand="{c.mode === 'file' ? 'file' : 'text'}:{c.slug}#{c.target ?? ''}" onclick={() => open(c)}>
									<span class="rounded-field bg-primary/10 text-primary grid size-8 shrink-0 place-items-center"><t.icon class="size-4" aria-hidden="true" /></span>
									<span class="min-w-0 flex-1">
										<span class="flex flex-wrap items-baseline gap-x-2">
											<span class="font-semibold">{t.name}</span>
											{#if c.note}<span class="text-base-content/70 text-xs">{c.note}</span>{/if}
											<span class="badge badge-xs {c.score >= 90 ? 'badge-success' : c.score >= 60 ? 'badge-info' : 'badge-ghost'} badge-soft ml-auto">{sure(c)}</span>
										</span>
										<span class="text-base-content/70 mt-0.5 block text-xs break-words">{c.reason}</span>
									</span>
								</button>
							</li>
						{/if}
					{/each}
				</ul>
			{:else if !dropped?.note}
				<p class="text-base-content/70 text-sm" role="status">어느 도구에 맞는지 알아보지 못했습니다. 아래에서 이름이나 하는 일로 찾아보세요.</p>
			{/if}
			{#if sendError}<div role="alert" class="alert alert-warning alert-soft text-sm">{sendError}</div>{/if}
		{/if}
		<p id="paste-hint" class="text-base-content/60 text-xs">고른 도구로 내용을 넘겨 바로 열어 줍니다. 내용은 이 브라우저 안에서만 오가고 어디에도 보내지 않습니다.</p>
	</div>
</section>

<div class="mb-6 flex flex-wrap items-center gap-3">
	<label class="input w-full sm:w-96">
		<Search class="text-base-content/70 size-4" aria-hidden="true" />
		<span class="sr-only">도구 걸러 보기</span>
		<input id="home-search" type="search" bind:value={q} placeholder="이름이나 하는 일로 걸러 보기" autocomplete="off" />
		{#if q}
			<button class="btn btn-ghost btn-xs btn-circle" aria-label="지우기" onclick={() => (q = '')}>
				<X class="size-3.5" aria-hidden="true" />
			</button>
		{/if}
	</label>
	{#if searching}
		<span class="text-base-content/70 text-sm" role="status">{results.length}개</span>
	{:else}
		<span class="text-base-content/70 hidden text-sm sm:inline">
			어느 페이지에서든 <kbd class="kbd kbd-sm">/</kbd> 키로 바로 찾을 수 있습니다
		</span>
	{/if}
</div>

{#if searching}
	{#if results.length}
		<div class="tool-grid" id="search-results">
			{#each results as t (t.slug)}{@render card(t)}{/each}
		</div>
	{:else}
		<div class="panel">
			<div class="card-body items-center py-10 text-center">
				<p class="font-medium">‘{q}’에 맞는 도구가 없습니다</p>
				<p class="text-base-content/70 text-sm">
					영문 이름(base64, cron, jwt)이나 하는 일(인코딩, 인증서, 비교)로 찾아보세요.
				</p>
				<button class="btn btn-sm mt-2" onclick={() => (q = '')}>전체 보기</button>
			</div>
		</div>
	{/if}
{:else}
	{#if recent.length}
		<section class="mb-8" aria-labelledby="recent-h">
			<h2 id="recent-h" class="section-title">최근 사용</h2>
			<div class="flex flex-wrap gap-2" id="recent">
				{#each recent as t (t.slug)}
					<a href="{home}{t.slug}/" class="btn btn-sm bg-base-100 border-base-300 font-normal">
						<t.icon class="text-primary size-4" aria-hidden="true" />{t.name}
					</a>
				{/each}
			</div>
		</section>
	{/if}

	{#each categories as cat (cat)}
		<section class="mb-8" aria-labelledby="cat-{cat}">
			<h2 id="cat-{cat}" class="section-title">{cat}</h2>
			<div class="tool-grid">
				{#each tools.filter((t) => t.category === cat) as t (t.slug)}{@render card(t)}{/each}
			</div>
		</section>
	{/each}
{/if}
