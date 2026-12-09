<script lang="ts">
	import { resolve } from '$app/paths';
	import { tools } from '#lib/tools.js';
</script>

<h1>toolmini</h1>
<p class="lead">
	개발하면서 필요한 자잘한 도구 모음. 모든 처리는 <strong>브라우저 안에서만</strong> 이루어지고, 입력한
	데이터나 파일은 어디에도 전송되지 않습니다.
</p>

<div class="cards">
	{#each tools as t (t.slug)}
		<a class="card" href="{resolve('/')}{t.slug}/">
			<div class="icon">{t.icon}</div>
			<div>
				<div class="name">{t.name}</div>
				<div class="desc">{t.desc}</div>
			</div>
		</a>
	{/each}
</div>

<style>
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
		gap: 0.85rem;
	}
	.card {
		display: flex;
		gap: 0.85rem;
		padding: 1rem;
		background: var(--panel);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		color: var(--fg);
		transition: 0.15s;
	}
	.card:hover {
		border-color: var(--accent);
		transform: translateY(-1px);
	}
	.icon {
		font-size: 1.5rem;
		width: 2rem;
		text-align: center;
	}
	.name {
		font-weight: 700;
	}
	.desc {
		font-size: 0.85rem;
		color: var(--muted);
	}
</style>
