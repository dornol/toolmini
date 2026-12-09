<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import { bytesToBase64, base64ToBytes, toUrlSafe, formatBytes } from '#lib/utils.js';

	let mode = $state<'encode' | 'decode'>('encode');
	let input = $state('');
	let urlSafe = $state(false);

	let output = $derived.by(() => {
		if (!input) return { text: '' };
		try {
			if (mode === 'encode') {
				const b64 = bytesToBase64(new TextEncoder().encode(input));
				return { text: urlSafe ? toUrlSafe(b64) : b64 };
			}
			const bytes = base64ToBytes(input);
			return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
		} catch {
			return { text: '', error: mode === 'decode' ? '올바른 Base64가 아니거나 UTF-8 텍스트가 아닙니다.' : '인코딩 실패' };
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
</script>

<h1>Base64</h1>
<p class="lead">UTF-8 텍스트 ↔ Base64, 파일 → Base64 / Data URL</p>

<section class="panel">
	<div class="row">
		<div class="tabs" style="margin:0">
			<button class:active={mode === 'encode'} onclick={() => (mode = 'encode')}>인코딩</button>
			<button class:active={mode === 'decode'} onclick={() => (mode = 'decode')}>디코딩</button>
		</div>
		{#if mode === 'encode'}
			<label class="inline"><input type="checkbox" bind:checked={urlSafe} /> URL-safe (-_ , 패딩 제거)</label>
		{:else}
			<span class="hint" style="margin:0">URL-safe 형식도 자동 인식</span>
		{/if}
	</div>
	<div class="grid2" style="margin-top:.75rem">
		<div>
			<label for="in">입력</label>
			<textarea id="in" bind:value={input} rows="8"></textarea>
		</div>
		<div>
			<div class="row" style="margin:.75rem 0 .3rem">
				<label for="o" style="margin:0">출력</label>
				<span class="spacer"></span>
				<button class="small" onclick={swap} disabled={!output.text}>⇄ 바꾸기</button>
				<CopyButton text={output.text} />
			</div>
			<textarea id="o" readonly rows="8" value={output.text}></textarea>
			{#if output.error}<p class="error">{output.error}</p>{/if}
		</div>
	</div>
</section>

<section class="panel">
	<h2>파일 → Base64</h2>
	<DropZone {onfiles} />
	{#if fileInfo}
		<div class="row" style="margin:.75rem 0 .3rem">
			<span class="hint" style="margin:0">{fileInfo.name} · {formatBytes(fileInfo.size)} → {formatBytes(fileOut.length)}</span>
			<span class="spacer"></span>
			<label class="inline"><input type="checkbox" bind:checked={asDataUrl} /> Data URL 형식</label>
			<CopyButton text={fileOut} />
		</div>
		<textarea readonly rows="6" value={fileOut.length > 200_000 ? fileOut.slice(0, 200_000) + '\n… (미리보기 생략, 복사 버튼은 전체 복사)' : fileOut}></textarea>
	{/if}
</section>
