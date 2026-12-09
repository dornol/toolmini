<script lang="ts">
	import { onMount } from 'svelte';
	import DropZone from '#lib/DropZone.svelte';
	import { formatBytes } from '#lib/utils.js';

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

<h1>이미지 변환</h1>
<p class="lead">
	브라우저가 열 수 있는 이미지(GIF, PNG, JPG, WebP, AVIF, SVG, BMP, ICO…)를 PNG/JPG/WebP로 변환하고 크기를
	조정합니다. 움직이는 GIF는 첫 프레임만 변환됩니다.
</p>

<section class="panel">
	<div class="row options">
		<div>
			<label for="fmt">출력 포맷</label>
			<div class="tabs" style="margin:0" id="fmt">
				{#each FORMATS.filter((f) => supported.includes(f.mime)) as f (f.mime)}
					<button class:active={format === f.mime} onclick={() => (format = f.mime)}>{f.label}</button>
				{/each}
			</div>
		</div>
		{#if lossy}
			<div>
				<label for="q">품질 {Math.round(quality * 100)}</label>
				<input id="q" type="range" min="0.1" max="1" step="0.01" bind:value={quality} />
			</div>
		{/if}
		{#if format === 'image/jpeg'}
			<div>
				<label for="bg">투명 영역 배경</label>
				<input id="bg" type="color" bind:value={bg} />
			</div>
		{/if}
		<div>
			<label for="rs">크기</label>
			<div class="row">
				<select id="rs" bind:value={resize} style="width:auto">
					<option value="none">원본 크기</option>
					<option value="scale">비율(%)</option>
					<option value="width">너비 지정</option>
					<option value="height">높이 지정</option>
				</select>
				{#if resize === 'scale'}
					<input type="number" min="1" max="1000" bind:value={scale} aria-label="비율" /> %
				{:else if resize !== 'none'}
					<input type="number" min="1" max="16384" bind:value={target} aria-label="픽셀" /> px
				{/if}
			</div>
		</div>
	</div>
	<div style="margin-top:1rem">
		<DropZone {onfiles} multiple accept="image/*,.svg,.ico,.bmp" label="이미지 파일들을 끌어다 놓거나 클릭해서 선택 (여러 개 가능)" />
	</div>
	{#if items.length}
		<div class="row end" style="margin-top:1rem">
			<button class="secondary" onclick={clear}>모두 지우기</button>
			<button class="secondary" onclick={downloadAll} disabled={!items.some((i) => i.out)}>전체 다운로드</button>
			<button onclick={convertAll} disabled={items.some((i) => i.busy)}>전체 변환 → {fmt.label}</button>
		</div>
	{/if}
</section>

{#each items as it (it.id)}
	<div class="panel item">
		<img src={it.out?.url ?? it.src} alt={it.file.name} />
		<div class="meta">
			<div class="name">{it.file.name}</div>
			<div class="hint">
				{it.file.type || '알 수 없음'} · {it.w}×{it.h} · {formatBytes(it.file.size)}
				{#if it.out}
					<br />→ <strong>{it.out.name}</strong> · {it.out.w}×{it.out.h} · {formatBytes(it.out.size)}
					<span class:smaller={it.out.size < it.file.size}>
						({it.out.size < it.file.size ? '−' : '+'}{Math.abs(Math.round((1 - it.out.size / it.file.size) * 100))}%)
					</span>
				{/if}
			</div>
			{#if it.error}<p class="error">{it.error}</p>{/if}
		</div>
		<div class="row actions">
			<button class="small" onclick={() => remove(it)}>삭제</button>
			<button class="secondary" onclick={() => convert(it)} disabled={it.busy || (!!it.error && !it.w)}>
				{it.busy ? '변환 중…' : '변환'}
			</button>
			{#if it.out}
				<a href={it.out.url} download={it.out.name}><button>다운로드</button></a>
			{/if}
		</div>
	</div>
{/each}

<style>
	.options {
		align-items: flex-end;
		gap: 1.25rem;
	}
	.options label {
		margin: 0 0 0.3rem;
	}
	.item {
		display: flex;
		gap: 1rem;
		align-items: center;
		padding: 0.75rem;
		margin-bottom: 0.6rem;
	}
	.item img {
		width: 72px;
		height: 72px;
		object-fit: contain;
		border-radius: 6px;
		background:
			repeating-conic-gradient(#8882 0% 25%, transparent 0% 50%) 50% / 14px 14px;
	}
	.meta {
		flex: 1;
		min-width: 0;
	}
	.name {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.hint {
		margin: 0.15rem 0 0;
	}
	.smaller {
		color: var(--ok);
	}
	@media (max-width: 640px) {
		.item {
			flex-wrap: wrap;
		}
		.actions {
			width: 100%;
			justify-content: flex-end;
		}
	}
</style>
