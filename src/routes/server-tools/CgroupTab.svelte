<script lang="ts">
	// /server-tools 컨테이너 한도 탭: /sys/fs/cgroup (cgroup v2) 의 grep . 출력 · cpu.stat · memory.events · memory.stat (cgroup.ts)
	import * as CG from '#lib/cgroup.js';
	import HintBox from '#lib/HintBox.svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	const CMD = 'grep -H . /sys/fs/cgroup/{cpu.max,cpu.stat,cpu.pressure,memory.pressure,io.pressure,memory.max,memory.high,memory.current,memory.peak,memory.events,memory.stat,pids.max,pids.current,pids.events} /proc/pressure/* 2>/dev/null';
	const r = $derived.by(() => {
		const c = text.trim() ? CG.parseCgroup(text) : null;
		return c && { c, hints: CG.cgroupHints(c), rows: CG.summaryRows(c) };
	});
</script>

<p class="text-base-content/70 text-sm">
	컨테이너(Docker·Kubernetes) 안에서 아래 명령을 돌린 출력, 또는 <code>cat /sys/fs/cgroup/cpu.stat</code> · <code>memory.events</code> · <code>/proc/pressure/memory</code> 하나를 붙여 넣으면 CPU 쓰로틀링 · OOM kill · 메모리 한도 · 프로세스·스레드 한도 · CPU·메모리·I/O 를 기다린 비율(압력, PSI: 컨테이너와 호스트 전체)과 그 한도에서 JVM 이 고르는 기본값(최대 힙 · CPU 수 · GC)을 짚습니다. cgroup v2 만 (Ubuntu 22.04+·RHEL 9·Amazon Linux 2023·요즘 Kubernetes 노드).
</p>
<div class="flex items-center gap-2"><code class="bg-base-200 overflow-x-auto rounded px-2 py-1 text-xs whitespace-nowrap" id="cgroup-cmd">{CMD}</code><CopyButton text={CMD} /></div>
<SampleButtons bind:text sample="cgroup" for="cgroup-in" />
<textarea id="cgroup-in" class="textarea h-40 w-full font-mono text-xs" bind:value={text} spellcheck="false" placeholder={'/sys/fs/cgroup/cpu.max:50000 100000\n/sys/fs/cgroup/cpu.stat:nr_throttled 31\n/sys/fs/cgroup/memory.events:oom_kill 1\n...'}></textarea>
{#if text.trim() && !r}<p class="text-base-content/70 text-sm">cgroup v2 출력이 아닙니다 (「/sys/fs/cgroup/memory.max:...」 꼴의 줄이나 cpu.stat · memory.events · memory.stat 내용이어야 합니다. cgroup v1 의 memory.limit_in_bytes 는 읽지 않습니다).</p>{/if}
{#if r}
	{const { c, hints, rows } = $derived(r)}
	{#each hints as x (x.title)}<HintBox hint={x} class="cgroup-hint" />{/each}
	{#if rows.length}
		<table class="table-sm table w-auto" id="cgroup-table">
			<tbody>
				{#each rows as [k, v] (k)}<tr><td>{k}</td><td class="text-right tabular-nums">{v}</td></tr>{/each}
			</tbody>
		</table>
	{/if}
	<p class="text-base-content/70 text-xs" id="cgroup-meta">{c.source === 'grep' ? `grep . · 파일 ${c.files.size}개` : `cat ${c.source}`}</p>
{/if}
