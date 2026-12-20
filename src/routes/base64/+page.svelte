<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import { bytesToBase64, toUrlSafe, formatBytes } from '#lib/utils.js';
	import { decodeBase64, hexDump } from '#lib/base64.js';

	let mode = $state<'encode' | 'decode'>('encode');
	let input = $state('');
	let urlSafe = $state(false);

	let output = $derived.by((): { text: string; error?: string; note?: string; binary?: boolean } => {
		if (!input) return { text: '' };
		try {
			if (mode === 'encode') {
				const b64 = bytesToBase64(new TextEncoder().encode(input));
				return { text: urlSafe ? toUrlSafe(b64) : b64 };
			}
			const d = decodeBase64(input);
			const from = d.dataUrl !== undefined ? `data: URL(${d.dataUrl || '형식 없음'})에서 꺼냄 · ` : '';
			if (d.text === null) return { text: hexDump(d.bytes), binary: true, note: `${from}UTF-8 텍스트가 아닌 바이트 ${formatBytes(d.bytes.length)}라 16진수로 보여 줍니다` };
			return { text: d.text, note: from ? from.replace(/ · $/, '') : undefined };
		} catch (e) {
			return { text: '', error: mode === 'decode' ? `올바른 Base64가 아닙니다: ${(e as Error).message}` : '인코딩 실패' };
		}
	});

	function swap() {
		const out = output.text;
		mode = mode === 'encode' ? 'decode' : 'encode';
		input = out;
	}

	// 파일 → Base64 / Data URL
	let fileInfo = $state<{ name: string; size: number; type: string; b64: string } | null>(null);
	let asDataUrl = $state(true);
	let fileOut = $derived(fileInfo ? (asDataUrl ? `data:${fileInfo.type || 'application/octet-stream'};base64,${fileInfo.b64}` : fileInfo.b64) : '');

	async function onfiles([f]: File[]) {
		const b64 = bytesToBase64(new Uint8Array(await f.arrayBuffer()));
		fileInfo = { name: f.name, size: f.size, type: f.type, b64 };
	}

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('base64', (h) => {
		mode = 'decode'; input = h.text.trim();
	});
</script>

<h1 class="page-title">Base64</h1>
<p class="page-lead">UTF-8 텍스트 ↔ Base64, 파일 → Base64 / Data URL</p>

<section class="panel">
	<div class="card-body">
		<div class="flex flex-wrap items-center gap-4">
			<div role="tablist" class="tabs tabs-box tabs-sm">
				<button role="tab" aria-selected={mode === 'encode'} class="tab" class:tab-active={mode === 'encode'} onclick={() => (mode = 'encode')}>인코딩</button>
				<button role="tab" aria-selected={mode === 'decode'} class="tab" class:tab-active={mode === 'decode'} onclick={() => (mode = 'decode')}>디코딩</button>
			</div>
			{#if mode === 'encode'}
				<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={urlSafe} /> URL-safe (-_ , 패딩 제거)</label>
			{:else}
				<span class="text-base-content/70 text-sm">URL-safe 형식도 자동 인식</span>
			{/if}
		</div>
		<div class="grid gap-4 lg:grid-cols-2">
			<fieldset class="fieldset">
				<legend class="fieldset-legend">입력</legend>
				<textarea id="in" aria-label="입력" class="textarea w-full font-mono" bind:value={input} rows="8"></textarea>
			</fieldset>
			<fieldset class="fieldset">
				<legend class="fieldset-legend flex w-full items-center gap-2">
					<span class="flex-1">출력</span>
					<button class="btn btn-xs btn-ghost border-base-300" onclick={swap} disabled={!output.text || output.binary}>⇄ 바꾸기</button>
					<CopyButton text={output.text} />
				</legend>
				<textarea id="o" aria-label="출력" class="textarea w-full font-mono {output.error ? 'textarea-error' : ''}" readonly rows="8" value={output.text}></textarea>
				{#if output.error}<p class="label text-error">{output.error}</p>{:else if output.note}<p class="label text-base-content/70">{output.note}</p>{/if}
			</fieldset>
		</div>
	</div>
</section>

<section class="panel">
	<div class="card-body">
		<h2 class="card-title">파일 → Base64</h2>
		<DropZone {onfiles} />
		{#if fileInfo}
			<div class="flex flex-wrap items-center gap-3">
				<span class="text-base-content/70 flex-1 text-sm">{fileInfo.name} · {formatBytes(fileInfo.size)} → {formatBytes(fileOut.length)}</span>
				<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={asDataUrl} /> Data URL 형식</label>
				<CopyButton text={fileOut} />
			</div>
			<textarea
				class="textarea w-full font-mono"
				readonly
				rows="6"
				value={fileOut.length > 200_000 ? fileOut.slice(0, 200_000) + '\n… (미리보기 생략, 복사 버튼은 전체 복사)' : fileOut}
			></textarea>
		{/if}
	</div>
</section>
