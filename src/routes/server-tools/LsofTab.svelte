<script lang="ts">
	// /server-tools 열린 파일 탭: lsof · ls -l /proc/<pid>/fd (lsof.ts)
	import * as L from '#lib/lsof.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	const r = $derived.by(() => {
		if (!text.trim()) return null;
		const l = L.parseLsof(text);
		return l.fds.length ? { l, ps: L.summarize(l), hints: L.lsofHints(l) } : null;
	});
	const KINDS = ['file', 'socket', 'pipe', 'dir', 'CHR', 'a_inode'];
	const size = (b: number | null) => (b == null ? '' : b >= 2 ** 20 ? `${(b / 2 ** 20).toFixed(1)} MiB` : `${Math.round(b / 1024)} KiB`);
</script>

<p class="text-base-content/70 text-sm">
	<code>lsof -nP -p PID</code>, <code>lsof -nP</code> (모든 프로세스), <code>lsof -a +L1 -p PID</code> (지웠는데 열린 파일), <code>ls -l /proc/PID/fd</code> 를 붙여 넣으면 같은 파일을 여러 번 연 누수와 「df 는 꽉 찼는데 du 는 작다」 의 원인(지웠는데 열린 파일)을 짚습니다.
</p>
<SampleButtons bind:text sample="lsof" label="lsof · /proc/PID/fd 출력" for="lsof-in" />
<textarea id="lsof-in" class="textarea h-40 w-full font-mono text-xs" bind:value={text} spellcheck="false" placeholder={'COMMAND  PID USER   FD   TYPE DEVICE SIZE/OFF    NODE NAME\njava    1234 app   43r   REG  254,1  8388608 1835481 /var/log/app/app.log.1 (deleted)'}></textarea>
{#if text.trim() && !r}<p class="text-base-content/70 text-sm">lsof·/proc/&lt;pid&gt;/fd 출력이 아닙니다 (머리줄 「COMMAND PID USER FD TYPE …」 나 「N -&gt; 대상」 줄이 있어야 합니다).</p>{/if}
{#if r}
	{#each r.hints as x (x.title)}<HintBox hint={x} class="lsof-hint" />{/each}
	<table class="table-sm table w-auto" id="lsof-procs">
		<thead><tr><th>프로세스</th><th class="text-right">fd</th>{#each KINDS as k (k)}<th class="text-right">{k}</th>{/each}<th class="text-right">지운 파일</th></tr></thead>
		<tbody>
			{#each r.ps.slice(0, 20) as p (p.pid)}
				<tr>
					<td class="font-mono">{p.pid ? `${p.cmd} ${p.pid}` : '(/proc/<pid>/fd)'}</td>
					<td class="text-right tabular-nums">{p.fds}</td>
					{#each KINDS as k (k)}<td class="text-right tabular-nums">{p.byType[k] ?? ''}</td>{/each}
					<td class="text-right tabular-nums">{p.deleted.length || ''}</td>
				</tr>
			{/each}
		</tbody>
	</table>
	{#if r.ps.some((p) => p.deleted.length)}
		<table class="table-sm table w-auto" id="lsof-deleted">
			<thead><tr><th>지웠는데 열린 파일</th><th>프로세스</th><th class="text-right">fd</th><th class="text-right">크기</th></tr></thead>
			<tbody>
				{#each r.ps.flatMap((p) => p.deleted.map((f) => ({ p, f }))) as x, i (i)}
					<tr><td class="font-mono">{x.f.name}</td><td>{x.p.pid ? `${x.p.cmd} ${x.p.pid}` : ''}</td><td class="text-right tabular-nums">{x.f.fd}</td><td class="text-right tabular-nums">{size(x.f.size)}</td></tr>
				{/each}
			</tbody>
		</table>
	{/if}
	<p class="text-base-content/70 text-xs" id="lsof-meta">{r.l.from === 'lsof' ? 'lsof' : '/proc/<pid>/fd'} · 줄 {r.l.fds.length}개 · 프로세스 {r.ps.length}개 (fd 는 cwd·txt·mem 을 뺀 수: ulimit -n 에 세는 것)</p>
{/if}
