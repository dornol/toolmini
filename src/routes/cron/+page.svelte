<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import { onMount } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import { parseCron, nextRuns, describe, fieldMeanings, convert, detectDialect, hasDst, isWildcardJob, toWall, CronError, DIALECTS, DOW_KO, FIELD_LABEL, type Dialect, type Cron } from '#lib/cron.js';

	let expr = $state('0 0 9 * * MON-FRI');
	let dialectSel = $state<Dialect | 'auto'>('auto');
	let tz = $state('Asia/Seoul');
	let count = $state(10);
	let now = $state(Date.now());

	let dialect = $derived<Dialect>(dialectSel === 'auto' ? detectDialect(expr) : dialectSel);

	type Parsed = { ok: true; cron: Cron } | { ok: false; error: string; field?: string };
	let parsed = $derived.by<Parsed>(() => {
		try {
			return { ok: true, cron: parseCron(expr, dialect) };
		} catch (e) {
			return { ok: false, error: (e as Error).message, field: e instanceof CronError ? e.field : undefined };
		}
	});

	let tzValid = $derived.by(() => {
		try {
			new Intl.DateTimeFormat('en', { timeZone: tz });
			return true;
		} catch {
			return false;
		}
	});
	let runs = $derived(parsed.ok && tzValid ? nextRuns(parsed.cron, now, count, tz) : null);
	let description = $derived(parsed.ok ? describe(parsed.cron) : '');
	let meanings = $derived(parsed.ok ? fieldMeanings(parsed.cron) : []);
	let dst = $derived(tzValid && hasDst(tz));
	let wildJob = $derived(parsed.ok && isWildcardJob(parsed.cron));

	/** 일·요일 조합에 대한 주의 */
	let combineNote = $derived.by(() => {
		if (!parsed.ok) return '';
		const c = parsed.cron;
		if (c.dialect !== 'unix') return '';
		if (c.combine === 'or') return '일과 요일을 둘 다 지정하면 Unix cron은 "둘 중 하나라도 맞으면" 실행합니다 (그리고가 아니라 또는).';
		const f = Object.fromEntries(c.fields.map((x) => [x.key, x.raw]));
		const starStep = (s: string) => s.startsWith('*') && s !== '*';
		if ((starStep(f.dom) && f.dow !== '*') || (starStep(f.dow) && f.dom !== '*'))
			return '*/n처럼 *로 시작하는 일·요일은 crontab(vixie·cronie)에서는 "그리고"로, Kubernetes·croniter에서는 "또는"으로 해석됩니다. 여기서는 crontab 기준으로 계산했습니다.';
		return '';
	});

	const ZONES = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Asia/Seoul', 'UTC'];
	const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

	function fmtRun(t: number) {
		const w = toWall(t, tz);
		const dow = DOW_KO[new Date(Date.UTC(w.y, w.mo - 1, w.d)).getUTCDay()];
		const p = (n: number) => String(n).padStart(2, '0');
		return { date: `${w.y}-${p(w.mo)}-${p(w.d)}`, dow, time: `${p(w.h)}:${p(w.mi)}:${p(w.s)}` };
	}
	function rel(t: number) {
		let s = Math.round((t - now) / 1000);
		if (s < 60) return `${s}초 후`;
		const m = Math.round(s / 60);
		if (m < 60) return `${m}분 후`;
		const h = s / 3600;
		if (h < 24) return `${Math.floor(h)}시간 ${Math.round((s % 3600) / 60)}분 후`;
		const d = h / 24;
		if (d < 60) return `${Math.floor(d)}일 ${Math.floor(h % 24)}시간 후`;
		if (d < 730) return `${Math.round(d / 30.44)}개월 후`;
		return `${(d / 365.25).toFixed(1)}년 후`;
	}
	function gap(a: number, b: number) {
		const s = Math.round((b - a) / 1000);
		if (s < 60) return `${s}초`;
		if (s < 3600) return `${+(s / 60).toFixed(1)}분`;
		if (s < 86400) return `${+(s / 3600).toFixed(1)}시간`;
		return `${+(s / 86400).toFixed(1)}일`;
	}

	// ── 다른 방언 ──
	let conversions = $derived(
		parsed.ok
			? DIALECTS.map((d) => {
					try {
						return { ...d, ...convert(parsed.cron, d.id), error: '' };
					} catch (e) {
						return { ...d, exprs: [] as string[], note: '', error: (e as Error).message };
					}
				})
			: []
	);
	const conv = (d: Dialect) => conversions.find((c) => c.id === d);

	let snippets = $derived.by(() => {
		if (!parsed.ok) return [];
		const out: { title: string; code: string; note?: string }[] = [];
		const sp = conv('spring'), qz = conv('quartz'), ux = conv('unix');
		if (sp?.exprs.length) out.push({ title: 'Spring @Scheduled', code: sp.exprs.map((e) => `@Scheduled(cron = "${e}", zone = "${tz}")`).join('\n') });
		if (qz?.exprs.length) out.push({ title: 'Quartz', code: qz.exprs.map((e) => `CronScheduleBuilder.cronSchedule("${e}")\n    .inTimeZone(TimeZone.getTimeZone("${tz}"))`).join('\n\n') });
		if (ux?.exprs.length) {
			out.push({ title: 'crontab', code: `CRON_TZ=${tz}\n${ux.exprs.map((e) => `${e} /path/to/command`).join('\n')}`, note: 'CRON_TZ는 cronie 등 일부 cron만 지원합니다. 없으면 서버 시간대 기준입니다.' });
			out.push({ title: 'Kubernetes CronJob', code: ux.exprs.map((e) => `spec:\n  schedule: "${e}"\n  timeZone: "${tz}"`).join('\n---\n'), note: 'timeZone 필드는 Kubernetes 1.27 이상에서 정식 지원됩니다.' });
			out.push({ title: 'GitHub Actions', code: `on:\n  schedule:\n${ux.exprs.map((e) => `    - cron: '${e}'`).join('\n')}`, note: 'GitHub Actions는 항상 UTC 기준입니다. 한국 시간 09:00이면 UTC 00:00으로 적어야 합니다.' });
		}
		return out;
	});

	type Preset = { label: string; spring: string };
	const PRESETS: Preset[] = [
		{ label: '5분마다', spring: '0 */5 * * * *' },
		{ label: '매시 정각', spring: '0 0 * * * *' },
		{ label: '매일 09:00', spring: '0 0 9 * * *' },
		{ label: '평일 09:00', spring: '0 0 9 * * MON-FRI' },
		{ label: '평일 9~18시 30분마다', spring: '0 */30 9-18 * * MON-FRI' },
		{ label: '매주 월 00:00', spring: '0 0 0 * * MON' },
		{ label: '매월 1일 00:00', spring: '0 0 0 1 * *' },
		{ label: '매월 말일 23:00', spring: '0 0 23 L * *' },
		{ label: '매월 마지막 평일 18:00', spring: '0 0 18 LW * *' },
		{ label: '매월 둘째 화요일', spring: '0 0 10 * * TUE#2' },
		{ label: '매일 03:30 (새벽 배치)', spring: '0 30 3 * * *' }
	];
	function presetFor(p: Preset): { expr: string } | null {
		try {
			const target = dialect;
			return { expr: convert(parseCron(p.spring, 'spring'), target).exprs[0] };
		} catch {
			return null;
		}
	}

	onMount(() => {
		const q = new URLSearchParams(location.search);
		if (q.get('cron')) {
			expr = q.get('cron')!;
			const d = q.get('dialect');
			if (d === 'unix' || d === 'spring' || d === 'quartz') dialectSel = d;
		}
		const id = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(id);
	});

	const fieldKeys = $derived(dialect === 'unix' ? ['minute', 'hour', 'dom', 'month', 'dow'] : dialect === 'spring' ? ['second', 'minute', 'hour', 'dom', 'month', 'dow'] : ['second', 'minute', 'hour', 'dom', 'month', 'dow', 'year']);

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('cron', (h) => {
		expr = h.text.trim();
	});
</script>

<h1 class="page-title">Cron 표현식 해석</h1>
<p class="page-lead">crontab · Spring · Quartz cron을 한국어로 풀고, 다음 실행 시각을 시간대별로 계산하고, 방언 사이를 변환합니다.</p>

<section class="panel">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<input id="cron-input" class="input input-lg min-w-0 flex-1 font-mono {parsed.ok ? '' : 'input-error'}" bind:value={expr} spellcheck="false" autocomplete="off" placeholder="0 0 9 * * MON-FRI" />
			<select id="dialect" aria-label="cron 형식" class="select select-lg w-auto" bind:value={dialectSel}>
				<option value="auto">자동 ({DIALECTS.find((d) => d.id === detectDialect(expr))?.label})</option>
				{#each DIALECTS as d (d.id)}<option value={d.id}>{d.label}</option>{/each}
			</select>
		</div>
		<div class="flex flex-wrap gap-1 font-mono text-xs">
			{#each fieldKeys as k, i (k)}
				{const raw = $derived(expr.trim().split(/\s+/)[i] ?? '')}
				<span class="badge {parsed.ok === false && parsed.field === k ? 'badge-error' : 'badge-ghost'} gap-1" data-field={k}>
					<span class="text-base-content/70">{FIELD_LABEL[k as keyof typeof FIELD_LABEL]}</span>{expr.trim().startsWith('@') ? '' : raw}
				</span>
			{/each}
			<span class="text-base-content/70 ml-1 self-center font-sans">{DIALECTS.find((d) => d.id === dialect)?.fields}</span>
		</div>
		{#if parsed.ok}
			<p id="cron-desc" class="text-primary text-xl font-semibold">{description}</p>
			{#if parsed.cron.expanded !== parsed.cron.source}<p class="text-base-content/70 text-sm">= <code>{parsed.cron.expanded}</code></p>{/if}
		{:else}
			<p id="cron-error" class="text-error text-sm">{parsed.error}</p>
		{/if}
		{#if combineNote}<p class="text-warning text-sm" id="combine-note">⚠ {combineNote}</p>{/if}
		<div class="flex flex-wrap gap-1">
			{#each PRESETS as p (p.label)}
				{const pr = $derived(presetFor(p))}
				{#if pr}<button class="btn btn-xs btn-ghost border-base-300" onclick={() => ((expr = pr.expr), dialectSel === 'auto' && (dialectSel = dialect))}>{p.label}</button>{/if}
			{/each}
		</div>
	</div>
</section>

{#if parsed.ok}
	<div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
		<section class="panel mb-0">
			<div class="card-body gap-2 p-4">
				<div class="flex flex-wrap items-center gap-2">
					<h2 class="text-sm font-semibold">다음 실행</h2>
					<input class="input input-xs w-44 font-mono {tzValid ? '' : 'input-error'}" list="tz-list" bind:value={tz} id="tz" aria-label="시간대" />
					<datalist id="tz-list">{#each ZONES as z (z)}<option value={z}></option>{/each}</datalist>
					{#if tz !== 'Asia/Seoul'}<button class="btn btn-xs btn-ghost" onclick={() => (tz = 'Asia/Seoul')}>KST</button>{/if}
					{#if tz !== 'UTC'}<button class="btn btn-xs btn-ghost" onclick={() => (tz = 'UTC')}>UTC</button>{/if}
					{#if localTz !== tz && localTz !== 'Asia/Seoul' && localTz !== 'UTC'}<button class="btn btn-xs btn-ghost" onclick={() => (tz = localTz)}>내 시간대</button>{/if}
					<select class="select select-xs ml-auto w-auto" bind:value={count} aria-label="표시할 개수">
						{#each [5, 10, 20, 50] as n (n)}<option value={n}>{n}개</option>{/each}
					</select>
				</div>
				{#if dst}<p class="text-base-content/70 text-xs">이 시간대는 서머타임이 있습니다. {dialect === 'unix' ? (wildJob ? '분이나 시가 * 로 시작하는 작업이라 crontab 은 벽시계대로 돕니다: 없는 시각은 건너뛰고, 두 번 오는 시각은 두 번 실행합니다.' : '시각을 정한 작업이라 crontab 은 없는 시각의 실행을 시계가 건너뛰는 순간 한 번 하고, 두 번 오는 시각은 처음 한 번만 실행합니다.') : `없는 시각은 건너뛰고, 두 번 오는 시각은 ${dialect === 'spring' ? 'Spring처럼 두 번(전환 폭이 1시간 단위일 때)' : 'Quartz처럼 나중 한 번'} 실행합니다.`} 실제 구현을 돌려 확인한 동작입니다.</p>{/if}
				{#if runs && runs.times.length}
					<table class="table table-xs" id="runs">
						<tbody>
							{#each runs.times as t, i (t)}
								{const r = $derived(fmtRun(t))}
								<tr>
									<td class="text-base-content/70 w-6 text-right">{i + 1}</td>
									<td class="font-mono whitespace-nowrap">{r.date} <span class={r.dow === '토' || r.dow === '일' ? 'text-error' : 'text-base-content/70'}>({r.dow})</span> {r.time}</td>
									<td class="text-base-content/70 text-xs whitespace-nowrap">{rel(t)}</td>
									<td class="text-base-content/70 text-right text-xs whitespace-nowrap">{i > 0 ? '+' + gap(runs.times[i - 1], t) : ''}</td>
								</tr>
							{/each}
						</tbody>
					</table>
					{#if runs.exhausted}<p class="text-warning text-xs">이후로는 실행되지 않습니다{parsed.cron.year ? ' (년도 범위 끝)' : ''}.</p>{/if}
				{:else if runs}
					<p class="text-error text-sm" id="never">실행되는 날이 없습니다 (예: 2월 30일). 날짜·요일·월 조합을 확인하세요.</p>
				{/if}
			</div>
		</section>

		<div class="space-y-4">
			<section class="panel mb-0">
				<div class="card-body gap-2 p-4">
					<h2 class="text-sm font-semibold">필드별 해석</h2>
					<table class="table table-xs" id="fields">
						<tbody>
							{#each meanings as m (m.label)}
								<tr><td class="text-base-content/70 w-10">{m.label}</td><td class="w-28 font-mono">{m.raw}</td><td>{m.meaning}</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			</section>

			<section class="panel mb-0">
				<div class="card-body gap-2 p-4">
					<h2 class="text-sm font-semibold">다른 형식으로</h2>
					<div class="space-y-2" id="conversions">
						{#each conversions as c (c.id)}
							<div class="flex items-start gap-2 text-sm" data-conv={c.id}>
								<span class="w-28 shrink-0 {c.id === dialect ? 'font-semibold' : 'text-base-content/70'}">{c.label}</span>
								{#if c.error}
									<span class="text-base-content/70 text-xs">{c.error}</span>
								{:else}
									<div class="min-w-0 flex-1 space-y-1">
										{#each c.exprs as e (e)}
											<div class="flex items-center gap-2"><code class="bg-base-200 rounded px-1.5 py-0.5">{e}</code><CopyButton text={e} /></div>
										{/each}
										{#if c.note}<p class="text-warning text-xs">{c.note}</p>{/if}
									</div>
								{/if}
							</div>
						{/each}
					</div>
				</div>
			</section>
		</div>
	</div>

	{#if snippets.length}
		<section class="panel mt-4">
			<div class="card-body gap-3 p-4">
				<h2 class="text-sm font-semibold">코드에 넣기 <span class="text-base-content/70 font-normal">· 시간대 {tz}</span></h2>
				<div class="grid gap-3 lg:grid-cols-2">
					{#each snippets as s (s.title)}
						<div>
							<div class="mb-1 flex items-center justify-between"><span class="text-xs font-medium">{s.title}</span><CopyButton text={s.code} /></div>
							<pre class="output text-xs">{s.code}</pre>
							{#if s.note}<p class="text-base-content/70 mt-1 text-xs">{s.note}</p>{/if}
						</div>
					{/each}
				</div>
			</div>
		</section>
	{/if}
{/if}

<details class="panel collapse-arrow collapse">
	<summary class="collapse-title text-sm font-semibold">문법 요약</summary>
	<div class="collapse-content overflow-x-auto text-sm">
		<table class="table table-xs">
			<thead><tr><th>기호</th><th>뜻</th><th>예</th><th>Unix</th><th>Spring</th><th>Quartz</th></tr></thead>
			<tbody>
				<tr><td><code>*</code></td><td>모든 값</td><td><code>* * * * *</code> 매분</td><td>✓</td><td>✓</td><td>✓</td></tr>
				<tr><td><code>,</code></td><td>목록</td><td><code>1,15</code> 1일과 15일</td><td>✓</td><td>✓</td><td>✓</td></tr>
				<tr><td><code>-</code></td><td>범위</td><td><code>MON-FRI</code> 월~금</td><td>✓</td><td>✓</td><td>✓ (넘어가는 범위 22-2 가능)</td></tr>
				<tr><td><code>/</code></td><td>간격</td><td><code>*/15</code> 0,15,30,45 · <code>5/10</code> 5부터 10 간격</td><td>✓</td><td>✓</td><td>✓</td></tr>
				<tr><td><code>?</code></td><td>지정 안 함 (일·요일)</td><td><code>0 0 9 ? * MON</code></td><td>-</td><td>✓ (*와 같음)</td><td>일·요일 중 하나는 필수</td></tr>
				<tr><td><code>L</code></td><td>마지막</td><td><code>L</code> 말일 · <code>L-3</code> 말일 3일 전 · <code>5L</code> 마지막 금요일</td><td>-</td><td>✓</td><td>✓</td></tr>
				<tr><td><code>W</code></td><td>가장 가까운 평일</td><td><code>15W</code> · <code>LW</code> 마지막 평일</td><td>-</td><td>✓</td><td>✓</td></tr>
				<tr><td><code>#</code></td><td>몇째 요일</td><td><code>MON#2</code> 둘째 월요일</td><td>-</td><td>✓</td><td>✓</td></tr>
				<tr><td>요일 숫자</td><td colspan="2"></td><td>0=일 … 6=토 (7도 일)</td><td>1=월 … 7=일 (0도 일)</td><td>1=일 … 7=토</td></tr>
				<tr><td>@매크로</td><td colspan="2"><code>@daily @hourly @weekly @monthly @yearly</code></td><td>✓</td><td>✓</td><td>-</td></tr>
			</tbody>
		</table>
		<p class="text-base-content/70 mt-2 text-xs">일과 요일을 둘 다 지정하면 Unix는 "또는", Spring은 "그리고"로 동작합니다. 요일 숫자가 방언마다 다르므로 MON, FRI 같은 이름을 쓰는 편이 안전합니다.</p>
	</div>
</details>
