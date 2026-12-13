<script lang="ts">
	import { onMount } from 'svelte';
	import DropZone from '#lib/DropZone.svelte';
	import { formatBytes } from '#lib/utils.js';

	/** 이 이미지를 편집 탭에서 열기 */
	let { onedit }: { onedit?: (file: File) => void } = $props();

	type Item = {
		id: number;
		file: File;
		src: string;
		w: number;
		h: number;
		out?: { url: string; size: number; name: string; w: number; h: number };
		error?: string;
		busy: boolean;
	};

	const FORMATS = [
		{ mime: 'image/png', ext: 'png', label: 'PNG' },
		{ mime: 'image/jpeg', ext: 'jpg', label: 'JPG' },
		{ mime: 'image/webp', ext: 'webp', label: 'WebP' },
		{ mime: 'image/avif', ext: 'avif', label: 'AVIF' }
	];

	let supported = $state<string[]>(['image/png', 'image/jpeg']);
	let items = $state<Item[]>([]);
	let format = $state('image/png');
	let quality = $state(0.9);
	let resize = $state<'none' | 'scale' | 'width' | 'height'>('none');
	let scale = $state(50);
	let target = $state(1024);
	let bg = $state('#ffffff');
	let nextId = 0;

	let fmt = $derived(FORMATS.find((f) => f.mime === format)!);
	let lossy = $derived(format !== 'image/png');

	onMount(() => {
		// 이 브라우저의 canvas가 인코딩할 수 있는 포맷만 노출
		const c = document.createElement('canvas');
		c.width = c.height = 1;
		supported = FORMATS.map((f) => f.mime).filter((m) => c.toDataURL(m).startsWith(`data:${m}`));
		return () => items.forEach(release);
	});

	function release(it: Item) {
		URL.revokeObjectURL(it.src);
		if (it.out) URL.revokeObjectURL(it.out.url);
	}

	function loadImage(src: string) {
		return new Promise<HTMLImageElement>((resolve, reject) => {
			const img = new Image();
			img.onload = () => resolve(img);
			img.onerror = () => reject(new Error('이 브라우저에서 디코딩할 수 없는 이미지입니다.'));
			img.src = src;
		});
	}

	async function onfiles(files: File[]) {
		for (const file of files) {
			const src = URL.createObjectURL(file);
			const item: Item = { id: nextId++, file, src, w: 0, h: 0, busy: false };
			items.push(item);
			const it = items[items.length - 1];
			try {
				const img = await loadImage(src);
				it.w = img.naturalWidth;
				it.h = img.naturalHeight;
			} catch (e) {
				it.error = (e as Error).message;
			}
		}
	}

	function targetSize(w: number, h: number) {
		if (!w || !h) return { w: target, h: target }; // 크기 정보 없는 SVG
		switch (resize) {
			case 'scale':
				return { w: Math.max(1, Math.round((w * scale) / 100)), h: Math.max(1, Math.round((h * scale) / 100)) };
			case 'width':
				return { w: target, h: Math.max(1, Math.round((h * target) / w)) };
			case 'height':
				return { w: Math.max(1, Math.round((w * target) / h)), h: target };
			default:
				return { w, h };
		}
	}

	async function convert(it: Item) {
		if (it.error && !it.w) return;
		it.busy = true;
		it.error = undefined;
		try {
			const img = await loadImage(it.src);
			const { w, h } = targetSize(img.naturalWidth, img.naturalHeight);
			const canvas = document.createElement('canvas');
			canvas.width = w;
			canvas.height = h;
			const ctx = canvas.getContext('2d')!;
			if (format === 'image/jpeg') {
				// JPG는 투명도가 없으므로 배경색으로 채움
				ctx.fillStyle = bg;
				ctx.fillRect(0, 0, w, h);
			}
			ctx.imageSmoothingQuality = 'high';
			ctx.drawImage(img, 0, 0, w, h);
			const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, format, quality));
			if (!blob) throw new Error('인코딩 실패');
			if (it.out) URL.revokeObjectURL(it.out.url);
			const base = it.file.name.replace(/\.[^.]+$/, '');
			it.out = { url: URL.createObjectURL(blob), size: blob.size, name: `${base}.${fmt.ext}`, w, h };
		} catch (e) {
			it.error = (e as Error).message;
		} finally {
			it.busy = false;
		}
	}

	async function convertAll() {
		for (const it of items) await convert(it);
	}

	function downloadAll() {
		items.forEach((it, i) => {
			if (!it.out) return;
			setTimeout(() => {
				const a = document.createElement('a');
				a.href = it.out!.url;
				a.download = it.out!.name;
				a.click();
			}, i * 250);
		});
	}

	function remove(it: Item) {
		release(it);
		items = items.filter((x) => x.id !== it.id);
	}

	function clear() {
		items.forEach(release);
		items = [];
	}
</script>


<section class="panel rounded-tl-none">
	<div class="card-body">
		<p class="text-base-content/70 text-sm">여러 장을 한 번에 PNG·JPG·WebP 로 바꾸고 크기를 맞춥니다. 브라우저가 여는 이미지(GIF·PNG·JPG·WebP·AVIF·SVG·BMP·ICO…)는 모두 됩니다. 움직이는 GIF 는 첫 프레임만 바뀝니다.</p>
		<div class="flex flex-wrap items-end gap-6">
			<fieldset class="fieldset py-0">
				<legend class="fieldset-legend">출력 포맷</legend>
				<div role="tablist" class="tabs tabs-box tabs-sm">
					{#each FORMATS.filter((f) => supported.includes(f.mime)) as f (f.mime)}
						<button role="tab" aria-selected={format === f.mime} class="tab" class:tab-active={format === f.mime} onclick={() => (format = f.mime)}>{f.label}</button>
					{/each}
				</div>
			</fieldset>
			{#if lossy}
				<fieldset class="fieldset py-0">
					<legend class="fieldset-legend">품질 {Math.round(quality * 100)}</legend>
					<input id="q" type="range" min="0.1" max="1" step="0.01" class="range range-primary range-xs w-40" bind:value={quality} />
				</fieldset>
			{/if}
			{#if format === 'image/jpeg'}
				<fieldset class="fieldset py-0">
					<legend class="fieldset-legend">투명 영역 배경</legend>
					<input id="bg" type="color" class="rounded-field border-base-300 h-8 w-14 cursor-pointer border" bind:value={bg} />
				</fieldset>
			{/if}
			<fieldset class="fieldset py-0">
				<legend class="fieldset-legend">크기</legend>
				<div class="flex items-center gap-2">
					<select id="rs" aria-label="크기" class="select select-sm w-auto" bind:value={resize}>
						<option value="none">원본 크기</option>
						<option value="scale">비율(%)</option>
						<option value="width">너비 지정</option>
						<option value="height">높이 지정</option>
					</select>
					{#if resize === 'scale'}
						<label class="input input-sm w-28"><input type="number" min="1" max="1000" bind:value={scale} aria-label="비율" /><span class="label">%</span></label>
					{:else if resize !== 'none'}
						<label class="input input-sm w-28"><input type="number" min="1" max="16384" bind:value={target} aria-label="픽셀" /><span class="label">px</span></label>
					{/if}
				</div>
			</fieldset>
		</div>
		<div class="mt-2">
			<DropZone {onfiles} multiple accept="image/*,.svg,.ico,.bmp" label="이미지 파일들을 끌어다 놓거나 클릭해서 선택 (여러 개 가능)" />
		</div>
		{#if items.length}
			<div class="card-actions mt-2 justify-end">
				<button class="btn btn-sm btn-ghost" onclick={clear}>모두 지우기</button>
				<button class="btn btn-sm" onclick={downloadAll} disabled={!items.some((i) => i.out)}>전체 다운로드</button>
				<button class="btn btn-sm btn-primary" onclick={convertAll} disabled={items.some((i) => i.busy)}>전체 변환 → {fmt.label}</button>
			</div>
		{/if}
	</div>
</section>

<ul class="list bg-base-100 rounded-box border-base-300 border empty:hidden">
	{#each items as it (it.id)}
		<li class="item list-row items-center">
			<img
				src={it.out?.url ?? it.src}
				alt={it.file.name}
				class="rounded-field size-16 object-contain bg-[repeating-conic-gradient(#8882_0%_25%,transparent_0%_50%)] bg-size-[14px_14px]"
			/>
			<div class="min-w-0">
				<div class="truncate font-semibold">{it.file.name}</div>
				<div class="hint text-base-content/70 text-xs">
					{it.file.type || '알 수 없음'} · {it.w}×{it.h} · {formatBytes(it.file.size)}
					{#if it.out}
						<br />→ <strong class="text-base-content">{it.out.name}</strong> · {it.out.w}×{it.out.h} · {formatBytes(it.out.size)}
						<span class={it.out.size < it.file.size ? 'text-success' : 'text-warning'}>
							({it.out.size < it.file.size ? '−' : '+'}{Math.abs(Math.round((1 - it.out.size / it.file.size) * 100))}%)
						</span>
					{/if}
				</div>
				{#if it.error}<p class="text-error text-sm">{it.error}</p>{/if}
			</div>
			<div class="flex flex-wrap items-center justify-end gap-2">
				<button class="btn btn-xs btn-ghost" onclick={() => remove(it)}>삭제</button>
				{#if onedit && it.w}<button class="btn btn-xs btn-ghost border-base-300" onclick={() => onedit(it.file)}>편집</button>{/if}
				<button class="btn btn-sm" onclick={() => convert(it)} disabled={it.busy || (!!it.error && !it.w)}>
					{#if it.busy}<span class="loading loading-spinner loading-xs"></span>{/if}변환
				</button>
				{#if it.out}
					<a class="btn btn-sm btn-primary" href={it.out.url} download={it.out.name}>다운로드</a>
				{/if}
			</div>
		</li>
	{/each}
</ul>
