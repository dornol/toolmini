<script lang="ts">
	// /server-tools 디스크 탭: df (linuxdisk.ts)
	import * as LD from '#lib/linuxdisk.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	// ── 디스크 (df) ──
	const diskR = $derived.by(() => {
		const d = text.trim() ? LD.parseDf(text) : null;
		return d ? { d, hints: LD.dfHints(d) } : null;
	});
	const diskSize = (n: number, inodes: boolean) => (inodes ? n.toLocaleString('ko-KR') : LD.fmtBytes(n));
</script>

<p class="text-base-content/70 text-sm"><code>df -h</code> (-hT·-i·-P·-B1·옵션 없음, busybox 도) 를 붙여 넣으면 찬 곳을 짚습니다. inode 는 <code>df -i</code>.</p>
<SampleButtons bind:text sample="disk" label="df 출력" for="disk-in" />
<textarea id="disk-in" class="textarea h-32 w-full font-mono text-xs" bind:value={text} spellcheck="false" placeholder={'Filesystem      Size  Used Avail Use% Mounted on\n/dev/sda1        50G   46G  1.5G  97% /\ntmpfs           3.9G     0  3.9G   0% /dev/shm'}></textarea>
{#if text.trim() && !diskR}<p class="text-base-content/70 text-sm">df 출력이 아닙니다 (머리 줄 Filesystem … Mounted on 이 있어야).</p>{/if}
{#if diskR}
	{const { d, hints } = $derived(diskR)}
	{#each hints as x (x.title)}<HintBox hint={x} class="disk-hint" />{/each}
	<div class="overflow-x-auto">
		<table class="table-sm table" id="disk-table">
			<thead><tr><th>마운트</th><th>장치</th>{#if d.rows.some((r) => r.type)}<th>종류</th>{/if}<th class="text-right">{d.kind === 'inodes' ? 'inode' : '크기'}</th><th class="text-right">사용</th><th class="text-right">남음</th><th class="w-40">사용률</th></tr></thead>
			<tbody>
				{#each d.rows as r, i (i)}
					<tr class={{ 'opacity-50': LD.pseudo(r) }}>
						<td class="font-mono text-xs">{r.mount}</td>
						<td class="font-mono text-xs">{r.fs}</td>
						{#if d.rows.some((x) => x.type)}<td class="text-xs">{r.type ?? ''}</td>{/if}
						<td class="text-right tabular-nums">{diskSize(r.size, d.kind === 'inodes')}</td>
						<td class="text-right tabular-nums">{diskSize(r.used, d.kind === 'inodes')}</td>
						<td class="text-right tabular-nums">{diskSize(r.avail, d.kind === 'inodes')}</td>
						<td>
							{#if r.pct !== null}
								<div class="flex items-center gap-2"><progress class={['progress w-24', r.pct >= 95 ? 'progress-error' : r.pct >= 90 ? 'progress-warning' : 'progress-success']} value={r.pct} max="100"></progress><span class="text-xs tabular-nums">{r.pct}%</span></div>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<p class="text-base-content/70 text-xs">흐린 줄은 /proc·/sys 아래라 알림에서 뺐습니다. Use% 는 df 가 찍은 값 (Used / (Used + Avail), GNU 는 올림·busybox 는 반올림).</p>
{/if}
