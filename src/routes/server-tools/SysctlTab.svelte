<script lang="ts">
	// /server-tools 커널 설정 탭: sysctl -a · sysctl <키...> · /etc/sysctl.conf (sysctl.ts). 문제 키는 /etc/sysctl.d 고치기 설정으로
	import * as SC from '#lib/sysctl.js';
	import HintBox from '#lib/HintBox.svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	const r = $derived.by(() => {
		const s = text.trim() ? SC.parseSysctl(text) : null;
		return s && { s, hints: SC.sysctlHints(s), rows: SC.keyRows(s), conf: SC.fixConf(s) };
	});
	const SRC = { all: 'sysctl -a', keys: 'sysctl <키...>', conf: 'sysctl.conf' };
</script>

<p class="text-base-content/70 text-sm">
	<code>sysctl -a</code> · <code>sysctl net.core.somaxconn vm.swappiness ...</code> · <code>/etc/sysctl.conf</code>(sysctl.d) 를 붙여 넣으면 Java 서버에 흔히 걸리는 커널 값(accept 대기열 somaxconn · SYN 대기열 · 나가는 포트 범위 · keepalive · overcommit · max_map_count · swappiness · file-max · pid_max)을 짚고 고치기 설정을 만듭니다. 컨테이너 안에서 찍었다면 net.* 은 그 컨테이너의 값이고, vm.* · fs.* · kernel.pid_max 는 호스트(노드)의 값입니다.
</p>
<SampleButtons bind:text sample="sysctl" label="sysctl -a" for="sysctl-in" />
<textarea id="sysctl-in" class="textarea h-40 w-full font-mono text-xs" bind:value={text} spellcheck="false" placeholder={'net.core.somaxconn = 128\nnet.ipv4.ip_local_port_range = 32768\t60999\nvm.swappiness = 60\n...'}></textarea>
{#if text.trim() && !r}<p class="text-base-content/70 text-sm">sysctl 출력이나 sysctl.conf 가 아닙니다 (「net.core.somaxconn = 4096」 꼴의 줄이 둘 넘게 있어야 합니다).</p>{/if}
{#if r}
	{const { s, hints, rows, conf } = $derived(r)}
	{#each hints as x (x.title)}<HintBox hint={x} class="sysctl-hint" />{/each}
	{#if conf}
		<div class="flex flex-col gap-1">
			<div class="flex items-center gap-2"><span class="text-sm font-medium">고치기 설정</span><div class="ml-auto"><CopyButton text={conf} /></div></div>
			<pre class="bg-base-200 rounded p-2 font-mono text-xs" id="sysctl-fix">{conf}</pre>
		</div>
	{/if}
	{#if rows.length}
		<table class="table-sm table w-auto" id="sysctl-table">
			<thead><tr><th>키</th><th class="text-right">값</th><th>뜻</th><th>기본값</th></tr></thead>
			<tbody>
				{#each rows as [k, v, d, def] (k)}
					<tr><td class="font-mono text-xs">{k}</td><td class="text-right font-mono tabular-nums">{v}</td><td>{d}</td><td class="text-base-content/70 text-xs">{def}</td></tr>
				{/each}
			</tbody>
		</table>
	{/if}
	<p class="text-base-content/70 text-xs" id="sysctl-meta">{SRC[s.source]} · 키 {s.values.size.toLocaleString('ko-KR')}개</p>
{/if}
