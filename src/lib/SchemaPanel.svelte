<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import * as S from '#lib/jsonschema.js';

	/** JSON 포매터 탭과 같은 입력 (검사할 값, 또는 스키마를 만들 예시) */
	let { input = $bindable() }: { input: string } = $props();
	let mode = $state<'infer' | 'validate'>('infer');
	let opts = $state<S.InferOptions>({ ...S.DEFAULT_INFER });
	let schemaText = $state('');
	let assertFormat = $state(true);

	const parse = (t: string, what: string): { ok: true; v: unknown } | { ok: false; error: string } => {
		try {
			return { ok: true, v: JSON.parse(t) };
		} catch (e) {
			return { ok: false, error: `${what}: ${(e as Error).message}` };
		}
	};
	const data = $derived(parse(input, 'JSON 이 아닙니다'));
	const inferred = $derived(data.ok ? JSON.stringify(S.inferSchema(data.v, opts), null, 2) : '');
	const result = $derived.by(() => {
		if (mode !== 'validate' || !data.ok || !schemaText.trim()) return null;
		const sc = parse(schemaText, '스키마가 JSON 이 아닙니다');
		if (!sc.ok) return { error: sc.error };
		if (typeof sc.v !== 'boolean' && (typeof sc.v !== 'object' || sc.v === null || Array.isArray(sc.v))) return { error: '스키마는 객체나 true/false 여야 합니다' };
		try {
			return { r: S.validate(sc.v as S.Schema, data.v, { assertFormat }) };
		} catch (e) {
			return { error: (e as Error).message };
		}
	});
	function useInferred() {
		schemaText = inferred;
		mode = 'validate';
	}
</script>

<section class="panel rounded-tl-none">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-3">
			<div class="join" role="group" aria-label="스키마 작업">
				<button class="btn btn-sm join-item {mode === 'infer' ? 'btn-primary' : ''}" aria-pressed={mode === 'infer'} onclick={() => (mode = 'infer')}>예시 → 스키마</button>
				<button class="btn btn-sm join-item {mode === 'validate' ? 'btn-primary' : ''}" aria-pressed={mode === 'validate'} onclick={() => (mode = 'validate')}>스키마로 검사</button>
			</div>
			{#if mode === 'infer'}
				<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={opts.required} /> 모두 있는 속성은 required</label>
				<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={() => !opts.additional, (v) => (opts.additional = !v)} /> 다른 속성 막기</label>
				<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={opts.formats} /> format 붙이기</label>
				<select class="select select-sm w-auto" bind:value={opts.draft} aria-label="판"><option value="2020-12">Draft 2020-12</option><option value="07">Draft-07</option></select>
			{:else}
				<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={assertFormat} /> format 도 검사 (email·date-time·uuid·ipv4…)</label>
			{/if}
		</div>
		<p class="text-base-content/70 text-xs">값은 위 <strong>포맷 · 트리</strong> 탭의 입력을 같이 씁니다. {mode === 'infer' ? '맨 바깥이 배열이면 항목을 모두 합쳐 items 를 만듭니다.' : ''}</p>
		{#if !data.ok}
			<div role="alert" class="alert alert-error alert-soft text-sm" id="schema-data-error">{data.error}</div>
		{:else if mode === 'infer'}
			<div class="flex items-center gap-2">
				<h3 class="font-semibold">스키마</h3>
				<span class="ml-auto flex gap-1"><CopyButton text={inferred} /><button class="btn btn-xs btn-ghost border-base-300" onclick={useInferred} id="schema-use">이 스키마로 검사</button></span>
			</div>
			<pre class="output max-h-[32rem] overflow-auto" id="schema-out">{inferred}</pre>
		{:else}
			<label class="flex flex-col gap-1 text-sm">
				<span>JSON Schema</span>
				<textarea id="schema-in" class="textarea h-56 w-full font-mono text-sm" bind:value={schemaText} spellcheck="false" placeholder={'{ "type": "object", "required": ["id"] }'}></textarea>
			</label>
			{#if result?.error}
				<div role="alert" class="alert alert-error alert-soft text-sm" id="schema-error">{result.error}</div>
			{:else if result?.r}
				{#if result.r.valid}
					<div class="alert alert-success alert-soft text-sm" id="schema-valid">스키마에 맞습니다</div>
				{:else}
					<p class="text-error text-sm font-semibold" id="schema-count">오류 {result.r.errors.length}개</p>
					<div class="overflow-x-auto">
						<table class="table-sm table" id="schema-errors">
							<thead><tr><th>위치</th><th>내용</th><th>스키마</th></tr></thead>
							<tbody>
								{#each result.r.errors.slice(0, 500) as e, i (i)}
									<tr><td class="font-mono">{e.path || '(맨 바깥)'}</td><td>{e.message}</td><td class="text-base-content/60 font-mono text-xs">{e.schemaPath}</td></tr>
								{/each}
							</tbody>
						</table>
					</div>
					{#if result.r.errors.length > 500}<p class="text-base-content/70 text-xs" id="schema-more">앞 500개만 보입니다.</p>{/if}
				{/if}
				{#each result.r.notes as n (n)}<p class="text-warning text-sm">{n}</p>{/each}
			{/if}
		{/if}
		<p class="text-base-content/70 text-xs">공식 JSON-Schema-Test-Suite(Draft 2020-12·7)의 시험과 Python jsonschema 로 맞춰 봤습니다. 다른 파일·URL 을 가리키는 $ref, unevaluated*·$dynamicRef 는 지원하지 않습니다.</p>
	</div>
</section>
