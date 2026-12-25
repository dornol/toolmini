<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { tick } from 'svelte';
	import { tools, searchTools, getRecent, type Tool } from '#lib/tools.js';
	import Search from '@lucide/svelte/icons/search';
	import History from '@lucide/svelte/icons/clock-arrow-up';
	import CornerDownLeft from '@lucide/svelte/icons/corner-down-left';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import { searchLinks, getCustom, getHidden, type Found, type LinkItem } from '#lib/links.js';

	let dialog: HTMLDialogElement;
	let input: HTMLInputElement;
	let list = $state<HTMLUListElement>();
	let q = $state('');
	let sel = $state(0);
	let recent = $state<string[]>([]);
	let custom: LinkItem[] = [];
	let hidden: string[] = [];

	/** 도구 아래에 개발 링크 모음의 링크도 찾아 보여 준다 (검색어가 있을 때만) */
	const LINK_LIMIT = 8;
	type Entry = { kind: 'tool'; id: string; t: Tool } | { kind: 'link'; id: string; f: Found };

	const home = resolve('/');

	/** 검색어가 없으면 최근 사용한 도구를 먼저, 그다음 나머지를 등록 순서대로 */
	let results = $derived.by((): Entry[] => {
		const tool = (t: Tool): Entry => ({ kind: 'tool', id: t.slug, t });
		if (q.trim())
			return [...searchTools(q).map(tool), ...searchLinks(q, custom, hidden).slice(0, LINK_LIMIT).map((f): Entry => ({ kind: 'link', id: `link-${f.item.id}`, f }))];
		const first = recent.map((s) => tools.find((t) => t.slug === s)).filter((t): t is Tool => !!t);
		return [...first, ...tools.filter((t) => !recent.includes(t.slug))].map(tool);
	});
	let firstLink = $derived(results.findIndex((r) => r.kind === 'link'));

	export function open() {
		if (dialog.open) return;
		q = '';
		sel = 0;
		recent = getRecent();
		custom = getCustom();
		hidden = getHidden();
		dialog.showModal();
		input.focus();
	}

	function go(e: Entry) {
		dialog.close();
		if (e.kind === 'tool') goto(`${home}${e.t.slug}/`);
		else window.open(e.f.item.url, '_blank', 'noopener,noreferrer');
	}

	async function move(delta: number) {
		if (!results.length) return;
		sel = (sel + delta + results.length) % results.length;
		await tick();
		list?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.isComposing) return; // 한글 조합 중 Enter는 글자 확정용
		if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) {
			e.preventDefault();
			move(1);
		} else if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) {
			e.preventDefault();
			move(-1);
		} else if (e.key === 'Enter' && results[sel]) {
			e.preventDefault();
			go(results[sel]);
		}
	}
</script>

<dialog bind:this={dialog} class="modal modal-top sm:modal-middle" aria-label="도구 찾기">
	<div class="modal-box flex max-h-[80vh] max-w-xl flex-col p-0 sm:mt-0">
		<label class="border-base-300 flex items-center gap-3 border-b px-4">
			<Search class="text-base-content/70 size-5 shrink-0" aria-hidden="true" />
			<span class="sr-only">도구 이름이나 하는 일로 찾기</span>
			<input
				bind:this={input}
				bind:value={q}
				oninput={() => (sel = 0)}
				{onkeydown}
				id="palette-input"
				class="h-14 min-w-0 flex-1 bg-transparent text-base outline-none"
				placeholder="도구·링크 찾기 — 예: base64, 인증서, temurin"
				autocomplete="off"
				spellcheck="false"
				role="combobox"
				aria-expanded="true"
				aria-controls="palette-list"
				aria-activedescendant={results[sel] ? `palette-${results[sel].id}` : undefined}
			/>
			<kbd class="kbd kbd-sm hidden sm:inline-flex">Esc</kbd>
		</label>

		{#if results.length}
			<ul bind:this={list} id="palette-list" role="listbox" aria-label="도구와 링크" class="flex-1 overflow-y-auto p-2">
				{#each results as e, i (e.id)}
					{const isRecent = $derived(e.kind === 'tool' && !q.trim() && recent.includes(e.t.slug))}
					{#if i === firstLink}
						<li role="presentation" class="text-base-content/70 px-3 pt-3 pb-1 text-xs font-semibold">링크 (새 탭에서 열림)</li>
					{/if}
					<!-- 키보드 조작은 입력 칸의 combobox가 맡는다 -->
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<li
						id="palette-{e.id}"
						data-i={i}
						role="option"
						aria-selected={i === sel}
						class="rounded-field flex cursor-pointer items-center gap-3 px-3 py-2.5 {i === sel ? 'bg-primary/10' : ''}"
						onclick={() => go(e)}
						onmousemove={() => (sel = i)}
					>
						<span class="rounded-field bg-base-200 text-base-content/80 grid size-8 shrink-0 place-items-center {i === sel ? 'bg-primary/15! text-primary!' : ''}">
							{#if e.kind === 'tool'}<e.t.icon class="size-4" aria-hidden="true" />{:else}<ExternalLink class="size-4" aria-hidden="true" />{/if}
						</span>
						<span class="min-w-0 flex-1">
							<span class="block font-medium">{e.kind === 'tool' ? e.t.name : e.f.item.name}</span>
							<span class="text-base-content/70 block truncate text-sm">{e.kind === 'tool' ? e.t.desc : e.f.item.desc || e.f.item.url}</span>
						</span>
						{#if e.kind === 'link'}
							<span class="text-base-content/70 shrink-0 text-xs">{e.f.group}</span>
						{:else if isRecent}
							<span class="text-base-content/70 flex shrink-0 items-center gap-1 text-xs">
								<History class="size-3.5" aria-hidden="true" />최근
							</span>
						{:else}
							<span class="text-base-content/70 shrink-0 text-xs">{e.t.category}</span>
						{/if}
						{#if i === sel}<CornerDownLeft class="text-base-content/70 hidden size-4 shrink-0 sm:block" aria-hidden="true" />{/if}
					</li>
				{/each}
			</ul>
		{:else}
			<div class="px-6 py-10 text-center" role="status">
				<p class="font-medium">‘{q}’에 맞는 도구나 링크가 없습니다</p>
				<p class="text-base-content/70 mt-1 text-sm">
					영문 이름(base64, cron, jwt)이나 하는 일(인코딩, 인증서, 비교)로 찾아보세요.
				</p>
			</div>
		{/if}

		<div class="border-base-300 text-base-content/70 hidden gap-4 border-t px-4 py-2 text-xs sm:flex">
			<span><kbd class="kbd kbd-xs">↑</kbd> <kbd class="kbd kbd-xs">↓</kbd> 이동</span>
			<span><kbd class="kbd kbd-xs">Enter</kbd> 열기</span>
			<span><kbd class="kbd kbd-xs">Esc</kbd> 닫기</span>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop">
		<button tabindex="-1">닫기</button>
	</form>
</dialog>
