<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as Q from '#lib/sql.js';
	import { format } from 'sql-formatter';

	const SAMPLE = `2026-12-10T10:21:33.512+09:00 DEBUG 4821 --- [app] [nio-8080-exec-1] c.e.app.mapper.UserMapper.findUsers  : ==>  Preparing: SELECT u.id, u.name FROM users u WHERE u.status = ? AND u.name LIKE CONCAT('%', ?, '%') AND u.created_at >= ? /* tenant ? */ AND u.deleted = ? ORDER BY u.id LIMIT ?
2026-12-10T10:21:33.513+09:00 DEBUG 4821 --- [app] [nio-8080-exec-1] c.e.app.mapper.UserMapper.findUsers  : ==> Parameters: ACTIVE(String), O'Brien(String), 2026-01-01T00:00(LocalDateTime), false(Boolean), 20(Integer)
2026-12-10T10:21:33.520+09:00 DEBUG 4821 --- [app] [nio-8080-exec-1] c.e.app.mapper.UserMapper.findUsers  : <==      Total: 3`;

	let input = $state(SAMPLE);
	let dialect = $state<Q.Dialect>('mysql');
	let mode = $state<'pretty' | 'compact' | 'raw'>('pretty');
	let kwCase = $state<'upper' | 'lower' | 'preserve'>('upper');
	let indent = $state<'2' | '4' | 'tab'>('2');
	let manual = $state('');

	let stmts = $derived(Q.parseLog(input));
	let plain = $derived(stmts.length === 0 && input.trim() !== '');
	let plainPh = $derived(plain ? Q.placeholders(input, dialect) : null);

	function manualParams(text: string): Q.Param[] {
		if (!text.trim()) return [];
		// MyBatis Parameters 줄을 그대로 붙여 넣은 경우
		if (/\([\w$.]+(?:\[\])*\)(?:, |\s*$)/.test(text) && !text.includes('\n')) return Q.parseMybatisParams(text.replace(/^.*Parameters: ?/, ''));
		return text.replace(/\n$/, '').split('\n').map(Q.guessParam);
	}

	function pretty(sql: string): { text: string; error?: string } {
		if (mode === 'raw') return { text: sql };
		if (mode === 'compact') return { text: Q.compact(sql, dialect) };
		try {
			return {
				text: format(sql, {
					language: dialect,
					keywordCase: kwCase,
					tabWidth: indent === '4' ? 4 : 2,
					useTabs: indent === 'tab',
					paramTypes: dialect === 'postgresql' ? { positional: true, numbered: ['$'], named: [':'] } : { positional: true, named: [':'] }
				})
			};
		} catch (e) {
			return { text: sql, error: (e as Error).message.split('\n')[0] };
		}
	}

	type View = { stmt: Q.Stmt; bound: Q.Bound; out: { text: string; error?: string }; notes: string[] };
	let views = $derived.by((): View[] => {
		const list: Q.Stmt[] = plain ? [{ sql: input.trim(), params: manualParams(manual), source: 'p6spy', line: 1 }] : stmts;
		return list.map((stmt) => {
			const fixed = Q.restoreLineComments(stmt.sql, dialect);
			const bound = Q.bind(fixed.sql, stmt.params, dialect);
			const notes: string[] = [];
			if (fixed.restored) notes.push(`한 줄로 찍힌 로그라 -- 주석 ${fixed.restored}개는 뒤의 긴 공백을 줄바꿈으로 보고 끝을 나눴습니다`);
			if (bound.missing) notes.push(`값이 없는 자리표시자 ${bound.missing}개를 그대로 두었습니다`);
			if (bound.unknown) notes.push(`로그에 값이 찍히지 않은 파라미터 ${bound.unknown}개는 ?로 남겼습니다 (MyBatis는 byte[]를 [B@… 로만 찍습니다)`);
			if (bound.extra) notes.push(`자리표시자보다 값이 ${bound.extra}개 많습니다`);
			if (stmt.source === 'mybatis' && !fixed.restored && Q.lex(fixed.sql, dialect).some((t) => t.kind === 'comment' && !t.text.startsWith('/*')))
				notes.push('MyBatis 로그는 줄바꿈을 공백으로 바꿔 찍어서, -- 주석 뒤의 SQL까지 한 줄로 붙어 주석이 되었습니다. 매퍼의 -- 주석을 /* */로 바꾸면 정확히 복원됩니다');
			if (stmt.source === 'hibernate' && stmt.params.some((p) => p.value === null && !p.unknown))
				notes.push('Hibernate는 문자열 "null"도 [null]로 찍어서 NULL로 채웠습니다');
			return { stmt, bound, out: pretty(bound.sql), notes };
		});
	});
	let allText = $derived(views.map((v) => v.out.text.replace(/;?\s*$/, ';')).join('\n\n'));

	const SOURCE_LABEL: Record<Q.Source, string> = { mybatis: 'MyBatis', hibernate: 'Hibernate', jdbc: 'JdbcTemplate', p6spy: 'SQL' };

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('sql', (h) => {
		input = h.text;
	});
</script>

<h1 class="page-title">SQL 포맷 · 바인딩</h1>
<p class="page-lead">
	MyBatis·Hibernate·JdbcTemplate·p6spy 로그를 붙여 넣으면 <code>?</code> 자리에 파라미터 값을 넣어 바로 실행할 수 있는 SQL로 만듭니다. 문자열·주석 안의
	<code>?</code>는 건드리지 않습니다. SQL만 넣으면 정렬하거나 값을 직접 채울 수 있습니다.
</p>

<section class="panel">
	<div class="card-body">
		<div class="flex flex-wrap items-end gap-3">
			<label class="form-control">
				<span class="label-text text-sm">DB</span>
				<select id="dialect" class="select select-sm w-auto" bind:value={dialect}>
					{#each Q.DIALECTS as d (d.key)}<option value={d.key}>{d.label}</option>{/each}
				</select>
			</label>
			<div class="join" role="group" aria-label="출력 모양">
				{#each [['pretty', '정렬'], ['compact', '한 줄'], ['raw', '원문']] as [k, l] (k)}
					<button class="btn btn-sm join-item {mode === k ? 'btn-primary' : ''}" aria-pressed={mode === k} onclick={() => (mode = k as typeof mode)}>{l}</button>
				{/each}
			</div>
			{#if mode === 'pretty'}
				<label class="form-control">
					<span class="label-text text-sm">키워드</span>
					<select class="select select-sm w-auto" bind:value={kwCase} aria-label="키워드 대소문자">
						<option value="upper">대문자</option><option value="lower">소문자</option><option value="preserve">그대로</option>
					</select>
				</label>
				<label class="form-control">
					<span class="label-text text-sm">들여쓰기</span>
					<select class="select select-sm w-auto" bind:value={indent} aria-label="들여쓰기">
						<option value="2">공백 2</option><option value="4">공백 4</option><option value="tab">탭</option>
					</select>
				</label>
			{/if}
			<button class="btn btn-sm btn-ghost border-base-300 ml-auto" onclick={() => (input = '')}>지우기</button>
		</div>
		<BigText
			id="sql-input"
			aria-label="로그 또는 SQL"
			class="textarea mt-2 h-56 w-full font-mono text-sm"
			bind:value={input}
			spellcheck="false"
			placeholder="==>  Preparing: … / ==> Parameters: … 로그, Hibernate 로그, 또는 SQL"
		 />
		<p class="text-base-content/70 text-sm" id="detected">
			{#if stmts.length}
				로그에서 SQL {stmts.length}개를 찾았습니다 ({[...new Set(stmts.map((s) => SOURCE_LABEL[s.source]))].join(', ')})
			{:else if plain}
				로그 형식이 아니라 SQL로 봅니다{plainPh?.toks.length ? ` · 자리표시자 ${plainPh.toks.length}개` : ''}
			{/if}
		</p>
		{#if plain && plainPh?.toks.length}
			<label class="form-control mt-1">
				<span class="label-text text-sm">
					값 — 한 줄에 하나 ({plainPh.style === ':' ? `순서: ${plainPh.names.join(', ')}` : `${plainPh.style === '$' ? '$1부터' : '? 순서대로'}`}). 따옴표 없는 숫자·true·NULL은 그대로, 나머지는 문자열.
					MyBatis Parameters 줄을 붙여 넣어도 됩니다.
				</span>
				<textarea id="manual-params" class="textarea h-28 w-full font-mono text-sm" bind:value={manual} spellcheck="false"></textarea>
			</label>
		{/if}
	</div>
</section>

{#if views.length > 1}
	<div class="mb-2 flex items-center gap-2">
		<span class="text-sm">SQL {views.length}개</span>
		<CopyButton text={allText} label="모두 복사" />
	</div>
{/if}

{#each views as v, i (i)}
	<section class="panel" data-stmt={i}>
		<div class="card-body">
			<div class="flex flex-wrap items-center gap-2">
				{#if !plain}
					<span class="badge badge-soft badge-primary">{SOURCE_LABEL[v.stmt.source]}</span>
					<span class="text-base-content/70 text-sm">{v.stmt.line}행</span>
				{/if}
				{#if v.bound.count}
					<span class="text-base-content/70 text-sm">값 {v.bound.count - v.bound.missing - v.bound.unknown}/{v.bound.count}개 채움</span>
				{/if}
				<span class="ml-auto"><CopyButton text={v.out.text} /></span>
			</div>
			<pre class="output max-h-[32rem] overflow-auto" data-out>{v.out.text}</pre>
			{#if v.out.error}<p class="text-warning text-sm">정렬하지 못해 원문을 보여 줍니다: {v.out.error}</p>{/if}
			{#each v.notes as n (n)}<p class="text-warning text-sm">{n}</p>{/each}
			{#if v.stmt.params.length}
				<details class="mt-1">
					<summary class="cursor-pointer text-sm">파라미터 {v.stmt.params.length}개</summary>
					<div class="overflow-x-auto">
						<table class="table table-sm">
							<thead><tr><th>#</th><th>값</th><th>타입</th><th>SQL</th></tr></thead>
							<tbody>
								{#each v.stmt.params as p, k (k)}
									<tr>
										<td>{k + 1}</td>
										<td class="font-mono text-sm break-all whitespace-pre-wrap">{p.value ?? 'null'}</td>
										<td class="text-sm">{p.type ?? ''}</td>
										<td class="font-mono text-sm break-all">{p.unknown ? '?' : Q.literal(p, dialect)}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				</details>
			{/if}
		</div>
	</section>
{/each}

<p class="text-base-content/70 text-xs">
	문자열은 작은따옴표를 두 번 써서 감싸고, MySQL·MariaDB에서는 백슬래시도 이스케이프합니다. Oracle은 날짜를 DATE·TIMESTAMP 리터럴로, SQL Server·Oracle·SQLite는 불리언을 1/0으로 넣습니다. 입력은 브라우저 밖으로 나가지 않습니다.
</p>
