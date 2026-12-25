<script lang="ts">
	import type { Item, Workspace } from '#lib/reqbook.js';
	import Tree from './Tree.svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Folder from '@lucide/svelte/icons/folder';
	import FolderOpen from '@lucide/svelte/icons/folder-open';

	let { items, ws, depth = 1, match, onselect }: { items: Item[]; ws: Workspace; depth?: number; match?: (id: string) => boolean; onselect: (id: string) => void } = $props();

	const METHOD_CLS: Record<string, string> = { GET: 'text-success', POST: 'text-warning', PUT: 'text-info', PATCH: 'text-secondary', DELETE: 'text-error', HEAD: 'text-base-content/60', OPTIONS: 'text-base-content/60' };
	const toggle = (id: string) => (ws.open = ws.open.includes(id) ? ws.open.filter((x) => x !== id) : [...ws.open, id]);
</script>

<ul class="flex flex-col" role="group">
	{#each items as it (it.id)}
		{#if !match || match(it.id)}
			{const sel = $derived(ws.selected === it.id)}
			<li role="treeitem" aria-selected={sel} aria-expanded={it.kind === 'folder' ? ws.open.includes(it.id) || !!match : undefined}>
				<div class="rounded-field flex items-center gap-1 pr-1 {sel ? 'bg-primary/15' : 'hover:bg-base-200'}" style="padding-left: {depth * 0.75}rem">
					{#if it.kind === 'folder'}
						{const open = $derived(ws.open.includes(it.id) || !!match)}
						<button class="btn btn-ghost btn-xs btn-square" onclick={() => toggle(it.id)} aria-label={open ? '접기' : '펼치기'}>{#if open}<ChevronDown size={12} />{:else}<ChevronRight size={12} />{/if}</button>
						<button class="flex min-w-0 flex-1 items-center gap-1 py-1 text-left text-sm" onclick={() => onselect(it.id)}>
							{#if open}<FolderOpen size={14} class="text-base-content/60 shrink-0" />{:else}<Folder size={14} class="text-base-content/60 shrink-0" />{/if}
							<span class="truncate">{it.name}</span>
						</button>
					{:else}
						<span class="w-6 shrink-0"></span>
						<button class="flex min-w-0 flex-1 items-center gap-2 py-1 text-left text-sm" onclick={() => onselect(it.id)} title={it.url}>
							<span class="w-11 shrink-0 font-mono text-[0.65rem] font-bold {sel ? '' : (METHOD_CLS[it.method] ?? '')}">{it.method}</span>
							<span class="truncate">{it.name}</span>
						</button>
					{/if}
				</div>
				{#if it.kind === 'folder' && (ws.open.includes(it.id) || match)}
					<Tree items={it.items} {ws} depth={depth + 1} {match} {onselect} />
				{/if}
			</li>
		{/if}
	{/each}
</ul>
