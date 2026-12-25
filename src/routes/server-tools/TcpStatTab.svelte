<script lang="ts">
	// /server-tools TCP 통계 탭: netstat -s · nstat -az · /proc/net/{snmp,netstat} (tcpstat.ts). 이전 스냅숏을 넣으면 그 사이 늘어난 만큼
	import * as TS from '#lib/tcpstat.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();
	let before = $state('');

	const r = $derived.by(() => {
		const now = text.trim() ? TS.parseTcpStat(text) : null;
		if (!now) return null;
		const prev = before.trim() ? TS.parseTcpStat(before) : null;
		const s = prev ? TS.diffTcpStat(prev, now) : now;
		return { s, now, diff: !!prev, badPrev: !!before.trim() && !prev, hints: TS.tcpStatHints(s, !!prev), rows: TS.keyRows(s) };
	});
	const SRC = { netstat: 'netstat -s', nstat: 'nstat -az', proc: '/proc/net/snmp · netstat' };
</script>

<p class="text-base-content/70 text-sm">
	<code>netstat -s</code> · <code>nstat -az</code> · <code>cat /proc/net/snmp /proc/net/netstat</code> 를 붙여 넣으면 accept 대기열 넘침·SYN cookies·재전송·RST·받기 버퍼 부족을 짚습니다. 값은 부팅 뒤 누적이라, 조금 뒤 다시 찍은 것을 위 칸에 넣고 먼저 찍은 것을 「이전」 칸에 넣으면 그 사이 늘어난 만큼만 봅니다.
</p>
<SampleButtons bind:text sample="tcpstat" for="tcp-in" />
<div class="grid gap-3 md:grid-cols-2">
	<label class="flex flex-col gap-1 text-sm"><span>지금 (나중에 찍은 것)</span><textarea id="tcp-in" class="textarea h-40 w-full font-mono text-xs" bind:value={text} spellcheck="false" placeholder={'Tcp:\n    32 active connection openings\n    ...\nTcpExt:\n    161 times the listen queue of a socket overflowed'}></textarea></label>
	<label class="flex flex-col gap-1 text-sm"><span>이전 (먼저 찍은 것, 있으면)</span><textarea id="tcp-before" class="textarea h-40 w-full font-mono text-xs" bind:value={before} spellcheck="false"></textarea></label>
</div>
{#if text.trim() && !r}<p class="text-base-content/70 text-sm">netstat -s · nstat · /proc/net/netstat 출력이 아닙니다 (Tcp: 절이나 TcpExt 값이 있어야 합니다).</p>{/if}
{#if r}
	{const { s, now, diff, badPrev, hints, rows } = $derived(r)}
	{#if badPrev}<p class="text-warning text-sm" id="tcp-badprev">「이전」 칸은 TCP 통계가 아니라 빼지 않았습니다.</p>{/if}
	{#each hints as x (x.title)}<HintBox hint={x} class="tcp-hint" />{/each}
	<table class="table-sm table w-auto" id="tcp-table">
		<thead><tr><th>카운터</th><th>뜻</th><th class="text-right">{diff ? '그 사이' : '누적'}</th></tr></thead>
		<tbody>
			{#each rows as [k, v, d] (k)}
				<tr><td class="font-mono text-xs">{k}</td><td>{d}</td><td class="text-right tabular-nums">{v.toLocaleString('ko-KR')}</td></tr>
			{/each}
		</tbody>
	</table>
	<p class="text-base-content/70 text-xs" id="tcp-meta">{SRC[now.source]} · 카운터 {s.values.size}개{diff ? ' · 이전 스냅숏을 뺀 값 (CurrEstab 은 지금 값)' : ''}{now.source === 'netstat' ? ' · netstat -s 는 0 인 값을 대부분 빼고 찍습니다' : ''}</p>
{/if}
