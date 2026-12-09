<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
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

<div class="app">
	<aside class:open={menuOpen}>
		<div class="brand">
			<a class="logo" href={home}>toolmini</a>
			<button class="small menu" onclick={() => (menuOpen = !menuOpen)}>메뉴</button>
		</div>
		<p class="tagline">서버 없이, 브라우저 안에서만</p>
		<nav>
			{#each categories as cat (cat)}
				<div class="cat">{cat}</div>
				{#each tools.filter((t) => t.category === cat) as t (t.slug)}
					<a
						href="{home}{t.slug}/"
						class:active={current === t.slug}
						onclick={() => (menuOpen = false)}
					>
						<span class="icon">{t.icon}</span>{t.name}
					</a>
				{/each}
			{/each}
		</nav>
	</aside>
	<main>
		{@render children()}
	</main>
</div>

<style>
	.app {
		display: grid;
		grid-template-columns: 230px 1fr;
		min-height: 100vh;
	}
	aside {
		border-right: 1px solid var(--border);
		background: var(--panel);
		padding: 1.25rem 0.75rem;
		position: sticky;
		top: 0;
		height: 100vh;
		overflow-y: auto;
	}
	.brand {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 0.5rem;
	}
	.logo {
		font-weight: 800;
		font-size: 1.25rem;
		color: var(--fg);
		letter-spacing: -0.02em;
	}
	.menu {
		display: none;
	}
	.tagline {
		font-size: 0.78rem;
		color: var(--muted);
		margin: 0.1rem 0.5rem 1.25rem;
	}
	.cat {
		font-size: 0.72rem;
		font-weight: 700;
		text-transform: uppercase;
		color: var(--muted);
		margin: 1rem 0.5rem 0.3rem;
	}
	nav a {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		padding: 0.4rem 0.5rem;
		border-radius: 6px;
		color: var(--fg);
		font-size: 0.92rem;
	}
	nav a:hover {
		background: var(--bg);
	}
	nav a.active {
		background: var(--accent-soft);
		color: var(--accent);
		font-weight: 600;
	}
	.icon {
		width: 1.3rem;
		text-align: center;
	}
	main {
		padding: 2rem 2.5rem;
		max-width: 1200px;
		width: 100%;
		min-width: 0;
	}

	@media (max-width: 760px) {
		.app {
			grid-template-columns: 1fr;
		}
		aside {
			position: static;
			height: auto;
			border-right: 0;
			border-bottom: 1px solid var(--border);
			padding: 0.75rem;
		}
		.menu {
			display: inline-block;
		}
		.tagline {
			display: none;
		}
		aside:not(.open) nav {
			display: none;
		}
		main {
			padding: 1.25rem 1rem;
		}
	}
</style>
