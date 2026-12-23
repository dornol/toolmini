<script lang="ts">
	import { onFileHandoff } from '#lib/handoff.js';
	import DropZone from '#lib/DropZone.svelte';
	import * as E from '#lib/epub.js';
	import { saveFile } from '#lib/download.js';
	import { asset } from '$app/paths';
	import { onMount } from 'svelte';

	// 지어낸 예시 글
	const SAMPLES: [string, string][] = [
		[
			'별빛 정원.txt',
			`별빛 정원
지은이: 아무개

프롤로그
  오래된 정원에는 밤마다 별이 내려앉았다.


제 1 화 - 문지기
  문지기는 열쇠를 세 번 돌렸다.
  "오늘도 별이 떨어졌나?"

제 2 화 - 첫 손님
  손님은 등불 하나만 들고 왔다.

에필로그
  정원은 오늘도 조용하다.
`
		],
		[
			'Paper Lantern 1-2.txt',
			`Chapter 1
The lantern was made of paper and patience.

Chapter 2
Nobody remembered who lit it first.
`
		]
	];
	const ENCODINGS: [string, string][] = [
		['auto', '자동'],
		['utf-8', 'UTF-8'],
		['euc-kr', 'CP949 (EUC-KR)'],
		['utf-16le', 'UTF-16LE'],
		['utf-16be', 'UTF-16BE']
	];
	const LANGS: [string, string][] = [
		['ko', '한국어'],
		['en', '영어'],
		['ja', '일본어'],
		['zh', '중국어']
	];

	type Item = {
		id: number;
		fileName: string;
		bytes: Uint8Array;
		title: string;
		author: string;
		encoding: string;
		cover: E.Cover | null;
		coverUrl: string;
		error: string;
	};
	type Analysis = { encoding: string; chars: number; broken: number; result: E.SplitResult };

	let items = $state<Item[]>([]);
	let sel = $state(0);
	let lang = $state('ko');
	let mode = $state<E.SplitMode>('auto');
	let custom = $state('');
	let blank = $state<'keep' | 'drop'>('keep');
	let join = $state(false);
	let indent = $state(true);
	let error = $state('');
	let progress = $state<{ done: number; total: number } | null>(null);
	let open = $state(0);
	let nextId = 1;

	// 파일마다 마지막 분석만 기억한다 (제목을 고칠 때 큰 파일을 다시 나누지 않도록)
	const cache = new Map<number, { key: string; value: Analysis }>();
	function analyze(it: Item, mode: E.SplitMode, custom: string): Analysis {
		const key = `${it.encoding}\n${mode}\n${custom}`;
		const hit = cache.get(it.id);
		if (hit?.key === key) return hit.value;
		const d = it.encoding === 'auto' ? E.decode(it.bytes) : { text: new TextDecoder(it.encoding).decode(it.bytes), encoding: ENCODINGS.find(([k]) => k === it.encoding)![1] };
		const value: Analysis = { encoding: d.encoding, chars: d.text.length, broken: d.text.match(/�/g)?.length ?? 0, result: E.split(d.text, { mode, custom }) };
		cache.set(it.id, { key, value });
		return value;
	}
	const analyses = $derived(items.map((it) => analyze(it, mode, custom)));
	const cur = $derived(items[sel] ?? null);
	const result = $derived(analyses[sel]?.result ?? null);
	const usedLabel = (used: string | null) => (used === 'custom' ? '직접 입력' : (E.PATTERNS.find((p) => p.id === used)?.label ?? null));
	const chars = (c: E.Chapter) => c.lines.reduce((s, l) => s + l.trim().length, 0);
	const paras = $derived(result?.chapters[open] ? E.paragraphs(result.chapters[open].lines, { blank, join }) : []);
	const noHeading = $derived(analyses.filter((a) => !a.result.used).length);
	const hint = $derived(
		mode === 'none' || !noHeading
			? ''
			: items.length === 1
				? '제목 줄을 찾지 못해 약 3만 자마다 나눕니다(짧으면 한 장). 다른 방식이나 정규식을 골라 보세요.'
				: `${noHeading}개 파일에서 제목 줄을 찾지 못해 약 3만 자마다 나눕니다(짧으면 한 장). 장 나누기 방식이나 정규식을 바꿔 보세요.`
	);

	async function onfiles(files: File[]) {
		error = '';
		const added: Item[] = [];
		for (const f of files) {
			if (!/\.txt$/i.test(f.name) && f.type && f.type !== 'text/plain') {
				error = `txt 가 아니라 건너뜀: ${f.name}`;
				continue;
			}
			added.push(newItem(f.name, new Uint8Array(await f.arrayBuffer())));
		}
		if (!added.length) return;
		const first = items.length;
		items.push(...added);
		select(first);
	}
	function newItem(fileName: string, bytes: Uint8Array): Item {
		return { id: nextId++, fileName, bytes, title: E.guessTitle(fileName), author: '', encoding: 'auto', cover: null, coverUrl: '', error: '' };
	}
	function loadSample() {
		clear();
		items.push(...SAMPLES.map(([n, t]) => newItem(n, new TextEncoder().encode(t))));
		items[0].author = '아무개';
		select(0);
	}
	function select(i: number) {
		sel = i;
		open = 0;
	}
	function remove(i: number) {
		const [it] = items.splice(i, 1);
		cache.delete(it.id);
		if (it.coverUrl) URL.revokeObjectURL(it.coverUrl);
		if (sel >= items.length) sel = Math.max(0, items.length - 1);
		else if (sel > i) sel--;
		open = 0;
	}
	function clear() {
		for (const it of items) if (it.coverUrl) URL.revokeObjectURL(it.coverUrl);
		items = [];
		cache.clear();
		sel = 0;
		open = 0;
		error = '';
	}
	async function oncover(files: File[]) {
		const f = files[0];
		if (!f || !cur) return;
		if (!E.COVER_TYPES[f.type]) {
			error = `표지 그림은 JPG·PNG·GIF·WebP 만 넣을 수 있습니다 (${f.type || f.name})`;
			return;
		}
		error = '';
		cur.cover = { data: new Uint8Array(await f.arrayBuffer()), type: f.type };
		if (cur.coverUrl) URL.revokeObjectURL(cur.coverUrl);
		cur.coverUrl = URL.createObjectURL(f);
	}
	function removeCover() {
		if (!cur) return;
		if (cur.coverUrl) URL.revokeObjectURL(cur.coverUrl);
		cur.cover = null;
		cur.coverUrl = '';
	}

	function build(i: number): Promise<Uint8Array> {
		const it = items[i];
		return E.buildEpub(analyses[i].result.chapters, { title: it.title, author: it.author, lang, blank, join, indent, cover: it.cover ?? undefined });
	}
	async function saveOne(i: number) {
		error = '';
		try {
			items[i].error = '';
			saveFile((await build(i)) as Uint8Array<ArrayBuffer>, E.uniqueNames([items[i].title])[0], 'application/epub+zip');
		} catch (e) {
			items[i].error = e instanceof Error ? e.message : String(e);
		}
	}
	/** 모두: 한 권이면 epub, 여러 권이면 zip 하나. 실패한 파일은 빼고 표에 이유를 남긴다 */
	async function saveAll() {
		if (items.length === 1) return saveOne(0);
		error = '';
		progress = { done: 0, total: items.length };
		const books: { title: string; data: Uint8Array }[] = [];
		try {
			for (let i = 0; i < items.length; i++) {
				items[i].error = '';
				try {
					books.push({ title: items[i].title, data: await build(i) });
				} catch (e) {
					items[i].error = e instanceof Error ? e.message : String(e);
				}
				progress = { done: i + 1, total: items.length };
				// 화면이 진행 상황을 그릴 틈
				await new Promise((r) => setTimeout(r));
			}
			if (!books.length) {
				error = '만든 책이 없습니다. 표의 오류를 확인하세요';
				return;
			}
			const zip = await E.bundle(books);
			saveFile(zip as Uint8Array<ArrayBuffer>, `epub ${books.length}권.zip`, 'application/zip');
			if (books.length < items.length) error = `${items.length - books.length}개는 만들지 못해 빼고 묶었습니다`;
		} finally {
			progress = null;
		}
	}
	// ── 보기 탭: static/reader (foliate-js, CSP 로 책 속 스크립트 차단) 를 iframe 으로 ──
	const READER = asset('reader/index.html');
	let tab = $state<'make' | 'view'>('make');
	/** 보기 탭을 한 번 열면 iframe 을 계속 둔다 (읽던 자리 유지) */
	let viewerMounted = $state(false);
	let frame = $state<HTMLIFrameElement>();
	let readerReady = false;
	let pending: File | null = null;
	function setTab(t: 'make' | 'view') {
		tab = t;
		if (t === 'view') viewerMounted = true;
		const u = new URL(location.href);
		if (t === 'view') u.searchParams.set('tab', 'view');
		else u.searchParams.delete('tab');
		history.replaceState(history.state, '', u);
	}
	function postToReader(file: File) {
		frame?.contentWindow?.postMessage({ type: 'toolmini-reader-open', file }, location.origin);
	}
	/** 만든 책을 보기 탭에서 연다. 뷰어가 아직 준비 전이면 준비 신호를 받고 보낸다 */
	function openInViewer(file: File) {
		setTab('view');
		if (readerReady) postToReader(file);
		else pending = file;
	}
	onFileHandoff('epub', (h) => openInViewer(h.file));
	onMount(() => {
		if (new URLSearchParams(location.search).get('tab') === 'view') setTab('view');
		const onmsg = (e: MessageEvent) => {
			if (e.origin !== location.origin || e.source !== frame?.contentWindow || e.data?.type !== 'toolmini-reader-ready') return;
			readerReady = true;
			if (pending) postToReader(pending), (pending = null);
		};
		window.addEventListener('message', onmsg);
		return () => window.removeEventListener('message', onmsg);
	});
	async function viewOne(i: number) {
		try {
			items[i].error = '';
			const data = (await build(i)) as Uint8Array<ArrayBuffer>;
			openInViewer(new File([data], E.uniqueNames([items[i].title])[0], { type: 'application/epub+zip' }));
		} catch (e) {
			items[i].error = e instanceof Error ? e.message : String(e);
		}
	}
</script>

<h1 class="page-title">TXT → EPUB · EPUB 보기</h1>
<p class="page-lead">
	<strong>만들기</strong>: txt 소설·글을 전자책 리더(리디·크레마·코보·애플 북스 등)에서 읽을 EPUB 으로 바꿉니다. 인코딩(UTF-8·CP949)을 알아서 맞추고, <code>제 1 화</code>·<code>1장</code>·<code>Chapter 1</code>·<code>&lt;1&gt;</code>
	같은 제목 줄로 장과 차례를 나눕니다. 여러 파일을 한 번에 넣으면 zip 하나로 받습니다. <strong>보기</strong>: EPUB·MOBI·AZW3·FB2·CBZ 를 쪽 넘김·스크롤로 읽습니다 (DRM 없는 책만, 책 속 스크립트는 막음).
	파일은 브라우저 밖으로 나가지 않습니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" id="tab-make" aria-selected={tab === 'make'} class="tab" class:tab-active={tab === 'make'} onclick={() => setTab('make')}>만들기 (TXT → EPUB)</button>
	<button role="tab" id="tab-view" aria-selected={tab === 'view'} class="tab" class:tab-active={tab === 'view'} onclick={() => setTab('view')}>보기</button>
</div>

<div class:hidden={tab !== 'view'}>
	<section class="panel" aria-label="EPUB 보기">
		<div class="card-body gap-2 p-2">
			<div class="flex flex-wrap items-center gap-2 px-2 text-sm">
				<span class="text-base-content/70">파일을 고르거나 끌어다 놓으세요. 글자 크기·테마·읽던 자리는 이 브라우저에 저장됩니다.</span>
				<a class="link ml-auto text-xs" href={READER} target="_blank" rel="noopener">새 창으로 열기 ↗</a>
			</div>
			{#if viewerMounted}
				<iframe bind:this={frame} src={READER} title="EPUB 보기" class="rounded-box border-base-300 h-[80vh] min-h-[28rem] w-full border"></iframe>
			{/if}
		</div>
	</section>
</div>

<div class:hidden={tab !== 'make'}>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">txt 파일</h2>
			<div class="ml-auto flex gap-2">
				{#if items.length}<button class="btn btn-xs btn-ghost" onclick={clear}>모두 빼기</button>{/if}
				<button class="btn btn-xs btn-soft" onclick={loadSample}>예시 (2권)</button>
			</div>
		</div>
		<DropZone {onfiles} multiple accept=".txt,text/plain" label="txt 파일을 끌어다 놓거나 클릭해서 선택 (여러 개 가능)" />
		{#if error}<div role="alert" class="alert alert-error alert-soft text-sm">{error}</div>{/if}

		{#if items.length}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 표는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="border-base-300 rounded-box max-h-[24rem] overflow-auto border" tabindex="0" role="region" aria-label="파일 목록">
				<table class="table-sm table-pin-rows table" id="epub-files">
					<thead>
						<tr><th>제목</th><th>지은이</th><th>파일</th><th>인코딩</th><th>장</th><th></th></tr>
					</thead>
					<tbody>
						{#each items as it, i (it.id)}
							{@const a = analyses[i]}
							<tr class={sel === i ? 'bg-base-200' : ''} onclick={() => sel !== i && select(i)}>
								<td class="min-w-40"><input class="input input-xs w-full" bind:value={it.title} aria-label="{it.fileName} 제목" /></td>
								<td class="min-w-28"><input class="input input-xs w-full" bind:value={it.author} aria-label="{it.fileName} 지은이" /></td>
								<td class="max-w-48">
									<div class="truncate text-xs" title={it.fileName}>{it.fileName}</div>
									<div class="text-base-content/60 text-xs">{a.chars.toLocaleString()}자</div>
								</td>
								<td>
									<select class="select select-xs w-auto" bind:value={it.encoding} aria-label="{it.fileName} 인코딩">
										{#each ENCODINGS as [k, l] (k)}<option value={k}>{l}{k === 'auto' && it.encoding === 'auto' ? ` (${a.encoding})` : ''}</option>{/each}
									</select>
									{#if a.broken}<div class="text-warning text-xs">읽지 못한 글자 {a.broken.toLocaleString()}개</div>{/if}
								</td>
								<td class="text-xs whitespace-nowrap">
									{a.result.chapters.length}장
									{#if a.result.used}<div class="text-base-content/60">{usedLabel(a.result.used)}</div>
									{:else}<div class="text-warning">제목 줄 못 찾음</div>{/if}
									{#if it.cover}<div class="text-base-content/60">표지 있음</div>{/if}
								</td>
								<td class="whitespace-nowrap">
									<button class="btn btn-xs btn-ghost" onclick={() => viewOne(i)} title="만든 책을 보기 탭에서 열기">보기</button>
									<button class="btn btn-xs btn-ghost" onclick={() => saveOne(i)} title="이 책만 epub 으로">받기</button>
									<button class="btn btn-xs btn-ghost" onclick={(e) => (e.stopPropagation(), remove(i))} aria-label="{it.fileName} 빼기">빼기</button>
									{#if it.error}<div role="alert" class="text-error max-w-48 text-xs whitespace-normal">{it.error}</div>{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if hint}
				<div role="status" class="alert alert-info alert-soft text-sm">{hint}</div>
			{/if}
		{/if}
	</div>
</section>

{#if items.length && cur && result}
	<section class="panel mt-4" aria-labelledby="opt-h">
		<div class="card-body gap-3">
			<h2 id="opt-h" class="font-semibold">설정 <span class="text-base-content/60 text-sm font-normal">모든 파일에 적용</span></h2>
			<div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
				<label class="flex items-center gap-1">
					장 나누기
					<select class="select select-xs w-auto" bind:value={mode} onchange={() => (open = 0)}>
						<option value="auto">자동 (파일마다 고름)</option>
						{#each E.PATTERNS as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
						<option value="custom">정규식 직접 입력</option>
						<option value="none">나누지 않기 (크기로만)</option>
					</select>
				</label>
				{#if mode === 'custom'}
					<input class="input input-xs w-64 font-mono" bind:value={custom} placeholder="^=+\s*\d+\s*=+$" aria-label="장 제목 정규식" spellcheck="false" />
				{/if}
				<label class="flex items-center gap-1">
					언어
					<select class="select select-xs w-auto" bind:value={lang}>
						{#each LANGS as [k, l] (k)}<option value={k}>{l}</option>{/each}
					</select>
				</label>
				<label class="flex items-center gap-1">
					빈 줄
					<select class="select select-xs w-auto" bind:value={blank}>
						<option value="keep">한 칸 띄움으로</option>
						<option value="drop">없애기</option>
					</select>
				</label>
				<label class="flex items-center gap-1" title="일정한 폭에서 강제로 줄을 바꾼 txt 를 빈 줄 단위 문단으로 합칩니다">
					<input type="checkbox" class="checkbox checkbox-xs" bind:checked={join} /> 줄 이어 붙이기
				</label>
				<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={indent} /> 문단 들여쓰기</label>
			</div>
			{#if result.error}<div role="alert" class="alert alert-error alert-soft text-sm">{result.error}</div>{/if}
			<div class="flex flex-wrap items-center gap-2">
				<button class="btn btn-primary btn-sm" onclick={saveAll} disabled={progress !== null}>
					{#if progress}만드는 중… {progress.done}/{progress.total}{:else if items.length > 1}모두 zip 으로 받기 ({items.length}권){:else}EPUB 저장{/if}
				</button>
			</div>
		</div>
	</section>

	<section class="panel mt-4" aria-labelledby="toc-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="toc-h" class="min-w-0 truncate font-semibold">{cur.title || cur.fileName} <span class="text-base-content/60 text-sm font-normal">{result.chapters.length}장</span></h2>
				{#if items.length > 1}<span class="text-base-content/60 text-xs">표에서 줄을 누르면 그 파일을 봅니다</span>{/if}
			</div>
			<div class="flex flex-wrap items-start gap-3">
				<div class="w-full sm:w-72">
					<span class="text-sm">이 책의 표지 (선택)</span>
					<DropZone onfiles={oncover} accept="image/jpeg,image/png,image/gif,image/webp" label="JPG·PNG·GIF·WebP" />
				</div>
				{#if cur.coverUrl}
					<div class="flex items-end gap-2">
						<img src={cur.coverUrl} alt="표지 미리보기" class="rounded-box border-base-300 h-28 border" />
						<button class="btn btn-xs btn-ghost" onclick={removeCover}>표지 빼기</button>
					</div>
				{/if}
			</div>
			<div class="grid gap-3 md:grid-cols-[minmax(0,18rem)_1fr]">
				<ol class="border-base-300 rounded-box max-h-[28rem] overflow-auto border text-sm">
					{#each result.chapters as c, i (i)}
						<li>
							<button class="hover:bg-base-200 flex w-full gap-2 px-3 py-1.5 text-left {open === i ? 'bg-base-200 font-medium' : ''}" onclick={() => (open = i)} aria-current={open === i}>
								<span class="min-w-0 flex-1 truncate">{c.title}</span>
								<span class="text-base-content/60 shrink-0 text-xs">{chars(c).toLocaleString()}자</span>
							</button>
						</li>
					{/each}
				</ol>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 미리보기는 키보드로 스크롤할 수 있어야 한다 -->
				<article class="border-base-300 rounded-box max-h-[28rem] overflow-auto border p-4 leading-relaxed" {lang} tabindex="0" aria-label="장 미리보기">
					{#if result.chapters[open]?.heading}<h3 class="mb-3 text-center text-lg font-semibold">{result.chapters[open].title}</h3>{/if}
					{#each paras.slice(0, 60) as p, i (i)}
						{#if p === ''}<div class="h-[1em]"></div>{:else}<p class={indent ? 'indent-[1em]' : ''}>{p}</p>{/if}
					{/each}
					{#if paras.length > 60}<p class="text-base-content/60 mt-2 text-xs">… 앞부분만 보여 줍니다</p>{/if}
				</article>
			</div>
		</div>
	</section>
{/if}
</div>
