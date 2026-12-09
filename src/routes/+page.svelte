<script lang="ts">
	import { resolve } from '$app/paths';
	import { tools } from '#lib/tools.js';
</script>

<h1 class="page-title">toolmini</h1>
<p class="page-lead">
	개발하면서 필요한 자잘한 도구 모음. 모든 처리는 <strong>브라우저 안에서만</strong> 이루어지고, 입력한
	데이터나 파일은 어디에도 전송되지 않습니다.
</p>

<div class="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
	{#each tools as t (t.slug)}
		<a
			class="card card-border bg-base-100 hover:border-primary transition hover:-translate-y-0.5"
			href="{resolve('/')}{t.slug}/"
		>
			<div class="card-body flex-row gap-3 p-4">
				<div class="w-8 text-center text-2xl">{t.icon}</div>
				<div>
					<div class="font-bold">{t.name}</div>
					<div class="text-base-content/60 text-sm">{t.desc}</div>
				</div>
			</div>
		</a>
	{/each}
</div>
