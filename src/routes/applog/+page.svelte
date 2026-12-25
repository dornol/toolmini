<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import BigText from '#lib/BigText.svelte';
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { onHandoff, sendTo } from '#lib/handoff.js';
	import TimeChart, { type ChartSeries } from '#lib/TimeChart.svelte';
	import * as L from '#lib/applog.js';
	import type { Entry, Level } from '#lib/applog.js';

	let text = $state('');
	type Tab = 'exc' | 'msg' | 'trace' | 'log';
	let tab = $state<Tab>('exc');
	urlTab(['exc', 'msg', 'trace', 'log'], () => tab, (t) => (tab = t));

	async function loadSample(id: 'BOOT' | 'ECS') {
		const m = await import('#lib/applog-samples.js');
		text = m[id];
		reset();
	}
	async function onFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!f) return;
		text = await f.text();
		reset();
	}

	const parsed = $derived(text.trim() ? L.parse(text) : null);
	const a = $derived(parsed && parsed.entries.length ? L.analyze(parsed) : null);

	// ── 로그 보기 거르개 ──
	let levels = $state<Level[]>([...L.LEVELS]);
	let q = $state('');
	let traceId = $state('');
	let thread = $state('');
	let logger = $state('');
	let ids = $state<{ label: string; ids: number[] } | null>(null);
	let open = $state<Set<number>>(new Set());
	let shown = $state(300);
	function reset() {
		levels = [...L.LEVELS];
		q = traceId = thread = logger = '';
		ids = null;
		open = new Set();
		shown = 300;
		selTrace = null;
		tab = 'exc';
	}
	const view = $derived(parsed ? L.filterEntries(parsed.entries, { levels, q, traceId: traceId || undefined, thread: thread || undefined, logger: logger || undefined, ids: ids?.ids }) : []);
	function showLog(label: string, list: number[]) {
		ids = { label, ids: list };
		levels = [...L.LEVELS];
		q = traceId = thread = logger = '';
		shown = 300;
		tab = 'log';
	}
	function toggle(i: number) {
		const s = new Set(open);
		if (s.has(i)) s.delete(i);
		else s.add(i);
		open = s;
	}

	// ── 메시지 유형 ──
	let msgLevel = $state<'ALL' | 'ERRWARN'>('ERRWARN');
	const msgs = $derived(a ? a.messages.filter((m) => msgLevel === 'ALL' || m.level === 'ERROR' || m.level === 'WARN' || m.level === 'FATAL').slice(0, 200) : []);

	// ── traceId ──
	let selTrace = $state<string | null>(null);
	let traceErrOnly = $state(false);
	const traces = $derived(a ? a.traces.filter((t) => !traceErrOnly || t.errors || t.warns) : []);
	const traceEntries = $derived(parsed && selTrace ? L.filterEntries(parsed.entries, { traceId: selTrace }) : []);

	// ── 표시 ──
	const fmtN = (n: number) => n.toLocaleString('ko-KR');
	const fmtT = (t?: number) => (t === undefined ? '' : parsed?.hasDate ? new Date(t).toISOString().replace('T', ' ').slice(0, 23) : new Date(t).toISOString().slice(11, 23));
	const fmtShort = (t?: number) => (t === undefined ? '' : new Date(t).toISOString().slice(11, 23));
	const fmtDur = (ms: number) => (ms >= 60000 ? `${(ms / 60000).toFixed(1)}분` : ms >= 1000 ? `${(ms / 1000).toFixed(2)}초` : `${ms}ms`);
	const shortLogger = (s?: string) => (s ? s.replace(/^([a-z][\w]*\.)+(?=[A-Z])/, '').replace(/^.*\[(\w+)\]$/, '$1') || s : '');
	const LV_CLS: Record<string, string> = { FATAL: 'badge-error', ERROR: 'badge-error', WARN: 'badge-warning', INFO: 'badge-info badge-soft', DEBUG: 'badge-ghost', TRACE: 'badge-ghost' };
	const BUCKET_LABEL = (s: number) => (s >= 3600 ? `${s / 3600}시간` : s >= 60 ? `${s / 60}분` : `${s}초`);

	const series = $derived.by((): ChartSeries[] => {
		if (!a || a.buckets.length < 2) return [];
		return [
			{ name: `로그 줄 (${BUCKET_LABEL(a.bucketSec)}당)`, slot: 1, mark: 'line', points: a.buckets.map((b) => ({ t: b.t, v: b.total })) },
			{ name: 'ERROR', slot: 2, mark: 'dot', points: a.buckets.filter((b) => b.error).map((b) => ({ t: b.t, v: b.error })) },
			{ name: 'WARN', slot: 3, mark: 'dot', points: a.buckets.filter((b) => b.warn).map((b) => ({ t: b.t, v: b.warn })) }
		];
	});

	function openStack(e: Entry) {
		if (sendTo('stacktrace', `${e.msg}\n${e.body ?? ''}`)) goto(resolve('/stacktrace'));
	}

	onHandoff('applog', (h) => {
		text = h.text;
		reset();
	});
</script>

<h1 class="page-title">애플리케이션 로그 분석</h1>
<p class="page-lead">
	운영 중인 앱의 로그(logback·log4j2·Spring Boot 기본 형식, ECS·Logstash JSON)를 붙여 넣으면 레벨·시간 분포를 보고, 같은 예외를 묶어 몇 번·언제 났는지, <code>traceId</code> 로 요청 하나의 흐름을 따라갑니다. 로그는 브라우저 밖으로 나가지 않습니다.
	앱이 안 뜰 때는 <a class="link" href={resolve('/spring-startup')}>Spring Boot 시작 로그</a>, 요청 단위 응답 시간은 <a class="link" href={resolve('/accesslog')}>Access log 분석</a>.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">로그</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('BOOT')}>예시: Spring Boot + traceId</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('ECS')}>예시: JSON (ECS)</button>
				<label class="btn btn-xs btn-ghost border-base-300">파일 열기<input type="file" class="hidden" accept=".log,.txt,.json,.ndjson,text/*" onchange={onFile} /></label>
			</div>
		</div>
		<BigText id="al-in" wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={text} oninput={reset} spellcheck="false" aria-label="애플리케이션 로그" placeholder={'2026-03-10T09:15:30.123Z ERROR 7 --- [shop] [nio-8080-exec-1] [4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7] c.e.shop.OrderService : Payment failed\njava.net.SocketTimeoutException: Read timed out\n\tat ...'} />
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">traceId 를 로그에 남기려면</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p>Spring Boot 3: <code>micrometer-tracing-bridge-brave</code>(또는 <code>-otel</code>)를 넣으면 기본 형식의 <code>[traceId-spanId]</code> 칸과 JSON 의 <code>traceId</code> 필드가 채워집니다. 샘플링과 상관없이 찍히지만 다른 서비스로 전파하려면 <code>management.tracing.sampling.probability</code> 를 확인하세요.</p>
				<p>직접 만든 패턴이면 <code>%X&#123;traceId:-&#125;</code>·<code>%X&#123;spanId:-&#125;</code> 를 넣으세요. <code>[traceId=…]</code>, <code>[앱,traceId,spanId]</code>(Sleuth) 모양도 읽습니다.</p>
				<p>JSON: Spring Boot 3.4+ 는 <code>logging.structured.format.console=ecs</code>(또는 <code>logstash</code>·<code>gelf</code>) 한 줄이면 됩니다.</p>
			</div>
		</details>
	</div>
</section>

{#if parsed && !a}
	<div role="alert" class="alert alert-warning alert-soft mb-4 text-sm">로그 줄을 찾지 못했습니다. 줄이 시각으로 시작하고 레벨(INFO·WARN·ERROR …)이 있는지, JSON 이면 한 줄에 객체 하나인지 확인하세요.</div>
{:else if parsed && a}
	<section class="panel" aria-labelledby="sum-h">
		<div class="card-body gap-3">
			<h2 id="sum-h" class="sr-only">요약</h2>
			<div class="flex flex-wrap gap-2 text-xs" id="al-sum">
				<span class="badge badge-neutral badge-sm">{parsed.format}</span>
				<span class="badge badge-ghost badge-sm">로그 {fmtN(parsed.entries.length)}건 · {fmtN(parsed.total)}줄{parsed.unparsed ? ` (앞쪽 못 읽음 ${parsed.unparsed})` : ''}</span>
				{#if a.from !== undefined}<span class="badge badge-ghost badge-sm font-mono">{fmtT(a.from)} ~ {fmtT(a.to)} ({fmtDur((a.to ?? 0) - a.from)})</span>{/if}
				{#if a.traces.length}<span class="badge badge-ghost badge-sm">traceId {fmtN(a.traces.length)}개</span>{/if}
			</div>
			<div class="stats stats-vertical sm:stats-horizontal bg-base-200 w-full">
				{#each [['ERROR', 'text-error'], ['WARN', 'text-warning'], ['INFO', 'text-info'], ['DEBUG', ''], ['TRACE', '']] as [lv, cls] (lv)}
					{const c = $derived(lv === 'ERROR' ? a.counts.ERROR + a.counts.FATAL : a.counts[lv as Level])}
					<button class="stat hover:bg-base-300 py-2 text-left" onclick={() => { showLog(lv, []); ids = null; levels = lv === 'ERROR' ? ['ERROR', 'FATAL'] : [lv as Level]; }}>
						<div class="stat-title text-xs">{lv}{lv === 'ERROR' && a.counts.FATAL ? ` (FATAL ${a.counts.FATAL})` : ''}</div>
						<div class="stat-value text-2xl {c ? cls : 'text-base-content/60'}">{fmtN(c)}</div>
						<div class="stat-desc">{((c / parsed.entries.length) * 100).toFixed(1)}%</div>
					</button>
				{/each}
				<div class="stat py-2"><div class="stat-title text-xs">예외 종류</div><div class="stat-value text-2xl">{a.exceptions.length}</div><div class="stat-desc">스택 붙은 로그 {fmtN(a.withStack)}건</div></div>
			</div>
			{#if series.length}<TimeChart title="시간별 로그" unit="건" {series} height={170} />{/if}
		</div>
	</section>

	<div role="tablist" class="tabs tabs-lift">
		<button role="tab" id="tab-exc" class={['tab', { 'tab-active': tab === 'exc' }]} aria-selected={tab === 'exc'} onclick={() => (tab = 'exc')}>예외 <span class="badge badge-sm ml-1">{a.exceptions.length}</span></button>
		<button role="tab" id="tab-msg" class={['tab', { 'tab-active': tab === 'msg' }]} aria-selected={tab === 'msg'} onclick={() => (tab = 'msg')}>메시지 유형</button>
		<button role="tab" id="tab-trace" class={['tab', { 'tab-active': tab === 'trace' }]} aria-selected={tab === 'trace'} onclick={() => (tab = 'trace')}>요청 (traceId) <span class="badge badge-sm ml-1">{a.traces.length}</span></button>
		<button role="tab" id="tab-log" class={['tab', { 'tab-active': tab === 'log' }]} aria-selected={tab === 'log'} onclick={() => (tab = 'log')}>로그 보기</button>
	</div>

	<section class="panel rounded-tl-none" aria-labelledby="tab-{tab}">
		<div class="card-body gap-3">
			{#if tab === 'exc'}
				{#if !a.exceptions.length}
					<p class="text-base-content/70 text-sm">스택 트레이스가 붙은 로그가 없습니다.</p>
				{/if}
				<ul class="flex flex-col gap-3" id="al-exc">
					{#each a.exceptions as g (g.key)}
						{const first = $derived(parsed.entries[g.entries[0]])}
						<li class="border-base-300 rounded-box border p-3">
							<div class="flex flex-wrap items-start gap-2">
								<span class="badge {LV_CLS[g.level ?? ''] ?? 'badge-ghost'} badge-sm">{g.level ?? '-'}</span>
								<span class="badge badge-neutral badge-sm tabular-nums">{fmtN(g.count)}회</span>
								<div class="min-w-0 flex-1">
									<div class="font-mono text-sm font-semibold break-all">{g.root.type}</div>
									{#if g.root.message}<div class="font-mono text-xs break-all">{g.root.message.slice(0, 300)}</div>{/if}
									{#if g.exc !== g.root}<div class="text-base-content/70 mt-1 font-mono text-xs break-all">감싼 예외: {g.exc.type}{g.exc.message ? ': ' + g.exc.message.slice(0, 160) : ''}</div>{/if}
								</div>
							</div>
							<div class="text-base-content/70 mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
								{#if g.first !== undefined}<span>처음 <span class="font-mono">{fmtT(g.first)}</span></span><span>마지막 <span class="font-mono">{fmtT(g.last)}</span></span>{/if}
								<span title={g.loggers.join('\n')}>로거 {g.loggers.map(shortLogger).join(', ')}</span>
								{#if g.traces}<span>요청 {g.traces}개</span>{/if}
								<span>로그 메시지: <span class="font-mono">{g.messages.join(' · ').slice(0, 160)}</span></span>
							</div>
							{#each g.hints as h (h.title)}
								<div class="bg-base-200 rounded-field mt-2 px-3 py-2 text-sm"><strong>{h.title}</strong> — {h.body}</div>
							{/each}
							<div class="mt-2 flex flex-wrap gap-2">
								<button class="btn btn-xs" onclick={() => showLog(`예외 ${g.root.type.split('.').at(-1)}`, g.entries)}>이 로그 {g.count}건 보기</button>
								<button class="btn btn-xs btn-ghost" onclick={() => openStack(first)}>스택트레이스 도구에서 열기</button>
							</div>
						</li>
					{/each}
				</ul>
			{:else if tab === 'msg'}
				<div class="flex flex-wrap items-center gap-2 text-sm">
					<div class="join" role="group" aria-label="레벨">
						<button class="btn btn-xs join-item {msgLevel === 'ERRWARN' ? 'btn-active' : ''}" onclick={() => (msgLevel = 'ERRWARN')}>ERROR · WARN</button>
						<button class="btn btn-xs join-item {msgLevel === 'ALL' ? 'btn-active' : ''}" onclick={() => (msgLevel = 'ALL')}>전체</button>
					</div>
					<span class="text-base-content/70 text-xs">숫자·ID·UUID·따옴표 값만 다른 메시지를 하나로 묶었습니다 (#, &lt;uuid&gt; …).</span>
				</div>
				<div class="overflow-x-auto">
					<table class="table-sm table" id="al-msg">
						<thead><tr><th>레벨</th><th class="text-right">횟수</th><th>로거</th><th>메시지</th><th>처음 ~ 마지막</th></tr></thead>
						<tbody>
							{#each msgs as m (m.key)}
								<tr class="hover:bg-base-200 cursor-pointer" onclick={() => showLog(`메시지 "${m.template.slice(0, 40)}"`, m.entries)}>
									<td><span class="badge {LV_CLS[m.level ?? ''] ?? 'badge-ghost'} badge-sm">{m.level ?? '-'}</span></td>
									<td class="text-right tabular-nums">{fmtN(m.count)}</td>
									<td class="max-w-48 truncate font-mono text-xs" title={m.logger}>{shortLogger(m.logger)}</td>
									<td class="font-mono text-xs break-all" title={m.sample}>{m.template}</td>
									<td class="font-mono text-xs whitespace-nowrap">{fmtShort(m.first)}{m.count > 1 ? ` ~ ${fmtShort(m.last)}` : ''}</td>
								</tr>
							{:else}
								<tr><td colspan="5" class="text-base-content/70">해당하는 메시지가 없습니다.</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else if tab === 'trace'}
				{#if !a.traces.length}
					<p class="text-base-content/70 text-sm">traceId 가 찍힌 줄이 없습니다. 위의 「traceId 를 로그에 남기려면」을 보세요. 스레드로 좁혀 보려면 로그 보기에서 스레드 이름을 누르세요.</p>
				{:else}
					<div class="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
						<div class="min-w-0">
							<label class="mb-2 flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={traceErrOnly} />ERROR·WARN 있는 요청만</label>
							<div class="max-h-[32rem] overflow-auto">
								<table class="table-sm table" id="al-traces">
									<thead><tr><th>traceId</th><th class="text-right">줄</th><th>오류</th><th>걸린 시간</th><th>첫 메시지</th></tr></thead>
									<tbody>
										{#each traces.slice(0, 500) as t (t.id)}
											<tr class="cursor-pointer {selTrace === t.id ? 'bg-base-300' : 'hover:bg-base-200'}" onclick={() => (selTrace = t.id)}>
												<td class="font-mono text-xs" title={t.id}>{t.id.slice(0, 12)}…</td>
												<td class="text-right tabular-nums">{t.count}</td>
												<td class="whitespace-nowrap">{#if t.errors}<span class="badge badge-error badge-xs">E {t.errors}</span>{/if}{#if t.warns}<span class="badge badge-warning badge-xs ml-1">W {t.warns}</span>{/if}</td>
												<td class="text-xs whitespace-nowrap tabular-nums">{t.first !== undefined && t.last !== undefined ? fmtDur(t.last - t.first) : ''}</td>
												<td class="max-w-64 truncate text-xs" title={t.title}>{t.title}</td>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						</div>
						<div class="min-w-0" id="al-trace">
							{#if selTrace}
								<div class="mb-2 flex flex-wrap items-center gap-2 text-sm">
									<span class="font-mono text-xs break-all">{selTrace}</span>
									<button class="btn btn-xs ml-auto" onclick={() => { const id = selTrace!; showLog('', []); ids = null; traceId = id; }}>로그 보기에서 열기</button>
								</div>
								<ol class="border-base-300 flex flex-col border-l-2 pl-3">
									{#each traceEntries as e (e.i)}
										<li class="relative py-1">
											<span class="bg-base-300 absolute top-2.5 -left-[1.1rem] size-2 rounded-full {e.level === 'ERROR' || e.level === 'FATAL' ? 'bg-error' : e.level === 'WARN' ? 'bg-warning' : ''}"></span>
											<div class="flex flex-wrap items-baseline gap-2 text-xs">
												<span class="font-mono tabular-nums">+{(e.t ?? 0) - (traceEntries[0].t ?? 0)}ms</span>
												<span class="badge {LV_CLS[e.level ?? ''] ?? 'badge-ghost'} badge-xs">{e.level}</span>
												<span class="text-base-content/70 font-mono">{e.thread}</span>
												<span class="text-base-content/70 font-mono" title={e.logger}>{shortLogger(e.logger)}</span>
												{#if e.spanId}<span class="text-base-content/60 font-mono">span {e.spanId.slice(0, 8)}</span>{/if}
											</div>
											<div class="font-mono text-sm break-all">{e.msg}</div>
											{#if e.body}<details class="text-xs"><summary class="cursor-pointer">스택 ({e.body.split('\n').length}줄)</summary><pre class="output mt-1 max-h-72 overflow-auto text-xs">{e.body}</pre></details>{/if}
										</li>
									{/each}
								</ol>
							{:else}
								<p class="text-base-content/70 text-sm">왼쪽에서 요청을 고르면 그 요청의 로그를 시간 순서로 보여 줍니다. 오류가 난 요청이 위에 있습니다.</p>
							{/if}
						</div>
					</div>
				{/if}
			{:else}
				<div class="flex flex-wrap items-center gap-2">
					<div class="join" role="group" aria-label="레벨 거르기">
						{#each L.LEVELS as lv (lv)}
							<button class="btn btn-xs join-item {levels.includes(lv) ? 'btn-active' : ''}" aria-pressed={levels.includes(lv)} onclick={() => (levels = levels.includes(lv) ? levels.filter((x) => x !== lv) : [...levels, lv])}>{lv}</button>
						{/each}
					</div>
					<label class="input input-sm w-64"><span class="text-base-content/60">검색</span><input id="al-q" bind:value={q} spellcheck="false" autocomplete="off" /></label>
					{#each [['요청', traceId, () => (traceId = '')], ['스레드', thread, () => (thread = '')], ['로거', logger, () => (logger = '')]] as [label, v, clear] (label)}
						{#if v}<button class="badge badge-primary gap-1" onclick={clear as () => void}>{label}: {String(v).slice(0, 24)} ✕</button>{/if}
					{/each}
					{#if ids}<button class="badge badge-primary gap-1" onclick={() => (ids = null)}>{ids.label || '골라 본 로그'} ✕</button>{/if}
					<span class="text-base-content/70 ml-auto text-xs">{fmtN(view.length)}건</span>
				</div>
				<div class="overflow-x-auto" id="al-log">
					<table class="table-xs table font-mono">
						<tbody>
							{#each view.slice(0, shown) as e (e.i)}
								<tr class="hover:bg-base-200 cursor-pointer align-top" onclick={() => toggle(e.i)}>
									<td class="text-base-content/60 text-right tabular-nums">{e.line}</td>
									<td class="whitespace-nowrap tabular-nums">{fmtShort(e.t)}</td>
									<td><span class="badge {LV_CLS[e.level ?? ''] ?? 'badge-ghost'} badge-xs">{e.level ?? '-'}</span></td>
									<td class="max-w-36 truncate"><button class="link link-hover" title="이 스레드만" onclick={(ev) => { ev.stopPropagation(); thread = e.thread ?? ''; }}>{e.thread}</button></td>
									<td class="max-w-48 truncate"><button class="link link-hover" title="{e.logger} 만" onclick={(ev) => { ev.stopPropagation(); logger = e.logger ?? ''; }}>{shortLogger(e.logger)}</button></td>
									<td class="w-full min-w-80 break-all whitespace-pre-wrap">
										{e.msg}{#if e.body && !open.has(e.i)}<span class="badge badge-ghost badge-xs ml-1">+{e.body.split('\n').length}줄</span>{/if}
										{#if e.traceId}<button class="text-base-content/60 link link-hover ml-1 text-[0.65rem]" title="이 요청만" onclick={(ev) => { ev.stopPropagation(); traceId = e.traceId!; ids = null; }}>{e.traceId.slice(0, 8)}</button>{/if}
										{#if e.body && open.has(e.i)}<pre class="output mt-1 max-h-96 overflow-auto text-xs">{e.body}</pre>{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if view.length > shown}<button class="btn btn-sm self-center" onclick={() => (shown += 500)}>더 보기 ({fmtN(view.length - shown)}건 남음)</button>{/if}
			{/if}
		</div>
	</section>
{/if}
