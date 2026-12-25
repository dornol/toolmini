<script lang="ts">
	import { onMount } from 'svelte';
	import * as L from '#lib/links.js';
	import type { LinkItem, EolInfo } from '#lib/links.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Eye from '@lucide/svelte/icons/eye';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Plus from '@lucide/svelte/icons/plus';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Search from '@lucide/svelte/icons/search';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { saveFile } from '#lib/download.js';

	// ── 내 링크 · 숨김 ──
	let custom = $state<LinkItem[]>([]);
	let hidden = $state<string[]>([]);
	let showHidden = $state(false);
	let q = $state('');

	// 버전 정보를 endoflife.date 에서 가져올지 (끄면 외부 요청을 하지 않는다)
	const EOL_ON_KEY = 'links-eol-on';
	let eolOn = $state(true);

	onMount(() => {
		custom = L.getCustom();
		hidden = L.getHidden();
		try {
			eolOn = localStorage.getItem(EOL_ON_KEY) !== '0';
		} catch {
			/* 기본값 */
		}
	});

	function setEolOn(on: boolean) {
		eolOn = on;
		try {
			localStorage.setItem(EOL_ON_KEY, on ? '1' : '0');
		} catch {
			/* 이번 방문만 */
		}
	}

	/** 검색어가 있으면 한 목록으로, 없으면 묶음별로 */
	let found = $derived(L.searchLinks(q, custom, showHidden ? [] : hidden));
	let sections = $derived.by(() => {
		if (q.trim()) return [{ id: 'search', name: `‘${q.trim()}’ 검색 결과 ${found.length}개`, items: found.map((f) => f.item) }];
		const out: { id: string; name: string; items: LinkItem[] }[] = [];
		if (custom.length) out.push({ id: 'custom', name: L.CUSTOM_GROUP, items: custom });
		for (const g of L.GROUPS) {
			const items = showHidden ? g.items : g.items.filter((i) => !hidden.includes(i.id));
			if (items.length) out.push({ id: g.id, name: g.name, items });
		}
		return out;
	});

	function toggleHide(id: string) {
		hidden = hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id];
		L.setHidden(hidden);
	}

	// ── 추가 · 고치기 ──
	let editDialog: HTMLDialogElement;
	let editing = $state<{ id: string | null; name: string; url: string; desc: string; error: string }>({ id: null, name: '', url: '', desc: '', error: '' });

	function openEdit(item?: LinkItem) {
		editing = item ? { id: item.id, name: item.name, url: item.url, desc: item.desc, error: '' } : { id: null, name: '', url: '', desc: '', error: '' };
		editDialog.showModal();
	}

	function saveEdit(e: SubmitEvent) {
		e.preventDefault();
		let url: string;
		try {
			url = L.normalizeUrl(editing.url);
		} catch (err) {
			editing.error = (err as Error).message;
			return;
		}
		const name = editing.name.trim() || new URL(url).hostname;
		const item: LinkItem = { id: editing.id ?? L.newId(), name, url, desc: editing.desc.trim(), custom: true };
		custom = editing.id ? custom.map((c) => (c.id === editing.id ? item : c)) : [...custom, item];
		L.setCustom(custom);
		editDialog.close();
	}

	function remove(item: LinkItem) {
		if (!confirm(`‘${item.name}’ 링크를 지울까요?`)) return;
		custom = custom.filter((c) => c.id !== item.id);
		L.setCustom(custom);
	}

	// ── 백업 ──
	let backupDialog: HTMLDialogElement;
	let backupText = $state('');
	let importText = $state('');
	let importMsg = $state<{ ok: boolean; text: string } | null>(null);

	function openBackup() {
		backupText = L.exportBackup();
		importText = '';
		importMsg = null;
		backupDialog.showModal();
	}

	const downloadBackup = () => saveFile(backupText, 'toolmini-links.json', 'application/json');

	async function importFile(e: Event) {
		const file = (e.currentTarget as HTMLInputElement).files?.[0];
		if (file) importText = await file.text();
	}

	function doImport() {
		try {
			const r = L.importBackup(importText);
			custom = L.getCustom();
			hidden = L.getHidden();
			backupText = L.exportBackup();
			importMsg = { ok: true, text: `내 링크 ${r.added}개, 숨김 ${r.hidden}개를 합쳤습니다` };
		} catch (err) {
			importMsg = { ok: false, text: (err as Error).message };
		}
	}

	// ── 버전 정보 ──
	type EolState = { status: 'loading' } | { status: 'ok'; info: EolInfo } | { status: 'error'; error: string };
	let eol = $state<Record<string, EolState>>({});

	async function loadEol(product: string, fresh = false) {
		if (!fresh && eol[product]) return;
		eol[product] = { status: 'loading' };
		try {
			eol[product] = { status: 'ok', info: await L.fetchEol(product, fresh) };
		} catch (err) {
			eol[product] = { status: 'error', error: err instanceof TypeError ? '불러오지 못했습니다 (네트워크)' : (err as Error).message };
		}
	}

	function refreshAll() {
		L.clearEolCache();
		for (const p of Object.keys(eol)) loadEol(p, true);
	}

	/** 화면에 들어온 카드의 버전 정보만 불러온다 */
	/** 화면에 들어오면 한 번 버전 정보를 부른다 (attachment) */
	const whenVisible = (product: string) => (node: HTMLElement) => {
		const io = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) {
					loadEol(product);
					io.disconnect();
				}
			},
			{ rootMargin: '200px' }
		);
		io.observe(node);
		return () => io.disconnect();
	};
</script>

<h1 class="page-title">개발 링크 모음</h1>
<p class="page-lead">
	JDK 배포판·Spring·서버·컨테이너의 공식 사이트와 문서, GitHub, Docker Hub 를 모았습니다. 지원 중인 버전과 지원 종료일은
	<a class="link" href="https://endoflife.date/" target="_blank" rel="noopener noreferrer">endoflife.date</a> 에서 가져옵니다. 내 링크와 숨김은 이 브라우저에만 저장됩니다.
</p>

<div class="mb-6 flex flex-wrap items-center gap-2">
	<label class="input input-sm w-full sm:w-72">
		<Search class="size-4 opacity-70" aria-hidden="true" />
		<span class="sr-only">링크 찾기</span>
		<input type="search" bind:value={q} placeholder="찾기 — 예: temurin, tomcat, 도커" autocomplete="off" spellcheck="false" />
	</label>
	<button class="btn btn-sm btn-primary" onclick={() => openEdit()}><Plus class="size-4" aria-hidden="true" />링크 추가</button>
	<button class="btn btn-sm" onclick={openBackup}>백업 · 가져오기</button>
	<div class="ml-auto flex flex-wrap items-center gap-3">
		{#if hidden.length}
			<label class="flex cursor-pointer items-center gap-2 text-sm">
				<input type="checkbox" class="toggle toggle-sm" bind:checked={showHidden} />
				숨긴 항목 보기 ({hidden.length})
			</label>
		{/if}
		<label class="flex cursor-pointer items-center gap-2 text-sm">
			<input type="checkbox" class="toggle toggle-sm" checked={eolOn} onchange={(e) => setEolOn(e.currentTarget.checked)} />
			버전 정보
		</label>
		{#if eolOn}
			<button class="btn btn-sm btn-ghost" onclick={refreshAll} title="저장해 둔 버전 정보를 버리고 다시 받기 (평소에는 12시간 동안 재사용)">
				<RefreshCw class="size-4" aria-hidden="true" />새로 받기
			</button>
		{/if}
	</div>
</div>

{#snippet versions(product: string)}
	{const st = $derived(eol[product])}
	<div class="border-base-300 mt-3 border-t pt-3 text-sm" {@attach whenVisible(product)}>
		{#if !st}
			<!-- 화면에 들어온 카드만 불러온다: 아직 시작하지 않은 것은 도는 표시 없이 -->
			<p class="text-base-content/70">버전 정보는 화면에 들어오면 불러옵니다</p>
		{:else if st.status === 'loading'}
			<p class="text-base-content/70" aria-live="polite"><span class="loading loading-dots loading-xs align-middle"></span> 버전 정보 불러오는 중</p>
		{:else if st.status === 'error'}
			<p class="text-error flex flex-wrap items-center gap-2">
				{st.error}
				<button class="btn btn-xs" onclick={() => loadEol(product, true)}>다시 시도</button>
			</p>
		{:else}
			{const s = $derived(L.summarize(st.info))}
			{#if s.pick}
				<p class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
					<span class="badge badge-sm {s.pick.lts ? 'badge-primary badge-soft' : 'badge-ghost'}">{s.pick.lts ? 'LTS' : '지원 중'}</span>
					<span class="font-semibold">{s.pick.label.replace(/\s*\(LTS\)$/, '')}</span>
					{#if s.pick.latest}
						{#if s.pick.latestLink}
							<a class="link font-mono text-xs" href={s.pick.latestLink} target="_blank" rel="noopener noreferrer">{s.pick.latest}</a>
						{:else}
							<span class="font-mono text-xs">{s.pick.latest}</span>
						{/if}
					{/if}
					<span class="text-base-content/70 text-xs">{s.pick.eolFrom ? `지원 ~${s.pick.eolFrom}` : '종료일 미정'}</span>
				</p>
			{/if}
			{#if s.newest}
				<p class="text-base-content/70 mt-1 text-xs">
					{['최신 ' + s.newest.label, s.newest.latest, s.newest.eolFrom && `~${s.newest.eolFrom}`].filter(Boolean).join(' · ')}
				</p>
			{/if}
			{#if s.soon.length}
				<p class="text-warning mt-1 flex items-center gap-1 text-xs">
					<TriangleAlert class="size-3.5 shrink-0" aria-hidden="true" />
					6개월 안에 지원 종료: {s.soon.map((r) => `${r.name} (${r.eolFrom})`).join(', ')}
				</p>
			{/if}
			<details class="mt-2">
				<summary class="text-base-content/70 cursor-pointer text-xs">지원 중 {s.maintained.length}개 · 전체 {st.info.releases.length}개 버전 <span class="sr-only">(흐린 줄은 지원 종료)</span></summary>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex (스크롤되는 영역을 키보드로 움직이도록) -->
				<div class="mt-2 max-h-64 overflow-auto" tabindex="0" role="region" aria-label="{product} 버전 목록">
					<table class="table table-xs">
						<thead><tr><th>버전</th><th>최신</th><th>지원 종료일</th></tr></thead>
						<tbody>
							{#each st.info.releases as r (r.name)}
								<tr class={r.eol ? 'text-base-content/70' : ''}>
									<td class="whitespace-nowrap">{r.label}</td>
									<td class="font-mono whitespace-nowrap">{r.latest ?? ''}</td>
									<td class="whitespace-nowrap">{r.eolFrom ?? '미정'}{#if r.eol}<span class="sr-only"> (종료됨)</span>{/if}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<a class="link mt-1 inline-block text-xs" href={st.info.page} target="_blank" rel="noopener noreferrer">endoflife.date 에서 보기</a>
			</details>
		{/if}
	</div>
{/snippet}

{#snippet card(item: LinkItem)}
	{const isHidden = $derived(!item.custom && hidden.includes(item.id))}
	<article class="card card-border bg-base-100 {isHidden ? 'opacity-60' : ''}">
		<div class="card-body gap-1 p-4">
			<div class="flex items-start gap-2">
				<h3 class="min-w-0 flex-1 font-semibold">
					<a class="link link-hover break-words" href={item.url} target="_blank" rel="noopener noreferrer">
						{item.name}<ExternalLink class="ml-1 inline size-3.5 align-[-2px] opacity-60" aria-hidden="true" /><span class="sr-only">(새 탭)</span>
					</a>
				</h3>
				{#if item.custom}
					<button class="btn btn-ghost btn-xs btn-square" aria-label="‘{item.name}’ 고치기" onclick={() => openEdit(item)}><Pencil class="size-3.5" aria-hidden="true" /></button>
					<button class="btn btn-ghost btn-xs btn-square" aria-label="‘{item.name}’ 지우기" onclick={() => remove(item)}><Trash class="size-3.5" aria-hidden="true" /></button>
				{:else}
					<button class="btn btn-ghost btn-xs btn-square" aria-label="‘{item.name}’ {isHidden ? '다시 보이기' : '숨기기'}" title={isHidden ? '다시 보이기' : '숨기기'} onclick={() => toggleHide(item.id)}>
						{#if isHidden}<Eye class="size-3.5" aria-hidden="true" />{:else}<EyeOff class="size-3.5" aria-hidden="true" />{/if}
					</button>
				{/if}
			</div>
			{#if item.desc}<p class="text-base-content/70 text-sm leading-relaxed">{item.desc}</p>{/if}
			{#if item.more?.length}
				<ul class="mt-1 flex flex-wrap gap-1" aria-label="{item.name} 관련 링크">
					{#each item.more as m (m.url)}
						<li><a class="btn btn-xs border-base-300 font-normal" href={m.url} target="_blank" rel="noopener noreferrer">{m.label}</a></li>
					{/each}
				</ul>
			{/if}
			{#if item.eol && eolOn}{@render versions(item.eol)}{/if}
		</div>
	</article>
{/snippet}

{#each sections as sec (sec.id)}
	<section class="mb-8" aria-labelledby="sec-{sec.id}">
		<h2 id="sec-{sec.id}" class="section-title">{sec.name}</h2>
		{#if sec.items.length}
			<!-- 버전 표를 펼친 카드가 같은 줄의 다른 카드까지 늘리지 않도록 위로 붙인다 -->
			<div class="tool-grid items-start">
				{#each sec.items as item (item.id)}{@render card(item)}{/each}
			</div>
		{:else}
			<div class="panel">
				<div class="card-body items-center py-8 text-center">
					<p class="font-medium">맞는 링크가 없습니다</p>
					<p class="text-base-content/70 text-sm">제품 이름(temurin, tomcat)이나 하는 일(캐시, 레지스트리)로 찾아보세요. 숨긴 항목은 검색에서 빠집니다.</p>
					<button class="btn btn-sm mt-2" onclick={() => (q = '')}>전체 보기</button>
				</div>
			</div>
		{/if}
	</section>
{/each}

<dialog class="modal" bind:this={editDialog} aria-labelledby="edit-title">
	<form class="modal-box flex max-w-md flex-col gap-3" onsubmit={saveEdit}>
		<h2 class="text-lg font-semibold" id="edit-title">{editing.id ? '링크 고치기' : '링크 추가'}</h2>
		<label class="flex flex-col gap-1">
			<span class="label text-sm">주소</span>
			<input class="input w-full font-mono" bind:value={editing.url} oninput={() => (editing.error = '')} placeholder="https://example.com" required autocomplete="off" spellcheck="false" aria-invalid={!!editing.error} aria-describedby={editing.error ? 'edit-error' : undefined} />
		</label>
		{#if editing.error}<p class="text-error text-sm" id="edit-error" role="alert">{editing.error}</p>{/if}
		<label class="flex flex-col gap-1">
			<span class="label text-sm">이름 <span class="text-base-content/70">(비우면 도메인)</span></span>
			<input class="input w-full" bind:value={editing.name} autocomplete="off" />
		</label>
		<label class="flex flex-col gap-1">
			<span class="label text-sm">설명 <span class="text-base-content/70">(선택)</span></span>
			<input class="input w-full" bind:value={editing.desc} autocomplete="off" />
		</label>
		<div class="modal-action mt-1">
			<button type="button" class="btn btn-sm" onclick={() => editDialog.close()}>취소</button>
			<button type="submit" class="btn btn-sm btn-primary">저장</button>
		</div>
	</form>
	<form method="dialog" class="modal-backdrop"><button aria-label="닫기">닫기</button></form>
</dialog>

<dialog class="modal" bind:this={backupDialog} aria-labelledby="backup-title">
	<div class="modal-box flex max-w-2xl flex-col gap-4">
		<h2 class="text-lg font-semibold" id="backup-title">백업 · 가져오기</h2>
		<section class="flex flex-col gap-2" aria-labelledby="export-h">
			<div class="flex items-center gap-2">
				<h3 id="export-h" class="text-sm font-semibold">내보내기</h3>
				<span class="text-base-content/70 text-xs">내 링크 {custom.length}개 · 숨김 {hidden.length}개</span>
				<span class="ml-auto flex gap-1"><CopyButton text={backupText} /><button class="btn btn-xs border-base-300" onclick={downloadBackup}>파일로 받기</button></span>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex (스크롤되는 영역을 키보드로 움직이도록) -->
			<pre class="output max-h-40 overflow-auto text-xs" tabindex="0" aria-label="백업 JSON">{backupText}</pre>
		</section>
		<section class="flex flex-col gap-2" aria-labelledby="import-h">
			<h3 id="import-h" class="text-sm font-semibold">가져오기</h3>
			<p class="text-base-content/70 text-xs">다른 브라우저에서 내보낸 JSON 을 붙여 넣거나 파일을 고르세요. 지금 목록에 합쳐지고, 같은 링크는 덮어씁니다.</p>
			<input type="file" accept="application/json,.json" class="file-input file-input-sm w-full" aria-label="백업 파일 고르기" onchange={importFile} />
			<textarea class="textarea w-full font-mono text-xs" rows="4" bind:value={importText} aria-label="백업 JSON 붙여 넣기" placeholder={'{"version": 1, "custom": [...], "hidden": [...]}'}></textarea>
			{#if importMsg}<p class="text-sm {importMsg.ok ? 'text-success' : 'text-error'}" role="status">{importMsg.text}</p>{/if}
			<div><button class="btn btn-sm btn-primary" onclick={doImport} disabled={!importText.trim()}>가져오기</button></div>
		</section>
		<div class="modal-action mt-0"><button class="btn btn-sm" onclick={() => backupDialog.close()}>닫기</button></div>
	</div>
	<form method="dialog" class="modal-backdrop"><button aria-label="닫기">닫기</button></form>
</dialog>
