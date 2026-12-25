<script lang="ts">
	import { tabFromUrl, writeTabUrl } from '#lib/tab-url.js';
	import { onMount } from 'svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import { saveFile, hiddenNote } from '#lib/download.js';
	import * as S from '#lib/servertools.js';
	import MemTab from './MemTab.svelte';
	import DiskTab from './DiskTab.svelte';
	import LimitsTab from './LimitsTab.svelte';
	import VmstatTab from './VmstatTab.svelte';
	import TopTab from './TopTab.svelte';
	import IostatTab from './IostatTab.svelte';
	import SocketsTab from './SocketsTab.svelte';
	import OomTab from './OomTab.svelte';
	import SvcTab from './SvcTab.svelte';
	import LsofTab from './LsofTab.svelte';

	type Tab = 'chmod' | 'gitignore' | 'systemd' | 'logrotate' | 'mem' | 'disk' | 'limits' | 'vmstat' | 'top' | 'iostat' | 'sockets' | 'oom' | 'svc' | 'lsof';
	const TABS: [Tab, string][] = [
		['chmod', 'chmod 권한'],
		['gitignore', '.gitignore'],
		['systemd', 'systemd 서비스'],
		['logrotate', 'logrotate'],
		['mem', '메모리 (free)'],
		['disk', '디스크 (df)'],
		['limits', '한도 (ulimit)'],
		['vmstat', 'CPU·I/O (vmstat)'],
		['top', '프로세스 (top)'],
		['iostat', '디스크 I/O (iostat)'],
		['sockets', '소켓 (ss·netstat)'],
		['oom', 'OOM (dmesg)'],
		['svc', '서비스 상태 (systemctl)'],
		['lsof', '열린 파일 (lsof)']
	];
	let tab = $state<Tab>('chmod');
	function setTab(t: Tab) {
		tab = t;
		writeTabUrl(t, 'chmod');
	}
	onMount(() => {
		tab = tabFromUrl(TABS.map(([k]) => k)) ?? tab;
	});

	// ── chmod ──
	let mode = $state(0o644);
	let isDir = $state(false);
	let modeText = $state('644');
	let modeErr = $state('');
	let expr = $state('');
	let exprErr = $state('');
	let umask = $state('022');
	function readMode(v: string) {
		modeText = v;
		modeErr = '';
		const o = S.parseOctal(v);
		if (o !== undefined) return void (mode = o);
		const s = S.parseSymbolic(v);
		if (s) {
			mode = s.mode;
			if (s.type) isDir = s.type === 'd';
			return;
		}
		if (v.trim()) modeErr = '755 · 0640 · rwxr-x--- · ls -l 의 -rw-r--r-- 모양으로 넣으세요.';
	}
	function setMode(m: number) {
		mode = m & 0o7777;
		modeText = S.toOctal(mode);
		modeErr = '';
	}
	function toggleBit(bit: number) {
		setMode(mode ^ bit);
	}
	function applyExpr() {
		exprErr = '';
		try {
			setMode(S.applySymbolic(mode, expr, { isDir, umask: S.parseOctal(umask) }));
		} catch (e) {
			exprErr = (e as Error).message;
		}
	}
	const explain = $derived(S.explainMode(mode, isDir));
	const umaskR = $derived.by(() => {
		const u = S.parseOctal(umask);
		return u === undefined ? null : S.umaskResult(u);
	});
	const WHO = [
		['소유자 (u)', 6],
		['그룹 (g)', 3],
		['기타 (o)', 0]
	] as const;
	const PERM = [
		['r', 4],
		['w', 2],
		['x', 1]
	] as const;
	const PRESETS: [string, number, boolean, string][] = [
		['644', 0o644, false, '일반 파일'],
		['600', 0o600, false, '개인 키·비밀 설정'],
		['755', 0o755, false, '스크립트·실행 파일'],
		['640', 0o640, false, '그룹만 읽는 설정'],
		['755', 0o755, true, '일반 디렉터리'],
		['700', 0o700, true, '~/.ssh'],
		['2775', 0o2775, true, '팀 공유 디렉터리'],
		['1777', 0o1777, true, '/tmp']
	];

	// ── .gitignore ──
	let giKeys = $state<string[]>(['java', 'gradle', 'spring', 'intellij', 'vscode', 'macos']);
	const giText = $derived(S.buildGitignore(giKeys));
	let giMine = $state('');
	let giPaths = $state('build/libs/app.jar\nsrc/main/resources/application-local.yml\n.env.example\ngradle/wrapper/gradle-wrapper.jar\n.idea/\nlogs/app.log');
	const giResults = $derived.by(() => {
		const rules = S.parseGitignore(giMine.trim() ? giMine : giText);
		return giPaths
			.split('\n')
			.map((p) => p.trim())
			.filter(Boolean)
			.map((p) => S.checkIgnore(rules, p));
	});

	// ── systemd ──
	let unit = $state<S.UnitOptions>(structuredClone($state.snapshot(S.SPRING_UNIT)) as S.UnitOptions);
	let envText = $state('');
	const unitR = $derived(
		S.buildUnit({
			...unit,
			env: envText
				.split('\n')
				.map((l) => l.trim())
				.filter((l) => l.includes('='))
				.map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)] as [string, string])
		})
	);

	// ── logrotate ──
	let lr = $state<S.LogrotateOptions>({ ...S.DEFAULT_LOGROTATE });
	const lrR = $derived(S.buildLogrotate(lr));
	const lrName = $derived((lr.paths.split('/').filter(Boolean).at(-2) ?? 'myapp').replace(/[^\w.-]/g, '') || 'myapp');

	// 붙여 넣기 진단 탭의 글 (홈에서 넘겨받으면 여기에 넣고 탭을 연다)
	let memText = $state('');
	let diskText = $state('');
	let limText = $state('');
	let vmText = $state('');
	let topText = $state('');
	let ioText = $state('');
	let sockText = $state('');
	let oomText = $state('');
	let svcText = $state('');
	let lsofText = $state('');

	onHandoff('server-tools', (h) => {
		const t = h.text.trim();
		// ls -l 의 첫 권한 칸, chmod 명령의 8진수·기호 식
		const ls = /^([-dlcbps][r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-])/m.exec(t)?.[1];
		const ch = /chmod\s+(?:-\w+\s+)*(\S+)/.exec(t)?.[1];
		if (h.target === 'mem') {
			memText = h.text;
			setTab('mem');
		} else if (h.target === 'disk') {
			diskText = h.text;
			setTab('disk');
		} else if (h.target === 'limits') {
			limText = h.text;
			setTab('limits');
		} else if (h.target === 'vmstat') {
			vmText = h.text;
			setTab('vmstat');
		} else if (h.target === 'top') {
			topText = h.text;
			setTab('top');
		} else if (h.target === 'iostat') {
			ioText = h.text;
			setTab('iostat');
		} else if (h.target === 'sockets') {
			sockText = h.text;
			setTab('sockets');
		} else if (h.target === 'oom') {
			oomText = h.text;
			setTab('oom');
		} else if (h.target === 'svc') {
			svcText = h.text;
			setTab('svc');
		} else if (h.target === 'lsof') {
			lsofText = h.text;
			setTab('lsof');
		} else if (h.target === 'systemd' || /^\[(Unit|Service|Install)\]/m.test(t)) setTab('systemd');
		else if (h.target === 'gitignore') {
			giMine = t;
			setTab('gitignore');
		} else {
			setTab('chmod');
			if (ls) readMode(ls);
			else if (ch && S.parseOctal(ch) !== undefined) readMode(ch);
			else if (ch) expr = ch;
			else readMode(t);
		}
	});
</script>

<h1 class="page-title">서버 작은 도구</h1>
<p class="page-lead">chmod 권한 계산(8진수·기호·ls -l, 기호 식 적용은 GNU chmod 와 같은 결과), .gitignore 만들기와 "이 파일이 왜 무시되나" 검사, Spring Boot 용 systemd 서비스 유닛, logrotate 설정. 서버에서 찍은 free·/proc/meminfo·df·ulimit·vmstat·top·iostat·ss(netstat)·OOM killer 로그·systemctl status·lsof 출력을 붙여 넣으면 메모리·디스크·한도·CPU·프로세스·디스크 I/O·소켓 문제, 죽은 프로세스와 멈춘 서비스의 이유, 파일 누수와 지웠는데 열린 파일을 짚습니다.</p>

<div role="tablist" class="tabs tabs-lift">
	{#each TABS as [k, label] (k)}
		<button role="tab" id="tab-{k}" class={['tab', { 'tab-active': tab === k }]} aria-selected={tab === k} onclick={() => setTab(k)}>{label}</button>
	{/each}
</div>
<section class="panel rounded-tl-none" aria-labelledby="tab-{tab}">
	<div class="card-body gap-4">
		{#if tab === 'chmod'}
			<div class="flex flex-wrap items-end gap-3">
				<label class="flex flex-col gap-1 text-sm"><span>권한</span><input id="c-in" class="input w-44 font-mono" value={modeText} oninput={(e) => readMode(e.currentTarget.value)} spellcheck="false" autocomplete="off" /></label>
				<div class="join" role="group" aria-label="종류">
					<button class="btn join-item {!isDir ? 'btn-active' : ''}" onclick={() => (isDir = false)}>파일</button>
					<button class="btn join-item {isDir ? 'btn-active' : ''}" onclick={() => (isDir = true)}>디렉터리</button>
				</div>
				<div class="flex flex-col gap-1"><span class="text-base-content/70 text-xs">8진수</span><output id="c-oct" class="font-mono text-2xl font-semibold">{S.toOctal(mode)}</output></div>
				<div class="flex flex-col gap-1"><span class="text-base-content/70 text-xs">ls -l</span><output id="c-sym" class="font-mono text-2xl">{isDir ? 'd' : '-'}{S.toSymbolic(mode)}</output></div>
			</div>
			{#if modeErr}<p class="text-error text-sm">{modeErr}</p>{/if}
			<div class="overflow-x-auto">
				<table class="table-sm table w-auto">
					<thead><tr><th></th>{#each PERM as [p] (p)}<th class="text-center">{p}</th>{/each}<th class="text-center">특수</th></tr></thead>
					<tbody>
						{#each WHO as [label, shift], i (label)}
							<tr>
								<th>{label}</th>
								{#each PERM as [p, b] (p)}
									<td class="text-center"><input type="checkbox" class="checkbox checkbox-sm" aria-label="{label} {p}" checked={!!(mode & (b << shift))} onchange={() => toggleBit(b << shift)} /></td>
								{/each}
								<td class="text-center">
									<label class="flex items-center justify-center gap-1 font-mono text-xs"><input type="checkbox" class="checkbox checkbox-xs" checked={!!(mode & [0o4000, 0o2000, 0o1000][i])} onchange={() => toggleBit([0o4000, 0o2000, 0o1000][i])} />{['setuid', 'setgid', 'sticky'][i]}</label>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<ul class="text-sm">{#each explain.lines as l (l)}<li>{l}</li>{/each}</ul>
			{#each explain.notes as n (n.msg)}<div role="alert" class="alert alert-soft py-2 text-sm {n.level === 'error' ? 'alert-error' : n.level === 'warning' ? 'alert-warning' : 'alert-info'}">{n.msg}</div>{/each}
			<div class="flex flex-wrap gap-2">
				{#each PRESETS as [o, m, d, l] (l)}<button class="btn btn-xs" onclick={() => ((isDir = d), setMode(m))}>{o} {l}</button>{/each}
			</div>
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<span>기호 식 적용</span>
				<input id="c-expr" class="input input-sm w-48 font-mono" bind:value={expr} placeholder="u+x,go-w · a+X · g=u" spellcheck="false" onkeydown={(e) => e.key === 'Enter' && applyExpr()} />
				<button class="btn btn-sm" onclick={applyExpr} disabled={!expr.trim()}>적용</button>
				<label class="flex items-center gap-1">umask <input class="input input-sm w-16 font-mono" bind:value={umask} aria-label="umask" /></label>
				{#if umaskR}<span class="text-base-content/70 text-xs">새 파일 {S.toOctal(umaskR.file)} · 새 디렉터리 {S.toOctal(umaskR.dir)}</span>{/if}
			</div>
			{#if exprErr}<p class="text-error text-sm">{exprErr}</p>{/if}
			<div class="relative"><pre class="output text-xs">chmod {S.toOctal(mode)} {isDir ? 'dir/' : 'file'}{isDir ? `\n# 안의 파일과 디렉터리를 따로: find dir -type d -exec chmod ${S.toOctal(mode)} {'{}'} +\n#                         find dir -type f -exec chmod ${S.toOctal(mode & ~0o111 & 0o7777)} {'{}'} +` : ''}</pre></div>
		{:else if tab === 'gitignore'}
			<div class="flex flex-wrap gap-x-4 gap-y-2">
				{#each Object.entries(S.GITIGNORE_TEMPLATES) as [k, t] (k)}
					<label class="flex cursor-pointer items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" value={k} bind:group={giKeys} />{t.label}</label>
				{/each}
			</div>
			<div class="grid gap-4 lg:grid-cols-2">
				<div class="flex flex-col gap-2">
					<div class="flex items-center gap-2"><span class="text-sm font-medium">만든 .gitignore</span><div class="ml-auto flex gap-2"><CopyButton text={giText} /><button class="btn btn-sm" onclick={() => saveFile(giText, '.gitignore', 'text/plain;charset=utf-8')}>다운로드</button></div></div>
					<p class="text-base-content/70 text-xs hidden-note">{hiddenNote('.gitignore')}</p>
					<pre id="g-out" class="output max-h-96 overflow-auto text-xs">{giText}</pre>
				</div>
				<div class="flex flex-col gap-2">
					<label class="flex flex-col gap-1 text-sm"><span>검사할 .gitignore (비우면 왼쪽 것)</span><textarea id="g-mine" class="textarea h-28 w-full font-mono text-xs" bind:value={giMine} spellcheck="false"></textarea></label>
					<label class="flex flex-col gap-1 text-sm"><span>경로 (한 줄에 하나, 디렉터리는 끝에 /)</span><textarea id="g-paths" class="textarea h-28 w-full font-mono text-xs" bind:value={giPaths} spellcheck="false"></textarea></label>
					<table class="table-sm table" id="g-res">
						<tbody>
							{#each giResults as r, i (i)}
								<tr>
									<td class="font-mono text-xs break-all">{r.path}</td>
									<td><span class="badge badge-sm {r.ignored ? 'badge-warning' : 'badge-success'}">{r.ignored ? '무시됨' : '추적됨'}</span></td>
									<td class="text-base-content/70 text-xs">{#if r.rule}{r.rule.line}행 <code>{r.rule.text}</code>{#if r.via}<span title="git 은 무시된 디렉터리 안을 보지 않아서 그 안의 파일을 ! 로 되살릴 수 없습니다. 디렉터리 대신 dir/* 로 쓰면 됩니다."> · 상위 {r.via} 가 무시됨 (그 안은 ! 로 못 살림)</span>{/if}{/if}</td>
								</tr>
							{/each}
						</tbody>
					</table>
					<p class="text-base-content/70 text-xs">이미 커밋한 파일은 .gitignore 에 넣어도 계속 추적됩니다. <code>git rm --cached 파일</code> 로 빼세요. 실제 저장소에서는 <code>git check-ignore -v 경로</code> 로 같은 것을 볼 수 있습니다.</p>
				</div>
			</div>
		{:else if tab === 'systemd'}
			<div class="grid gap-3 md:grid-cols-3">
				<label class="flex flex-col gap-1 text-sm"><span>서비스 이름</span><input id="s-name" class="input input-sm w-full font-mono" bind:value={unit.name} /></label>
				<label class="flex flex-col gap-1 text-sm md:col-span-2"><span>Description</span><input class="input input-sm w-full" bind:value={unit.description} /></label>
				<label class="flex flex-col gap-1 text-sm md:col-span-3"><span>ExecStart (절대 경로)</span><input id="s-exec" class="input input-sm w-full font-mono" bind:value={unit.execStart} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>User</span><input class="input input-sm w-full font-mono" bind:value={unit.user} /></label>
				<label class="flex flex-col gap-1 text-sm"><span>WorkingDirectory</span><input class="input input-sm w-full font-mono" bind:value={unit.workingDir} /></label>
				<label class="flex flex-col gap-1 text-sm"><span>EnvironmentFile (없으면 비움)</span><input class="input input-sm w-full font-mono" bind:value={unit.environmentFile} /></label>
				<label class="flex flex-col gap-1 text-sm"><span>Restart</span><select class="select select-sm w-full" bind:value={unit.restart}><option value="on-failure">on-failure</option><option value="always">always</option><option value="no">no</option></select></label>
				<label class="flex flex-col gap-1 text-sm"><span>MemoryMax</span><input id="s-mem" class="input input-sm w-full font-mono" bind:value={unit.memoryMax} placeholder="1G" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>LimitNOFILE</span><input class="input input-sm w-full font-mono" bind:value={unit.limitNofile} /></label>
				<label class="flex flex-col gap-1 text-sm md:col-span-2"><span>Environment (한 줄에 KEY=값, 비밀 값은 EnvironmentFile 에)</span><textarea class="textarea h-16 w-full font-mono text-xs" bind:value={envText} spellcheck="false" placeholder="SPRING_PROFILES_ACTIVE=prod"></textarea></label>
				<div class="flex flex-col gap-2 text-sm">
					<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="toggle toggle-sm" bind:checked={unit.successExit143} />SuccessExitStatus=143 (JVM)</label>
					<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="toggle toggle-sm" bind:checked={unit.hardening} />기본 보안 옵션</label>
				</div>
			</div>
			<div class="flex items-center gap-2"><span class="font-mono text-sm font-medium">{unit.name}.service</span><div class="ml-auto flex gap-2"><CopyButton text={unitR.unit} /><button class="btn btn-sm" onclick={() => saveFile(unitR.unit, `${unit.name}.service`, 'text/plain;charset=utf-8')}>다운로드</button></div></div>
			<pre id="s-out" class="output overflow-x-auto text-xs">{unitR.unit}</pre>
			{#each unitR.notes as n (n)}<div class="alert alert-info alert-soft py-2 text-sm">{n}</div>{/each}
			<div class="flex items-center gap-2"><span class="text-sm font-medium">설치</span><div class="ml-auto"><CopyButton text={unitR.commands} /></div></div>
			<pre class="output text-xs">{unitR.commands}</pre>
		{:else if tab === 'logrotate'}
			<div class="grid gap-3 md:grid-cols-3">
				<label class="flex flex-col gap-1 text-sm md:col-span-3"><span>로그 경로 (공백으로 여러 개, glob 가능)</span><input id="l-paths" class="input input-sm w-full font-mono" bind:value={lr.paths} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>주기</span><select class="select select-sm w-full" bind:value={lr.frequency}><option value="daily">daily</option><option value="weekly">weekly</option><option value="monthly">monthly</option></select></label>
				<label class="flex flex-col gap-1 text-sm"><span>보관 개수 (rotate)</span><input type="number" min="0" class="input input-sm w-full" bind:value={lr.rotate} /></label>
				<label class="flex flex-col gap-1 text-sm"><span>maxsize (넘으면 주기 전에도)</span><input class="input input-sm w-full font-mono" bind:value={lr.maxsize} placeholder="100M" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>방식</span><select id="l-method" class="select select-sm w-full" bind:value={lr.method}><option value="copytruncate">copytruncate (앱 손 안 댐)</option><option value="create">create + postrotate</option><option value="none">이름만 바꿈</option></select></label>
				<label class="flex flex-col gap-1 text-sm"><span>su (디렉터리 소유자)</span><input class="input input-sm w-full font-mono" bind:value={lr.su} placeholder="app app" /></label>
				{#if lr.method === 'create'}<label class="flex flex-col gap-1 text-sm"><span>create 모드·소유자</span><span class="flex gap-1"><input class="input input-sm w-20 font-mono" bind:value={lr.createMode} aria-label="mode" /><input class="input input-sm grow font-mono" bind:value={lr.createOwner} aria-label="owner" /></span></label>
					<label class="flex flex-col gap-1 text-sm md:col-span-3"><span>postrotate</span><textarea class="textarea h-16 w-full font-mono text-xs" bind:value={lr.postrotate} placeholder="systemctl kill -s USR1 nginx.service" spellcheck="false"></textarea></label>{/if}
				<div class="flex flex-wrap gap-4 text-sm md:col-span-3">
					<label class="flex cursor-pointer items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={lr.compress} />compress</label>
					<label class="flex cursor-pointer items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={lr.delaycompress} disabled={!lr.compress} />delaycompress</label>
					<label class="flex cursor-pointer items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={lr.dateext} />dateext</label>
					<label class="flex cursor-pointer items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={lr.missingok} />missingok</label>
					<label class="flex cursor-pointer items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={lr.notifempty} />notifempty</label>
				</div>
			</div>
			<div class="flex items-center gap-2"><span class="font-mono text-sm font-medium">/etc/logrotate.d/{lrName}</span><div class="ml-auto flex gap-2"><CopyButton text={lrR.conf} /><button class="btn btn-sm" onclick={() => saveFile(lrR.conf, lrName, 'text/plain;charset=utf-8')}>다운로드</button></div></div>
			<pre id="l-out" class="output overflow-x-auto text-xs">{lrR.conf}</pre>
			<pre class="output text-xs">sudo logrotate -d /etc/logrotate.d/{lrName}   # 미리 보기 (아무것도 바꾸지 않음)
sudo logrotate -f /etc/logrotate.d/{lrName}   # 지금 한 번 돌리기</pre>
			{#each lrR.notes as n (n)}<div class="alert alert-info alert-soft py-2 text-sm">{n}</div>{/each}
		{:else if tab === 'mem'}
			<MemTab bind:text={memText} />
		{:else if tab === 'disk'}
			<DiskTab bind:text={diskText} />
		{:else if tab === 'limits'}
			<LimitsTab bind:text={limText} />
		{:else if tab === 'vmstat'}
			<VmstatTab bind:text={vmText} />
		{:else if tab === 'top'}
			<TopTab bind:text={topText} />
		{:else if tab === 'iostat'}
			<IostatTab bind:text={ioText} />
		{:else if tab === 'sockets'}
			<SocketsTab bind:text={sockText} />
		{:else if tab === 'oom'}
			<OomTab bind:text={oomText} />
		{:else if tab === 'svc'}
			<SvcTab bind:text={svcText} />
		{:else if tab === 'lsof'}
			<LsofTab bind:text={lsofText} />
		{/if}
	</div>
</section>
