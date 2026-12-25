<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { maxOf } from '#lib/utils.js';
	import { onHandoff, onFileHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import * as C from '#lib/csv.js';
	import type { Book, Dialect } from '#lib/csv.js';
	import { saveFile } from '#lib/download.js';

	const SAMPLE = `주문번호,고객명,전화,금액,주문일,카드번호,우편번호,메모
00123,김민준,01012345678,12000,2026-03-05,1234567890123456,06236,"쉼표, 있음"
124,이서연,1098765432,35000,2026-12-31,1.23457E+15,4524,"따옴표 ""강조"""
00125,박도윤,0212345678,1500.5,1999-01-01,4111111111111111,13529,"줄
바꿈"
`;

	let book = $state.raw<Book | null>(null);
	let fileName = $state('');
	let error = $state('');
	let text = $state('');
	let delimiter = $state<string>('auto');
	let sheet = $state(0);
	let header = $state(true);
	let filter = $state('');
	let sort = $state<{ col: number; desc: boolean } | null>(null);
	const LIMIT = 300;

	onFileHandoff('csv', (h) => onfiles([h.file]));
	async function onfiles(files: File[]) {
		const f = files[0];
		if (!f) return;
		error = '';
		try {
			const b = new Uint8Array(await f.arrayBuffer());
			book = await C.readFile(b, f.name);
			fileName = f.name.replace(/\.[^.]+$/, '');
			text = '';
			reset();
		} catch (e) {
			book = null;
			error = e instanceof Error ? e.message : String(e);
		}
	}
	function reset() {
		sheet = Math.max(0, book?.tables.findIndex((t) => !t.hidden) ?? 0);
		sort = null;
		filter = '';
		delimiter = 'auto';
	}
	// 붙여 넣은 글
	$effect(() => {
		if (!text.trim()) return;
		book = C.readCsv(text, delimiter === 'auto' ? undefined : delimiter);
		fileName = 'data';
		error = '';
	});
	function loadSample() {
		text = SAMPLE;
		delimiter = 'auto';
		sheet = 0;
		sort = null;
	}

	const table = $derived(book?.tables[sheet] ?? null);
	const notes = $derived(table ? C.inspect(table, header) : []);
	const width = $derived(table ? Math.max(0, maxOf(table.rows.map((r) => r.length))) : 0);
	const head = $derived(table ? (header ? C.headers(table) : Array.from({ length: width }, (_, i) => C.colName(i))) : []);
	const noteCols = $derived(new Map(notes.filter((n) => n.col !== undefined).map((n) => [n.col!, n.level])));
	/** 주의 표시: 열이 있으면 그 칸만, 없으면(칸 수가 다른 줄) 줄 전체 */
	const noteCells = $derived(new Set(notes.filter((n) => n.level === 'warn').flatMap((n) => (n.rows ?? []).map((r) => (n.col === undefined ? `${r}` : `${r}:${n.col}`)))));
	/** [원래 줄 번호(1부터), 줄] */
	const view = $derived.by(() => {
		if (!table) return [];
		let rows = table.rows.map((r, i) => [i + 1, r] as const).slice(header ? 1 : 0);
		const q = filter.trim().toLowerCase();
		if (q) rows = rows.filter(([, r]) => r.some((v) => v.toLowerCase().includes(q)));
		if (sort) {
			const { col, desc } = sort;
			const num = rows.every(([, r]) => !r[col] || !isNaN(+r[col]));
			rows = [...rows].sort(([, a], [, b]) => {
				const x = a[col] ?? '',
					y = b[col] ?? '';
				const d = num ? (+x || 0) - (+y || 0) : x.localeCompare(y, 'ko');
				return desc ? -d : d;
			});
		}
		return rows;
	});
	function clickSort(c: number) {
		sort = sort?.col === c ? (sort.desc ? null : { col: c, desc: true }) : { col: c, desc: false };
	}

	// ── 변환 ──
	type Fmt = 'json' | 'sql' | 'md' | 'csv' | 'tsv';
	let fmt = $state<Fmt>('json');
	let infer = $state(true);
	let tableName = $state('');
	let dialect = $state<Dialect>('mysql');
	let batch = $state(100);
	let create = $state(true);
	let outDelim = $state(',');
	let bom = $state(true);
	let keepZeros = $state(false);
	const out = $derived.by(() => {
		if (!table) return '';
		if (fmt === 'json') return C.toJson(table, { header, infer });
		if (fmt === 'sql') return C.toSql(table, { header, table: tableName.trim() || (fileName.replace(/\W+/g, '_') || 'data'), dialect, batch, create });
		if (fmt === 'md') return C.toMarkdown(table, header);
		if (fmt === 'tsv') return C.toCsv(table, { delimiter: '\t', header, keepZeros: false, crlf: false });
		return C.toCsv(table, { delimiter: outDelim, header, keepZeros, crlf: true });
	});
	const outLimit = 400_000;
	const ext: Record<Fmt, string> = { json: 'json', sql: 'sql', md: 'md', csv: 'csv', tsv: 'tsv' };
	function download() {
		const body = fmt === 'csv' && bom ? '﻿' + out : out;
		saveFile(body, `${fileName || 'data'}${book?.tables.length && book.tables.length > 1 ? '-' + table?.name : ''}.${ext[fmt]}`, 'text/plain;charset=utf-8');
	}
	const DELIMS: [string, string][] = [
		['auto', '자동'],
		[',', '쉼표'],
		['\t', '탭'],
		[';', '세미콜론'],
		['|', '파이프']
	];
	const delimName = (d?: string) => DELIMS.find(([k]) => k === d)?.[1] ?? d;

	onHandoff('csv', (h) => {
		text = h.text;
	});
</script>

<h1 class="page-title">CSV · 엑셀</h1>
<p class="page-lead">
	<code>.xlsx</code>·<code>.csv</code> 를 열어 표로 보고 JSON·SQL INSERT·Markdown 표·CSV 로 바꿉니다. CSV 는 인코딩(UTF-8·BOM·CP949)과 구분자를 알아서 맞추고, 엑셀이 망가뜨린 값(앞자리 0 이 빠진 전화번호·우편번호, 지수 표기로 잘린 긴 번호, 날짜로 바뀐 값)을
	짚어 줍니다. 파일은 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">파일 또는 붙여넣기</h2>
			<button class="btn btn-xs btn-soft ml-auto" onclick={loadSample}>예시 (엑셀이 망가뜨린 CSV)</button>
		</div>
		<DropZone {onfiles} accept=".xlsx,.xlsm,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" label="xlsx·csv 파일을 끌어다 놓거나 클릭해서 선택" />
		<BigText
			class="textarea h-28 w-full font-mono text-xs"
			wrap="off"
			bind:value={text}
			spellcheck="false"
			aria-label="CSV 붙여넣기"
			placeholder="또는 CSV·엑셀에서 복사한 표(탭 구분)를 붙여 넣으세요"
		 />
		{#if error}<div role="alert" class="alert alert-error alert-soft text-sm">{error}</div>{/if}
	</div>
</section>

{#if book && table}
	<section class="panel mt-4" aria-labelledby="t-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<h2 id="t-h" class="font-semibold">{book.kind === 'xlsx' ? '엑셀' : 'CSV'}</h2>
				{#if book.encoding}<span class="badge badge-ghost badge-sm" id="enc">{book.encoding}</span>{/if}
				{#if book.kind === 'csv'}
					<label class="flex items-center gap-1">
						구분자
						<select class="select select-xs w-auto" bind:value={delimiter} disabled={!text} title={text ? '' : '파일은 다시 열면 자동으로 맞춥니다'}>
							{#each DELIMS as [k, l] (k)}<option value={k}>{l}{k === 'auto' && book.delimiter ? ` (${delimName(book.delimiter)})` : ''}</option>{/each}
						</select>
					</label>
				{/if}
				{#if book.date1904}<span class="badge badge-ghost badge-sm">1904 날짜 체계</span>{/if}
				<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={header} /> 첫 줄은 머리글</label>
				<span class="text-base-content/60">{table.rows.length - (header ? 1 : 0)}행 × {width}열</span>
				<input class="input input-xs ml-auto w-48" placeholder="찾기" bind:value={filter} aria-label="행 찾기" />
			</div>
			{#if book.tables.length > 1}
				<div role="tablist" class="tabs tabs-box tabs-xs w-fit">
					{#each book.tables as t, i (i)}
						<button role="tab" aria-selected={sheet === i} class={['tab', { 'tab-active': sheet === i }]} onclick={() => ((sheet = i), (sort = null))}>{t.name}{t.hidden ? ' (숨김)' : ''}</button>
					{/each}
				</div>
			{/if}

			{#if notes.length}
				<ul class="space-y-1.5" id="csv-notes">
					{#each notes as n, i (i)}
						<li class="text-sm">
							<span class="badge badge-sm badge-soft {n.level === 'warn' ? 'badge-warning' : 'badge-info'}">{n.level === 'warn' ? '주의' : '참고'}</span>
							<span class="font-medium">{n.title}</span>
							{#if n.rows?.length}<span class="text-base-content/60 text-xs"> · {n.rows.slice(0, 8).join(', ')}{n.rows.length > 8 ? ' …' : ''}행</span>{/if}
							<div class="text-base-content/70 text-xs">{n.detail}</div>
							{#if /깨진 한글/.test(n.title)}<a class="link text-xs" href="../mojibake/">깨진 한글 복구 →</a>{/if}
						</li>
					{/each}
				</ul>
			{/if}

			<div class="border-base-300 max-h-[32rem] overflow-auto rounded-box border">
				<table class="table-xs table-pin-rows table-pin-cols table" id="csv-table">
					<thead>
						<tr>
							<th class="bg-base-200 w-10"></th>
							{#each head as h, c (c)}
								<th class="bg-base-200 whitespace-nowrap {noteCols.get(c) === 'warn' ? 'text-warning' : ''}">
									<button class="hover:text-primary flex items-center gap-1" onclick={() => clickSort(c)} title="정렬">
										{h}{sort?.col === c ? (sort.desc ? ' ▼' : ' ▲') : ''}
									</button>
								</th>
							{/each}
						</tr>
					</thead>
					<tbody>
						{#each view.slice(0, LIMIT) as [n, r] (n)}
							<tr class={noteCells.has(`${n}`) ? 'bg-warning/10' : ''}>
								<th class="text-base-content/60 font-mono font-normal">{n}</th>
								{#each head as _, c (c)}
									{const ty = $derived(table.types?.[n - 1]?.[c])}
									<td class="max-w-xs truncate font-mono {ty === 'n' ? 'text-right' : ''} {ty === 'f' || ty === 'e' ? 'text-error' : ''} {noteCells.has(`${n}:${c}`) ? 'bg-warning/20' : ''}" title={r[c] ?? ''}>
										{ty === 'f' ? `=${table.formulas?.[n - 1]?.[c] ?? ''}` : (r[c] ?? '').replace(/\r?\n/g, '↵')}
									</td>
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if view.length > LIMIT}<p class="text-base-content/60 text-xs">앞 {LIMIT}행만 보여 줍니다 ({view.length}행). 변환은 전체로 합니다.</p>{/if}
		</div>
	</section>

	<section class="panel mt-4" aria-labelledby="o-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="o-h" class="font-semibold">바꾸기</h2>
				<div role="tablist" class="tabs tabs-box tabs-sm">
					{#each [['json', 'JSON'], ['sql', 'SQL INSERT'], ['md', 'Markdown 표'], ['csv', 'CSV'], ['tsv', '엑셀에 붙여넣기 (탭)']] as [k, l] (k)}
						<button role="tab" aria-selected={fmt === k} class={['tab', { 'tab-active': fmt === k }]} onclick={() => (fmt = k as Fmt)}>{l}</button>
					{/each}
				</div>
			</div>
			<div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
				{#if fmt === 'json'}
					<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={infer} /> 숫자·참거짓은 그 값으로 (앞자리 0·16자리 이상은 글자로 둠)</label>
				{:else if fmt === 'sql'}
					<label class="flex items-center gap-1">테이블 <input class="input input-xs w-40 font-mono" bind:value={tableName} placeholder={fileName.replace(/\W+/g, '_') || 'data'} /></label>
					<select class="select select-xs w-auto" bind:value={dialect} aria-label="DB">
						<option value="mysql">MySQL · MariaDB</option>
						<option value="postgresql">PostgreSQL</option>
						<option value="oracle">Oracle</option>
						<option value="sqlserver">SQL Server</option>
					</select>
					{#if dialect !== 'oracle'}<label class="flex items-center gap-1">한 문장에 <input type="number" min="1" max="5000" class="input input-xs w-20" bind:value={batch} />행</label>{/if}
					<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={create} /> CREATE TABLE (열 타입 추정)</label>
				{:else if fmt === 'csv'}
					<select class="select select-xs w-auto" bind:value={outDelim} aria-label="구분자">
						<option value=",">쉼표</option>
						<option value={'\t'}>탭</option>
						<option value=";">세미콜론</option>
					</select>
					<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={bom} /> UTF-8 BOM (엑셀에서 한글이 안 깨지게)</label>
					<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={keepZeros} /> 앞자리 0·긴 번호를 ="00123" 으로 (엑셀이 숫자로 안 바꾸게)</label>
				{:else if fmt === 'tsv'}
					<span class="text-base-content/70">복사해서 엑셀·구글 시트 칸에 그대로 붙여 넣을 수 있습니다.</span>
				{/if}
				<span class="ml-auto flex gap-1.5">
					<CopyButton text={out} />
					<button class="btn btn-xs btn-ghost border-base-300" onclick={download}>파일로 저장</button>
				</span>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 결과 상자는 키보드로 스크롤할 수 있어야 한다 -->
			<pre class="output max-h-96 overflow-auto break-normal! whitespace-pre!" id="csv-out" tabindex="0">{out.length > outLimit ? out.slice(0, outLimit) + '\n… (미리보기는 여기까지, 복사·저장은 전체)' : out}</pre>
		</div>
	</section>
{/if}
