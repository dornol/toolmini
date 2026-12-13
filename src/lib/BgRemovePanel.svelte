<script lang="ts" module>
	/** 비교용 원본 레이어를 그리는 action */
	export function drawSource(node: HTMLCanvasElement, img: ImageBitmap) {
		const draw = (i: ImageBitmap) => {
			node.width = i.width;
			node.height = i.height;
			node.getContext('2d')!.drawImage(i, 0, 0);
		};
		draw(img);
		return { update: draw };
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import DropZone from '#lib/DropZone.svelte';
	import { formatBytes } from '#lib/utils.js';
	import { getModel, putModel, deleteModel, listModels, download, type Progress } from '#lib/model-cache.js';
	import type { WorkerReq, WorkerRes } from './bg.worker';

	type Prep = { kind: 'fixed'; size: number; normalize: false } | { kind: 'shortest'; edge: number; div: number; normalize: true };
	type Model = { id: string; name: string; desc: string; size: number; sha256: string; url: string; source: string; license: string; prep: Prep; speed: string };
	// 리비전을 고정하고 SHA-256으로 검증한다 — 저장소가 바뀌어도 같은 파일만 받는다
	const MODELS: Model[] = [
		{
			id: 'ormbg-q-034e2d8',
			name: '범용',
			desc: '상품·사물·동물·인물 등 대부분의 사진',
			size: 44315205,
			sha256: 'ffbcae62a7b675d616e64cb392ee028786c4cf74f83596590fba13733ef00171',
			url: 'https://huggingface.co/onnx-community/ormbg-ONNX/resolve/034e2d884afbab897e10e78fc5bb566b29533fd6/onnx/model_quantized.onnx',
			source: 'https://huggingface.co/onnx-community/ormbg-ONNX',
			license: 'ORMBG · Apache-2.0',
			prep: { kind: 'fixed', size: 1024, normalize: false },
			speed: '한 장에 수 초'
		},
		{
			id: 'modnet-q-fa2fa54',
			name: '인물 전용',
			desc: '사람이 주인공인 사진 (머리카락 경계가 부드러움)',
			size: 6632188,
			sha256: '92e49898c3e05a6d7a944fc67a8cb87c4aad754ffb6ebd949528c7d1105fee3a',
			url: 'https://huggingface.co/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model_quantized.onnx',
			source: 'https://huggingface.co/Xenova/modnet',
			license: 'MODNet · Apache-2.0',
			prep: { kind: 'shortest', edge: 512, div: 32, normalize: true },
			speed: '1초 안팎'
		}
	];

	/** 이미지 편집 페이지의 탭. active 가 아니면 붙여넣기를 받지 않는다. onedit: 결과를 편집 탭에서 열기 */
	let { active = true, onedit }: { active?: boolean; onedit?: (blob: Blob, name: string) => void } = $props();

	let modelId = $state(MODELS[0].id);
	let model = $derived(MODELS.find((m) => m.id === modelId)!);
	let cached = $state<Set<string>>(new Set());
	let storageError = $state('');

	let source = $state.raw<ImageBitmap | null>(null);
	let fileName = $state('image');
	let mask = $state.raw<{ data: Float32Array; w: number; h: number } | null>(null);
	let maskFor = $state(''); // 어떤 모델로 만든 마스크인지

	type Phase = 'idle' | 'download' | 'prepare' | 'infer';
	let phase = $state<Phase>('idle');
	let progress = $state<Progress>({ loaded: 0, total: 0 });
	let error = $state('');
	let elapsed = $state(0);
	let lastMs = $state(0);
	let abort: AbortController | null = null;

	let sharpness = $state(1);
	let bgMode = $state<'transparent' | 'color'>('transparent');
	let bgColor = $state('#ffffff');
	let compare = $state(100);

	let worker: Worker | null = null;
	let workerKey = '';

	onMount(() => {
		refreshCache();
		const onPaste = (e: ClipboardEvent) => {
			if (!active) return;
			const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
			if (f) {
				e.preventDefault();
				load(f, 'pasted');
			}
		};
		window.addEventListener('paste', onPaste);
		return () => {
			window.removeEventListener('paste', onPaste);
			worker?.terminate();
			abort?.abort();
		};
	});

	async function refreshCache() {
		try {
			cached = new Set(await listModels());
		} catch {
			storageError = '브라우저 저장소(IndexedDB)를 쓸 수 없어 모델을 매번 다시 받아야 합니다 (시크릿 모드 등).';
		}
	}

	/** 편집 탭에서 보낸 이미지도 이걸로 받는다 */
	export async function load(file: Blob, name: string) {
		error = '';
		try {
			source = await createImageBitmap(file);
		} catch {
			const url = URL.createObjectURL(file);
			const img = new Image();
			img.src = url;
			await img.decode();
			source = await createImageBitmap(img);
			URL.revokeObjectURL(url);
		}
		fileName = name.replace(/\.[^.]+$/, '') || 'image';
		mask = null;
		maskFor = '';
	}

	function call(req: WorkerReq, transfer: Transferable[] = []): Promise<WorkerRes> {
		if (!worker) worker = new Worker(new URL('./bg.worker.ts', import.meta.url), { type: 'module' });
		return new Promise((res, rej) => {
			worker!.onmessage = (e: MessageEvent<WorkerRes>) => (e.data.type === 'error' ? rej(new Error(e.data.message)) : res(e.data));
			worker!.onerror = (e) => rej(new Error(e.message || '워커 오류'));
			worker!.postMessage(req, transfer);
		});
	}

	/** 버튼 하나로: (필요하면) 모델 다운로드 → 준비 → 추론 */
	async function run() {
		if (!source) return;
		error = '';
		const m = model;
		const timer = setInterval(() => (elapsed += 0.1), 100);
		elapsed = 0;
		try {
			if (workerKey !== m.id) {
				let data = await getModel(m.id).catch(() => undefined);
				if (!data) {
					phase = 'download';
					progress = { loaded: 0, total: m.size };
					abort = new AbortController();
					data = await download(m.url, m.sha256, m.size, (p) => (progress = p), abort.signal);
					abort = null;
					try {
						await putModel(m.id, data);
					} catch {
						storageError = '모델을 저장하지 못했습니다 (저장 공간 부족 등). 다음에 다시 받아야 합니다.';
					}
					await refreshCache();
				}
				phase = 'prepare';
				await call({ type: 'load', key: m.id, model: data }, [data]);
				workerKey = m.id;
			}
			phase = 'infer';
			elapsed = 0;
			const { input, dims } = preprocess(source, m.prep);
			const r = await call({ type: 'run', key: m.id, input, dims }, [input.buffer]);
			if (r.type !== 'result') throw new Error('예상하지 못한 응답');
			mask = { data: r.mask, w: r.dims[3], h: r.dims[2] };
			maskFor = m.id;
			lastMs = r.ms;
			compare = 100;
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			error = (e as Error)?.name === 'AbortError' ? '다운로드를 취소했습니다.' : msg;
		} finally {
			clearInterval(timer);
			phase = 'idle';
			abort = null;
		}
	}

	function preprocess(img: ImageBitmap, p: Prep) {
		let w: number;
		let h: number;
		if (p.kind === 'fixed') w = h = p.size;
		else {
			const s = p.edge / Math.min(img.width, img.height);
			const cap = Math.min(1, 1536 / (Math.max(img.width, img.height) * s));
			w = Math.max(p.div, Math.round((img.width * s * cap) / p.div) * p.div);
			h = Math.max(p.div, Math.round((img.height * s * cap) / p.div) * p.div);
		}
		const c = new OffscreenCanvas(w, h);
		const ctx = c.getContext('2d')!;
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(img, 0, 0, w, h);
		const px = ctx.getImageData(0, 0, w, h).data;
		const n = w * h;
		const input = new Float32Array(3 * n);
		for (let i = 0; i < n; i++) {
			for (let ch = 0; ch < 3; ch++) {
				const v = px[i * 4 + ch] / 255;
				input[ch * n + i] = p.normalize ? (v - 0.5) / 0.5 : v;
			}
		}
		return { input, dims: [1, 3, h, w] };
	}

	// ── 합성 ──
	let cutout = $derived.by(() => {
		if (!source || !mask) return null;
		const mc = new OffscreenCanvas(mask.w, mask.h);
		const mctx = mc.getContext('2d')!;
		const id = mctx.createImageData(mask.w, mask.h);
		const k = sharpness;
		for (let i = 0; i < mask.data.length; i++) {
			const a = k === 1 ? mask.data[i] : (mask.data[i] - 0.5) * k + 0.5;
			id.data[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, a)) * 255);
		}
		mctx.putImageData(id, 0, 0);
		const out = document.createElement('canvas');
		out.width = source.width;
		out.height = source.height;
		const ctx = out.getContext('2d')!;
		ctx.drawImage(source, 0, 0);
		ctx.globalCompositeOperation = 'destination-in';
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(mc, 0, 0, source.width, source.height);
		return out;
	});

	function composed(fill: string | null) {
		const c = document.createElement('canvas');
		c.width = cutout!.width;
		c.height = cutout!.height;
		const ctx = c.getContext('2d')!;
		if (fill) {
			ctx.fillStyle = fill;
			ctx.fillRect(0, 0, c.width, c.height);
		}
		ctx.drawImage(cutout!, 0, 0);
		return c;
	}

	let viewResult = $state<HTMLCanvasElement>();
	let viewSource = $state<HTMLCanvasElement>();
	$effect(() => {
		if (!viewResult || !cutout) return;
		viewResult.width = cutout.width;
		viewResult.height = cutout.height;
		const ctx = viewResult.getContext('2d')!;
		ctx.clearRect(0, 0, cutout.width, cutout.height);
		if (bgMode === 'color') {
			ctx.fillStyle = bgColor;
			ctx.fillRect(0, 0, cutout.width, cutout.height);
		}
		ctx.drawImage(cutout, 0, 0);
	});
	$effect(() => {
		if (!viewSource || !source) return;
		viewSource.width = source.width;
		viewSource.height = source.height;
		viewSource.getContext('2d')!.drawImage(source, 0, 0);
	});

	function toEditor() {
		if (!cutout || !onedit) return;
		composed(bgMode === 'color' ? bgColor : null).toBlob((b) => b && onedit(b, `${fileName}-nobg.png`), 'image/png');
	}

	function save(type: 'image/png' | 'image/jpeg') {
		if (!cutout) return;
		const c = composed(type === 'image/jpeg' || bgMode === 'color' ? bgColor : null);
		c.toBlob(
			(b) => {
				if (!b) return;
				const a = document.createElement('a');
				a.href = URL.createObjectURL(b);
				a.download = `${fileName}-nobg.${type === 'image/png' ? 'png' : 'jpg'}`;
				a.click();
				setTimeout(() => URL.revokeObjectURL(a.href), 1000);
			},
			type,
			0.92
		);
	}

	async function removeCached(id: string) {
		await deleteModel(id);
		if (workerKey === id) {
			worker?.terminate();
			worker = null;
			workerKey = '';
		}
		await refreshCache();
	}

	let busy = $derived(phase !== 'idle');
	let needsDownload = $derived(!cached.has(model.id) && workerKey !== model.id);
	let stale = $derived(!!mask && maskFor !== model.id);
</script>


<section class="panel rounded-tl-none">
	<div class="card-body gap-3">
		<p class="text-base-content/70 text-sm">AI 모델로 사진의 배경을 지웁니다. 모델은 처음 한 번만 받아 브라우저에 저장하고, 이미지는 외부로 전송되지 않습니다.</p>
		<div class="grid gap-3 md:grid-cols-2">
			{#each MODELS as m (m.id)}
				<label class="border-base-300 rounded-box has-[:checked]:border-primary has-[:checked]:bg-primary/5 flex cursor-pointer gap-3 border p-3" data-model={m.id}>
					<input type="radio" class="radio radio-sm radio-primary mt-1" name="model" value={m.id} bind:group={modelId} disabled={busy} />
					<div class="min-w-0 flex-1">
						<div class="flex flex-wrap items-center gap-2">
							<span class="font-semibold">{m.name}</span>
							<span class="badge badge-ghost badge-sm">{formatBytes(m.size)}</span>
							{#if cached.has(m.id)}
								<span class="badge badge-success badge-soft badge-sm model-cached">저장됨</span>
							{/if}
						</div>
						<p class="text-base-content/70 text-sm">{m.desc} · {m.speed}</p>
						<p class="text-base-content/70 text-xs">
							<a class="link" href={m.source} target="_blank" rel="noopener noreferrer">{m.license}</a>
							{#if cached.has(m.id)}
								· <button class="link" onclick={(e) => (e.preventDefault(), removeCached(m.id))} disabled={busy}>저장된 모델 삭제</button>
							{/if}
						</p>
					</div>
				</label>
			{/each}
		</div>
		{#if storageError}<div role="alert" class="alert alert-warning alert-soft text-sm">{storageError}</div>{/if}

		{#if !source}
			<DropZone onfiles={(f) => load(f[0], f[0].name)} accept="image/*" label="사진을 끌어다 놓거나 클릭해서 선택 · Ctrl/⌘+V로 붙여넣기" />
		{:else}
			<div class="flex flex-wrap items-center gap-3">
				<button id="run" class="btn btn-primary" onclick={run} disabled={busy}>
					{#if busy}<span class="loading loading-spinner loading-sm"></span>{/if}
					{needsDownload ? `모델 받고 배경 제거 (${formatBytes(model.size)})` : mask && !stale ? '다시 실행' : '배경 제거'}
				</button>
				<button class="btn btn-ghost btn-sm" onclick={() => ((source = null), (mask = null))} disabled={busy}>다른 사진</button>
				<span class="text-base-content/70 text-xs">{source.width}×{source.height}px</span>
				{#if lastMs && mask && phase === 'idle'}<span class="text-base-content/70 infer-time text-xs">처리 {(lastMs / 1000).toFixed(1)}초</span>{/if}
			</div>
			{#if phase === 'download'}
				<div class="space-y-1" id="download-progress">
					<progress class="progress progress-primary w-full" value={progress.loaded} max={progress.total}></progress>
					<div class="text-base-content/70 flex items-center gap-2 text-xs">
						<span>모델 받는 중 {formatBytes(progress.loaded)} / {formatBytes(progress.total)} ({Math.floor((progress.loaded / progress.total) * 100)}%)</span>
						<button class="btn btn-xs btn-ghost" onclick={() => abort?.abort()}>취소</button>
					</div>
				</div>
			{:else if phase === 'prepare'}
				<p class="text-base-content/70 text-sm">모델 준비 중…</p>
			{:else if phase === 'infer'}
				<p class="text-base-content/70 text-sm">배경 제거 중… {elapsed.toFixed(1)}초 (CPU에서 실행되어 사진·기기에 따라 몇 초 걸립니다)</p>
			{/if}
			{#if error}<div role="alert" class="alert alert-error alert-soft text-sm" id="bg-error">{error}</div>{/if}
			{#if stale}<p class="text-warning text-xs">다른 모델로 만든 결과입니다. "배경 제거"를 누르면 선택한 모델로 다시 만듭니다.</p>{/if}
		{/if}
	</div>
</section>

{#if source}
	<div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
		<div class="rounded-box flex items-center justify-center overflow-hidden bg-[repeating-conic-gradient(#d4d4d8_0_25%,#f4f4f5_0_50%)] bg-[length:20px_20px] p-3">
			<div class="relative inline-block max-w-full">
				<canvas bind:this={viewSource} class="block max-h-[70vh] max-w-full {mask ? 'invisible' : ''}"></canvas>
				{#if mask}
					<canvas id="result-canvas" bind:this={viewResult} class="absolute inset-0 h-full w-full"></canvas>
					<canvas class="pointer-events-none absolute inset-0 h-full w-full" style="clip-path: inset(0 0 0 {compare}%)" use:drawSource={source}></canvas>
				{/if}
			</div>
		</div>
		{#if mask}
			<div class="space-y-4">
				<section class="panel mb-0">
					<div class="card-body gap-3 p-4">
						<label class="text-xs">
							<span class="flex justify-between"><span>원본 비교</span><span class="text-base-content/70">← 결과 · 원본 →</span></span>
							<input type="range" min="0" max="100" class="range range-xs w-full" bind:value={compare} />
						</label>
						<label class="text-xs">
							<span class="flex justify-between"><span>경계 선명도</span><span class="font-mono">{sharpness.toFixed(1)}×</span></span>
							<input id="sharpness" type="range" min="1" max="8" step="0.5" class="range range-xs w-full" bind:value={sharpness} />
						</label>
						<div class="text-xs">
							<span>배경</span>
							<div class="mt-1 flex items-center gap-3">
								<label class="flex items-center gap-1"><input type="radio" class="radio radio-xs" value="transparent" bind:group={bgMode} /> 투명</label>
								<label class="flex items-center gap-1"><input type="radio" class="radio radio-xs" value="color" bind:group={bgMode} /> 단색</label>
								<input type="color" bind:value={bgColor} class="h-6 w-8" disabled={bgMode !== 'color'} />
							</div>
						</div>
						<button class="btn btn-primary btn-sm" onclick={() => save('image/png')}>PNG 저장{bgMode === 'transparent' ? ' (투명)' : ''}</button>
						<button class="btn btn-sm" onclick={() => save('image/jpeg')}>JPG 저장 (배경색 채움)</button>
						{#if onedit}<button class="btn btn-sm btn-ghost border-base-300" id="bg-to-edit" onclick={toEditor} title="자르기·글자·화살표를 넣거나 다른 형식으로 저장">편집 탭에서 열기</button>{/if}
					</div>
				</section>
				<p class="text-base-content/70 px-1 text-xs">머리카락·반투명 물체는 경계가 거칠 수 있습니다. 인물 사진은 "인물 전용" 모델이 더 자연스러운 경우가 많습니다.</p>
			</div>
		{/if}
	</div>
{/if}
