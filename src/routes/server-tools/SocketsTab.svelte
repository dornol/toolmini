<script lang="ts">
	// /server-tools 소켓 탭: ss -tan(p) · netstat -tan · /proc/net/tcp · ss -s (sockets.ts)
	import * as S from '#lib/sockets.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	const ORDER: S.TcpState[] = ['ESTABLISHED', 'LISTEN', 'CLOSE_WAIT', 'TIME_WAIT', 'FIN_WAIT1', 'FIN_WAIT2', 'SYN_SENT', 'SYN_RECV', 'LAST_ACK', 'CLOSING', 'CLOSE'];
	const r = $derived.by(() => {
		if (!text.trim()) return null;
		const s = S.parseSockets(text);
		if (s) return { kind: 'list' as const, s, hints: S.socketHints(s), ports: S.groupBy(s, 'ESTABLISHED', (c) => String(c.localPort)).slice(0, 8) };
		const m = S.parseSsSummary(text);
		return m ? { kind: 'summary' as const, m, hints: S.summaryHints(m) } : null;
	});
	const SRC = { ss: 'ss', netstat: 'netstat', proc: '/proc/net/tcp' } as const;
</script>

<p class="text-base-content/70 text-sm">
	<code>ss -tanp</code> (또는 <code>netstat -tan</code>, <code>cat /proc/net/tcp</code>, <code>ss -s</code>) 를 붙여 넣으면 연결 상태를 세고 CLOSE_WAIT 누수·TIME_WAIT 폭증·accept 대기를 짚습니다.
</p>
<SampleButtons bind:text sample="sockets" label="ss · netstat 출력" for="sock-in" />
<textarea
	id="sock-in"
	class="textarea h-40 w-full font-mono text-xs"
	bind:value={text}
	spellcheck="false"
	placeholder={'State      Recv-Q Send-Q Local Address:Port     Peer Address:Port Process\nLISTEN     0      100        0.0.0.0:8080          0.0.0.0:*\nCLOSE-WAIT 1      0       10.0.0.5:8080       10.0.0.9:51234'}
></textarea>
{#if text.trim() && !r}<p class="text-base-content/70 text-sm">ss·netstat·/proc/net/tcp 출력이 아닙니다 (머리 줄 「State Recv-Q Send-Q …」 나 「Proto Recv-Q …」 가 있어야 합니다).</p>{/if}
{#if r?.kind === 'list'}
	{const { s, hints, ports } = $derived(r)}
	<dl class="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6" id="sock-tiles">
		{#each ORDER.filter((k) => s.counts[k]) as k (k)}
			<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">{k}</dt><dd class="font-semibold tabular-nums">{s.counts[k]!.toLocaleString('ko-KR')}</dd></div>
		{/each}
	</dl>
	{#each hints as x (x.title)}<HintBox hint={x} class="sock-hint" />{/each}
	{#if ports.length}
		<table class="table-sm table w-auto" id="sock-ports">
			<thead><tr><th>로컬 포트</th><th class="text-right">ESTABLISHED</th></tr></thead>
			<tbody>
				{#each ports as [p, n] (p)}<tr><td class="tabular-nums">{p}</td><td class="text-right tabular-nums">{n}</td></tr>{/each}
			</tbody>
		</table>
	{/if}
	<p class="text-base-content/70 text-xs" id="sock-meta">{SRC[s.source]} · 연결 {s.conns.length.toLocaleString('ko-KR')}개 · 로컬 포트별 ESTABLISHED 는 서버 쪽(들어온 연결)과 클라이언트 쪽(나간 연결의 임시 포트)이 섞여 있습니다</p>
{:else if r?.kind === 'summary'}
	{const { hints } = $derived(r)}
	{#each hints as x (x.title)}<HintBox hint={x} class="sock-hint" />{/each}
{/if}
