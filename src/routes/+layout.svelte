<script lang="ts">
	import '../app.css';
	import ThemeSelect from '#lib/ThemeSelect.svelte';
	import WidthToggle from '#lib/WidthToggle.svelte';
	import Logo from '#lib/Logo.svelte';
	import { pageMeta, SITE_NAME, SOURCE_URL } from '#lib/site.js';
	import { tick } from 'svelte';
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
	// 홈과 도구 페이지만 검색엔진용 정보를 단다 (옮겨 간 예전 주소는 Redirect 가 noindex)
	let meta = $derived(current === '' || current_tool ? pageMeta(home, current_tool) : null);
	const ldTag = (json: string) => `<script type="application/ld+json">${json}</` + 'script>';
	let menuOpen = $state(false);
	let palette: CommandPalette;
	let menuButton: HTMLButtonElement;
	let sideScroll: HTMLDivElement;

	// 다른 도구로 옮기거나 (모바일) 메뉴를 열면, 메뉴에서 지금 도구가 보이도록 목록만 스크롤한다
	function revealCurrent() {
		const a = sideScroll?.querySelector<HTMLElement>('[aria-current="page"]');
		if (!a) return;
		const r = a.getBoundingClientRect();
		const c = sideScroll.getBoundingClientRect();
		if (!c.height || (r.top >= c.top && r.bottom <= c.bottom)) return;
		sideScroll.scrollTop += r.top - c.top - (c.height - r.height) / 2;
	}
	$effect(() => {
		void current;
		tick().then(revealCurrent);
	});
	$effect(() => {
		if (!menuOpen) return;
		// 모바일 메뉴는 닫힌 동안 overflow 가 hidden 이라 스크롤할 수 없다: 펼쳐진 뒤에 맞춘다
		const t = setTimeout(revealCurrent, 120);
		return () => clearTimeout(t);
	});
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
	<title>{meta?.title ?? (current_tool ? `${current_tool.name} · ${SITE_NAME}` : `${SITE_NAME} · 브라우저 개발 도구`)}</title>
	{#if meta}
		<meta name="description" content={meta.description} />
		<link rel="canonical" href={meta.canonical} />
		<meta property="og:type" content="website" />
		<meta property="og:site_name" content={SITE_NAME} />
		<meta property="og:locale" content="ko_KR" />
		<meta property="og:title" content={meta.title} />
		<meta property="og:description" content={meta.description} />
		<meta property="og:url" content={meta.canonical} />
		<meta property="og:image" content={meta.image} />
		<meta property="og:image:width" content="1200" />
		<meta property="og:image:height" content="630" />
		<meta name="twitter:card" content="summary_large_image" />
		<!-- eslint-disable-next-line svelte/no-at-html-tags : site.ts 의 ldJson 이 < 를 이스케이프 -->
		{@html ldTag(meta.jsonLd)}
	{/if}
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
			<a href={home} class="flex shrink-0 items-center gap-1.5 px-1 text-lg font-extrabold tracking-tight"><Logo class="size-6" />toolmini</a>
			{#if current_tool}
				<span class="text-base-content/70 min-w-0 truncate text-sm" aria-hidden="true">/ {current_tool.name}</span>
			{/if}
			<button class="btn btn-square btn-ghost ml-auto" aria-label="도구 찾기" onclick={() => palette.open()}>
				<Search class="size-5" aria-hidden="true" />
			</button>
		</header>
		<!-- 표·이미지 도구(tools.ts 의 wide)는 처음부터 넓게, '넓게 보기'를 켜면(html[data-width=wide]) 모든 도구를 넓게 (app.css) -->
		<main id="main" tabindex="-1" class="w-full p-4 outline-none lg:p-8 {current_tool?.wide ? 'max-w-none' : 'max-w-6xl'}">
			{@render children()}
		</main>
	</div>

	<div class="drawer-side nav-scroll z-20" bind:this={sideScroll}>
		<!-- 바깥을 눌러 닫는 영역 (키보드는 Esc) -->
		<label for="nav-drawer" class="drawer-overlay" aria-hidden="true"></label>
		<nav id="nav-sidebar" aria-label="도구 목록" class="bg-base-100 border-base-300 flex min-h-full w-64 flex-col border-r p-3">
			<a href={home} class="rounded-field flex items-center gap-2 px-3 pt-2 text-xl font-extrabold tracking-tight"><Logo class="size-7" />toolmini</a>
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
						{const active = $derived(current === t.slug)}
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
				<WidthToggle />
				<div class="mt-2"><ThemeSelect /></div>
				<div class="text-base-content/70 mt-2 flex items-center gap-1.5 px-3 text-xs">
					<a href={SOURCE_URL} target="_blank" rel="noopener noreferrer" class="link link-hover inline-flex items-center gap-1" aria-label="소스 코드 (GitHub, 새 탭)">
						<!-- GitHub 로고 (Octicons mark-github, 16px) -->
						<svg viewBox="0 0 16 16" class="size-3.5" fill="currentColor" aria-hidden="true"
							><path
								d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"
							/></svg
						>소스 코드</a
					>
					<span aria-hidden="true">·</span>
					<a href="{home}licenses.txt" data-sveltekit-reload class="link link-hover">오픈소스 라이선스</a>
				</div>
			</div>
		</nav>
	</div>
</div>

<CommandPalette bind:this={palette} />
