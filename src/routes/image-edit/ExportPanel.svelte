<script lang="ts">
	import { formatBytes } from '#lib/utils.js';
	import { MOD } from './tools.js';

	export type Format = 'image/png' | 'image/jpeg' | 'image/webp';
	type Props = {
		W: number;
		H: number;
		fileSize: number;
		format: Format;
		quality: number;
		/** 마지막으로 받은 파일 크기·해상도 */
		exportInfo: string;
		canCopy: boolean;
		copied: boolean;
		autosave: boolean;
		saveError: string;
		ondownload: () => void;
		oncopy: () => void;
		onautosave: (on: boolean) => void;
	};
	let { W, H, fileSize, format = $bindable(), quality = $bindable(), exportInfo, canCopy, copied, autosave, saveError, ondownload, oncopy, onautosave }: Props = $props();
</script>

<section class="panel mb-0">
	<div class="card-body gap-2 p-4">
		<h2 class="text-sm font-semibold">저장</h2>
		<p class="text-base-content/70 text-xs" id="img-info">{W}×{H}px · 원본 {formatBytes(fileSize)}</p>
		<div class="join w-full">
			{#each [['image/png', 'PNG'], ['image/jpeg', 'JPG'], ['image/webp', 'WebP']] as [v, l] (v)}
				<button class="btn btn-xs join-item flex-1 {format === v ? 'btn-neutral' : ''}" aria-pressed={format === v} onclick={() => (format = v as Format)}>{l}</button>
			{/each}
		</div>
		{#if format !== 'image/png'}
			<label class="flex items-center gap-2 text-xs">품질 <input type="range" min="0.3" max="1" step="0.01" class="range range-xs flex-1" bind:value={quality} /> <span class="font-mono">{Math.round(quality * 100)}</span></label>
		{/if}
		<button class="btn btn-primary btn-sm" onclick={ondownload} title="{MOD}+S">다운로드</button>
		{#if canCopy}<button class="btn btn-sm" onclick={oncopy} title="{MOD}+Shift+C">{copied ? '✓ 복사됨' : '클립보드에 복사'}</button>{/if}
		{#if exportInfo}<p class="text-base-content/70 export-info text-xs">저장됨: {exportInfo}</p>{/if}
		<p class="text-base-content/70 text-xs">EXIF(촬영 위치·기기 정보)는 저장 파일에 포함되지 않습니다.</p>
		<label class="flex items-center gap-1 text-xs" title="원본 이미지와 편집 내용을 이 브라우저(IndexedDB)에만 저장합니다. 서버로 보내지 않습니다. 끄면 저장본도 지웁니다.">
			<input type="checkbox" class="checkbox checkbox-xs" id="autosave" checked={autosave} onchange={(e) => onautosave(e.currentTarget.checked)} /> 자동 저장 (이 브라우저에만, 닫아도 이어서 편집)
		</label>
		{#if saveError}<p class="text-warning text-xs">{saveError}</p>{/if}
	</div>
</section>
