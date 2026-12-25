<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as T from '#lib/text.js';
	import { toBytes } from '#lib/url.js';
	import * as HG from '#lib/homoglyph.js';
	import * as E from '#lib/escape.js';
	import * as L from '#lib/listops.js';

	type Tab = 'case' | 'length' | 'unicode' | 'hangul' | 'escape' | 'list';
	let tab = $state<Tab>('case');
	urlTab(['case', 'length', 'unicode', 'hangul', 'escape', 'list'], () => tab, (t) => (tab = t));

	// ── 대소문자 ──
	let caseInput = $state('userAccountId\nHTTPRequestHandler\nspring.datasource.hikari.maximum-pool-size');
	let caseResults = $derived(T.CASES.map((c) => ({ ...c, out: T.convertCase(caseInput, c.key) })));
	// 결과 상자 12개에 2만 줄을 다 그리면 배치만 1초 가까이 걸린다: 보이는 것은 앞 200줄, 복사는 전체
	const CASE_PREVIEW = 200;
	let caseLines = $derived(caseInput.split('\n').length);

	// ── 길이·바이트 ──
	let lenInput = $state('안녕하세요 😀 똠방각하');
	const cp949Len = (s: string) => toBytes(s, 'cp949').bytes.length;
	let stats = $derived.by(() => {
		const s = lenInput;
		const cp = toBytes(s, 'cp949');
		return {
			graphemes: T.graphemes(s),
			codePoints: T.codePoints(s),
			utf16: s.length,
			utf8: T.utf8Length(s),
			cp949: cp.bytes.length,
			unmappable: cp.unmappable,
			lines: s ? s.split(/\r\n|\r|\n/).length : 0,
			words: s.trim() ? s.trim().split(/\s+/).length : 0,
			supplementary: T.hasSupplementary(s)
		};
	});

	type Preset = { id: string; label: string; measure: T.Measure; unit: string; note?: string };
	const PRESETS: Preset[] = [
		{ id: 'mysql', label: 'MySQL VARCHAR(n) · utf8mb4', measure: 'codepoint', unit: '글자', note: 'utf8(utf8mb3) 컬럼은 이모지 같은 4바이트 문자를 아예 저장하지 못합니다' },
		{ id: 'pg', label: 'PostgreSQL varchar(n)', measure: 'codepoint', unit: '글자' },
		{ id: 'ora-byte', label: 'Oracle VARCHAR2(n BYTE) · AL32UTF8', measure: 'utf8', unit: '바이트', note: 'Oracle 기본값은 BYTE 단위라 한글은 한 글자에 3바이트를 씁니다' },
		{ id: 'ora-char', label: 'Oracle VARCHAR2(n CHAR)', measure: 'codepoint', unit: '글자', note: 'CHAR 단위라도 VARCHAR2는 4000바이트(확장 시 32767)를 넘을 수 없습니다' },
		{ id: 'ora-949', label: 'Oracle · KO16MSWIN949 (BYTE)', measure: 'cp949', unit: '바이트', note: '한글 2바이트. 이 문자셋에 없는 문자(이모지 등)는 ?로 바뀝니다' },
		{ id: 'mssql-n', label: 'SQL Server nvarchar(n)', measure: 'utf16', unit: 'UTF-16 단위', note: '이모지 하나는 2를 차지합니다' },
		{ id: 'mssql-utf8', label: 'SQL Server varchar(n) · UTF-8 콜레이션', measure: 'utf8', unit: '바이트' },
		{ id: 'java', label: 'Java String.length() · JS length', measure: 'utf16', unit: 'UTF-16 단위' }
	];
	let presetId = $state('ora-byte');
	let limit = $state(20);
	let preset = $derived(PRESETS.find((p) => p.id === presetId)!);
	const measures: Record<T.Measure, (s: string) => number> = {
		codepoint: (s) => T.codePoints(s),
		utf16: (s) => s.length,
		utf8: (s) => T.utf8Length(s),
		cp949: cp949Len
	};
	let used = $derived(measures[preset.measure](lenInput));
	let fits = $derived(used <= limit);
	let truncated = $derived(fits ? '' : T.truncate(lenInput, Math.max(0, limit), measures[preset.measure]));
	let mb3Problem = $derived(presetId === 'mysql' && stats.supplementary);

	// ── 유니코드 ──
	let uniInput = $state('이 문장에는​보이지 않는 문자가 있습니다.　전각 공백도﻿ 있고요.');
	let found = $derived(T.findSpecial(uniInput));
	let endings = $derived(T.lineEndings(uniInput));
	let jamoCount = $derived(T.conjoiningJamo(uniInput));
	let isNfc = $derived(uniInput === uniInput.normalize('NFC'));
	let cleanOpts = $state({ invisible: true, spaces: true, lf: true });
	let cleaned = $derived(T.clean(uniInput, cleanOpts));
	let inspected = $derived(T.inspect(uniInput, 300));
	let hg = $derived(HG.analyze(uniInput));
	let hgFixed = $derived(HG.fixLatin(uniInput, hg.hits));
	const hex = (cp: number) => 'U+' + cp.toString(16).toUpperCase().padStart(4, '0');
	/** 특수 문자를 보이게 바꾼 미리보기 조각 */
	let marked = $derived.by(() => {
		const out: { text: string; special?: T.Special }[] = [];
		for (const ch of uniInput) {
			const sp = T.specialChar(ch.codePointAt(0)!);
			if (sp) out.push({ text: ch, special: sp });
			else if (out.length && !out[out.length - 1].special) out[out.length - 1].text += ch;
			else out.push({ text: ch });
		}
		return out;
	});

	let escInput = $state('app.title=회원 관리\napp.welcome=환영합니다 😀');
	let escDir = $state<'to' | 'from'>('to');
	let escOut = $derived(escDir === 'to' ? T.toUnicodeEscapes(escInput) : T.fromUnicodeEscapes(escInput));

	// ── 한글 ──
	let hanInput = $state('값비싼 닭갈비');
	let compound = $state(false);
	let typoInput = $state('dkssudgktpdy, rkqtdmf dlqfurgotj ghkrdlsgktpdy');
	let typoDir = $state<'e2k' | 'k2e'>('e2k');
	let typoOut = $derived(typoDir === 'e2k' ? T.engToKor(typoInput) : T.korToEng(typoInput));
	let jamoInput = $state('ㄷㅏㄹㄱㄱㅏㄹㅂㅣ ㅁㅏㄴㅎㅇㅣ');

	// ── 이스케이프 ──
	let seInput = $state('주문 "A-100" 의 메모:\n\t포장 <선물용> & it\'s 빠른 배송 😀');
	let seDir = $state<'escape' | 'unescape'>('escape');
	let seKey = $state<E.EscKey>('json');
	let seAscii = $state(false);
	let seQuote = $state(false);
	const seOut = $derived.by(() => {
		if (seDir === 'escape') return { ok: true as const, text: E.escape(seInput, seKey, { ascii: seAscii, quote: seQuote }), notes: E.escapeNotes(seInput, seKey) };
		try {
			const r = E.unescape(seInput, seKey);
			return { ok: true as const, text: r.text, notes: r.notes };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});
	const seGuess = $derived(seDir === 'unescape' ? E.guessEscaped(seInput) : null);
	const SE_ASCII = new Set<E.EscKey>(['json', 'java', 'js', 'python']);
	const SE_QUOTE = new Set<E.EscKey>(['json', 'java', 'js', 'python', 'sql', 'mysql']);

	// ── 목록 ──
	let listA = $state('U-1001\nU-1002\nU-1003\nU-1002\nu-1004\nU-1010\nU-1009');
	let listB = $state('U-1002\nU-1004\nU-1006\nU-1009');
	let listTrim = $state(true);
	let listDropEmpty = $state(true);
	let listIc = $state(false);
	let listSort = $state<L.SortKey>('none');
	let listRev = $state(false);
	let listUnique = $state(false);
	let listOp = $state<'' | L.SetOp>('');
	let listJoin = $state<L.JoinKey>('lines');
	const la = $derived(L.splitLines(listA, { trim: listTrim, dropEmpty: listDropEmpty }));
	const lb = $derived(L.splitLines(listB, { trim: listTrim, dropEmpty: listDropEmpty }));
	const listRes = $derived.by(() => {
		let xs = listOp ? L.setOp(la, lb, listOp, listIc) : la;
		if (listUnique && !listOp) xs = L.unique(xs, listIc);
		return L.sortLines(xs, listSort, { ignoreCase: listIc, reverse: listRev });
	});
	const listOut = $derived(L.joinLines(listRes, listJoin));
	const listDup = $derived(L.counts(la, listIc).filter((c) => c.count > 1));
	const OPS: [L.SetOp, string][] = [
		['both', 'A 와 B 모두'],
		['onlyA', 'A 에만'],
		['onlyB', 'B 에만'],
		['union', '합치기 (중복 없이)'],
		['xor', '한쪽에만']
	];
	const SORTS: [L.SortKey, string][] = [
		['none', '그대로'],
		['text', '글자 순 (sort)'],
		['natural', '숫자 인식 (sort -V)'],
		['number', '숫자 (sort -n)'],
		['ko', '한국어 사전 순'],
		['length', '길이 순']
	];

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('text', (h) => {
		if (h.target === 'escape') {
			tab = 'escape';
			seDir = 'unescape';
			seInput = h.text;
			seKey = E.guessEscaped(h.text) ?? 'json';
		} else if (h.target === 'list') {
			tab = 'list';
			listA = h.text;
		} else if (h.target === 'unicode') {
			tab = 'unicode';
			uniInput = h.text;
		} else {
			tab = 'length';
			lenInput = h.text;
		}
	});
</script>

<h1 class="page-title">문자열 · 한글 도구</h1>
<p class="page-lead">대소문자 형식 변환, DB 컬럼 길이·바이트 확인, 보이지 않는 문자 찾기, 한글 자모·초성·한영 오타 변환, 언어별 문자열 이스케이프·풀기, 목록 정렬·중복 제거·두 목록 비교를 합니다.</p>

<div role="tablist" class="tabs tabs-lift">
	{#each [['case', '대소문자 형식'], ['length', '길이 · 바이트'], ['unicode', '유니코드 검사'], ['hangul', '한글'], ['escape', '이스케이프'], ['list', '목록 비교 · 정렬']] as [k, l] (k)}
		<button role="tab" aria-selected={tab === k} class={['tab', { 'tab-active': tab === k }]} onclick={() => (tab = k as Tab)}>{l}</button>
	{/each}
</div>

{#if tab === 'case'}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<fieldset class="fieldset">
				<legend class="fieldset-legend">입력 (줄마다 따로 변환)</legend>
				<BigText id="case-input" aria-label="변환할 식별자" class="textarea h-28 w-full font-mono" bind:value={caseInput} spellcheck="false" />
				<p class="label whitespace-normal">camelCase, snake_case, 띄어쓰기, 점·하이픈 구분 등 어떤 형식이든 단어로 나눠 다시 붙입니다. HTTPServer처럼 약어가 이어진 경우도 나눕니다.</p>
			</fieldset>
			<div class="grid gap-2 md:grid-cols-2" id="case-results">
				{#each caseResults as c (c.key)}
					<div class="border-base-300 rounded-field border p-3" data-case={c.key}>
						<div class="mb-1 flex items-center gap-2">
							<span class="font-mono text-sm font-semibold">{c.label}</span>
							{#if c.hint}<span class="text-base-content/70 text-xs">{c.hint}</span>{/if}
							<span class="ml-auto"><CopyButton text={c.out} /></span>
						</div>
						<pre class="font-mono text-sm break-all whitespace-pre-wrap">{caseLines > CASE_PREVIEW ? T.headLines(c.out, CASE_PREVIEW) : c.out}</pre>
						{#if caseLines > CASE_PREVIEW}<p class="text-base-content/70 mt-1 text-xs" data-case-more>앞 {CASE_PREVIEW}줄만 보임 · 전체 {caseLines.toLocaleString()}줄은 복사로</p>{/if}
					</div>
				{/each}
			</div>
		</div>
	</section>
{:else if tab === 'length'}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<BigText id="len-input" aria-label="길이를 셀 문자열" class="textarea h-32 w-full" bind:value={lenInput} />
			<div class="stats stats-vertical sm:stats-horizontal bg-base-200 w-full" id="len-stats">
				<div class="stat px-4 py-3"><div class="stat-title">글자 (화면 기준)</div><div class="stat-value text-2xl" data-stat="graphemes">{stats.graphemes}</div><div class="stat-desc">이모지 조합도 한 글자</div></div>
				<div class="stat px-4 py-3"><div class="stat-title">코드 포인트</div><div class="stat-value text-2xl" data-stat="codepoints">{stats.codePoints}</div><div class="stat-desc">MySQL·PostgreSQL 글자 수</div></div>
				<div class="stat px-4 py-3"><div class="stat-title">UTF-16 단위</div><div class="stat-value text-2xl" data-stat="utf16">{stats.utf16}</div><div class="stat-desc">Java·JS length</div></div>
				<div class="stat px-4 py-3"><div class="stat-title">UTF-8 바이트</div><div class="stat-value text-2xl" data-stat="utf8">{stats.utf8}</div><div class="stat-desc">한글 3 · 이모지 4</div></div>
				<div class="stat px-4 py-3"><div class="stat-title">CP949 바이트</div><div class="stat-value text-2xl" data-stat="cp949">{stats.cp949}</div><div class="stat-desc">EUC-KR 계열 · 한글 2</div></div>
			</div>
			<p class="text-base-content/70 text-sm">줄 {stats.lines} · 단어 {stats.words}</p>
			{#if stats.unmappable.length}
				<p class="text-warning text-sm" id="unmappable">CP949로 표현할 수 없는 문자 {stats.unmappable.length}종: <span class="font-mono">{stats.unmappable.join(' ')}</span> — 저장하면 ?로 바뀝니다</p>
			{/if}

			<div class="divider my-1"></div>
			<h2 class="font-semibold">DB 컬럼에 들어가는지</h2>
			<div class="flex flex-wrap items-center gap-2">
				<select class="select select-sm w-auto" aria-label="DB와 컬럼 형식" bind:value={presetId} id="db-preset">
					{#each PRESETS as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
				</select>
				<label class="input input-sm w-36">
					<span class="text-base-content/70">n =</span>
					<input type="number" min="0" bind:value={limit} aria-label="컬럼 길이 n" id="db-limit" />
				</label>
			</div>
			<p class="text-sm" id="db-result">
				<span class="badge badge-soft {fits && !mb3Problem ? 'badge-success' : 'badge-error'}">{fits ? '들어감' : '넘침'}</span>
				{used} / {limit} {preset.unit}
				{#if !fits}— {used - limit} {preset.unit} 초과{/if}
			</p>
			{#if preset.note}<p class="text-base-content/70 text-sm">{preset.note}</p>{/if}
			{#if mb3Problem}<p class="text-warning text-sm">4바이트 문자(이모지 등)가 있습니다. 컬럼 문자셋이 utf8mb3이면 오류가 나거나 잘립니다.</p>{/if}
			{#if !fits}
				<div class="flex items-start gap-2">
					<div class="flex-1">
						<p class="text-base-content/70 mb-1 text-xs">한도에 맞춰 자른 결과 (글자를 반으로 쪼개지 않음)</p>
						<pre class="output" id="truncated">{truncated}</pre>
					</div>
					<CopyButton text={truncated} />
				</div>
			{/if}
		</div>
	</section>
{:else if tab === 'unicode'}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<textarea id="uni-input" aria-label="검사할 문자열" class="textarea h-32 w-full" bind:value={uniInput}></textarea>
			<div class="flex flex-wrap items-center gap-2 text-sm" id="norm">
				<span class="badge badge-soft {isNfc ? 'badge-success' : 'badge-warning'}">{isNfc ? 'NFC (완성형)' : 'NFC가 아님'}</span>
				{#if jamoCount}<span class="text-warning">조합형(NFD) 한글 자모 {jamoCount}개 — macOS에서 만든 파일명·압축 파일에서 자주 생깁니다</span>{/if}
				<span class="ml-auto flex gap-1">
					{#each ['NFC', 'NFD', 'NFKC', 'NFKD'] as f (f)}
						<button class="btn btn-xs" onclick={() => (uniInput = uniInput.normalize(f))}>{f}로 변환</button>
					{/each}
				</span>
			</div>

			<h2 class="mt-2 font-semibold">눈에 안 보이는 · 헷갈리는 문자</h2>
			{#if found.length}
				<p class="output leading-loose" id="marked">{#each marked as m, i (i)}{#if m.special}<span
								class="badge badge-xs mx-0.5 font-sans {m.special.level === 'danger' ? 'badge-error' : m.special.level === 'warn' ? 'badge-warning' : 'badge-info'}"
								title={m.special.name}>{T.codePointLabel(m.special.cp)}</span
							>{:else}{m.text}{/if}{/each}</p>
				<table class="table table-sm" id="special-table">
					<thead><tr><th>문자</th><th>설명</th><th>개수</th><th>처음 위치</th></tr></thead>
					<tbody>
						{#each found as f (f.cp)}
							<tr>
								<td class="font-mono">{T.codePointLabel(f.cp)}</td>
								<td>{f.name}</td>
								<td>{f.count}</td>
								<td>{f.index + 1}번째 글자</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{:else}
				<p class="text-success text-sm" id="no-special">찾은 특수 문자가 없습니다.</p>
			{/if}
			<h2 class="mt-2 font-semibold">똑같아 보이는 다른 문자 (homoglyph)</h2>
			{#if hg.hits.length || hg.punycode.some((p) => p.hits.length)}
				<div class="overflow-x-auto" id="homoglyph">
					<table class="table table-sm">
						<thead><tr><th>위치</th><th>보이는 것</th><th>실제 문자</th><th>판정</th></tr></thead>
						<tbody>
							{#each [...hg.hits, ...hg.punycode.flatMap((p) => p.hits)] as h, i (i)}
								<tr class={h.level === 'danger' ? 'bg-error/10' : ''}>
									<td class="whitespace-nowrap">{h.line}줄 {h.col}칸</td>
									<td class="font-mono">{h.punycode ? `${h.punycode} → ` : ''}{h.skeleton}</td>
									<td class="text-xs">
										{#each h.chars as c, j (j)}<div><span class="font-mono">{c.ch}</span> {hex(c.cp)} {HG.SCRIPT_KO[c.script]}{c.why === 'compat' ? ' (전각·수학 글자)' : ''} → <span class="font-mono">{c.looks}</span></div>{/each}
									</td>
									<td class="text-xs">
										<span class="badge badge-xs {h.level === 'danger' ? 'badge-error' : 'badge-warning'}">{h.level === 'danger' ? '위험' : '주의'}</span>
										{h.kind === 'mixed' ? '한 단어에 여러 문자 체계가 섞임' : h.kind === 'whole' ? '라틴 글 속 단어 전체가 라틴처럼 보이는 다른 문자' : '전각·수학 글자 (NFKC 로 라틴)'}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<p class="text-base-content/70 text-xs">호스트명·설정 키·식별자에 이런 문자가 들어가면 DNS 조회 실패, 설정 키가 안 맞음, 피싱 도메인 같은 찾기 어려운 문제가 됩니다. 정상적인 러시아어·그리스어 문장은 짚지 않습니다.</p>
				{#if hg.hits.length}
					<div class="flex items-start gap-2">
						<pre class="output flex-1" id="hg-fixed">{hgFixed}</pre>
						<div class="flex flex-col gap-1">
							<CopyButton text={hgFixed} />
							<button class="btn btn-xs" onclick={() => (uniInput = hgFixed)}>입력에 적용</button>
						</div>
					</div>
					<p class="text-base-content/70 text-xs">짚은 단어만 라틴 문자로 바꾼 결과입니다.</p>
				{/if}
			{:else}
				<p class="text-success text-sm" id="no-homoglyph">라틴 문자로 착각할 만한 문자가 없습니다.</p>
			{/if}
			{#each hg.punycode.filter((p) => !p.hits.length) as p (p.host)}
				<p class="text-sm">국제화 도메인 <span class="font-mono">{p.host}</span> = <span class="font-mono">{p.unicode}</span></p>
			{/each}

			{#if endings.crlf || endings.cr}
				<p class="text-sm">줄바꿈: LF {endings.lf} · CRLF {endings.crlf}{endings.cr ? ` · CR ${endings.cr}` : ''}{endings.lf && endings.crlf ? ' — 섞여 있습니다' : ''}</p>
			{/if}

			<div class="bg-base-200 rounded-box mt-2 p-4">
				<div class="flex flex-wrap items-center gap-4">
					<span class="font-semibold">정리하기</span>
					<label class="label cursor-pointer gap-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={cleanOpts.invisible} />보이지 않는 문자 지우기</label>
					<label class="label cursor-pointer gap-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={cleanOpts.spaces} />특수 공백 → 일반 공백</label>
					<label class="label cursor-pointer gap-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={cleanOpts.lf} />줄바꿈 LF로</label>
				</div>
				<div class="mt-2 flex items-start gap-2">
					<pre class="output bg-base-100 flex-1" id="cleaned">{cleaned}</pre>
					<div class="flex flex-col gap-1">
						<CopyButton text={cleaned} />
						<button class="btn btn-xs" onclick={() => (uniInput = cleaned)} disabled={cleaned === uniInput}>입력에 적용</button>
					</div>
				</div>
				<p class="text-base-content/70 mt-1 text-xs">이모지 조합에 쓰이는 ZWJ와 변형 선택자는 남깁니다.</p>
			</div>

			<details class="mt-2">
				<summary class="cursor-pointer font-semibold">문자별 코드 ({inspected.total}개)</summary>
				<div class="mt-2 max-h-96 overflow-auto">
					<table class="table table-xs table-pin-rows" id="inspect-table">
						<thead><tr><th>문자</th><th>코드 포인트</th><th>종류</th><th>UTF-8</th><th>UTF-16</th><th>Java/JS</th><th>HTML</th></tr></thead>
						<tbody>
							{#each inspected.list as c, i (i)}
								<tr class={c.special?.level === 'danger' ? 'bg-error/10' : ''}>
									<td class="text-lg">{c.special ? '·' : c.ch}</td>
									<td class="font-mono">{T.codePointLabel(c.cp)}</td>
									<td>{c.special?.name ?? c.kind}</td>
									<td class="font-mono">{c.utf8}</td>
									<td class="font-mono">{c.utf16}</td>
									<td class="font-mono">{c.java}</td>
									<td class="font-mono">{c.html}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if inspected.total > inspected.list.length}<p class="text-base-content/70 text-sm">앞 {inspected.list.length}개만 보여 줍니다.</p>{/if}
			</details>
		</div>
	</section>

	<section class="panel">
		<div class="card-body">
			<h2 class="card-title text-base">유니코드 이스케이프 (native2ascii)</h2>
			<p class="text-base-content/70 text-sm">옛 Java .properties 파일의 \uXXXX 표기. 거꾸로 풀 때는 \u{'{'}…{'}'}(JS), \UXXXXXXXX(Python)도 읽습니다.</p>
			<div class="join">
				<button class="btn btn-sm join-item {escDir === 'to' ? 'btn-primary' : ''}" aria-pressed={escDir === 'to'} onclick={() => (escDir = 'to')}>문자 → \uXXXX</button>
				<button class="btn btn-sm join-item {escDir === 'from' ? 'btn-primary' : ''}" aria-pressed={escDir === 'from'} onclick={() => (escDir = 'from')}>\uXXXX → 문자</button>
			</div>
			<div class="grid gap-3 md:grid-cols-2">
				<textarea id="esc-input" aria-label="이스케이프 입력" class="textarea h-28 w-full font-mono" bind:value={escInput} spellcheck="false"></textarea>
				<div class="flex items-start gap-2">
					<pre class="output h-28 flex-1 overflow-auto" id="esc-out">{escOut}</pre>
					<div class="flex flex-col gap-1">
						<CopyButton text={escOut} />
						<button class="btn btn-xs" onclick={() => ((escInput = escOut), (escDir = escDir === 'to' ? 'from' : 'to'))}>⇄</button>
					</div>
				</div>
			</div>
		</div>
	</section>
{:else if tab === 'escape'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<div class="join" role="group" aria-label="방향">
					<button class="btn btn-sm join-item {seDir === 'escape' ? 'btn-primary' : ''}" aria-pressed={seDir === 'escape'} onclick={() => (seDir = 'escape')}>이스케이프</button>
					<button class="btn btn-sm join-item {seDir === 'unescape' ? 'btn-primary' : ''}" aria-pressed={seDir === 'unescape'} onclick={() => (seDir = 'unescape')}>풀기</button>
				</div>
				<select class="select select-sm w-auto" aria-label="형식" bind:value={seKey} id="se-key">
					{#each E.ESC_LIST as f (f.key)}<option value={f.key}>{f.label}</option>{/each}
				</select>
				{#if seDir === 'escape' && SE_ASCII.has(seKey)}<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={seAscii} />ASCII 만 (\uXXXX)</label>{/if}
				{#if seDir === 'escape' && SE_QUOTE.has(seKey)}<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={seQuote} />따옴표 붙이기</label>{/if}
				{#if seGuess && seGuess !== seKey}<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (seKey = seGuess)}>{E.ESC_LIST.find((f) => f.key === seGuess)?.label} 로 보입니다</button>{/if}
			</div>
			<p class="text-base-content/70 text-xs">{E.ESC_LIST.find((f) => f.key === seKey)?.hint}</p>
			<textarea id="se-input" aria-label="이스케이프할 글" class="textarea h-32 w-full font-mono text-sm" bind:value={seInput} spellcheck="false"></textarea>
			{#if !seOut.ok}
				<div role="alert" class="alert alert-error alert-soft text-sm" id="se-error">{seOut.error}</div>
			{:else}
				<div class="flex items-start gap-2">
					<pre class="output min-w-0 flex-1 break-all whitespace-pre-wrap" id="se-out">{seOut.text}</pre>
					<CopyButton text={seOut.text} />
				</div>
				{#each seOut.notes as n (n)}<div role="note" class="alert alert-warning alert-soft text-sm">{n}</div>{/each}
			{/if}
			<p class="text-base-content/70 text-xs">결과를 javac·node·Python(ast·html·shlex·csv)·bash·SQLite·MySQL 8.4 가 읽으면 원문이 되는지 맞춰 봤습니다. URL 의 %XX 는 URL 도구, \u·&#x; 표는 ASCII 도구에 있습니다.</p>
		</div>
	</section>
{:else if tab === 'list'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="grid gap-3 md:grid-cols-2">
				<label class="flex flex-col gap-1 text-sm"><span>목록 A <span class="text-base-content/70">({la.length}줄)</span></span><BigText id="list-a" class="textarea h-40 w-full font-mono text-sm" bind:value={listA} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>목록 B <span class="text-base-content/70">({lb.length}줄, 두 목록을 비교할 때만)</span></span><BigText id="list-b" class="textarea h-40 w-full font-mono text-sm" bind:value={listB} spellcheck="false" /></label>
			</div>
			<div class="flex flex-wrap items-center gap-3 text-sm">
				<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={listTrim} />앞뒤 공백 지우기</label>
				<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={listDropEmpty} />빈 줄 빼기</label>
				<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={listIc} />대소문자 무시</label>
			</div>
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<span class="font-semibold">비교</span>
				<div class="join flex-wrap" role="group" aria-label="두 목록 비교">
					<button class="btn btn-sm join-item {listOp === '' ? 'btn-primary' : ''}" aria-pressed={listOp === ''} onclick={() => (listOp = '')}>A 만 다루기</button>
					{#each OPS as [k, label] (k)}<button class="btn btn-sm join-item {listOp === k ? 'btn-primary' : ''}" aria-pressed={listOp === k} onclick={() => (listOp = k)}>{label}</button>{/each}
				</div>
			</div>
			<div class="flex flex-wrap items-center gap-3 text-sm">
				<label class="flex items-center gap-2">정렬
					<select class="select select-sm w-auto" bind:value={listSort} id="list-sort">{#each SORTS as [k, label] (k)}<option value={k}>{label}</option>{/each}</select>
				</label>
				<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={listRev} />거꾸로</label>
				{#if !listOp}<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={listUnique} id="list-unique" />중복 빼기 (처음 것만)</label>{/if}
				<label class="flex items-center gap-2">합치기
					<select class="select select-sm w-auto" bind:value={listJoin} id="list-join">{#each L.JOINS as j (j.key)}<option value={j.key}>{j.label}</option>{/each}</select>
				</label>
			</div>
			<div class="flex items-center gap-2">
				<h2 class="font-semibold" id="list-count">결과 {listRes.length}개</h2>
				<span class="ml-auto"><CopyButton text={listOut} /></span>
			</div>
			<pre class="output max-h-80 overflow-auto break-all whitespace-pre-wrap" id="list-out">{listOut}</pre>
			{#if listDup.length && !listOp}
				<p class="text-sm" id="list-dups">A 에서 여러 번 나온 것 {listDup.length}개: {#each listDup.slice(0, 20) as d, i (d.value)}{i ? ' · ' : ''}<code>{d.value}</code> ×{d.count}{/each}{listDup.length > 20 ? ' …' : ''}</p>
			{/if}
			<p class="text-base-content/70 text-xs">정렬은 GNU sort(LC_ALL=C)·sort -V·sort -n, 비교는 comm 과 같은 결과인지 맞춰 봤습니다. 비교 결과는 중복 없이 A 다음 B 의 처음 나온 순서입니다.</p>
		</div>
	</section>
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<h2 class="card-title text-base">한영 오타 변환</h2>
			<div class="join">
				<button class="btn btn-sm join-item {typoDir === 'e2k' ? 'btn-primary' : ''}" aria-pressed={typoDir === 'e2k'} onclick={() => (typoDir = 'e2k')}>영문 자판 → 한글</button>
				<button class="btn btn-sm join-item {typoDir === 'k2e' ? 'btn-primary' : ''}" aria-pressed={typoDir === 'k2e'} onclick={() => (typoDir = 'k2e')}>한글 → 영문 자판</button>
			</div>
			<textarea id="typo-input" aria-label="한영 오타 입력" class="textarea h-20 w-full" bind:value={typoInput} spellcheck="false"></textarea>
			<div class="flex items-start gap-2">
				<pre class="output flex-1" id="typo-out">{typoOut}</pre>
				<CopyButton text={typoOut} />
			</div>
			<p class="text-base-content/70 text-xs">두벌식 표준 자판 기준. 입력 전체를 같은 방향으로 바꿉니다.</p>
		</div>
	</section>

	<section class="panel">
		<div class="card-body">
			<h2 class="card-title text-base">자모 분리 · 초성</h2>
			<textarea id="han-input" aria-label="한글 입력" class="textarea h-20 w-full" bind:value={hanInput}></textarea>
			<label class="label cursor-pointer gap-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={compound} />겹받침·이중 모음도 나누기 (ㄺ → ㄹㄱ, ㅘ → ㅗㅏ)</label>
			<table class="table table-sm">
				<tbody>
					<tr><th class="w-28">자모</th><td class="font-mono" id="jamo-out">{T.decompose(hanInput, compound)}</td><td class="w-0"><CopyButton text={T.decompose(hanInput, compound)} /></td></tr>
					<tr><th>초성</th><td class="font-mono" id="cho-out">{T.choseong(hanInput)}</td><td><CopyButton text={T.choseong(hanInput)} /></td></tr>
				</tbody>
			</table>
			<p class="text-base-content/70 text-xs">초성 검색 색인(ㅎㄱ → 한글)이나 자모 단위 검색어 비교에 쓸 수 있습니다.</p>
		</div>
	</section>

	<section class="panel">
		<div class="card-body">
			<h2 class="card-title text-base">자모 조합</h2>
			<textarea id="compose-input" aria-label="조합할 자모" class="textarea h-20 w-full" bind:value={jamoInput}></textarea>
			<div class="flex items-start gap-2">
				<pre class="output flex-1" id="compose-out">{T.compose(jamoInput)}</pre>
				<CopyButton text={T.compose(jamoInput)} />
			</div>
		</div>
	</section>
{/if}
