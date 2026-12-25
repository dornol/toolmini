<script lang="ts">
	// /server-tools OOM 탭: 커널 OOM killer 로그 (dmesg · dmesg -T · journalctl -k, oomkill.ts)
	import * as O from '#lib/oomkill.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	const r = $derived.by(() => {
		if (!text.trim()) return null;
		const events = O.parseOomKill(text);
		return events.length ? { events, e: events[events.length - 1], hints: O.oomHints(events) } : null;
	});
	const mib = (b: number) => `${(b / 1024 ** 2).toLocaleString('ko-KR', { maximumFractionDigits: 1 })} MiB`;
</script>

<p class="text-base-content/70 text-sm">
	<code>dmesg -T | grep -B100 'Killed process'</code> 나 <code>journalctl -k | grep -B100 oom</code> 를 붙여 넣으면 OOM killer 가 누구를, 어떤 한도에서 죽였는지 풀어 봅니다. 컨테이너가 종료 코드 137 로 죽었을 때 보세요.
</p>
<SampleButtons bind:text sample="oom" label="커널 로그 (dmesg)" for="oom-in" />
<textarea
	id="oom-in"
	class="textarea h-40 w-full font-mono text-xs"
	bind:value={text}
	spellcheck="false"
	placeholder={'[ 1234.5678] java invoked oom-killer: gfp_mask=0xcc0(GFP_KERNEL), order=0, oom_score_adj=0\n...\n[ 1234.5679] memory: usage 262144kB, limit 262144kB, failcnt 1234\n...\n[ 1234.5680] Memory cgroup out of memory: Killed process 4321 (java) total-vm:3411024kB, anon-rss:260504kB, ...'}
></textarea>
{#if text.trim() && !r}<p class="text-base-content/70 text-sm">OOM killer 로그가 아닙니다 (「invoked oom-killer」 나 「Killed process …」 줄이 있어야 합니다).</p>{/if}
{#if r}
	{const { e, hints } = $derived(r)}
	<dl class="grid grid-cols-2 gap-3 sm:grid-cols-4" id="oom-tiles">
		<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">죽은 프로세스</dt><dd class="font-semibold">{e.victim!.name} (PID {e.victim!.pid})</dd></div>
		<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">그때 RSS</dt><dd class="font-semibold">{mib(O.rss(e.victim!))}</dd></div>
		{#if e.memory}<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">메모리 한도</dt><dd class="font-semibold">{mib(e.memory.limit)}</dd></div>{/if}
		{#if e.swap && e.swap.limit > 0}<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">스왑 (사용 / 한도)</dt><dd class="font-semibold">{mib(e.swap.usage)} / {mib(e.swap.limit)}</dd></div>{/if}
	</dl>
	{#each hints as x (x.title)}<HintBox hint={x} class="oom-hint" />{/each}
	{#if e.tasks.length}
		<table class="table-sm table w-auto" id="oom-tasks">
			<thead><tr><th>PID</th><th>이름</th><th class="text-right">RSS</th><th class="text-right">oom_score_adj</th></tr></thead>
			<tbody>
				{#each [...e.tasks].sort((a, b) => b.rssPages - a.rssPages) as t (t.pid)}
					<tr class={{ 'text-error': t.pid === e.victim!.pid }}>
						<td class="tabular-nums">{t.pid}</td>
						<td>{t.name}</td>
						<td class="text-right tabular-nums">{e.pageSize ? mib(t.rssPages * e.pageSize) : `${t.rssPages} 페이지`}</td>
						<td class="text-right tabular-nums">{t.adj}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}
	<p class="text-base-content/70 text-xs" id="oom-meta">{r.events.length > 1 ? `OOM ${r.events.length}번 중 마지막 · ` : ''}{e.time ?? ''}{e.constraint ? ` · ${e.constraint}` : ''}{e.pageSize ? ` · 페이지 ${e.pageSize / 1024}KiB (죽은 프로세스의 RSS 로 셈)` : ''}</p>
{/if}
