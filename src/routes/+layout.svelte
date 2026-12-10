<script lang="ts">
	import '../app.css';
	import ThemeSelect from '#lib/ThemeSelect.svelte';
	import CommandPalette from '#lib/CommandPalette.svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { tools, categories, pushRecent } from '#lib/tools.js';
	import Menu from '@lucide/svelte/icons/menu';
	import Search from '@lucide/svelte/icons/search';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	const home = resolve('/');
	let current = $derived(page.url.pathname.slice(home.length).replace(/\/$/, ''));
	let current_tool = $derived(tools.find((t) => t.slug === current));
	let menuOpen = $state(false);
	let palette: CommandPalette;
	let menuButton: HTMLButtonElement;
	let isMac = $state(true);

	$effect(() => {
		isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
	});

	// 최근 사용한 도구 (이 브라우저의 localStorage에만)
	$effect(() => {
		if (current_tool) pushRecent(current_tool.slug);
	});

	function isEditable(el: EventTarget | null) {
		return el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
	}

	function onkeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
			e.preventDefault();
			menuOpen = false;
			palette.open();
		} else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !isEditable(e.target)) {
			e.preventDefault();
			palette.open();
		} else if (e.key === 'Escape' && menuOpen) {
			menuOpen = false;
			menuButton?.focus();
		}
	}
</script>

<svelte:window {onkeydown} />

<svelte:head>
	<title>{current_tool ? `${current_tool.name} · toolmini` : 'toolmini · 브라우저 개발 도구'}</title>
</svelte:head>

<a href="#main" class="skip-link">본문으로 건너뛰기</a>

<div class="drawer lg:drawer-open bg-base-200 min-h-screen">
	<input id="nav-drawer" type="checkbox" class="drawer-toggle" bind:checked={menuOpen} tabindex="-1" aria-hidden="true" />

	<div class="drawer-content flex min-w-0 flex-col">
		<!-- 모바일 상단 바 -->
		<header class="navbar bg-base-100 border-base-300 sticky top-0 z-10 min-h-14 gap-1 border-b px-2 lg:hidden">
			<button
				bind:this={menuButton}
				class="btn btn-square btn-ghost"
				aria-label="메뉴 열기"
				aria-expanded={menuOpen}
				aria-controls="nav-sidebar"
				onclick={() => (menuOpen = true)}
			>
				<Menu class="size-5" aria-hidden="true" />
			</button>
			<a href={home} class="shrink-0 px-1 text-lg font-extrabold tracking-tight">toolmini</a>
			{#if current_tool}
				<span class="text-base-content/70 min-w-0 truncate text-sm" aria-hidden="true">/ {current_tool.name}</span>
			{/if}
			<button class="btn btn-square btn-ghost ml-auto" aria-label="도구 찾기" onclick={() => palette.open()}>
				<Search class="size-5" aria-hidden="true" />
			</button>
		</header>
		<main id="main" tabindex="-1" class="w-full max-w-6xl p-4 outline-none lg:p-8">
			{@render children()}
		</main>
	</div>

	<div class="drawer-side z-20">
		<!-- 바깥을 눌러 닫는 영역 (키보드는 Esc) -->
		<label for="nav-drawer" class="drawer-overlay" aria-hidden="true"></label>
		<nav id="nav-sidebar" aria-label="도구 목록" class="bg-base-100 border-base-300 flex min-h-full w-64 flex-col border-r p-3">
			<a href={home} class="rounded-field px-3 pt-2 text-xl font-extrabold tracking-tight">toolmini</a>
			<p class="text-base-content/70 mb-3 px-3 text-xs">서버 없이, 브라우저 안에서만</p>

			<button
				class="btn btn-sm border-base-300 bg-base-200 text-base-content/70 hover:text-base-content mx-1 mb-1 h-9 justify-start gap-2 font-normal"
				onclick={() => palette.open()}
			>
				<Search class="size-4" aria-hidden="true" />
				<span class="flex-1 text-left">도구 찾기</span>
				<kbd class="kbd kbd-xs max-lg:hidden" aria-label={isMac ? 'Command K' : 'Control K'}>{isMac ? '⌘' : 'Ctrl'} K</kbd>
			</button>

			<ul class="menu w-full p-0">
				{#each categories as cat (cat)}
					<li class="menu-title mt-2">{cat}</li>
					{#each tools.filter((t) => t.category === cat) as t (t.slug)}
						{@const active = current === t.slug}
						<li>
							<a
								href="{home}{t.slug}/"
								class={active ? 'menu-active bg-primary/10! text-primary! font-semibold' : ''}
								aria-current={active ? 'page' : undefined}
								onclick={() => (menuOpen = false)}
							>
								<t.icon class="size-4 shrink-0 {active ? '' : 'opacity-70'}" aria-hidden="true" />{t.name}
							</a>
						</li>
					{/each}
				{/each}
			</ul>
			<div class="mt-auto pt-4">
				<ThemeSelect />
				<a href="{home}licenses.txt" data-sveltekit-reload class="link link-hover text-base-content/70 mt-2 block px-3 text-xs">오픈소스 라이선스</a>
			</div>
		</nav>
	</div>
</div>

<CommandPalette bind:this={palette} />
