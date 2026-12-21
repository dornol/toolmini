<script lang="ts">
	import { foldRows, type Row, type Cell, type Block } from './diff.js';

	let { rows, mode = 'split' }: { rows: Row[]; mode?: 'split' | 'unified' } = $props();

	let expanded = $state<Set<number>>(new Set());
	let blocks = $derived<Block[]>(foldRows(rows));
	// 줄이 아주 많으면 브라우저가 표를 그리는 데만 몇 초씩 걸리므로 (2만 줄이면 2~10초) 앞부분만 그리고 더 보기
	const STEP = 3000;
	let limit = $state(STEP);
	let shown = $derived.by(() => {
		const out: { block: Block; bi: number; rows: Row[] }[] = [];
		let n = 0;
		for (let bi = 0; bi < blocks.length && n < limit; bi++) {
			const b = blocks[bi];
			if (b.kind === 'fold' && !expanded.has(bi)) (out.push({ block: b, bi, rows: [] }), n++);
			else {
				const rs = b.rows.slice(0, limit - n);
				out.push({ block: b, bi, rows: rs });
				n += rs.length;
			}
		}
		return out;
	});
	let hidden = $derived.by(() => {
		let total = 0;
		blocks.forEach((b, bi) => (total += b.kind === 'fold' && !expanded.has(bi) ? 1 : b.rows.length));
		return Math.max(0, total - limit);
	});

	$effect(() => {
		void rows;
		expanded = new Set();
		limit = STEP;
	});

	const bg = {
		del: 'bg-error/10',
		add: 'bg-success/10',
		mod: '',
		same: ''
	};
</script>

{#snippet cellText(c: Cell, side: 'left' | 'right')}
	{#if c?.parts}{#each c.parts as p, i (i)}{#if p.changed}<span class="rounded-sm {side === 'left' ? 'bg-error/30' : 'bg-success/30'}">{p.value}</span>{:else}{p.value}{/if}{/each}{:else}{c?.text ?? ''}{/if}
{/snippet}

<div class="diff-view border-base-300 rounded-box overflow-x-auto border font-mono text-xs leading-5">
	<table class="w-full border-collapse">
		<tbody>
			{#each shown as { block, bi, rows: blockRows } (bi)}
				{#if block.kind === 'fold' && !expanded.has(bi)}
					<tr>
						<td colspan={mode === 'split' ? 4 : 3} class="bg-base-200 text-base-content/70 py-1 text-center">
							<button class="btn btn-ghost btn-xs" onclick={() => (expanded = new Set([...expanded, bi]))}>⋯ 변경 없는 {block.count}줄 펼치기</button>
						</td>
					</tr>
				{:else}
					{#each blockRows as r, ri (ri)}
						{#if mode === 'split'}
							<tr class="row-{r.type}">
								<td class="text-base-content/70 bg-base-200/50 w-px px-2 text-right select-none">{r.left?.no ?? ''}</td>
								<td class="border-base-300 w-1/2 border-r px-2 whitespace-pre-wrap break-all {r.left ? (r.type === 'del' || r.type === 'mod' ? 'bg-error/10' : '') : 'bg-base-200/60'}">{@render cellText(r.left, 'left')}</td>
								<td class="text-base-content/70 bg-base-200/50 w-px px-2 text-right select-none">{r.right?.no ?? ''}</td>
								<td class="w-1/2 px-2 whitespace-pre-wrap break-all {r.right ? (r.type === 'add' || r.type === 'mod' ? 'bg-success/10' : '') : 'bg-base-200/60'}">{@render cellText(r.right, 'right')}</td>
							</tr>
						{:else if r.type === 'mod'}
							<tr class="bg-error/10">
								<td class="text-base-content/70 w-px px-2 text-right select-none">{r.left?.no}</td>
								<td class="text-base-content/70 w-px px-2 text-right select-none"></td>
								<td class="px-2 whitespace-pre-wrap break-all"><span class="text-error select-none">{'- '}</span>{@render cellText(r.left, 'left')}</td>
							</tr>
							<tr class="bg-success/10">
								<td class="text-base-content/70 w-px px-2 text-right select-none"></td>
								<td class="text-base-content/70 w-px px-2 text-right select-none">{r.right?.no}</td>
								<td class="px-2 whitespace-pre-wrap break-all"><span class="text-success select-none">{'+ '}</span>{@render cellText(r.right, 'right')}</td>
							</tr>
						{:else}
							<tr class={bg[r.type]}>
								<td class="text-base-content/70 w-px px-2 text-right select-none">{r.left?.no ?? ''}</td>
								<td class="text-base-content/70 w-px px-2 text-right select-none">{r.right?.no ?? ''}</td>
								<!-- pre-wrap 셀이므로 태그 사이에 공백/줄바꿈을 두지 않는다 -->
								<td class="px-2 whitespace-pre-wrap break-all"><span class="select-none {r.type === 'del' ? 'text-error' : r.type === 'add' ? 'text-success' : 'text-base-content/60'}">{r.type === 'del' ? '- ' : r.type === 'add' ? '+ ' : '  '}</span>{(r.left ?? r.right)?.text}</td>
							</tr>
						{/if}
					{/each}
				{/if}
			{/each}
		</tbody>
	</table>
	{#if hidden}
		<div class="bg-base-200 flex items-center justify-center gap-2 py-2">
			<span class="text-base-content/70">아직 그리지 않은 줄 {hidden.toLocaleString()}개</span>
			<button class="btn btn-xs" onclick={() => (limit += STEP * 3)}>{Math.min(hidden, STEP * 3).toLocaleString()}줄 더 보기</button>
			{#if hidden > STEP * 3}<button class="btn btn-xs btn-ghost" onclick={() => (limit = Infinity)}>모두 (느릴 수 있음)</button>{/if}
		</div>
	{/if}
</div>
