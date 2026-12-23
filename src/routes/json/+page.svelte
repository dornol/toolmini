<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import JqPanel from '#lib/JqPanel.svelte';
	import SchemaPanel from '#lib/SchemaPanel.svelte';
	import { SAMPLE_JSON } from '#lib/jqrun.js';
	import { onMount } from 'svelte';
	import JsonNode, { type TreeCtx } from '#lib/JsonNode.svelte';
	import { parseJson, formatJson, stats, pathKey, nestedJson, tryUnescape, JsonError, type JNode, type ParseResult } from '#lib/json.js';
	import { formatBytes } from '#lib/utils.js';
	import { saveFile } from '#lib/download.js';

	const SAMPLE = `{
  "id": 1234567890123456789,
  "name": "toolmini",
  "active": true,
  "score": 98.50,
  "tags": ["dev", "tools", "한글"],
  "owner": { "name": "kim", "email": null },
  "payload": "{\\"event\\":\\"login\\",\\"ts\\":1765238400000}",
  "items": [
    { "sku": "A-1", "qty": 2, "price": 1200 },
    { "sku": "B-7", "qty": 1, "price": 35000 }
  ]
}`;

	let input = $state(SAMPLE);
	let debounced = $state(SAMPLE);
	let timer: ReturnType<typeof setTimeout>;
	$effect(() => {
		const v = input;
		clearTimeout(timer);
		// 큰 입력은 타이핑마다 파싱하지 않도록 잠깐 기다린다
		timer = setTimeout(() => (debounced = v), v.length > 200_000 ? 400 : 120);
		return () => clearTimeout(timer);
	});

	let view = $state<'tree' | 'text'>('tree');
	let indent = $state<'2' | '4' | 'tab' | 'min'>('2');
	let sortKeys = $state(false);
	let asciiOnly = $state(false);

	type Parsed = { ok: true; r: ParseResult; relaxed: boolean } | { ok: false; error: JsonError | Error; unescaped: string | null };
	let parsed = $derived.by((): Parsed => {
		if (!debounced.trim()) return { ok: false, error: new Error('JSON을 붙여넣거나 파일을 여세요'), unescaped: null };
		try {
			return { ok: true, r: parseJson(debounced), relaxed: false };
		} catch (strictErr) {
			// 표준으로 실패하면 관대한 파싱(주석·끝 쉼표 등)을 시도
			try {
				return { ok: true, r: parseJson(debounced, true), relaxed: true };
			} catch {
				return { ok: false, error: strictErr as Error, unescaped: tryUnescape(debounced) };
			}
		}
	});

	let root = $derived<JNode | null>(parsed.ok ? parsed.r.node : null);
	let rootNested = $derived(root ? nestedJson(root) : null);
	let info = $derived(root ? stats(root) : null);
	let indentStr = $derived(indent === 'min' ? '' : indent === 'tab' ? '\t' : ' '.repeat(Number(indent)));
	let text = $derived(root ? formatJson(root, { indent: indentStr, sortKeys, asciiOnly }) : '');

	// 오류 위치 미리보기
	let errorContext = $derived.by(() => {
		if (parsed.ok || !(parsed.error instanceof JsonError)) return null;
		const lines = debounced.split('\n');
		const { line, col } = parsed.error;
		const src = lines[line - 1] ?? '';
		// 너무 긴 줄(압축된 JSON)은 오류 주변만 자른다
		const from = Math.max(0, col - 40);
		const snippet = (from ? '…' : '') + src.slice(from, col + 40) + (src.length > col + 40 ? '…' : '');
		return { line, snippet, caret: ' '.repeat(col - 1 - from + (from ? 1 : 0)) + '^' };
	});

	// ── 트리 상태 ──
	let query = $state('');
	let selected = $state<{ path: string; node: JNode } | null>(null);
	let tree = $state<TreeCtx>({
		version: 0,
		level: 2,
		selected: '',
		matches: new Set(),
		ancestors: new Set(),
		select: (path, node) => {
			selected = { path, node };
			tree.selected = path;
		}
	});

	function expand(level: number) {
		tree.level = level;
		tree.version++;
	}

	function display(n: JNode) {
		return n.t === 'str' ? n.v : n.t === 'num' ? n.raw : n.t === 'bool' ? String(n.v) : n.t === 'null' ? 'null' : '';
	}

	let matchCount = $state(0);
	$effect(() => {
		const q = query.trim().toLowerCase();
		const matches = new Set<string>();
		const ancestors = new Set<string>();
		if (q && root) {
			const walk = (n: JNode, path: string, chain: string[]) => {
				if (matches.size >= 1000) return;
				const kids: [string | number, JNode][] = n.t === 'obj' ? n.entries : n.t === 'arr' ? n.items.map((v, i) => [i, v]) : [];
				for (const [k, v] of kids) {
					const p = pathKey(path, k);
					const hit = (typeof k === 'string' && k.toLowerCase().includes(q)) || display(v).toLowerCase().includes(q);
					if (hit) {
						matches.add(p);
						for (const a of [...chain, path]) ancestors.add(a);
					}
					walk(v, p, [...chain, path]);
				}
			};
			walk(root, '$', []);
		}
		tree.matches = matches;
		tree.ancestors = ancestors;
		matchCount = matches.size;
	});

	$effect(() => {
		void root;
		selected = null;
		tree.selected = '';
	});

	let selectedValue = $derived(
		selected ? (selected.node.t === 'str' ? selected.node.v : formatJson(selected.node, { indent: '  ', sortKeys: false, asciiOnly: false })) : ''
	);

	// ── 입력 도구 ──
	async function openFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (f) input = await f.text();
		(e.currentTarget as HTMLInputElement).value = '';
	}
	function applyToInput() {
		input = text;
	}
	function useUnescaped(s: string) {
		try {
			input = formatJson(parseJson(s, true).node, { indent: '  ', sortKeys: false, asciiOnly: false });
		} catch {
			input = s;
		}
	}
	function useNested() {
		if (rootNested) input = formatJson(rootNested, { indent: '  ', sortKeys: false, asciiOnly: false });
	}
	const download = () => saveFile(text, 'formatted.json', 'application/json');
	let escaped = $derived(text ? JSON.stringify(formatJson(root!, { indent: '', sortKeys, asciiOnly })) : '');

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('json', (h) => {
		input = h.text;
		setTab(h.target === 'jq' ? 'jq' : h.target === 'schema' ? 'schema' : 'format');
	});

	/** 포맷·트리 / jq·JSONPath (예전 /jq). 입력은 같이 쓴다 */
	type Tab = 'format' | 'jq' | 'schema';
	let tab = $state<Tab>('format');
	onMount(() => {
		const h = new URLSearchParams(location.hash.slice(1));
		const q = new URLSearchParams(location.search).get('tab');
		if (q === 'jq' || h.has('jq') || h.has('path')) setTab('jq');
		else if (q === 'schema') setTab('schema');
	});
	function setTab(t: Tab) {
		// 손대지 않은 예제 그대로면 jq 에 맞는 예시 데이터로 바꾼다
		if (t === 'jq' && input === SAMPLE) input = SAMPLE_JSON;
		tab = t;
		const u = new URL(location.href);
		if (t !== 'format') u.searchParams.set('tab', t);
		else u.searchParams.delete('tab');
		history.replaceState(history.state, '', u);
	}
</script>

<h1 class="page-title">JSON 포매터 · jq · 스키마</h1>
<p class="page-lead">
	붙여넣은 JSON을 정렬하고 트리로 접고 펼쳐 봅니다. 2^53을 넘는 큰 숫자(Java long ID 등)도 원문 그대로 유지합니다. <strong>jq · JSONPath</strong> 탭에서는 같은 JSON 에 식을 돌려 값을 뽑고, <strong>JSON Schema</strong> 탭에서는 예시로 스키마를 만들거나 스키마로 검사합니다. 데이터는 브라우저 밖으로 나가지 않습니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" id="tab-format" aria-selected={tab === 'format'} class="tab" class:tab-active={tab === 'format'} onclick={() => setTab('format')}>포맷 · 트리</button>
	<button role="tab" id="tab-jq" aria-selected={tab === 'jq'} class="tab" class:tab-active={tab === 'jq'} onclick={() => setTab('jq')}>jq · JSONPath</button>
	<button role="tab" id="tab-schema" aria-selected={tab === 'schema'} class="tab" class:tab-active={tab === 'schema'} onclick={() => setTab('schema')}>JSON Schema</button>
</div>

{#if tab === 'schema'}
	<SchemaPanel bind:input />
{/if}

<div class:hidden={tab !== 'jq'}>
	<JqPanel bind:input active={tab === 'jq'} />
</div>

<div class:hidden={tab !== 'format'}>

<div class="grid gap-4 xl:grid-cols-2">
	<section class="panel mb-0 rounded-tl-none">
		<div class="card-body">
			<div class="flex flex-wrap items-center gap-2">
				<h2 class="card-title text-base">입력</h2>
				<span class="flex-1"></span>
				<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (input = SAMPLE)}>예제</button>
				<label class="btn btn-xs btn-ghost border-base-300 focus-within:outline-primary focus-within:outline-2 focus-within:outline-offset-2">파일 열기<input type="file" accept=".json,application/json,text/*" class="sr-only" onchange={openFile} /></label>
				<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (input = '')}>지우기</button>
			</div>
			<BigText
				id="json-input"
				class="textarea h-[28rem] w-full font-mono text-xs leading-5 {!parsed.ok && debounced.trim() ? 'textarea-error' : ''}"
				bind:value={input}
				spellcheck="false"
				placeholder="JSON을 붙여넣으세요"
			/>

			{#if !parsed.ok && debounced.trim()}
				<div role="alert" class="alert alert-error alert-soft flex-col items-start gap-1 text-sm" id="json-error">
					<span>{parsed.error.message}</span>
					{#if errorContext}
						<pre class="w-full overflow-x-auto font-mono text-xs">{errorContext.snippet}
{errorContext.caret}</pre>
					{/if}
				</div>
				{#if parsed.unescaped}
					<div role="alert" class="alert alert-info alert-soft text-sm">
						<span>이스케이프된 JSON(<code>{'{\\"a\\":1}'}</code> 형태)으로 보입니다.</span>
						<button class="btn btn-sm btn-info" onclick={() => useUnescaped(parsed.unescaped!)}>풀어서 보기</button>
					</div>
				{/if}
			{/if}

			{#if parsed.ok}
				<div class="flex flex-wrap items-center gap-2 text-xs" id="json-stats">
					<span class="badge badge-success badge-soft badge-sm">✓ 올바른 JSON</span>
					<span class="text-base-content/70">{formatBytes(new TextEncoder().encode(debounced).length)} · 노드 {info?.nodes.toLocaleString()}개 · 깊이 {info?.maxDepth}</span>
					{#if parsed.relaxed}
						<span class="badge badge-warning badge-soft badge-sm relaxed-badge" title="JSON 표준이 아니라 다른 파서에서는 오류가 납니다">비표준: {parsed.r.relaxedUsed.join(', ')}</span>
					{/if}
					{#if parsed.r.unsafeNumbers}
						<span class="badge badge-info badge-soft badge-sm unsafe-badge" title="JSON.parse를 쓰면 값이 바뀌는 숫자입니다. 여기서는 원문을 그대로 유지합니다.">큰 숫자 {parsed.r.unsafeNumbers}개 정밀도 보존</span>
					{/if}
					{#if parsed.r.duplicates.length}
						<span class="badge badge-error badge-soft badge-sm dup-badge" title="대부분의 파서는 마지막 값만 남깁니다">중복 키: {[...new Set(parsed.r.duplicates)].slice(0, 5).join(', ')}</span>
					{/if}
				</div>
				{#if rootNested}
					<div role="alert" class="alert alert-info alert-soft text-sm">
						<span>전체가 JSON을 담은 문자열입니다.</span>
						<button class="btn btn-sm btn-info" onclick={useNested}>안쪽 JSON 꺼내기</button>
					</div>
				{/if}
			{/if}
		</div>
	</section>

	<section class="panel mb-0">
		<div class="card-body">
			<div class="flex flex-wrap items-center gap-2">
				<div role="tablist" class="tabs tabs-box tabs-sm">
					<button role="tab" aria-selected={view === 'tree'} class="tab" class:tab-active={view === 'tree'} onclick={() => (view = 'tree')}>트리</button>
					<button role="tab" aria-selected={view === 'text'} class="tab" class:tab-active={view === 'text'} onclick={() => (view = 'text')}>텍스트</button>
				</div>
				<span class="flex-1"></span>
				{#if view === 'tree'}
					<div class="join">
						<button class="btn btn-xs join-item" onclick={() => expand(99)}>모두 펼치기</button>
						<button class="btn btn-xs join-item" onclick={() => expand(1)}>모두 접기</button>
						{#each [2, 3] as l (l)}<button class="btn btn-xs join-item" onclick={() => expand(l)}>{l}단계</button>{/each}
					</div>
				{:else}
					<CopyButton text={text} />
					<button class="btn btn-xs btn-ghost border-base-300" onclick={download} disabled={!text}>다운로드</button>
				{/if}
			</div>

			{#if view === 'tree'}
				<label class="input input-sm w-full">
					<span class="text-base-content/70">🔍</span>
					<input id="json-search" type="search" bind:value={query} placeholder="키 또는 값 검색" />
					{#if query.trim()}<span class="badge badge-sm badge-ghost search-count">{matchCount >= 1000 ? '1000+' : matchCount}개</span>{/if}
				</label>
				<div id="json-tree" class="bg-base-200/40 border-base-300 rounded-box h-[24rem] overflow-auto border p-2 font-mono text-xs">
					{#if root}
						<JsonNode node={root} ctx={tree} />
					{:else}
						<p class="text-base-content/70 p-2">왼쪽에 올바른 JSON을 입력하면 트리가 표시됩니다.</p>
					{/if}
				</div>
				<div class="bg-base-200 rounded-field flex min-h-9 items-center gap-2 px-3 py-1 text-xs">
					{#if selected}
						<code class="selected-path flex-1 break-all">{selected.path}</code>
						<CopyButton text={selected.path} label="경로 복사" />
						<CopyButton text={selectedValue} label="값 복사" />
					{:else}
						<span class="text-base-content/70">노드를 클릭하면 경로(<code>$.items[0].sku</code>)를 복사할 수 있습니다</span>
					{/if}
				</div>
			{:else}
				<div class="flex flex-wrap items-center gap-3">
					<div class="join">
						{#each [['2', '2칸'], ['4', '4칸'], ['tab', '탭'], ['min', '압축']] as [v, l] (v)}
							<button class="btn btn-xs join-item {indent === v ? 'btn-neutral' : ''}" onclick={() => (indent = v as typeof indent)}>{l}</button>
						{/each}
					</div>
					<label class="label text-xs"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={sortKeys} /> 키 정렬</label>
					<label class="label text-xs"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={asciiOnly} /> 비ASCII를 \u 이스케이프</label>
					<span class="flex-1"></span>
					<button class="btn btn-xs btn-ghost border-base-300" onclick={applyToInput} disabled={!text}>← 입력에 적용</button>
				</div>
				<pre id="json-text" class="output h-[24rem] overflow-auto text-xs leading-5 break-normal whitespace-pre">{text}</pre>
				{#if escaped}
					<fieldset class="fieldset">
						<legend class="fieldset-legend flex w-full items-center"><span class="flex-1">문자열로 이스케이프 (코드·로그에 넣을 때)</span><CopyButton text={escaped} /></legend>
						<div class="output escaped-out max-h-24 overflow-auto text-xs">{escaped}</div>
					</fieldset>
				{/if}
			{/if}
		</div>
	</section>
</div>
</div>
