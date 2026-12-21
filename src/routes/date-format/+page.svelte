<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import { onMount } from 'svelte';
	import { onHandoff } from '#lib/handoff.js';
	import * as D from '#lib/datefmt.js';

	let dialect = $state<D.Dialect>('java');
	let pattern = $state('YYYY-MM-dd HH:mm:ss');
	let loc = $state<D.Loc>('ko');
	let timesText = $state(D.SAMPLE_TIMES.join('\n'));

	const PRESETS: Record<D.Dialect, string[]> = {
		java: ['yyyy-MM-dd HH:mm:ss', "yyyy-MM-dd'T'HH:mm:ss.SSSXXX", 'yyyy년 M월 d일 (E) a h:mm', 'YYYY-MM-dd', 'yyyy-mm-dd hh:mm'],
		sdf: ['yyyy-MM-dd HH:mm:ss', 'yyyy-MM-dd HH:mm:ss.SSSSSS', "yyyy-MM-dd'T'HH:mm:ssXXX", 'YYYY-MM-DD'],
		mysql: ['%Y-%m-%d %H:%i:%s', '%Y-%m-%d %H:%M', '%Y%m%d', '%b %D, %Y %l:%i %p', '%x-W%v'],
		pg: ['YYYY-MM-DD HH24:MI:SS', 'YYYY-MM-DD HH:MM:SS', 'FMMonth FMDDth, YYYY', 'Day', 'IYYY-"W"IW', 'YYYY-MM-DD"T"HH24:MI:SS.USTZH:TZM'],
		python: ['%Y-%m-%d %H:%M:%S', '%Y-%M-%d', '%Y-%m-%dT%H:%M:%S.%f%z', '%G-W%V-%u', '%a, %d %b %Y'],
		dayjs: ['YYYY-MM-DD HH:mm:ss', 'YYYY-MM-dd', 'YYYY-MM-DD[T]HH:mm:ssZ', 'ddd, MMM D YYYY h:mm A'],
		datefns: ['yyyy-MM-dd HH:mm:ss', "yyyy-MM-dd'T'HH:mm:ss.SSSxxx", 'YYYY-MM-DD', 'EEE, MMM do yyyy', "RRRR-'W'II"]
	};

	const toks = $derived(D.tokenize(dialect, pattern));
	const warns = $derived(D.lint(dialect, pattern));
	const times = $derived(timesText.split('\n').map((s) => s.trim()).filter(Boolean).map((s) => ({ s, dt: D.parseDT(s) })));
	const rows = $derived(times.map((t) => ({ ...t, out: t.dt ? D.format(dialect, pattern, t.dt, loc) : undefined })));
	const others = $derived(D.DIALECTS.filter((x) => x.id !== dialect).map((x) => ({ ...x, ...D.convert(dialect, pattern, x.id) })));
	const javaLike = $derived(dialect === 'java' || dialect === 'sdf');

	function setDialect(d: D.Dialect) {
		if (d === dialect) return;
		const conv = D.convert(dialect, pattern, d);
		dialect = d;
		pattern = conv.missing.length || !pattern.trim() ? PRESETS[d][0] : conv.pattern;
	}
	function addNow() {
		const n = new Date();
		const k = new Date(n.getTime() + 9 * 3600e3);
		timesText = `${k.toISOString().replace('Z', '')}+09:00[Asia/Seoul]\n` + timesText;
	}
	onMount(() => {
		const q = new URLSearchParams(location.search);
		const d = q.get('d') as D.Dialect | null;
		if (d && D.DIALECTS.some((x) => x.id === d)) dialect = d;
		if (q.get('p')) pattern = q.get('p')!;
	});
	onHandoff('date-format', (h) => {
		pattern = h.text.trim();
		if (/%[a-zA-Z]/.test(pattern)) dialect = /%i/.test(pattern) ? 'mysql' : 'python';
		else if (/HH24|MI|FM/.test(pattern)) dialect = 'pg';
	});
	const TOK: Record<D.Tok['kind'], string> = { field: 'badge-primary badge-soft', literal: 'badge-ghost', unsupported: 'badge-warning badge-soft', error: 'badge-error' };
</script>

<h1 class="page-title">날짜 포맷 패턴 테스터</h1>
<p class="page-lead">
	Java DateTimeFormatter·SimpleDateFormat, MySQL DATE_FORMAT, PostgreSQL to_char, Python strftime, dayjs, date-fns 패턴을 글자마다 풀고 연말·연초·자정·윤일 같은 까다로운 시각으로 찍어 봅니다. YYYY(주 기준 연도)·DD(그해의 날)·mm(분)·hh(12시간) 함정을 짚고 다른 언어의 같은 패턴으로 바꿉니다. 결과는 JDK 17·MySQL 8.4·PostgreSQL 16·Python·dayjs·date-fns 의 실제 출력과 맞춰 보았습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<h2 id="in-h" class="sr-only">패턴</h2>
		<div class="flex flex-wrap gap-1" role="group" aria-label="언어">
			{#each D.DIALECTS as x (x.id)}
				<button class="btn btn-sm {dialect === x.id ? 'btn-primary' : 'btn-ghost border-base-300'}" aria-pressed={dialect === x.id} onclick={() => setDialect(x.id)}>{x.label}</button>
			{/each}
		</div>
		<div class="flex flex-wrap items-center gap-2">
			<input id="df-pattern" class="input input-lg min-w-0 flex-1 font-mono" bind:value={pattern} spellcheck="false" autocomplete="off" aria-label="패턴" placeholder={D.DIALECTS.find((x) => x.id === dialect)?.hint} />
			{#if javaLike}
				<select class="select w-auto" bind:value={loc} aria-label="로캘">
					<option value="ko">Locale.KOREA</option>
					<option value="en">Locale.US</option>
				</select>
			{/if}
			<CopyButton text={pattern} />
		</div>
		<div class="flex flex-wrap items-center gap-1">
			<span class="text-base-content/60 mr-1 text-xs">예시</span>
			{#each PRESETS[dialect] as p (p)}<button class="btn btn-xs btn-ghost border-base-300 font-mono" onclick={() => (pattern = p)}>{p}</button>{/each}
		</div>
		<div class="flex flex-wrap gap-1" id="df-tokens" aria-label="글자 풀이">
			{#each toks as t, i (i)}
				<span class="badge h-auto py-1 {TOK[t.kind]} {t.trap ? 'outline-warning outline-2' : ''}" title={t.label}><code class="font-semibold">{t.src.replace(/ /g, '␣')}</code>{#if t.kind !== 'literal'}<span class="ml-1 text-xs opacity-80">{t.label}</span>{/if}</span>
			{/each}
		</div>
		{#each warns as w, i (i)}
			<div role="alert" class="alert alert-soft py-2 text-sm {w.level === 'error' ? 'alert-error' : w.level === 'warning' ? 'alert-warning' : 'alert-info'}">{#if w.src}<code class="font-semibold">{w.src}</code>{/if} {w.msg}</div>
		{/each}
	</div>
</section>

<div class="mt-4 grid gap-4 xl:grid-cols-2">
	<section class="panel" aria-labelledby="out-h">
		<div class="card-body gap-2">
			<div class="flex items-center gap-2">
				<h2 id="out-h" class="font-semibold">결과</h2>
				<button class="btn btn-xs ml-auto" onclick={addNow}>지금 시각 더하기</button>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="overflow-x-auto" tabindex="0" aria-label="결과 표">
				<table class="table-sm table" id="df-out">
					<thead><tr><th>시각 (ISO)</th><th>결과</th></tr></thead>
					<tbody>
						{#each rows as r, i (i)}
							<tr>
								<td class="font-mono text-xs whitespace-nowrap">{r.s.replace(/\[.*\]$/, '')}</td>
								<td class="font-mono text-sm whitespace-pre">{#if !r.dt}<span class="text-error">시각을 읽지 못함</span>{:else if r.out?.error}<span class="text-error">{r.out.error}</span>{:else}{r.out?.text}{/if}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<details class="text-sm">
				<summary class="cursor-pointer">시각 고치기 (한 줄에 하나, 2024-12-29T23:05:09.123+09:00)</summary>
				<textarea class="textarea mt-2 h-32 w-full font-mono text-xs" bind:value={timesText} spellcheck="false" aria-label="시각 목록"></textarea>
			</details>
			<p class="text-base-content/60 text-xs">기본 시각: 연말 일요일(주 기준 연도가 2025 가 됨), 연말 월요일(ISO 주가 2025-W01), 1월 1일 자정, 윤일 정오, UTC 자정(오프셋 Z). MySQL·PostgreSQL·Python·JS 의 요일·월 이름은 영어(기본 로캘)입니다.</p>
		</div>
	</section>

	<section class="panel" aria-labelledby="conv-h">
		<div class="card-body gap-2">
			<h2 id="conv-h" class="font-semibold">다른 언어로</h2>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="overflow-x-auto" tabindex="0" aria-label="다른 언어 표">
				<table class="table-sm table" id="df-conv">
					<tbody>
						{#each others as o (o.id)}
							<tr>
								<th class="text-xs font-normal whitespace-nowrap">{o.label}</th>
								<td class="font-mono text-sm break-words">{o.pattern}{#if o.missing.length}<div class="text-warning text-xs">옮길 수 없음: {o.missing.join(', ')}</div>{/if}</td>
								<td class="w-0"><CopyButton text={o.pattern} /></td>
								<td class="w-0"><button class="btn btn-xs btn-ghost whitespace-nowrap" onclick={() => ((dialect = o.id), (pattern = o.pattern))}>열기</button></td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="text-base-content/60 text-xs">‹ › 로 감싼 것은 그 언어에 같은 글자가 없는 것입니다. Python 은 앞 0 없는 월·일·시(%-m)가 플랫폼마다 달라 옮기지 않습니다.</p>
		</div>
	</section>
</div>
