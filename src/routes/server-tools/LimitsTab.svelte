<script lang="ts">
	// /server-tools 한도 탭: ulimit -a · -aH · /proc/<pid>/limits (ulimit.ts)
	import * as UL from '#lib/ulimit.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	// ── 한도 (ulimit -a · -aH · /proc/<pid>/limits) ──
	let limHardText = $state('');
	const limR = $derived.by(() => {
		const a = text.trim() ? UL.parseLimits(text) : null;
		if (!a) return null;
		const h = a.source === 'ulimit' && limHardText.trim() ? UL.parseLimits(limHardText, true) : null;
		const l = h ? UL.mergeHard(a, h) : a;
		return { l, hints: UL.limitHints(l), keys: (Object.keys(UL.LABEL) as UL.LimitKey[]).filter((k) => k in l.soft || k in l.hard) };
	});
	const limVal = (k: UL.LimitKey, v: number | null | undefined) => (v === undefined ? '' : UL.SIZE_KEYS.has(k) ? UL.fmtSize(v) : v === null ? 'unlimited' : v.toLocaleString('ko-KR'));
</script>

<p class="text-base-content/70 text-sm">
	<code>ulimit -a</code> (bash·dash·busybox·zsh) 나 서버 프로세스의 <code>cat /proc/&lt;pid&gt;/limits</code> 를 붙여 넣으면 Java 서버에 걸리는 한도를 짚습니다. 실행 중인 프로세스의 실제 한도는 /proc 쪽이 정확합니다 (셸 한도와 systemd·Docker 가 준 한도가 다를 수 있음).
</p>
<SampleButtons bind:text sample="limits" for="lim-in" />
<div class="grid gap-3 md:grid-cols-2">
	<label class="flex flex-col gap-1 text-sm"><span>ulimit -a 또는 /proc/&lt;pid&gt;/limits</span><textarea id="lim-in" class="textarea h-40 w-full font-mono text-xs" bind:value={text} spellcheck="false" placeholder={'open files                          (-n) 1024\nmax user processes                  (-u) 4096\n...'}></textarea></label>
	<label class="flex flex-col gap-1 text-sm"><span>ulimit -aH (하드 한도, 있으면)</span><textarea id="lim-hard" class="textarea h-40 w-full font-mono text-xs" bind:value={limHardText} spellcheck="false" disabled={limR?.l.source === 'proc'}></textarea></label>
</div>
{#if text.trim() && !limR}<p class="text-base-content/70 text-sm">ulimit -a 나 /proc/&lt;pid&gt;/limits 출력이 아닙니다.</p>{/if}
{#if limR}
	{const { l, hints, keys } = $derived(limR)}
	{#each hints as x (x.title)}<HintBox hint={x} class="lim-hint" />{/each}
	<table class="table-sm table w-auto" id="lim-table">
		<thead><tr><th>한도</th><th class="text-right">소프트</th><th class="text-right">하드</th></tr></thead>
		<tbody>
			{#each keys as k (k)}
				<tr><td>{UL.LABEL[k]}</td><td class="text-right tabular-nums">{limVal(k, l.soft[k])}</td><td class="text-right tabular-nums">{limVal(k, l.hard[k])}</td></tr>
			{/each}
		</tbody>
	</table>
	<p class="text-base-content/70 text-xs">{l.source === 'proc' ? '/proc/<pid>/limits' : `ulimit (${l.shell ?? '셸 모름'})`} · 크기는 바이트로 바꿔 보입니다 (ulimit 의 blocks 는 bash 만 1024바이트, dash·busybox·zsh 는 512바이트).</p>
{/if}
