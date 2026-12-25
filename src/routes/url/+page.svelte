<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { onHandoff } from '#lib/handoff.js';
	import { onMount } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import { encode, decode, decodeLayers, parseUrl, parseQuery, buildQuery, buildUrl, ENCODE_MODES, CHARSETS, type Charset, type EncodeMode } from '#lib/url.js';

	let tab = $state<'codec' | 'parse'>('codec');

	urlTab(['codec', 'parse'], () => tab, (t) => (tab = t));

	// ── 인코딩 · 디코딩 ──
	let dir = $state<'encode' | 'decode'>('encode');
	let input = $state('');
	let mode = $state<EncodeMode>('component');
	let charset = $state<Charset>('utf-8');
	let lowercase = $state(false);
	let plusAsSpace = $state(true);

	const SAME_AS: Record<EncodeMode, string[]> = {
		component: ['JS encodeURIComponent(s)'],
		rfc3986: ['Python quote(s, safe="")', 'Spring UriUtils.encode(s, UTF_8)'],
		form: ['Java URLEncoder.encode(s, UTF_8)', 'JS new URLSearchParams({k: s})'],
		uri: ['JS encodeURI(s)'],
		all: []
	};

	let encoded = $derived(dir === 'encode' ? encode(input, mode, charset, lowercase) : null);
	let allModes = $derived(dir === 'encode' && input ? ENCODE_MODES.map((m) => ({ ...m, text: encode(input, m.id, charset, lowercase).text })) : []);
	let decoded = $derived(dir === 'decode' ? decode(input, plusAsSpace, charset) : null);
	let layers = $derived(dir === 'decode' && input ? decodeLayers(input, plusAsSpace, charset) : []);
	// UTF-8로 깨지면 CP949로 읽어 본다 (오래된 한국 사이트·시스템)
	let cp949Guess = $derived.by(() => {
		if (!decoded?.invalidBytes || charset !== 'utf-8') return null;
		const r = decode(input, plusAsSpace, 'cp949');
		return r.invalidBytes ? null : r.text;
	});
	let output = $derived(dir === 'encode' ? (encoded?.text ?? '') : (decoded?.text ?? ''));

	function swap() {
		input = output;
		dir = dir === 'encode' ? 'decode' : 'encode';
	}

	// ── URL 분석 ──
	let urlInput = $state('');
	let parsed = $derived(urlInput.trim() ? parseUrl(urlInput, charset) : null);

	type Row = { id: number; key: string; value: string; hasEq: boolean; on: boolean };
	let nextId = 0;
	let f = $state({ scheme: '', username: '', password: '', host: '', port: '', path: '', fragment: '' });
	let rows = $state<Row[]>([]);
	let queryDirty = $state(false);
	let originalQuery = $state('');
	let spaceAsPlus = $state(false);
	let loadedFrom = '';

	// 입력 URL이 바뀌면 편집 칸을 다시 채운다
	$effect(() => {
		if (!parsed?.ok || urlInput === loadedFrom) return;
		loadedFrom = urlInput;
		const p = parsed.parts;
		f = { scheme: p.scheme, username: p.username, password: p.password, host: p.hostUnicode, port: p.defaultPort ? '' : p.port, path: p.path, fragment: p.fragment };
		rows = p.params.map((x) => ({ id: nextId++, key: x.key, value: x.value, hasEq: x.hasEq, on: true }));
		originalQuery = p.query;
		spaceAsPlus = /\+/.test(p.query) && !/%20/i.test(p.query);
		queryDirty = false;
	});

	let builtQuery = $derived(queryDirty ? buildQuery(rows.filter((r) => r.on), spaceAsPlus, charset) : originalQuery);
	let built = $derived.by(() => {
		if (!parsed?.ok || !f.scheme || !f.host) return '';
		try {
			return buildUrl({ ...f, query: builtQuery }, charset);
		} catch {
			return '';
		}
	});
	let changed = $derived(!!parsed?.ok && built !== '' && built !== parsed.parts.href && built !== urlInput.trim());

	/** 사람이 읽기 좋게 (퍼센트 인코딩을 풀되 구분 문자 의미는 유지) */
	let readable = $derived(built ? decode(built.replace(/%(2[3456BCF]|3[ABDF]|40)/gi, '%25$1'), false, charset).text : '');

	function touch() {
		queryDirty = true;
	}
	function addRow() {
		rows.push({ id: nextId++, key: '', value: '', hasEq: true, on: true });
		touch();
	}
	function removeRow(id: number) {
		rows = rows.filter((r) => r.id !== id);
		touch();
	}

	let queryJson = $derived.by(() => {
		const o: Record<string, string | string[]> = {};
		for (const r of rows.filter((x) => x.on)) {
			const cur = o[r.key];
			o[r.key] = cur === undefined ? r.value : Array.isArray(cur) ? [...cur, r.value] : [cur, r.value];
		}
		return JSON.stringify(o, null, 2);
	});
	let dupKeys = $derived.by(() => {
		const seen = new Set<string>();
		const d = new Set<string>();
		for (const r of rows) (seen.has(r.key) ? d : seen).add(r.key);
		return d;
	});

	/** 쿼리 문자열만 붙여넣었을 때 */
	let queryOnly = $derived(!parsed?.ok && /^[?]?[^\s/:]+=[^\s]*$/.test(urlInput.trim()) ? parseQuery(urlInput.trim(), charset) : null);

	onMount(() => {
		const sp = new URLSearchParams(location.search);
		if (sp.get('url')) {
			tab = 'parse';
			urlInput = sp.get('url')!;
		}
	});

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('url', (h) => {
		if (h.target === 'codec') { tab = 'codec'; dir = 'decode'; input = h.text.trim(); } else { tab = 'parse'; urlInput = h.text.trim(); }
	});
</script>

<h1 class="page-title">URL 인코딩 · 파서</h1>
<p class="page-lead">퍼센트 인코딩 변환(UTF-8·EUC-KR), URL을 조각내 쿼리 파라미터를 표로 보고 고쳐서 다시 조립합니다.</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" aria-selected={tab === 'codec'} class={['tab', { 'tab-active': tab === 'codec' }]} onclick={() => (tab = 'codec')}>인코딩 · 디코딩</button>
	<button role="tab" aria-selected={tab === 'parse'} class={['tab', { 'tab-active': tab === 'parse' }]} onclick={() => (tab = 'parse')}>URL 분석</button>
</div>

{#if tab === 'codec'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-3">
				<div class="join">
					<button class="btn btn-sm join-item {dir === 'encode' ? 'btn-primary' : ''}" onclick={() => (dir = 'encode')}>인코딩</button>
					<button class="btn btn-sm join-item {dir === 'decode' ? 'btn-primary' : ''}" onclick={() => (dir = 'decode')}>디코딩</button>
				</div>
				<label class="flex items-center gap-2 text-sm">
					문자셋
					<select id="charset" class="select select-sm w-auto" bind:value={charset}>
						{#each CHARSETS as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
					</select>
				</label>
				{#if dir === 'encode'}
					<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={lowercase} /> 소문자 hex</label>
				{:else}
					<label class="flex items-center gap-1 text-sm"><input id="plus-space" type="checkbox" class="checkbox checkbox-xs" bind:checked={plusAsSpace} /> + 를 공백으로</label>
				{/if}
			</div>
			{#if dir === 'encode'}
				<div class="flex flex-wrap gap-1" role="radiogroup">
					{#each ENCODE_MODES as m (m.id)}
						<button class="btn btn-xs {mode === m.id ? 'btn-neutral' : 'btn-ghost border-base-300'}" data-mode={m.id} onclick={() => (mode = m.id)} title={m.desc}>{m.label}</button>
					{/each}
				</div>
				<p class="text-base-content/70 -mt-1 text-xs">{ENCODE_MODES.find((m) => m.id === mode)?.desc}</p>
			{/if}
			<textarea id="url-in" class="textarea h-32 w-full font-mono text-sm" bind:value={input} placeholder={dir === 'encode' ? '인코딩할 텍스트' : '%ED%95%9C%EA%B8%80 처럼 인코딩된 문자열'} spellcheck="false"></textarea>
			<div class="flex items-center justify-between">
				<span class="text-sm font-medium">결과</span>
				<div class="flex gap-1">
					<button class="btn btn-xs btn-ghost border-base-300" onclick={swap} disabled={!output}>⇅ 결과를 입력으로</button>
					<CopyButton text={output} />
				</div>
			</div>
			<div id="url-out" class="output">{output}</div>
			{#if encoded?.unmappable.length}
				<div role="alert" class="alert alert-warning alert-soft text-sm">{charset.toUpperCase()}로 표현할 수 없는 문자가 ?(%3F)로 바뀌었습니다: {encoded.unmappable.join(' ')}{charset === 'euc-kr' ? ' — 똠·햏 같은 확장 한글은 CP949를 선택하세요' : ''}</div>
			{/if}
			{#if decoded?.invalidEscapes}
				<p class="text-warning text-sm">% 뒤에 16진수 두 자리가 오지 않는 곳 {decoded.invalidEscapes}개는 그대로 두었습니다.</p>
			{/if}
			{#if decoded?.invalidBytes}
				<div role="alert" class="alert alert-warning alert-soft text-sm" id="bad-bytes">
					<div>
						<p>{charset.toUpperCase()}로 해석할 수 없는 바이트가 있어 �로 표시했습니다.</p>
						{#if cp949Guess !== null}
							<p class="mt-1">EUC-KR(CP949)로 읽으면: <code class="cp949-guess">{cp949Guess}</code> <button class="link link-primary" onclick={() => (charset = 'cp949')}>CP949로 전환</button></p>
						{/if}
					</div>
				</div>
			{/if}
			{#if layers.length > 1}
				<div class="text-sm" id="layers">
					<p class="text-warning">{layers.length}번 인코딩된 것으로 보입니다 (%25 = % 자체가 다시 인코딩됨).</p>
					<ol class="mt-1 space-y-1">
						{#each layers as l, i (i)}
							<li class="flex items-start gap-2"><span class="badge badge-ghost badge-sm">{i + 1}회</span><code class="min-w-0 flex-1 break-all">{l}</code><CopyButton text={l} /></li>
						{/each}
					</ol>
				</div>
			{/if}
		</div>
	</section>

	{#if allModes.length}
		<section class="panel">
			<div class="card-body p-4">
				<h2 class="text-sm font-semibold">방식별 결과 비교</h2>
				<div class="overflow-x-auto">
					<table class="table table-sm" id="mode-table">
						<tbody>
							{#each allModes as m (m.id)}
								<tr class={m.id === mode ? 'bg-base-200' : ''} data-mode-row={m.id}>
									<td class="w-72 align-top">
										<button class="font-medium hover:underline" onclick={() => (mode = m.id)}>{m.label}</button>
										{#each SAME_AS[m.id] as s (s)}<div class="text-base-content/70 font-mono text-[11px] whitespace-nowrap">{s}</div>{/each}
									</td>
									<td class="font-mono text-sm break-all">{m.text}</td>
									<td class="w-px align-top"><CopyButton text={m.text} /></td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	{/if}
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-3">
				<input id="url-parse-in" class="input min-w-0 flex-1 font-mono" bind:value={urlInput} placeholder="https://example.com/검색?q=한글&page=2#top" spellcheck="false" autocomplete="off" />
				<select class="select select-sm w-auto" bind:value={charset} title="퍼센트 인코딩 문자셋">
					{#each CHARSETS as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
				</select>
			</div>
			{#if parsed && !parsed.ok && !queryOnly}<p class="text-error text-sm" id="parse-error">{parsed.error}</p>{/if}
			{#if parsed?.ok}
				{#each parsed.parts.warnings as w (w)}<p class="text-warning text-sm">⚠ {w}</p>{/each}
			{/if}
		</div>
	</section>

	{#if parsed?.ok}
		{const p = $derived(parsed.parts)}
		<div class="grid gap-4 xl:grid-cols-2">
			<section class="panel mb-0">
				<div class="card-body gap-2 p-4">
					<h2 class="text-sm font-semibold">구성 요소 <span class="text-base-content/70 font-normal">· 고치면 아래 URL이 다시 만들어집니다</span></h2>
					<div class="grid grid-cols-[6rem_1fr] items-center gap-x-3 gap-y-2 text-sm" id="parts">
						<span class="text-base-content/70">스킴</span><input class="input input-sm font-mono" bind:value={f.scheme} data-part="scheme" />
						<span class="text-base-content/70">호스트</span>
						<div>
							<input class="input input-sm w-full font-mono" bind:value={f.host} data-part="host" />
							{#if p.hostUnicode !== p.host}<p class="text-base-content/70 mt-0.5 font-mono text-xs" data-part="punycode">{p.host}</p>{/if}
						</div>
						<span class="text-base-content/70">포트</span><input class="input input-sm font-mono" bind:value={f.port} placeholder={p.defaultPort ? `${p.port} (기본값)` : ''} data-part="port" />
						{#if p.username || f.username}
							<span class="text-base-content/70">사용자</span><input class="input input-sm font-mono" bind:value={f.username} />
							<span class="text-base-content/70">비밀번호</span><input class="input input-sm font-mono" bind:value={f.password} />
						{/if}
						<span class="text-base-content/70">경로</span><input class="input input-sm font-mono" bind:value={f.path} data-part="path" />
						<span class="text-base-content/70">프래그먼트</span><input class="input input-sm font-mono" bind:value={f.fragment} placeholder="# 뒤" data-part="fragment" />
						<span class="text-base-content/70">origin</span><code class="text-xs">{p.origin}</code>
					</div>
					{#if p.segments.length > 1 || (p.segments[0] ?? '') !== ''}
						<div class="flex flex-wrap items-center gap-1 text-xs">
							<span class="text-base-content/70 mr-1">경로 조각</span>
							{#each p.segments as s, i (i)}<span class="badge badge-ghost badge-sm font-mono">{s || '(빈 조각)'}</span>{/each}
						</div>
					{/if}
				</div>
			</section>

			<section class="panel mb-0">
				<div class="card-body gap-2 p-4">
					<div class="flex flex-wrap items-center gap-2">
						<h2 class="text-sm font-semibold">쿼리 파라미터 <span class="badge badge-ghost badge-sm">{rows.length}</span></h2>
						<label class="ml-auto flex items-center gap-1 text-xs"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={spaceAsPlus} onchange={touch} /> 공백을 +로</label>
						<CopyButton text={queryJson} label="JSON 복사" />
					</div>
					{#if rows.length}
						<table class="table table-xs" id="params">
							<thead><tr><th class="w-6"></th><th>키</th><th>값 (디코딩됨)</th><th class="w-6"></th></tr></thead>
							<tbody>
								{#each rows as r (r.id)}
									<tr class={r.on ? '' : 'opacity-50'}>
										<td><input type="checkbox" class="checkbox checkbox-xs" bind:checked={r.on} onchange={touch} title="빼고 조립" /></td>
										<td>
											<input class="input input-xs w-full font-mono {dupKeys.has(r.key) ? 'input-warning' : ''}" bind:value={r.key} oninput={touch} data-param-key />
										</td>
										<td><input class="input input-xs w-full font-mono" bind:value={r.value} oninput={touch} data-param-value /></td>
										<td><button class="btn btn-ghost btn-xs" onclick={() => removeRow(r.id)} aria-label="삭제">✕</button></td>
									</tr>
								{/each}
							</tbody>
						</table>
						{#if dupKeys.size}<p class="text-warning text-xs">같은 키가 여러 번 나옵니다: {[...dupKeys].join(', ')} — 서버마다 처음 값·마지막 값·배열로 다르게 읽습니다.</p>{/if}
					{:else}
						<p class="text-base-content/70 text-sm">쿼리가 없습니다.</p>
					{/if}
					<button class="btn btn-xs btn-ghost border-base-300 self-start" onclick={addRow}>+ 파라미터 추가</button>
				</div>
			</section>
		</div>

		<section class="panel mt-4">
			<div class="card-body gap-2 p-4">
				<div class="flex items-center justify-between">
					<h2 class="text-sm font-semibold">조립된 URL {#if changed}<span class="badge badge-info badge-soft badge-sm">수정됨</span>{/if}</h2>
					<div class="flex gap-1">
						<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (urlInput = built)} disabled={!changed}>입력에 적용</button>
						<CopyButton text={built} />
					</div>
				</div>
				<div class="output" id="built-url">{built}</div>
				{#if readable && readable !== built}
					<p class="text-base-content/70 text-xs break-all">읽기용: <span class="font-mono">{readable}</span></p>
				{/if}
			</div>
		</section>
	{:else if queryOnly}
		<section class="panel">
			<div class="card-body p-4">
				<h2 class="text-sm font-semibold">쿼리 문자열 <span class="badge badge-ghost badge-sm">{queryOnly.length}</span></h2>
				<table class="table table-xs" id="query-only">
					<thead><tr><th>키</th><th>값 (디코딩됨)</th><th class="w-px"></th></tr></thead>
					<tbody>
						{#each queryOnly as q, i (i)}<tr><td class="font-mono">{q.key}</td><td class="font-mono break-all">{q.value}</td><td><CopyButton text={q.value} /></td></tr>{/each}
					</tbody>
				</table>
			</div>
		</section>
	{/if}
{/if}
