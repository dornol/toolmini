<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as T from '#lib/tlslog.js';
	import * as X from '#lib/x509.js';
	import type { Analysis, StageId, Status, Finding, ChainCert } from '#lib/tlslog.js';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import CirclePause from '@lucide/svelte/icons/circle-pause';
	import CircleDashed from '@lucide/svelte/icons/circle-dashed';
	import CircleAlert from '@lucide/svelte/icons/circle-exclamation-point';
	import CircleMinus from '@lucide/svelte/icons/circle-minus';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';

	let text = $state('');
	let mask = $state(false);
	let runIdx = $state(0);
	let logFilter = $state<'key' | 'short' | 'all'>('short');
	let selLine = $state<number | null>(null);

	const SAMPLE_BUTTONS: [string, string][] = [
		['OK', '성공'],
		['NOCHAIN', '중간 인증서 누락'],
		['EXPIRED', '만료 (curl)'],
		['MISMATCH', '이름 불일치'],
		['PLAIN', 'TLS 아닌 포트'],
		['VERSION', '버전 불일치'],
		['MTLS', '클라이언트 인증서']
	];
	async function loadSample(id: string) {
		const { SAMPLES } = await import('#lib/tlslog-samples.js');
		text = SAMPLES.find((s) => s.id === id)!.text;
		runIdx = 0;
		selLine = null;
	}

	const runs = $derived(text.trim() ? T.splitRuns(text) : []);
	const run = $derived(runs[Math.min(runIdx, runs.length - 1)] ?? '');
	const a = $derived.by((): Analysis | null => {
		if (!run) return null;
		const r = T.analyze(run);
		return r.lines.some((l) => l.key) ? r : null;
	});
	const mk = $derived(mask && text ? T.makeMasker(text) : (s: string) => s);

	const STATUS: Record<Status, { label: string; cls: string }> = {
		ok: { label: '통과', cls: 'text-success' },
		fail: { label: '실패', cls: 'text-error' },
		warn: { label: '주의', cls: 'text-warning' },
		skipped: { label: '해당 없음·확인 안 함', cls: 'text-base-content/60' },
		stopped: { label: '로그 끝남', cls: 'text-warning' },
		unreached: { label: '도달 못함', cls: 'text-base-content/60' }
	};
	const LEVEL: Record<Finding['level'], string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info', success: 'alert-success' };
	const LEVEL_LABEL: Record<Finding['level'], string> = { error: '문제', warning: '주의', info: '참고', success: '정상' };
	const stageLabel = (id: StageId) => T.STAGES.find((s) => s.id === id)!.label;

	function headline(r: Analysis): { cls: string; text: string } {
		if (r.outcome === 'success') return { cls: 'alert-success', text: 'TLS 연결 성공' };
		if (r.outcome === 'fail' && r.where) return { cls: 'alert-error', text: `${stageLabel(r.where)} 단계에서 실패` };
		if (r.outcome === 'warn' && r.where) return { cls: 'alert-warning', text: `연결은 됐지만 ${stageLabel(r.where)}에 문제가 있음` };
		if (r.where) return { cls: 'alert-warning', text: `${stageLabel(r.where)} 단계에서 로그가 끝남 (결과 없음)` };
		return { cls: 'alert-warning', text: '결과 줄이 없습니다' };
	}
	const linesOf = (id: StageId) => (a ? a.lines.filter((l) => l.stage === id) : []);
	function goLine(n: number) {
		selLine = n;
		const l = a?.lines[n - 1];
		if (logFilter !== 'all' && l && !l.key && !l.stage) logFilter = 'all';
		requestAnimationFrame(() => document.getElementById(`tl-${n}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
	}
	// PEM 본문·세션 티켓 덤프는 '줄임'에서 숨긴다
	const shownLines = $derived.by(() => {
		if (!a) return [];
		if (logFilter === 'all') return a.lines;
		let inPem = false;
		return a.lines.filter((l) => {
			if (/^-----BEGIN /.test(l.text)) { inPem = true; return true; }
			if (/^-----END /.test(l.text)) { inPem = false; return true; }
			if (inPem) return false;
			if (/^\s{4}[0-9a-f]{4} - /.test(l.text) || /^[{}] \[\d+ bytes data\]$/.test(l.text)) return false;
			return logFilter === 'key' ? l.key || (!!l.stage && !/^\s/.test(l.text)) : true;
		});
	});

	const cn = (dn?: string) => (dn ? (/CN ?= ?([^,;/]+)/.exec(dn)?.[1]?.trim() ?? dn) : '');
	const fmtD = (d?: Date) => (d ? d.toISOString().slice(0, 10) : '?');
	function certState(c: ChainCert, r: Analysis): { cls: string; note: string } | null {
		const na = c.cert?.notAfter ?? c.notAfter;
		const nb = c.cert?.notBefore ?? c.notBefore;
		if (na && +na < +r.refTime) return { cls: 'text-error', note: '만료됨' };
		if (nb && +nb > +r.refTime) return { cls: 'text-error', note: '아직 유효하지 않음' };
		if (na) {
			const d = Math.floor((+na - +r.refTime) / 86400000);
			return { cls: d < 30 ? 'text-warning' : 'text-base-content/70', note: `${d}일 남음` };
		}
		return null;
	}
	/** 서버가 보낸 체인 위쪽: 무엇이 신뢰의 시작인가 */
	function anchor(r: Analysis): { label: string; cls: string; dashed?: boolean } {
		const top = [...r.chain].filter((c) => c.subject).sort((x, y) => y.depth - x.depth)[0];
		const v = r.verifyCode;
		if (!top) return { label: '', cls: '' };
		const selfTop = top.issuer && top.subject === top.issuer;
		if (r.chain.filter((c) => c.subject).length === 1 && r.format !== 'curl' && !selfTop && (v === 20 || v === 21 || v === 2)) return { label: `서버가 보내지 않은 중간 인증서: ${cn(top.issuer)}`, cls: 'border-error text-error', dashed: true };
		if (v === 18 || v === 19) return { label: selfTop ? '자체 서명 — 신뢰 저장소에 없음' : `신뢰하지 않는 루트: ${cn(top.issuer)}`, cls: 'border-error text-error', dashed: true };
		if (v === 20) return { label: `신뢰 저장소에 없는 루트: ${cn(top.issuer)}`, cls: 'border-error text-error', dashed: true };
		if (selfTop) return { label: '서버가 루트까지 보냄', cls: 'border-base-300 text-base-content/70' };
		if (r.stages[3].status === 'ok' || r.stages[3].status === 'warn' || v === 0) return { label: `신뢰 저장소의 루트: ${cn(top.issuer)}${r.command?.caFile ? ` (${r.command.caFile})` : ''}`, cls: 'border-success text-success', dashed: true };
		return { label: `발급자: ${cn(top.issuer)}`, cls: 'border-base-300 text-base-content/70', dashed: true };
	}

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('tls', (h) => {
		text = h.text;
	});
</script>

<h1 class="page-title">TLS 핸드셰이크 분석</h1>
<p class="page-lead">
	<code>openssl s_client</code> 나 <code>curl -v</code> 출력을 붙여 넣으면 TCP 연결 → 버전·암호 협상 → 서버 인증서 → 체인 신뢰·유효기간 → 호스트 이름 → 클라이언트 인증서 → 응용 계층 순서로 어디서 막혔는지 보여 줍니다. 로그에서 <strong>확인한 사실</strong>과 <strong>추정한 원인</strong>을 나눠 적고, <code>-showcerts</code> 로 인증서가 들어 있으면 직접 해석해 도구가 확인하지 않은 것(s_client 의 호스트 이름 등)도 짚습니다. 로그는 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">s_client · curl 출력</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				{#each SAMPLE_BUTTONS as [id, label] (id)}
					<button class="btn btn-xs btn-soft" onclick={() => loadSample(id)}>예시: {label}</button>
				{/each}
			</div>
		</div>
		<textarea wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={text} oninput={() => { runIdx = 0; selLine = null; }} spellcheck="false" aria-label="s_client 또는 curl 출력" placeholder={'$ openssl s_client -connect example.com:443 -servername example.com -showcerts </dev/null\nCONNECTED(00000003)\ndepth=2 ...\n\n또는\n\n$ curl -v https://example.com/\n* Connected to example.com ...'}></textarea>
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<label class="flex cursor-pointer items-center gap-2 text-sm">
				<input type="checkbox" class="toggle toggle-sm" bind:checked={mask} />
				호스트·IP·인증서 이름 가리기
			</label>
			{#if mask && text}<CopyButton text={mk(text)} label="가린 로그 복사" />{/if}
		</div>
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">출력 얻는 법</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p><code>openssl s_client -connect host:443 -servername host -showcerts &lt;/dev/null 2&gt;&amp;1</code> — <code>-showcerts</code> 를 붙이면 서버가 보낸 인증서를 모두 해석합니다. 사설 CA 면 <code>-CAfile ca.pem</code>, 이름까지 확인하려면 <code>-verify_hostname host</code>.</p>
				<p><code>curl -v https://host/ 2&gt;&amp;1</code> — 리눅스(OpenSSL)·macOS 의 curl 출력을 읽습니다.</p>
				<p>OpenSSL 1.1.1 · 3.x, <code>-brief</code> 출력도 읽습니다. Java(<code>-Djavax.net.debug</code>)·브라우저 오류 화면은 지원하지 않습니다.</p>
			</div>
		</details>
	</div>
</section>

{#if text.trim() && !a}
	<div role="alert" class="alert alert-warning alert-soft mb-4 text-sm">openssl s_client 나 curl -v 출력으로 보이지 않습니다.</div>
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
				<span class="badge badge-neutral badge-sm">{a.format === 'curl' ? 'curl -v' : a.format === 's_client-brief' ? 's_client -brief' : 'openssl s_client'}</span>
				{#if a.protocol}<span class="badge badge-sm badge-soft {/^TLSv1\.[23]$/.test(a.protocol) ? 'badge-success' : 'badge-warning'}">{a.protocol}</span>{/if}
				{#if a.cipher}<span class="badge badge-ghost badge-sm font-mono">{a.cipher}</span>{/if}
				{#if a.group}<span class="badge badge-ghost badge-sm font-mono">{a.group}</span>{/if}
				{#if a.alpn}<span class="badge badge-ghost badge-sm">ALPN {a.alpn}</span>{/if}
				{#if a.sni !== undefined || a.command?.noSni}<span class="badge badge-ghost badge-sm">SNI {a.command?.noSni ? '없음' : mk(a.sni ?? '')}</span>{/if}
			</div>
		</div>
	</section>

	<div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
		<!-- 단계 -->
		<section class="panel" aria-labelledby="flow-h">
			<div class="card-body gap-3">
				<h2 id="flow-h" class="font-semibold">연결 단계</h2>
				<ol class="stage-list">
					{#each a.stages as s, si (s.id)}
						{const st = $derived(STATUS[s.status])}
						{const ls = $derived(linesOf(s.id))}
						{const hot = $derived(s.status === 'fail' || s.status === 'stopped' || s.status === 'warn')}
						<li class={['stage', { last: si === a.stages.length - 1 }]}>
							<span class="stage-dot bg-base-100 {st.cls}" aria-hidden="true">
								{#if s.status === 'ok'}<CircleCheck size={20} />{:else if s.status === 'fail'}<CircleX size={20} />{:else if s.status === 'warn'}<CircleAlert size={20} />{:else if s.status === 'stopped'}<CirclePause size={20} />{:else if s.status === 'skipped'}<CircleMinus size={20} />{:else}<CircleDashed size={20} />{/if}
							</span>
							<div class="min-w-0 flex-1 pb-3">
								<div class="flex flex-wrap items-baseline gap-x-2">
									<span class="font-medium {s.status === 'unreached' ? 'text-base-content/60' : ''}">{stageLabel(s.id)}</span>
									<span class="text-xs {st.cls}">{st.label}</span>
									{#if s.inferred}<span class="badge badge-ghost badge-xs" title="이 단계 줄은 로그에 없지만 다음 단계에 도달했으므로 통과로 봄">추정</span>{/if}
								</div>
								{#if s.summary}<div class="text-base-content/80 font-mono text-xs break-all">{mk(s.summary)}</div>{/if}
								{#if ls.length}
									<details class="mt-1 text-xs" open={hot && s.status !== 'warn'}>
										<summary class="text-base-content/70 cursor-pointer">원본 로그 {ls.length}줄</summary>
										<div class="bg-base-200 rounded-box mt-1 max-h-60 overflow-auto p-2 font-mono">
											{#each ls as l (l.n)}
												<button class="log-row {l.key ? 'font-semibold' : 'text-base-content/70'} {l.n === a.fail?.line ? 'text-error' : ''}" onclick={() => goLine(l.n)} title="전체 로그에서 보기">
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
		</section>

		<!-- 인증서 체인 -->
		<section class="panel" aria-labelledby="chain-h">
			<div class="card-body gap-2">
				<h2 id="chain-h" class="font-semibold">서버 인증서 체인</h2>
				{#if a.chain.length && a.chain.some((c) => c.subject)}
					{const an = $derived(anchor(a))}
					{const sorted = $derived([...a.chain].filter((c) => c.subject).sort((x, y) => y.depth - x.depth))}
					<p class="text-base-content/70 text-xs">위가 신뢰의 시작(루트), 아래가 서버 인증서. {a.format === 'curl' ? 'curl 은 서버 인증서만 보여 줍니다.' : a.pem ? '' : '-showcerts 를 붙이면 SAN·키까지 봅니다.'}</p>
					{#if an.label}
						<div class="rounded-box border-2 p-2 text-xs {an.cls} {an.dashed ? 'border-dashed' : ''}">{mk(an.label)}</div>
						<div class="text-base-content/60 flex justify-center" aria-hidden="true"><ArrowUp size={16} /></div>
					{/if}
					{#each sorted as c, i (c.depth)}
						{const cs = $derived(certState(c, a))}
						{const san = $derived(c.cert ? X.sanNames(c.cert).map((n) => n.value) : [])}
						<div class="rounded-box border-base-300 border p-2 text-xs {c.depth === 0 ? 'border-primary' : ''}">
							<div class="flex flex-wrap items-baseline gap-x-2">
								<span class="badge badge-xs {c.depth === 0 ? 'badge-primary' : 'badge-ghost'}">{c.depth === 0 ? '서버' : `중간 ${c.depth}`}</span>
								<span class="font-semibold break-all">{mk(cn(c.subject))}</span>
								{#if cs}<span class={cs.cls}>{cs.note}</span>{/if}
							</div>
							<dl class="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
								<dt class="text-base-content/60">주체</dt><dd class="font-mono break-all">{mk(c.subject)}</dd>
								{#if c.issuer}<dt class="text-base-content/60">발급자</dt><dd class="font-mono break-all">{mk(c.issuer)}</dd>{/if}
								{#if c.cert || c.notAfter}<dt class="text-base-content/60">기간</dt><dd class="tabular-nums">{fmtD(c.cert?.notBefore ?? c.notBefore)} ~ {fmtD(c.cert?.notAfter ?? c.notAfter)}</dd>{/if}
								{#if san.length}<dt class="text-base-content/60">SAN</dt><dd class="font-mono break-all">{mk(san.join(', '))}</dd>{/if}
								{#if c.key || c.cert}<dt class="text-base-content/60">키·서명</dt><dd class="font-mono break-all">{c.cert ? `${c.cert.publicKey.algorithm}${c.cert.publicKey.bits ? ' ' + c.cert.publicKey.bits + '비트' : ''}${c.cert.publicKey.curve ? ' ' + c.cert.publicKey.curve : ''} · ${c.cert.sigAlg.name}` : `${c.key ?? ''}${c.sigalg ? ' · ' + c.sigalg : ''}`}</dd>{/if}
							</dl>
						</div>
						{#if i < sorted.length - 1}<div class="text-base-content/60 flex justify-center" aria-hidden="true"><ArrowUp size={16} /></div>{/if}
					{/each}
				{:else}
					<p class="text-base-content/60 text-sm">서버 인증서를 받지 못했습니다{a.stages[2].status === 'unreached' ? ' (그 전 단계에서 멈춤)' : ''}.</p>
				{/if}
			</div>
		</section>
	</div>

	<!-- 진단 -->
	<section class="panel mt-4" aria-labelledby="dx-h">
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
					{#if f.facts.length || f.causes.length || f.checks.length}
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
					{/if}
				</div>
			{:else}
				<p class="text-base-content/70 text-sm">짚을 것이 없습니다.</p>
			{/each}
		</div>
	</section>

	<!-- 전체 로그 -->
	<section class="panel" aria-labelledby="log-h">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="log-h" class="font-semibold">전체 로그</h2>
				<div class="join ml-auto" role="group" aria-label="줄 거르기">
					<button class="btn btn-xs join-item {logFilter === 'key' ? 'btn-active' : ''}" onclick={() => (logFilter = 'key')}>판정에 쓴 줄</button>
					<button class="btn btn-xs join-item {logFilter === 'short' ? 'btn-active' : ''}" onclick={() => (logFilter = 'short')}>PEM·덤프 접기</button>
					<button class="btn btn-xs join-item {logFilter === 'all' ? 'btn-active' : ''}" onclick={() => (logFilter = 'all')}>모두 ({a.lines.length})</button>
				</div>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 로그는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="bg-base-200 rounded-box max-h-[32rem] overflow-auto p-2 font-mono text-xs" tabindex="0" role="region" aria-label="전체 로그">
				{#each shownLines as l (l.n)}
					<div id="tl-{l.n}" class="log-line {selLine === l.n ? 'bg-warning/25' : ''} {l.key ? 'font-semibold' : ''} {l.n === a.fail?.line ? 'text-error' : ''}">
						<span class="text-base-content/70 w-10 shrink-0 text-right tabular-nums select-none">{l.n}</span>
						<span class="text-base-content/60 w-24 shrink-0 truncate select-none" title={l.stage ? stageLabel(l.stage) : ''}>{l.stage ? stageLabel(l.stage) : ''}</span>
						<span class="min-w-0 break-all whitespace-pre-wrap">{mk(l.text)}</span>
					</div>
				{/each}
			</div>
		</div>
	</section>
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
