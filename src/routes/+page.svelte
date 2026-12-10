<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { tools, categories, searchTools, getRecent, type Tool } from '#lib/tools.js';
	import Search from '@lucide/svelte/icons/search';
	import X from '@lucide/svelte/icons/x';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';

	const home = resolve('/');
	let q = $state('');
	let recent = $state<Tool[]>([]);
	let results = $derived(searchTools(q));
	let searching = $derived(q.trim() !== '');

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
		<span class="text-base-content/70">(DNS 조회는 질의할 도메인만 DoH 서버로 보냅니다.)</span>
	</span>
</p>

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
