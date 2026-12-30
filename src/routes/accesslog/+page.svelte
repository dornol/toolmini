<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import * as UA from '#lib/useragent.js';
	import { onHandoff } from '#lib/handoff.js';
	import { resolve } from '$app/paths';
	import CopyButton from '#lib/CopyButton.svelte';
	import TimeChart, { type ChartSeries } from '#lib/TimeChart.svelte';
	import * as A from '#lib/accesslog.js';
	import type { Analysis, Finding, ParseResult, Rec, TimeUnit, EndpointStat } from '#lib/accesslog.js';

	const home = resolve('/');
	let text = $state('');
	let format = $state('');
	let unit = $state<TimeUnit | ''>('');
	let mask = $state(false);
	let selLine = $state<number | null>(null);
	let epSort = $state<'count' | 'p95' | 's5'>('count');
	let epQuery = $state('');
	let statusFilter = $state<number | null>(null);

	const SAMPLE_BUTTONS: [string, string][] = [
		['NGINX', 'nginx (시간 포함)'],
		['TOMCAT', 'Tomcat·Spring Boot'],
		['ALB', 'AWS ALB'],
		['ENVOY', 'Envoy']
	];
	async function loadSample(id: string) {
		const m = await import('#lib/accesslog-samples.js');
		text = m[id as 'NGINX' | 'TOMCAT' | 'ALB' | 'ENVOY'];
		format = '';
		unit = '';
		statusFilter = null;
		selLine = null;
	}
	async function onFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!f) return;
		text = await f.text();
		selLine = null;
	}

	const lines = $derived(text ? text.replace(/\r\n?/g, '\n').split('\n') : []);
	const parsed = $derived.by((): ParseResult | null => (text.trim() ? A.parseLog(text, { format, unit: unit || undefined }) : null));
	const a = $derived.by((): Analysis | null => (parsed && parsed.recs.length ? A.analyze(parsed) : null));
	const mk = $derived(mask && text ? A.makeMasker(text) : (s: string) => s);
	// 로그가 아니라 User-Agent 만 붙여 넣었으면 줄마다 해석
	const uaOnly = $derived(parsed && !a ? UA.uaLines(text) : null);
	const DEVICE_LABEL: Record<UA.UaInfo['device'], string> = { desktop: 'PC', mobile: '휴대폰', tablet: '태블릿', other: '기타' };

	const LEVEL: Record<Finding['level'], string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info', success: 'alert-success' };
	const LEVEL_LABEL: Record<Finding['level'], string> = { error: '문제', warning: '주의', info: '참고', success: '정상' };
	const fmtS = (s?: number) => (s === undefined ? '-' : s >= 1 ? `${s.toFixed(s >= 10 ? 1 : 2)}s` : `${+(s * 1000).toFixed(s < 0.01 ? 2 : 0)}ms`);
	const fmtN = (n: number) => n.toLocaleString('ko-KR');
	const fmtB = (b: number) => (b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)}GB` : b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)}MB` : b >= 1024 ? `${(b / 1024).toFixed(1)}KB` : `${b}B`);
	const fmtTime = (ms?: number) => (ms === undefined ? '-' : new Date(ms).toISOString().replace('T', ' ').slice(0, 19));
	const statusCls = (s?: number) => (!s ? '' : s >= 500 ? 'text-error' : s >= 400 ? 'text-warning' : s >= 300 ? 'text-info' : 'text-success');

	const countSeries = $derived.by((): ChartSeries[] => {
		if (!a || a.buckets.length < 2) return [];
		const per = a.bucketSec === 1 ? '초' : a.bucketSec === 60 ? '분' : `${a.bucketSec / 60}분`;
		return [
			{ name: `요청 수 (${per}당)`, slot: 1, mark: 'line', points: a.buckets.map((b) => ({ t: b.t, v: b.n })) },
			{ name: '4xx', slot: 3, mark: 'dot', points: a.buckets.filter((b) => b.s4).map((b) => ({ t: b.t, v: b.s4 })) },
			{ name: '5xx', slot: 2, mark: 'dot', points: a.buckets.filter((b) => b.s5).map((b) => ({ t: b.t, v: b.s5 })) }
		];
	});
	const rtSeries = $derived.by((): ChartSeries[] => {
		if (!a || !a.hasRt || a.buckets.length < 2) return [];
		return [{ name: 'p95 응답 시간', slot: 1, mark: 'line', points: a.buckets.filter((b) => b.p95 !== undefined).map((b) => ({ t: b.t, v: b.p95! * 1000 })) }];
	});

	const shownEps = $derived.by((): EndpointStat[] => {
		if (!a) return [];
		const q = epQuery.trim().toLowerCase();
		const xs = q ? a.endpoints.filter((e) => e.key.toLowerCase().includes(q)) : [...a.endpoints];
		xs.sort((x, y) => (epSort === 'count' ? y.count - x.count : epSort === 's5' ? y.s5 - x.s5 || y.count - x.count : (y.p95 ?? -1) - (x.p95 ?? -1)));
		return xs.slice(0, 100);
	});
	const filteredRecs = $derived.by((): Rec[] => {
		if (!parsed || statusFilter === null) return [];
		return parsed.recs.filter((r) => r.status === statusFilter).slice(0, 300);
	});

	function goLine(n: number) {
		selLine = n;
		requestAnimationFrame(() => document.getElementById('raw-line')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
	}
	const FORMAT_HINTS = [
		['nginx', `log_format main '$remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent "$http_referer" "$http_user_agent" $request_time $upstream_response_time';`],
		['Tomcat', '%h %l %u %t "%r" %s %b %D']
	];
	const UNIT_LABEL: Record<TimeUnit, string> = { s: '초', ms: 'ms', us: 'µs' };

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('accesslog', (h) => {
		text = h.text;
	});
</script>

<h1 class="page-title">Access log 분석</h1>
<p class="page-lead">
	nginx·Apache·Tomcat(Spring Boot)·AWS ALB·Envoy 의 access log 를 붙여 넣으면 시간대별 요청·오류 추이, 경로별 응답 시간(p50·p95·p99), 느린 요청, 많이 온 IP 와 스캐너를 보여 주고, 502·504·499 같은 응답이 왜 났는지 짚습니다. <code>/api/orders/1001</code> 같은 경로는 <code>/api/orders/&#123;n&#125;</code> 로 묶습니다. 로그는 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">Access log</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				{#each SAMPLE_BUTTONS as [id, label] (id)}
					<button class="btn btn-xs btn-soft" onclick={() => loadSample(id)}>예시: {label}</button>
				{/each}
			</div>
		</div>
		<BigText wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={text} onvalue={() => (selLine = null)} spellcheck="false" aria-label="access log" placeholder={'203.0.113.10 - - [12/Dec/2026:09:20:11 +0900] "GET /api/orders/1001 HTTP/1.1" 200 253 "-" "Mozilla/5.0 ..."'} />
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<label class="flex cursor-pointer items-center gap-2 text-sm">
				<input type="checkbox" class="toggle toggle-sm" bind:checked={mask} />
				IP 가리기
			</label>
			{#if mask && text}<CopyButton text={mk(text)} label="가린 로그 복사" />{/if}
			<label class="btn btn-xs btn-ghost border-base-300 ml-auto">파일 열기<input type="file" class="hidden" accept=".log,.txt,.json,text/*" onchange={onFile} /></label>
		</div>
		<details class="text-sm" open={!!format}>
			<summary class="text-base-content/70 cursor-pointer text-xs">형식 직접 지정 (log_format · Tomcat pattern)</summary>
			<div class="mt-2 flex flex-col gap-2">
				<textarea class="textarea h-16 w-full font-mono text-xs" bind:value={format} spellcheck="false" aria-label="로그 형식" placeholder={FORMAT_HINTS[0][1]}></textarea>
				<p class="text-base-content/70 text-xs">
					비워 두면 combined·common·ALB·Envoy·JSON 을 알아서 고릅니다. 읽지 못한 줄이 많으면 nginx.conf 의 <code>log_format</code> 줄이나 <code>server.tomcat.accesslog.pattern</code> 값을 그대로 넣으세요.
					{#each FORMAT_HINTS as [n, f] (n)}<button class="link link-hover ml-1" onclick={() => (format = f)}>{n} 예</button>{/each}
				</p>
			</div>
		</details>
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">응답 시간을 남기려면</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p>nginx: 기본 combined 에는 시간이 없습니다. <code>$request_time</code>(전체)·<code>$upstream_response_time</code>(백엔드)을 붙인 log_format 을 쓰세요. 둘의 차이로 백엔드가 느린지 클라이언트가 느린지 가릅니다.</p>
				<p>Spring Boot 내장 Tomcat: <code>server.tomcat.accesslog.enabled=true</code>, <code>server.tomcat.accesslog.pattern=%h %l %u %t "%r" %s %b %D</code>. <code>%D</code> 는 Tomcat 10.1(Spring Boot 3) 부터 µs, 그 전에는 ms 입니다. <code>%&#123;ms&#125;T</code> 는 언제나 ms 입니다.</p>
				<p>AWS ALB: S3 에 쌓인 <code>.log.gz</code> 를 풀어 넣으세요. request·target·response processing time 을 더해 응답 시간으로 씁니다.</p>
				<p>Envoy: 기본 접속 로그 형식에 이미 <code>%DURATION%</code>(ms)이 있습니다. 응답 플래그(UF·UH·UT·DC·NR …)로 실패 이유를 바로 짚고, 응답 코드 0 에 DC 는 499 로 셉니다. <code>docker logs envoy</code> 를 그대로 넣어도 Envoy 자체 로그 줄은 건너뜁니다.</p>
			</div>
		</details>
	</div>
</section>

{#if uaOnly}
	<section class="panel" aria-labelledby="uao-h">
		<div class="card-body gap-2">
			<h2 id="uao-h" class="font-semibold">User-Agent 해석 <span class="text-base-content/60 text-xs font-normal">({uaOnly.length}줄)</span></h2>
			<div class="overflow-x-auto">
				<table class="table-xs table" id="ua-only">
					<thead><tr><th>User-Agent</th><th>브라우저·도구</th><th>버전</th><th>OS</th><th>기기</th><th>종류</th></tr></thead>
					<tbody>
						{#each uaOnly as ua, i (i)}
							{const p = $derived(UA.parseUA(ua))}
							<tr>
								<td class="max-w-md font-mono text-xs break-all">{ua}</td>
								<td>{p.browser}{p.inApp ? ` (${p.inApp} 앱 안)` : ''}</td>
								<td class="font-mono">{p.version ?? '-'}</td>
								<td>{p.os}{p.osVersion ? ' ' + p.osVersion : ''}</td>
								<td>{DEVICE_LABEL[p.device]}</td>
								<td>{UA.KIND_LABEL[p.kind]}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="text-base-content/70 text-xs">User-Agent 는 보내는 쪽이 마음대로 바꿀 수 있어 참고용입니다. Chrome 110 부터는 OS 버전·기기 이름을 줄여 보내므로(예: Windows 11 도 <code>Windows NT 10.0</code>, Android 는 <code>Android 10; K</code>) 정확한 값은 Client Hints(<code>Sec-CH-UA-*</code>)로 받아야 합니다.</p>
		</div>
	</section>
{:else if parsed && !a}
	<div role="alert" class="alert alert-warning alert-soft mb-4 text-sm">읽을 수 있는 줄이 없습니다. 형식이 다르면 위의 "형식 직접 지정"에 log_format·pattern 을 넣어 주세요.</div>
{:else if parsed && a}
	<section class="panel" aria-labelledby="sum-h">
		<div class="card-body gap-3">
			<h2 id="sum-h" class="sr-only">요약</h2>
			<div class="flex flex-wrap gap-2 text-xs">
				<span class="badge badge-neutral badge-sm">{parsed.formatLabel}</span>
				<span class="badge badge-ghost badge-sm">{fmtN(a.count)}줄{parsed.skipped.length ? ` (못 읽음 ${parsed.skipped.length})` : ''}</span>
				{#if a.from !== undefined}<span class="badge badge-ghost badge-sm font-mono">{fmtTime(a.from)} ~ {fmtTime(a.to)} UTC</span>{/if}
				<span class="badge badge-ghost badge-sm">{fmtB(a.bytes)} 보냄</span>
				{#if parsed.rtSource}<span class="badge badge-ghost badge-sm">응답 시간: {parsed.rtSource}</span>{/if}
			</div>
			{#if parsed.rtUnit && parsed.rtUnit !== 's' || unit}
				<div class="flex flex-wrap items-center gap-2 text-xs">
					<span class="text-base-content/70">처리 시간 숫자의 단위 (추정: {UNIT_LABEL[parsed.rtUnit ?? 's']})</span>
					<div class="join" role="group" aria-label="시간 단위">
						{#each ['', 'us', 'ms', 's'] as u (u)}
							<button class="btn btn-xs join-item {unit === u ? 'btn-active' : ''}" onclick={() => (unit = u as TimeUnit | '')}>{u ? UNIT_LABEL[u as TimeUnit] : '자동'}</button>
						{/each}
					</div>
					<span class="text-base-content/60">Tomcat %D 는 Spring Boot 3(Tomcat 10.1)+ 에서 µs, Spring Boot 2 에서 ms</span>
				</div>
			{/if}
			<div class="stats stats-vertical sm:stats-horizontal bg-base-200 w-full">
				<div class="stat py-2"><div class="stat-title text-xs">요청</div><div class="stat-value text-2xl">{fmtN(a.count)}</div></div>
				{#each [['2', '2xx', 'text-success'], ['3', '3xx', 'text-info'], ['4', '4xx', 'text-warning'], ['5', '5xx', 'text-error']] as [k, label, cls] (k)}
					{const c = $derived(a.statusClass[k as '2'])}
					<div class="stat py-2"><div class="stat-title text-xs">{label}</div><div class="stat-value text-2xl {c ? cls : 'text-base-content/60'}">{fmtN(c)}</div><div class="stat-desc">{((c / a.count) * 100).toFixed(1)}%</div></div>
				{/each}
				{#if a.rt}
					<div class="stat py-2"><div class="stat-title text-xs">응답 시간 p50 · p95 · p99</div><div class="stat-value text-lg tabular-nums">{fmtS(a.rt.p50)} · {fmtS(a.rt.p95)} · {fmtS(a.rt.p99)}</div><div class="stat-desc">최대 {fmtS(a.rt.max)}</div></div>
				{/if}
			</div>
		</div>
	</section>

	<section class="panel" aria-labelledby="dx-h">
		<div class="card-body gap-3">
			<h2 id="dx-h" class="font-semibold">진단</h2>
			{#each a.findings as f, i (i)}
				<div class="rounded-box border-base-300 border">
					<div role="note" class="alert {LEVEL[f.level]} alert-soft rounded-b-none text-sm">
						<div class="flex w-full flex-wrap items-baseline gap-2">
							<span class="badge badge-sm">{LEVEL_LABEL[f.level]}</span>
							<strong class="break-all">{mk(f.title)}</strong>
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
									<h3 class="mb-1 text-xs font-semibold">가능한 원인 <span class="text-base-content/60 font-normal">(추정)</span></h3>
									<ul class="list-disc space-y-0.5 pl-5">
										{#each f.causes as x, j (j)}<li class="break-words">{x}</li>{/each}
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
													<code class="bg-base-200 rounded-box min-w-0 flex-1 px-2 py-1 text-xs break-all">{c.cmd}</code>
													<CopyButton text={c.cmd} />
												</div>
											</li>
										{/each}
									</ul>
									{#if f.title.startsWith('504')}<a class="link link-primary mt-2 inline-block text-xs" href="{home}nginx/">nginx 설정 도구 →</a>{/if}
								</div>
							{/if}
						</div>
					{/if}
				</div>
			{/each}
			{#if selLine !== null}
				<div id="raw-line" class="bg-base-200 rounded-box p-2 font-mono text-xs break-all">
					<span class="text-base-content/70">{selLine}번 줄:</span>
					{mk(lines[selLine - 1] ?? '')}
				</div>
			{/if}
		</div>
	</section>

	{#if countSeries.length}
		<section class="panel" aria-labelledby="ch-h">
			<div class="card-body gap-3">
				<h2 id="ch-h" class="font-semibold">시간대별 추이 <span class="text-base-content/60 text-xs font-normal">(첫 요청부터 지난 시간, {a.bucketSec}초 단위)</span></h2>
				<TimeChart title="요청 수와 오류" unit="건" series={countSeries} height={180} />
				{#if rtSeries.length}<TimeChart title="응답 시간 p95" unit="ms" series={rtSeries} height={160} />{/if}
			</div>
		</section>
	{/if}

	<section class="panel" aria-labelledby="st-h">
		<div class="card-body gap-3">
			<h2 id="st-h" class="font-semibold">상태 코드</h2>
			<div class="flex flex-wrap gap-2">
				{#each a.statuses as s (s.code)}
					<button class="btn btn-sm {statusFilter === s.code ? 'btn-primary' : 'btn-ghost border-base-300'}" onclick={() => (statusFilter = statusFilter === s.code ? null : s.code)}>
						<span class="font-mono {statusFilter === s.code ? '' : statusCls(s.code)}">{s.code}</span><span class="tabular-nums">{fmtN(s.count)}</span>
					</button>
				{/each}
			</div>
			{#if statusFilter !== null}
				<div class="max-h-80 overflow-auto">
					<table class="table-xs table">
						<thead><tr><th class="text-right">줄</th><th>시각</th><th>IP</th><th>요청</th>{#if a.hasRt}<th class="text-right">시간</th>{/if}{#if a.hasUpstream}<th class="text-right">백엔드</th>{/if}<th>비고</th></tr></thead>
						<tbody>
							{#each filteredRecs as r (r.n)}
								<tr>
									<td class="text-right tabular-nums"><button class="link link-hover" onclick={() => goLine(r.n)}>{r.n}</button></td>
									<td class="font-mono whitespace-nowrap">{r.t ? fmtTime(r.t).slice(11) : '-'}</td>
									<td class="font-mono">{mk(r.ip ?? '-')}</td>
									<td class="max-w-md font-mono break-all">{r.method} {r.path}{r.query ? '?' + r.query : ''}</td>
									{#if a.hasRt}<td class="text-right tabular-nums">{fmtS(r.rt)}</td>{/if}
									{#if a.hasUpstream}<td class="text-right tabular-nums">{fmtS(r.urt)}</td>{/if}
									<td class="text-xs">{r.note ?? (r.ustatus ? `백엔드 ${r.ustatus}` : '')}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>
	</section>

	<section class="panel" aria-labelledby="ep-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="ep-h" class="font-semibold">경로별 <span class="text-base-content/60 text-xs font-normal">({a.endpoints.length}개)</span></h2>
				<input class="input input-xs ml-auto w-48" bind:value={epQuery} placeholder="경로 찾기" aria-label="경로 찾기" />
				<div class="join" role="group" aria-label="정렬">
					<button class="btn btn-xs join-item {epSort === 'count' ? 'btn-active' : ''}" onclick={() => (epSort = 'count')}>많은 순</button>
					{#if a.hasRt}<button class="btn btn-xs join-item {epSort === 'p95' ? 'btn-active' : ''}" onclick={() => (epSort = 'p95')}>느린 순 (p95)</button>{/if}
					<button class="btn btn-xs join-item {epSort === 's5' ? 'btn-active' : ''}" onclick={() => (epSort = 's5')}>5xx 순</button>
				</div>
			</div>
			<div class="max-h-[28rem] overflow-auto">
				<table class="table-xs table">
					<thead>
						<tr><th>요청</th><th class="text-right">건수</th><th class="text-right">4xx</th><th class="text-right">5xx</th>{#if a.hasRt}<th class="text-right">p50</th><th class="text-right">p95</th><th class="text-right">p99</th><th class="text-right">최대</th>{/if}<th class="text-right">평균 크기</th></tr>
					</thead>
					<tbody>
						{#each shownEps as e (e.key)}
							<tr>
								<td class="max-w-md font-mono break-all"><span class="text-base-content/60">{e.method}</span> {e.path}</td>
								<td class="text-right tabular-nums">{fmtN(e.count)}</td>
								<td class="text-right tabular-nums {e.s4 ? 'text-warning' : 'text-base-content/60'}">{e.s4}</td>
								<td class="text-right tabular-nums {e.s5 ? 'text-error font-semibold' : 'text-base-content/60'}">{e.s5}</td>
								{#if a.hasRt}
									<td class="text-right tabular-nums">{fmtS(e.p50)}</td>
									<td class="text-right tabular-nums {(e.p95 ?? 0) >= 1 ? 'text-warning font-semibold' : ''}">{fmtS(e.p95)}</td>
									<td class="text-right tabular-nums">{fmtS(e.p99)}</td>
									<td class="text-right tabular-nums">{fmtS(e.max)}</td>
								{/if}
								<td class="text-right tabular-nums">{fmtB(Math.round(e.bytes / e.count))}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>
	</section>

	{#if a.slow.length}
		<section class="panel" aria-labelledby="slow-h">
			<div class="card-body gap-3">
				<h2 id="slow-h" class="font-semibold">느린 요청 {a.slow.length}개</h2>
				{#if a.hasUpstream}<p class="text-base-content/70 text-xs">전체 시간이 백엔드 시간보다 훨씬 길면 클라이언트 쪽(느린 망·큰 업로드)이, 둘이 비슷하면 백엔드가 느린 것입니다.</p>{/if}
				<div class="max-h-96 overflow-auto">
					<table class="table-xs table">
						<thead><tr><th class="text-right">시간</th>{#if a.hasUpstream}<th class="text-right">백엔드</th>{/if}<th>상태</th><th>요청</th><th>시각</th><th class="text-right">줄</th></tr></thead>
						<tbody>
							{#each a.slow as r (r.n)}
								<tr>
									<td class="text-right font-semibold tabular-nums">{fmtS(r.rt)}</td>
									{#if a.hasUpstream}<td class="text-right tabular-nums">{fmtS(r.urt)}</td>{/if}
									<td class="font-mono {statusCls(r.status)}">{r.status ?? '-'}</td>
									<td class="max-w-md font-mono break-all">{r.method} {r.path}{r.query ? '?' + r.query : ''}</td>
									<td class="font-mono whitespace-nowrap">{r.t ? fmtTime(r.t).slice(11) : '-'}</td>
									<td class="text-right"><button class="link link-hover" onclick={() => goLine(r.n)}>{r.n}</button></td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	{/if}

	<section class="panel" aria-labelledby="ip-h">
		<div class="card-body gap-3">
			<h2 id="ip-h" class="font-semibold">IP · User-Agent</h2>
			<div class="grid gap-4 lg:grid-cols-2">
				<div class="max-h-96 overflow-auto">
					<table class="table-xs table">
						<thead><tr><th>IP</th><th class="text-right">건수</th><th class="text-right">4xx</th><th class="text-right">5xx</th><th class="text-right">초당 최대</th><th class="text-right">취약 경로</th></tr></thead>
						<tbody>
							{#each a.ips.slice(0, 50) as x (x.ip)}
								<tr>
									<td class="font-mono" title={x.ua}>{mk(x.ip)}</td>
									<td class="text-right tabular-nums">{fmtN(x.count)}</td>
									<td class="text-right tabular-nums">{x.s4}</td>
									<td class="text-right tabular-nums">{x.s5}</td>
									<td class="text-right tabular-nums">{x.peakPerSec}</td>
									<td class="text-right tabular-nums {x.scan ? 'text-warning font-semibold' : 'text-base-content/60'}">{x.scan}</td>
								</tr>
							{/each}
						</tbody>
					</table>
					{#if a.ips.length}<a class="link link-primary mt-2 inline-block text-xs" href="{home}ip/">IP 대역 계산 도구 →</a>{/if}
				</div>
				<div class="max-h-96 overflow-auto">
					{#if a.uas.length}
						<div class="mb-2 grid gap-2 text-xs sm:grid-cols-2" id="ua-summary">
							<div>
								<p class="font-semibold">누가 보냈나</p>
								{#each a.uaSummary.kinds as [k, c] (k)}<p class="flex justify-between gap-2"><span>{UA.KIND_LABEL[k]}</span><span class="tabular-nums">{fmtN(c)}</span></p>{/each}
								{#if a.uaSummary.inApps.length}<p class="text-base-content/60 mt-1">앱 안 브라우저: {a.uaSummary.inApps.map(([n, c]) => `${n} ${fmtN(c)}`).join(', ')}</p>{/if}
							</div>
							<div>
								<p class="font-semibold">브라우저 · OS (사람만)</p>
								{#each a.uaSummary.browsers.slice(0, 6) as [n, c] (n)}<p class="flex justify-between gap-2"><span>{n}</span><span class="tabular-nums">{fmtN(c)}</span></p>{/each}
								<p class="text-base-content/60 mt-1">{a.uaSummary.oses.slice(0, 4).map(([n, c]) => `${n} ${fmtN(c)}`).join(' · ')}{a.uaSummary.devices.length ? ' / ' + a.uaSummary.devices.map(([n, c]) => `${n} ${fmtN(c)}`).join(' · ') : ''}</p>
							</div>
						</div>
					{/if}
					<table class="table-xs table">
						<thead><tr><th>User-Agent</th><th class="text-right">건수</th></tr></thead>
						<tbody>
							{#each a.uas as [ua, c] (ua)}
								{const p = $derived(UA.parseUA(ua))}
								<tr><td class="text-xs break-all"><span class="badge badge-xs badge-ghost mr-1">{p.browser}{p.major ? ' ' + p.major : ''}{p.kind === 'browser' && p.os !== 'Other' ? ' · ' + p.os : ''}</span><span class="font-mono">{ua}</span></td><td class="text-right tabular-nums">{fmtN(c)}</td></tr>
							{:else}
								<tr><td colspan="2" class="text-base-content/60">이 형식에는 User-Agent 가 없습니다.</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</div>
	</section>
{/if}
