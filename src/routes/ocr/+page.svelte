<script lang="ts">
	import { onMount } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import { getModel, putModel, deleteModel, listModels, download, type Progress } from '#lib/model-cache.js';
	import type { OcrReq, OcrRes, OcrLine } from './ocr.worker';

	// PaddleOCR PP-OCRv5 mobile (Apache-2.0). 커밋을 고정하고 SHA-256 으로 확인한다
	const MODELS = [
		{ id: 'ocr-det-ppocrv5-mobile', label: '글자 영역 찾기 (PP-OCRv5 mobile det)', url: 'https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/inference.onnx', sha256: 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d', size: 4826518 },
		{ id: 'ocr-rec-korean-ppocrv5-mobile', label: '한국어·영어 인식 (korean PP-OCRv5 mobile rec)', url: 'https://huggingface.co/PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx/resolve/5c6f574b8e2230adf4287b33e736d71b9fabd28e/inference.onnx', sha256: '92f0b7785e64fc9090106a241cf4c1eb97472824558272751b88a2a4476d3a08', size: 13418787 }
	];
	const TOTAL = MODELS.reduce((a, m) => a + m.size, 0);

	let cached = $state<string[]>([]);
	let source = $state<ImageBitmap | null>(null);
	let sourceUrl = $state('');
	let phase = $state<'idle' | 'download' | 'prepare' | 'run'>('idle');
	let progress = $state<Progress>({ loaded: 0, total: 0 });
	let runProgress = $state({ done: 0, total: 0 });
	let error = $state('');
	let ready = $state(false);
	let keepIndent = $state(false);
	let showBoxes = $state(true);
	let result = $state<{ text: string; lines: OcrLine[]; detMs: number; recMs: number } | null>(null);
	let text = $state('');
	let hover = $state<number | null>(null);
	let abort: AbortController | null = null;
	let worker: Worker | null = null;

	const allCached = $derived(MODELS.every((m) => cached.includes(m.id)));
	const refresh = async () => (cached = await listModels().catch(() => []));
	const fmtMB = (n: number) => `${(n / 1048576).toFixed(1)}MB`;

	onMount(() => {
		refresh();
		const onPaste = (e: ClipboardEvent) => {
			const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
			if (f) {
				e.preventDefault();
				load(f);
			}
		};
		window.addEventListener('paste', onPaste);
		return () => {
			window.removeEventListener('paste', onPaste);
			worker?.terminate();
		};
	});

	async function load(file: Blob) {
		error = '';
		result = null;
		try {
			source = await createImageBitmap(file);
		} catch {
			error = '이미지를 읽지 못했습니다 (PNG·JPEG·WebP·GIF·BMP)';
			return;
		}
		if (sourceUrl) URL.revokeObjectURL(sourceUrl);
		sourceUrl = URL.createObjectURL(file);
		if (allCached || ready) run();
	}

	function call(req: OcrReq, transfer: Transferable[] = []): Promise<OcrRes> {
		if (!worker) worker = new Worker(new URL('./ocr.worker.ts', import.meta.url), { type: 'module' });
		return new Promise((res, rej) => {
			worker!.onmessage = (e: MessageEvent<OcrRes>) => {
				const d = e.data;
				if (d.type === 'progress') runProgress = { done: d.done, total: d.total };
				else if (d.type === 'error') rej(new Error(d.message));
				else res(d);
			};
			worker!.onerror = (e) => rej(new Error(e.message || '워커 오류'));
			worker!.postMessage(req, transfer);
		});
	}

	async function prepare() {
		if (ready) return;
		const bufs: ArrayBuffer[] = [];
		let done = 0;
		for (const m of MODELS) {
			let data = await getModel(m.id).catch(() => undefined);
			if (!data) {
				phase = 'download';
				abort = new AbortController();
				data = await download(m.url, m.sha256, m.size, (p) => (progress = { loaded: done + p.loaded, total: TOTAL }), abort.signal);
				await putModel(m.id, data).catch(() => (error = '모델을 저장하지 못했습니다 (저장 공간 부족 등). 다음에 다시 받아야 합니다.'));
			}
			done += m.size;
			bufs.push(data);
		}
		await refresh();
		phase = 'prepare';
		const { KOREAN_DICT } = await import('#lib/ocr-dict-ko.js');
		await call({ type: 'load', det: bufs[0], rec: bufs[1], dict: KOREAN_DICT }, bufs);
		ready = true;
	}

	async function run() {
		if (!source || phase !== 'idle') return;
		error = '';
		try {
			await prepare();
			phase = 'run';
			runProgress = { done: 0, total: 0 };
			const bmp = await createImageBitmap(source);
			const r = await call({ type: 'run', image: bmp, keepIndent }, [bmp]);
			if (r.type !== 'result') throw new Error('예상하지 못한 응답');
			result = r;
			text = r.text;
		} catch (e) {
			error = (e as Error)?.name === 'AbortError' ? '다운로드를 취소했습니다.' : (e as Error).message;
		} finally {
			phase = 'idle';
			abort = null;
		}
	}

	async function removeModels() {
		for (const m of MODELS) await deleteModel(m.id).catch(() => {});
		await refresh();
	}

	// 줄 들여쓰기를 바꾸면 다시
	let lastIndent = false;
	$effect(() => {
		if (keepIndent !== lastIndent) {
			lastIndent = keepIndent;
			if (result) run();
		}
	});

	const avgScore = $derived(result && result.lines.length ? result.lines.reduce((a, l) => a + l.score, 0) / result.lines.length : 0);
</script>

<h1 class="page-title">이미지 글자 인식 (OCR)</h1>
<p class="page-lead">
	스크린샷·사진 속 한국어·영어 글자를 텍스트로 꺼냅니다. 오류 화면·로그·코드 캡처를 붙여 넣으면(⌘V) 바로 읽습니다. 인식은 브라우저 안에서 하고 이미지는 밖으로 나가지 않습니다 (처음 한 번 모델 {fmtMB(TOTAL)} 를 Hugging Face 에서 받아 저장).
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<h2 id="in-h" class="font-semibold">이미지</h2>
		<DropZone onfiles={(f) => load(f[0])} accept="image/*" label="이미지를 끌어다 놓거나 클릭해서 선택 · 또는 ⌘V / Ctrl+V 로 붙여넣기" />
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={keepIndent} /> 들여쓰기·간격 유지 (코드·로그)</label>
			<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={showBoxes} /> 찾은 영역 표시</label>
			<div class="ml-auto flex items-center gap-2 text-sm">
				{#if allCached}
					<span class="badge badge-success badge-soft badge-sm">모델 저장됨</span>
					<button class="btn btn-xs btn-ghost border-base-300" onclick={removeModels}>모델 지우기</button>
				{:else}
					<span class="text-base-content/70">모델 {fmtMB(TOTAL)} (처음 한 번)</span>
				{/if}
			</div>
		</div>
		{#if source && !result && phase === 'idle' && !allCached && !ready}
			<div><button class="btn btn-primary btn-sm" onclick={run}>모델 받고 글자 읽기 ({fmtMB(TOTAL)})</button></div>
		{/if}
		{#if phase === 'download'}
			<div id="download-progress" class="flex items-center gap-2 text-sm">
				<progress class="progress progress-primary w-64" value={progress.loaded} max={progress.total}></progress>
				<span aria-live="polite">모델 받는 중 {fmtMB(progress.loaded)} / {fmtMB(progress.total)}</span>
				<button class="btn btn-xs btn-ghost" onclick={() => abort?.abort()}>취소</button>
			</div>
		{:else if phase === 'prepare'}
			<p class="text-sm" aria-live="polite">모델 준비 중…</p>
		{:else if phase === 'run'}
			<p class="text-sm" aria-live="polite">읽는 중… {runProgress.total ? `${runProgress.done} / ${runProgress.total} 줄` : '글자 영역 찾는 중'}</p>
		{/if}
		{#if error}<div role="alert" class="alert alert-error alert-soft text-sm">{error}</div>{/if}
	</div>
</section>

{#if source}
	<div class="grid gap-4 xl:grid-cols-2">
		<section class="panel" aria-labelledby="img-h">
			<div class="card-body gap-2">
				<h2 id="img-h" class="font-semibold">원본 <span class="text-base-content/60 text-sm font-normal">{source.width}×{source.height}</span></h2>
				<div class="relative">
					<img src={sourceUrl} alt="글자를 읽을 이미지" class="block h-auto w-full" />
					{#if result && showBoxes}
						<svg class="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 {source.width} {source.height}" preserveAspectRatio="none" aria-hidden="true">
							{#each result.lines as l, i (i)}
								<polygon points={l.quad.map((p) => `${p.x},${p.y}`).join(' ')} class="ocr-box" class:hot={hover === i} />
							{/each}
						</svg>
					{/if}
				</div>
			</div>
		</section>

		<section class="panel" aria-labelledby="out-h">
			<div class="card-body gap-2">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="out-h" class="font-semibold">읽은 글자</h2>
					{#if result}
						<span class="text-base-content/70 text-xs">{result.lines.length}줄 · 영역 찾기 {Math.round(result.detMs)}ms · 인식 {Math.round(result.recMs)}ms · 평균 확신도 {Math.round(avgScore * 100)}%</span>
						<div class="ml-auto"><CopyButton text={text} /></div>
					{/if}
				</div>
				{#if result}
					<textarea id="ocr-text" class="textarea h-64 w-full font-mono text-sm" bind:value={text} spellcheck="false" aria-label="읽은 글자 (고칠 수 있음)"></textarea>
					<details class="text-sm">
						<summary class="cursor-pointer">줄별 확신도</summary>
						<ol class="mt-1 flex flex-col gap-0.5">
							{#each result.lines as l, i (i)}
								<li onmouseenter={() => (hover = i)} onmouseleave={() => (hover = null)} class="flex gap-2 rounded px-1 {l.score < 0.8 ? 'text-warning' : ''}">
									<span class="text-base-content/60 w-10 shrink-0 text-right text-xs tabular-nums">{Math.round(l.score * 100)}%</span>
									<span class="font-mono text-xs break-all whitespace-pre-wrap">{l.text}</span>
								</li>
							{/each}
						</ol>
					</details>
				{:else if phase === 'idle' && (allCached || ready)}
					<p class="text-base-content/70 text-sm">이미지를 넣으면 바로 읽습니다.</p>
				{/if}
			</div>
		</section>
	</div>
{/if}

<style>
	.ocr-box {
		fill: color-mix(in oklab, var(--color-primary) 12%, transparent);
		stroke: var(--color-primary);
		stroke-width: 1.5;
		vector-effect: non-scaling-stroke;
	}
	.ocr-box.hot {
		fill: color-mix(in oklab, var(--color-warning) 35%, transparent);
		stroke: var(--color-warning);
	}
</style>
