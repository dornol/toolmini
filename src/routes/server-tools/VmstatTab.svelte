<script lang="ts">
	// /server-tools CPU·I/O 탭: vmstat (vmstat.ts)
	import * as VM from '#lib/vmstat.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	// ── CPU·I/O (vmstat) ──
	let vmCpus = $state<number | null>(null);
	const vmR = $derived.by(() => {
		const v = text.trim() ? VM.parseVmstat(text) : null;
		return v ? { v, avg: VM.average(v), n: VM.samples(v).length, hints: VM.vmstatHints(v, vmCpus && vmCpus > 0 ? vmCpus : undefined) } : null;
	});
	const VM_SHOW = ['r', 'b', 'si', 'so', 'bi', 'bo', 'in', 'cs', 'us', 'sy', 'id', 'wa', 'st'];
	const VM_LABEL: Record<string, string> = { r: 'CPU 대기·실행 (r)', b: 'I/O 대기 프로세스 (b)', si: '스왑 읽기 (si)', so: '스왑 쓰기 (so)', bi: '블록 읽기 (bi)', bo: '블록 쓰기 (bo)', in: '인터럽트 (in)', cs: '컨텍스트 전환 (cs)', us: 'user %', sy: 'system %', id: 'idle %', wa: 'I/O wait %', st: 'steal %' };
</script>

<p class="text-base-content/70 text-sm">
	<code>vmstat 1 5</code> (-w · -t · -a · -S M 도) 를 붙여 넣으면 CPU 가 모자란지, 스왑·디스크를 기다리는지 짚습니다. 첫 줄은 부팅 뒤 평균이라 빼고 둘째 줄부터 평균합니다.
</p>
<SampleButtons bind:text sample="vmstat" for="vm-in" />
<div class="flex flex-wrap items-end gap-3">
	<label class="flex grow flex-col gap-1 text-sm"><span>vmstat 출력</span><textarea id="vm-in" class="textarea h-40 w-full font-mono text-xs" bind:value={text} spellcheck="false" placeholder={'procs -----------memory---------- ---swap-- -----io---- -system-- ------cpu-----\n r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st\n 1  0      0 3613628 674328 2783256    0    0    14    20    0    1  0  0 99  0  0'}></textarea></label>
	<label class="flex flex-col gap-1 text-sm"><span>CPU 수 (nproc, 있으면)</span><input id="vm-cpus" type="number" min="1" class="input input-sm w-32" bind:value={vmCpus} /></label>
</div>
{#if text.trim() && !vmR}<p class="text-base-content/70 text-sm">vmstat 출력이 아닙니다 (머리 줄 「r b swpd free …」 이 있어야 합니다).</p>{/if}
{#if vmR}
	{const { v, avg, n, hints } = $derived(vmR)}
	{#each hints as x (x.title)}<HintBox hint={x} class="vm-hint" />{/each}
	<table class="table-sm table w-auto" id="vm-table">
		<thead><tr><th>칸</th><th class="text-right">평균</th><th class="text-right">최대</th></tr></thead>
		<tbody>
			{#each VM_SHOW as c (c)}
				<tr><td>{VM_LABEL[c]}</td><td class="text-right tabular-nums">{avg[c].toLocaleString('ko-KR', { maximumFractionDigits: 1 })}</td><td class="text-right tabular-nums">{VM.peak(v, c).toLocaleString('ko-KR')}</td></tr>
			{/each}
		</tbody>
	</table>
	<p class="text-base-content/70 text-xs" id="vm-meta">{n}줄 평균{v.times.length ? ` · ${v.times[0]} ~ ${v.times[v.times.length - 1]}` : ''} · si·so·bi·bo 는 초당 (si·so 는 KiB, bi·bo 는 블록) · CPU 는 %</p>
{/if}
