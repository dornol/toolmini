<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import ThemeSelect from '#lib/ThemeSelect.svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { tools, categories } from '#lib/tools.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	const home = resolve('/');
	let current = $derived(page.url.pathname.slice(home.length).replace(/\/$/, ''));
	let current_tool = $derived(tools.find((t) => t.slug === current));
	let menuOpen = $state(false);
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>{current_tool ? `${current_tool.name} · toolmini` : 'toolmini · 브라우저 개발 도구'}</title>
</svelte:head>

<div class="drawer lg:drawer-open bg-base-200 min-h-screen">
	<input id="nav-drawer" type="checkbox" class="drawer-toggle" bind:checked={menuOpen} />

	<div class="drawer-content flex min-w-0 flex-col">
		<!-- 모바일 상단 바 -->
		<div class="navbar bg-base-100 border-base-300 sticky top-0 z-10 border-b lg:hidden">
			<label for="nav-drawer" class="btn btn-square btn-ghost" aria-label="메뉴 열기">☰</label>
			<a href={home} class="px-2 text-lg font-extrabold">toolmini</a>
		</div>
		<main class="w-full max-w-6xl p-4 lg:p-8">
			{@render children()}
		</main>
	</div>

	<div class="drawer-side z-20">
		<label for="nav-drawer" aria-label="메뉴 닫기" class="drawer-overlay"></label>
		<aside class="bg-base-100 border-base-300 flex min-h-full w-60 flex-col border-r p-3">
			<a href={home} class="px-3 pt-2 text-xl font-extrabold tracking-tight">toolmini</a>
			<p class="text-base-content/60 mb-2 px-3 text-xs">서버 없이, 브라우저 안에서만</p>
			<ul class="menu w-full p-0">
				{#each categories as cat (cat)}
					<li class="menu-title mt-2">{cat}</li>
					{#each tools.filter((t) => t.category === cat) as t (t.slug)}
						<li>
							<a
								href="{home}{t.slug}/"
								class={current === t.slug ? 'menu-active bg-primary/10! text-primary! font-semibold' : ''}
								onclick={() => (menuOpen = false)}
							>
								<span class="w-5 text-center">{t.icon}</span>{t.name}
							</a>
						</li>
					{/each}
				{/each}
			</ul>
			<div class="mt-auto pt-4">
				<ThemeSelect />
			</div>
		</aside>
	</div>
</div>
