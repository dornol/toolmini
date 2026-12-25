<script lang="ts">
	// /server-tools 서비스 상태 탭: systemctl status 출력 (systemctl.ts)
	import * as S from '#lib/systemctl.js';
	import HintBox from '#lib/HintBox.svelte';
	import SampleButtons from '#lib/SampleButtons.svelte';
	let { text = $bindable('') }: { text?: string } = $props();

	const r = $derived.by(() => {
		if (!text.trim()) return null;
		const s = S.parseSystemctl(text);
		return s.units.length || s.notFound.length ? { s, hints: S.systemctlHints(s) } : null;
	});
	const state = (u: S.Unit) => `${u.active ?? '?'}${u.sub && u.sub !== u.active ? ` (${u.sub})` : ''}${u.result ? ` · ${u.result}` : ''}`;
	const exit = (u: S.Unit) => (u.exit ? `${u.exit.code}, ${u.exit.signal ? `signal=${u.exit.signal}` : `status=${u.exit.status}${u.exit.name ? `/${u.exit.name}` : ''}`}` : u.running ? `돎 (${u.running})` : '');
</script>

<p class="text-base-content/70 text-sm">
	<code>systemctl status 서비스이름 --no-pager -l</code> 출력을 붙여 넣으면 서비스가 왜 멈췄는지(종료 코드·시그널·OOM·시간 초과·start limit·실행 파일·사용자) 풀어 봅니다. 여러 서비스를 한 번에 붙여도 됩니다.
</p>
<SampleButtons bind:text sample="svc" label="systemctl status 출력" for="svc-in" />
<textarea
	id="svc-in"
	class="textarea h-40 w-full font-mono text-xs"
	bind:value={text}
	spellcheck="false"
	placeholder={'× app.service - My app\n     Loaded: loaded (/etc/systemd/system/app.service; enabled; preset: enabled)\n     Active: failed (Result: exit-code) since ...\n   Main PID: 1234 (code=exited, status=203/EXEC)'}
></textarea>
{#if text.trim() && !r}<p class="text-base-content/70 text-sm">systemctl status 출력이 아닙니다 (「Loaded:」·「Active:」 줄이 있어야 합니다).</p>{/if}
{#if r}
	{#each r.hints as x (x.title)}<HintBox hint={x} class="svc-hint" />{/each}
	{#if r.s.units.length}
		<table class="table-sm table w-auto" id="svc-table">
			<thead><tr><th>유닛</th><th>상태</th><th>주 프로세스</th><th>부팅 때</th></tr></thead>
			<tbody>
				{#each r.s.units as u, i (i)}
					<tr class={{ 'text-error': u.active === 'failed' }}>
						<td><span class="font-mono">{u.name}</span> <span class="text-base-content/70 text-xs">{u.desc}</span></td>
						<td>{state(u)}</td>
						<td class="font-mono text-xs">{u.mainPid ?? ''} {exit(u)}</td>
						<td>{u.fileState ?? ''}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}
	{#each r.s.units.filter((u) => S.appLines(u).length) as u (u.name)}
		<details class="svc-app">
			<summary class="text-sm">{u.name}: 프로그램이 남긴 줄 {S.appLines(u).length}개</summary>
			<pre class="bg-base-200 rounded-box overflow-x-auto p-2 text-xs">{S.appLines(u).join('\n')}</pre>
		</details>
	{/each}
{/if}
