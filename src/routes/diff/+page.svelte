<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import DiffView from '#lib/DiffView.svelte';
	import { textDiff, unifiedPatch, patchSides, jsonDiff, parseJson, canonical, type JsonChange } from '#lib/diff.js';

	let tab = $state<'text' | 'json'>('text');

	urlTab(['text', 'json'], () => tab, (t) => (tab = t));

	// ── 텍스트 ──
	let left = $state(`server:
  port: 8080
  host: localhost
logging:
  level: INFO
  file: /var/log/app.log
features:
  - auth
  - billing
`);
	let right = $state(`server:
  port: 9090
  host: localhost
logging:
  level: DEBUG
  file: /var/log/app.log
features:
  - auth
  - billing
  - search
`);
	let mode = $state<'split' | 'unified'>('split');
	let ignoreWhitespace = $state(false);
	let ignoreCase = $state(false);
	let inline = $state<'word' | 'char'>('word');
	let showPatch = $state(false);

	let td = $derived(textDiff(left, right, { ignoreWhitespace, ignoreCase, inline }));
	let patch = $derived(showPatch ? unifiedPatch(left, right, 'a/original', 'b/original') : '');

	// ── JSON ──
	let jLeft = $state(`{
  "id": 42,
  "name": "toolmini",
  "tags": ["dev", "tools"],
  "owner": { "name": "kim", "email": "kim@example.com" },
  "active": true
}`);
	let jRight = $state(`{
  "name": "toolmini",
  "id": 42,
  "tags": ["tools", "dev", "web"],
  "owner": { "name": "lee", "email": "kim@example.com" },
  "active": "yes",
  "version": 2
}`);
	let ignoreArrayOrder = $state(false);
	let jView = $state<'changes' | 'text'>('changes');

	let pl = $derived(parseJson(jLeft));
	let pr = $derived(parseJson(jRight));
	let changes = $derived<JsonChange[] | null>(pl.ok && pr.ok ? jsonDiff(pl.value, pr.value, ignoreArrayOrder) : null);
	let normalized = $derived(
		pl.ok && pr.ok
			? textDiff(JSON.stringify(canonical(pl.value, ignoreArrayOrder), null, 2), JSON.stringify(canonical(pr.value, ignoreArrayOrder), null, 2), {
					ignoreWhitespace: false,
					ignoreCase: false,
					inline: 'word'
				})
			: null
	);

	const KIND = {
		added: { label: '추가', cls: 'badge-success' },
		removed: { label: '삭제', cls: 'badge-error' },
		changed: { label: '변경', cls: 'badge-warning' },
		type: { label: '타입 변경', cls: 'badge-warning' }
	} as const;
	const show = (v: unknown) => (v === undefined ? '' : JSON.stringify(v));

	function formatJson(side: 'l' | 'r') {
		const p = side === 'l' ? pl : pr;
		if (!p.ok) return;
		const s = JSON.stringify(p.value, null, 2);
		if (side === 'l') jLeft = s;
		else jRight = s;
	}

	async function openFile(e: Event, set: (s: string) => void) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (f) set(await f.text());
		(e.currentTarget as HTMLInputElement).value = '';
	}

	function swap() {
		if (tab === 'text') [left, right] = [right, left];
		else [jLeft, jRight] = [jRight, jLeft];
	}

	// 홈 화면에서 넘긴 unified diff → 옛·새 글로 나눠 나란히
	onHandoff('diff', (h) => {
		tab = 'text';
		mode = 'split';
		try {
			({ left, right } = patchSides(h.text));
		} catch {
			left = h.text;
			right = '';
		}
	});
</script>

<h1 class="page-title">Diff</h1>
<p class="page-lead">두 텍스트나 JSON을 비교합니다. JSON은 키 순서·들여쓰기와 상관없이 구조적으로 비교해 바뀐 경로를 알려줍니다.</p>

<div class="mb-0 flex items-end">
	<div role="tablist" class="tabs tabs-lift">
		<button role="tab" aria-selected={tab === 'text'} class={['tab', { 'tab-active': tab === 'text' }]} onclick={() => (tab = 'text')}>텍스트</button>
		<button role="tab" aria-selected={tab === 'json'} class={['tab', { 'tab-active': tab === 'json' }]} onclick={() => (tab = 'json')}>JSON</button>
	</div>
</div>

{#snippet editor(label: string, value: string, set: (s: string) => void, id: string, error?: string, onFormat?: () => void)}
	<fieldset class="fieldset">
		<legend class="fieldset-legend flex w-full items-center gap-2">
			<span class="flex-1">{label}</span>
			{#if onFormat}<button class="btn btn-xs btn-ghost border-base-300" onclick={onFormat} disabled={!!error}>포맷</button>{/if}
			<label class="btn btn-xs btn-ghost border-base-300 focus-within:outline-primary focus-within:outline-2 focus-within:outline-offset-2">파일 열기<input type="file" class="sr-only" onchange={(e) => openFile(e, set)} /></label>
		</legend>
		<BigText {id} aria-label={label} class="textarea h-56 w-full font-mono text-xs {error ? 'textarea-error' : ''}" {value} onvalue={set} spellcheck="false" />
		{#if error}<p class="label text-error whitespace-normal">{error}</p>{/if}
	</fieldset>
{/snippet}

{#if tab === 'text'}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<div class="grid gap-4 lg:grid-cols-2">
				{@render editor('원본', left, (s) => (left = s), 'left')}
				{@render editor('변경', right, (s) => (right = s), 'right')}
			</div>
			<div class="flex flex-wrap items-center gap-4">
				<div role="tablist" class="tabs tabs-box tabs-sm">
					<button role="tab" aria-selected={mode === 'split'} class={['tab', { 'tab-active': mode === 'split' }]} onclick={() => (mode = 'split')}>나란히</button>
					<button role="tab" aria-selected={mode === 'unified'} class={['tab', { 'tab-active': mode === 'unified' }]} onclick={() => (mode = 'unified')}>통합</button>
				</div>
				<div role="tablist" class="tabs tabs-box tabs-sm" title="바뀐 줄 안에서 강조할 단위">
					<button role="tab" aria-selected={inline === 'word'} class={['tab', { 'tab-active': inline === 'word' }]} onclick={() => (inline = 'word')}>단어</button>
					<button role="tab" aria-selected={inline === 'char'} class={['tab', { 'tab-active': inline === 'char' }]} onclick={() => (inline = 'char')}>글자</button>
				</div>
				<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={ignoreWhitespace} /> 공백 무시</label>
				<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={ignoreCase} /> 대소문자 무시</label>
				<span class="flex-1"></span>
				<button class="btn btn-sm btn-ghost" onclick={swap}>⇄ 좌우 바꾸기</button>
			</div>
		</div>
	</section>

	<section class="panel">
		<div class="card-body">
			<div class="flex flex-wrap items-center gap-2">
				<h2 class="card-title">결과</h2>
				{#if td.identical}
					<span class="badge badge-success badge-soft diff-stat">동일함</span>
				{:else}
					<span class="badge badge-success badge-soft diff-stat">+{td.added}</span>
					<span class="badge badge-error badge-soft diff-stat">−{td.removed}</span>
				{/if}
				<span class="flex-1"></span>
				<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={showPatch} /> unified patch 보기</label>
			</div>
			<DiffView rows={td.rows} {mode} />
			{#if showPatch}
				<fieldset class="fieldset">
					<legend class="fieldset-legend flex w-full items-center"><span class="flex-1">Patch (git apply / patch 호환)</span><CopyButton text={patch} /></legend>
					<pre class="output patch max-h-72 overflow-auto text-xs">{patch}</pre>
				</fieldset>
			{/if}
		</div>
	</section>
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<div class="grid gap-4 lg:grid-cols-2">
				{@render editor('원본 JSON', jLeft, (s) => (jLeft = s), 'jleft', pl.ok ? undefined : pl.error, () => formatJson('l'))}
				{@render editor('변경 JSON', jRight, (s) => (jRight = s), 'jright', pr.ok ? undefined : pr.error, () => formatJson('r'))}
			</div>
			<div class="flex flex-wrap items-center gap-4">
				<div role="tablist" class="tabs tabs-box tabs-sm">
					<button role="tab" aria-selected={jView === 'changes'} class={['tab', { 'tab-active': jView === 'changes' }]} onclick={() => (jView = 'changes')}>변경 목록</button>
					<button role="tab" aria-selected={jView === 'text'} class={['tab', { 'tab-active': jView === 'text' }]} onclick={() => (jView = 'text')}>정규화 텍스트 비교</button>
				</div>
				<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={ignoreArrayOrder} /> 배열 순서 무시</label>
				<span class="flex-1"></span>
				<button class="btn btn-sm btn-ghost" onclick={swap}>⇄ 좌우 바꾸기</button>
			</div>
		</div>
	</section>

	{#if changes}
		<section class="panel">
			<div class="card-body">
				<div class="flex flex-wrap items-center gap-2">
					<h2 class="card-title">결과</h2>
					{#if changes.length === 0}
						<span class="badge badge-success badge-soft json-stat">구조적으로 동일함</span>
					{:else}
						<span class="badge badge-ghost json-stat">{changes.length}개 차이</span>
					{/if}
					<span class="text-base-content/70 text-xs">키 순서·공백은 무시됩니다</span>
				</div>
				{#if jView === 'changes'}
					{#if changes.length}
						<div class="overflow-x-auto">
							<table class="table table-sm">
								<thead><tr><th>경로</th><th>종류</th><th>원본</th><th>변경</th></tr></thead>
								<tbody>
									{#each changes as c, i (i)}
										<tr class="hover:bg-base-200">
											<td class="json-path font-mono text-xs whitespace-nowrap">{c.path}</td>
											<td><span class="badge badge-soft badge-sm {KIND[c.kind].cls}">{KIND[c.kind].label}</span></td>
											<td class="text-error max-w-xs font-mono text-xs break-all">{show(c.before)}</td>
											<td class="text-success max-w-xs font-mono text-xs break-all">{show(c.after)}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{/if}
				{:else if normalized}
					<DiffView rows={normalized.rows} mode="split" />
				{/if}
			</div>
		</section>
	{/if}
{/if}
