<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as S from '#lib/sshlog.js';
	import type { Analysis, Hop, StageId, Status, Finding } from '#lib/sshlog.js';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import CirclePause from '@lucide/svelte/icons/circle-pause';
	import CircleDashed from '@lucide/svelte/icons/circle-dashed';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import SshKeyPanel from '#lib/SshKeyPanel.svelte';
	import SshConfigPanel from '#lib/SshConfigPanel.svelte';
	import SshTunnelPanel from '#lib/SshTunnelPanel.svelte';
	import SshdConfigPanel from '#lib/SshdConfigPanel.svelte';
	import SshdLogPanel from '#lib/SshdLogPanel.svelte';

	let tab = $state<'log' | 'slog' | 'key' | 'config' | 'tunnel' | 'sshd'>('log');

	urlTab(['log', 'slog', 'key', 'config', 'tunnel', 'sshd'], () => tab, (t) => (tab = t));
	let keyText = $state('');
	let cfgText = $state('');
	let tunText = $state('');
	let sshdText = $state('');
	let slogText = $state('');

	let text = $state('');
	let mask = $state(false);
	let runIdx = $state(0);
	let logFilter = $state<'key' | 'no3' | 'all'>('no3');
	let selLine = $state<number | null>(null);

	const SAMPLE_BUTTONS: [string, string][] = [
		['OK', '성공'],
		['STOPPED', '연결 중 멈춤'],
		['DENIED', '키 거부'],
		['HOSTKEY', '호스트 키 바뀜'],
		['KEX', '알고리즘 불일치'],
		['TOOMANY', '시도 횟수 초과'],
		['JUMP', '점프 호스트 실패'],
		['TUN_L', '터널 목적지 거부'],
		['TUN_INUSE', '터널 포트 사용 중']
	];
	async function loadSample(id: string) {
		const { SAMPLES } = await import('#lib/sshlog-samples.js');
		text = SAMPLES.find((s) => s.id === id)!.text;
		runIdx = 0;
		selLine = null;
	}

	const runs = $derived(text.trim() ? S.splitRuns(text) : []);
	const run = $derived(runs[Math.min(runIdx, runs.length - 1)] ?? '');
	const a = $derived.by((): Analysis | null => {
		if (!run) return null;
		const r = S.analyze(run);
		const any = r.lines.some((l) => l.key) || r.clientVersion;
		return any ? r : null;
	});
	const mk = $derived(mask && text ? S.makeMasker(text) : (s: string) => s);
	/** 점프 호스트(먼저 거치는 곳)부터 목적지 순서 */
	const path = $derived(a ? [...a.hops].sort((x, y) => y.index - x.index) : []);

	const STATUS: Record<Status, { label: string; cls: string; ring: string }> = {
		ok: { label: '통과', cls: 'text-success', ring: 'border-success' },
		fail: { label: '실패', cls: 'text-error', ring: 'border-error' },
		stopped: { label: '로그 끝남', cls: 'text-warning', ring: 'border-warning' },
		unreached: { label: '도달 못함', cls: 'text-base-content/60', ring: 'border-base-300' }
	};
	const LEVEL: Record<Finding['level'], string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info', success: 'alert-success' };
	const LEVEL_LABEL: Record<Finding['level'], string> = { error: '문제', warning: '주의', info: '참고', success: '정상' };
	const stageLabel = (id: StageId) => S.STAGES.find((s) => s.id === id)!.label;
	const hopName = (h: Hop, total: number) => (h.index === 0 ? (total > 1 ? '목적지' : '서버') : total > 2 ? `점프 호스트 ${total - h.index}` : '점프 호스트');
	const hopTarget = (h: Hop) => `${h.user ? h.user + '@' : ''}${h.host ?? '(호스트 모름)'}${h.port && h.port !== 22 ? ':' + h.port : ''}`;
	const HOP_COLOR = ['border-l-primary', 'border-l-secondary', 'border-l-accent', 'border-l-info'];

	function headline(r: Analysis): { cls: string; text: string } {
		const multi = r.hops.length > 1;
		if (r.usage) return { cls: 'alert-error', text: 'ssh 가 시작하지 않음 (명령 사용법 오류)' };
		const bad = r.forwards.filter((f) => f.status === 'fail' || f.status === 'partial' || f.uses.some((u) => !u.ok));
		if (bad.length && (r.outcome === 'success' || r.hops[0].stages[6].status !== 'unreached'))
			return { cls: bad.some((f) => f.status !== 'partial') ? 'alert-error' : 'alert-warning', text: `${r.outcome === 'fail' ? '터널을 열지 못해 ssh 가 끝남' : '접속은 됐지만 터널에 문제'}: ${bad.map((f) => `-${f.kind} ${f.port}`).join(', ')}` };
		if (r.outcome === 'success') return { cls: 'alert-success', text: `접속 성공${multi ? ` (점프 호스트 ${r.hops.length - 1}개 경유)` : ''}` };
		const w = r.where;
		const who = w && multi ? `${hopName(r.hops[w.hop], r.hops.length)}의 ` : '';
		if (r.outcome === 'fail' && w) return { cls: 'alert-error', text: `${who}${stageLabel(w.stage)} 단계에서 실패` };
		if (w) return { cls: 'alert-warning', text: `${who}${stageLabel(w.stage)} 단계에서 로그가 끝남 (결과 없음)` };
		return { cls: 'alert-warning', text: '결과 줄이 없습니다' };
	}

	function linesOf(h: Hop, id: StageId) {
		if (!a) return [];
		return a.lines.filter((l) => l.hop === h.index && l.stage === id);
	}
	function goLine(n: number) {
		selLine = n;
		if (logFilter === 'key' && !a?.lines[n - 1]?.key) logFilter = 'all';
		if (logFilter === 'no3' && (a?.lines[n - 1]?.level ?? 0) >= 3) logFilter = 'all';
		requestAnimationFrame(() => document.getElementById(`ln-${n}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
	}
	const shownLines = $derived(a ? a.lines.filter((l) => (logFilter === 'all' ? true : logFilter === 'key' ? l.key || (l.level === 0 && l.text.trim()) : l.level < 3)) : []);
	const KEY_RESULT: Record<string, [string, string]> = {
		accepted: ['수락', 'badge-success'],
		rejected: ['거부', 'badge-error'],
		skipped: ['건너뜀', 'badge-warning'],
		'load-error': ['읽기 실패', 'badge-error'],
		'no-file': ['파일 없음', 'badge-ghost'],
		pending: ['보내지 않음', 'badge-ghost'],
		'not-offered': ['보내지 않음', 'badge-ghost']
	};
	const FWD_STATUS: Record<string, [string, string]> = { ok: ['열림', 'badge-success'], partial: ['일부 주소만', 'badge-warning'], fail: ['못 엶', 'badge-error'], unknown: ['로그로 모름', 'badge-ghost'] };
	const listenOf = (f: S.Fwd) => (f.kind === 'R' ? `서버 ${f.listen === 'LOCALHOST' ? 'localhost' : f.listen}:${f.port}` : `내 PC ${f.listen === 'LOCALHOST' ? 'localhost' : f.listen}:${f.port}`);
	function openTab(t: 'tunnel' | 'sshd' | 'slog') {
		if (t === 'tunnel') tunText = a?.command?.raw.replace(/^.*?((?:sudo\s+)?ssh\s)/, '$1') ?? '';
		tab = t;
		window.scrollTo({ top: 0, behavior: 'smooth' });
	}
	const KNOWN: Record<string, string> = { match: 'known_hosts 와 일치', added: '처음 접속: known_hosts 에 새로 등록', changed: 'known_hosts 와 다름', unknown: 'known_hosts 에 없음' };

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('ssh', (h) => {
		if (h.target === 'key') ((tab = 'key'), (keyText = h.text));
		else if (h.target === 'config') ((tab = 'config'), (cfgText = h.text));
		else if (h.target === 'tunnel') ((tab = 'tunnel'), (tunText = h.text));
		else if (h.target === 'sshd') ((tab = 'sshd'), (sshdText = h.text));
		else if (h.target === 'slog') ((tab = 'slog'), (slogText = h.text));
		else text = h.text;
	});
</script>

<h1 class="page-title">SSH 연결 · 서버 로그 · 키 · config · 터널 · sshd</h1>
<p class="page-lead">
	<code>ssh -vvv</code> 출력을 붙여 넣으면 이름 풀기 → TCP 연결 → 버전 교환 → 키 교환 → 호스트 키 확인 → 인증 → 세션 순서로 어디까지 갔고 어디서 멈췄는지 보여 줍니다. 로그에서 <strong>확인한 사실</strong>과 그로부터 <strong>추정한 원인</strong>을 나눠 적고, 단계마다 근거가 된 원본 줄을 펼쳐 볼 수 있습니다. 점프 호스트(-J, ProxyCommand)는 호스트별로 나눠 봅니다. <strong>서버 로그</strong> 탭은 <code>journalctl -u ssh</code>·<code>/var/log/auth.log</code>·<code>/var/log/secure</code> 를 접속마다 묶어, 클라이언트에는 "Permission denied" 로만 보이는 거부 이유(권한·AllowUsers·잠긴 계정·chroot 등)와 무차별 대입 시도를 짚습니다. <strong>키</strong> 탭은 개인키·공개키·authorized_keys·known_hosts 의 형식과 지문을, <strong>config</strong> 탭은 <code>~/.ssh/config</code> 에서 호스트마다 실제로 적용되는 값을 보여 줍니다. <strong>터널</strong> 탭은 -L·-R·-D 명령·config·systemd 서비스를 만들고 연결이 어디서 기다려 어디로 가는지 그림으로 풀어 주며, <strong>sshd_config</strong> 탭은 서버 설정에서 접속마다 실제 적용되는 값(Include 조각이 본문을 이기는 경우 포함)을 짚고 강화 설정 조각을 만듭니다. 붙여 넣은 것은 브라우저 밖으로 나가지 않습니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	{#each [['log', '연결 로그 (ssh -vvv)'], ['slog', '서버 로그 (auth.log)'], ['key', '키 · authorized_keys · known_hosts'], ['config', '~/.ssh/config'], ['tunnel', '터널 (-L -R -D)'], ['sshd', '서버 sshd_config']] as [k, l] (k)}
		<button role="tab" aria-selected={tab === k} class={['tab', { 'tab-active': tab === k }]} onclick={() => (tab = k as typeof tab)}>{l}</button>
	{/each}
</div>

{#if tab === 'key'}
	<SshKeyPanel bind:text={keyText} />
{:else if tab === 'config'}
	<SshConfigPanel bind:text={cfgText} />
{:else if tab === 'tunnel'}
	<SshTunnelPanel bind:text={tunText} onSshd={() => (tab = 'sshd')} />
{:else if tab === 'sshd'}
	<SshdConfigPanel bind:text={sshdText} />
{:else if tab === 'slog'}
	<SshdLogPanel bind:text={slogText} onTab={(t) => { tab = t; window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
{:else}
<section class="panel rounded-tl-none" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">ssh 출력</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				{#each SAMPLE_BUTTONS as [id, label] (id)}
					<button class="btn btn-xs btn-soft" onclick={() => loadSample(id)}>예시: {label}</button>
				{/each}
			</div>
		</div>
		<textarea wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={text} oninput={() => { runIdx = 0; selLine = null; }} spellcheck="false" aria-label="ssh 출력" placeholder={'$ ssh -vvv user@host\nOpenSSH_9.6p1 Ubuntu-3ubuntu13.20, OpenSSL 3.0.13 30 Jan 2024\ndebug1: Reading configuration data /home/user/.ssh/config\n...'}></textarea>
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<label class="flex cursor-pointer items-center gap-2 text-sm">
				<input type="checkbox" class="toggle toggle-sm" bind:checked={mask} />
				호스트·IP·계정·지문 가리기
			</label>
			{#if mask && text}<CopyButton text={mk(text)} label="가린 로그 복사" />{/if}
		</div>
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">로그 얻는 법</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p><code>ssh -vvv user@host 2&gt;&amp;1 | tee ssh.log</code> — 리눅스·macOS·Windows(OpenSSH) 모두 같습니다. <code>-v</code>, <code>-vv</code> 도 읽지만 <code>-vvv</code> 일수록 정확합니다.</p>
				<p>멈춘 채 기다린다면 <code>-o ConnectTimeout=10</code> 을 붙이면 결과(오류)까지 나옵니다. 응답을 기다리는 중에 복사한 로그도 "어느 단계에서 끝났는지"로 판정합니다.</p>
				<p>여러 번 실행한 출력을 한꺼번에 붙여 넣으면 실행마다 나눠 볼 수 있습니다. PuTTY·plink 출력은 지원하지 않습니다.</p>
			</div>
		</details>
	</div>
</section>

{#if text.trim() && !a}
	<div role="alert" class="alert alert-warning alert-soft mb-4 text-sm">ssh 출력으로 보이지 않습니다. <code>ssh -vvv</code> 로 실행한 출력 전체를 붙여 넣어 주세요.</div>
{:else if a}
	{const hl = $derived(headline(a))}
	{#if runs.length > 1}
		<div class="mb-3 flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="실행 선택">
			<span class="text-base-content/70">실행 {runs.length}번이 들어 있습니다:</span>
			{#each runs as _, i (i)}
				<button class="btn btn-xs {i === runIdx ? 'btn-primary' : 'btn-ghost border-base-300'}" onclick={() => { runIdx = i; selLine = null; }}>{i + 1}번째</button>
			{/each}
		</div>
	{/if}

	<section class="panel" aria-labelledby="sum-h">
		<div class="card-body gap-3">
			<h2 id="sum-h" class="sr-only">요약</h2>
			<div role="status" class="alert {hl.cls} alert-soft text-base font-semibold">{hl.text}</div>
			<div class="flex flex-wrap gap-2 text-xs">
				{#if a.command}<span class="badge badge-ghost badge-sm max-w-full truncate font-mono" title={mk(a.command.raw)}>{mk(a.command.raw)}</span>{/if}
				{#if a.clientVersion}<span class="badge badge-neutral badge-sm">클라이언트 {a.clientVersion.split(/[ ,]/)[0]}</span>{/if}
				{#each path as h (h.index)}{#if h.remoteVersion}<span class="badge badge-neutral badge-soft badge-sm">{path.length > 1 ? hopName(h, path.length) + ' ' : '서버 '}{h.remoteVersion}</span>{/if}{/each}
				<span class="badge badge-sm {a.verbose >= 3 ? 'badge-success badge-soft' : a.verbose ? 'badge-ghost' : 'badge-warning badge-soft'}">{a.verbose ? `-${'v'.repeat(a.verbose)}` : '-v 없음 (정보 적음)'}</span>
			</div>
		</div>
	</section>

	<!-- 단계 흐름 -->
	<section class="panel" aria-labelledby="flow-h">
		<div class="card-body gap-3">
			<h2 id="flow-h" class="font-semibold">연결 단계</h2>
			<div class="flex flex-col gap-3 lg:flex-row lg:items-stretch">
				{#each path as h, pi (h.index)}
					{#if pi > 0}
						<div class="text-base-content/60 flex items-center justify-center gap-1 text-xs lg:flex-col" aria-hidden="true">
							<ArrowDown class="lg:hidden" size={18} /><ArrowRight class="hidden lg:block" size={18} />
							<span>{path[pi - 1].forwardTo ? '포워딩' : '거쳐서'}</span>
						</div>
					{/if}
					<div class="rounded-box border-base-300 min-w-0 flex-1 border border-l-4 p-3 {HOP_COLOR[h.index % HOP_COLOR.length]}">
						<div class="mb-2 flex flex-wrap items-baseline gap-x-2">
							<span class="font-semibold">{hopName(h, path.length)}</span>
							<span class="text-base-content/70 font-mono text-xs break-all">{mk(hopTarget(h))}</span>
						</div>
						<ol class="stage-list">
							{#each h.stages as s, si (s.id)}
								{const st = $derived(STATUS[s.status])}
								{const ls = $derived(linesOf(h, s.id))}
								{const hot = $derived(s.status === 'fail' || s.status === 'stopped')}
								<li class={['stage', { last: si === h.stages.length - 1 }]}>
									<span class="stage-dot bg-base-100 {st.cls}" aria-hidden="true">
										{#if s.status === 'ok'}<CircleCheck size={20} />{:else if s.status === 'fail'}<CircleX size={20} />{:else if s.status === 'stopped'}<CirclePause size={20} />{:else}<CircleDashed size={20} />{/if}
									</span>
									<div class="min-w-0 flex-1 pb-3">
										<div class="flex flex-wrap items-baseline gap-x-2">
											<span class="font-medium {s.status === 'unreached' ? 'text-base-content/60' : ''}">{stageLabel(s.id)}</span>
											<span class="text-xs {st.cls}">{st.label}</span>
											{#if s.inferred}<span class="badge badge-ghost badge-xs" title="이 단계 줄은 로그에 없지만, 다음 단계에 도달했으므로 통과로 봄">추정</span>{/if}
										</div>
										{#if s.summary}<div class="text-base-content/80 font-mono text-xs break-all">{mk(s.summary)}</div>{/if}
										{#if ls.length}
											<details class="mt-1 text-xs" open={hot}>
												<summary class="text-base-content/70 cursor-pointer">원본 로그 {ls.length}줄</summary>
												<div class="bg-base-200 rounded-box mt-1 max-h-60 overflow-auto p-2 font-mono">
													{#each ls as l (l.n)}
														<button class="log-row {l.key ? 'font-semibold' : 'text-base-content/70'} {hot && l.n === h.fail?.line ? 'text-error' : ''}" onclick={() => goLine(l.n)} title="전체 로그에서 보기">
															<span class="text-base-content/70 w-10 shrink-0 text-right tabular-nums">{l.n}</span>
															<span class="break-all whitespace-pre-wrap">{mk(l.text)}</span>
														</button>
													{/each}
												</div>
											</details>
										{/if}
									</div>
								</li>
							{/each}
						</ol>
					</div>
				{/each}
			</div>
		</div>
	</section>

	{#if a.forwards.length}
		<section class="panel" aria-labelledby="fwd-h">
			<div class="card-body gap-2">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="fwd-h" class="font-semibold">터널 (-L·-R·-D)</h2>
					<button class="btn btn-xs btn-soft ml-auto" onclick={() => openTab('tunnel')}>터널 탭에서 경로 그림 보기</button>
				</div>
				<div class="overflow-x-auto">
					<table class="table-sm table">
						<thead><tr><th>포워딩</th><th>기다리는 곳</th><th>목적지 (접속하는 쪽)</th><th>열기</th><th>지나간 연결</th></tr></thead>
						<tbody>
							{#each a.forwards as f, i (i)}
								{const bad = $derived(f.uses.filter((u) => !u.ok).length)}
								<tr>
									<td class="font-mono">-{f.kind} {f.port}</td>
									<td class="font-mono text-xs">{mk(listenOf(f))}{#if f.tried.length}<div class="text-base-content/60">{f.tried.join(' · ')}</div>{/if}</td>
									<td class="font-mono text-xs">{f.kind === 'D' ? '요청마다 (SOCKS)' : mk(f.dest ?? '?')} <span class="text-base-content/60 font-sans">{f.kind === 'R' ? '내 PC 가' : '서버가'}</span></td>
									<td><span class="badge badge-sm badge-soft {FWD_STATUS[f.status][1]}">{FWD_STATUS[f.status][0]}</span></td>
									<td class="text-xs">{#if f.uses.length}{f.uses.length - bad}건 성공{#if bad}, <span class="text-error">{bad}건 실패</span>{/if}{:else}<span class="text-base-content/60">없음</span>{/if}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<p class="text-base-content/60 text-xs">터널로 들어온 연결의 실패는 그 연결만 끊고 ssh 접속은 유지합니다. 그래서 연결 단계는 통과로 보입니다.</p>
			</div>
		</section>
	{/if}

	<!-- 진단 -->
	<section class="panel" aria-labelledby="dx-h">
		<div class="card-body gap-3">
			<h2 id="dx-h" class="font-semibold">진단</h2>
			{#each a.findings as f, i (i)}
				<div class="rounded-box border-base-300 border">
					<div role="note" class="alert {LEVEL[f.level]} alert-soft rounded-b-none text-sm">
						<div class="flex w-full flex-wrap items-baseline gap-2">
							<span class="badge badge-sm">{LEVEL_LABEL[f.level]}</span>
							<strong>{mk(f.title)}</strong>
							{#if f.stage}<span class="text-base-content/70 text-xs">{stageLabel(f.stage)}</span>{/if}
						</div>
					</div>
					<div class="grid gap-3 p-3 text-sm md:grid-cols-2">
						{#if f.facts.length}
							<div>
								<h3 class="mb-1 text-xs font-semibold">로그에서 확인됨</h3>
								<ul class="list-disc space-y-0.5 pl-5">
									{#each f.facts as x, j (j)}<li class="break-words">{mk(x)}</li>{/each}
								</ul>
								{#if f.lines.length}
									<div class="mt-1 flex flex-wrap gap-1">
										{#each [...new Set(f.lines)] as n (n)}<button class="link link-hover text-xs" onclick={() => goLine(n)}>{n}번 줄</button>{/each}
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
						{#if f.tab}
							<div class="md:col-span-2">
								<button class="btn btn-xs btn-soft" onclick={() => openTab(f.tab!)}>{f.tab === 'tunnel' ? '터널 탭에서 이 명령 풀어 보기' : f.tab === 'slog' ? '서버 로그 탭에서 거부 이유 보기 (auth.log·journalctl)' : '서버 sshd_config 탭에서 설정 점검'}</button>
							</div>
						{/if}
						{#if f.checks.length}
							<div class="md:col-span-2">
								<h3 class="mb-1 text-xs font-semibold">확인해 볼 것</h3>
								<ul class="space-y-1.5">
									{#each f.checks as c, j (j)}
										<li>
											<div class="text-base-content/70 text-xs">{c.label}</div>
											<div class="flex items-start gap-2">
												<code class="bg-base-200 rounded-box min-w-0 flex-1 px-2 py-1 text-xs break-all">{mk(c.cmd)}</code>
												<CopyButton text={mk(c.cmd)} />
											</div>
										</li>
									{/each}
								</ul>
							</div>
						{/if}
					</div>
				</div>
			{:else}
				<p class="text-base-content/70 text-sm">짚을 것이 없습니다.</p>
			{/each}
		</div>
	</section>

	<!-- 협상·인증 세부 -->
	{#if path.some((h) => h.kex || h.hostKey || h.keys.some((k) => k.result !== 'no-file') || h.authMethods || h.noMatch)}
		<section class="panel" aria-labelledby="det-h">
			<div class="card-body gap-4">
				<h2 id="det-h" class="font-semibold">협상·인증 세부</h2>
				{#each path as h (h.index)}
					{const keys = $derived(h.keys.filter((k) => k.result !== 'no-file'))}
					<div class="flex flex-col gap-2">
						{#if path.length > 1}<h3 class="text-sm font-semibold">{hopName(h, path.length)} <span class="text-base-content/70 font-mono text-xs font-normal">{mk(hopTarget(h))}</span></h3>{/if}
						{#if h.kex || h.hostKey}
							<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-xs">
								{#if h.kex?.algorithm}<dt class="text-base-content/70">키 교환</dt><dd class="font-mono break-all">{h.kex.algorithm}</dd>{/if}
								{#if h.kex?.hostKeyAlgorithm}<dt class="text-base-content/70">호스트 키 알고리즘</dt><dd class="font-mono break-all">{h.kex.hostKeyAlgorithm}</dd>{/if}
								{#if h.kex?.cipherCtoS}<dt class="text-base-content/70">암호</dt><dd class="font-mono break-all">{h.kex.cipherCtoS}{h.kex.cipherStoC && h.kex.cipherStoC !== h.kex.cipherCtoS ? ` / ${h.kex.cipherStoC}` : ''}</dd>{/if}
								{#if h.kex?.macCtoS}<dt class="text-base-content/70">MAC</dt><dd class="font-mono break-all">{h.kex.macCtoS === '<implicit>' ? '암호에 포함 (AEAD)' : h.kex.macCtoS}</dd>{/if}
								{#if h.hostKey}<dt class="text-base-content/70">서버 호스트 키</dt><dd class="font-mono break-all">{h.hostKey.type} {mk(h.hostKey.fp)}{#if h.hostKey.known}<span class="ml-2 font-sans {h.hostKey.known === 'changed' ? 'text-error' : h.hostKey.known === 'unknown' ? 'text-warning' : 'text-success'}">{KNOWN[h.hostKey.known]}</span>{/if}{#if h.hostKey.file}<span class="text-base-content/60 ml-2 font-sans">{mk(h.hostKey.file)}:{h.hostKey.fileLine}</span>{/if}</dd>{/if}
								{#if h.authMethods}<dt class="text-base-content/70">서버가 허용한 인증</dt><dd class="font-mono">{h.authMethods.join(', ')}</dd>{/if}
							</dl>
						{/if}
						{#if h.noMatch}
							{const k = $derived(h.noMatch.what === 'key exchange method' ? 'KEX algorithms' : h.noMatch.what === 'host key type' ? 'host key algorithms' : h.noMatch.what === 'cipher' ? 'ciphers ctos' : 'MACs ctos')}
							{const mine = $derived(h.proposals.client[k] ?? [])}
							<div class="grid gap-2 text-xs md:grid-cols-2">
								<div>
									<div class="text-base-content/70 mb-1">클라이언트 제안</div>
									{#if mine.length}<div class="flex flex-wrap gap-1">{#each mine as x (x)}<span class="badge badge-ghost badge-sm font-mono">{x}</span>{/each}</div>{:else}<p class="text-base-content/60">-vv 이상에서 보입니다</p>{/if}
								</div>
								<div>
									<div class="text-base-content/70 mb-1">서버 제안 (겹치는 것 없음)</div>
									<div class="flex flex-wrap gap-1">{#each h.noMatch.theirOffer as x (x)}<span class="badge badge-error badge-soft badge-sm font-mono">{x}</span>{/each}</div>
								</div>
							</div>
						{/if}
						{#if keys.length}
							<div class="overflow-x-auto">
								<table class="table-xs table">
									<thead><tr><th>키</th><th>형식</th><th>지문</th><th>결과</th></tr></thead>
									<tbody>
										{#each keys as k (k.path)}
											{const r = $derived(KEY_RESULT[k.result])}
											<tr>
												<td class="font-mono break-all">{mk(k.path)}</td>
												<td>{k.type ?? ''}</td>
												<td class="font-mono text-[11px] break-all">{k.fp ? mk(k.fp) : ''}</td>
												<td><span class="badge badge-sm {r[1]}">{r[0]}</span>{#if k.note}<span class="text-base-content/70 ml-1">{k.note}</span>{/if}</td>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						{/if}
					</div>
				{/each}
			</div>
		</section>
	{/if}

	<!-- 전체 로그 -->
	<section class="panel" aria-labelledby="log-h">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="log-h" class="font-semibold">전체 로그</h2>
				<div class="join ml-auto" role="group" aria-label="줄 거르기">
					<button class="btn btn-xs join-item {logFilter === 'key' ? 'btn-active' : ''}" onclick={() => (logFilter = 'key')}>판정에 쓴 줄</button>
					<button class="btn btn-xs join-item {logFilter === 'no3' ? 'btn-active' : ''}" onclick={() => (logFilter = 'no3')}>debug3 숨김</button>
					<button class="btn btn-xs join-item {logFilter === 'all' ? 'btn-active' : ''}" onclick={() => (logFilter = 'all')}>모두 ({a.lines.length})</button>
				</div>
			</div>
			{#if path.length > 1}
				<p class="text-base-content/70 flex flex-wrap gap-3 text-xs">
					{#each path as h (h.index)}<span class="border-l-4 pl-1 {HOP_COLOR[h.index % HOP_COLOR.length]}">{hopName(h, path.length)}</span>{/each}
				</p>
			{/if}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 로그는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="bg-base-200 rounded-box max-h-[32rem] overflow-auto p-2 font-mono text-xs" tabindex="0" role="region" aria-label="전체 로그">
				{#each shownLines as l (l.n)}
					<div id="ln-{l.n}" class="log-line border-l-4 pl-1 {path.length > 1 ? HOP_COLOR[l.hop % HOP_COLOR.length] : 'border-l-transparent'} {selLine === l.n ? 'bg-warning/25' : ''} {l.key ? 'font-semibold' : l.level >= 2 ? 'text-base-content/60' : ''}">
						<span class="text-base-content/70 w-10 shrink-0 text-right tabular-nums select-none">{l.n}</span>
						<span class="text-base-content/60 w-20 shrink-0 truncate select-none" title={l.stage ? stageLabel(l.stage) : ''}>{l.stage ? stageLabel(l.stage) : ''}</span>
						<span class="min-w-0 break-all whitespace-pre-wrap">{mk(l.text)}</span>
					</div>
				{/each}
			</div>
		</div>
	</section>
{/if}

{/if}

<style>
	.stage-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.stage {
		position: relative;
		display: flex;
		gap: 0.6rem;
	}
	/* 단계 사이 세로선 */
	.stage:not(.last)::before {
		content: '';
		position: absolute;
		left: 9.5px;
		top: 22px;
		bottom: 0;
		width: 1px;
		background: color-mix(in oklab, var(--color-base-content) 18%, transparent);
	}
	.stage-dot {
		position: relative;
		z-index: 1;
		flex-shrink: 0;
		border-radius: 9999px;
		line-height: 0;
		height: 20px;
	}
	.log-row,
	.log-line {
		display: flex;
		gap: 0.5rem;
		width: 100%;
		text-align: left;
	}
	.log-row:hover {
		background: color-mix(in oklab, var(--color-base-content) 6%, transparent);
	}
</style>
