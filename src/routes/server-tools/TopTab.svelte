<script lang="ts">
	// /server-tools 프로세스 탭: top -b (procps·busybox, top.ts)
	import * as T from '#lib/top.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	let cpus = $state<number | null>(null);
	const r = $derived.by(() => {
		const t = text.trim() ? T.parseTop(text) : null;
		return t ? { t, hints: T.topHints(t, cpus && cpus > 0 ? cpus : undefined), procs: [...t.procs].sort((a, b) => b.cpu - a.cpu).slice(0, 15) } : null;
	});
	const gib = (n: number) => `${(n / 1024 ** 3).toLocaleString('ko-KR', { maximumFractionDigits: 2 })} GiB`;
	const mib = (n: number | null) => (n === null ? '' : `${(n / 1024 ** 2).toLocaleString('ko-KR', { maximumFractionDigits: 1 })} MiB`);
</script>

<p class="text-base-content/70 text-sm">
	<code>top -b -n 2 -d 1</code> (procps·busybox) 을 붙여 넣으면 부하·좀비·바쁜 프로세스·메모리를 짚습니다. 화면이 여럿이면 마지막 화면을 봅니다.
</p>
<SampleButtons bind:text sample="top" for="top-in" />
<div class="flex flex-wrap items-end gap-3">
	<label class="flex grow flex-col gap-1 text-sm"
		><span>top -b 출력</span><textarea
			id="top-in"
			class="textarea h-40 w-full font-mono text-xs"
			bind:value={text}
			spellcheck="false"
			placeholder={'top - 07:03:16 up 40 days,  2:51,  1 user,  load average: 0.34, 2.79, 3.50\nTasks: 127 total,   1 running, 126 sleeping,   0 stopped,   0 zombie\n%Cpu(s):  3.1 us,  1.0 sy, ...'}
		></textarea></label
	>
	<label class="flex flex-col gap-1 text-sm"><span>CPU 수 (nproc, 있으면)</span><input id="top-cpus" type="number" min="1" class="input input-sm w-32" bind:value={cpus} /></label>
</div>
{#if text.trim() && !r}<p class="text-base-content/70 text-sm">top -b 출력이 아닙니다 (「top - … load average:」 나 busybox 의 「Mem: …K used」 줄이 있어야 합니다).</p>{/if}
{#if r}
	{const { t, hints, procs } = $derived(r)}
	<dl class="grid grid-cols-2 gap-3 sm:grid-cols-4" id="top-tiles">
		<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">load average (1·5·15분)</dt><dd class="font-semibold tabular-nums">{t.load.join(' · ')}</dd></div>
		<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">작업</dt><dd class="font-semibold">{t.tasks.total}개 · 실행 {t.tasks.running}{t.tasks.zombie ? ` · 좀비 ${t.tasks.zombie}` : ''}</dd></div>
		<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">CPU</dt><dd class="font-semibold">us {t.cpu.us} · sy {t.cpu.sy} · id {t.cpu.id} · wa {t.cpu.wa}</dd></div>
		{#if t.mem}<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">메모리{t.mem.avail !== null ? ' (쓸 수 있음 / 전체)' : ' (free / 전체)'}</dt><dd class="font-semibold">{gib(t.mem.avail ?? t.mem.free)} / {gib(t.mem.total)}</dd></div>{/if}
	</dl>
	{#each hints as x (x.title)}<HintBox hint={x} class="top-hint" />{/each}
	<div class="overflow-x-auto">
		<table class="table-sm table" id="top-table">
			<thead><tr><th>PID</th><th>상태</th><th class="text-right">%CPU</th>{#if t.flavor === 'procps'}<th class="text-right">%MEM</th><th class="text-right">RES</th>{/if}<th>명령</th></tr></thead>
			<tbody>
				{#each procs as p (p.pid)}
					<tr class={{ 'text-warning': p.state.startsWith('Z') }}>
						<td class="tabular-nums">{p.pid}</td>
						<td>{p.state}</td>
						<td class="text-right tabular-nums">{p.cpu}</td>
						{#if t.flavor === 'procps'}<td class="text-right tabular-nums">{p.mem}</td><td class="text-right tabular-nums">{mib(p.res)}</td>{/if}
						<td class="max-w-md truncate font-mono text-xs">{p.command}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<p class="text-base-content/70 text-xs" id="top-meta">{t.flavor === 'procps' ? 'procps top' : 'busybox top'} · 화면 {t.screens}개 중 마지막 · %CPU 큰 순 15개 · {t.flavor === 'procps' ? '%CPU 는 코어 하나가 100%' : '%CPU 는 전체 CPU 가 100%'}</p>
{/if}
