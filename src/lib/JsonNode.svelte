<script lang="ts" module>
	export type TreeCtx = {
		/** 펼치기/접기 일괄 명령: version이 바뀔 때마다 depth < level인 노드만 펼친다 */
		version: number;
		level: number;
		selected: string;
		/** 검색어와 일치하는 노드 경로, 그 조상 경로 */
		matches: Set<string>;
		ancestors: Set<string>;
		select: (path: string, node: JNode) => void;
	};
	const CHUNK = 100;
</script>

<script lang="ts">
	import Self from './JsonNode.svelte';
	import { pathKey, nestedJson, type JNode } from './json.js';

	let {
		node,
		name = null,
		path = '$',
		depth = 0,
		last = true,
		ctx
	}: { node: JNode; name?: string | number | null; path?: string; depth?: number; last?: boolean; ctx: TreeCtx } = $props();

	let open = $state(false);
	let limit = $state(CHUNK);
	let showNested = $state(false);

	$effect(() => {
		void ctx.version;
		open = depth < ctx.level;
	});

	let container = $derived(node.t === 'obj' || node.t === 'arr');
	let forcedOpen = $derived(ctx.ancestors.has(path));
	let isOpen = $derived(open || forcedOpen);
	let children = $derived<[string | number, JNode][]>(
		node.t === 'obj' ? node.entries : node.t === 'arr' ? node.items.map((v, i) => [i, v] as [number, JNode]) : []
	);
	let nested = $derived(node.t === 'str' ? nestedJson(node) : null);
	let count = $derived(children.length);

	function display(n: JNode): string {
		switch (n.t) {
			case 'str':
				return JSON.stringify(n.v);
			case 'num':
				return n.raw;
			case 'bool':
				return String(n.v);
			case 'null':
				return 'null';
			default:
				return '';
		}
	}
	const valueClass: Record<string, string> = {
		str: 'text-success',
		num: 'text-info',
		bool: 'text-warning',
		null: 'text-base-content/50 italic'
	};
</script>

<div class="leading-6" style="padding-left: {depth ? 1.1 : 0}rem">
	<div
		class="json-row group hover:bg-base-200 -mx-1 flex items-start gap-1 rounded px-1 {ctx.selected === path ? 'bg-primary/10' : ''} {ctx.matches.has(path)
			? 'ring-warning/60 ring-1'
			: ''}"
		data-path={path}
	>
		{#if container}
			<button class="text-base-content/50 w-4 shrink-0 cursor-pointer text-xs" onclick={() => (open = !isOpen)} aria-label={isOpen ? '접기' : '펼치기'}>{isOpen ? '▾' : '▸'}</button>
		{:else}
			<span class="w-4 shrink-0"></span>
		{/if}
		<button class="min-w-0 flex-1 cursor-pointer text-left break-all" onclick={() => ctx.select(path, node)}>
			{#if name !== null}<span class={typeof name === 'number' ? 'text-base-content/40' : 'text-primary'}>{typeof name === 'number' ? name : JSON.stringify(name)}</span><span class="text-base-content/50">{': '}</span>{/if}{#if container}<span class="text-base-content/60">{node.t === 'obj' ? '{' : '['}</span>{#if !isOpen}<span class="text-base-content/40 mx-1 text-xs">{count}{node.t === 'obj' ? '개 키' : '개'}</span><span class="text-base-content/60">{node.t === 'obj' ? '}' : ']'}</span>{#if !last},{/if}{/if}{:else}<span class={valueClass[node.t]}>{display(node)}</span>{#if !last}<span class="text-base-content/50">,</span>{/if}{/if}
		</button>
		{#if nested}
			<button class="badge badge-xs badge-soft badge-secondary shrink-0 cursor-pointer" onclick={() => (showNested = !showNested)} title="문자열 안에 JSON이 들어 있습니다">{showNested ? 'JSON 닫기' : 'JSON 펼치기'}</button>
		{/if}
	</div>
	{#if nested && showNested}
		<div class="border-secondary/40 my-1 ml-5 border-l-2 pl-2">
			<Self node={nested} path={path + '⟨json⟩'} depth={0} ctx={{ ...ctx, level: 99, version: ctx.version }} />
		</div>
	{/if}
	{#if container && isOpen}
		{#each children.slice(0, limit) as [k, v], idx (idx)}
			<Self node={v} name={k} path={pathKey(path, k)} depth={depth + 1} last={idx === count - 1} {ctx} />
		{/each}
		{#if count > limit}
			<div style="padding-left: 1.1rem">
				<button class="btn btn-xs btn-ghost text-base-content/60" onclick={() => (limit += CHUNK * 10)}>… {count - limit}개 더 보기</button>
			</div>
		{/if}
		<div class="text-base-content/60" style="padding-left: 1.25rem">{node.t === 'obj' ? '}' : ']'}{#if !last},{/if}</div>
	{/if}
</div>
