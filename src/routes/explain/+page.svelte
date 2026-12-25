<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import * as E from '#lib/explain.js';
	import type { PlanNode } from '#lib/explain.js';

	let text = $state('');
	let sampleSql = $state('');
	let samples = $state<{ id: string; label: string; sql: string; text: string }[]>([]);

	async function loadSample(id: string) {
		if (!samples.length) samples = (await import('#lib/explain-samples.js')).SAMPLES;
		const s = samples.find((x) => x.id === id)!;
		text = s.text;
		sampleSql = s.sql;
	}
	const SAMPLE_BUTTONS: [string, string][] = [
		['PG_TEXT', 'PostgreSQL ANALYZE'],
		['PG_JSON', 'PostgreSQL JSON'],
		['MY_ANALYZE', 'MySQL EXPLAIN ANALYZE'],
		['MY_TABLE', 'MySQL 표'],
		['MARIA', 'MariaDB ANALYZE']
	];

	type Parsed = { plan: E.Plan; hints: E.Hint[]; total: number } | { error: string };
	const parsed = $derived.by((): Parsed | null => {
		if (!text.trim()) return null;
		try {
			const plan = E.parseExplain(text);
			const nodes = E.allNodes(plan);
			const total = plan.executionMs ?? Math.max(0, ...nodes.map((n) => n.totalMs ?? 0));
			return { plan, hints: E.hints(plan), total };
		} catch (e) {
			return { error: (e as Error).message };
		}
	});
	const ok = $derived(parsed && 'plan' in parsed ? parsed : null);
	const parseError = $derived(parsed && 'error' in parsed ? parsed.error : '');
	const hintByNode = $derived.by(() => {
		const m = new Map<number, E.Hint['level']>();
		for (const h of ok?.hints ?? []) if (h.node !== undefined && (!m.has(h.node) || h.level === 'error' || (h.level === 'warning' && m.get(h.node) === 'info'))) m.set(h.node, h.level);
		return m;
	});

	let selected = $state<number | null>(null);
	function focusNode(id: number) {
		selected = id;
		document.getElementById(`node-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
	}

	const DIALECT: Record<E.Dialect, string> = { postgresql: 'PostgreSQL', mysql: 'MySQL', mariadb: 'MariaDB' };
	const FORMAT: Record<E.Format, string> = { 'pg-json': 'JSON', 'pg-text': '텍스트', 'mysql-tree': 'TREE', 'mysql-json': 'JSON', 'mysql-json2': 'JSON v2', 'mariadb-json': 'JSON', table: '표' };
	const fmt = (n: number, d = 0) => n.toLocaleString('ko-KR', { maximumFractionDigits: d });
	const fmtMs = (ms: number) => (ms >= 1000 ? `${fmt(ms / 1000, 2)}s` : ms >= 10 ? `${fmt(ms, 1)}ms` : `${fmt(ms, 3)}ms`);
	const fmtRows = (r: number) => (r >= 1e6 ? `${fmt(r / 1e6, 1)}M` : r >= 1e4 ? `${fmt(r / 1e3, 0)}K` : fmt(r, r < 10 ? 2 : 0));
	function misestimate(n: PlanNode): number | null {
		if (n.actRows === undefined || n.estRows === undefined || !n.loops) return null;
		if ((n.limited || /^Limit/.test(n.op)) && n.actRows < n.estRows) return null;
		const a = Math.max(n.actRows, 1), e = Math.max(n.estRows, 1);
		const r = a > e ? a / e : e / a;
		return r >= 10 ? (a > e ? r : -r) : null;
	}
	const ALERT: Record<E.Hint['level'], string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info' };
	const DOT: Record<E.Hint['level'], string> = { error: 'bg-error', warning: 'bg-warning', info: 'bg-info' };

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('explain', (h) => {
		text = h.text;
	});
</script>

<h1 class="page-title">실행 계획 (EXPLAIN) 보기</h1>
<p class="page-lead">
	PostgreSQL·MySQL·MariaDB 의 EXPLAIN 결과를 트리로 펼쳐 어느 단계에 시간이 드는지, 행 수 추정이 얼마나 틀렸는지 보여 주고 전체 스캔·디스크 정렬·상관 서브쿼리 같은 문제를 짚습니다. psql·mysql 클라이언트 출력을 그대로 붙여 넣어도 됩니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">EXPLAIN 결과</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				{#each SAMPLE_BUTTONS as [id, label] (id)}
					<button class="btn btn-xs btn-soft" onclick={() => loadSample(id)}>예시: {label}</button>
				{/each}
			</div>
		</div>
		<BigText id="plan-input" wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={text} oninput={() => (sampleSql = '')} spellcheck="false" aria-label="EXPLAIN 결과" placeholder={'Hash Join  (cost=1.09..2.20 rows=4 width=8) (actual time=0.020..0.024 rows=4 loops=1)\n  ->  Seq Scan on orders ...'} />
		{#if sampleSql}<p class="text-base-content/70 text-xs">쿼리: <code class="break-all">{sampleSql}</code></p>{/if}
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">실행 계획 얻는 법</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p>PostgreSQL: <code>EXPLAIN (ANALYZE, BUFFERS) 쿼리;</code> 또는 <code>EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) 쿼리;</code> — ANALYZE 는 쿼리를 실제로 실행합니다 (UPDATE·DELETE 는 BEGIN … ROLLBACK 안에서).</p>
				<p>MySQL 8.0.18+: <code>EXPLAIN ANALYZE 쿼리;</code>, 실행 없이 <code>EXPLAIN FORMAT=TREE 쿼리;</code> 또는 <code>EXPLAIN FORMAT=JSON 쿼리;</code></p>
				<p>MariaDB: <code>ANALYZE FORMAT=JSON 쿼리;</code>, 실행 없이 <code>EXPLAIN FORMAT=JSON 쿼리;</code></p>
			</div>
		</details>
	</div>
</section>

{#if parseError}
	<div role="alert" class="alert alert-error alert-soft mb-4 text-sm">{parseError}</div>
{:else if ok}
	{const plan = $derived(ok.plan)}
	<section class="panel" aria-labelledby="sum-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="sum-h" class="font-semibold">요약</h2>
				<span class="badge badge-neutral badge-sm">{DIALECT[plan.dialect]} · {FORMAT[plan.format]}</span>
				{#if plan.analyzed}<span class="badge badge-success badge-soft badge-sm">실제 실행 정보 있음</span>{:else}<span class="badge badge-ghost badge-sm">추정만</span>{/if}
			</div>
			<dl class="flex flex-wrap gap-x-6 gap-y-1 text-sm">
				{#if plan.executionMs !== undefined}<div><dt class="text-base-content/70 inline">실행</dt> <dd class="inline font-semibold">{fmtMs(plan.executionMs)}</dd></div>{/if}
				{#if plan.planningMs !== undefined}<div><dt class="text-base-content/70 inline">계획</dt> <dd class="inline font-semibold">{fmtMs(plan.planningMs)}</dd></div>{/if}
				{#if plan.totalCost !== undefined}<div><dt class="text-base-content/70 inline">비용</dt> <dd class="inline font-semibold">{fmt(plan.totalCost, 1)}</dd></div>{/if}
				<div><dt class="text-base-content/70 inline">단계</dt> <dd class="inline font-semibold">{E.allNodes(plan).length}개</dd></div>
			</dl>
			{#each ok.hints as h (h.title)}
				<div role="note" class="alert {ALERT[h.level]} alert-soft text-sm">
					<div class="w-full text-left">
						<strong class="block">{h.title}</strong>
						<span>{h.body}</span>
						{#if h.node !== undefined}<button class="link link-hover ml-1 text-xs" onclick={() => focusNode(h.node!)}>단계 보기</button>{/if}
					</div>
				</div>
			{:else}
				<div role="note" class="alert alert-success alert-soft text-sm">눈에 띄는 문제가 없습니다.</div>
			{/each}
		</div>
	</section>

	<section class="panel" aria-labelledby="tree-h">
		<div class="card-body gap-2">
			<h2 id="tree-h" class="font-semibold">단계 (위가 마지막, 안쪽이 먼저 실행)</h2>
			{#if plan.analyzed}<p class="text-base-content/70 text-xs">막대 = 그 단계만의 시간(자식 제외)이 전체에서 차지하는 비율. 행 수는 반복(loops) 한 번 기준.</p>{/if}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 트리는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="overflow-x-auto" tabindex="0" role="region" aria-label="실행 계획 트리">
				<ul class="plan-tree" role="tree" aria-labelledby="tree-h">
					{#each plan.roots as n (n.id)}
						{@render nodeView(n, ok.total)}
					{/each}
				</ul>
			</div>
		</div>
	</section>

	{#if plan.table}
		<section class="panel" aria-labelledby="tbl-h">
			<div class="card-body gap-2">
				<h2 id="tbl-h" class="font-semibold">원래 표</h2>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 표는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<div class="overflow-x-auto" tabindex="0" role="region" aria-label="EXPLAIN 표">
					<table class="table-xs table whitespace-nowrap">
						<thead><tr>{#each plan.table.columns as c (c)}<th>{c}</th>{/each}</tr></thead>
						<tbody>
							{#each plan.table.rows as r, i (i)}
								<tr>{#each plan.table.columns as c (c)}<td class={{ 'text-error': (c === 'type' && r[c] === 'ALL') || (c === 'Extra' && /filesort|temporary|join buffer/.test(r[c] ?? '')) }}>{r[c]}</td>{/each}</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	{/if}
{/if}

{#snippet nodeView(n: PlanNode, total: number)}
	{const mis = $derived(misestimate(n))}
	{const share = $derived(total && n.selfMs !== undefined ? n.selfMs / total : null)}
	{const level = $derived(hintByNode.get(n.id))}
	<li role="treeitem" aria-selected={selected === n.id} aria-expanded={n.children.length ? true : undefined} id="node-{n.id}" class="plan-node">
		<div class="node-row rounded-box border p-2 {selected === n.id ? 'border-primary' : 'border-base-300'}">
			<div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
				{#if level}<span class="inline-block h-2 w-2 shrink-0 rounded-full {DOT[level]}" title={level === 'error' ? '문제' : level === 'warning' ? '주의' : '참고'}></span>{/if}
				<span class="font-medium break-all">{n.op}</span>
				{#if n.target}<span class="text-base-content/70 font-mono text-xs">{n.target}</span>{/if}
			</div>
			<div class="text-base-content/80 mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
				{#if share !== null}
					<span class="flex items-center gap-1" title="이 단계만의 시간">
						<span class="bg-base-200 inline-block h-2 w-20 overflow-hidden rounded"><span class="block h-full {share > 0.5 ? 'bg-error' : share > 0.2 ? 'bg-warning' : 'bg-primary'}" style:width="{Math.min(100, share * 100)}%"></span></span>
						{fmtMs(n.selfMs!)} ({fmt(share * 100)}%)
					</span>
				{/if}
				{#if n.estRows !== undefined || n.actRows !== undefined}
					<span>행 {n.estRows !== undefined ? `추정 ${fmtRows(n.estRows)}` : ''}{n.actRows !== undefined ? ` → 실제 ${fmtRows(n.actRows)}` : ''}</span>
				{/if}
				{#if mis}<span class="badge badge-warning badge-soft badge-xs">추정 {fmt(Math.abs(mis))}배 {mis > 0 ? '적음' : '많음'}</span>{/if}
				{#if n.loops !== undefined && n.loops !== 1}<span>반복 {fmt(n.loops)}번</span>{/if}
				{#if n.totalMs !== undefined && n.children.length}<span>자식 포함 {fmtMs(n.totalMs)}</span>{/if}
				{#if n.cost !== undefined}<span class="text-base-content/60">비용 {fmt(n.cost, 1)}</span>{/if}
			</div>
			{#if n.props.length}
				<details class="mt-1 text-xs">
					<summary class="text-base-content/70 cursor-pointer">세부 {n.props.length}</summary>
					<dl class="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
						{#each n.props as [k, v], i (i)}
							<dt class="text-base-content/70">{k}</dt>
							<dd class="font-mono break-all">{v}</dd>
						{/each}
					</dl>
				</details>
			{/if}
		</div>
		{#if n.children.length}
			<ul role="group" class="plan-children">
				{#each n.children as c (c.id)}
					{@render nodeView(c, total)}
				{/each}
			</ul>
		{/if}
	</li>
{/snippet}

<style>
	.plan-tree,
	.plan-children {
		list-style: none;
		margin: 0;
		padding: 0;
		min-width: 22rem;
	}
	.plan-children {
		margin-left: 0.9rem;
		padding-left: 0.9rem;
		border-left: 2px solid color-mix(in oklab, var(--color-base-content) 12%, transparent);
	}
	.plan-node {
		margin-top: 0.4rem;
	}
</style>
