<script lang="ts">
	import { NO_ADJUST, type Adjust } from '#lib/image-ops.js';

	let { adjust = $bindable() }: { adjust: Adjust } = $props();
	const SLIDERS: [keyof Omit<Adjust, 'grayscale'>, string][] = [
		['brightness', '밝기'],
		['contrast', '대비'],
		['saturate', '채도']
	];
</script>

<section class="panel mb-0">
	<div class="card-body gap-2 p-4">
		<h2 class="text-sm font-semibold">보정</h2>
		{#each SLIDERS as [k, l] (k)}
			<label class="flex items-center gap-2 text-xs">
				<span class="w-8">{l}</span>
				<input type="range" min="0" max="200" class="range range-xs flex-1" bind:value={adjust[k]} />
				<span class="w-9 text-right font-mono">{adjust[k]}%</span>
			</label>
		{/each}
		<div class="flex items-center justify-between">
			<label class="flex items-center gap-1 text-xs"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={adjust.grayscale} /> 흑백</label>
			<button class="btn btn-xs btn-ghost" onclick={() => (adjust = { ...NO_ADJUST })}>초기화</button>
		</div>
	</div>
</section>
