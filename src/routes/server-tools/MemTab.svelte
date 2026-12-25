<script lang="ts">
	// /server-tools 메모리 탭: free · /proc/meminfo (linuxmem.ts)
	import * as LM from '#lib/linuxmem.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	// ── 메모리 (free · /proc/meminfo) ──
	let memUnit = $state<LM.Unit | ''>('');
	const memR = $derived.by(() => {
		const t = text.trim();
		if (!t) return null;
		const r = LM.isMeminfo(t) ? LM.parseMeminfo(t) : LM.isFree(t) ? LM.parseFree(t, memUnit || undefined) : null;
		return r ? { r, hints: LM.memHints(r) } : null;
	});
	const gib = (n: number | null) => (n === null ? '–' : `${(n / 1024 ** 3).toLocaleString('ko-KR', { maximumFractionDigits: 2 })} GiB`);
	const share = (n: number | null, t: number) => (n === null ? '' : `${((n / t) * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`);
</script>

<p class="text-base-content/70 text-sm">
	<code>free -m</code> (-h·-b·-k·-w·-t, busybox 도) 이나 <code>cat /proc/meminfo</code> 를 붙여 넣으면 실제로 쓸 수 있는 메모리(available)와 캐시·스왑을 풀어 봅니다.
</p>
<SampleButtons bind:text sample="mem" label="free · /proc/meminfo 출력" for="mem-in" />
<textarea id="mem-in" class="textarea h-32 w-full font-mono text-xs" bind:value={text} spellcheck="false" placeholder={'               total        used        free      shared  buff/cache   available\nMem:            7933        1225        2584           2        4324        6708\nSwap:           1023         148         875'}></textarea>
{#if text.trim() && !memR}<p class="text-base-content/70 text-sm">free 나 /proc/meminfo 출력이 아닙니다 (머리 줄 total used free … 과 Mem: 줄, 또는 MemTotal: … kB).</p>{/if}
{#if memR}
	{const { r, hints } = $derived(memR)}
	{#if r.guessedUnit}
		<label class="flex items-center gap-2 text-sm" id="mem-unit-row">
			<span>단위</span>
			<select class="select select-sm w-auto" bind:value={memUnit} id="mem-unit">
				<option value="">짐작: {r.guessedUnit === 'B' ? '바이트 (-b)' : r.guessedUnit === 'K' ? 'KiB (옵션 없음·-k)' : r.guessedUnit === 'M' ? 'MiB (-m)' : 'GiB (-g)'}</option>
				<option value="B">바이트 (-b)</option>
				<option value="K">KiB (옵션 없음·-k)</option>
				<option value="M">MiB (-m)</option>
				<option value="G">GiB (-g)</option>
			</select>
			<span class="text-base-content/70 text-xs">숫자에 단위 글자가 없어 total 크기로 짐작했습니다</span>
		</label>
	{/if}
	<dl class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" id="mem-tiles">
		<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">전체</dt><dd class="font-semibold">{gib(r.mem.total)}</dd></div>
		<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">쓸 수 있음 (available)</dt><dd class="font-semibold">{gib(r.mem.available)} <span class="text-xs font-normal">{share(r.mem.available, r.mem.total)}</span></dd></div>
		<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">used</dt><dd class="font-semibold">{gib(r.mem.used)}</dd></div>
		<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">free (아무도 안 씀)</dt><dd class="font-semibold">{gib(r.mem.free)}</dd></div>
		<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">buff/cache (비울 수 있음)</dt><dd class="font-semibold">{gib(r.mem.buffCache)}</dd></div>
		{#if r.swap}<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">스왑 사용</dt><dd class="font-semibold">{gib(r.swap.used)} / {gib(r.swap.total)}</dd></div>{/if}
	</dl>
	<p class="text-base-content/70 text-xs">used 는 procps-ng 3.3.17 부터 total − available, 그 전(과 busybox)은 total − free − buff/cache 라 같은 기계라도 free 버전마다 다르게 보입니다.</p>
	{#each hints as x (x.title)}<HintBox hint={x} class="mem-hint" />{/each}
{/if}
