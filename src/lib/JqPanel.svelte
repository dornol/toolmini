<script lang="ts">
	import { onMount } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as Q from '#lib/jqrun.js';
	import * as P from '#lib/jsonpath.js';

	type Mode = 'jq' | 'jsonpath';
	let mode = $state<Mode>('jq');
	/** JSON 포매터 탭과 같은 입력. active 가 아니면 jq(WASM)를 불러오지 않는다 */
	let { input = $bindable(), active = true }: { input: string; active?: boolean } = $props();
	let filter = $state('.[] | select(.status == "PAID")');
	let path = $state("$[?@.status == 'PAID'].customer.name");
	let flags = $state<Q.JqFlags>({ ...Q.NO_FLAGS });
	let jqVersion = $state('');
	let loading = $state(false);
	let loadError = $state('');

	onMount(() => {
		const h = new URLSearchParams(location.hash.slice(1));
		if (h.get('jq')) (mode = 'jq'), (filter = h.get('jq')!);
		if (h.get('path')) (mode = 'jsonpath'), (path = h.get('path')!);
	});

	// ── jq ──
	let jqOut = $state<Q.JqOutput | null>(null);
	$effect(() => {
		if (!active || mode !== 'jq') return;
		const inp = input, f = filter, fl = { ...flags };
		let alive = true;
		const timer = setTimeout(async () => {
			loading = !jqVersion;
			try {
				const jq = await Q.loadJq();
				jqVersion = jq.version;
				const r = await Q.runJq(inp, f, fl);
				if (alive) jqOut = r;
			} catch (e) {
				loadError = 'jq 를 불러오지 못했습니다: ' + (e as Error).message;
			} finally {
				loading = false;
			}
		}, 200);
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	});
	const jqError = $derived(jqOut && jqOut.exitCode !== 0 ? jqOut.stderr.replace(/^jq: /gm, '').trim() : '');
	const jqLines = $derived(jqOut && !jqError ? (jqOut.stdout ? jqOut.stdout.split('\n').length : 0) : 0);
	const cli = $derived(Q.cliCommand(filter, flags));

	// ── JSONPath ──
	const parsedInput = $derived.by(() => {
		try {
			return { doc: JSON.parse(input) as unknown };
		} catch (e) {
			return { error: (e as Error).message };
		}
	});
	const jp = $derived.by(() => {
		if (!active || mode !== 'jsonpath') return null;
		if ('error' in parsedInput) return { error: `입력 JSON 오류: ${parsedInput.error}` };
		try {
			return { nodes: P.query(parsedInput.doc, path.trim()) };
		} catch (e) {
			return { error: (e as Error).message, pos: e instanceof P.JsonPathError ? e.pos : undefined };
		}
	});
	const jpValues = $derived(jp && 'nodes' in jp ? JSON.stringify(jp.nodes!.map((n) => n.value), null, 2) : '');
	const jpPaths = $derived(jp && 'nodes' in jp ? jp.nodes!.map((n) => n.path).join('\n') : '');

	function share() {
		const h = mode === 'jq' ? `jq=${encodeURIComponent(filter)}` : `path=${encodeURIComponent(path)}`;
		// history.state 를 그대로: null 로 바꾸면 SvelteKit 의 방문 기록 정보가 지워져 뒤로 가기가 화면을 바꾸지 않는다
		history.replaceState(history.state, '', `#${h}`);
		return location.href;
	}
	let shareUrl = $state('');
	const FLAG_LABELS: [keyof Q.JqFlags, string, string][] = [
		['raw', '-r', '문자열을 따옴표 없이'],
		['compact', '-c', '한 줄로'],
		['slurp', '-s', '입력을 배열 하나로'],
		['sortKeys', '-S', '키 정렬'],
		['nullInput', '-n', '입력 없이'],
		['rawInput', '-R', '입력을 줄 단위 문자열로']
	];
</script>


<section class="panel rounded-tl-none" aria-labelledby="q-h">
	<div class="card-body gap-3">
		<h2 id="q-h" class="sr-only">식</h2>
		<div class="flex flex-wrap items-center gap-3">
			<div role="tablist" class="tabs tabs-box tabs-sm w-fit">
				<button role="tab" aria-selected={mode === 'jq'} class={['tab', { 'tab-active': mode === 'jq' }]} onclick={() => (mode = 'jq')}>jq</button>
				<button role="tab" aria-selected={mode === 'jsonpath'} class={['tab', { 'tab-active': mode === 'jsonpath' }]} onclick={() => (mode = 'jsonpath')}>JSONPath (RFC 9535)</button>
			</div>
			<span class="text-base-content/70 text-xs">jq 는 WebAssembly 로 빌드한 진짜 jq{jqVersion ? ` (${jqVersion})` : ''}, JSONPath 는 RFC 9535 표준(공식 적합성 시험 753개 통과)</span>
		</div>
		{#if mode === 'jq'}
			<label class="flex flex-col gap-1">
				<span class="text-sm font-medium">jq 식</span>
				<textarea id="jq-filter" class="textarea h-16 w-full font-mono text-sm" bind:value={filter} spellcheck="false" aria-label="jq 식"></textarea>
			</label>
			<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
				{#each FLAG_LABELS as [k, flag, desc] (k)}
					<label class="label text-sm" title={desc}><input type="checkbox" class="checkbox checkbox-sm" bind:checked={flags[k]} /> <code>{flag}</code> {desc}</label>
				{/each}
			</div>
			<details class="text-sm">
				<summary class="cursor-pointer">자주 쓰는 식</summary>
				<ul class="mt-2 grid gap-1 sm:grid-cols-2">
					{#each Q.JQ_EXAMPLES as [q, label] (q)}
						<li><button class="link link-hover text-left" onclick={() => ((filter = q), (flags.raw = /@csv|@tsv|join/.test(q)))}><code class="text-xs">{q}</code> <span class="text-base-content/70">— {label}</span></button></li>
					{/each}
				</ul>
			</details>
		{:else}
			<label class="flex flex-col gap-1">
				<span class="text-sm font-medium">JSONPath</span>
				<input id="jsonpath" class="input input-sm w-full font-mono" bind:value={path} spellcheck="false" aria-label="JSONPath" />
			</label>
			<details class="text-sm">
				<summary class="cursor-pointer">예시와 문법</summary>
				<ul class="mt-2 grid gap-1 sm:grid-cols-2">
					{#each Q.JSONPATH_EXAMPLES as [q, label] (q)}
						<li><button class="link link-hover text-left" onclick={() => (path = q)}><code class="text-xs">{q}</code> <span class="text-base-content/70">— {label}</span></button></li>
					{/each}
				</ul>
				<p class="text-base-content/70 mt-2 text-xs">
					<code>$</code> 루트 · <code>@</code> 현재 · <code>.이름</code>·<code>['이름']</code> · <code>[0]</code>·<code>[-1]</code> · <code>[1:3]</code>·<code>[::2]</code> · <code>*</code> · <code>..</code> 아래 전체 · <code>[?조건]</code> (==·!=·&lt;·&lt;=·&gt;·&gt;=·&&·||·!) · 함수 length()·count()·match()·search()·value()
				</p>
			</details>
		{/if}
		<div class="flex flex-wrap items-center gap-2">
			<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (shareUrl = share())}>이 식으로 링크 만들기</button>
			{#if shareUrl}<CopyButton text={shareUrl} label="링크 복사" />{/if}
		</div>
	</div>
</section>

<div class="grid gap-4 lg:grid-cols-2">
	<section class="panel" aria-labelledby="in-h">
		<div class="card-body gap-2">
			<div class="flex items-center gap-2">
				<h2 id="in-h" class="font-semibold">입력 JSON</h2>
				<button class="btn btn-xs btn-ghost border-base-300 ml-auto" onclick={() => (input = Q.SAMPLE_JSON)}>예시 데이터</button>
			</div>
			<textarea id="jq-input" class="textarea h-96 w-full font-mono text-xs" bind:value={input} spellcheck="false" aria-label="입력 JSON" wrap="off"></textarea>
			{#if mode === 'jsonpath' && 'error' in parsedInput}<p class="text-error text-sm" role="alert">JSON 오류: {parsedInput.error}</p>{/if}
		</div>
	</section>

	<section class="panel" aria-labelledby="out-h">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="out-h" class="font-semibold">결과</h2>
				{#if mode === 'jq'}
					{#if jqOut && !jqError}<span class="text-base-content/70 text-xs">{jqLines}줄 · {jqOut.ms.toFixed(1)}ms</span>{/if}
					<div class="ml-auto"><CopyButton text={jqOut?.stdout ?? ''} /></div>
				{:else if jp && 'nodes' in jp}
					<span class="text-base-content/70 text-xs">{jp.nodes!.length}개</span>
					<div class="ml-auto"><CopyButton text={jpValues} /></div>
				{/if}
			</div>
			{#if mode === 'jq'}
				{#if loadError}<div role="alert" class="alert alert-error alert-soft text-sm">{loadError}</div>{/if}
				{#if loading}<p class="text-sm" aria-live="polite">jq 를 불러오는 중… (처음 한 번, 약 0.9MB)</p>{/if}
				{#if jqError}
					<pre class="alert alert-error alert-soft overflow-x-auto font-mono text-xs whitespace-pre-wrap" role="alert">{jqError}</pre>
				{:else if jqOut}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 결과 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre id="jq-out" class="bg-base-200 rounded-box h-96 overflow-auto p-3 font-mono text-xs" tabindex="0" aria-label="jq 결과">{jqOut.stdout}</pre>
					{#if jqOut.stderr}<pre class="text-warning text-xs whitespace-pre-wrap">{jqOut.stderr}</pre>{/if}
				{/if}
				<div class="flex items-center gap-2 text-xs">
					<span class="text-base-content/70">명령줄:</span>
					<code class="bg-base-200 min-w-0 flex-1 truncate rounded px-2 py-1" title={cli}>{cli}</code>
					<CopyButton text={cli} />
				</div>
			{:else if jp}
				{#if 'error' in jp}
					<div role="alert" class="alert alert-error alert-soft text-sm">
						<div class="min-w-0">
							<div>{jp.error}</div>
							{#if jp.pos !== undefined}<pre class="mt-1 font-mono text-xs">{path}{'\n'}{' '.repeat(jp.pos)}^</pre>{/if}
						</div>
					</div>
				{:else}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 결과 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre id="jp-out" class="bg-base-200 rounded-box h-72 overflow-auto p-3 font-mono text-xs" tabindex="0" aria-label="JSONPath 결과">{jpValues}</pre>
					<details class="text-sm">
						<summary class="cursor-pointer">정규화 경로 (각 값의 위치)</summary>
						<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 경로 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
						<pre id="jp-paths" class="bg-base-200 rounded-box mt-1 max-h-48 overflow-auto p-3 font-mono text-xs" tabindex="0" aria-label="정규화 경로">{jpPaths}</pre>
					</details>
				{/if}
			{/if}
		</div>
	</section>
</div>
