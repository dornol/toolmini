<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { tick } from 'svelte';
	import { tools, searchTools, getRecent, type Tool } from '#lib/tools.js';
	import Search from '@lucide/svelte/icons/search';
	import History from '@lucide/svelte/icons/clock-arrow-up';
	import CornerDownLeft from '@lucide/svelte/icons/corner-down-left';

	let dialog: HTMLDialogElement;
	let input: HTMLInputElement;
	let list = $state<HTMLUListElement>();
	let q = $state('');
	let sel = $state(0);
	let recent = $state<string[]>([]);

	const home = resolve('/');

	/** 검색어가 없으면 최근 사용한 도구를 먼저, 그다음 나머지를 등록 순서대로 */
	let results = $derived.by((): Tool[] => {
		if (q.trim()) return searchTools(q);
		const first = recent.map((s) => tools.find((t) => t.slug === s)).filter((t): t is Tool => !!t);
		return [...first, ...tools.filter((t) => !recent.includes(t.slug))];
	});

	export function open() {
		if (dialog.open) return;
		q = '';
		sel = 0;
		recent = getRecent();
		dialog.showModal();
		input.focus();
	}

	function go(t: Tool) {
		dialog.close();
		goto(`${home}${t.slug}/`);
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
				placeholder="도구 찾기 — 예: base64, 인증서, 크론"
				autocomplete="off"
				spellcheck="false"
				role="combobox"
				aria-expanded="true"
				aria-controls="palette-list"
				aria-activedescendant={results[sel] ? `palette-${results[sel].slug}` : undefined}
			/>
			<kbd class="kbd kbd-sm hidden sm:inline-flex">Esc</kbd>
		</label>

		{#if results.length}
			<ul bind:this={list} id="palette-list" role="listbox" aria-label="도구" class="flex-1 overflow-y-auto p-2">
				{#each results as t, i (t.slug)}
					{@const isRecent = !q.trim() && recent.includes(t.slug)}
					<!-- 키보드 조작은 입력 칸의 combobox가 맡는다 -->
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<li
						id="palette-{t.slug}"
						data-i={i}
						role="option"
						aria-selected={i === sel}
						class="rounded-field flex cursor-pointer items-center gap-3 px-3 py-2.5 {i === sel ? 'bg-primary/10' : ''}"
						onclick={() => go(t)}
						onmousemove={() => (sel = i)}
					>
						<span class="rounded-field bg-base-200 text-base-content/80 grid size-8 shrink-0 place-items-center {i === sel ? 'bg-primary/15! text-primary!' : ''}">
							<t.icon class="size-4" aria-hidden="true" />
						</span>
						<span class="min-w-0 flex-1">
							<span class="block font-medium">{t.name}</span>
							<span class="text-base-content/70 block truncate text-sm">{t.desc}</span>
						</span>
						{#if isRecent}
							<span class="text-base-content/70 flex shrink-0 items-center gap-1 text-xs">
								<History class="size-3.5" aria-hidden="true" />최근
							</span>
						{:else}
							<span class="text-base-content/70 shrink-0 text-xs">{t.category}</span>
						{/if}
						{#if i === sel}<CornerDownLeft class="text-base-content/70 hidden size-4 shrink-0 sm:block" aria-hidden="true" />{/if}
					</li>
				{/each}
			</ul>
		{:else}
			<div class="px-6 py-10 text-center" role="status">
				<p class="font-medium">‘{q}’에 맞는 도구가 없습니다</p>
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
