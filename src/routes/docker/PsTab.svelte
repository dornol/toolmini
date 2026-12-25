<script lang="ts">
	// /docker 컨테이너 상태 탭: docker ps -a · docker inspect (dockerps.ts)
	import * as P from '#lib/dockerps.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	const r = $derived.by(() => {
		if (!text.trim()) return null;
		const p = P.parseDockerPs(text);
		return p.containers.length ? { p, hints: P.psHints(p) } : null;
	});
	const FROM = { ps: 'docker ps', 'ps-json': 'docker ps --format json', inspect: 'docker inspect' };
	const why = (c: P.Container) =>
		c.state === 'exited' && c.exitCode === 137 ? (c.oomKilled ? 'OOM' : c.oomKilled === false ? 'SIGKILL (OOM 아님)' : 'SIGKILL (OOM?)') : c.exitCode != null && c.exitCode > 128 && c.state === 'exited' ? `시그널 ${c.exitCode - 128}` : '';
</script>

<p class="text-base-content/70 text-sm">
	<code>docker ps -a</code> (또는 <code>--format json</code>) 나 <code>docker inspect 컨테이너</code> 를 붙여 넣으면 컨테이너마다 왜 죽었는지(종료 코드 126·127·137·139·143, OOMKilled), 재시작을 되풀이하는지, HEALTHCHECK 가 실패하는지 짚습니다. 137 이 OOM 인지는 inspect 로만 압니다.
</p>
<SampleButtons bind:text sample="ps" label="docker ps -a · docker inspect 출력" for="ps-in" />
<textarea id="ps-in" class="textarea h-40 w-full font-mono text-xs" bind:value={text} spellcheck="false" placeholder={'CONTAINER ID   IMAGE         COMMAND    CREATED         STATUS                       PORTS   NAMES\n4cdc26d43619   app:1.0       "java …"   2 minutes ago   Exited (137) 3 seconds ago           app'}></textarea>
{#if text.trim() && !r}<p class="text-base-content/70 text-sm">docker ps·docker inspect 출력이 아닙니다 (머리줄 「CONTAINER ID … STATUS」 나 inspect 의 「State」 가 있어야 합니다).</p>{/if}
{#if r}
	{#each r.hints as x (x.title)}<HintBox hint={x} class="ps-hint" />{/each}
	<table class="table-sm table w-auto" id="ps-table">
		<thead><tr><th>이름</th><th>상태</th><th class="text-right">종료 코드</th><th>이유</th><th>health</th>{#if r.p.from === 'inspect'}<th class="text-right">재시작</th>{/if}</tr></thead>
		<tbody>
			{#each r.p.containers as c, i (i)}
				<tr class={{ 'text-error': c.state === 'restarting' || c.oomKilled || (c.state === 'exited' && c.exitCode !== 0 && c.exitCode !== 143) }}>
					<td class="font-mono">{c.name}</td>
					<td>{c.state}</td>
					<td class="text-right tabular-nums">{c.exitCode ?? ''}</td>
					<td>{why(c)}</td>
					<td>{c.health ?? ''}</td>
					{#if r.p.from === 'inspect'}<td class="text-right tabular-nums">{c.restartCount ?? ''}</td>{/if}
				</tr>
			{/each}
		</tbody>
	</table>
	<p class="text-base-content/70 text-xs" id="ps-meta">{FROM[r.p.from]} · 컨테이너 {r.p.containers.length}개 · 문제 {r.hints.filter((h) => h.level !== 'info').length}개</p>
{/if}
