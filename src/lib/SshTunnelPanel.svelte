<script lang="ts">
	// /ssh 의 "터널" 탭: -L·-R·-D 포워딩을 폼으로 만들거나 붙여 넣은 명령을 읽고, 연결 경로를 그림으로 풀어 준다
	import { untrack } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as T from '#lib/sshtunnel.js';
	import type { Forward, FwdKind, Tunnel } from '#lib/sshtunnel.js';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import Plus from '@lucide/svelte/icons/plus';
	import X from '@lucide/svelte/icons/x';

	let { text = $bindable(''), onSshd }: { text?: string; onSshd?: () => void } = $props();

	const clone = (x: Tunnel): Tunnel => ({ ...x, jumps: [...x.jumps], forwards: x.forwards.map((f) => ({ ...f })), extra: [...x.extra] });
	const first = clone({ ...T.EMPTY, ...T.PRESETS[0].t });
	let tun = $state<Tunnel>(first);
	let jumpsText = $state(first.jumps.join(','));
	let notes = $state<string[]>([]);
	let out = $state<'cmd' | 'config' | 'systemd' | 'autossh'>('cmd');

	function preset(p: T.Preset) {
		tun = clone({ ...T.EMPTY, ...p.t });
		jumpsText = tun.jumps.join(',');
		notes = [];
		text = '';
	}
	function applyCmd(s: string) {
		if (!s.trim()) return (notes = []);
		const r = T.parseCommand(s);
		if (!r) return (notes = ['ssh 나 autossh 명령으로 읽지 못했습니다.']);
		tun = clone(r.t);
		jumpsText = tun.jumps.join(',');
		notes = r.notes;
	}
	// 홈 화면에서 넘겨받은 명령과 붙여 넣은 명령
	$effect(() => {
		const s = text;
		untrack(() => applyCmd(s));
	});
	$effect(() => {
		const j = jumpsText;
		untrack(() => (tun.jumps = j.split(',').map((x) => x.trim()).filter(Boolean)));
	});

	function addForward(kind: FwdKind) {
		const f: Forward = kind === 'D' ? { kind, bind: '', port: '1080', host: '', hostPort: '' } : kind === 'R' ? { kind, bind: '', port: '8080', host: 'localhost', hostPort: '3000' } : { kind, bind: '', port: '18080', host: 'localhost', hostPort: '8080' };
		tun.forwards.push(f);
	}
	const cmd = $derived(T.buildCommand(tun));
	const cfg = $derived(T.buildConfig(tun));
	const sysd = $derived(T.buildSystemd(tun));
	const auto = $derived(T.buildAutossh(tun));
	const lints = $derived(T.lintTunnel(tun));
	const explained = $derived(tun.host ? tun.forwards.filter((f) => f.port).map((f) => T.explain(tun, f)) : []);
	const KIND: Record<FwdKind, string> = { L: '-L 로컬 → 원격', R: '-R 원격 → 로컬', D: '-D SOCKS 프록시' };
	const ROLE: Record<string, string> = { app: 'border-base-300 bg-base-200/40', client: 'border-primary bg-primary/5', jump: 'border-secondary bg-secondary/5', server: 'border-accent bg-accent/5', dest: 'border-info bg-info/5', any: 'border-info border-dashed bg-info/5' };
	const LV: Record<string, string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info' };
	const LVL: Record<string, string> = { error: '문제', warning: '주의', info: '참고' };
</script>

<section class="panel rounded-tl-none" aria-labelledby="tun-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="tun-h" class="font-semibold">SSH 터널 만들기</h2>
			<div class="ml-auto flex flex-wrap gap-1.5">
				{#each T.PRESETS as p (p.id)}<button class="btn btn-xs btn-soft" title={p.desc} onclick={() => preset(p)}>예시: {p.label}</button>{/each}
			</div>
		</div>
		<label class="flex flex-col gap-1 text-sm">
			<span>가진 명령 풀어 보기 <span class="text-base-content/60 text-xs">(ssh·autossh 명령을 붙여 넣으면 아래 폼에 옮김)</span></span>
			<textarea class="textarea h-16 w-full font-mono text-xs" bind:value={text} spellcheck="false" aria-label="ssh 명령" placeholder="ssh -fN -L 15432:db.internal:5432 -J ops@bastion user@app.internal"></textarea>
		</label>
		{#each notes as n, i (i)}<p class="text-warning text-xs">{n}</p>{/each}

		<fieldset class="grid gap-2 sm:grid-cols-[1fr_2fr_5rem]">
			<legend class="mb-1 text-sm font-semibold">SSH 서버 (포워딩을 처리할 곳)</legend>
			<input class="input input-sm font-mono" bind:value={tun.user} placeholder="계정" aria-label="계정" />
			<input class="input input-sm font-mono" bind:value={tun.host} placeholder="host.example.com" aria-label="SSH 서버" />
			<input class="input input-sm font-mono" bind:value={tun.port} placeholder="22" aria-label="포트" />
			<input class="input input-sm font-mono sm:col-span-2" bind:value={jumpsText} placeholder="점프 호스트 (선택): ops@bastion:2222,다음호스트" aria-label="점프 호스트" />
			<input class="input input-sm font-mono" bind:value={tun.identity} placeholder="-i 키 (선택)" aria-label="키 파일" />
		</fieldset>

		<div class="flex flex-col gap-2">
			<span class="text-sm font-semibold">포워딩</span>
			{#each tun.forwards as f, i (i)}
				<div class="border-base-300 flex flex-wrap items-center gap-2 rounded-box border p-2 text-sm">
					<select class="select select-sm w-40" bind:value={f.kind} aria-label="종류">
						{#each Object.entries(KIND) as [k, l] (k)}<option value={k}>{l}</option>{/each}
					</select>
					<span class="text-base-content/70 text-xs">{f.kind === 'R' ? '서버에서 받을' : '내 PC 에서 받을'}</span>
					<select class="select select-sm w-36" bind:value={f.bind} aria-label="받을 주소">
						<option value="">localhost 만</option>
						<option value="0.0.0.0">모든 주소 (0.0.0.0)</option>
						{#if f.bind && f.bind !== '0.0.0.0'}<option value={f.bind}>{f.bind}</option>{/if}
					</select>
					<input class="input input-sm w-24 font-mono" bind:value={f.port} placeholder="포트" aria-label="받을 포트" />
					{#if f.kind !== 'D'}
						<ArrowRight size={16} class="text-base-content/60" />
						<span class="text-base-content/70 text-xs">{f.kind === 'R' ? '내 PC 가 접속할' : '서버가 접속할'}</span>
						<input class="input input-sm w-44 font-mono" bind:value={f.host} placeholder={f.kind === 'R' ? 'localhost (비우면 SOCKS)' : 'db.internal'} aria-label="목적지 호스트" />
						<input class="input input-sm w-20 font-mono" bind:value={f.hostPort} placeholder="포트" aria-label="목적지 포트" />
					{/if}
					<button class="btn btn-xs btn-ghost ml-auto" aria-label="포워딩 지우기" onclick={() => tun.forwards.splice(i, 1)}><X size={14} /></button>
				</div>
			{/each}
			<div class="flex flex-wrap gap-2">
				{#each ['L', 'R', 'D'] as const as k (k)}<button class="btn btn-xs btn-ghost border-base-300" onclick={() => addForward(k)}><Plus size={14} />-{k}</button>{/each}
			</div>
		</div>

		<div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
			<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={tun.noShell} />-N 셸 없이 터널만</label>
			<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={tun.background} />-f 뒤에서 실행</label>
			<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={tun.exitOnFailure} />포트를 못 열면 끝내기</label>
			<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={tun.gateway} />-g (-L 을 다른 PC 에도)</label>
			<label class="flex items-center gap-2">끊김 확인 <input type="number" min="0" class="input input-sm w-20" bind:value={tun.keepAlive} aria-label="ServerAliveInterval" />초</label>
			<label class="flex items-center gap-2">config 이름 <input class="input input-sm w-36 font-mono" bind:value={tun.alias} aria-label="Host 이름" /></label>
		</div>
	</div>
</section>

<section class="panel" aria-labelledby="tun-out-h">
	<div class="card-body gap-3">
		<h2 id="tun-out-h" class="sr-only">결과</h2>
		<div role="tablist" class="tabs tabs-box tabs-sm w-fit">
			{#each [['cmd', '한 번 실행'], ['config', '~/.ssh/config'], ['systemd', 'systemd (계속 유지)'], ['autossh', 'autossh']] as [k, l] (k)}
				<button role="tab" aria-selected={out === k} class={['tab', { 'tab-active': out === k }]} onclick={() => (out = k as typeof out)}>{l}</button>
			{/each}
		</div>
		{#if out === 'cmd'}
			<div class="flex items-start gap-2"><pre class="bg-base-200 grow overflow-x-auto rounded-box p-3 text-xs">{cmd}</pre><CopyButton text={cmd} /></div>
			<p class="text-base-content/70 text-xs">끝내려면 {tun.background ? `pkill -f '${T.forwardSpec(tun.forwards[0] ?? { kind: 'L', bind: '', port: '0', host: '', hostPort: '' })}' 또는 ps 로 찾아 kill` : 'Ctrl+C'}. 계속 띄워 두려면 systemd 탭을 보세요.</p>
		{:else if out === 'config'}
			<div class="flex items-start gap-2"><pre class="bg-base-200 grow overflow-x-auto rounded-box p-3 text-xs">{cfg}</pre><CopyButton text={cfg} /></div>
			<p class="text-sm">~/.ssh/config 에 붙이고 <code>{T.configUsage(tun)}</code> 로 엽니다. 다른 Host 블록보다 위에, <code>Host *</code> 보다는 위에 두세요 (처음 값이 이김).</p>
		{:else if out === 'systemd'}
			<p class="text-sm">끊기면 10초 뒤 다시 붙는 사용자 서비스입니다. 키는 암호 없는 키나 에이전트가 필요하고, 처음 한 번은 손으로 접속해 known_hosts 에 서버 키를 넣어 두세요 (BatchMode 라 묻지 않고 실패).</p>
			<div class="flex items-start gap-2"><pre class="bg-base-200 grow overflow-x-auto rounded-box p-3 text-xs"># {sysd.path}
{sysd.unit}</pre><CopyButton text={sysd.unit} /></div>
			<div class="flex items-start gap-2"><pre class="bg-base-200 grow overflow-x-auto rounded-box p-3 text-xs">{sysd.cmds}</pre><CopyButton text={sysd.cmds} /></div>
		{:else}
			<div class="flex items-start gap-2"><pre class="bg-base-200 grow overflow-x-auto rounded-box p-3 text-xs">{auto}</pre><CopyButton text={auto} /></div>
			<p class="text-base-content/70 text-xs"><code>-M 0</code> 은 autossh 의 감시 포트를 쓰지 않고 ServerAlive 로 끊김을 알아챕니다. systemd 가 있으면 systemd 탭의 방식이 더 단순합니다.</p>
		{/if}
		{#each lints as l, i (i)}
			<div role="alert" class="alert {LV[l.level]} alert-soft py-2 text-sm"><span class="badge badge-sm badge-soft">{LVL[l.level]}</span>{l.text}</div>
		{/each}
	</div>
</section>

{#each explained as e, i (i)}
	<section class="panel" aria-labelledby="ex-h-{i}">
		<div class="card-body gap-3">
			<h2 id="ex-h-{i}" class="font-semibold"><code>{e.title}</code></h2>
			<p class="text-sm">{e.summary}</p>
			<div class="flex flex-col items-stretch gap-1 lg:flex-row lg:items-center">
				{#each e.nodes as n, j (j)}
					{#if j > 0}
						{const l = $derived(e.links[j - 1])}
						<div class="flex shrink-0 items-center justify-center gap-1 text-[11px] lg:w-24 lg:flex-col {l.kind === 'ssh' ? 'text-primary font-semibold' : 'text-base-content/60'}">
							<ArrowDown class="lg:hidden" size={16} /><ArrowRight class="hidden lg:block" size={16} />
							<span class="text-center">{l.label}</span>
						</div>
					{/if}
					<div class="rounded-box min-w-0 border-2 p-2 text-sm lg:flex-1 {ROLE[n.role]}">
						<div class="font-mono font-semibold break-all">{n.label}</div>
						{#if n.sub}<div class="text-xs {n.listen ? 'text-primary font-medium' : 'text-base-content/70'}">{n.listen ? '● ' : ''}{n.sub}</div>{/if}
					</div>
				{/each}
			</div>
			{#if e.use}<p class="text-sm">쓰는 법: <code class="break-all">{e.use}</code></p>{/if}
			{#each e.notes as n, k (k)}
				<p class="text-sm {n.level === 'warning' ? 'text-warning' : n.level === 'error' ? 'text-error' : 'text-base-content/80'}">{n.level === 'warning' ? '⚠ ' : ''}{n.text}</p>
			{/each}
			<div class="grid gap-3 md:grid-cols-2">
				<div>
					<h3 class="text-sm font-semibold">서버 쪽 조건 ({tun.host || '서버'}{e.f.kind !== 'R' && tun.jumps.length ? '와 점프 호스트 모두' : ''})</h3>
					<ul class="ml-4 list-disc text-xs">{#each e.server as s, k (k)}<li>{s}</li>{/each}</ul>
					<p class="mt-1 text-xs">확인: <code>sudo sshd -T | grep -Ei 'allowtcpforwarding|gatewayports|permitopen|permitlisten|disableforwarding'</code>{#if onSshd} · <button class="link link-primary" onclick={onSshd}>sshd_config 탭에서 점검</button>{/if}</p>
				</div>
				<div>
					<h3 class="text-sm font-semibold">열렸는지 확인</h3>
					{#each e.check as c, k (k)}<p class="text-xs">{c.label}: <code class="break-all">{c.cmd}</code></p>{/each}
				</div>
			</div>
		</div>
	</section>
{/each}
