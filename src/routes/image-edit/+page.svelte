<script lang="ts">
	import { onMount } from 'svelte';
	import DropZone from '#lib/DropZone.svelte';
	import { formatBytes } from '#lib/utils.js';
	import { render, finalize, cssFilter, normRect, textMetrics, NO_ADJUST, FONT, type Op, type Pt, type Adjust } from '#lib/image-ops.js';

	type Tool = 'crop' | 'mosaic' | 'blur' | 'redact' | 'box' | 'arrow' | 'text';
	const TOOLS: { id: Tool; label: string; icon: string; tip: string }[] = [
		{ id: 'mosaic', label: '모자이크', icon: '▦', tip: '드래그한 영역을 픽셀화' },
		{ id: 'blur', label: '블러', icon: '◌', tip: '드래그한 영역을 흐리게' },
		{ id: 'redact', label: '가리기', icon: '■', tip: '단색으로 완전히 덮기 (민감 정보에 가장 안전)' },
		{ id: 'box', label: '박스', icon: '▢', tip: '테두리 사각형' },
		{ id: 'arrow', label: '화살표', icon: '↗', tip: '드래그 방향으로 화살표' },
		{ id: 'text', label: '텍스트', icon: 'T', tip: '클릭한 위치에 텍스트' },
		{ id: 'crop', label: '자르기', icon: '⛶', tip: '드래그한 영역만 남기기' }
	];

	let base = $state.raw<ImageBitmap | null>(null);
	let fileName = $state('image');
	let fileSize = $state(0);
	let ops = $state.raw<Op[]>([]);
	let redo = $state.raw<Op[]>([]);
	let tool = $state<Tool>('mosaic');
	let color = $state('#ef4444');
	let lineWidth = $state(4);
	let block = $state(12);
	let blurRadius = $state(8);
	let redactColor = $state('#000000');
	let textValue = $state('');
	let textSize = $state(32);
	let textBg = $state(false);
	let adjust = $state<Adjust>({ ...NO_ADJUST });
	let format = $state<'image/png' | 'image/jpeg' | 'image/webp'>('image/png');
	let quality = $state(0.92);
	let loadError = $state('');

	let result = $derived(base ? render(base, ops) : null);

	let view = $state<HTMLCanvasElement>();
	$effect(() => {
		if (!view || !result) return;
		view.width = result.width;
		view.height = result.height;
		view.getContext('2d')!.drawImage(result, 0, 0);
	});

	// ── 불러오기 ──
	async function load(file: Blob, name = 'image') {
		loadError = '';
		try {
			let bmp: ImageBitmap;
			try {
				bmp = await createImageBitmap(file);
			} catch {
				// SVG 등은 <img>를 거쳐야 디코딩된다
				const url = URL.createObjectURL(file);
				const img = new Image();
				img.src = url;
				await img.decode();
				bmp = await createImageBitmap(img);
				URL.revokeObjectURL(url);
			}
			base = bmp;
			ops = [];
			redo = [];
			adjust = { ...NO_ADJUST };
			fileName = name.replace(/\.[^.]+$/, '') || 'image';
			fileSize = file.size;
			// 이미지 크기에 맞춰 기본 굵기·크기를 정한다
			const s = Math.min(bmp.width, bmp.height);
			lineWidth = Math.max(2, Math.round(s / 200));
			block = Math.max(6, Math.round(s / 60));
			blurRadius = Math.max(4, Math.round(s / 80));
			textSize = Math.max(14, Math.round(s / 18));
		} catch {
			loadError = '이미지를 열 수 없습니다. PNG, JPG, GIF, WebP, SVG, BMP를 지원합니다.';
		}
	}

	onMount(() => {
		const onPaste = (e: ClipboardEvent) => {
			const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
			if (f) {
				e.preventDefault();
				load(f, 'pasted');
			}
		};
		const onKey = (e: KeyboardEvent) => {
			if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return;
			if ((e.target as HTMLElement).closest('input, textarea')) return;
			e.preventDefault();
			if (e.shiftKey) doRedo();
			else undo();
		};
		window.addEventListener('paste', onPaste);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('paste', onPaste);
			window.removeEventListener('keydown', onKey);
		};
	});

	function push(op: Op) {
		ops = [...ops, op];
		redo = [];
	}
	function undo() {
		if (!ops.length) return;
		redo = [ops[ops.length - 1], ...redo];
		ops = ops.slice(0, -1);
	}
	function doRedo() {
		if (!redo.length) return;
		ops = [...ops, redo[0]];
		redo = redo.slice(1);
	}

	// ── 드래그 ──
	let dragStart = $state<Pt | null>(null);
	let dragNow = $state<Pt | null>(null);

	function toImage(e: PointerEvent): Pt {
		const r = view!.getBoundingClientRect();
		return {
			x: Math.max(0, Math.min(result!.width, ((e.clientX - r.left) / r.width) * result!.width)),
			y: Math.max(0, Math.min(result!.height, ((e.clientY - r.top) / r.height) * result!.height))
		};
	}

	let textInput = $state<HTMLTextAreaElement>();

	function down(e: PointerEvent) {
		if (!result || e.button !== 0) return;
		const p = toImage(e);
		if (tool === 'text') {
			if (!textValue.trim()) {
				textInput?.focus();
				return;
			}
			push({ t: 'text', at: p, text: textValue, color, size: textSize, bg: textBg });
			return;
		}
		(e.currentTarget as Element).setPointerCapture(e.pointerId);
		dragStart = p;
		dragNow = p;
	}
	function move(e: PointerEvent) {
		if (dragStart) dragNow = toImage(e);
	}
	function up() {
		if (!dragStart || !dragNow) return;
		const a = dragStart;
		const b = dragNow;
		dragStart = dragNow = null;
		if (Math.hypot(b.x - a.x, b.y - a.y) < 3) return;
		const r = normRect(a, b);
		switch (tool) {
			case 'crop':
				if (r.w >= 2 && r.h >= 2) push({ t: 'crop', r });
				break;
			case 'mosaic':
				push({ t: 'mosaic', r, block });
				break;
			case 'blur':
				push({ t: 'blur', r, radius: blurRadius });
				break;
			case 'redact':
				push({ t: 'redact', r, color: redactColor });
				break;
			case 'box':
				push({ t: 'box', r, color, width: lineWidth });
				break;
			case 'arrow':
				push({ t: 'arrow', from: a, to: b, color, width: lineWidth });
				break;
		}
	}

	let preview = $derived(dragStart && dragNow ? { a: dragStart, b: dragNow, r: normRect(dragStart, dragNow) } : null);

	// 텍스트 미리보기 크기 (커서 위치 표시용)
	let hover = $state<Pt | null>(null);
	let textBox = $derived.by(() => {
		if (tool !== 'text' || !hover || !textValue.trim()) return null;
		const ctx = document.createElement('canvas').getContext('2d')!;
		const m = textMetrics(ctx, textValue, textSize);
		return { ...hover, w: m.width, h: m.height };
	});

	// ── 저장 ──
	let exportInfo = $state('');
	async function exportBlob(): Promise<Blob | null> {
		if (!result) return null;
		const out = finalize(result, adjust, format === 'image/jpeg' ? '#ffffff' : null);
		return new Promise((res) => out.toBlob(res, format, format === 'image/png' ? undefined : quality));
	}
	async function download() {
		const blob = await exportBlob();
		if (!blob) return;
		exportInfo = `${formatBytes(blob.size)} · ${result!.width}×${result!.height}`;
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `${fileName}-edited.${format.split('/')[1].replace('jpeg', 'jpg')}`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	}
	let canCopy = $state(false);
	onMount(() => (canCopy = window.isSecureContext && 'ClipboardItem' in window));
	let copied = $state(false);
	async function copyImage() {
		if (!result) return;
		const out = finalize(result, adjust, null);
		const blob = await new Promise<Blob | null>((res) => out.toBlob(res, 'image/png'));
		if (!blob) return;
		await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
		copied = true;
		setTimeout(() => (copied = false), 1200);
	}

	const usesColor = $derived(tool === 'box' || tool === 'arrow' || tool === 'text');
	const opLabel: Record<Op['t'], string> = { crop: '자르기', rotate: '회전', flip: '뒤집기', mosaic: '모자이크', blur: '블러', redact: '가리기', box: '박스', arrow: '화살표', text: '텍스트' };
</script>

<h1 class="page-title">이미지 편집</h1>
<p class="page-lead">스크린샷의 민감 정보를 모자이크·블러·가리기로 처리하고, 박스·화살표·텍스트로 표시합니다. 자르기, 회전, 밝기 보정도 됩니다.</p>

{#if !base}
	<section class="panel">
		<div class="card-body">
			<DropZone onfiles={(f) => load(f[0], f[0].name)} accept="image/*" label="이미지를 끌어다 놓거나 클릭해서 선택 · Ctrl/⌘+V로 붙여넣기" />
			{#if loadError}<div role="alert" class="alert alert-error alert-soft text-sm">{loadError}</div>{/if}
		</div>
	</section>
{:else}
	<section class="panel">
		<div class="card-body gap-3 py-4">
			<div class="flex flex-wrap items-center gap-2">
				<div class="join">
					{#each TOOLS as t (t.id)}
						<button class="btn btn-sm join-item {tool === t.id ? 'btn-primary' : ''}" title={t.tip} onclick={() => (tool = t.id)} data-tool={t.id}>
							<span class="font-mono">{t.icon}</span> {t.label}
						</button>
					{/each}
				</div>
				<div class="join">
					<button class="btn btn-sm join-item" title="왼쪽으로 90° 회전" onclick={() => push({ t: 'rotate', dir: -1 })}>↺ 90°</button>
					<button class="btn btn-sm join-item" title="오른쪽으로 90° 회전" onclick={() => push({ t: 'rotate', dir: 1 })}>↻ 90°</button>
					<button class="btn btn-sm join-item" title="좌우 뒤집기" onclick={() => push({ t: 'flip', axis: 'h' })}>좌우 반전</button>
					<button class="btn btn-sm join-item" title="상하 뒤집기" onclick={() => push({ t: 'flip', axis: 'v' })}>상하 반전</button>
				</div>
				<span class="flex-1"></span>
				<div class="join">
					<button class="btn btn-sm join-item" onclick={undo} disabled={!ops.length} title="실행 취소 (⌘/Ctrl+Z)">↶ 취소</button>
					<button class="btn btn-sm join-item" onclick={doRedo} disabled={!redo.length} title="다시 실행 (⇧+⌘/Ctrl+Z)">↷ 다시</button>
				</div>
				<button class="btn btn-sm btn-ghost" onclick={() => (base = null)}>다른 이미지</button>
			</div>

			<div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
				{#if tool === 'mosaic'}
					<label class="flex items-center gap-2">블록 크기 <input type="range" min="3" max="64" class="range range-xs w-32" bind:value={block} /> <span class="w-10 font-mono">{block}px</span></label>
				{:else if tool === 'blur'}
					<label class="flex items-center gap-2">강도 <input type="range" min="2" max="40" class="range range-xs w-32" bind:value={blurRadius} /> <span class="w-10 font-mono">{blurRadius}px</span></label>
					<span class="text-warning text-xs">블러는 약하면 복원될 수 있어요. 비밀번호·토큰은 "가리기"를 쓰세요.</span>
				{:else if tool === 'redact'}
					<label class="flex items-center gap-2">색 <input type="color" bind:value={redactColor} class="h-7 w-9" /></label>
				{:else if tool === 'crop'}
					<span class="text-base-content/70 text-xs">남길 영역을 드래그하세요. 실행 취소로 되돌릴 수 있습니다.</span>
				{/if}
				{#if usesColor}
					<label class="flex items-center gap-2">색 <input id="ann-color" type="color" bind:value={color} class="h-7 w-9" /></label>
					<div class="flex gap-1">
						{#each ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#ffffff', '#000000'] as c (c)}
							<button class="border-base-300 h-5 w-5 rounded-full border" style="background:{c}" aria-label={c} onclick={() => (color = c)}></button>
						{/each}
					</div>
				{/if}
				{#if tool === 'box' || tool === 'arrow'}
					<label class="flex items-center gap-2">굵기 <input type="range" min="1" max="30" class="range range-xs w-28" bind:value={lineWidth} /> <span class="w-8 font-mono">{lineWidth}</span></label>
				{/if}
				{#if tool === 'text'}
					<textarea id="text-value" bind:this={textInput} rows="1" class="textarea textarea-sm min-h-8 w-56" bind:value={textValue} placeholder="텍스트 입력 후 이미지 클릭"></textarea>
					<label class="flex items-center gap-2">크기 <input type="range" min="10" max="200" class="range range-xs w-28" bind:value={textSize} /> <span class="w-10 font-mono">{textSize}</span></label>
					<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={textBg} /> 반투명 배경</label>
				{/if}
			</div>
		</div>
	</section>

	<div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
		<div class="bg-base-200 rounded-box flex items-center justify-center overflow-hidden bg-[repeating-conic-gradient(#d4d4d8_0_25%,#f4f4f5_0_50%)] bg-[length:20px_20px] p-3">
			<div class="relative inline-block max-w-full">
				<canvas
					id="edit-canvas"
					bind:this={view}
					class="block max-h-[70vh] max-w-full touch-none select-none {tool === 'text' ? 'cursor-text' : 'cursor-crosshair'}"
					style="filter: {cssFilter(adjust)}"
					onpointerdown={down}
					onpointermove={(e) => {
						move(e);
						if (tool === 'text') hover = toImage(e);
					}}
					onpointerup={up}
					onpointerleave={() => (hover = null)}
				></canvas>
				{#if result}
					<svg class="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 {result.width} {result.height}" preserveAspectRatio="none">
						{#if preview}
							{#if tool === 'crop'}
								<path fill="rgba(0,0,0,0.45)" fill-rule="evenodd" d="M0 0H{result.width}V{result.height}H0Z M{preview.r.x} {preview.r.y}h{preview.r.w}v{preview.r.h}h-{preview.r.w}Z" />
								<rect x={preview.r.x} y={preview.r.y} width={preview.r.w} height={preview.r.h} fill="none" stroke="#fff" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" />
							{:else if tool === 'arrow'}
								<line x1={preview.a.x} y1={preview.a.y} x2={preview.b.x} y2={preview.b.y} stroke={color} stroke-width={lineWidth} stroke-linecap="round" />
							{:else if tool === 'box'}
								<rect x={preview.r.x} y={preview.r.y} width={preview.r.w} height={preview.r.h} fill="none" stroke={color} stroke-width={lineWidth} />
							{:else}
								<rect x={preview.r.x} y={preview.r.y} width={preview.r.w} height={preview.r.h} fill={tool === 'redact' ? redactColor : 'rgba(59,130,246,0.25)'} stroke="#3b82f6" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" />
							{/if}
						{/if}
						{#if textBox}
							<text x={textBox.x} y={textBox.y} fill={color} opacity="0.6" font-size={textSize} font-weight="600" font-family={FONT} dominant-baseline="hanging">{textValue.split('\n')[0]}</text>
						{/if}
					</svg>
				{/if}
			</div>
		</div>

		<div class="space-y-4">
			<section class="panel mb-0">
				<div class="card-body gap-2 p-4">
					<h2 class="text-sm font-semibold">보정</h2>
					{#each [['brightness', '밝기'], ['contrast', '대비'], ['saturate', '채도']] as [k, l] (k)}
						<label class="flex items-center gap-2 text-xs">
							<span class="w-8">{l}</span>
							<input type="range" min="0" max="200" class="range range-xs flex-1" bind:value={adjust[k as 'brightness']} />
							<span class="w-9 text-right font-mono">{adjust[k as 'brightness']}%</span>
						</label>
					{/each}
					<div class="flex items-center justify-between">
						<label class="flex items-center gap-1 text-xs"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={adjust.grayscale} /> 흑백</label>
						<button class="btn btn-xs btn-ghost" onclick={() => (adjust = { ...NO_ADJUST })}>초기화</button>
					</div>
				</div>
			</section>

			<section class="panel mb-0">
				<div class="card-body gap-2 p-4">
					<h2 class="text-sm font-semibold">저장</h2>
					<p class="text-base-content/70 text-xs" id="img-info">{result?.width}×{result?.height}px · 원본 {formatBytes(fileSize)}</p>
					<div class="join w-full">
						{#each [['image/png', 'PNG'], ['image/jpeg', 'JPG'], ['image/webp', 'WebP']] as [v, l] (v)}
							<button class="btn btn-xs join-item flex-1 {format === v ? 'btn-neutral' : ''}" onclick={() => (format = v as typeof format)}>{l}</button>
						{/each}
					</div>
					{#if format !== 'image/png'}
						<label class="flex items-center gap-2 text-xs">품질 <input type="range" min="0.3" max="1" step="0.01" class="range range-xs flex-1" bind:value={quality} /> <span class="font-mono">{Math.round(quality * 100)}</span></label>
					{/if}
					<button class="btn btn-primary btn-sm" onclick={download}>다운로드</button>
					{#if canCopy}<button class="btn btn-sm" onclick={copyImage}>{copied ? '✓ 복사됨' : '클립보드에 복사'}</button>{/if}
					{#if exportInfo}<p class="text-base-content/70 export-info text-xs">저장됨: {exportInfo}</p>{/if}
					<p class="text-base-content/70 text-xs">EXIF(촬영 위치·기기 정보)는 저장 파일에 포함되지 않습니다.</p>
				</div>
			</section>

			{#if ops.length}
				<section class="panel mb-0">
					<div class="card-body gap-1 p-4">
						<h2 class="text-sm font-semibold">작업 기록 <span class="text-base-content/70 font-normal">{ops.length}</span></h2>
						<ol class="text-base-content/70 op-list max-h-40 list-decimal overflow-auto pl-5 text-xs">
							{#each ops as op, i (i)}<li>{opLabel[op.t]}</li>{/each}
						</ol>
					</div>
				</section>
			{/if}
		</div>
	</div>
{/if}
