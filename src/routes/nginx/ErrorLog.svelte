<script lang="ts">
	// /nginx 오류 로그 탭: error.log · nginx -t (nginxerr.ts)
	import * as N from '#lib/nginxerr.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	const r = $derived.by(() => {
		if (!text.trim()) return null;
		const evs = N.parseNginxError(text);
		return evs.length ? { evs, hints: N.nginxHints(evs) } : null;
	});
	const levels = $derived(r ? Object.entries(r.evs.reduce<Record<string, number>>((m, e) => ((m[e.level] = (m[e.level] ?? 0) + 1), m), {})) : []);
	const status = (k: string | null) => N.KINDS.find((x) => x.id === k)?.status ?? '';
</script>

<section class="panel">
	<div class="card-body gap-3">
		<p class="text-base-content/70 text-sm">
			<code>tail -n 500 /var/log/nginx/error.log</code>, <code>docker logs nginx</code>, <code>kubectl logs</code>(ingress-nginx), <code>sudo nginx -t</code> 출력을 붙여 넣으세요. access log 의 응답 시간·코드 분석은 Access log 분석 도구가 합니다.
		</p>
		<SampleButtons bind:text sample="errlog" label="error.log · nginx -t 출력" for="ngerr-in" />
		<textarea id="ngerr-in" class="textarea h-48 w-full font-mono text-xs" bind:value={text} spellcheck="false" placeholder={'2026/12/25 10:16:34 [error] 27#27: *1 connect() failed (111: Connection refused) while connecting to upstream, client: 10.0.0.5, server: app.example.com, request: "GET /api/users HTTP/1.1", upstream: "http://127.0.0.1:8080/api/users", host: "app.example.com"'}></textarea>
		{#if text.trim() && !r}<p class="text-base-content/70 text-sm">nginx error.log 줄이 아닙니다 (「2026/12/25 10:16:34 [error] 27#27: …」 꼴이어야 합니다).</p>{/if}
		{#if r}
			{#each r.hints as x (x.title)}<HintBox hint={x} class="ngerr-hint" />{/each}
			<p class="text-base-content/70 text-xs" id="ngerr-meta">줄 {r.evs.length}개 · {levels.map(([l, n]) => `${l} ${n}`).join(' · ')}</p>
			<details>
				<summary class="text-sm">줄마다 ({r.evs.filter((e) => e.kind).length}개 풀이)</summary>
				<div class="overflow-x-auto">
					<table class="table-sm table" id="ngerr-table">
						<thead><tr><th>시각</th><th>수준</th><th>코드</th><th>경로</th><th>백엔드</th><th>내용</th></tr></thead>
						<tbody>
							{#each r.evs.filter((e) => e.level !== 'info' && e.level !== 'notice' && e.level !== 'debug') as e, i (i)}
								<tr class={{ 'text-error': e.level === 'error' || e.level === 'emerg' || e.level === 'crit' || e.level === 'alert' }}>
									<td class="font-mono text-xs whitespace-nowrap">{e.time}</td>
									<td>{e.level}</td>
									<td class="tabular-nums">{status(e.kind)}</td>
									<td class="font-mono text-xs">{N.pathOf(e) ?? ''}</td>
									<td class="font-mono text-xs">{e.upstream ?? ''}</td>
									<td class="text-xs">{e.msg}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</details>
		{/if}
	</div>
</section>
