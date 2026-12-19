<script lang="ts">
	import Output from './Output.svelte';
	import * as V from '#lib/springsvc.js';
	import type { BootGen, OutFormat } from '#lib/springconf.js';

	let { boot, fmt, f = $bindable() }: { boot: BootGen; fmt: OutFormat; f: V.RedisForm } = $props();
	const b = $derived(V.buildRedis(f, boot));
	let pasted = $state('');
	const parsed = $derived(pasted.trim() ? V.parseRedisUrl(pasted) : undefined);
	function apply() {
		if (parsed) f = { ...f, ...parsed.form };
	}
	const MODES: [V.RedisMode, string][] = [
		['standalone', '단일 서버'],
		['sentinel', 'Sentinel'],
		['cluster', 'Cluster'],
		['url', 'URL 하나로']
	];
</script>

<div class="grid gap-6 lg:grid-cols-2">
	<div class="flex min-w-0 flex-col gap-4">
		<details class="collapse collapse-arrow bg-base-200" open={!!pasted}>
			<summary class="collapse-title text-sm font-medium">redis:// URL 읽기</summary>
			<div class="collapse-content flex flex-col gap-2">
				<input id="r-paste" class="input input-sm w-full font-mono" bind:value={pasted} spellcheck="false" placeholder="rediss://default:password@my-cache.example.com:6379/0" aria-label="읽을 Redis URL" />
				{#if pasted.trim() && !parsed}<p class="text-base-content/70 text-sm">redis:// · rediss:// URL 이 아닙니다.</p>{/if}
				{#if parsed}
					{#each parsed.findings as x (x.text)}<div class="alert alert-warning alert-soft py-2 text-sm">{x.text}</div>{/each}
					<p class="font-mono text-xs">host {parsed.form.host} · port {parsed.form.port} · db {parsed.form.database} · {parsed.form.ssl ? 'TLS' : '평문'}{parsed.form.username ? ` · user ${parsed.form.username}` : ''}</p>
					<button class="btn btn-sm self-start" onclick={apply}>이 값으로 아래 폼 채우기</button>
				{/if}
			</div>
		</details>

		<div class="join" role="group" aria-label="Redis 구성">
			{#each MODES as [k, l] (k)}<button class="btn btn-sm join-item {f.mode === k ? 'btn-neutral' : ''}" aria-pressed={f.mode === k} onclick={() => (f.mode = k)}>{l}</button>{/each}
		</div>

		<div class="grid gap-3 sm:grid-cols-3">
			{#if f.mode === 'url'}
				<label class="flex flex-col gap-1 text-sm sm:col-span-3"><span>url (rediss:// 는 TLS)</span><input class="input input-sm w-full font-mono" bind:value={f.url} spellcheck="false" /></label>
			{:else}
				{#if f.mode === 'standalone'}
					<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>호스트</span><input id="r-host" class="input input-sm w-full font-mono" bind:value={f.host} spellcheck="false" /></label>
					<label class="flex flex-col gap-1 text-sm"><span>포트</span><input class="input input-sm w-full font-mono" bind:value={f.port} placeholder="6379" /></label>
				{:else if f.mode === 'sentinel'}
					<label class="flex flex-col gap-1 text-sm"><span>master 이름</span><input class="input input-sm w-full font-mono" bind:value={f.sentinelMaster} spellcheck="false" /></label>
					<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>Sentinel 노드 (host:port, 쉼표)</span><input class="input input-sm w-full font-mono" bind:value={f.sentinelNodes} spellcheck="false" /></label>
					<label class="flex flex-col gap-1 text-sm sm:col-span-3"><span>Sentinel 비밀번호 (없으면 비움)</span><input class="input input-sm w-full font-mono" bind:value={f.sentinelPassword} spellcheck="false" /></label>
				{:else}
					<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>클러스터 노드 (host:port, 쉼표)</span><input class="input input-sm w-full font-mono" bind:value={f.clusterNodes} spellcheck="false" /></label>
					<label class="flex flex-col gap-1 text-sm"><span>max-redirects</span><input class="input input-sm w-full font-mono" bind:value={f.maxRedirects} placeholder="5" /></label>
					<label class="flex cursor-pointer items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={f.refresh} />장애 조치 뒤 토폴로지 다시 읽기 (Lettuce refresh)</label>
				{/if}
				<label class="flex flex-col gap-1 text-sm"><span>username (ACL, 없으면 비움)</span><input class="input input-sm w-full font-mono" bind:value={f.username} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>password</span><input class="input input-sm w-full font-mono" bind:value={f.password} spellcheck="false" /></label>
				{#if f.mode !== 'cluster'}<label class="flex flex-col gap-1 text-sm"><span>database</span><input class="input input-sm w-full font-mono" bind:value={f.database} placeholder="0" /></label>{/if}
				<label class="flex cursor-pointer items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" class="toggle toggle-sm" bind:checked={f.ssl} />TLS (ElastiCache 전송 중 암호화·Azure 6380)</label>
			{/if}
			<label class="flex flex-col gap-1 text-sm"><span>timeout</span><input class="input input-sm w-full font-mono" bind:value={f.timeout} placeholder="2s" /></label>
			<label class="flex flex-col gap-1 text-sm"><span>connect-timeout</span><input class="input input-sm w-full font-mono" bind:value={f.connectTimeout} placeholder="1s" /></label>
			<label class="flex flex-col gap-1 text-sm"><span>client-name</span><input class="input input-sm w-full font-mono" bind:value={f.clientName} placeholder="my-app" /></label>
		</div>

		<details class="collapse collapse-arrow bg-base-200" open={f.pool.on}>
			<summary class="collapse-title text-sm font-medium">Lettuce 연결 풀</summary>
			<div class="collapse-content flex flex-col gap-3">
				<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={f.pool.on} />풀 쓰기 (commons-pool2 의존성 추가)</label>
				<div class="grid gap-3 sm:grid-cols-4">
					<label class="flex flex-col gap-1 text-sm"><span>max-active</span><input class="input input-sm font-mono" bind:value={f.pool.maxActive} disabled={!f.pool.on} /></label>
					<label class="flex flex-col gap-1 text-sm"><span>max-idle</span><input class="input input-sm font-mono" bind:value={f.pool.maxIdle} disabled={!f.pool.on} /></label>
					<label class="flex flex-col gap-1 text-sm"><span>min-idle</span><input class="input input-sm font-mono" bind:value={f.pool.minIdle} disabled={!f.pool.on} /></label>
					<label class="flex flex-col gap-1 text-sm"><span>max-wait</span><input class="input input-sm font-mono" bind:value={f.pool.maxWait} placeholder="-1ms" disabled={!f.pool.on} /></label>
				</div>
			</div>
		</details>
	</div>
	<div class="flex min-w-0 flex-col gap-3">
		<Output id="r-out" entries={b.entries} {fmt} notes={b.notes} warnings={b.warnings} deps={b.deps} />
	</div>
</div>
