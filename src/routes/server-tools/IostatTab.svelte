<script lang="ts">
	// /server-tools 디스크 I/O 탭: iostat -x (sysstat 10~12, iostat.ts)
	import * as I from '#lib/iostat.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	const r = $derived.by(() => {
		const s = text.trim() ? I.parseIostat(text) : null;
		return s ? { s, hints: I.iostatHints(s) } : null;
	});
	const ms = (n: number | null) => (n === null ? '' : n.toLocaleString('ko-KR', { maximumFractionDigits: 2 }));
</script>

<p class="text-base-content/70 text-sm">
	<code>iostat -x 1 3</code> (-k·-m·-z 도, sysstat 10~12) 를 붙여 넣으면 느린 장치를 짚습니다. 첫 보고는 부팅 뒤 평균이라 마지막 보고를 봅니다.
</p>
<SampleButtons bind:text sample="iostat" label="iostat -x 출력" for="io-in" />
<textarea
	id="io-in"
	class="textarea h-40 w-full font-mono text-xs"
	bind:value={text}
	spellcheck="false"
	placeholder={'avg-cpu:  %user   %nice %system %iowait  %steal   %idle\n           0.51    0.00    0.22    0.01    0.00   99.27\n\nDevice            r/s     rkB/s   rrqm/s  %rrqm r_await rareq-sz     w/s     wkB/s ...'}
></textarea>
{#if text.trim() && !r}<p class="text-base-content/70 text-sm">iostat -x 출력이 아닙니다 (「Device r/s … %util」 머리 줄이 있어야 합니다).</p>{/if}
{#if r}
	{const { s, hints } = $derived(r)}
	{#each hints as x (x.title)}<HintBox hint={x} class="io-hint" />{/each}
	{#if s.devices.length}
		<div class="overflow-x-auto">
			<table class="table-sm table" id="io-table">
				<thead><tr><th>장치</th><th class="text-right">읽기/s</th><th class="text-right">쓰기/s</th><th class="text-right">읽기</th><th class="text-right">쓰기</th><th class="text-right">r_await ms</th><th class="text-right">w_await ms</th><th class="text-right">큐</th><th class="text-right">%util</th></tr></thead>
				<tbody>
					{#each s.devices as d (d.name)}
						<tr class={{ 'opacity-50': !I.busy(d) }}>
							<td class="font-mono text-xs">{d.name}</td>
							<td class="text-right tabular-nums">{ms(d.rs)}</td>
							<td class="text-right tabular-nums">{ms(d.ws)}</td>
							<td class="text-right tabular-nums">{I.fmtRate(d.rBps)}</td>
							<td class="text-right tabular-nums">{I.fmtRate(d.wBps)}</td>
							<td class="text-right tabular-nums">{ms(d.rAwait)}</td>
							<td class="text-right tabular-nums">{ms(d.wAwait)}</td>
							<td class="text-right tabular-nums">{ms(d.queue)}</td>
							<td class="text-right tabular-nums">{ms(d.util)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{:else}
		<p class="text-base-content/70 text-sm" id="io-none">마지막 보고에 장치가 없습니다 (-z 는 그 사이 쉰 장치를 뺍니다).</p>
	{/if}
	<p class="text-base-content/70 text-xs" id="io-meta">보고 {s.reports}개 중 마지막{s.cpus ? ` · CPU ${s.cpus}개` : ''}{s.cpu ? ` · iowait ${s.cpu.iowait}% · steal ${s.cpu.steal}%` : ''} · {s.old ? '옛 sysstat 칸 (await·avgqu-sz)' : '새 sysstat 칸 (r_await·w_await·aqu-sz)'} · 흐린 줄은 그 사이 쉰 장치</p>
{/if}
