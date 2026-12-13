<script lang="ts">
	/**
	 * 민감정보 자동 가리기: OCR 로 글자를 읽고 민감정보 규칙으로 찾아, 찾은 사각형을 페이지에 넘긴다.
	 * 가리기 객체는 페이지가 만든다 (객체 번호·되돌리기 기록을 한 곳에서 다루도록).
	 */
	import { onMount } from 'svelte';
	import { OcrEngine, OCR_TOTAL, ocrModelsCached, type Progress } from '#lib/ocr-engine.js';
	import { findInImage, type ImageHit, type CoverStyle } from '#lib/image-redact.js';
	import { KINDS, defaultKinds, type Kind } from '#lib/redact.js';

	type Props = {
		/** 바뀌면(새 이미지) 지난 결과를 지운다 */
		image: ImageBitmap | null;
		/** 읽을 그림과, 읽는 동안 이미지가 바뀌었는지 알아볼 표식 (자르기·회전 등) */
		source: () => { canvas: HTMLCanvasElement; stamp: unknown[] } | null;
		/** 찾은 것마다 만든(또는 이미 덮여 있던) 객체 번호 */
		onapply: (hits: ImageHit[], cover: CoverStyle) => number[][];
		onselect: (ids: number[]) => void;
	};
	let { image, source, onapply, onselect }: Props = $props();

	const ocr = new OcrEngine();
	const AR_KINDS = KINDS.filter((k) => k.kind !== 'custom');
	let kinds = $state<Kind[]>([...defaultKinds()].filter((k) => k !== 'custom'));
	let custom = $state('');
	let cover = $state<CoverStyle>('redact');
	let phase = $state<'idle' | 'download' | 'prepare' | 'run'>('idle');
	let progress = $state<Progress>({ loaded: 0, total: 0 });
	let runProgress = $state({ done: 0, total: 0 });
	let error = $state('');
	let cached = $state(false);
	let abort: AbortController | null = null;
	let found = $state.raw<{ label: string; value: string; ids: number[] }[] | null>(null);
	let lines = $state(0);

	onMount(() => {
		ocrModelsCached().then((v) => (cached = v));
		return () => ocr.dispose();
	});
	$effect(() => {
		void image;
		found = null;
		error = '';
	});

	const MB = (n: number) => `${(n / 1048576).toFixed(1)}MB`;
	const short = (v: string) => (v.length > 28 ? v.slice(0, 26) + '…' : v).replace(/\s+/g, ' ');
	const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);

	async function run() {
		const src = source();
		if (!src || phase !== 'idle') return;
		error = '';
		try {
			abort = new AbortController();
			await ocr.prepare({ phase: (p) => (phase = p), progress: (p) => (progress = p), warn: (m) => (error = m) }, abort.signal);
			cached = true;
			phase = 'run';
			runProgress = { done: 0, total: 0 };
			const { width: w, height: h } = src.canvas;
			const r = await ocr.run(await createImageBitmap(src.canvas), false, (done, total) => (runProgress = { done, total }));
			const now = source();
			if (!now || !same(now.stamp, src.stamp)) throw new Error('찾는 동안 이미지를 자르거나 돌려서 결과를 버렸습니다. 다시 눌러 주세요.');
			lines = r.lines.length;
			const words = custom.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
			const want = new Set<Kind>([...kinds, ...(words.length ? (['custom'] as Kind[]) : [])]);
			const hits = findInImage(r.pieces, { kinds: want, custom: words }, w, h);
			const ids = onapply(hits, cover);
			found = hits.map((hit, i) => ({ label: hit.label, value: hit.value, ids: ids[i] }));
		} catch (e) {
			error = (e as Error)?.name === 'AbortError' ? '다운로드를 취소했습니다.' : (e as Error).message;
		} finally {
			phase = 'idle';
			abort = null;
		}
	}
</script>

<section class="panel mb-0" aria-labelledby="ar-h" id="auto-redact">
	<div class="card-body gap-2 p-4">
		<h2 id="ar-h" class="text-sm font-semibold">민감정보 자동 가리기</h2>
		<p class="text-base-content/70 text-xs">글자를 읽어 이메일·전화·주민번호·카드번호·IP·토큰·키·비밀번호 값을 찾아 가립니다. 브라우저 안에서만 처리합니다.</p>
		<details class="text-xs">
			<summary class="cursor-pointer">찾을 항목 · 가리는 방식</summary>
			<div class="mt-2 grid grid-cols-1 gap-1">
				{#each AR_KINDS as k (k.kind)}
					<label class="flex items-center gap-1" title={k.hint}>
						<input type="checkbox" class="checkbox checkbox-xs" checked={kinds.includes(k.kind)} onchange={(e) => (kinds = e.currentTarget.checked ? [...kinds, k.kind] : kinds.filter((x) => x !== k.kind))} />
						{k.label}
					</label>
				{/each}
			</div>
			<label class="mt-2 block">직접 넣은 말 (쉼표로 구분: 회사·서버·사람 이름 등)
				<input class="input input-xs mt-1 w-full" bind:value={custom} placeholder="예: 우리회사, prod-db-01" />
			</label>
			<div class="join mt-2 w-full" role="group" aria-label="가리는 방식">
				{#each [['redact', '가리기'], ['mosaic', '모자이크'], ['blur', '블러']] as [v, l] (v)}
					<button class="btn btn-xs join-item flex-1 {cover === v ? 'btn-neutral' : ''}" aria-pressed={cover === v} onclick={() => (cover = v as CoverStyle)}>{l}</button>
				{/each}
			</div>
		</details>
		{#if phase === 'download'}
			<div class="flex items-center gap-2 text-xs" aria-live="polite">
				<progress class="progress progress-primary flex-1" value={progress.loaded} max={progress.total}></progress>
				<span>{MB(progress.loaded)} / {MB(progress.total)}</span>
				<button class="btn btn-xs btn-ghost" onclick={() => abort?.abort()}>취소</button>
			</div>
		{:else if phase !== 'idle'}
			<p class="text-xs" aria-live="polite">{phase === 'prepare' ? '모델 준비 중…' : runProgress.total ? `글자 읽는 중… ${runProgress.done} / ${runProgress.total}` : '글자 영역 찾는 중…'}</p>
		{:else}
			<button class="btn btn-sm" id="auto-redact-run" onclick={run}>{cached ? '찾아서 가리기' : `모델 받고 찾기 (${MB(OCR_TOTAL)}, 처음 한 번)`}</button>
		{/if}
		{#if error}<p role="alert" class="text-error text-xs">{error}</p>{/if}
		{#if found}
			{#if found.length}
				<p class="text-xs" id="auto-redact-summary">{found.length}개를 찾아 가렸습니다. 빠진 곳이 없는지 꼭 확인하세요.</p>
				<ul class="max-h-40 overflow-auto text-xs">
					{#each found as f, i (i)}
						<li>
							<button class="hover:bg-base-200 w-full truncate rounded px-1 py-0.5 text-left" onclick={() => onselect(f.ids)} title="이 객체 선택">
								<span class="badge badge-ghost badge-xs mr-1">{f.label}</span><span class="font-mono">{short(f.value)}</span>
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-xs" id="auto-redact-summary">찾은 민감정보가 없습니다 (읽은 글자 {lines}줄). 글자가 작거나 흐리면 못 읽을 수 있습니다.</p>
			{/if}
		{/if}
	</div>
</section>
