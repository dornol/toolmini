<script lang="ts">
	import { tabFromUrl, writeTabUrl } from '#lib/tab-url.js';
	import { onMount } from 'svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import { saveFile, hiddenNote } from '#lib/download.js';
	import * as S from '#lib/servertools.js';
	import * as LM from '#lib/linuxmem.js';
	import * as LD from '#lib/linuxdisk.js';
	import * as UL from '#lib/ulimit.js';
	import * as VM from '#lib/vmstat.js';
	import type { Hint } from '#lib/gclog.js';

	type Tab = 'chmod' | 'gitignore' | 'systemd' | 'logrotate' | 'mem' | 'disk' | 'limits' | 'vmstat';
	const TABS: [Tab, string][] = [
		['chmod', 'chmod 권한'],
		['gitignore', '.gitignore'],
		['systemd', 'systemd 서비스'],
		['logrotate', 'logrotate'],
		['mem', '메모리 (free)'],
		['disk', '디스크 (df)'],
		['limits', '한도 (ulimit)'],
		['vmstat', 'CPU·I/O (vmstat)']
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

	// ── 메모리 (free · /proc/meminfo) ──
	let memText = $state('');
	let memUnit = $state<LM.Unit | ''>('');
	const memR = $derived.by(() => {
		const t = memText.trim();
		if (!t) return null;
		const r = LM.isMeminfo(t) ? LM.parseMeminfo(t) : LM.isFree(t) ? LM.parseFree(t, memUnit || undefined) : null;
		return r ? { r, hints: LM.memHints(r) } : null;
	});
	const gib = (n: number | null) => (n === null ? '–' : `${(n / 1024 ** 3).toLocaleString('ko-KR', { maximumFractionDigits: 2 })} GiB`);
	const share = (n: number | null, t: number) => (n === null ? '' : `${((n / t) * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`);
	const MEM_ALERT = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info' } as const;

	// ── 디스크 (df) ──
	let diskText = $state('');
	const diskR = $derived.by(() => {
		const d = diskText.trim() ? LD.parseDf(diskText) : null;
		return d ? { d, hints: LD.dfHints(d) } : null;
	});
	const diskSize = (n: number, inodes: boolean) => (inodes ? n.toLocaleString('ko-KR') : LD.fmtBytes(n));

	// ── 한도 (ulimit -a · -aH · /proc/<pid>/limits) ──
	let limText = $state('');
	let limHardText = $state('');
	const limR = $derived.by(() => {
		const a = limText.trim() ? UL.parseLimits(limText) : null;
		if (!a) return null;
		const h = a.source === 'ulimit' && limHardText.trim() ? UL.parseLimits(limHardText, true) : null;
		const l = h ? UL.mergeHard(a, h) : a;
		return { l, hints: UL.limitHints(l), keys: (Object.keys(UL.LABEL) as UL.LimitKey[]).filter((k) => k in l.soft || k in l.hard) };
	});
	const limVal = (k: UL.LimitKey, v: number | null | undefined) => (v === undefined ? '' : UL.SIZE_KEYS.has(k) ? UL.fmtSize(v) : v === null ? 'unlimited' : v.toLocaleString('ko-KR'));

	// ── CPU·I/O (vmstat) ──
	let vmText = $state('');
	let vmCpus = $state<number | null>(null);
	const vmR = $derived.by(() => {
		const v = vmText.trim() ? VM.parseVmstat(vmText) : null;
		return v ? { v, avg: VM.average(v), n: VM.samples(v).length, hints: VM.vmstatHints(v, vmCpus && vmCpus > 0 ? vmCpus : undefined) } : null;
	});
	const VM_SHOW = ['r', 'b', 'si', 'so', 'bi', 'bo', 'in', 'cs', 'us', 'sy', 'id', 'wa', 'st'];
	const VM_LABEL: Record<string, string> = { r: 'CPU 대기·실행 (r)', b: 'I/O 대기 프로세스 (b)', si: '스왑 읽기 (si)', so: '스왑 쓰기 (so)', bi: '블록 읽기 (bi)', bo: '블록 쓰기 (bo)', in: '인터럽트 (in)', cs: '컨텍스트 전환 (cs)', us: 'user %', sy: 'system %', id: 'idle %', wa: 'I/O wait %', st: 'steal %' };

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

<!-- 메모리·디스크·한도 탭이 같이 쓰는 알림 상자 (cls: 위젯 시험이 고르는 이름) -->
{#snippet hintBox(h: Hint, cls: string)}
	<div role="note" class="alert {MEM_ALERT[h.level]} alert-soft text-sm {cls}">
		<div class="text-left"><strong class="block">{h.title}</strong><span>{h.body}</span></div>
	</div>
{/snippet}

<h1 class="page-title">서버 작은 도구</h1>
<p class="page-lead">chmod 권한 계산(8진수·기호·ls -l, 기호 식 적용은 GNU chmod 와 같은 결과), .gitignore 만들기와 "이 파일이 왜 무시되나" 검사, Spring Boot 용 systemd 서비스 유닛, logrotate 설정, free·/proc/meminfo·df·ulimit 풀이.</p>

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
			<p class="text-base-content/70 text-sm">
				<code>free -m</code> (-h·-b·-k·-w·-t, busybox 도) 이나 <code>cat /proc/meminfo</code> 를 붙여 넣으면 실제로 쓸 수 있는 메모리(available)와 캐시·스왑을 풀어 봅니다.
			</p>
			<textarea id="mem-in" class="textarea h-32 w-full font-mono text-xs" bind:value={memText} spellcheck="false" placeholder={'               total        used        free      shared  buff/cache   available\nMem:            7933        1225        2584           2        4324        6708\nSwap:           1023         148         875'}></textarea>
			{#if memText.trim() && !memR}<p class="text-base-content/70 text-sm">free 나 /proc/meminfo 출력이 아닙니다 (머리 줄 total used free … 과 Mem: 줄, 또는 MemTotal: … kB).</p>{/if}
			{#if memR}
				{const { r, hints } = $derived(memR)}
				{#if r.guessedUnit}
					<label class="flex items-center gap-2 text-sm" id="mem-unit-row">
						<span>단위</span>
						<select class="select select-sm w-auto" bind:value={memUnit} id="mem-unit">
							<option value="">짐작: {r.guessedUnit === 'B' ? '바이트 (-b)' : r.guessedUnit === 'K' ? 'KiB (옵션 없음·-k)' : r.guessedUnit === 'M' ? 'MiB (-m)' : 'GiB (-g)'}</option>
							<option value="B">바이트 (-b)</option>
							<option value="K">KiB (옵션 없음·-k)</option>
							<option value="M">MiB (-m)</option>
							<option value="G">GiB (-g)</option>
						</select>
						<span class="text-base-content/70 text-xs">숫자에 단위 글자가 없어 total 크기로 짐작했습니다</span>
					</label>
				{/if}
				<dl class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" id="mem-tiles">
					<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">전체</dt><dd class="font-semibold">{gib(r.mem.total)}</dd></div>
					<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">쓸 수 있음 (available)</dt><dd class="font-semibold">{gib(r.mem.available)} <span class="text-xs font-normal">{share(r.mem.available, r.mem.total)}</span></dd></div>
					<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">used</dt><dd class="font-semibold">{gib(r.mem.used)}</dd></div>
					<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">free (아무도 안 씀)</dt><dd class="font-semibold">{gib(r.mem.free)}</dd></div>
					<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">buff/cache (비울 수 있음)</dt><dd class="font-semibold">{gib(r.mem.buffCache)}</dd></div>
					{#if r.swap}<div class="rounded-box border-base-300 border p-2"><dt class="text-base-content/70 text-xs">스왑 사용</dt><dd class="font-semibold">{gib(r.swap.used)} / {gib(r.swap.total)}</dd></div>{/if}
				</dl>
				<p class="text-base-content/70 text-xs">used 는 procps-ng 3.3.17 부터 total − available, 그 전(과 busybox)은 total − free − buff/cache 라 같은 기계라도 free 버전마다 다르게 보입니다.</p>
				{#each hints as x (x.title)}{@render hintBox(x, 'mem-hint')}{/each}
			{/if}
		{:else if tab === 'disk'}
			<p class="text-base-content/70 text-sm"><code>df -h</code> (-hT·-i·-P·-B1·옵션 없음, busybox 도) 를 붙여 넣으면 찬 곳을 짚습니다. inode 는 <code>df -i</code>.</p>
			<textarea id="disk-in" class="textarea h-32 w-full font-mono text-xs" bind:value={diskText} spellcheck="false" placeholder={'Filesystem      Size  Used Avail Use% Mounted on\n/dev/sda1        50G   46G  1.5G  97% /\ntmpfs           3.9G     0  3.9G   0% /dev/shm'}></textarea>
			{#if diskText.trim() && !diskR}<p class="text-base-content/70 text-sm">df 출력이 아닙니다 (머리 줄 Filesystem … Mounted on 이 있어야).</p>{/if}
			{#if diskR}
				{const { d, hints } = $derived(diskR)}
				{#each hints as x (x.title)}{@render hintBox(x, 'disk-hint')}{/each}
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
		{:else if tab === 'limits'}
			<p class="text-base-content/70 text-sm">
				<code>ulimit -a</code> (bash·dash·busybox·zsh) 나 서버 프로세스의 <code>cat /proc/&lt;pid&gt;/limits</code> 를 붙여 넣으면 Java 서버에 걸리는 한도를 짚습니다. 실행 중인 프로세스의 실제 한도는 /proc 쪽이 정확합니다 (셸 한도와 systemd·Docker 가 준 한도가 다를 수 있음).
			</p>
			<div class="grid gap-3 md:grid-cols-2">
				<label class="flex flex-col gap-1 text-sm"><span>ulimit -a 또는 /proc/&lt;pid&gt;/limits</span><textarea id="lim-in" class="textarea h-40 w-full font-mono text-xs" bind:value={limText} spellcheck="false" placeholder={'open files                          (-n) 1024\nmax user processes                  (-u) 4096\n...'}></textarea></label>
				<label class="flex flex-col gap-1 text-sm"><span>ulimit -aH (하드 한도, 있으면)</span><textarea id="lim-hard" class="textarea h-40 w-full font-mono text-xs" bind:value={limHardText} spellcheck="false" disabled={limR?.l.source === 'proc'}></textarea></label>
			</div>
			{#if limText.trim() && !limR}<p class="text-base-content/70 text-sm">ulimit -a 나 /proc/&lt;pid&gt;/limits 출력이 아닙니다.</p>{/if}
			{#if limR}
				{const { l, hints, keys } = $derived(limR)}
				{#each hints as x (x.title)}{@render hintBox(x, 'lim-hint')}{/each}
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
		{:else if tab === 'vmstat'}
			<p class="text-base-content/70 text-sm">
				<code>vmstat 1 5</code> (-w · -t · -a · -S M 도) 를 붙여 넣으면 CPU 가 모자란지, 스왑·디스크를 기다리는지 짚습니다. 첫 줄은 부팅 뒤 평균이라 빼고 둘째 줄부터 평균합니다.
			</p>
			<div class="flex flex-wrap items-end gap-3">
				<label class="flex grow flex-col gap-1 text-sm"><span>vmstat 출력</span><textarea id="vm-in" class="textarea h-40 w-full font-mono text-xs" bind:value={vmText} spellcheck="false" placeholder={'procs -----------memory---------- ---swap-- -----io---- -system-- ------cpu-----\n r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st\n 1  0      0 3613628 674328 2783256    0    0    14    20    0    1  0  0 99  0  0'}></textarea></label>
				<label class="flex flex-col gap-1 text-sm"><span>CPU 수 (nproc, 있으면)</span><input id="vm-cpus" type="number" min="1" class="input input-sm w-32" bind:value={vmCpus} /></label>
			</div>
			{#if vmText.trim() && !vmR}<p class="text-base-content/70 text-sm">vmstat 출력이 아닙니다 (머리 줄 「r b swpd free …」 이 있어야 합니다).</p>{/if}
			{#if vmR}
				{const { v, avg, n, hints } = $derived(vmR)}
				{#each hints as x (x.title)}{@render hintBox(x, 'vm-hint')}{/each}
				<table class="table-sm table w-auto" id="vm-table">
					<thead><tr><th>칸</th><th class="text-right">평균</th><th class="text-right">최대</th></tr></thead>
					<tbody>
						{#each VM_SHOW as c (c)}
							<tr><td>{VM_LABEL[c]}</td><td class="text-right tabular-nums">{avg[c].toLocaleString('ko-KR', { maximumFractionDigits: 1 })}</td><td class="text-right tabular-nums">{VM.peak(v, c).toLocaleString('ko-KR')}</td></tr>
						{/each}
					</tbody>
				</table>
				<p class="text-base-content/70 text-xs" id="vm-meta">{n}줄 평균{v.times.length ? ` · ${v.times[0]} ~ ${v.times[v.times.length - 1]}` : ''} · si·so·bi·bo 는 초당 (si·so 는 KiB, bi·bo 는 블록) · CPU 는 %</p>
			{/if}
		{/if}
	</div>
</section>
