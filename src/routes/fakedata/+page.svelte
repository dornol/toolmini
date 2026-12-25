<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as F from '#lib/fakedata.js';
	import type { Column, Dialect } from '#lib/fakedata.js';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import X from '@lucide/svelte/icons/x';
	import Plus from '@lucide/svelte/icons/plus';
	import Dices from '@lucide/svelte/icons/dices';
	import Download from '@lucide/svelte/icons/download';
	import { saveFile } from '#lib/download.js';
	import * as DT from '#lib/dummytext.js';

	const STORE = 'fakedata-state';
	const MAX_ROWS = 100000;
	const PREVIEW_ROWS = 20;
	/** 화면에 보여 줄 출력 길이 (복사·다운로드는 전체) */
	const SHOW_CHARS = 60000;

	const clone = (cols: Column[]) => cols.map((c) => ({ ...c, params: { ...c.params } }));
	const newSeed = () => Math.random().toString(36).slice(2, 8);

	let columns = $state<Column[]>(clone(F.PRESETS[0].columns));
	let table = $state(F.PRESETS[0].table);
	let count = $state(10);
	let seed = $state(newSeed());
	type Out = 'preview' | 'json' | 'jsonl' | 'csv' | 'sql';
	let out = $state<Out>('preview');
	let dialect = $state<Dialect>('mysql');
	let batch = $state(100);
	let csvSep = $state(',');
	let csvBom = $state(true);
	let csvHeader = $state(true);
	let ddlOpen = $state(false);
	let ddl = $state('');
	let ddlError = $state('');
	let notes = $state<string[]>([]);
	let loaded = $state(false);

	onMount(() => {
		try {
			const s = JSON.parse(localStorage.getItem(STORE) ?? 'null');
			if (s && Array.isArray(s.columns) && s.columns.every((c: Column) => F.GEN_BY_ID.has(c.gen))) {
				columns = s.columns;
				table = s.table ?? table;
				count = s.count ?? count;
				seed = s.seed ?? seed;
				out = s.out ?? out;
				dialect = s.dialect ?? dialect;
				batch = s.batch ?? batch;
				csvSep = s.csvSep ?? csvSep;
				csvBom = s.csvBom ?? csvBom;
				csvHeader = s.csvHeader ?? csvHeader;
			}
		} catch {
			/* 저장값이 깨졌으면 기본값 */
		}
		loaded = true;
	});
	$effect(() => {
		const s = JSON.stringify({ columns, table, count, seed, out, dialect, batch, csvSep, csvBom, csvHeader });
		if (loaded) localStorage.setItem(STORE, s);
	});

	function usePreset(id: string) {
		const p = F.PRESETS.find((x) => x.id === id)!;
		columns = clone(p.columns);
		table = p.table;
		notes = [];
	}
	function readDdl() {
		try {
			const t = F.parseDdl(ddl);
			columns = t.columns;
			table = t.table;
			notes = t.notes;
			ddlError = '';
			ddlOpen = false;
		} catch (e) {
			ddlError = (e as Error).message;
		}
	}
	function addColumn() {
		let i = columns.length + 1;
		while (columns.some((c) => c.name === `col${i}`)) i++;
		columns.push(F.column(`col${i}`, 'sentence_ko'));
	}
	function move(i: number, d: number) {
		const j = i + d;
		if (j < 0 || j >= columns.length) return;
		[columns[i], columns[j]] = [columns[j], columns[i]];
	}
	function setGen(c: Column, id: string) {
		c.gen = id;
		// 새 생성기의 기본값으로 (같은 이름의 값은 남긴다)
		const defs = F.GEN_BY_ID.get(id)?.params ?? [];
		c.params = Object.fromEntries(defs.map((p) => [p.key, c.params[p.key] ?? p.default]));
	}

	const groups = [...new Set(F.GENERATORS.map((g) => g.group))];
	const rowsN = $derived(Math.min(MAX_ROWS, Math.max(1, Math.floor(Number(count) || 1))));

	const result = $derived.by(() => {
		const dup = columns.map((c) => c.name.trim()).filter((n, i, a) => n && a.indexOf(n) !== i);
		if (columns.some((c) => !c.name.trim())) return { error: '이름이 빈 컬럼이 있습니다' };
		if (dup.length) return { error: `컬럼 이름이 겹칩니다: ${[...new Set(dup)].join(', ')}` };
		if (!columns.length) return { error: '컬럼을 하나 이상 추가하세요' };
		try {
			return { rows: F.generate(columns, rowsN, seed) };
		} catch (e) {
			return { error: (e as Error).message };
		}
	});

	const text = $derived.by(() => {
		if (!('rows' in result) || !result.rows) return '';
		const rows = result.rows;
		switch (out) {
			case 'json':
				return F.toJson(columns, rows);
			case 'jsonl':
				return F.toJson(columns, rows, true) + '\n';
			case 'csv':
				return F.toCsv(columns, rows, { sep: csvSep, bom: csvBom, header: csvHeader });
			case 'sql':
				return F.toSql(columns, rows, { dialect, table: table.trim() || 'sample', batch });
			default:
				return '';
		}
	});
	/** 복사용: BOM 은 파일에만 */
	const copyText = $derived(text.replace(/^﻿/, ''));
	const shown = $derived(text.length > SHOW_CHARS ? copyText.slice(0, SHOW_CHARS) : copyText);

	const preview = $derived.by(() => {
		if (!('rows' in result) || !result.rows) return [];
		const json = JSON.parse(F.toJson(columns, result.rows.slice(0, PREVIEW_ROWS))) as Record<string, unknown>[];
		return json;
	});

	const EXT: Record<Out, [string, string]> = { preview: ['', ''], json: ['json', 'application/json'], jsonl: ['jsonl', 'application/x-ndjson'], csv: ['csv', 'text/csv'], sql: ['sql', 'application/sql'] };
	function download() {
		const [ext, type] = EXT[out];
		saveFile(text, `${(table.trim() || 'sample').replace(/[^\w가-힣.-]+/g, '_')}.${ext}`, `${type};charset=utf-8`);
	}
	const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
	const bytes = $derived(new Blob([text]).size);

	const OUTS: [Out, string][] = [
		['preview', '미리보기'],
		['json', 'JSON'],
		['jsonl', 'JSON Lines'],
		['csv', 'CSV'],
		['sql', 'SQL INSERT']
	];
	const cell = (v: unknown) => (v === null ? 'NULL' : typeof v === 'boolean' ? String(v) : String(v));

	// ── 더미 글 ──
	let dt = $state<DT.DummyOpts>({ lang: 'ko', unit: 'paragraphs', count: 3, classic: true, html: false, seed: 'toolmini' });
	const dtOut = $derived(dummyOrEmpty(dt));
	function dummyOrEmpty(o: DT.DummyOpts) {
		return Number.isFinite(o.count) && o.count > 0 ? DT.dummyText(o) : '';
	}
	const dtM = $derived(DT.measure(dtOut));
	const DT_UNITS: [DT.Unit, string][] = [
		['paragraphs', '문단'],
		['sentences', '문장'],
		['words', '단어'],
		['chars', '글자'],
		['bytes-utf8', '바이트 (UTF-8)'],
		['bytes-euckr', '바이트 (EUC-KR·CP949)']
	];
</script>

<h1 class="page-title">테스트 데이터</h1>
<p class="page-lead">
	한글 이름·주소·휴대폰·사업자등록번호 등 그럴듯한 가짜 데이터를 만들어 JSON·CSV·SQL INSERT 로 냅니다. CREATE TABLE 을 붙여 넣으면 컬럼 이름·타입·길이를 보고 알맞은 값을 고릅니다. 이메일은 example.com, 휴대폰은
	010-0xxx 처럼 실제와 겹치지 않는 값만 쓰고, 주민등록번호는 만들지 않습니다. 시험용 그림·아바타·업로드 파일은 <a class="link" href={resolve('/image-gen')}>테스트 이미지 생성</a>에서.
</p>

<section class="panel">
	<div class="card-body gap-4">
		<div class="flex flex-wrap items-center gap-2">
			<span class="text-sm font-medium">예시</span>
			{#each F.PRESETS as p (p.id)}
				<button class="btn btn-sm btn-soft" onclick={() => usePreset(p.id)}>{p.label}</button>
			{/each}
			<button class="btn btn-sm btn-ghost border-base-300" aria-expanded={ddlOpen} onclick={() => (ddlOpen = !ddlOpen)}>CREATE TABLE 에서 가져오기</button>
		</div>

		{#if ddlOpen}
			<div class="bg-base-200/50 flex flex-col gap-2 rounded-box p-3">
				<label class="text-sm font-medium" for="ddl">CREATE TABLE 문 (MySQL·PostgreSQL·Oracle·SQL Server)</label>
				<textarea id="ddl" class="textarea h-40 w-full font-mono text-xs" bind:value={ddl} spellcheck="false" placeholder={'CREATE TABLE member (\n  id BIGINT PRIMARY KEY,\n  name VARCHAR(20) NOT NULL,\n  email VARCHAR(100) UNIQUE,\n  created_at DATETIME\n);'}></textarea>
				{#if ddlError}<p class="text-error text-sm" role="alert">{ddlError}</p>{/if}
				<div><button class="btn btn-sm btn-primary" onclick={readDdl} disabled={!ddl.trim()}>컬럼 읽기</button></div>
			</div>
		{/if}

		{#each notes as n (n)}
			<div role="note" class="alert alert-info alert-soft py-2 text-sm">{n}</div>
		{/each}

		<div>
			<h2 id="cols-h" class="mb-2 font-semibold">컬럼 <span class="text-base-content/60 text-sm font-normal">{columns.length}개</span></h2>
			<ul class="flex flex-col gap-2" aria-labelledby="cols-h">
				{#each columns as c, i (i)}
					{const g = $derived(F.GEN_BY_ID.get(c.gen))}
					<li class="border-base-300 flex flex-wrap items-end gap-2 rounded-box border p-2">
						<label class="flex flex-col gap-1">
							<span class="text-base-content/70 text-xs">이름</span>
							<input class="input input-sm w-36 font-mono" bind:value={c.name} aria-label="{i + 1}번째 컬럼 이름" spellcheck="false" />
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-base-content/70 text-xs">값 종류</span>
							<select class="select select-sm w-56" value={c.gen} onchange={(e) => setGen(c, e.currentTarget.value)} aria-label="{c.name} 값 종류">
								{#each groups as grp (grp)}
									<optgroup label={grp}>
										{#each F.GENERATORS.filter((x) => x.group === grp) as x (x.id)}
											<option value={x.id}>{x.label}</option>
										{/each}
									</optgroup>
								{/each}
							</select>
						</label>
						{#each g?.params ?? [] as p (p.key)}
							<label class="flex flex-col gap-1">
								<span class="text-base-content/70 text-xs">{p.label}</span>
								{#if p.type === 'select'}
									<select class="select select-sm w-auto" bind:value={c.params[p.key]} aria-label="{c.name} {p.label}">
										{#each p.options ?? [] as [v, l] (v)}<option value={v}>{l}</option>{/each}
									</select>
								{:else}
									<input
										class="input input-sm {p.type === 'number' ? 'w-24' : p.type === 'date' ? 'w-36' : 'w-56'} font-mono"
										type={p.type === 'number' ? 'number' : p.type === 'date' ? 'date' : 'text'}
										value={c.params[p.key] ?? p.default}
										oninput={(e) => (c.params[p.key] = e.currentTarget.value)}
										aria-label="{c.name} {p.label}"
										spellcheck="false"
									/>
								{/if}
							</label>
						{/each}
						<label class="flex flex-col gap-1">
							<span class="text-base-content/70 text-xs">NULL %</span>
							<input class="input input-sm w-20" type="number" min="0" max="100" bind:value={c.nullPct} aria-label="{c.name} NULL 비율" />
						</label>
						<label class="label h-8 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={c.unique} /> 고유</label>
						{#if c.maxLen || c.maxBytes}
							<span class="badge badge-ghost badge-sm h-8" title="CREATE TABLE 의 길이 제한. 넘으면 다시 뽑거나 자릅니다">≤ {c.maxLen ? `${c.maxLen}자` : `${c.maxBytes}바이트`}</span>
						{/if}
						<div class="ml-auto flex gap-1">
							<button class="btn btn-sm btn-ghost btn-square" onclick={() => move(i, -1)} disabled={i === 0} aria-label="{c.name} 위로"><ArrowUp size={16} /></button>
							<button class="btn btn-sm btn-ghost btn-square" onclick={() => move(i, 1)} disabled={i === columns.length - 1} aria-label="{c.name} 아래로"><ArrowDown size={16} /></button>
							<button class="btn btn-sm btn-ghost btn-square" onclick={() => columns.splice(i, 1)} aria-label="{c.name} 지우기"><X size={16} /></button>
						</div>
					</li>
				{/each}
			</ul>
			<button class="btn btn-sm btn-ghost border-base-300 mt-2" onclick={addColumn}><Plus size={16} /> 컬럼 추가</button>
		</div>

		<div class="flex flex-wrap items-center gap-3">
			<label class="input input-sm w-40">
				<span class="label">행 수</span>
				<input type="number" min="1" max={MAX_ROWS} bind:value={count} aria-label="행 수" />
			</label>
			<label class="input input-sm w-48" title="같은 시드면 언제나 같은 데이터가 나옵니다">
				<span class="label">시드</span>
				<input bind:value={seed} aria-label="시드" spellcheck="false" class="font-mono" />
			</label>
			<button class="btn btn-sm btn-ghost border-base-300" onclick={() => (seed = newSeed())}><Dices size={16} /> 새로 만들기</button>
			{#if Number(count) > MAX_ROWS}<span class="text-warning text-sm">최대 {MAX_ROWS.toLocaleString()}행까지 만듭니다</span>{/if}
		</div>
	</div>
</section>

<section class="panel" aria-labelledby="out-h">
	<div class="card-body gap-3">
		<h2 id="out-h" class="sr-only">결과</h2>
		<div role="tablist" class="tabs tabs-box tabs-sm w-fit">
			{#each OUTS as [v, l] (v)}
				<button role="tab" aria-selected={out === v} class={['tab', { 'tab-active': out === v }]} onclick={() => (out = v)}>{l}</button>
			{/each}
		</div>

		{#if out === 'csv'}
			<div class="flex flex-wrap items-center gap-4">
				<label class="flex items-center gap-2 text-sm">
					구분자
					<select class="select select-sm w-auto" bind:value={csvSep} aria-label="CSV 구분자">
						<option value=",">쉼표 ,</option>
						<option value={'\t'}>탭 (TSV)</option>
						<option value=";">세미콜론 ;</option>
					</select>
				</label>
				<label class="label text-sm" title="엑셀에서 한글이 깨지지 않도록 파일 앞에 BOM 을 붙입니다 (다운로드에만)"><input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={csvBom} /> 엑셀용 BOM</label>
				<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={csvHeader} /> 머리글</label>
			</div>
		{:else if out === 'sql'}
			<div class="flex flex-wrap items-center gap-3">
				<label class="flex items-center gap-2 text-sm">
					DB
					<select class="select select-sm w-auto" bind:value={dialect} aria-label="DB 종류">
						{#each F.DIALECTS as [v, l] (v)}<option value={v}>{l}</option>{/each}
					</select>
				</label>
				<label class="input input-sm w-56">
					<span class="label">테이블</span>
					<input bind:value={table} aria-label="테이블 이름" spellcheck="false" class="font-mono" />
				</label>
				{#if dialect !== 'oracle'}
					<label class="input input-sm w-44" title="INSERT 한 문장에 넣을 행 수">
						<span class="label">묶음</span>
						<input type="number" min="1" max={dialect === 'sqlserver' ? 1000 : 100000} bind:value={batch} aria-label="한 문장에 넣을 행 수" />
					</label>
				{:else}
					<span class="text-base-content/70 text-sm">Oracle 은 한 행씩 INSERT 합니다</span>
				{/if}
			</div>
		{/if}

		{#if 'error' in result}
			<div role="alert" class="alert alert-error alert-soft text-sm">{result.error}</div>
		{:else if out === 'preview'}
			<p class="text-base-content/70 text-sm">앞의 {Math.min(PREVIEW_ROWS, rowsN)}행 / 전체 {rowsN.toLocaleString()}행</p>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 표는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="overflow-x-auto" tabindex="0" role="region" aria-label="미리보기 표">
				<table class="table-zebra table-sm table whitespace-nowrap">
					<thead>
						<tr>{#each columns as c, i (i)}<th class="font-mono">{c.name}</th>{/each}</tr>
					</thead>
					<tbody>
						{#each preview as row, ri (ri)}
							<tr>
								{#each columns as c, i (i)}
									{const v = $derived(row[c.name])}
									<td class="max-w-80 truncate {v === null ? 'text-base-content/60 italic' : ''} {typeof v === 'number' ? 'text-right tabular-nums' : ''}" title={cell(v)}>{cell(v)}</td>
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<div class="flex flex-wrap items-center gap-2">
				<span class="text-base-content/70 text-sm">{rowsN.toLocaleString()}행 · {fmtSize(bytes)}</span>
				<div class="ml-auto flex gap-2">
					<CopyButton text={copyText} label="전체 복사" />
					<button class="btn btn-xs btn-ghost border-base-300" onclick={download}><Download size={14} /> 내려받기</button>
				</div>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 결과 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<pre class="bg-base-200 max-h-[32rem] overflow-auto rounded-box p-3 font-mono text-xs leading-relaxed" tabindex="0" aria-label="결과">{shown}</pre>
			{#if text.length > SHOW_CHARS}
				<p class="text-base-content/70 text-sm">화면에는 앞부분만 보입니다. 전체는 복사하거나 내려받으세요.</p>
			{/if}
		{/if}
	</div>
</section>

<section class="panel" aria-labelledby="dt-h">
	<div class="card-body gap-3">
		<h2 class="card-title" id="dt-h">더미 글</h2>
		<div class="flex flex-wrap items-end gap-3">
			<div class="join" role="group" aria-label="언어">
				<button class="btn btn-sm join-item {dt.lang === 'ko' ? 'btn-primary' : ''}" aria-pressed={dt.lang === 'ko'} onclick={() => (dt.lang = 'ko')}>한글</button>
				<button class="btn btn-sm join-item {dt.lang === 'lorem' ? 'btn-primary' : ''}" aria-pressed={dt.lang === 'lorem'} onclick={() => (dt.lang = 'lorem')}>Lorem ipsum</button>
			</div>
			<label class="flex flex-col gap-1 text-sm"><span>개수</span><input id="dt-count" type="number" min="1" class="input input-sm w-28" bind:value={dt.count} /></label>
			<label class="flex flex-col gap-1 text-sm"><span>단위</span>
				<select id="dt-unit" class="select select-sm w-auto" bind:value={dt.unit}>{#each DT_UNITS as [k, l] (k)}<option value={k}>{l}</option>{/each}</select>
			</label>
			{#if dt.lang === 'lorem'}<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={dt.classic} /> "Lorem ipsum dolor sit amet…" 로 시작</label>{/if}
			{#if dt.unit === 'paragraphs'}<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={dt.html} /> &lt;p&gt; 로 감싸기</label>{/if}
			<label class="flex flex-col gap-1 text-sm"><span>시드</span><input class="input input-sm w-28" bind:value={dt.seed} /></label>
			<span class="ml-auto"><CopyButton text={dtOut} /></span>
		</div>
		<pre class="output max-h-80 overflow-auto whitespace-pre-wrap" id="dt-out">{dtOut}</pre>
		<p class="text-base-content/70 text-xs" id="dt-measure">글자 {dtM.chars} · 단어 {dtM.words} · UTF-8 {dtM.utf8}바이트 · EUC-KR {dtM.euckr}바이트{dtM.lines > 1 ? ` · ${dtM.lines}줄` : ''}</p>
		<p class="text-base-content/70 text-xs">바이트 단위는 VARCHAR(n BYTE)·MySQL euckr 컬럼 한도 시험용으로 딱 그 바이트 수에 맞춥니다 (한글이 모자라면 끝을 . 으로 채움).</p>
	</div>
</section>
