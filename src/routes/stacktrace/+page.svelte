<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import { resolve } from '$app/paths';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as J from '#lib/jvmtrace.js';
	import type { Frame, Exc, Dump, JThread, Hint, Row } from '#lib/jvmtrace.js';
	const FORMAT_LABEL: Record<Dump['format'], string> = { jstack: 'jstack 형식', 'actuator-text': 'actuator 텍스트', 'actuator-json': 'actuator JSON', 'jcmd-text': 'jcmd Thread.dump_to_file 텍스트', 'jcmd-json': 'jcmd Thread.dump_to_file JSON' };
	import Lock from '@lucide/svelte/icons/lock';
	import Repeat from '@lucide/svelte/icons/repeat';

	const home = resolve('/');
	type Tab = 'trace' | 'dump';
	let tab = $state<Tab>('trace');
	urlTab(['trace', 'dump'], () => tab, (t) => (tab = t));

	// ── 공통 설정 ──
	let appInput = $state('');
	let fold = $state(true);

	const parsePkgs = (s: string) =>
		s
			.split(/[\s,]+/)
			.map((p) => p.trim().replace(/\.\*?$/, ''))
			.filter(Boolean);

	async function loadSample(name: 'SPRING_LOG' | 'CAUSE_CHAIN' | 'DEADLOCK_DUMP' | 'BUSY_DUMP') {
		const s = await import('#lib/jvmtrace-samples.js');
		if (name === 'SPRING_LOG' || name === 'CAUSE_CHAIN') traceText = s[name];
		else dumpText = s[name];
		selGroup = 0;
		selDump = 0;
	}

	// ── 스택트레이스 ──
	let traceText = $state('');
	let rootFirst = $state(true);
	let selGroup = $state(0);

	let traces = $derived(traceText.trim() ? J.parseTraces(traceText) : []);
	let groups = $derived(J.groupTraces(traces));
	let traceGuess = $derived(J.guessAppPackages(traces.flatMap((e) => J.causeChain(e).flatMap((c) => c.frames))));
	let traceApp = $derived(appInput.trim() ? parsePkgs(appInput) : traceGuess);
	let group = $derived(groups[Math.min(selGroup, groups.length - 1)]);
	let traceIsDump = $derived(tab === 'trace' && !!traceText.trim() && J.looksLikeThreadDump(traceText));

	/** 화면에 보일 순서: 근본 원인부터면 사슬을 뒤집는다 */
	let chainView = $derived.by(() => {
		if (!group) return [];
		const chain = J.causeChain(group.exc);
		const order = rootFirst ? [...chain].reverse() : chain;
		return order.map((e, i) => ({ e, label: label(i, chain.length), frames: rootFirst && i === 0 ? J.fullFrames(e) : e.frames }));
	});
	function label(i: number, n: number) {
		if (n === 1) return '';
		if (rootFirst) return i === 0 ? '근본 원인' : `감싼 예외 ${i}`;
		return i === 0 ? '최상위' : i === n - 1 ? '근본 원인 (Caused by)' : 'Caused by';
	}

	const firstApp = (frames: Frame[], app: string[]) => frames.find((f) => J.frameKind(f, app) === 'app');

	// ── 스레드 덤프 ──
	let dumpText = $state('');
	let selDump = $state(0);
	let stateFilter = $state<string>('');
	let threadQuery = $state('');
	let hideIdle = $state(true);
	let showLimit = $state(100);
	let showSingles = $state(false);

	let parsedDumps = $derived.by((): { dumps: Dump[]; error: string } => {
		if (!dumpText.trim()) return { dumps: [], error: '' };
		try {
			return { dumps: J.parseDumps(dumpText).filter((d) => d.threads.length), error: '' };
		} catch (e) {
			return { dumps: [], error: (e as Error).message };
		}
	});
	let dumps = $derived(parsedDumps.dumps);
	let dumpError = $derived(parsedDumps.error);
	let dump = $derived(dumps[Math.min(selDump, dumps.length - 1)]);
	let dumpGuess = $derived(dump ? J.guessAppPackages(dump.threads.flatMap((t) => t.frames)) : []);
	let dumpApp = $derived(appInput.trim() ? parsePkgs(appInput) : dumpGuess);
	let analysis = $derived.by(() => {
		if (!dump) return null;
		return {
			hints: J.dumpHints(dump),
			states: J.stateCounts(dump),
			pools: J.pools(dump),
			same: J.sameStacks(dump).slice(0, 12),
			locks: J.locks(dump).slice(0, 12),
			cycles: J.deadlocks(dump),
			compare: J.compareDumps(dumps)
		};
	});
	let multi = $derived(analysis ? analysis.pools.filter((p) => p.threads.length > 1) : []);
	let singles = $derived(analysis ? analysis.pools.length - multi.length : 0);
	let activityCounts = $derived.by(() => {
		const c: Partial<Record<J.Activity, number>> = {};
		for (const t of dump?.threads ?? []) c[t.activity] = (c[t.activity] ?? 0) + 1;
		return c;
	});
	let filtered = $derived.by(() => {
		if (!dump) return [];
		const q = threadQuery.trim().toLowerCase();
		return dump.threads.filter((t) => {
			if (stateFilter && (t.state ?? 'JVM') !== stateFilter && t.activity !== stateFilter) return false;
			if (hideIdle && !stateFilter && !q && (t.activity === 'idle' || t.activity === 'vm')) return false;
			if (q && !t.name.toLowerCase().includes(q) && !t.frames.some((f) => J.frameText(f).toLowerCase().includes(q))) return false;
			return true;
		});
	});
	let dumpIsTrace = $derived(tab === 'dump' && !!dumpText.trim() && !dumps.length && !dumpError && J.parseTraces(dumpText).length > 0);

	function showThread(name: string) {
		threadQuery = name;
		stateFilter = '';
		showLimit = 100;
		document.getElementById('thread-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
	}
	function filterBy(s: string) {
		stateFilter = stateFilter === s ? '' : s;
		threadQuery = '';
		showLimit = 100;
	}

	const STATE_BADGE: Record<string, string> = {
		RUNNABLE: 'badge-success',
		BLOCKED: 'badge-error',
		WAITING: 'badge-warning',
		TIMED_WAITING: 'badge-info',
		NEW: 'badge-ghost',
		TERMINATED: 'badge-ghost',
		JVM: 'badge-ghost'
	};
	const LOCK_LABEL: Record<J.LockLine['kind'], string> = {
		locked: '쥐고 있음',
		waitingToLock: '쥐려고 기다림',
		waitingOn: 'wait() 중 (내놓음)',
		parking: '기다리는 중',
		eliminated: '제거된 락'
	};
	const hintClass = (h: Hint) => (h.level === 'error' ? 'alert-error' : h.level === 'warning' ? 'alert-warning' : 'alert-info');
	const ms = (v?: number) => (v == null ? '' : v >= 1000 ? `${(v / 1000).toFixed(1)}s` : `${v.toFixed(v < 10 ? 2 : 0)}ms`);
	const topFrame = (t: JThread, app: string[]) => firstApp(t.frames, app) ?? t.frames[0];

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('stacktrace', (h) => {
		if (h.target === 'dump') { tab = 'dump'; dumpText = h.text; } else { tab = 'trace'; traceText = h.text; }
	});
</script>

<h1 class="page-title">스택트레이스 · 스레드 덤프</h1>
<p class="page-lead">
	Java 예외 로그를 붙여 넣으면 근본 원인부터 보여 주고 프레임워크 줄을 접습니다. jstack·jcmd·kill -3·actuator 스레드 덤프(가상 스레드 포함)에서 데드락, 락 경합, 몰린 스레드 풀을 찾습니다. 붙여 넣은 내용은 브라우저 밖으로 나가지 않습니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" aria-selected={tab === 'trace'} class={['tab', { 'tab-active': tab === 'trace' }]} onclick={() => (tab = 'trace')}>스택트레이스</button>
	<button role="tab" aria-selected={tab === 'dump'} class={['tab', { 'tab-active': tab === 'dump' }]} onclick={() => (tab = 'dump')}>스레드 덤프</button>
</div>

{#snippet lockLine(l: J.LockLine)}
	<li class="flex flex-wrap items-center gap-1 py-0.5 pl-6 {l.kind === 'waitingToLock' || (l.kind === 'parking' && l.owner) ? 'text-error' : l.kind === 'locked' ? 'text-warning' : 'text-base-content/70'}">
		<Lock class="size-3 shrink-0" aria-hidden="true" />
		<span>{LOCK_LABEL[l.kind]}</span>
		<span class="break-all">&lt;{l.addr}&gt; {l.cls ? J.shortClass(l.cls) : ''}</span>
		{#if l.owner}<span>· 소유: <button class="link" onclick={() => showThread(l.owner!)}>{l.owner}</button></span>{/if}
	</li>
{/snippet}

{#snippet frameLine(f: Frame, kind: J.FrameKind)}
	<li class="border-l-2 py-0.5 pl-2 break-all {kind === 'app' ? 'border-primary text-base-content font-semibold' : 'text-base-content/70 border-transparent'}">
		<span class="text-base-content/70 font-normal">at</span>
		{f.cls}.<span class={kind === 'app' ? 'text-primary' : ''}>{f.method}</span>({f.src})
	</li>
	{#each f.locks as l, k (k)}{@render lockLine(l)}{/each}
{/snippet}

{#snippet stack(frames: Frame[], app: string[])}
	{#if frames.length}
		<ol class="font-mono text-xs leading-relaxed">
			{#each J.rows(frames, app, fold) as r, i (i)}
				{#if r.t === 'frame'}
					{@render frameLine(r.f, r.kind)}
				{:else if r.t === 'fold'}
					<li class="py-0.5">
						<details>
							<summary class="text-base-content/70 hover:text-base-content cursor-pointer pl-2.5 font-sans">… {r.frames.length}줄 접힘 · {r.summary}</summary>
							<ol class="ml-3">
								{#each r.frames as f, k (k)}{@render frameLine(f, J.frameKind(f, app))}{/each}
							</ol>
						</details>
					</li>
				{:else}
					<li class="py-0.5">
						<details>
							<summary class="text-warning cursor-pointer pl-2.5 font-sans">
								<Repeat class="inline size-3.5 align-[-2px]" aria-hidden="true" /> {r.frames.length}줄이 {r.times}번 반복 · {J.shortClass(r.frames[0].cls)}.{r.frames[0].method}
							</summary>
							<ol class="ml-3">
								{#each r.frames as f, k (k)}{@render frameLine(f, J.frameKind(f, app))}{/each}
							</ol>
						</details>
					</li>
				{/if}
			{/each}
		</ol>
	{:else}
		<p class="text-base-content/70 text-xs">프레임 없음</p>
	{/if}
{/snippet}

{#snippet hintList(hints: Hint[])}
	{#each hints as h (h.title)}
		<div role="note" class="alert alert-soft {hintClass(h)} mb-2 items-start text-sm">
			<div>
				<p class="font-semibold">{h.title}</p>
				<p class="mt-0.5">{h.body}</p>
				{#if h.link}<a class="link mt-1 inline-block" href="{home}{h.link.slug}/">{h.link.label} 열기 →</a>{/if}
			</div>
		</div>
	{/each}
{/snippet}

{#snippet settings(guess: string[])}
	<div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
		<label class="flex max-w-full items-center gap-2">
			<span class="whitespace-nowrap">내 코드 패키지</span>
			<input class="input input-sm w-56 min-w-0 font-mono" bind:value={appInput} placeholder={guess.length ? `자동: ${guess.join(', ')}` : '예: com.acme'} spellcheck="false" autocomplete="off" />
		</label>
		<label class="flex cursor-pointer items-center gap-2">
			<input type="checkbox" class="toggle toggle-sm" bind:checked={fold} />
			라이브러리 줄 접기
		</label>
		{#if tab === 'trace'}
			<label class="flex cursor-pointer items-center gap-2">
				<input type="checkbox" class="toggle toggle-sm" bind:checked={rootFirst} />
				근본 원인부터
			</label>
		{/if}
	</div>
{/snippet}

{#if tab === 'trace'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<label class="fieldset-legend p-0" for="trace-input">예외 로그</label>
				<span class="text-base-content/70 text-xs">로그 파일 일부를 통째로 붙여도 됩니다. 같은 예외는 묶어서 셉니다.</span>
				<span class="ml-auto flex flex-wrap gap-1">
					<button class="btn btn-xs btn-ghost border-base-300 font-normal" onclick={() => loadSample('SPRING_LOG')}>예시: Spring 오류 로그</button>
					<button class="btn btn-xs btn-ghost border-base-300 font-normal" onclick={() => loadSample('CAUSE_CHAIN')}>예시: 원인 사슬</button>
				</span>
			</div>
			<BigText id="trace-input" class="textarea h-48 w-full font-mono text-xs" bind:value={traceText} oninput={() => (selGroup = 0)} spellcheck="false" placeholder={'java.lang.IllegalStateException: ...\n\tat com.acme.OrderService.pay(OrderService.java:42)\n\t...\nCaused by: java.net.SocketTimeoutException: Read timed out'} />
			{@render settings(traceGuess)}
		</div>
	</section>

	{#if traceIsDump}
		<div role="status" class="alert alert-soft alert-info mb-4 text-sm">
			<span>스레드 덤프로 보입니다.</span>
			<button class="btn btn-sm" onclick={() => { dumpText = traceText; tab = 'dump'; }}>스레드 덤프 탭에서 보기</button>
		</div>
	{:else if traceText.trim() && !groups.length}
		<div role="status" class="alert alert-soft alert-warning mb-4 text-sm">
			<span>예외를 찾지 못했습니다. <code>예외클래스: 메시지</code> 줄 아래에 <code>at …</code> 줄이 이어지는 형식이어야 합니다.</span>
		</div>
	{/if}

	{#if groups.length > 1}
		<section class="panel" aria-labelledby="groups-h">
			<div class="card-body gap-2">
				<h2 id="groups-h" class="card-title text-base">예외 {traces.length}개 · {groups.length}종류</h2>
				<ul class="flex flex-col gap-1">
					{#each groups as g, i (g.signature)}
						{const rc = $derived(J.rootCause(g.exc))}
						<li>
							<button class="rounded-field flex w-full items-start gap-2 px-2 py-1.5 text-left text-sm {i === selGroup ? 'bg-primary/10' : 'hover:bg-base-200'}" aria-pressed={i === selGroup} onclick={() => (selGroup = i)}>
								<span class="badge badge-sm {g.count > 1 ? 'badge-primary badge-soft' : 'badge-ghost'} shrink-0">×{g.count}</span>
								<span class="min-w-0">
									<span class="font-mono font-semibold">{J.shortClass(rc.type)}</span>
									<span class="text-base-content/70 ml-1 break-all">{rc.message.split('\n')[0].slice(0, 140)}</span>
									{#if rc !== g.exc}<span class="text-base-content/70 block text-xs">← {J.causeChain(g.exc).slice(0, -1).map((c) => J.shortClass(c.type)).reverse().join(' ← ')}</span>{/if}
								</span>
							</button>
						</li>
					{/each}
				</ul>
			</div>
		</section>
	{/if}

	{#if group}
		{const rc = $derived(J.rootCause(group.exc))}
		{const where = $derived(firstApp(J.fullFrames(rc), traceApp) ?? firstApp(J.causeChain(group.exc).flatMap((c) => c.frames), traceApp))}
		<section class="panel" aria-labelledby="root-h">
			<div class="card-body gap-2">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="root-h" class="text-base-content/70 text-sm font-semibold">근본 원인</h2>
					{#if group.count > 1}<span class="badge badge-sm badge-primary badge-soft">{group.count}번 남</span>{/if}
					{#if group.exc.thread}<span class="badge badge-sm badge-ghost">스레드 {group.exc.thread}</span>{/if}
					<span class="ml-auto"><CopyButton text={J.cleanTrace(group.exc, traceApp, rootFirst)} label="정리본 복사" /></span>
				</div>
				<p class="text-lg font-semibold break-all"><span class="text-base-content/70 text-sm font-normal">{rc.type.slice(0, rc.type.length - J.shortClass(rc.type).length)}</span>{J.shortClass(rc.type)}</p>
				{#if rc.message}<p class="font-mono text-sm break-all whitespace-pre-wrap">{rc.message}</p>{/if}
				{#if where}
					<p class="text-sm">내 코드에서 처음 나온 곳: <code class="text-primary font-semibold break-all">{J.shortClass(where.cls)}.{where.method}({where.src})</code></p>
				{:else if traceApp.length === 0}
					<p class="text-base-content/70 text-sm">내 코드 프레임을 찾지 못했습니다. 위에 패키지(예: com.acme)를 적으면 강조합니다.</p>
				{/if}
				{#if group.exc.logLine}<p class="text-base-content/70 font-mono text-xs break-all">{group.exc.logLine}</p>{/if}
			</div>
		</section>

		{@render hintList(J.traceHints(group.exc))}

		<section aria-labelledby="chain-h" class="mb-4">
			<h2 id="chain-h" class="section-title">{chainView.length > 1 ? `원인 사슬 ${chainView.length}단계` : '스택'}</h2>
			{#each chainView as c, i (i)}
				{@render excCard(c.e, c.label, c.frames, i)}
			{/each}
		</section>
	{/if}
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<label class="fieldset-legend p-0" for="dump-input">스레드 덤프</label>
				<span class="text-base-content/70 text-xs">jstack -l &lt;pid&gt;, jcmd &lt;pid&gt; Thread.print -l, kill -3, jcmd &lt;pid&gt; Thread.dump_to_file (가상 스레드, 텍스트·JSON), /actuator/threaddump (텍스트·JSON). 몇 초 간격으로 받은 여러 개를 이어 붙이면 비교합니다.</span>
				<span class="ml-auto flex flex-wrap gap-1">
					<button class="btn btn-xs btn-ghost border-base-300 font-normal" onclick={() => loadSample('DEADLOCK_DUMP')}>예시: 데드락</button>
					<button class="btn btn-xs btn-ghost border-base-300 font-normal" onclick={() => loadSample('BUSY_DUMP')}>예시: 요청 스레드 경합</button>
				</span>
			</div>
			<BigText id="dump-input" class="textarea h-48 w-full font-mono text-xs" bind:value={dumpText} oninput={() => { selDump = 0; stateFilter = ''; threadQuery = ''; }} spellcheck="false" placeholder={'"http-nio-8080-exec-1" #35 daemon prio=5 ... waiting for monitor entry\n   java.lang.Thread.State: BLOCKED (on object monitor)\n\tat com.acme.OrderService.pay(OrderService.java:42)\n\t- waiting to lock <0x000000071a2b3c4d> (a java.lang.Object)'} />
			{@render settings(dumpGuess)}
			{#if dumpError}<p class="text-error text-sm" role="alert">{dumpError}</p>{/if}
		</div>
	</section>

	{#if dumpIsTrace}
		<div role="status" class="alert alert-soft alert-info mb-4 text-sm">
			<span>스레드 덤프가 아니라 예외 로그로 보입니다.</span>
			<button class="btn btn-sm" onclick={() => { traceText = dumpText; tab = 'trace'; }}>스택트레이스 탭에서 보기</button>
		</div>
	{:else if dumpText.trim() && !dumps.length && !dumpError}
		<div role="status" class="alert alert-soft alert-warning mb-4 text-sm">
			<span>스레드를 찾지 못했습니다. <code>"스레드 이름" #번호 … </code> 줄과 <code>java.lang.Thread.State:</code> 줄이 있는 형식이어야 합니다.</span>
		</div>
	{/if}

	{#if dump && analysis}
		<section class="panel" aria-labelledby="dump-h">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="dump-h" class="card-title text-base">스레드 {dump.threads.length}개</h2>
					<span class="text-base-content/70 text-xs">{dump.jvm ?? ''} {dump.time ?? ''} · {FORMAT_LABEL[dump.format]}{dump.threads.some((t) => t.virtual) ? ` · 가상 스레드 ${dump.threads.filter((t) => t.virtual).length}개` : ''}</span>
					{#if dumps.length > 1}
						<div class="join ml-auto" role="group" aria-label="덤프 고르기">
							{#each dumps as d, i (i)}
								<button class="btn btn-xs join-item {i === selDump ? 'btn-neutral' : ''}" aria-pressed={i === selDump} onclick={() => (selDump = i)}>덤프 {i + 1}{d.time ? ` · ${d.time.slice(-8)}` : ''}</button>
							{/each}
						</div>
					{/if}
				</div>
				<div class="flex flex-wrap gap-1.5" role="group" aria-label="상태로 거르기">
					{#each J.STATES as s (s)}
						{#if analysis.states[s]}
							<button class="badge {STATE_BADGE[s]} badge-soft gap-1 {stateFilter === s ? 'outline-2 outline-current' : ''}" aria-pressed={stateFilter === s} onclick={() => filterBy(s)}>
								{s === 'JVM' ? 'JVM 내부' : s} <span class="font-semibold">{analysis.states[s]}</span>
							</button>
						{/if}
					{/each}
				</div>
				<div class="text-base-content/70 flex flex-wrap gap-x-3 gap-y-1 text-xs" role="group" aria-label="하는 일로 거르기">
					{#each Object.entries(J.ACTIVITY_LABEL) as [k, v] (k)}
						{#if activityCounts[k as J.Activity]}
							<button class="link-hover {stateFilter === k ? 'text-base-content font-semibold underline' : ''}" aria-pressed={stateFilter === k} onclick={() => filterBy(k)}>{v} {activityCounts[k as J.Activity]}</button>
						{/if}
					{/each}
				</div>
			</div>
		</section>

		{@render hintList(analysis.hints)}

		{#if analysis.cycles.length || dump.jvmDeadlocks.length}
			<section class="panel border-error/40" aria-labelledby="dl-h">
				<div class="card-body gap-3">
					<h2 id="dl-h" class="card-title text-error text-base">데드락</h2>
					{#each analysis.cycles as cyc, i (i)}
						<ol class="flex flex-col gap-1 text-sm">
							{#each cyc as t, k (t.name)}
								{const next = $derived(cyc[(k + 1) % cyc.length])}
								{const addr = $derived(J.waitingFor(t))}
								{const f = $derived(topFrame(t, dumpApp))}
								<li>
									<button class="link font-semibold" onclick={() => showThread(t.name)}>{t.name}</button>
									{#if f}<span class="text-base-content/70 font-mono text-xs break-all"> ({J.shortClass(f.cls)}.{f.method}:{f.line ?? '?'})</span>{/if}
									→ <span class="font-mono text-xs">&lt;{addr}&gt;</span> 을 기다림, 그 락은
									<button class="link" onclick={() => showThread(next.name)}>{next.name}</button> 가 쥠
								</li>
							{/each}
						</ol>
					{/each}
					{#each dump.jvmDeadlocks as dl, i (i)}
						<details>
							<summary class="text-base-content/70 cursor-pointer text-sm">JVM 이 보고한 내용 {dump.jvmDeadlocks.length > 1 ? i + 1 : ''}</summary>
							<pre class="output mt-2 text-xs">{dl.text}</pre>
						</details>
					{/each}
				</div>
			</section>
		{/if}

		{#if analysis.compare.length}
			{const stuck = $derived(analysis.compare.filter((c) => c.stuck))}
			{const hot = $derived(analysis.compare.filter((c) => (c.cpuDeltaMs ?? 0) > 0).sort((a, b) => (b.cpuDeltaMs ?? 0) - (a.cpuDeltaMs ?? 0)).slice(0, 8))}
			<section class="panel" aria-labelledby="cmp-h">
				<div class="card-body gap-3">
					<h2 id="cmp-h" class="card-title text-base">덤프 {dumps.length}개 비교</h2>
					<div>
						<h3 class="text-sm font-semibold">매번 같은 자리에 있는 스레드 {stuck.length}개</h3>
						<p class="text-base-content/70 mb-1 text-xs">일 없는 스레드는 뺐습니다. 덤프 사이에 스택이 그대로면 그 자리에서 멈춰 있을 가능성이 큽니다.</p>
						{#if stuck.length}
							<p class="flex flex-wrap gap-1">{#each stuck.slice(0, 40) as c (c.name)}<button class="badge badge-ghost font-mono" onclick={() => showThread(c.name)}>{c.name}</button>{/each}{#if stuck.length > 40}<span class="text-xs">외 {stuck.length - 40}개</span>{/if}</p>
						{:else}<p class="text-sm">없음</p>{/if}
					</div>
					{#if hot.length}
						<div>
							<h3 class="text-sm font-semibold">첫 덤프와 마지막 덤프 사이에 CPU 를 많이 쓴 스레드</h3>
							<table class="table table-xs mt-1 w-auto">
								<thead><tr><th>스레드</th><th class="text-right">CPU</th></tr></thead>
								<tbody>{#each hot as c (c.name)}<tr><td class="font-mono break-all"><button class="link-hover" onclick={() => showThread(c.name)}>{c.name}</button></td><td class="text-right whitespace-nowrap">{ms(c.cpuDeltaMs)}</td></tr>{/each}</tbody>
							</table>
						</div>
					{/if}
				</div>
			</section>
		{/if}

		{#if analysis.locks.length}
			<section class="panel" aria-labelledby="locks-h">
				<div class="card-body gap-2">
					<h2 id="locks-h" class="card-title text-base">기다리는 스레드가 있는 락</h2>
					<div class="overflow-x-auto">
						<table class="table table-sm">
							<thead><tr><th>락</th><th>쥔 스레드</th><th class="text-right">기다림</th></tr></thead>
							<tbody>
								{#each analysis.locks as l (l.addr)}
									{const f = $derived(l.owner ? topFrame(l.owner, dumpApp) : undefined)}
									<tr>
										<td class="min-w-36 font-mono text-xs break-all">{J.shortClass(l.cls) || '?'} <span class="text-base-content/70">&lt;{l.addr}&gt;</span></td>
										<td class="min-w-48 text-sm">
											{#if l.owner}
												<button class="link font-semibold" onclick={() => showThread(l.owner!.name)}>{l.owner.name}</button>
												<span class="badge badge-xs {STATE_BADGE[l.owner.state ?? 'JVM']} badge-soft">{l.owner.state ?? 'JVM'}</span>
												{#if f}<span class="text-base-content/70 block font-mono text-xs break-all">{J.shortClass(f.cls)}.{f.method}({f.src})</span>{/if}
											{:else}<span class="text-base-content/70">{l.ownerName ?? '덤프에 없음'}</span>{/if}
										</td>
										<td class="text-right">
											<details class="inline-block text-left">
												<summary class="cursor-pointer font-semibold">{l.waiters.length}</summary>
												<ul class="mt-1 text-xs">{#each l.waiters as w (w.name)}<li><button class="link-hover font-mono" onclick={() => showThread(w.name)}>{w.name}</button></li>{/each}</ul>
											</details>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				</div>
			</section>
		{/if}

		{#if analysis.same.length}
			<section class="panel" aria-labelledby="same-h">
				<div class="card-body gap-2">
					<h2 id="same-h" class="card-title text-base">같은 스택의 스레드</h2>
					<p class="text-base-content/70 text-xs">상태와 스택이 똑같은 스레드끼리 묶었습니다. 일하는 스레드가 한곳에 많이 몰려 있으면 그곳이 병목입니다.</p>
					<ul class="flex flex-col gap-1">
						{#each analysis.same as g (g.key)}
							{const f = $derived(firstApp(g.frames, dumpApp) ?? g.frames[0])}
							<li>
								<details class="rounded-field border-base-300 border">
									<summary class="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm">
										<span class="badge badge-sm badge-neutral">{g.threads.length}개</span>
										<span class="badge badge-sm {STATE_BADGE[g.state || 'JVM']} badge-soft">{g.state || 'JVM'}</span>
										<span class="text-base-content/70 text-xs">{J.ACTIVITY_LABEL[g.activity]}</span>
										<code class="min-w-0 text-xs break-all">{J.shortClass(f.cls)}.{f.method}({f.src})</code>
									</summary>
									<div class="border-base-300 border-t px-3 py-2">
										<p class="text-base-content/70 mb-2 text-xs break-all">{g.threads.slice(0, 30).map((t) => t.name).join(', ')}{g.threads.length > 30 ? ` 외 ${g.threads.length - 30}개` : ''}</p>
										{@render stack(g.frames, dumpApp)}
									</div>
								</details>
							</li>
						{/each}
					</ul>
				</div>
			</section>
		{/if}

		<section class="panel" aria-labelledby="pools-h">
			<div class="card-body gap-2">
				<h2 id="pools-h" class="card-title text-base">스레드 풀</h2>
				<p class="text-base-content/70 text-xs">이름의 번호를 * 로 바꿔 묶었습니다. 일하는 중 = 일 없음·JVM 내부·주기적 sleep 이 아닌 스레드.</p>
				<div class="overflow-x-auto">
					<table class="table table-sm">
						<thead><tr><th>이름</th><th class="text-right">스레드</th><th class="text-right">일하는 중</th><th>상태</th></tr></thead>
						<tbody>
							{#each (showSingles ? analysis.pools : multi).slice(0, 60) as p (p.name)}
								<tr>
									<td class="min-w-44 font-mono text-xs break-all"><button class="link-hover text-left" onclick={() => showThread(p.threads.length === 1 ? p.threads[0].name : p.name.split('*')[0])}>{p.threads.length === 1 ? p.threads[0].name : p.name}</button></td>
									<td class="text-right">{p.threads.length}</td>
									<td class="text-right {p.busy && p.busy === p.threads.length && p.threads.length >= 5 ? 'text-error font-semibold' : ''}">{p.busy}</td>
									<td class="min-w-36 text-xs">{Object.entries(p.states).map(([s, n]) => `${s === 'JVM' ? 'JVM 내부' : s} ${n}`).join(' · ')}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if singles}
					<button class="btn btn-xs self-start" aria-expanded={showSingles} onclick={() => (showSingles = !showSingles)}>{showSingles ? '여럿인 풀만 보기' : `혼자인 스레드 ${singles}개도 보기`}</button>
				{/if}
				{#if (showSingles ? analysis.pools : multi).length > 60}<p class="text-base-content/70 text-xs">스레드가 많은 60개만 보여 줍니다.</p>{/if}
			</div>
		</section>

		<section class="panel" aria-labelledby="thread-list" id="thread-list-wrap">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-center gap-3">
					<h2 id="thread-list" class="card-title scroll-mt-20 text-base">스레드 목록 <span class="text-base-content/70 text-sm font-normal">{filtered.length}개</span></h2>
					<label class="input input-sm w-full sm:w-64">
						<span class="sr-only">이름이나 스택으로 찾기</span>
						<input type="search" bind:value={threadQuery} oninput={() => (showLimit = 100)} placeholder="이름·클래스로 찾기" spellcheck="false" autocomplete="off" />
					</label>
					<label class="flex cursor-pointer items-center gap-2 text-sm">
						<input type="checkbox" class="toggle toggle-sm" bind:checked={hideIdle} />
						일 없는·JVM 내부 스레드 숨기기
					</label>
					{#if stateFilter}<button class="btn btn-xs" onclick={() => (stateFilter = '')}>거르기 풀기: {J.ACTIVITY_LABEL[stateFilter as J.Activity] ?? stateFilter}</button>{/if}
				</div>
				<ul class="flex flex-col gap-1">
					{#each filtered.slice(0, showLimit) as t (t.name + '#' + (t.id ?? '') + t.header)}
						{const f = $derived(topFrame(t, dumpApp))}
						<li>
							<details class="rounded-field border-base-300 border" open={filtered.length === 1}>
								<summary class="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm">
									<span class="font-mono font-semibold break-all">{t.name}</span>
									<span class="badge badge-sm {STATE_BADGE[t.state ?? 'JVM']} badge-soft">{t.state ?? 'JVM 내부'}{t.stateDetail ? ` · ${t.stateDetail}` : ''}</span>
									<span class="text-base-content/70 text-xs">{J.ACTIVITY_LABEL[t.activity]}</span>
									{#if t.cpuMs != null}<span class="text-base-content/70 text-xs">CPU {ms(t.cpuMs)}</span>{/if}
									{#if f}<code class="text-base-content/70 min-w-0 text-xs break-all">{J.shortClass(f.cls)}.{f.method}({f.src})</code>{/if}
								</summary>
								<div class="border-base-300 border-t px-3 py-2">
									<p class="text-base-content/70 mb-2 font-mono text-xs break-all">{t.header}</p>
									{@render stack(t.frames, dumpApp)}
									{#if t.ownable.length}
										<p class="mt-2 text-xs font-semibold">쥐고 있는 락 (ownable synchronizers)</p>
										<ul class="font-mono text-xs">{#each t.ownable as o (o.addr)}<li class="text-warning">&lt;{o.addr}&gt; {J.shortClass(o.cls)}</li>{/each}</ul>
									{/if}
								</div>
							</details>
						</li>
					{/each}
				</ul>
				{#if filtered.length > showLimit}
					<button class="btn btn-sm self-start" onclick={() => (showLimit += 200)}>더 보기 ({filtered.length - showLimit}개 남음)</button>
				{:else if !filtered.length}
					<p class="text-base-content/70 text-sm">맞는 스레드가 없습니다.{#if hideIdle && !threadQuery && !stateFilter} 일 없는 스레드를 숨기는 중입니다.{/if}</p>
				{/if}
			</div>
		</section>
	{/if}
{/if}

{#snippet excCard(e: Exc, lbl: string, frames: Frame[], i: number)}
	<article class="card card-border bg-base-100 mb-3">
		<div class="card-body gap-2 p-4">
			<div class="flex flex-wrap items-center gap-2">
				{#if lbl}<span class="badge badge-sm {i === 0 && rootFirst ? 'badge-error badge-soft' : 'badge-ghost'}">{lbl}</span>{/if}
				<h3 class="font-mono text-sm font-semibold break-all">{e.type}</h3>
			</div>
			{#if e.message}<p class="font-mono text-sm break-all whitespace-pre-wrap">{e.message}</p>{/if}
			{@render stack(frames, traceApp)}
			{#if !(rootFirst && i === 0) && e.more}<p class="text-base-content/70 pl-2.5 font-mono text-xs">... {e.more}줄은 {rootFirst ? '위 예외와' : '감싼 예외와'} 같음</p>{/if}
			{#each e.suppressed as s, k (k)}
				<div class="border-base-300 mt-2 border-l-2 pl-3">
					<p class="text-base-content/70 text-xs font-semibold">Suppressed (try-with-resources 의 close 등에서 함께 난 예외)</p>
					<p class="font-mono text-sm break-all"><span class="font-semibold">{s.type}</span>{s.message ? `: ${s.message}` : ''}</p>
					{@render stack(J.fullFrames(s), traceApp)}
					{#if s.cause}<p class="text-base-content/70 font-mono text-xs break-all">Caused by: {J.causeChain(s.cause).map((c) => `${c.type}${c.message ? ': ' + c.message : ''}`).join(' ← ')}</p>{/if}
				</div>
			{/each}
		</div>
	</article>
{/snippet}
