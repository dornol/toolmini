<script lang="ts">
	// 붙여 넣기 칸 위의 「예시」·「지우기」: 예시는 diag-samples.ts 의 정답 자료를 누를 때 불러온다
	import { SAMPLES, type SampleKey } from './diag-samples.js';
	// label 이 없으면 (칸에 이미 제목이 있으면) 단추만
	let { text = $bindable(''), sample, label = '', for: forId }: { text?: string; sample: SampleKey; label?: string; for: string } = $props();
	let busy = $state(false);
	async function load() {
		busy = true;
		try {
			text = (await SAMPLES[sample]()).default;
		} finally {
			busy = false;
		}
	}
</script>

<div class="flex flex-wrap items-center gap-2">
	{#if label}<label class="text-sm font-semibold" for={forId}>{label}</label>{/if}
	<button class="btn btn-xs btn-ghost border-base-300 ml-auto sample-btn" disabled={busy} onclick={load}>예시</button>
	<button class="btn btn-xs btn-ghost border-base-300" disabled={!text} onclick={() => (text = '')}>지우기</button>
</div>
