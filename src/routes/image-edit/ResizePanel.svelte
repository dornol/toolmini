<script lang="ts">
	type Props = { W: number; H: number; onresize: (w: number, h: number) => void };
	let { W, H, onresize }: Props = $props();

	let w = $state(0);
	let h = $state(0);
	let keepRatio = $state(true);
	// 그림 크기가 바뀌면(자르기·회전·크기 바꾸기) 입력도 맞춘다
	$effect(() => {
		w = W;
		h = H;
	});
	function setW(v: number) {
		w = v;
		if (keepRatio && W) h = Math.max(1, Math.round((v * H) / W));
	}
	function setH(v: number) {
		h = v;
		if (keepRatio && H) w = Math.max(1, Math.round((v * W) / H));
	}
</script>

<section class="panel mb-0">
	<div class="card-body gap-2 p-4">
		<h2 class="text-sm font-semibold">크기</h2>
		<div class="flex items-center gap-1 text-xs">
			<input type="number" min="1" class="input input-xs w-20" value={w} oninput={(e) => setW(+e.currentTarget.value)} aria-label="너비" id="resize-w" />
			×
			<input type="number" min="1" class="input input-xs w-20" value={h} oninput={(e) => setH(+e.currentTarget.value)} aria-label="높이" id="resize-h" />
			px
		</div>
		<div class="flex flex-wrap gap-1">
			{#each [25, 50, 75] as pc (pc)}
				<button class="btn btn-xs btn-ghost border-base-300" onclick={() => setW(Math.round((W * pc) / 100))}>{pc}%</button>
			{/each}
			<label class="ml-auto flex items-center gap-1 text-xs"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={keepRatio} /> 비율 유지</label>
		</div>
		<button class="btn btn-xs" disabled={!w || !h || (w === W && h === H)} onclick={() => onresize(w, h)} id="resize-apply">크기 바꾸기</button>
	</div>
</section>
