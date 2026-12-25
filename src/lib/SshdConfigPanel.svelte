<script lang="ts">
	// /ssh 의 "서버 sshd_config" 탭: 읽기(접속마다 실제 적용되는 값·무시된 줄·점검)와 만들기(sshd_config.d 강화 조각·적용 순서)
	import CopyButton from '#lib/CopyButton.svelte';
	import * as D from '#lib/sshdconfig.js';
	import type { Harden, Os } from '#lib/sshdconfig.js';

	let { text = $bindable('') }: { text?: string } = $props();
	let mode = $state<'read' | 'make'>('read');
	let user = $state('deploy');
	let groups = $state('deploy');
	let addr = $state('203.0.113.10');

	async function loadSample(id: string) {
		const { SSHD_SAMPLES } = await import('#lib/sshd-samples.js');
		const s = SSHD_SAMPLES.find((x) => x.id === id)!;
		text = s.text;
		user = s.user;
		groups = s.groups;
		addr = s.addr;
	}

	const files = $derived(text.trim() ? D.splitFiles(text) : []);
	const flat = $derived(files.length ? D.flatten(files) : null);
	const conn = $derived<D.Conn>({ user: user.trim() || 'user', groups: groups.split(/[\s,]+/).filter(Boolean), addr: addr.trim() || '203.0.113.10' });
	const r = $derived(flat ? D.resolve(flat, conn) : null);
	const lints = $derived(flat ? D.lint(flat, conn) : []);
	const sug = $derived(flat ? D.suggestions(flat) : { users: [], groups: [], addrs: [] });
	const SHOW = ['port', 'permitrootlogin', 'pubkeyauthentication', 'passwordauthentication', 'kbdinteractiveauthentication', 'usepam', 'permitemptypasswords', 'authenticationmethods', 'maxauthtries', 'allowusers', 'allowgroups', 'denyusers', 'denygroups', 'allowtcpforwarding', 'gatewayports', 'permitopen', 'permitlisten', 'allowagentforwarding', 'disableforwarding', 'x11forwarding', 'permittty', 'forcecommand', 'chrootdirectory', 'clientaliveinterval', 'clientalivecountmax', 'logingracetime', 'usedns', 'authorizedkeysfile'];
	const rows = $derived.by(() => {
		if (!r) return [];
		const keys = [...new Set([...SHOW, ...r.values.keys()])];
		return keys
			.map((k) => {
				const v = r.values.get(k);
				const value = D.effective(r, k);
				if (value === undefined) return null;
				return { key: v?.key ?? D.NAME[k] ?? k, value, from: v ? v.from.map((e) => `${D.short(e.file)} ${e.n}`).join(', ') : '기본값', match: v?.viaMatch ?? false, def: !v };
			})
			.filter((x) => x !== null);
	});
	const LVL: Record<string, string> = { error: '문제', warning: '주의', info: '참고' };
	const BADGE: Record<string, string> = { error: 'badge-error', warning: 'badge-warning', info: 'badge-info' };

	// 만들기
	let h = $state<Harden>({ ...D.HARDEN_DEFAULTS });
	let os = $state<Os>('debian');
	const conf = $derived(D.buildHardening(h));
	const steps = $derived(D.applySteps(h, os, conf));
	async function checkInRead() {
		const { UBUNTU_MAIN } = await import('#lib/sshd-samples.js');
		text = `==> /etc/ssh/sshd_config <==\n${UBUNTU_MAIN}\n==> /etc/ssh/sshd_config.d/${h.fileName} <==\n${conf}\n==> /etc/ssh/sshd_config.d/50-cloud-init.conf <==\nPasswordAuthentication yes\n`;
		mode = 'read';
	}
</script>

<section class="panel rounded-tl-none" aria-labelledby="sshd-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="sshd-h" class="font-semibold">서버 sshd_config</h2>
			<div role="tablist" class="tabs tabs-box tabs-sm">
				<button role="tab" aria-selected={mode === 'read'} class={['tab', { 'tab-active': mode === 'read' }]} onclick={() => (mode = 'read')}>읽기 · 점검</button>
				<button role="tab" aria-selected={mode === 'make'} class={['tab', { 'tab-active': mode === 'make' }]} onclick={() => (mode = 'make')}>강화 설정 만들기</button>
			</div>
			{#if mode === 'read'}
				<div class="ml-auto flex flex-wrap gap-1.5">
					{#each [['cloudinit', 'cloud-init 이 이김'], ['match', 'Match·SFTP 전용'], ['weak', '약한 설정'], ['broken', '시작 안 됨'], ['alpine', 'Alpine 기본']] as [id, l] (id)}<button class="btn btn-xs btn-soft" onclick={() => loadSample(id)}>예시: {l}</button>{/each}
				</div>
			{/if}
		</div>
		{#if mode === 'read'}
			<textarea wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={text} spellcheck="false" aria-label="sshd_config" placeholder={'==> /etc/ssh/sshd_config <==\nInclude /etc/ssh/sshd_config.d/*.conf\nPermitRootLogin no\n...\n\n==> /etc/ssh/sshd_config.d/50-cloud-init.conf <==\nPasswordAuthentication yes'}></textarea>
			<details class="text-base-content/70 text-xs" open={!text.trim()}>
				<summary class="cursor-pointer">무엇을 붙여 넣나</summary>
				<div class="mt-2 flex flex-col gap-1">
					<p><code>sudo head -n 1000 /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf</code> 의 출력 전체. 본문과 조각 파일을 <code>==&gt; 경로 &lt;==</code> 표시로 나눠 Include 자리에 펼칩니다. <code>grep -Hn . 파일들</code> 출력, 본문만, <code>sudo sshd -T</code> 출력도 읽습니다.</p>
					<p>sshd 는 같은 옵션의 <strong>처음 값</strong>을 씁니다. 본문 맨 위의 Include 로 먼저 읽히는 조각(50-cloud-init.conf 등)이 본문 아래쪽 설정을 이기는 일이 흔합니다. 기본값은 OpenSSH 10.0 기준입니다.</p>
				</div>
			</details>
			{#if flat}
				<div class="flex flex-wrap items-center gap-2 text-sm">
					<span>이 접속으로 보기</span>
					<input class="input input-sm w-32 font-mono" list="sshd-users" bind:value={user} aria-label="계정" placeholder="계정" />
					<input class="input input-sm w-40 font-mono" list="sshd-groups" bind:value={groups} aria-label="그룹 (공백으로)" placeholder="그룹 (공백으로)" />
					<input class="input input-sm w-40 font-mono" list="sshd-addrs" bind:value={addr} aria-label="클라이언트 주소" placeholder="클라이언트 주소" />
					<datalist id="sshd-users">{#each [...sug.users, 'root'] as u (u)}<option value={u}></option>{/each}</datalist>
					<datalist id="sshd-groups">{#each sug.groups as g (g)}<option value={g}></option>{/each}</datalist>
					<datalist id="sshd-addrs">{#each [...sug.addrs, '203.0.113.10'] as a (a)}<option value={a}></option>{/each}</datalist>
					<span class="text-base-content/60 text-xs">서버에서는 <code>sudo sshd -T -C user={conn.user},host=client,addr={conn.addr}</code></span>
				</div>
			{/if}
		{:else}
			<div class="grid gap-x-6 gap-y-2 text-sm md:grid-cols-2">
				<label class="flex items-center gap-2">파일 <span class="font-mono text-xs">/etc/ssh/sshd_config.d/</span><input class="input input-sm w-44 font-mono" bind:value={h.fileName} aria-label="파일 이름" /></label>
				<label class="flex items-center gap-2">포트 <input type="number" class="input input-sm w-24" bind:value={h.port} min="1" max="65535" /></label>
				<label class="flex items-center gap-2">root 로그인
					<select class="select select-sm w-48" bind:value={h.rootLogin}><option value="no">막기 (no)</option><option value="prohibit-password">키로만 (prohibit-password)</option><option value="keep">그대로</option></select>
				</label>
				<label class="flex items-center gap-2">비밀번호 로그인
					<select class="select select-sm w-48" bind:value={h.password}><option value="no">끄기 (키로만)</option><option value="lan">사내망 주소에서만</option><option value="keep">그대로</option></select>
				</label>
				{#if h.password === 'lan'}<label class="flex items-center gap-2 md:col-span-2">사내망 <input class="input input-sm grow font-mono" bind:value={h.lan} /></label>{/if}
				<label class="flex items-center gap-2">허용 계정 <input class="input input-sm w-48 font-mono" bind:value={h.allowUsers} placeholder="비우면 제한 없음" /></label>
				<label class="flex items-center gap-2">허용 그룹 <input class="input input-sm w-48 font-mono" bind:value={h.allowGroups} placeholder="예: ops" /></label>
				<label class="flex items-center gap-2">TCP 포워딩
					<select class="select select-sm w-56" bind:value={h.tcpForwarding}><option value="no">끄기 (터널·점프 호스트 안 됨)</option><option value="local">-L·-D·-J 만 (local)</option><option value="yes">-R 까지 모두</option></select>
				</label>
				{#if h.tcpForwarding === 'yes'}
					<label class="flex items-center gap-2">-R 외부 공개
						<select class="select select-sm w-56" bind:value={h.gatewayPorts}><option value="no">서버 localhost 만 (no)</option><option value="clientspecified">클라이언트가 정함</option></select>
					</label>
				{/if}
				<label class="flex items-center gap-2">SFTP 전용 그룹 <input class="input input-sm w-40 font-mono" bind:value={h.sftpGroup} placeholder="예: sftponly" /></label>
				<label class="flex items-center gap-2">MaxAuthTries <input type="number" class="input input-sm w-20" bind:value={h.maxAuthTries} min="0" /> <span class="text-base-content/60 text-xs">0 = 그대로</span></label>
				<label class="flex items-center gap-2">LoginGraceTime <input type="number" class="input input-sm w-20" bind:value={h.loginGraceTime} min="0" />초</label>
				<label class="flex items-center gap-2">응답 없는 연결 끊기 <input type="number" class="input input-sm w-24" bind:value={h.clientAlive} min="0" />초</label>
				<div class="flex flex-wrap gap-x-4 gap-y-1">
					<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={h.agentForwarding} />에이전트 포워딩</label>
					<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={h.x11} />X11</label>
					<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={h.crypto} />오래된 알고리즘 빼기</label>
				</div>
			</div>
		{/if}
	</div>
</section>

{#if mode === 'read' && flat && r}
	{#if flat.files.length > 1 || flat.includes.length}
		<section class="panel" aria-labelledby="sshd-order-h">
			<div class="card-body gap-2">
				<h2 id="sshd-order-h" class="font-semibold">sshd 가 읽는 순서</h2>
				<ol class="ml-5 list-decimal text-sm">
					{#each [...new Set(flat.entries.map((e) => e.file))] as f (f)}<li class="font-mono">{f}</li>{/each}
				</ol>
				{#each flat.unused as u (u)}<p class="text-warning text-xs">읽히지 않음: <span class="font-mono">{u}</span></p>{/each}
			</div>
		</section>
	{/if}

	<section class="panel" aria-labelledby="sshd-lint-h">
		<div class="card-body gap-2">
			<h2 id="sshd-lint-h" class="font-semibold">점검 {lints.length ? `${lints.length}건` : ''}</h2>
			{#each lints as l, i (i)}
				<div class="text-sm">
					<span class="badge badge-sm {BADGE[l.level]} badge-soft">{LVL[l.level]}</span>
					<span class="font-medium">{l.file ? `${D.short(l.file)}${l.n ? ` ${l.n}번 줄` : ''} · ` : ''}{l.title}</span>
					<div class="text-base-content/80 ml-1 text-xs">{l.detail}</div>
				</div>
			{:else}
				<p class="text-success text-sm">짚을 것이 없습니다.</p>
			{/each}
			{#if lints.some((l) => l.level === 'error')}<p class="text-error text-xs">오류가 있으면 sshd 가 다시 시작하지 못합니다. 고친 뒤 <code>sudo sshd -t</code> 가 아무것도 출력하지 않는지 보고 다시 읽으세요.</p>{/if}
		</div>
	</section>
	<section class="panel" aria-labelledby="sshd-eff-h">
		<div class="card-body gap-2">
			<h2 id="sshd-eff-h" class="font-semibold">{flat.dump ? 'sshd -T 값' : `${conn.user}@${conn.addr} 에 적용되는 값`}</h2>
			{#if !flat.dump}
				<p class="text-base-content/70 text-xs">맞는 Match: {r.matched.length ? r.matched.map((m) => `${D.short(m.file)} ${m.n}번 줄 ${m.raw}`).join(' · ') : '없음'}. Match 의 값이 전역 값을 덮고, 맞는 Match 가 여럿이면 처음 것이 이깁니다.</p>
			{/if}
			<div class="overflow-x-auto">
				<table class="table-sm table">
					<thead><tr><th>옵션</th><th>값</th><th>어디서 (파일 줄)</th></tr></thead>
					<tbody>
						{#each rows as x (x.key)}
							<tr class={x.def ? 'text-base-content/60' : ''}>
								<td class="font-mono">{x.key}</td>
								<td class="font-mono text-xs break-all">{x.value}</td>
								<td class="text-xs whitespace-nowrap">{x.from}{#if x.match}<span class="badge badge-xs badge-accent badge-soft ml-1">Match</span>{/if}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if r.ignored.length}
				<h3 class="mt-2 text-sm font-semibold">이 접속에서 무시된 줄 ({r.ignored.length})</h3>
				<ul class="space-y-0.5 text-xs">
					{#each r.ignored as g, i (i)}
						<li><span class="font-mono">{D.short(g.entry.file)} {g.entry.n}번 줄 {g.entry.raw}</span> <span class="text-base-content/70">← {D.short(g.winner.file)} {g.winner.n}번 줄 <span class="font-mono">{g.winner.raw}</span>{g.winner.ctx && !g.entry.ctx ? ' (Match 가 덮음)' : ' 이 먼저 정함'}</span></li>
					{/each}
				</ul>
			{/if}
		</div>
	</section>

{/if}

{#if mode === 'make'}
	<section class="panel" aria-labelledby="sshd-out-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="sshd-out-h" class="font-semibold">/etc/ssh/sshd_config.d/{h.fileName}</h2>
				<button class="btn btn-xs btn-soft ml-auto" onclick={checkInRead}>읽기 탭에서 확인 (Ubuntu 기본 + cloud-init 과 함께)</button>
			</div>
			<div class="flex items-start gap-2"><pre class="bg-base-200 grow overflow-x-auto rounded-box p-3 text-xs">{conf}</pre><CopyButton text={conf} /></div>
			<p class="text-base-content/70 text-xs">이 조각은 OpenSSH 9.6(Ubuntu 24.04)·10.0(Debian 13) 에서 sshd -t 를 통과하고 sshd -T 가 의도한 값을 내는지 확인했습니다. 본문을 고치지 않아 배포판 업데이트에도 남습니다.</p>
		</div>
	</section>
	<section class="panel" aria-labelledby="sshd-steps-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="sshd-steps-h" class="font-semibold">적용 순서</h2>
				<select class="select select-sm ml-auto w-56" bind:value={os} aria-label="배포판">
					<option value="debian">Ubuntu · Debian</option>
					<option value="rhel">RHEL · Rocky · Amazon Linux</option>
					<option value="alpine">Alpine</option>
				</select>
			</div>
			<ol class="flex flex-col gap-3">
				{#each steps as s, i (i)}
					<li class="text-sm">
						<span class="font-semibold">{i + 1}. {s.title}</span>
						{#if s.cmd}<div class="mt-1 flex items-start gap-2"><pre class="bg-base-200 grow overflow-x-auto rounded-box p-2 text-xs">{s.cmd}</pre><CopyButton text={s.cmd} /></div>{/if}
						{#if s.note}<p class="text-base-content/70 mt-0.5 text-xs">{s.note}</p>{/if}
					</li>
				{/each}
			</ol>
		</div>
	</section>
{/if}
