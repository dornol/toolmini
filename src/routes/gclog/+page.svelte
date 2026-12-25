<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onHandoff, onFileHandoff } from '#lib/handoff.js';
	import DropZone from '#lib/DropZone.svelte';
	import TimeChart, { type ChartSeries } from '#lib/TimeChart.svelte';
	import * as G from '#lib/gclog.js';
	import * as JS from '#lib/jstat.js';
	import * as HI from '#lib/heapinfo.js';
	import * as NM from '#lib/nmt.js';

	const MAX_FILE = 200 * 1024 * 1024;
	/** 이보다 크면 입력 칸에 넣지 않고 파일로만 다룬다 (textarea 가 느려진다) */
	const INLINE_LIMIT = 1024 * 1024;

	let text = $state('');
	let fileText = $state<string | null>(null);
	let fileName = $state('');
	let loadError = $state('');
	let loading = $state(false);

	onFileHandoff('gclog', (h) => onFiles([h.file]));
	async function onFiles(files: File[]) {
		const f = files[0];
		loadError = '';
		if (f.size > MAX_FILE) {
			loadError = '200MB 보다 큰 파일은 브라우저가 감당하기 어렵습니다. 기간을 잘라 넣으세요.';
			return;
		}
		loading = true;
		try {
			let t: string;
			if (/\.gz$/i.test(f.name)) {
				const stream = f.stream().pipeThrough(new DecompressionStream('gzip'));
				t = await new Response(stream).text();
			} else t = await f.text();
			fileName = f.name;
			if (t.length > INLINE_LIMIT) {
				fileText = t;
				text = '';
			} else {
				fileText = null;
				text = t;
			}
		} catch (e) {
			loadError = '파일을 읽지 못했습니다: ' + (e as Error).message;
		} finally {
			loading = false;
		}
	}
	async function loadSample(which: 'HEALTHY' | 'LEAK' | 'JDK8') {
		const S = await import('#lib/gclog-samples.js');
		fileText = null;
		fileName = '';
		text = S[which];
	}
	function clearFile() {
		fileText = null;
		fileName = '';
	}

	const source = $derived(fileText ?? text);
	type Parsed = { log: G.GcLog; sum: G.Summary; hints: G.Hint[]; groups: G.Group[] } | { error: string };
	// jstat -gcutil / -gc 출력이면 GC 로그 대신 그것을 읽는다 (jstat.ts)
	const jstat = $derived.by(() => {
		if (!source.trim() || source.length > INLINE_LIMIT || !JS.isJstat(source)) return null;
		const j = JS.parseJstat(source);
		return j ? { j, sum: JS.summarize(j) } : null;
	});
	const jstatOld = $derived.by((): ChartSeries[] => {
		if (!jstat || !jstat.j.hasTime) return [];
		return [{ name: 'Old 사용률', slot: 1, mark: 'line', points: jstat.j.rows.map((r) => ({ t: r.Timestamp!, v: JS.oldPct(r) ?? 0 })) }];
	});
	// jcmd GC.heap_info 출력 (heapinfo.ts): 한 번 찍은 세대별 사용량
	const heap = $derived.by(() => {
		if (jstat || !source.trim() || source.length > INLINE_LIMIT || !HI.isHeapInfo(source)) return null;
		const h = HI.parseHeapInfo(source);
		return h ? { h, old: HI.oldGen(h), hints: HI.heapHints(h) } : null;
	});
	// jcmd VM.native_memory summary (nmt.ts): 힙 밖 메모리 범주
	const nmt = $derived.by(() => {
		if (jstat || heap || !source.trim() || source.length > INLINE_LIMIT || !NM.isNmt(source)) return null;
		const n = NM.parseNmt(source);
		return n ? { n, hints: NM.nmtHints(n), sorted: [...n.categories].sort((a, b) => b.committed - a.committed) } : null;
	});
	const mib = (n: number) => `${fmt(n / 1048576, 1)}MiB`;
	const pctOf = (a: number, b: number | null) => (b ? `${fmt((a / b) * 100, 1)}%` : '');
	const parsed = $derived.by((): Parsed | null => {
		if (!source.trim() || jstat || heap || nmt) return null;
		try {
			const log = G.parseGcLog(source);
			const sum = G.summarize(log);
			return { log, sum, hints: G.hints(log, sum), groups: G.groups(log) };
		} catch (e) {
			return { error: (e as Error).message };
		}
	});
	const ok = $derived(parsed && 'log' in parsed ? parsed : null);
	const parseError = $derived(parsed && 'error' in parsed ? parsed.error : '');

	let logScale = $state(true);

	// 그래프: 점이 많으면 구간마다 대표값만
	const BUCKETS = 600;
	const heapSeries = $derived.by((): ChartSeries[] => {
		if (!ok) return [];
		const h = ok.log.heap;
		// Remark·Cleanup 은 할당 때문에 일어난 GC 가 아니라 "직전" 값이 낮다: 직전 선에서는 뺀다
		const before = G.downsample(h.filter((p) => p.kind !== 'remark' && p.kind !== 'other'), BUCKETS, (g) => [g.reduce((a, b) => (b.before > a.before ? b : a))]).map((p) => ({ t: p.t, v: p.before }));
		const after = G.downsample(h, BUCKETS, (g) => [g.reduce((a, b) => (b.after < a.after ? b : a))]).map((p) => ({ t: p.t, v: p.after }));
		return [
			{ name: 'GC 직전', slot: 2, mark: 'line', points: before },
			{ name: 'GC 직후', slot: 1, mark: 'line', points: after }
		];
	});
	const pauseSeries = $derived.by((): ChartSeries[] => {
		if (!ok) return [];
		const pick = (k: (p: G.Pause) => boolean) =>
			G.downsample(ok.log.pauses.filter(k), BUCKETS, (g) => [g.reduce((a, b) => (b.ms > a.ms ? b : a))]).map((p) => ({ t: p.t, v: p.ms, label: `${p.name}${p.cause ? ` (${p.cause})` : ''}` }));
		const out: ChartSeries[] = [
			{ name: 'Young·Mixed', slot: 1, mark: 'dot', points: pick((p) => p.kind === 'young' || p.kind === 'mixed') },
			{ name: 'Full', slot: 2, mark: 'dot', points: pick((p) => p.kind === 'full') },
			{ name: '기타 (Remark 등)', slot: 3, mark: 'dot', points: pick((p) => p.kind === 'remark' || p.kind === 'other') }
		];
		return out.filter((s) => s.points.length);
	});
	const stallSeries = $derived.by((): ChartSeries[] => {
		if (!ok || !ok.log.stalls.length) return [];
		return [{ name: '할당 대기', slot: 2, mark: 'dot', points: G.downsample(ok.log.stalls, BUCKETS, (g) => [g.reduce((a, b) => (b.ms > a.ms ? b : a))]).map((s) => ({ t: s.t, v: s.ms, label: s.thread })) }];
	});
	const longest = $derived(ok ? [...ok.log.pauses].sort((a, b) => b.ms - a.ms).slice(0, 10) : []);

	const fmt = (n: number, d = 1) => n.toLocaleString('ko-KR', { maximumFractionDigits: d });
	const fmtMs = (ms: number) => (ms >= 1000 ? `${fmt(ms / 1000, 2)}s` : ms >= 1 ? `${fmt(ms, 1)}ms` : `${fmt(ms, 3)}ms`);
	const fmtDur = (s: number) => (s >= 3600 ? `${fmt(s / 3600, 1)}시간` : s >= 60 ? `${fmt(s / 60, 1)}분` : `${fmt(s, 2)}초`);
	const fmtT = (t: number) => (t < 60 ? `${fmt(t, 3)}s` : t < 3600 ? `${Math.floor(t / 60)}m ${fmt(t % 60, 1)}s` : `${Math.floor(t / 3600)}h ${Math.floor((t % 3600) / 60)}m`);
	const ALERT: Record<G.Hint['level'], string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info' };
	const KIND_LABEL: Record<G.PauseKind, string> = { young: 'Young', mixed: 'Mixed', full: 'Full', remark: 'Remark', other: '기타' };

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('gclog', (h) => {
		text = h.text;
	});
</script>

<!-- GC 로그·jstat·heap_info 가 같이 쓰는 알림 상자 (cls: 위젯 시험이 고르는 이름) -->
{#snippet hintBox(h: G.Hint, cls: string)}
	<div role="note" class="alert {ALERT[h.level]} alert-soft text-sm {cls}">
		<div class="text-left">
			<strong class="block">{h.title}</strong>
			<span>{h.body}</span>
		</div>
	</div>
{/snippet}

<h1 class="page-title">GC 로그 분석</h1>
<p class="page-lead">
	Java GC 로그로 멈춤 시간·힙 사용량을 그래프로 보고 Full GC·메모리 누수·큰 객체·할당 대기 같은 문제를 짚습니다. JDK 9+ (<code>-Xlog:gc*</code>)와 JDK 8 (<code>-XX:+PrintGCDetails</code>), G1·Parallel·Serial·CMS·ZGC·Shenandoah 를
	읽습니다. 로그는 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">GC 로그</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('HEALTHY')}>예시: 정상 (G1)</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('LEAK')}>예시: 메모리 누수</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('JDK8')}>예시: JDK 8 Parallel</button>
			</div>
		</div>
		{#if fileText !== null}
			<div class="bg-base-200 rounded-box flex flex-wrap items-center gap-2 p-3 text-sm">
				<span class="font-mono">{fileName}</span>
				<span class="text-base-content/70">{fmt(fileText.length / 1048576, 1)}MB · 큰 파일이라 입력 칸에 넣지 않았습니다</span>
				<button class="btn btn-xs btn-ghost border-base-300 ml-auto" onclick={clearFile}>닫기</button>
			</div>
		{:else}
			<BigText id="gc-input" class="textarea h-40 w-full font-mono text-xs" bind:value={text} spellcheck="false" aria-label="GC 로그" placeholder={'[2026-12-10T10:00:00.123+0900][0.123s][info][gc] GC(0) Pause Young (Normal) (G1 Evacuation Pause) 24M->3M(256M) 2.345ms\n...'} />
		{/if}
		<DropZone onfiles={onFiles} accept=".log,.txt,.gz,.current,.0,.1,.2,.3,.4,.5" label="또는 GC 로그 파일을 끌어다 놓기 (gc.log, .gz 도 됨)" />
		{#if loading}<p class="text-sm" aria-live="polite">파일을 읽는 중…</p>{/if}
		{#if loadError}<div role="alert" class="alert alert-error alert-soft text-sm">{loadError}</div>{/if}
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">GC 로그 켜는 법</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p>JDK 9+ (11·17·21·25): <code>-Xlog:gc*:file=gc.log:time,uptime,level,tags:filecount=5,filesize=20m</code></p>
				<p>JDK 8: <code>-XX:+PrintGCDetails -XX:+PrintGCDateStamps -Xloggc:gc.log -XX:+UseGCLogFileRotation -XX:NumberOfGCLogFiles=5 -XX:GCLogFileSize=20m</code></p>
				<p>GC 로그를 못 켰다면 <code>jstat -gcutil -t &lt;pid&gt; 1s 60</code> (또는 <code>-gc</code>) 출력을 붙여 넣어도 Old 사용률·Full GC·GC 시간 비율을 보고, <code>jcmd &lt;pid&gt; GC.heap_info</code> 는 세대별 사용량, <code>jcmd &lt;pid&gt; VM.native_memory summary</code> (-XX:NativeMemoryTracking=summary 로 띄운 JVM) 는 힙 밖 메모리를 봅니다.</p>
				<p>멈춘 시간 전체(세이프포인트)도 보려면 JDK 9+ 는 <code>-Xlog:gc*,safepoint:...</code>, JDK 8 은 <code>-XX:+PrintGCApplicationStoppedTime</code>.</p>
			</div>
		</details>
	</div>
</section>

{#if jstat}
	{const { j, sum } = $derived(jstat)}
	<section class="panel" aria-labelledby="jstat-h" id="jstat">
		<div class="card-body gap-3">
			<h2 id="jstat-h" class="font-semibold">jstat 요약</h2>
			<p class="text-base-content/70 text-sm" id="jstat-meta">
				jstat -{j.kind === 'other' ? 'gc…' : j.kind}{j.hasTime ? ' -t' : ''} · {sum.samples}줄{sum.durationS !== null ? ` · ${fmtDur(sum.durationS)} 동안` : ''} · 값은 잰 순간의 상태라, 멈춤 하나하나의 길이는 GC 로그로 보세요
			</p>
			<dl class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" id="jstat-tiles">
				<div class="stat-tile"><dt>Young GC</dt><dd>{fmt(sum.young, 0)}번</dd></div>
				<div class="stat-tile"><dt>Full GC</dt><dd class={{ 'text-error': sum.full > 0 }}>{fmt(sum.full, 0)}번</dd></div>
				{#if sum.concurrent !== null}<div class="stat-tile"><dt>동시 GC (CGC)</dt><dd>{fmt(sum.concurrent, 0)}번</dd></div>{/if}
				<div class="stat-tile"><dt>GC 시간</dt><dd>{fmtMs(sum.gcTimeS * 1000)}{sum.gcTimePct !== null ? ` · ${fmt(sum.gcTimePct, 1)}%` : ''}</dd></div>
				{#if sum.oldLast !== null}<div class="stat-tile"><dt>Old 처음 → 끝</dt><dd class={{ 'text-error': sum.oldLast >= 85 && sum.full > 0 }}>{fmt(sum.oldFirst ?? 0, 1)}% → {fmt(sum.oldLast, 1)}%</dd></div>{/if}
				{#if sum.oldAfterFull.length}<div class="stat-tile"><dt>Full GC 직후 Old (마지막)</dt><dd>{fmt(sum.oldAfterFull[sum.oldAfterFull.length - 1], 1)}%</dd></div>{/if}
			</dl>
			{#each sum.hints as h (h.title)}
				{@render hintBox(h, 'jstat-hint')}
			{/each}
			{#if !sum.hints.some((h) => h.level !== 'info')}<div role="note" class="alert alert-success alert-soft text-sm jstat-hint">눈에 띄는 문제가 없습니다.</div>{/if}
			{#if jstatOld.length}
				<TimeChart title="Old 사용률" unit="%" series={jstatOld} ref={{ v: 100, label: '100%' }} />
				<p class="text-base-content/70 -mt-2 text-xs">Full GC 뒤 바닥이 내려오지 않고 계속 높으면 살아 있는 데이터가 힙을 채운 것입니다.</p>
			{/if}
		</div>
	</section>
{:else if heap}
	{const { h, old, hints } = $derived(heap)}
	<section class="panel" aria-labelledby="heap-h" id="heapinfo">
		<div class="card-body gap-3">
			<h2 id="heap-h" class="font-semibold">jcmd GC.heap_info</h2>
			<p class="text-base-content/70 text-sm" id="heap-meta">{h.gc}{h.regionSize ? ` · 영역 ${mib(h.regionSize)}` : ''} · 한 번 찍은 값</p>
			<dl class="grid grid-cols-2 gap-3 sm:grid-cols-4" id="heap-tiles">
				<div class="stat-tile"><dt>사용</dt><dd>{mib(h.used)}{h.max ? ` · ${pctOf(h.used, h.max)}` : ''}</dd></div>
				<div class="stat-tile"><dt>확보 (committed)</dt><dd>{mib(h.committed)}</dd></div>
				{#if h.max}<div class="stat-tile"><dt>최대 힙</dt><dd>{mib(h.max)}</dd></div>{/if}
				{#if old}<div class="stat-tile"><dt>Old</dt><dd>{mib(old.used)}{old.reserved ? ` / ${mib(old.reserved)} · ${pctOf(old.used, old.reserved)}` : ''}</dd></div>{/if}
				{#if h.metaspace}<div class="stat-tile"><dt>Metaspace</dt><dd>{mib(h.metaspace.used)} / 확보 {mib(h.metaspace.committed)}</dd></div>{/if}
				{#if h.classSpace}<div class="stat-tile"><dt>Class space</dt><dd>{mib(h.classSpace.used)} / {mib(h.classSpace.reserved)}</dd></div>{/if}
			</dl>
			{#if h.gens.length}
				<table class="table-sm table" id="heap-gens">
					<thead><tr><th>세대</th><th class="text-right">사용</th><th class="text-right">확보</th><th class="text-right">최대 (예약)</th></tr></thead>
					<tbody>
						{#each h.gens as g (g.name)}
							<tr><td class="font-mono text-xs">{g.name}</td><td class="text-right tabular-nums">{mib(g.used)}</td><td class="text-right tabular-nums">{mib(g.committed)}</td><td class="text-right tabular-nums">{g.reserved ? mib(g.reserved) : ''}</td></tr>
						{/each}
					</tbody>
				</table>
			{/if}
			{#each hints as x (x.title)}
				{@render hintBox(x, 'heap-hint')}
			{/each}
		</div>
	</section>
{:else if nmt}
	{const { n, hints, sorted } = $derived(nmt)}
	<section class="panel" aria-labelledby="nmt-h" id="nmt">
		<div class="card-body gap-3">
			<h2 id="nmt-h" class="font-semibold">jcmd VM.native_memory (NMT)</h2>
			<p class="text-base-content/70 text-sm" id="nmt-meta">
				전체 committed {mib(n.total.committed)} · 예약 {mib(n.total.reserved)}{n.threads !== null ? ` · 스레드 ${n.threads}개` : ''}{n.classes !== null ? ` · 클래스 ${n.classes.toLocaleString('ko-KR')}개` : ''}{n.scale === 'MB' ? ' · scale=MB 라 1MB 아래 범주는 빠짐' : ''}
			</p>
			{#each hints as x (x.title)}{@render hintBox(x, 'nmt-hint')}{/each}
			<table class="table-sm table w-auto" id="nmt-table">
				<thead><tr><th>범주</th><th class="text-right">committed</th><th class="text-right">reserved</th><th class="w-40">전체 committed 중</th></tr></thead>
				<tbody>
					{#each sorted as c (c.name)}
						<tr>
							<td class="text-sm">{c.name}</td>
							<td class="text-right tabular-nums">{mib(c.committed)}</td>
							<td class="text-right tabular-nums">{mib(c.reserved)}</td>
							<td><progress class="progress progress-primary w-28" value={c.committed} max={n.total.committed}></progress></td>
						</tr>
					{/each}
				</tbody>
			</table>
			<p class="text-base-content/70 text-xs">reserved 는 주소 공간만 잡은 것이라 메모리를 쓰지 않습니다. 컨테이너 메모리에 드는 것은 committed 입니다. 시간에 따라 늘어나는 범주는 <code>jcmd &lt;pid&gt; VM.native_memory baseline</code> 뒤 <code>summary.diff</code> 로 보세요.</p>
		</div>
	</section>
{:else if parseError}
	<div role="alert" class="alert alert-error alert-soft mb-4 text-sm">{parseError}</div>
{:else if ok}
	{const { log, sum } = $derived(ok)}
	<section class="panel" aria-labelledby="sum-h">
		<div class="card-body gap-3">
			<h2 id="sum-h" class="font-semibold">요약</h2>
			<p class="text-base-content/70 text-sm">
				{log.collector}{log.version ? ` · ${log.format === 'jdk8' ? 'JDK ' : ''}${log.version}` : ''}{log.heapMaxMB ? ` · 최대 힙 ${fmt(log.heapMaxMB, 0)}MB` : ''}{log.regionSize ? ` · 영역 ${log.regionSize}` : ''}{log.cpus ? ` · CPU ${log.cpus}개` : ''} · {log.format === 'jdk8' ? 'JDK 8 형식' : '통합 로깅(-Xlog)'} · {fmt(log.lines, 0)}줄
			</p>
			<dl class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
				<div class="stat-tile"><dt>기간</dt><dd>{fmtDur(sum.durationS)}</dd></div>
				<div class="stat-tile"><dt>GC 멈춤</dt><dd>{fmt(sum.pause.count, 0)}번</dd></div>
				<div class="stat-tile"><dt>처리량</dt><dd class={{ 'text-error': sum.throughput < 90, 'text-warning': sum.throughput >= 90 && sum.throughput < 95 }}>{fmt(sum.throughput, 2)}%</dd></div>
				<div class="stat-tile"><dt>멈춤 합계</dt><dd>{fmtMs(sum.pause.total)}</dd></div>
				<div class="stat-tile"><dt>최대 멈춤</dt><dd>{fmtMs(sum.pause.max)}</dd></div>
				<div class="stat-tile"><dt>Full GC</dt><dd class={{ 'text-error': sum.fullCount > 0 }}>{fmt(sum.fullCount, 0)}번</dd></div>
				<div class="stat-tile"><dt>멈춤 p50 · p95</dt><dd>{fmtMs(sum.pause.p50)} · {fmtMs(sum.pause.p95)}</dd></div>
				<div class="stat-tile"><dt>멈춤 p99</dt><dd>{fmtMs(sum.pause.p99)}</dd></div>
				{#if sum.allocRate !== undefined}<div class="stat-tile"><dt>할당 속도</dt><dd>{fmt(sum.allocRate, 0)}MB/s</dd></div>{/if}
				{#if log.stoppedMs !== undefined}<div class="stat-tile"><dt>전체 멈춘 시간 (세이프포인트)</dt><dd>{fmtMs(log.stoppedMs)}</dd></div>{/if}
				{#if log.stalls.length}<div class="stat-tile"><dt>할당 대기</dt><dd class="text-error">{fmt(log.stalls.length, 0)}번 · {fmtMs(sum.stallTotalMs)}</dd></div>{/if}
				{#if log.metaspaceMaxMB}<div class="stat-tile"><dt>Metaspace 최대</dt><dd>{fmt(log.metaspaceMaxMB, 1)}MB</dd></div>{/if}
			</dl>
			{#each ok.hints as h (h.title)}
				{@render hintBox(h, '')}
			{:else}
				<div role="note" class="alert alert-success alert-soft text-sm">눈에 띄는 문제가 없습니다.</div>
			{/each}
		</div>
	</section>

	<section class="panel" aria-labelledby="chart-h">
		<div class="card-body gap-4">
			<h2 id="chart-h" class="sr-only">그래프</h2>
			{#if log.heap.length}
				<TimeChart title="힙 사용량" unit="MB" series={heapSeries} ref={log.heapMaxMB ? { v: log.heapMaxMB, label: `최대 ${fmt(log.heapMaxMB, 0)}MB` } : undefined} />
				<p class="text-base-content/70 -mt-2 text-xs">GC 직후 선의 바닥이 시간에 따라 계속 오르면 살아 있는 데이터가 늘고 있다는 뜻입니다 (누수 의심).</p>
			{/if}
			{#if pauseSeries.length}
				<div class="flex items-center gap-2">
					<label class="label ml-auto text-sm"><input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={logScale} /> 로그 눈금</label>
				</div>
				<TimeChart title="GC 멈춤 시간" unit="ms" series={pauseSeries} log={logScale} />
			{/if}
			{#if stallSeries.length}
				<TimeChart title="할당 대기 (Allocation Stall) — 애플리케이션 스레드가 기다린 시간" unit="ms" series={stallSeries} log={logScale} height={160} />
			{/if}
			{#if log.heap.length > 1200 || log.pauses.length > 1200}
				<p class="text-base-content/70 text-xs">점이 많아 구간마다 대표값(멈춤은 가장 긴 것, 힙은 GC 직전 최대·직후 최소)만 그렸습니다.</p>
			{/if}
		</div>
	</section>

	<section class="panel" aria-labelledby="grp-h">
		<div class="card-body gap-3">
			<h2 id="grp-h" class="font-semibold">멈춤 종류별</h2>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 표는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="overflow-x-auto" tabindex="0" role="region" aria-label="멈춤 종류별 표">
				<table class="table-sm table">
					<thead><tr><th>종류</th><th>원인</th><th class="text-right">횟수</th><th class="text-right">합계</th><th class="text-right">평균</th><th class="text-right">p99</th><th class="text-right">최대</th></tr></thead>
					<tbody>
						{#each ok.groups as g (g.key)}
							<tr>
								<td class="min-w-44"><span class="badge badge-sm mr-1 {g.kind === 'full' ? 'badge-error badge-soft' : 'badge-ghost'}">{KIND_LABEL[g.kind]}</span><span class="font-mono text-xs">{g.name}</span></td>
								<td class="min-w-32 text-xs">{g.cause ?? ''}</td>
								<td class="text-right tabular-nums">{fmt(g.stats.count, 0)}</td>
								<td class="text-right tabular-nums">{fmtMs(g.stats.total)}</td>
								<td class="text-right tabular-nums">{fmtMs(g.stats.mean)}</td>
								<td class="text-right tabular-nums">{fmtMs(g.stats.p99)}</td>
								<td class="text-right tabular-nums">{fmtMs(g.stats.max)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<h3 class="mt-2 font-medium">가장 긴 멈춤 10개</h3>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 표는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="overflow-x-auto" tabindex="0" role="region" aria-label="가장 긴 멈춤 표">
				<table class="table-sm table">
					<thead><tr><th>시각</th><th class="text-right">시간</th><th>종류</th><th class="text-right">힙 (전 → 후 / 용량)</th></tr></thead>
					<tbody>
						{#each longest as p, i (i)}
							<tr>
								<td class="font-mono text-xs whitespace-nowrap">{fmtT(p.t)}{p.id !== undefined ? ` · GC(${p.id})` : ''}</td>
								<td class="text-right tabular-nums">{fmtMs(p.ms)}</td>
								<td class="min-w-56 text-xs">{p.name}{p.cause ? ` (${p.cause})` : ''}{#each p.flags as f (f)}<span class="badge badge-warning badge-soft badge-xs ml-1">{f}</span>{/each}</td>
								<td class="text-right text-xs tabular-nums whitespace-nowrap">{p.before !== undefined ? `${fmt(p.before)} → ${fmt(p.after!)} / ${fmt(p.cap ?? 0, 0)}MB` : ''}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>
	</section>
{/if}

<style>
	.stat-tile {
		border: 1px solid color-mix(in oklab, var(--color-base-content) 12%, transparent);
		border-radius: var(--radius-box);
		padding: 0.5rem 0.75rem;
	}
	.stat-tile dt {
		font-size: 0.75rem;
		color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
	}
	.stat-tile dd {
		font-size: 1.05rem;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
</style>
