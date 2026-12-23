<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onMount } from 'svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import { saveFile } from '#lib/download.js';
	import * as X from '#lib/xmldoc.js';

	// 직접 쓴 가상 주문 응답
	const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="urn:example:orders"><soap:Header/><soap:Body>
<m:GetOrderResponse><!-- 가상 주문 --><m:Order id="A-100" status="PAID"><m:Item sku="X1" qty="2">펜</m:Item><m:Item sku="X2" qty="1">공책</m:Item>
<m:Memo><![CDATA[포장 <선물용> & 빠른 배송]]></m:Memo></m:Order></m:GetOrderResponse></soap:Body></soap:Envelope>`;
	const JSON_SAMPLE = `{
  "order": {
    "@id": "A-100",
    "item": [
      { "@sku": "X1", "#text": "펜" },
      { "@sku": "X2", "#text": "공책" }
    ],
    "paid": true,
    "memo": null
  }
}`;

	type Tab = 'format' | 'json' | 'xpath' | 'fromjson';
	const TABS: [Tab, string][] = [
		['format', '정렬 · 검사'],
		['json', 'XML → JSON'],
		['xpath', 'XPath'],
		['fromjson', 'JSON → XML']
	];
	let tab = $state<Tab>('format');
	function setTab(t: Tab) {
		tab = t;
		const u = new URL(location.href);
		if (t === 'format') u.searchParams.delete('tab');
		else u.searchParams.set('tab', t);
		history.replaceState(history.state, '', u);
	}
	onMount(() => {
		const t = new URLSearchParams(location.search).get('tab');
		if (TABS.some(([k]) => k === t)) tab = t as Tab;
	});

	let input = $state(SAMPLE);
	let indent = $state<'2' | '4' | 'tab'>('2');
	let minify = $state(false);
	let selfClose = $state(true);
	let dropComments = $state(false);

	const parsed = $derived.by(() => {
		if (!input.trim()) return null;
		try {
			return { ok: true as const, doc: X.parseXml(input) };
		} catch (e) {
			if (e instanceof X.XmlError) return { ok: false as const, error: e.message, line: e.line, col: e.col };
			throw e;
		}
	});
	const errLine = $derived(parsed && !parsed.ok ? (input.replace(/\r\n?/g, '\n').replace(/^﻿/, '').split('\n')[parsed.line - 1] ?? '') : '');
	const indentStr = $derived(indent === 'tab' ? '\t' : ' '.repeat(+indent));
	const formatted = $derived(parsed?.ok ? X.writeXml(parsed.doc, { indent: minify ? '' : indentStr, selfClose, dropComments: minify && dropComments }) : '');
	const json = $derived(parsed?.ok ? JSON.stringify(X.xmlToJson(parsed.doc), null, 2) : '');

	// ── XPath: 브라우저의 XPath 1.0 ──
	let expr = $state('//m:Item[@qty > 1]');
	const ns = $derived(parsed?.ok ? X.namespacesOf(parsed.doc) : {});
	const xp = $derived.by(() => {
		if (tab !== 'xpath' || !parsed?.ok || !expr.trim() || typeof DOMParser === 'undefined') return null;
		const dom = new DOMParser().parseFromString(input.replace(/^﻿/, ''), 'application/xml');
		try {
			return { ok: true as const, r: X.evalXPath(dom, expr, ns) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});
	const XP_EXAMPLES = ['//m:Item[@qty > 1]', '//m:Item/@sku', 'count(//m:Item)', 'sum(//m:Item/@qty)', '//m:Order/@status = "PAID"', '//comment()', 'string(//m:Memo)'];

	// ── JSON → XML ──
	let jsonIn = $state(JSON_SAMPLE);
	let withDecl = $state(true);
	const fromJson = $derived.by(() => {
		if (!jsonIn.trim()) return null;
		try {
			return { ok: true as const, text: X.jsonToXml(JSON.parse(jsonIn), minify ? '' : indentStr, withDecl) };
		} catch (e) {
			return { ok: false as const, error: e instanceof SyntaxError ? `JSON 이 아닙니다: ${e.message}` : (e as Error).message };
		}
	});

	onHandoff('xml', (h) => {
		const t = h.text.trim();
		if (/^[{[]/.test(t)) {
			jsonIn = h.text;
			setTab('fromjson');
		} else {
			input = h.text;
			if (h.target === 'json' || h.target === 'xpath') setTab(h.target);
		}
	});
</script>

<h1 class="page-title">XML 정렬 · XPath · JSON</h1>
<p class="page-lead">
	XML 을 정렬·압축하고 잘못된 곳을 줄·칸으로 짚습니다(판정은 libxml2 와 맞춤). XPath 1.0 식으로 값 고르기, XML ↔ JSON(Python xmltodict 와 같은 규칙: <code>@속성</code>·<code>#text</code>·되풀이는 배열). 바깥 파일을 가리키는 엔티티는 읽지 않습니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	{#each TABS as [k, label] (k)}
		<button role="tab" id="tab-{k}" class="tab" class:tab-active={tab === k} aria-selected={tab === k} onclick={() => setTab(k)}>{label}</button>
	{/each}
</div>
<section class="panel rounded-tl-none" aria-labelledby="tab-{tab}">
	<div class="card-body gap-3">
		{#if tab === 'fromjson'}
			<div class="flex flex-wrap items-center gap-2">
				<label class="text-sm font-semibold" for="xml-json-in">JSON</label>
				<button class="btn btn-xs btn-ghost border-base-300 ml-auto" onclick={() => (jsonIn = JSON_SAMPLE)}>예시</button>
				<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (jsonIn = '')}>지우기</button>
			</div>
			<textarea id="xml-json-in" class="textarea h-56 w-full font-mono text-sm" spellcheck="false" bind:value={jsonIn}></textarea>
			<p class="text-base-content/70 text-xs">맨 바깥 키 하나가 뿌리 요소, <code>"@이름"</code> 은 속성, <code>"#text"</code> 는 글, 배열은 같은 이름의 요소 여럿, <code>null</code> 은 빈 요소입니다.</p>
		{:else}
			<div class="flex flex-wrap items-center gap-2">
				<label class="text-sm font-semibold" for="xml-in">XML</label>
				<button class="btn btn-xs btn-ghost border-base-300 ml-auto" onclick={() => (input = SAMPLE)}>예시</button>
				<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (input = '')}>지우기</button>
			</div>
			<BigText id="xml-in" class="textarea h-56 w-full font-mono text-sm {parsed && !parsed.ok ? 'textarea-error' : ''}" spellcheck="false" bind:value={input} placeholder="XML 을 붙여 넣으세요" />
			{#if parsed && !parsed.ok}
				<div role="alert" class="alert alert-error alert-soft block text-sm" id="xml-error">
					<p>{parsed.error}</p>
					<pre class="mt-2 overflow-x-auto font-mono text-xs">{errLine}
{' '.repeat(Math.max(0, parsed.col - 1))}^</pre>
				</div>
			{:else if parsed?.ok}
				<p class="text-base-content/70 text-xs" id="xml-stats">
					잘 짜인 XML · 요소 {parsed.doc.stats.elements}개 · 속성 {parsed.doc.stats.attributes}개 · 깊이 {parsed.doc.stats.depth}{parsed.doc.stats.namespaces.length ? ` · 네임스페이스 ${parsed.doc.stats.namespaces.length}개` : ''}{parsed.doc.decl?.encoding ? ` · 선언한 인코딩 ${parsed.doc.decl.encoding}` : ''}
				</p>
				{#each parsed.doc.notes as n (n)}<div role="note" class="alert alert-warning alert-soft text-sm">{n}</div>{/each}
			{/if}
		{/if}

		{#if tab === 'format' || tab === 'fromjson'}
			<div class="flex flex-wrap items-center gap-3 text-sm">
				<label class="flex items-center gap-2">들여쓰기
					<select class="select select-sm w-auto" bind:value={indent} disabled={minify} id="xml-indent">
						<option value="2">2칸</option>
						<option value="4">4칸</option>
						<option value="tab">탭</option>
					</select>
				</label>
				<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={minify} id="xml-minify" />한 줄로 압축</label>
				{#if tab === 'format'}
					<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={selfClose} />빈 요소를 &lt;a/&gt; 로</label>
					<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={dropComments} disabled={!minify} />압축할 때 주석 빼기</label>
				{:else}
					<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={withDecl} />&lt;?xml ?&gt; 선언</label>
				{/if}
			</div>
		{/if}

		{#if tab === 'format' && formatted}
			<div class="flex items-center gap-2">
				<h2 class="font-semibold">결과</h2>
				<span class="ml-auto flex gap-1">
					<CopyButton text={formatted} />
					<button class="btn btn-xs btn-ghost border-base-300" onclick={() => saveFile(formatted, 'formatted.xml', 'application/xml;charset=utf-8')}>저장</button>
				</span>
			</div>
			<pre class="bg-base-200 max-h-[32rem] overflow-auto rounded p-3 font-mono text-xs" id="xml-out">{formatted}</pre>
			<p class="text-base-content/70 text-xs">글이 섞인 요소(<code>&lt;p&gt;a &lt;b&gt;b&lt;/b&gt;&lt;/p&gt;</code>)와 공백만 든 요소는 공백이 뜻을 가질 수 있어 안을 그대로 둡니다. 정렬·압축한 결과가 원문과 같은 문서인지 libxml2 로 맞춰 봤습니다.</p>
		{:else if tab === 'json' && json}
			<div class="flex items-center gap-2">
				<h2 class="font-semibold">JSON</h2>
				<span class="ml-auto flex gap-1">
					<CopyButton text={json} />
					<button class="btn btn-xs btn-ghost border-base-300" onclick={() => saveFile(json, 'converted.json', 'application/json')}>저장</button>
				</span>
			</div>
			<pre class="bg-base-200 max-h-[32rem] overflow-auto rounded p-3 font-mono text-xs" id="xml-json-out">{json}</pre>
			<p class="text-base-content/70 text-xs">Python <code>xmltodict.parse</code> 와 같은 결과: 속성은 <code>@이름</code>, 자식·속성이 있는 요소의 글은 <code>#text</code>, 같은 이름이 되풀이되면 배열, 빈 요소는 null, 글 앞뒤 공백은 지우고 주석은 버립니다. 모든 값은 문자열입니다.</p>
		{:else if tab === 'xpath' && parsed?.ok}
			<div class="flex flex-wrap items-end gap-2">
				<label class="flex min-w-0 flex-1 flex-col gap-1 text-sm"><span>XPath 식</span><input id="xpath-expr" class="input w-full font-mono" bind:value={expr} spellcheck="false" autocomplete="off" /></label>
			</div>
			<div class="flex flex-wrap gap-1" aria-label="예시 식">
				{#each XP_EXAMPLES as e (e)}<button class="btn btn-xs btn-ghost border-base-300 font-mono" onclick={() => (expr = e)}>{e}</button>{/each}
			</div>
			{#if Object.keys(ns).length}
				<p class="text-base-content/70 text-xs" id="xpath-ns">
					접두사: {#each Object.entries(ns) as [p, u], i (p)}{i ? ' · ' : ''}<code>{p}</code> = {u}{/each}
					{#if ns.d}<br />기본 네임스페이스(<code>xmlns="…"</code>)의 요소는 XPath 에서 접두사가 있어야 골라져 <code>d:</code> 로 씁니다 (예: <code>//d:dependency</code>).{/if}
				</p>
			{/if}
			{#if xp && !xp.ok}
				<div role="alert" class="alert alert-error alert-soft text-sm" id="xpath-error">식을 읽지 못했습니다: {xp.error}</div>
			{:else if xp?.ok && xp.r.kind !== 'nodes'}
				<p class="font-mono text-sm" id="xpath-value"><span class="text-base-content/70">{xp.r.kind === 'number' ? '숫자' : xp.r.kind === 'boolean' ? '참·거짓' : '문자열'}:</span> {xp.r.value}</p>
			{:else if xp?.ok && xp.r.kind === 'nodes'}
				<div class="flex items-center gap-2">
					<h2 class="font-semibold" id="xpath-count">{xp.r.items.length}개</h2>
					{#if xp.r.items.length}<span class="ml-auto"><CopyButton text={xp.r.items.map((x) => x.text).join('\n')} label="값 복사" /></span>{/if}
				</div>
				<ol class="divide-base-300 divide-y text-sm" id="xpath-items">
					{#each xp.r.items.slice(0, 500) as it, i (i)}
						<li class="py-1.5"><span class="badge badge-ghost badge-sm mr-2">{it.type}</span><code class="break-all">{it.type === 'element' ? it.xml : it.text}</code></li>
					{/each}
				</ol>
				{#if xp.r.items.length > 500}<p class="text-base-content/70 text-xs">앞 500개만 보입니다.</p>{/if}
			{/if}
		{:else if tab === 'fromjson' && fromJson}
			{#if !fromJson.ok}
				<div role="alert" class="alert alert-error alert-soft text-sm" id="xml-json-error">{fromJson.error}</div>
			{:else}
				<div class="flex items-center gap-2">
					<h2 class="font-semibold">XML</h2>
					<span class="ml-auto flex gap-1">
						<CopyButton text={fromJson.text} />
						<button class="btn btn-xs btn-ghost border-base-300" onclick={() => saveFile(fromJson.text, 'converted.xml', 'application/xml;charset=utf-8')}>저장</button>
					</span>
				</div>
				<pre class="bg-base-200 max-h-[32rem] overflow-auto rounded p-3 font-mono text-xs" id="xml-from-json-out">{fromJson.text}</pre>
				<p class="text-base-content/70 text-xs">Python <code>xmltodict.unparse</code> 와 글자까지 같은 결과입니다.</p>
			{/if}
		{/if}
	</div>
</section>
