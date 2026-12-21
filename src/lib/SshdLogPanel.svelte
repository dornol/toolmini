<script lang="ts">
	// /ssh 의 "서버 로그" 탭: journalctl -u ssh · /var/log/auth.log · /var/log/secure 를 접속마다 결과·거부 이유로 읽는다
	import CopyButton from '#lib/CopyButton.svelte';
	import * as L from '#lib/sshdlog.js';
	import type { Conn, Finding } from '#lib/sshdlog.js';

	let { text = $bindable(''), onTab }: { text?: string; onTab?: (t: 'sshd' | 'log' | 'key') => void } = $props();
	let mask = $state(false);
	let connFilter = $state<'bad' | 'all'>('bad');
	let lineFilter = $state<'ssh' | 'all'>('ssh');
	let selLine = $state<number | null>(null);

	async function loadSample(id: string) {
		const { SSHD_LOG_SAMPLES } = await import('#lib/sshdlog-samples.js');
		text = SSHD_LOG_SAMPLES.find((s) => s.id === id)!.text;
		selLine = null;
	}
	const a = $derived(text.trim() && L.isSshdLog(text) ? L.analyze(text) : null);
	$effect(() => {
		void text;
		expand = 'auto';
	});
	const mk = $derived(mask && text ? L.makeMasker(text) : (s: string) => s);

	const LEVEL: Record<Finding['level'], string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info', success: 'alert-success' };
	const LEVEL_LABEL: Record<Finding['level'], string> = { error: '문제', warning: '주의', info: '참고', success: '정상' };
	const LEVEL_BADGE: Record<Finding['level'], string> = { error: 'badge-error', warning: 'badge-warning', info: 'badge-info', success: 'badge-success' };
	const LEVEL_ORDER: Finding['level'][] = ['error', 'warning', 'info', 'success'];
	let expand = $state<'auto' | 'all' | 'none'>('auto');
	const grouped = $derived(
		a
			? L.GROUPS.map((g) => {
					const items = a.findings.filter((f) => f.group === g.id);
					const count = { error: 0, warning: 0, info: 0, success: 0 };
					for (const f of items) count[f.level]++;
					return { ...g, items, count };
				}).filter((g) => g.items.length)
			: []
	);
	/** 처음 펼칠 것: 찾은 것이 적으면 전부, 많으면 문제 앞쪽 3개와 (문제가 없을 때) 주의 1개 */
	const autoOpen = $derived.by(() => {
		const fs = a?.findings ?? [];
		if (fs.length <= 4) return new Set(fs.filter((f) => f.level !== 'info'));
		const order = grouped.flatMap((g) => g.items);
		const errs = order.filter((f) => f.level === 'error').slice(0, 3);
		return new Set(errs.length ? errs : order.filter((f) => f.level === 'warning').slice(0, 1));
	});
	const RESULT: Record<Conn['result'], [string, string]> = { ok: ['성공', 'badge-success'], fail: ['실패', 'badge-error'], dropped: ['차단', 'badge-warning'], probe: ['SSH 아님·확인', 'badge-ghost'], unknown: ['모름', 'badge-ghost'] };
	const CODE: Record<L.Code, string> = {
		accepted: '로그인',
		'invalid-user': '없는 계정',
		'not-allowed': '설정으로 막힘',
		'root-refused': 'root 거부',
		'bad-perm': '권한(StrictModes)',
		expired: '계정 만료',
		locked: '잠긴 계정',
		'failed-password': '비밀번호 틀림',
		'failed-pubkey': '등록 안 된 키',
		'failed-other': '인증 실패',
		'max-tries': '시도 횟수 초과',
		negotiate: '알고리즘 불일치',
		banner: 'SSH 아님',
		'closed-noauth': '연결만 하고 끊음',
		'closed-auth': '인증 중 끊음',
		timeout: '시간 초과',
		maxstartups: 'MaxStartups',
		penalty: 'PerSourcePenalties',
		chroot: 'chroot 권한',
		'fwd-refused': '포워딩 막힘',
		'fwd-denied': 'PermitOpen',
		fatal: '오류'
	};
	const FORMAT: Record<L.Analysis['format'], string> = { iso: 'rsyslog (ISO 시각)', syslog: 'syslog·journalctl', busybox: 'busybox syslogd', raw: '머리 없음 (sshd -e·docker logs)', mixed: '여러 형식' };
	const TAB_LABEL = { sshd: '서버 sshd_config 탭에서 설정 점검', log: '연결 로그 탭에서 클라이언트 쪽 보기 (ssh -vvv)', key: '키 탭에서 authorized_keys·지문 보기' };

	const counts = $derived.by(() => {
		const c = { ok: 0, fail: 0, dropped: 0, probe: 0, unknown: 0 };
		for (const x of a?.conns ?? []) c[x.result]++;
		return c;
	});
	const shownConns = $derived(a ? a.conns.filter((c) => connFilter === 'all' || (c.result !== 'ok' && c.result !== 'probe') || c.reasons.some((r) => r.code === 'chroot' || r.code === 'fwd-refused' || r.code === 'fwd-denied')).slice(-300) : []);
	const shownLines = $derived(a ? a.lines.filter((l) => l.text.trim() && (lineFilter === 'all' || l.ssh)) : []);
	const reasonText = (c: Conn) => [...new Set(c.reasons.filter((r) => r.code !== 'accepted').map((r) => CODE[r.code] + (r.code === 'not-allowed' && r.detail ? ` (${r.detail.replace(/^because /, '')})` : r.code === 'negotiate' ? ` (${r.detail!.split('|')[0]})` : '')))].join(', ');
	function goLine(n: number) {
		selLine = n;
		if (lineFilter === 'ssh' && !a?.lines[n - 1]?.ssh) lineFilter = 'all';
		requestAnimationFrame(() => document.getElementById(`sl-${n}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
	}
	const headline = $derived.by((): { cls: string; text: string } | null => {
		if (!a) return null;
		const err = a.findings.filter((f) => f.level === 'error');
		if (a.server.some((e) => e.code === 'no-bind' || e.code === 'no-hostkey' || e.code === 'config-term' || e.code === 'unit-fail') && !a.conns.length) return { cls: 'alert-error', text: 'sshd 가 시작하지 못함' };
		if (err.length) return { cls: 'alert-error', text: `짚을 문제 ${err.length}가지 — ${err[0].title}` };
		if (a.findings.some((f) => f.level === 'warning')) return { cls: 'alert-warning', text: a.findings.find((f) => f.level === 'warning')!.title };
		return { cls: 'alert-success', text: counts.ok ? `로그인 ${counts.ok}건, 짚을 문제 없음` : '짚을 문제 없음' };
	});
</script>

<style>
	.finding > summary {
		list-style: none;
	}
	.finding > summary::-webkit-details-marker {
		display: none;
	}
	.finding:not([open]) > summary {
		border-radius: var(--radius-box);
	}
	.finding[open] > summary {
		border-bottom-left-radius: 0;
		border-bottom-right-radius: 0;
	}
</style>

<section class="panel rounded-tl-none" aria-labelledby="slog-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="slog-h" class="font-semibold">sshd 서버 로그</h2>
			<div class="ml-auto flex flex-wrap gap-1.5">
				{#each [['day', '하루치 (Debian 13)'], ['secure', 'Rocky /var/log/secure'], ['locked', 'Alpine 잠긴 계정'], ['start', '시작 실패']] as [id, l] (id)}<button class="btn btn-xs btn-soft" onclick={() => loadSample(id)}>예시: {l}</button>{/each}
			</div>
		</div>
		<textarea wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={text} spellcheck="false" aria-label="sshd 로그" placeholder={'Dec 20 01:30:06 srv01 sshd[812]: Authentication refused: bad ownership or modes for directory /home/deploy\nDec 20 01:30:06 srv01 sshd[812]: Connection closed by authenticating user deploy 203.0.113.7 port 50122 [preauth]'}></textarea>
		<div class="flex flex-wrap items-center gap-3">
			<label class="label cursor-pointer gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={mask} />주소·계정·호스트·지문 가리기</label>
			{#if mask && text}<CopyButton text={mk(text)} label="가린 로그 복사" />{/if}
		</div>
		<details class="text-base-content/70 text-xs" open={!text.trim()}>
			<summary class="cursor-pointer">로그 얻는 법</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p><strong>systemd</strong>: <code>sudo journalctl -u ssh --since "1 hour ago" --no-pager</code> (RHEL·Rocky·Fedora·Arch 는 <code>-u sshd</code>). 서비스가 시작하지 않을 때는 <code>sudo journalctl -u ssh -b --no-pager | tail -50</code>.</p>
				<p><strong>파일</strong>: Debian·Ubuntu <code>sudo tail -n 500 /var/log/auth.log</code>, RHEL 계열 <code>/var/log/secure</code>, Alpine <code>/var/log/messages</code>. 특정 주소만: <code>sudo grep 203.0.113.7 /var/log/auth.log</code>. 컨테이너는 <code>docker logs 컨테이너</code> (sshd -D -e).</p>
				<p>기본 LogLevel(INFO)은 <strong>거부된 키를 적지 않습니다</strong>. 키 문제를 볼 때는 sshd_config 에 <code>LogLevel VERBOSE</code> 를 넣고 다시 읽으면 거부된 키의 지문이 남습니다. 같은 접속의 클라이언트 쪽은 "연결 로그" 탭에 <code>ssh -vvv</code> 출력을 붙여 넣으세요.</p>
			</div>
		</details>
	</div>
</section>

{#if text.trim() && !a}
	<div role="alert" class="alert alert-warning alert-soft mb-4 text-sm">sshd 로그로 보이지 않습니다. <code>journalctl -u ssh</code> 나 <code>/var/log/auth.log</code> 의 sshd 줄을 붙여 넣어 주세요.</div>
{:else if a && headline}
	<section class="panel" aria-labelledby="slog-sum">
		<div class="card-body gap-3">
			<h2 id="slog-sum" class="sr-only">요약</h2>
			<div role="status" class="alert {headline.cls} alert-soft text-base font-semibold">{mk(headline.text)}</div>
			<div class="flex flex-wrap gap-2 text-xs">
				<span class="badge badge-ghost badge-sm">{FORMAT[a.format]}</span>
				{#if a.hosts.length}<span class="badge badge-ghost badge-sm font-mono">{mk(a.hosts.join(', '))}</span>{/if}
				{#if a.from}<span class="badge badge-ghost badge-sm font-mono">{a.from}{a.to && a.to !== a.from ? ` ~ ${a.to}` : ''}</span>{/if}
				{#if a.sessionProc}<span class="badge badge-ghost badge-sm" title="sshd-session 프로세스 이름">OpenSSH 9.8+</span>{/if}
				<span class="badge badge-sm">접속 {a.conns.length}</span>
				{#if counts.ok}<span class="badge badge-success badge-soft badge-sm">성공 {counts.ok}</span>{/if}
				{#if counts.fail}<span class="badge badge-error badge-soft badge-sm">실패 {counts.fail}</span>{/if}
				{#if counts.dropped}<span class="badge badge-warning badge-soft badge-sm">차단 {counts.dropped}</span>{/if}
				{#if counts.probe}<span class="badge badge-ghost badge-sm">SSH 아님·확인 {counts.probe}</span>{/if}
			</div>
		</div>
	</section>

	<section class="panel" aria-labelledby="slog-dx">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="slog-dx" class="font-semibold">진단</h2>
				{#if a.findings.length > 3}
					<div class="join ml-auto" role="group" aria-label="펼치기">
						<button class="btn btn-xs join-item {expand === 'auto' ? 'btn-active' : ''}" onclick={() => (expand = 'auto')}>중요한 것만 펼침</button>
						<button class="btn btn-xs join-item {expand === 'all' ? 'btn-active' : ''}" onclick={() => (expand = 'all')}>모두 펼침</button>
						<button class="btn btn-xs join-item {expand === 'none' ? 'btn-active' : ''}" onclick={() => (expand = 'none')}>모두 접기</button>
					</div>
				{/if}
			</div>
			{#each grouped as g (g.id)}
				<div class="flex flex-col gap-2">
					<h3 class="flex flex-wrap items-center gap-2 text-sm font-semibold">
						{g.label}
						{#each LEVEL_ORDER as lv (lv)}{#if g.count[lv]}<span class="badge badge-xs badge-soft {LEVEL_BADGE[lv]}">{LEVEL_LABEL[lv]} {g.count[lv]}</span>{/if}{/each}
					</h3>
					{#each g.items as f, i (i)}
						<details class="finding rounded-box border-base-300 border" open={expand === 'all' || (expand === 'auto' && autoOpen.has(f))}>
							<summary class="alert {LEVEL[f.level]} alert-soft cursor-pointer text-sm">
								<div class="flex w-full flex-wrap items-baseline gap-2">
									<span class="badge badge-sm">{LEVEL_LABEL[f.level]}</span>
									<strong>{mk(f.title)}</strong>
								</div>
							</summary>
							{#if f.facts.length || f.causes.length || f.checks.length || f.tab}
								<div class="grid gap-3 p-3 text-sm md:grid-cols-2">
									{#if f.facts.length}
										<div>
											<h3 class="mb-1 text-xs font-semibold">로그에서 확인됨</h3>
											<ul class="list-disc space-y-0.5 pl-5">
												{#each f.facts as x, j (j)}<li class="break-words">{mk(x)}</li>{/each}
											</ul>
											{#if f.lines.length}
												<div class="mt-1 flex flex-wrap gap-1">
													{#each [...new Set(f.lines)].slice(0, 8) as n (n)}<button class="link link-hover text-xs" onclick={() => goLine(n)}>{n}번 줄</button>{/each}
												</div>
											{/if}
										</div>
									{/if}
									{#if f.causes.length}
										<div>
											<h3 class="mb-1 text-xs font-semibold">가능한 원인 <span class="text-base-content/60 font-normal">(추정, 가능성 높은 순)</span></h3>
											<ul class="list-disc space-y-0.5 pl-5">
												{#each f.causes as x, j (j)}<li>{mk(x)}</li>{/each}
											</ul>
										</div>
									{/if}
									{#if f.tab && onTab}
										<div class="md:col-span-2"><button class="btn btn-xs btn-soft" onclick={() => onTab!(f.tab!)}>{TAB_LABEL[f.tab]}</button></div>
									{/if}
									{#if f.checks.length}
										<div class="md:col-span-2">
											<h3 class="mb-1 text-xs font-semibold">확인해 볼 것</h3>
											<ul class="space-y-1.5">
												{#each f.checks as c, j (j)}
													<li>
														<div class="text-base-content/70 text-xs">{c.label}</div>
														<div class="flex items-start gap-2">
															<code class="bg-base-200 rounded-box min-w-0 flex-1 px-2 py-1 text-xs break-all whitespace-pre-wrap">{mk(c.cmd)}</code>
															<CopyButton text={mk(c.cmd)} />
														</div>
													</li>
												{/each}
											</ul>
										</div>
									{/if}
								</div>
							{/if}
						</details>
					{/each}
				</div>
			{:else}
				<p class="text-base-content/70 text-sm">짚을 것이 없습니다.</p>
			{/each}
		</div>
	</section>

	{#if a.conns.length}
		<section class="panel" aria-labelledby="slog-conn">
			<div class="card-body gap-2">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="slog-conn" class="font-semibold">접속</h2>
					<div class="join ml-auto" role="group" aria-label="접속 거르기">
						<button class="btn btn-xs join-item {connFilter === 'bad' ? 'btn-active' : ''}" onclick={() => (connFilter = 'bad')}>문제 있는 것</button>
						<button class="btn btn-xs join-item {connFilter === 'all' ? 'btn-active' : ''}" onclick={() => (connFilter = 'all')}>모두 ({a.conns.length})</button>
					</div>
				</div>
				<div class="max-h-[28rem] overflow-auto">
					<table class="table-sm table-pin-rows table">
						<thead><tr><th>시각</th><th>주소</th><th>계정</th><th>결과</th><th>이유</th><th></th></tr></thead>
						<tbody>
							{#each shownConns as c (c.id)}
								<tr>
									<td class="font-mono text-xs whitespace-nowrap">{c.time ?? ''}</td>
									<td class="font-mono text-xs">{c.ip ? mk(c.ip) : '?'}</td>
									<td class="font-mono text-xs">{c.user ? mk(c.user) : ''}{#if c.invalid}<span class="text-base-content/60 font-sans"> (거부된 계정)</span>{/if}</td>
									<td><span class="badge badge-sm badge-soft {RESULT[c.result][1]}">{RESULT[c.result][0]}</span>{#if c.method}<span class="text-base-content/60 ml-1 text-xs">{c.method}</span>{/if}</td>
									<td class="text-xs">{reasonText(c)}</td>
									<td>{#if c.lines.length}<button class="link link-hover text-xs whitespace-nowrap" onclick={() => goLine(c.lines[0])}>{c.lines[0]}번 줄</button>{/if}</td>
								</tr>
							{:else}
								<tr><td colspan="6" class="text-base-content/60 text-sm">문제 있는 접속이 없습니다.</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	{/if}

	{#if a.ips.length > 1}
		<section class="panel" aria-labelledby="slog-ip">
			<div class="card-body gap-2">
				<h2 id="slog-ip" class="font-semibold">주소별</h2>
				<div class="max-h-[20rem] overflow-auto">
					<table class="table-sm table-pin-rows table">
						<thead><tr><th>주소</th><th>접속</th><th>성공</th><th>실패</th><th>차단</th><th>계정</th><th></th></tr></thead>
						<tbody>
							{#each a.ips.slice(0, 50) as s (s.ip)}
								<tr>
									<td class="font-mono text-xs">{mk(s.ip)}</td>
									<td class="tabular-nums">{s.conns}</td>
									<td class="tabular-nums {s.ok ? 'text-success' : ''}">{s.ok}</td>
									<td class="tabular-nums {s.fail ? 'text-error' : ''}">{s.fail}</td>
									<td class="tabular-nums">{s.dropped}</td>
									<td class="font-mono text-xs break-all">{mk(s.users.slice(0, 8).join(', '))}{s.users.length > 8 ? ` 외 ${s.users.length - 8}` : ''}</td>
									<td>{#if s.attacker}<span class="badge badge-warning badge-soft badge-sm">무차별 대입{s.ok ? '·성공 있음' : ''}</span>{/if}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	{/if}

	<section class="panel" aria-labelledby="slog-raw">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="slog-raw" class="font-semibold">전체 로그</h2>
				<div class="join ml-auto" role="group" aria-label="줄 거르기">
					<button class="btn btn-xs join-item {lineFilter === 'ssh' ? 'btn-active' : ''}" onclick={() => (lineFilter = 'ssh')}>sshd 줄만</button>
					<button class="btn btn-xs join-item {lineFilter === 'all' ? 'btn-active' : ''}" onclick={() => (lineFilter = 'all')}>모두 ({a.lines.length})</button>
				</div>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 로그는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="bg-base-200 rounded-box max-h-[32rem] overflow-auto p-2 font-mono text-xs" tabindex="0" role="region" aria-label="전체 로그">
				{#each shownLines as l (l.n)}
					<div id="sl-{l.n}" class="flex gap-2 {selLine === l.n ? 'bg-warning/25' : ''} {l.noise || !l.ssh ? 'text-base-content/60' : ''}">
						<span class="text-base-content/70 w-10 shrink-0 text-right tabular-nums select-none">{l.n}</span>
						<span class="min-w-0 break-all whitespace-pre-wrap">{mk(l.text)}</span>
					</div>
				{/each}
			</div>
		</div>
	</section>
{/if}
