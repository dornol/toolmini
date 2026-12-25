<script lang="ts">
	// /server-tools 프로세스 상세 탭: cat /proc/<pid>/status (procstatus.ts)
	import * as PS from '#lib/procstatus.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	const r = $derived.by(() => {
		const p = text.trim() ? PS.parseProcStatus(text) : null;
		return p && { p, hints: PS.procStatusHints(p), rows: PS.statusRows(p) };
	});
</script>

<p class="text-base-content/70 text-sm">
	<code>cat /proc/&lt;pid&gt;/status</code> (Java 면 <code>cat /proc/$(pgrep -f java | head -1)/status</code>) 를 붙여 넣으면 스레드 수 · 상주 메모리의 구성(익명·파일·공유) · 스왑으로 나간 양 · 좀비·디스크 대기 · 쓸 수 있는 CPU(JVM 이 보는 CPU 수)를 짚습니다.
</p>
<SampleButtons bind:text sample="procstatus" for="procstatus-in" />
<textarea id="procstatus-in" class="textarea h-40 w-full font-mono text-xs" bind:value={text} spellcheck="false" placeholder={'Name:\tjava\nState:\tS (sleeping)\nPid:\t7\n...\nThreads:\t513'}></textarea>
{#if text.trim() && !r}<p class="text-base-content/70 text-sm">/proc/&lt;pid&gt;/status 출력이 아닙니다 (Name: · State: · Pid: 줄이 있어야 합니다).</p>{/if}
{#if r}
	{const { hints, rows } = $derived(r)}
	{#each hints as x (x.title)}<HintBox hint={x} class="procstatus-hint" />{/each}
	<table class="table-sm table w-auto" id="procstatus-table">
		<tbody>
			{#each rows as [k, v] (k)}<tr><td class="whitespace-pre">{k}</td><td class="tabular-nums">{v}</td></tr>{/each}
		</tbody>
	</table>
{/if}
