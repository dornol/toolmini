<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import * as M from '#lib/metrics.js';
	import type { HttpRow } from '#lib/metrics.js';

	let cur = $state('');
	let prev = $state('');
	let showPrev = $state(false);

	async function loadSample(which: 'busy' | 'diff') {
		const s = await import('#lib/metrics-samples.js');
		if (which === 'busy') {
			cur = s.BUSY;
			prev = '';
			showPrev = false;
		} else {
			cur = s.AFTER;
			prev = s.BUSY;
			showPrev = true;
		}
	}
	async function onFile(e: Event, to: 'cur' | 'prev') {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!f) return;
		if (to === 'cur') cur = await f.text();
		else prev = await f.text();
	}

	const parsedCur = $derived(cur.trim() ? M.parse(cur) : null);
	const parsedPrev = $derived(showPrev && prev.trim() ? M.parse(prev) : null);
	const r = $derived(parsedCur && (parsedCur.samples.length || parsedCur.names) ? M.analyze(parsedCur, parsedPrev ?? undefined) : null);

	type SortKey = 'count' | 'errors' | 'p99' | 'avg' | 'max';
	let sortKey = $state<SortKey>('count');
	let hideActuator = $state(true);
	const val = (h: HttpRow, k: SortKey) => (k === 'errors' ? h.errors5xx * 1e6 + h.errors4xx : k === 'p99' ? (h.p99 ?? h.max ?? 0) : ((k === 'count' ? h.count : h[k]) ?? 0));
	const httpRows = $derived(r ? r.http.filter((h) => !hideActuator || !h.uri.startsWith('/actuator')).sort((a, b) => val(b, sortKey) - val(a, sortKey)) : []);
	const hasQ = $derived(r?.http.some((h) => h.quantileSource) ?? false);

	let catQ = $state('');
	const cat = $derived(parsedCur ? M.catalog(parsedCur) : []);
	const catShown = $derived(catQ.trim() ? cat.filter((c) => (c.name + ' ' + c.help).toLowerCase().includes(catQ.trim().toLowerCase())) : cat);

	const LV: Record<M.Level, string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info', ok: 'alert-success' };
	const S = M.fmtSec;
	const B = M.fmtBytes;
	const ratio = (a?: number, b?: number) => (a !== undefined && b ? Math.min(100, (a / b) * 100) : 0);
	const barCls = (p: number) => (p >= 100 ? 'progress-error' : p >= 80 ? 'progress-warning' : 'progress-success');

	onHandoff('metrics', (h) => {
		if (h.target === 'prev') {
			prev = h.text;
			showPrev = true;
		} else cur = h.text;
	});
</script>

{#snippet bar(label: string, a: number | undefined, b: number | undefined, text: string)}
	{@const p = ratio(a, b)}
	<div class="flex flex-col gap-1">
		<div class="flex justify-between text-xs"><span>{label}</span><span class="font-mono">{text}</span></div>
		<progress class="progress {barCls(p)} w-full" value={p} max="100" aria-label={label}></progress>
	</div>
{/snippet}

{#snippet httpTable(rows: HttpRow[], id: string)}
	<div class="overflow-x-auto">
		<table class="table-sm table" {id}>
			<thead>
				<tr>
					<th>요청</th>
					<th class="text-right">건수</th>
					<th class="text-right">5xx</th>
					<th class="text-right">4xx</th>
					<th class="text-right">평균</th>
					{#if hasQ}<th class="text-right">p50</th><th class="text-right">p95</th><th class="text-right">p99</th>{/if}
					<th class="text-right" title="최근 약 2분 안의 최대 (시간이 지나면 0 으로 줄어듦)">최근 최대</th>
					<th>예외</th>
				</tr>
			</thead>
			<tbody>
				{#each rows as h (h.method + h.uri)}
					<tr class={h.errors5xx ? 'bg-error/5' : ''}>
						<td class="font-mono text-xs whitespace-nowrap"><span class="text-base-content/60">{h.method}</span> {h.uri || '(태그로 거른 값)'}</td>
						<td class="text-right font-mono">{h.count}</td>
						<td class="text-right font-mono {h.errors5xx ? 'text-error font-semibold' : 'text-base-content/60'}">{h.errors5xx}</td>
						<td class="text-right font-mono {h.errors4xx ? 'text-warning' : 'text-base-content/60'}">{h.errors4xx}</td>
						<td class="text-right font-mono">{h.avg !== undefined ? S(h.avg) : ''}</td>
						{#if hasQ}
							<td class="text-right font-mono">{h.p50 !== undefined ? S(h.p50) : ''}</td>
							<td class="text-right font-mono">{h.p95 !== undefined ? S(h.p95) : ''}</td>
							<td class="text-right font-mono {h.p99 !== undefined && h.p99 >= 1 ? 'text-warning font-semibold' : ''}">{h.p99 !== undefined ? (h.p99Over ? '> ' : '') + S(h.p99) : ''}</td>
						{/if}
						<td class="text-right font-mono">{h.max !== undefined ? S(h.max) : ''}</td>
						<td class="text-xs">{Object.entries(h.exceptions).map(([e, n]) => `${e} ${n}`).join(', ')}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/snippet}

<h1 class="page-title">Actuator 메트릭 분석</h1>
<p class="page-lead">
	Spring Boot <code>/actuator/prometheus</code>(Prometheus·OpenMetrics) 또는 <code>/actuator/metrics</code> JSON 을 붙여 넣으면 URI 별 요청 수·오류·응답 시간(p50·p95·p99), HikariCP 커넥션 풀, Tomcat 스레드, JVM 메모리·GC·스레드, 로그 레벨 개수를 정리하고 바닥난 자원을 짚습니다. 조금 뒤에 한 번 더 찍어 함께 넣으면 그 사이 증가량으로 봅니다. 값은 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">메트릭</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('busy')}>예시: 부하 중</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('diff')}>예시: 두 번 찍어 비교</button>
				<label class="btn btn-xs btn-ghost">파일 열기<input type="file" class="hidden" accept=".txt,.prom,.json,text/plain,application/json" onchange={(e) => onFile(e, 'cur')} /></label>
			</div>
		</div>
		<BigText id="m-cur" class="textarea h-40 w-full font-mono text-xs" bind:value={cur} spellcheck="false" aria-label="지금 메트릭" placeholder={'curl -s localhost:8080/actuator/prometheus 결과\n# HELP hikaricp_connections_active Active connections\n# TYPE hikaricp_connections_active gauge\nhikaricp_connections_active{pool="HikariPool-1"} 10.0'} />
		<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={showPrev} />이전 스냅숏과 비교 (카운터·히스토그램을 그 사이 증가량으로)</label>
		{#if showPrev}
			<div class="flex items-center gap-2 text-sm"><span>이전 스냅숏</span><label class="btn btn-xs btn-ghost ml-auto">파일 열기<input type="file" class="hidden" accept=".txt,.prom,text/plain" onchange={(e) => onFile(e, 'prev')} /></label></div>
			<BigText id="m-prev" class="textarea h-28 w-full font-mono text-xs" bind:value={prev} spellcheck="false" aria-label="이전 메트릭" placeholder="몇 초~몇 분 전에 찍은 같은 앱의 /actuator/prometheus" />
		{/if}
		{#if parsedCur?.errors.length}<p class="text-warning text-sm">읽지 못한 줄: <code>{parsedCur.errors.join(' / ')}</code></p>{/if}
		<details class="text-sm">
			<summary class="cursor-pointer">/actuator/prometheus 켜는 법</summary>
			<pre class="output mt-2 text-xs">// build.gradle.kts
runtimeOnly("io.micrometer:micrometer-registry-prometheus")

# application.yml
management:
  endpoints.web.exposure.include: health,prometheus
  metrics.distribution.percentiles-histogram:
    http.server.requests: true   # p95·p99
server.tomcat.mbeanregistry.enabled: true  # Tomcat 스레드 메트릭

# 찍기 (운영에서는 관리 포트·인증 뒤에 두세요)
curl -s localhost:8080/actuator/prometheus > now.prom</pre>
		</details>
	</div>
</section>

{#if r}
	<section class="panel mt-4" aria-labelledby="f-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="f-h" class="font-semibold">진단</h2>
				<span class="badge badge-ghost">{r.format === 'openmetrics' ? 'OpenMetrics' : r.format === 'prometheus' ? 'Prometheus' : '/actuator/metrics JSON'}</span>
				<span class="badge badge-ghost">메트릭 {r.counts.families}종 · 샘플 {r.counts.samples}</span>
				{#if r.interval}<span class="badge badge-primary badge-soft">비교 구간 {S(r.interval)}</span>{/if}
				{#if r.app.uptime !== undefined}<span class="badge badge-ghost">가동 {S(r.app.uptime)}</span>{/if}
				{#if r.app.jvm}<span class="badge badge-ghost">{r.app.jvm}</span>{/if}
			</div>
			<ul class="flex flex-col gap-1" id="m-findings">
				{#each r.findings as f, i (i)}
					<li class="alert {LV[f.level]} alert-soft block py-2 text-sm">
						<span class="font-semibold">{f.area}</span> · {f.msg}
						{#if f.hint}<div class="text-base-content/70 mt-1 text-xs">{f.hint}</div>{/if}
					</li>
				{/each}
			</ul>
		</div>
	</section>

	{#if r.pools.length || r.tomcat || r.heap}
		<div class="mt-4 grid gap-4 lg:grid-cols-3">
			{#each r.pools as p (p.name)}
				<section class="panel">
					<div class="card-body gap-3">
						<h2 class="font-semibold">DB 커넥션 풀 <span class="font-mono text-sm font-normal">{p.name}</span></h2>
						{@render bar('사용 중 / 최대', p.active, p.max, `${p.active ?? '?'} / ${p.max ?? '?'}`)}
						<div class="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
							<span>대기 스레드</span><span class="text-right font-mono {p.pending ? 'text-error font-semibold' : ''}">{p.pending ?? '-'}</span>
							<span>유휴</span><span class="text-right font-mono">{p.idle ?? '-'}</span>
							<span>얻기 시간 초과</span><span class="text-right font-mono {p.timeouts ? 'text-error font-semibold' : ''}">{p.timeouts ?? '-'}</span>
							<span>얻기 평균·최대</span><span class="text-right font-mono">{p.acquireAvg !== undefined ? S(p.acquireAvg) : '-'} · {p.acquireMax !== undefined ? S(p.acquireMax) : '-'}</span>
							<span>빌려 쓴 시간 평균·최대</span><span class="text-right font-mono">{p.usageAvg !== undefined ? S(p.usageAvg) : '-'} · {p.usageMax !== undefined ? S(p.usageMax) : '-'}</span>
						</div>
					</div>
				</section>
			{/each}
			{#if r.tomcat}
				<section class="panel">
					<div class="card-body gap-3">
						<h2 class="font-semibold">Tomcat 요청 스레드</h2>
						{#if r.tomcat.max}
							{@render bar('처리 중 / 최대', r.tomcat.busy, r.tomcat.max, `${r.tomcat.busy ?? '?'} / ${r.tomcat.max}`)}
							<p class="text-base-content/70 text-xs">만들어 둔 스레드 {r.tomcat.current ?? '?'}개{r.activeRequests !== undefined ? ` · 처리 중 요청 ${r.activeRequests}` : ''}</p>
						{:else}
							<p class="text-sm">스레드 메트릭 없음 (server.tomcat.mbeanregistry.enabled=true)</p>
						{/if}
						{#each r.executors.filter((e) => e.active || e.queued) as e (e.name)}
							{@render bar(`@Async ${e.name}`, e.active, e.max, `${e.active}/${e.max} · 대기 ${e.queued}`)}
						{/each}
					</div>
				</section>
			{/if}
			{#if r.heap}
				<section class="panel">
					<div class="card-body gap-3">
						<h2 class="font-semibold">JVM 메모리</h2>
						{@render bar('힙 사용 / 최대', r.heap.used, r.heap.max, `${B(r.heap.used)} / ${B(r.heap.max)}`)}
						{#if r.gcLive?.max && r.gcLive.live > 0}{@render bar('GC 뒤 남은 Old (live)', r.gcLive.live, r.gcLive.max, `${B(r.gcLive.live)} / ${B(r.gcLive.max)}`)}{/if}
						<table class="table-xs table">
							<tbody>
								{#each r.memPools as m (m.area + m.id)}
									<tr><td>{m.id}</td><td class="text-right font-mono whitespace-nowrap">{B(m.used)}</td><td class="text-base-content/60 text-right font-mono whitespace-nowrap">{m.max && m.max > 0 ? `/ ${B(m.max)}` : ''}</td></tr>
								{/each}
							</tbody>
						</table>
						{#if r.threads}<p class="text-sm">스레드 {r.threads.live}개 (최대 {r.threads.peak}) · {Object.entries(r.threads.states).filter(([, n]) => n).map(([s, n]) => `${s} ${n}`).join(' · ')}</p>{/if}
					</div>
				</section>
			{/if}
		</div>
	{/if}

	{#if r.http.length}
		<section class="panel mt-4" aria-labelledby="h-h">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="h-h" class="font-semibold">HTTP 요청 {r.interval ? '(그 사이)' : '(가동 이후 누적)'}</h2>
					<div class="join ml-auto" role="group" aria-label="정렬">
						{#each [['count', '건수'], ['errors', '오류'], ['p99', hasQ ? 'p99' : '최대'], ['avg', '평균']] as [k, l] (k)}
							<button class="btn btn-xs join-item {sortKey === k ? 'btn-active' : ''}" onclick={() => (sortKey = k as SortKey)}>{l}</button>
						{/each}
					</div>
					<label class="flex cursor-pointer items-center gap-1 text-xs"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={hideActuator} />/actuator 숨김</label>
				</div>
				{@render httpTable(httpRows, 'm-http')}
				{#if hasQ}<p class="text-base-content/60 text-xs">p50·p95·p99 는 히스토그램 버킷에서 Prometheus histogram_quantile 과 같은 방법(버킷 안 선형 보간)으로 추정한 값이라 최대보다 조금 클 수 있습니다.</p>{/if}
			</div>
		</section>
	{/if}

	{#if r.httpClient.length}
		<section class="panel mt-4" aria-labelledby="hc-h">
			<div class="card-body gap-3">
				<h2 id="hc-h" class="font-semibold">밖으로 나간 HTTP 호출 (RestClient·RestTemplate·WebClient)</h2>
				{@render httpTable(r.httpClient, 'm-client')}
			</div>
		</section>
	{/if}

	<div class="mt-4 grid gap-4 lg:grid-cols-2">
		{#if r.gc.length}
			<section class="panel">
				<div class="card-body gap-2">
					<h2 class="font-semibold">GC 멈춤</h2>
					<table class="table-sm table">
						<thead><tr><th>GC · 원인</th><th class="text-right">횟수</th><th class="text-right">합계</th><th class="text-right">최근 최대</th></tr></thead>
						<tbody>
							{#each r.gc as g, i (i)}
								<tr><td class="text-xs">{g.name} · {g.cause}<span class="text-base-content/60"> ({g.action})</span></td><td class="text-right font-mono">{g.count}</td><td class="text-right font-mono">{S(g.sum)}</td><td class="text-right font-mono">{g.max !== undefined ? S(g.max) : ''}</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			</section>
		{/if}
		{#if Object.keys(r.logs).length || r.caches.length}
			<section class="panel">
				<div class="card-body gap-2">
					{#if Object.keys(r.logs).length}
						<h2 class="font-semibold">로그 줄 수 {r.interval ? '(그 사이)' : ''}</h2>
						<div class="flex flex-wrap gap-2">
							{#each ['error', 'warn', 'info', 'debug', 'trace'].filter((l) => r.logs[l] !== undefined) as l (l)}
								<span class="badge {l === 'error' && r.logs[l] ? 'badge-error' : l === 'warn' && r.logs[l] ? 'badge-warning' : 'badge-ghost'}">{l.toUpperCase()} {r.logs[l]}</span>
							{/each}
						</div>
					{/if}
					{#if r.caches.length}
						<h2 class="mt-2 font-semibold">캐시</h2>
						<table class="table-sm table">
							<tbody>
								{#each r.caches as c (c.name)}
									<tr><td>{c.name}</td><td class="text-right font-mono">적중 {c.hits + c.misses ? Math.round((c.hits / (c.hits + c.misses)) * 100) : 0}%</td><td class="text-right font-mono">{c.hits}/{c.hits + c.misses}</td><td class="text-right font-mono">{c.size ?? ''}</td></tr>
								{/each}
							</tbody>
						</table>
					{/if}
				</div>
			</section>
		{/if}
	</div>

	{#if cat.length || parsedCur?.names}
		<section class="panel mt-4" aria-labelledby="c-h">
			<div class="card-body gap-2">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="c-h" class="font-semibold">모든 메트릭</h2>
					<input class="input input-sm ml-auto w-64" bind:value={catQ} placeholder="이름·설명 찾기" aria-label="메트릭 찾기" />
				</div>
				{#if parsedCur?.names}
					<div class="flex flex-wrap gap-1">{#each parsedCur.names as n (n)}<code class="badge badge-ghost badge-sm">{n}</code>{/each}</div>
				{:else}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<div class="max-h-96 overflow-auto" tabindex="0" aria-label="메트릭 목록">
						<table class="table-xs table">
							<thead><tr><th>이름</th><th>종류</th><th class="text-right">샘플</th><th>값 · 설명</th></tr></thead>
							<tbody>
								{#each catShown as c (c.name)}
									<tr><td class="font-mono">{c.name}</td><td>{c.type}</td><td class="text-right">{c.samples}</td><td class="text-base-content/70">{c.first !== undefined ? `${c.first} · ` : ''}{c.help}</td></tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</div>
		</section>
	{/if}
{/if}
