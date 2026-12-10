<script lang="ts">
	import { untrack } from 'svelte';
	import Asn1Tree from './Asn1Tree.svelte';
	import { UNIVERSAL, summary, content, tryParseInner, type Node } from './asn1.js';
	import { oidName } from './x509.js';

	let { node, depth = 0 }: { node: Node; depth?: number } = $props();

	let open = $state(untrack(() => depth < 5)); // 확장 항목(5단계)까지 펼친 채로 시작
	// OCTET STRING / BIT STRING 안에 DER가 들어 있으면 펼쳐 보여준다 (확장 값, 공개 키)
	let inner = $derived(!node.constructed && node.cls === 0 && (node.tag === 4 || node.tag === 3) ? tryParseInner(node.tag === 3 ? content(node).subarray(1) : content(node)) : null);
	let children = $derived(node.children ?? (inner ? [inner] : []));
	let label = $derived(node.cls === 0 ? (UNIVERSAL[node.tag] ?? `UNIVERSAL ${node.tag}`) : node.cls === 2 ? `[${node.tag}]` : `${['', 'APPLICATION', '', 'PRIVATE'][node.cls]} ${node.tag}`);
	let text = $derived(inner ? `${node.len}바이트 · 안쪽 DER` : summary(node, oidName));
</script>

<div class="font-mono text-xs leading-5">
	<div class="hover:bg-base-200 flex items-baseline gap-2 rounded px-1" style="padding-left: {depth * 14 + 4}px">
		{#if children.length}
			<button class="text-base-content/70 w-3 shrink-0" onclick={() => (open = !open)} aria-label={open ? '접기' : '펼치기'}>{open ? '▾' : '▸'}</button>
		{:else}
			<span class="w-3 shrink-0"></span>
		{/if}
		<span class="text-base-content/70 w-12 shrink-0 text-right">{node.start}</span>
		<span class="shrink-0 {node.constructed ? 'text-primary' : 'text-secondary'}">{label}</span>
		{#if !node.constructed || node.cls === 2}<span class="text-base-content/70 shrink-0">({node.len})</span>{/if}
		<span class="min-w-0 break-all">{text}</span>
	</div>
	{#if open}
		{#each children as c, i (i)}
			<Asn1Tree node={c} depth={depth + 1} />
		{/each}
	{/if}
</div>
