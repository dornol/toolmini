<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import { resolve } from '$app/paths';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as S from '#lib/springlog.js';
	import type { Analysis, StageId, Status, Finding, StartupReport } from '#lib/springlog.js';
	import { causeChain } from '#lib/jvmtrace.js';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import CirclePause from '@lucide/svelte/icons/circle-pause';
	import CircleDashed from '@lucide/svelte/icons/circle-dashed';
	import CircleMinus from '@lucide/svelte/icons/circle-minus';

	const home = resolve('/');
	let text = $state('');
	let mask = $state(false);
	let runIdx = $state(0);
	let logFilter = $state<'key' | 'warn' | 'all'>('key');
	let selLine = $state<number | null>(null);
	let beanSort = $state<'self' | 'ms'>('self');

	const SAMPLE_BUTTONS: [string, string][] = [
		['OK', '성공'],
		['SLOW', '느린 시작'],
		['MISSING', '빈 없음'],
		['CYCLE', '순환 참조'],
		['PORT', '포트 충돌'],
		['DBAUTH', 'DB 로그인 실패'],
		['PLACEHOLDER', '설정 값 없음'],
		['JAVA', 'Java 버전'],
		['STARTUP', '/actuator/startup']
	];
	async function loadSample(id: string) {
		const m = await import('#lib/springlog-samples.js');
		text = id === 'STARTUP' ? JSON.stringify(JSON.parse(m.STARTUP), null, 1) : m.SAMPLES.find((s) => s.id === id)!.text;
		runIdx = 0;
		selLine = null;
	}
	async function onFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!f) return;
		text = await f.text();
		runIdx = 0;
		selLine = null;
	}

	const isStartup = $derived(S.looksLikeStartupJson(text));
	const startup = $derived.by((): StartupReport | { error: string } | null => {
		if (!isStartup) return null;
		try {
			return S.parseStartup(text);
		} catch (e) {
			return { error: (e as Error).message };
		}
	});
	const runs = $derived(text.trim() && !isStartup ? S.splitRuns(text) : []);
	const run = $derived(runs[Math.min(runIdx, runs.length - 1)] ?? '');
	const a = $derived.by((): Analysis | null => {
		if (!run) return null;
		const r = S.analyze(run);
		const any = r.lines.some((l) => l.level) || r.report || r.exception;
		return any ? r : null;
	});
	const mk = $derived(mask && text ? S.makeMasker(text) : (s: string) => s);

	const STATUS: Record<Status, { label: string; cls: string }> = {
		ok: { label: '통과', cls: 'text-success' },
		fail: { label: '실패', cls: 'text-error' },
		stopped: { label: '로그 끝남', cls: 'text-warning' },
		none: { label: '로그 없음', cls: 'text-base-content/60' },
		unreached: { label: '도달 못함', cls: 'text-base-content/60' }
	};
	const LEVEL: Record<Finding['level'], string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info', success: 'alert-success' };
	const LEVEL_LABEL: Record<Finding['level'], string> = { error: '문제', warning: '주의', info: '참고', success: '정상' };
	const stageLabel = (id: StageId) => S.STAGES.find((s) => s.id === id)!.label;

	function headline(r: Analysis): { cls: string; text: string } {
		if (r.outcome === 'success') return { cls: 'alert-success', text: `시작 완료${r.info.startedIn !== undefined ? ` (${r.info.startedIn}초)` : ''}` };
		if (r.outcome === 'fail' && r.where) return { cls: 'alert-error', text: `${stageLabel(r.where)} 단계에서 시작 실패` };
		return { cls: 'alert-warning', text: `${r.where ? stageLabel(r.where) + ' 단계에서 ' : ''}로그가 끝남 (시작 완료·실패 보고 없음)` };
	}
	function goLine(n: number) {
		selLine = n;
		const l = a?.lines[n - 1];
		if (logFilter === 'key' && !l?.key) logFilter = 'all';
		if (logFilter === 'warn' && !(l?.level === 'WARN' || l?.level === 'ERROR')) logFilter = 'all';
		requestAnimationFrame(() => document.getElementById(`ln-${n}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
	}
	const shownLines = $derived.by(() => {
		if (!a) return [];
		if (logFilter === 'all') return a.lines;
		if (logFilter === 'warn') {
			// 경고·오류 줄과 그에 이어지는 줄(스택)
			const out = [];
			let on = false;
			for (const l of a.lines) {
				if (!l.cont) on = l.level === 'WARN' || l.level === 'ERROR' || l.level === 'FATAL';
				if (on || l.key) out.push(l);
			}
			return out;
		}
		return a.lines.filter((l) => l.key || l.level === 'ERROR');
	});
	const chain = $derived(a?.exception ? causeChain(a.exception) : []);
	const LV_CLS: Record<string, string> = { ERROR: 'text-error', FATAL: 'text-error', WARN: 'text-warning' };
	const fmt = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}초` : `${Math.round(ms)}ms`);
	const sortedBeans = $derived(startup && !('error' in startup) ? [...startup.beans].sort((x, y) => (beanSort === 'self' ? y.self - x.self : y.ms - x.ms)).slice(0, 40) : []);
	const topSteps = $derived.by(() => {
		if (!startup || 'error' in startup) return [];
		const m = new Map<string, { name: string; n: number; ms: number; self: number }>();
		for (const s of startup.steps) {
			const x = m.get(s.name) ?? { name: s.name, n: 0, ms: 0, self: 0 };
			x.n++;
			x.self += Math.max(0, s.self);
			m.set(s.name, x);
		}
		return [...m.values()].sort((p, q) => q.self - p.self).slice(0, 12);
	});
	const STEP_KO: Record<string, string> = {
		'spring.beans.instantiate': '빈 만들기',
		'spring.beans.smart-initialize': 'SmartInitializingSingleton',
		'spring.context.refresh': '컨텍스트 refresh',
		'spring.context.beans.post-process': 'BeanFactory 후처리',
		'spring.context.config-classes.parse': '설정 클래스 읽기',
		'spring.context.config-classes.enhance': '설정 클래스 프록시',
		'spring.context.component-classes.register': '컴포넌트 등록',
		'spring.boot.application.starting': '시작',
		'spring.boot.application.environment-prepared': '환경(설정) 준비',
		'spring.boot.application.context-prepared': '컨텍스트 준비',
		'spring.boot.application.context-loaded': '컨텍스트 읽기',
		'spring.boot.application.started': '시작됨',
		'spring.boot.application.ready': '준비 완료',
		'spring.data.repository.scanning': '리포지토리 찾기',
		'spring.data.repository.init': '리포지토리 만들기',
		'spring.boot.webserver.create': '웹 서버 만들기'
	};
	const shortType = (t?: string) => t?.replace(/^(?:[a-z]\w*\.)+/, '') ?? '';

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('spring-startup', (h) => {
		text = h.text;
	});
</script>

<h1 class="page-title">Spring Boot 시작 로그 분석</h1>
<p class="page-lead">
	앱이 뜨지 않을 때 콘솔 출력을 붙여 넣으면 실행 → 설정 → 빈 정의 → 웹 서버 준비 → 데이터베이스 → 빈 만들기 → 웹 서버 시작 순서로 어디까지 갔고 어디서 멈췄는지 보여 줍니다. <code>APPLICATION FAILED TO START</code> 보고와 예외의 원인 사슬을 함께 읽어 로그에서 <strong>확인한 사실</strong>과 <strong>추정한 원인</strong>을 나눠 적습니다. 시작이 느리면 시간이 걸린 곳을, <code>/actuator/startup</code> JSON 을 넣으면 빈마다 걸린 시간을 보여 줍니다. 로그는 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">시작 로그 또는 /actuator/startup JSON</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				{#each SAMPLE_BUTTONS as [id, label] (id)}
					<button class="btn btn-xs btn-soft" onclick={() => loadSample(id)}>예시: {label}</button>
				{/each}
			</div>
		</div>
		<BigText wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={text} oninput={() => { runIdx = 0; selLine = null; }} spellcheck="false" aria-label="시작 로그" placeholder={'  .   ____          _            __ _ _\n :: Spring Boot ::               (v3.5.0)\n2026-01-01T09:00:00.000+09:00  INFO 1234 --- [demo] [           main] c.e.DemoApplication : Starting DemoApplication using Java 21 ...\n...\nAPPLICATION FAILED TO START'} />
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<label class="flex cursor-pointer items-center gap-2 text-sm">
				<input type="checkbox" class="toggle toggle-sm" bind:checked={mask} />
				DB 호스트·IP·계정 가리기
			</label>
			{#if mask && text && !isStartup}<CopyButton text={mk(text)} label="가린 로그 복사" />{/if}
			<label class="btn btn-xs btn-ghost border-base-300 ml-auto">파일 열기<input type="file" class="hidden" accept=".log,.txt,.json,text/*" onchange={onFile} /></label>
		</div>
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">로그 얻는 법</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p>시작할 때 나온 출력 전체(배너부터 마지막 줄까지)를 넣으세요. <code>java -jar app.jar 2&gt;&amp;1 | tee start.log</code>, 컨테이너는 <code>docker logs 컨테이너</code>·<code>kubectl logs 파드 --previous</code>(재시작 전 로그).</p>
				<p>Spring Boot 2.x·3.x·4.x 기본 형식, 구조화 로그(JSON), docker compose·kubectl --timestamps 접두어를 읽습니다. 여러 번 시작한 로그는 실행마다 나눠 봅니다.</p>
				<p>빈마다 걸린 시간: <code>SpringApplication.setApplicationStartup(new BufferingApplicationStartup(4096))</code> 을 넣고 <code>management.endpoints.web.exposure.include=startup</code> 뒤 <code>curl -X POST localhost:8080/actuator/startup</code> 결과를 붙여 넣으세요.</p>
			</div>
		</details>
	</div>
</section>

{#if startup}
	{#if 'error' in startup}
		<div role="alert" class="alert alert-error alert-soft mb-4 text-sm">JSON 을 읽지 못했습니다: {startup.error}</div>
	{:else}
		<section class="panel" aria-labelledby="su-h">
			<div class="card-body gap-3">
				<h2 id="su-h" class="font-semibold">/actuator/startup: 단계 {startup.steps.length}개{startup.boot ? ` · Spring Boot ${startup.boot}` : ''} · 전체 {fmt(startup.total)}</h2>
				<p class="text-base-content/70 text-xs">자기 시간 = 그 단계 시간에서 안에 든 하위 단계(의존하는 빈 만들기 등) 시간을 뺀 것. 빈은 자기 시간이 큰 것이 실제로 느린 곳입니다.</p>
				<div class="grid gap-4 lg:grid-cols-2">
					<div>
						<div class="mb-1 flex items-center gap-2">
							<h3 class="text-sm font-semibold">오래 걸린 빈</h3>
							<div class="join ml-auto" role="group" aria-label="정렬">
								<button class="btn btn-xs join-item {beanSort === 'self' ? 'btn-active' : ''}" onclick={() => (beanSort = 'self')}>자기 시간</button>
								<button class="btn btn-xs join-item {beanSort === 'ms' ? 'btn-active' : ''}" onclick={() => (beanSort = 'ms')}>전체 시간</button>
							</div>
						</div>
						<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
						<div class="max-h-[28rem] overflow-auto" tabindex="0" aria-label="빈 목록">
							<table class="table-xs table">
								<thead><tr><th>빈</th><th class="text-right">자기</th><th class="text-right">전체</th></tr></thead>
								<tbody>
									{#each sortedBeans as b (b.name)}
										{const max = $derived(sortedBeans[0] ? (beanSort === 'self' ? sortedBeans[0].self : sortedBeans[0].ms) || 1 : 1)}
										<tr>
											<td class="max-w-0 min-w-0">
												<div class="truncate font-mono" title={`${b.name}${b.type ? `\n${b.type}` : ''}`}>{b.name}</div>
												<div class="bg-primary/60 h-1 rounded" style="width: {((beanSort === 'self' ? b.self : b.ms) / max) * 100}%"></div>
											</td>
											<td class="text-right tabular-nums">{fmt(b.self)}</td>
											<td class="text-base-content/70 text-right tabular-nums">{fmt(b.ms)}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>
					<div>
						<h3 class="mb-1 text-sm font-semibold">단계 종류별 자기 시간 합</h3>
						<div class="overflow-x-auto">
							<table class="table-xs table">
								<thead><tr><th>단계</th><th class="text-right">횟수</th><th class="text-right">자기 시간 합</th></tr></thead>
								<tbody>
									{#each topSteps as s (s.name)}
										<tr><td><span class="font-mono">{s.name}</span>{#if STEP_KO[s.name]}<span class="text-base-content/60 ml-1">{STEP_KO[s.name]}</span>{/if}</td><td class="text-right tabular-nums">{s.n}</td><td class="text-right tabular-nums">{fmt(s.self)}</td></tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>
				</div>
			</div>
		</section>
	{/if}
{:else if text.trim() && !a}
	<div role="alert" class="alert alert-warning alert-soft mb-4 text-sm">Spring Boot 로그로 보이지 않습니다. 시작할 때 나온 출력 전체를 붙여 넣어 주세요.</div>
{:else if a}
	{const hl = $derived(headline(a))}
	{#if runs.length > 1}
		<div class="mb-3 flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="실행 선택">
			<span class="text-base-content/70">시작 {runs.length}번이 들어 있습니다:</span>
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
				{#if a.info.app || a.info.mainClass}<span class="badge badge-ghost badge-sm font-mono">{a.info.app ?? a.info.mainClass}</span>{/if}
				{#if a.info.boot}<span class="badge badge-neutral badge-sm">Spring Boot {a.info.boot}</span>{/if}
				{#if a.info.java}<span class="badge badge-neutral badge-soft badge-sm">Java {a.info.java}</span>{/if}
				{#if a.info.profiles}<span class="badge badge-sm {a.info.profiles.length ? 'badge-info badge-soft' : 'badge-ghost'}">{a.info.profiles.length ? `프로필 ${a.info.profiles.join(', ')}` : '프로필 없음 (default)'}</span>{/if}
				{#if a.info.webServer}<span class="badge badge-ghost badge-sm">{a.info.webServer}{a.info.ports?.length ? ` :${a.info.ports.join(',')}` : ''}</span>{/if}
				{#if a.info.db}<span class="badge badge-ghost badge-sm max-w-full truncate font-mono">{mk(a.info.db)}</span>{/if}
				{#if a.info.format}<span class="badge badge-ghost badge-sm">{a.info.format}</span>{/if}
			</div>
		</div>
	</section>

	<section class="panel" aria-labelledby="flow-h">
		<div class="card-body gap-3">
			<h2 id="flow-h" class="font-semibold">시작 단계</h2>
			<ol class="stage-list">
				{#each a.stages as s, si (s.id)}
					{const st = $derived(STATUS[s.status])}
					{const def = $derived(S.STAGES[si])}
					{const hot = $derived(s.status === 'fail' || s.status === 'stopped')}
					<li class={['stage', { last: si === a.stages.length - 1 }]}>
						<span class="stage-dot bg-base-100 {st.cls}" aria-hidden="true">
							{#if s.status === 'ok'}<CircleCheck size={20} />{:else if s.status === 'fail'}<CircleX size={20} />{:else if s.status === 'stopped'}<CirclePause size={20} />{:else if s.status === 'none'}<CircleMinus size={20} />{:else}<CircleDashed size={20} />{/if}
						</span>
						<div class="min-w-0 flex-1 pb-3">
							<div class="flex flex-wrap items-baseline gap-x-2">
								<span class="font-medium {s.status === 'unreached' || s.status === 'none' ? 'text-base-content/60' : ''}">{def.label}</span>
								<span class="text-xs {st.cls}">{st.label}</span>
								<span class="text-base-content/60 text-xs">{def.desc}</span>
							</div>
							{#if s.summary}<div class="text-base-content/80 font-mono text-xs break-all">{mk(s.summary)}</div>{/if}
							{#if s.lines.length}
								<details class="mt-1 text-xs" open={hot}>
									<summary class="text-base-content/70 cursor-pointer">근거 로그 {s.lines.length}줄</summary>
									<div class="bg-base-200 rounded-box mt-1 max-h-60 overflow-auto p-2 font-mono">
										{#each s.lines as n (n)}
											{const l = $derived(a.lines[n - 1])}
											<button class="log-row" onclick={() => goLine(n)} title="전체 로그에서 보기">
												<span class="text-base-content/70 w-10 shrink-0 text-right tabular-nums">{n}</span>
												<span class="break-all whitespace-pre-wrap">{mk(l.msg ?? l.text)}</span>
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

	<section class="panel" aria-labelledby="dx-h">
		<div class="card-body gap-3">
			<h2 id="dx-h" class="font-semibold">진단</h2>
			{#each a.findings as f, i (i)}
				<div class="rounded-box border-base-300 border">
					<div role="note" class="alert {LEVEL[f.level]} alert-soft rounded-b-none text-sm">
						<div class="flex w-full flex-wrap items-baseline gap-2">
							<span class="badge badge-sm">{LEVEL_LABEL[f.level]}</span>
							<strong class="break-all">{mk(f.title)}</strong>
							{#if f.stage}<span class="text-base-content/70 text-xs">{stageLabel(f.stage)}</span>{/if}
						</div>
					</div>
					<div class="grid gap-3 p-3 text-sm md:grid-cols-2">
						{#if f.facts.length}
							<div>
								<h3 class="mb-1 text-xs font-semibold">로그에서 확인됨</h3>
								<ul class="list-disc space-y-0.5 pl-5">
									{#each f.facts as x, j (j)}<li class="break-words whitespace-pre-wrap">{mk(x)}</li>{/each}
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
									{#each f.causes as x, j (j)}<li class="break-words">{mk(x)}</li>{/each}
								</ul>
							</div>
						{/if}
						{#if f.checks.length || f.link}
							<div class="md:col-span-2">
								{#if f.checks.length}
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
								{/if}
								{#if f.link}<a class="link link-primary mt-2 inline-block text-xs" href="{home}{f.link.slug}/">{f.link.label} →</a>{/if}
							</div>
						{/if}
					</div>
				</div>
			{:else}
				<p class="text-base-content/70 text-sm">짚을 것이 없습니다.</p>
			{/each}
		</div>
	</section>

	{#if a.report || chain.length}
		<section class="panel" aria-labelledby="rep-h">
			<div class="card-body gap-3">
				<h2 id="rep-h" class="font-semibold">실패 보고 · 원인 사슬</h2>
				{#if a.report}
					<div class="grid gap-3 md:grid-cols-2">
						<div>
							<h3 class="mb-1 text-xs font-semibold">Description</h3>
							<pre class="bg-base-200 rounded-box max-h-72 overflow-auto p-2 text-xs whitespace-pre-wrap">{mk(a.report.description)}</pre>
						</div>
						<div>
							<h3 class="mb-1 text-xs font-semibold">Action</h3>
							<pre class="bg-base-200 rounded-box max-h-72 overflow-auto p-2 text-xs whitespace-pre-wrap">{mk(a.report.action)}</pre>
						</div>
					</div>
				{/if}
				{#if chain.length}
					<div>
						<h3 class="mb-1 text-xs font-semibold">예외 원인 사슬 (근본 원인이 맨 아래)</h3>
						<ol class="space-y-1 text-xs">
							{#each chain as e, i (i)}
								<li class="rounded-box border-base-300 border px-2 py-1 {i === chain.length - 1 ? 'border-error bg-error/5' : ''}" style="margin-left: {Math.min(i, 6) * 0.75}rem">
									<span class="font-mono font-semibold break-all">{e.type}</span>{#if e.message}<span class="break-all">: {mk(e.message.length > 400 ? e.message.slice(0, 400) + '…' : e.message)}</span>{/if}
								</li>
							{/each}
						</ol>
						<a class="link link-primary mt-2 inline-block text-xs" href="{home}stacktrace/">스택트레이스 도구에서 프레임까지 보기 →</a>
					</div>
				{/if}
			</div>
		</section>
	{/if}

	{#if a.gaps.length}
		<section class="panel" aria-labelledby="gap-h">
			<div class="card-body gap-2">
				<h2 id="gap-h" class="font-semibold">시간이 걸린 곳</h2>
				<p class="text-base-content/70 text-xs">시작 스레드(main)에서 다음 로그 줄까지 0.2초 넘게 걸린 곳. 그 사이에 로그 없이 한 일(빈 초기화·DB 연결·스캔)이 느린 것입니다.</p>
				<table class="table-xs table">
					<thead><tr><th class="text-right">걸린 시간</th><th>이 줄 다음에</th></tr></thead>
					<tbody>
						{#each a.gaps as g (g.from)}
							<tr>
								<td class="text-right font-semibold tabular-nums">{fmt(g.ms)}</td>
								<td><button class="link link-hover text-left font-mono break-all" onclick={() => goLine(g.from)}>{g.from}: {mk((a.lines[g.from - 1].msg ?? a.lines[g.from - 1].text).slice(0, 180))}</button></td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>
	{/if}

	<section class="panel" aria-labelledby="log-h">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="log-h" class="font-semibold">전체 로그</h2>
				<div class="join ml-auto" role="group" aria-label="줄 거르기">
					<button class="btn btn-xs join-item {logFilter === 'key' ? 'btn-active' : ''}" onclick={() => (logFilter = 'key')}>판정에 쓴 줄</button>
					<button class="btn btn-xs join-item {logFilter === 'warn' ? 'btn-active' : ''}" onclick={() => (logFilter = 'warn')}>WARN·ERROR</button>
					<button class="btn btn-xs join-item {logFilter === 'all' ? 'btn-active' : ''}" onclick={() => (logFilter = 'all')}>모두 ({a.lines.length})</button>
				</div>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 로그는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="bg-base-200 rounded-box max-h-[32rem] overflow-auto p-2 font-mono text-xs" tabindex="0" role="region" aria-label="전체 로그">
				{#each shownLines as l (l.n)}
					<div id="ln-{l.n}" class="log-line {selLine === l.n ? 'bg-warning/25' : ''} {l.key ? 'font-semibold' : l.cont ? 'text-base-content/65' : ''}">
						<span class="text-base-content/70 w-10 shrink-0 text-right tabular-nums select-none">{l.n}</span>
						<span class="w-12 shrink-0 select-none {LV_CLS[l.level ?? ''] ?? 'text-base-content/60'}">{l.level ?? ''}</span>
						<span class="min-w-0 break-all whitespace-pre-wrap">{mk(l.msg !== undefined && !l.cont ? `${l.logger ? l.logger.replace(/^.*?([^.]+)$/, '$1') + ': ' : ''}${l.msg}` : l.text)}</span>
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
