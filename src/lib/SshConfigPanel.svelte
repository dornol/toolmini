<script lang="ts">
	// /ssh 의 "config" 탭: ~/.ssh/config 를 붙여 넣고 호스트를 고르면 ssh -G 처럼 실제로 적용되는 값을 보여 준다
	import * as C from '#lib/sshconfig.js';

	let { text = $bindable('') }: { text?: string } = $props();
	let host = $state('');

	async function loadSample() {
		const m = await import('#lib/sshkey-samples.js');
		text = m.CONFIG;
		host = 'app-web';
	}
	const blocks = $derived(text.trim() ? C.parse(text) : []);
	const lints = $derived(blocks.length ? C.lint(blocks) : []);
	const names = $derived(C.hostNames(blocks));
	const target = $derived(host.trim() || names[0] || '');
	const r = $derived(blocks.length && target ? C.resolve(blocks, target) : null);
	const lines = $derived(text.split(/\r?\n/));
	const SHOW = ['hostname', 'user', 'port', 'identityfile', 'identitiesonly', 'proxyjump', 'proxycommand', 'forwardagent', 'stricthostkeychecking', 'userknownhostsfile', 'localforward', 'remoteforward', 'dynamicforward', 'controlmaster', 'controlpath', 'controlpersist', 'serveraliveinterval', 'hostkeyalgorithms', 'pubkeyacceptedalgorithms'];
	const rows = $derived.by(() => {
		if (!r) return [];
		const out: { key: string; value: string; from: string; def: boolean }[] = [];
		for (const k of ['hostname', 'user', 'port', 'identitiesonly', 'forwardagent', 'stricthostkeychecking']) {
			const v = r.values.get(k);
			out.push({ key: v?.key ?? k, value: C.effective(r, k)!, from: v ? v.from.map((f) => `${f.n}번 줄`).join(', ') : '기본값', def: !v });
		}
		for (const [k, v] of r.values) {
			if (out.some((o) => o.key.toLowerCase() === k)) continue;
			const value = k === 'controlpath' || k === 'proxycommand' ? v.values.map((x) => C.expandTokens(x, r)).join('\n') : k === 'controlpersist' ? `${v.values[0]} (${C.effective(r, k)}초)` : v.values.join('\n');
			out.push({ key: v.key, value, from: v.from.map((f) => `${f.n}번 줄`).join(', '), def: false });
		}
		return out.sort((a, b) => (SHOW.indexOf(a.key.toLowerCase()) + 1 || 99) - (SHOW.indexOf(b.key.toLowerCase()) + 1 || 99));
	});
	const LV: Record<string, string> = { error: 'text-error', warning: 'text-warning', info: 'text-info' };
	const LVL: Record<string, string> = { error: '문제', warning: '주의', info: '참고' };
</script>

<section class="panel rounded-tl-none" aria-labelledby="cfg-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="cfg-h" class="font-semibold">~/.ssh/config</h2>
			<button class="btn btn-xs btn-soft ml-auto" onclick={loadSample}>예시: 점프 호스트·Match·Host *</button>
		</div>
		<textarea wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={text} spellcheck="false" aria-label="ssh config" placeholder={'Host bastion\n    HostName bastion.example.com\n    User ops\n\nHost app-*\n    ProxyJump bastion\n    IdentityFile ~/.ssh/deploy_ed25519'}></textarea>
		{#if blocks.length}
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<span>접속할 호스트</span>
				<input class="input input-sm w-64 font-mono" list="cfg-hosts" bind:value={host} placeholder={names[0] ?? 'example.com'} aria-label="접속할 호스트" />
				<datalist id="cfg-hosts">{#each names as n (n)}<option value={n}></option>{/each}</datalist>
				<span class="text-base-content/60 text-xs">ssh {target} 이라고 쳤을 때 · 터미널에서는 <code>ssh -G {target}</code></span>
			</div>
		{/if}
	</div>
</section>

{#if r}
	<section class="panel" aria-labelledby="eff-h">
		<div class="card-body gap-2">
			<h2 id="eff-h" class="font-semibold">{target} 에 적용되는 값</h2>
			<p class="text-base-content/70 text-xs">적용된 블록: {r.applied.filter((b) => b.kind !== 'global' || b.entries.length).map((b) => (b.kind === 'global' ? '맨 위 (Host 없이)' : `${b.n}번 줄 ${b.raw}`)).join(' → ') || '없음'}. 같은 옵션은 <strong>처음 나온 값</strong>이 이기고, IdentityFile·LocalForward 등은 쌓입니다.</p>
			<div class="overflow-x-auto">
				<table class="table-sm table">
					<thead><tr><th>옵션</th><th>값</th><th>어디서</th></tr></thead>
					<tbody>
						{#each rows as x (x.key)}
							<tr class={x.def ? 'text-base-content/55' : ''}>
								<td class="font-mono">{x.key}</td>
								<td class="font-mono text-xs break-all whitespace-pre-wrap">{x.value}</td>
								<td class="text-xs whitespace-nowrap">{x.from}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if r.ignored.length}
				<h3 class="mt-2 text-sm font-semibold">이 호스트에서 무시된 줄 ({r.ignored.length})</h3>
				<ul class="space-y-0.5 text-xs">
					{#each r.ignored as g (g.entry.n)}
						<li><span class="font-mono">{g.entry.n}번 줄 {g.entry.raw}</span> <span class="text-base-content/70">← {g.winner}번 줄 <span class="font-mono">{lines[g.winner - 1]?.trim()}</span> 이 먼저 정함</span></li>
					{/each}
				</ul>
			{/if}
			{#each r.notes as n, i (i)}<p class="text-info text-xs">{n}</p>{/each}
		</div>
	</section>
{/if}

{#if blocks.length}
	<section class="panel" aria-labelledby="lint-h">
		<div class="card-body gap-2">
			<h2 id="lint-h" class="font-semibold">점검 {lints.length ? `${lints.length}건` : ''}</h2>
			{#each lints as l, i (i)}
				<div class="text-sm">
					<span class="badge badge-sm {l.level === 'error' ? 'badge-error' : l.level === 'warning' ? 'badge-warning' : 'badge-info'} badge-soft">{LVL[l.level]}</span>
					<span class="font-medium {LV[l.level]}">{l.n ? `${l.n}번 줄 · ` : ''}{l.title}</span>
					<div class="text-base-content/80 ml-1 text-xs">{l.detail}</div>
				</div>
			{:else}
				<p class="text-success text-sm">짚을 것이 없습니다.</p>
			{/each}
		</div>
	</section>
{/if}
