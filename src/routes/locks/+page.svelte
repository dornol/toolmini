<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import * as K from '#lib/locks.js';
	import type { Deadlock, Lock, Tx } from '#lib/locks.js';

	let text = $state('');
	const SAMPLES = [
		['MYSQL_ROWS', 'MySQL: 반대 순서'],
		['MYSQL_GAP', 'MySQL: 갭 락 + INSERT'],
		['MYSQL_INDEX', 'MySQL: 인덱스 ↔ PK'],
		['MARIADB', 'MariaDB'],
		['PG_LOG', 'PostgreSQL 로그'],
		['MYSQL_WAIT', 'MySQL 락 대기'],
		['PG_WAIT', 'PostgreSQL 락 대기']
	] as const;
	async function loadSample(k: (typeof SAMPLES)[number][0]) {
		const m = await import('#lib/locks-samples.js');
		text = m[k];
	}
	async function onFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (f) text = await f.text();
	}

	const r = $derived(text.trim() ? K.analyze(text) : null);
	const LV = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info' } as const;

	/** 이 락을 잡은 다른 트랜잭션 (같은 표·인덱스·키, PostgreSQL 은 같은 트랜잭션 번호) */
	function ownerOf(d: Deadlock, me: Tx, w: Lock): Tx | undefined {
		return d.txs.find((t) => t !== me && t.holds.some((h) => (h.kind === 'transaction' ? h.key === w.key : h.table === w.table && h.index === w.index && h.key === w.key)));
	}
	function cycle(d: Deadlock): string {
		const parts: string[] = [];
		let t: Tx | undefined = d.txs[0];
		const seen = new Set<Tx>();
		while (t && !seen.has(t)) {
			seen.add(t);
			parts.push(t.id);
			const w: Lock | undefined = t.waits[0];
			t = w ? ownerOf(d, t, w) : undefined;
		}
		if (t) parts.push(t.id);
		return parts.length > 2 ? parts.join(' → ') : '';
	}

	onHandoff('locks', (h) => (text = h.text));
</script>

{#snippet lockLine(l: Lock)}
	<div class="text-sm">
		<span class="font-mono font-semibold">{K.lockLabel(l)}</span>
		<span class="badge badge-ghost badge-sm ml-1 font-mono">{l.mode}</span>
		<div class="text-base-content/70 text-xs">{l.desc}</div>
	</div>
{/snippet}

<h1 class="page-title">DB 데드락 · 락 분석</h1>
<p class="page-lead">
	MySQL·MariaDB 의 <code>SHOW ENGINE INNODB STATUS</code>, PostgreSQL 서버 로그의 <code>deadlock detected</code>, 락 대기 중에 조회한 <code>sys.innodb_lock_waits</code>·<code>performance_schema.data_locks</code>·<code>pg_stat_activity</code>·<code>pg_locks</code>, 앱의 예외 메시지를 붙여 넣으면 트랜잭션마다 잡은 락과 기다린 락을 풀고, 흔한 데드락 모양과 고치는 법을 알려 줍니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">DB 출력</h2>
			<div class="ml-auto flex flex-wrap gap-1">
				{#each SAMPLES as [k, l] (k)}<button class="btn btn-xs btn-soft" onclick={() => loadSample(k)}>{l}</button>{/each}
				<label class="btn btn-xs btn-ghost">파일 열기<input type="file" class="hidden" accept=".txt,.log,text/plain" onchange={onFile} /></label>
			</div>
		</div>
		<textarea id="k-in" class="textarea h-48 w-full font-mono text-xs" bind:value={text} spellcheck="false" aria-label="DB 출력" placeholder="SHOW ENGINE INNODB STATUS\G 결과, PostgreSQL 로그의 deadlock detected 부분, 락 대기 조회 결과"></textarea>
		<details class="text-sm">
			<summary class="cursor-pointer">무엇을 붙여 넣나</summary>
			<pre class="output mt-2 overflow-x-auto text-xs">-- MySQL·MariaDB: 데드락 직후 (가장 최근 하나만 남음)
SHOW ENGINE INNODB STATUS\G
-- 모든 데드락을 에러 로그에 남기기
SET GLOBAL innodb_print_all_deadlocks = ON;

-- MySQL 8: 지금 누가 누구를 막고 있나 (대기 중에)
SELECT * FROM sys.innodb_lock_waits\G
SELECT * FROM performance_schema.data_locks\G

-- PostgreSQL: 서버 로그의 "deadlock detected" 줄과 그 아래 DETAIL
-- 락 대기도 로그에 남기기: log_lock_waits = on (deadlock_timeout 넘게 기다리면 기록)
SELECT pid, pg_blocking_pids(pid) AS blocked_by, state, wait_event_type, wait_event,
       now() - xact_start AS xact_age, query
  FROM pg_stat_activity WHERE datname = current_database() AND pid &lt;&gt; pg_backend_pid();
SELECT locktype, relation::regclass, mode, granted, pid, transactionid FROM pg_locks;</pre>
		</details>
	</div>
</section>

{#if r}
	<section class="panel mt-4" aria-labelledby="f-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="f-h" class="font-semibold">진단</h2>
				{#if r.engine}<span class="badge badge-ghost">{r.engine}</span>{/if}
				{#each r.kinds as k (k)}<span class="badge badge-ghost">{k}</span>{/each}
			</div>
			{#if !r.findings.length && !r.deadlocks.length && !r.heldLocks.length}
				<p class="text-base-content/70 text-sm">데드락·락 정보를 찾지 못했습니다. 위 "무엇을 붙여 넣나"를 보세요.</p>
			{/if}
			<ul class="flex flex-col gap-1" id="k-findings">
				{#each r.findings as f, i (i)}<li role="alert" class="alert {LV[f.level]} alert-soft py-2 text-sm">{f.msg}</li>{/each}
			</ul>
		</div>
	</section>

	{#each r.deadlocks as d, di (di)}
		<section class="panel mt-4" aria-labelledby="d-h-{di}">
			<div class="card-body gap-4">
				<div class="flex flex-wrap items-baseline gap-2">
					<h2 id="d-h-{di}" class="font-semibold">데드락 · {d.pattern.title}</h2>
					{#if d.time}<span class="text-base-content/60 text-sm">{d.time}</span>{/if}
					{#if cycle(d)}<span class="badge badge-error badge-soft font-mono">{cycle(d)}</span>{/if}
				</div>
				<p class="text-sm">{d.pattern.explain}</p>
				<div class="grid gap-3 md:grid-cols-2">
					{#each d.txs as t (t.id)}
						<div class="rounded-box border p-3 {d.victim === t.id ? 'border-error' : 'border-base-300'}">
							<div class="flex flex-wrap items-center gap-2">
								<span class="font-semibold">{t.id}</span>
								{#if t.trx}<span class="text-base-content/60 text-xs">trx {t.trx}</span>{/if}
								{#if t.active}<span class="text-base-content/60 text-xs">열린 지 {t.active}</span>{/if}
								{#if t.rows !== undefined}<span class="text-base-content/60 text-xs">행 락 {t.rows} · undo {t.undo ?? 0}</span>{/if}
								{#if d.victim === t.id}<span class="badge badge-error badge-sm">롤백됨</span>{/if}
							</div>
							{#if t.sql}<pre class="output mt-2 text-xs whitespace-pre-wrap">{t.sql}</pre>{/if}
							{#if t.context}<p class="text-base-content/60 mt-1 text-xs">{t.context}</p>{/if}
							<div class="mt-2 flex flex-col gap-2">
								{#each t.holds as l, i (i)}<div class="border-success border-l-4 pl-2"><div class="text-success text-xs font-semibold">잡고 있음</div>{@render lockLine(l)}</div>{/each}
								{#each t.waits as l, i (i)}
									{@const o = ownerOf(d, t, l)}
									<div class="border-error border-l-4 pl-2"><div class="text-error text-xs font-semibold">기다림{o ? ` → ${o.id} 가 잡고 있음` : ''}</div>{@render lockLine(l)}</div>
								{/each}
							</div>
						</div>
					{/each}
				</div>
				<p class="text-base-content/60 text-xs">SQL 은 데드락 순간 실행 중이던 문장만 보입니다. 먼저 락을 잡은 앞선 문장(같은 트랜잭션의 이전 UPDATE·SELECT … FOR UPDATE)은 앱 코드나 general log 에서 찾으세요.</p>
				<div>
					<h3 class="text-sm font-semibold">고치는 법</h3>
					<ul class="list-disc pl-5 text-sm">{#each d.pattern.fixes as f (f)}<li>{f}</li>{/each}</ul>
				</div>
			</div>
		</section>
	{/each}

	{#if r.waits.length}
		<section class="panel mt-4" aria-labelledby="w-h">
			<div class="card-body gap-2">
				<h2 id="w-h" class="font-semibold">락 대기</h2>
				<div class="overflow-x-auto">
					<table class="table-sm table" id="k-waits">
						<thead><tr><th>기다리는 쪽</th><th>막고 있는 쪽</th><th>락</th><th></th></tr></thead>
						<tbody>
							{#each r.waits as w, i (i)}
								<tr>
									<td class="align-top"><div class="font-semibold">{w.waiting.id}</div>{#if w.waiting.age}<div class="text-xs">기다린 시간 {w.waiting.age}</div>{/if}{#if w.waiting.sql}<code class="text-xs break-all">{w.waiting.sql}</code>{/if}</td>
									<td class="align-top">
										<div class="font-semibold">{w.blocking.id}</div>
										{#if w.blocking.age}<div class="text-xs">트랜잭션 {w.blocking.age}째</div>{/if}
										{#if w.blocking.idle}<span class="badge badge-warning badge-sm">아무것도 안 하는 트랜잭션</span>{:else if w.blocking.sql}<code class="text-xs break-all">{w.blocking.sql}</code>{/if}
										{#if w.blocking.state}<div class="text-base-content/60 text-xs">{w.blocking.state}</div>{/if}
									</td>
									<td class="align-top">{#if w.lock}{@render lockLine(w.lock)}{/if}</td>
									<td class="align-top">{#if w.blocking.kill}<code class="text-xs whitespace-nowrap">{w.blocking.kill}</code>{/if}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	{/if}

	{#if r.heldLocks.length}
		<section class="panel mt-4" aria-labelledby="h-h">
			<div class="card-body gap-2">
				<h2 id="h-h" class="font-semibold">락 목록 ({r.heldLocks.length})</h2>
				<div class="overflow-x-auto">
					<table class="table-xs table">
						<thead><tr><th>주인</th><th>대상</th><th>모드</th><th>뜻</th><th>상태</th></tr></thead>
						<tbody>
							{#each r.heldLocks as h, i (i)}
								<tr class={h.lock.waiting ? 'bg-error/5' : ''}>
									<td class="whitespace-nowrap">{h.owner}</td>
									<td class="font-mono">{h.lock.table ?? ''}{h.lock.index ? ` · ${h.lock.index}` : ''}{h.lock.key && h.lock.key !== h.lock.table ? ` · ${h.lock.key}` : ''}</td>
									<td class="font-mono">{h.lock.mode}</td>
									<td class="text-base-content/70">{h.lock.desc}</td>
									<td>{#if h.lock.waiting}<span class="badge badge-error badge-sm">기다림</span>{:else}<span class="badge badge-success badge-sm badge-soft">잡음</span>{/if}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	{/if}
{/if}
