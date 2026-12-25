<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import BigText from '#lib/BigText.svelte';
	import { onHandoff, onFileHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import { formatBytes } from '#lib/utils.js';
	import { HMAC_ALGOS, hashAll, hmac, formatHash, hashMatches, type HmacName } from '#lib/hash.js';
	import type { IDataType } from 'hash-wasm';
	const hmacAlgos = HMAC_ALGOS;

	let mode = $state<'text' | 'file'>('text');

	urlTab(['text', 'file'], () => mode, (t) => (mode = t));
	let text = $state('');
	let file = $state.raw<{ name: string; data: Uint8Array } | null>(null);
	let format = $state<'hex' | 'HEX' | 'base64'>('hex');
	let compareTo = $state('');

	let hmacKey = $state('');
	let hmacAlgo = $state<HmacName>('HMAC-SHA256');

	let results = $state<{ name: string; hex: string }[]>([]);
	let hmacHex = $state('');
	let busy = $state(false);

	let input = $derived<IDataType | null>(mode === 'text' ? text : (file?.data ?? null));

	let token = 0;
	$effect(() => {
		const data = input;
		const tk = ++token;
		if (data === null) {
			results = [];
			return;
		}
		busy = true;
		hashAll(data).then((r) => {
			if (tk === token) {
				results = r;
				busy = false;
			}
		});
	});

	let hmacToken = 0;
	$effect(() => {
		const data = input;
		const key = hmacKey;
		const algo = hmacAlgo;
		const tk = ++hmacToken;
		if (data === null || !key) {
			hmacHex = '';
			return;
		}
		(async () => {
			const out = await hmac(algo, key, data);
			if (tk === hmacToken) hmacHex = out;
		})();
	});

	const fmt = (hex: string) => formatHash(hex, format);
	const matches = (hex: string) => hashMatches(compareTo, hex);
	let anyMatch = $derived(results.some((r) => matches(r.hex)) || matches(hmacHex));

	onFileHandoff('hash', (h) => {
		mode = 'file';
		onfiles([h.file]);
	});
	async function onfiles([f]: File[]) {
		file = { name: f.name, data: new Uint8Array(await f.arrayBuffer()) };
	}

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('hash', (h) => {
		compareTo = h.text.trim();
	});
</script>

<h1 class="page-title">해시 생성기</h1>
<p class="page-lead">텍스트나 파일의 해시를 여러 알고리즘으로 한 번에 계산합니다. (WebAssembly · hash-wasm)</p>

<section class="panel">
	<div class="card-body">
		<div role="tablist" class="tabs tabs-box tabs-sm w-fit">
			<button role="tab" aria-selected={mode === 'text'} class={['tab', { 'tab-active': mode === 'text' }]} onclick={() => (mode = 'text')}>텍스트</button>
			<button role="tab" aria-selected={mode === 'file'} class={['tab', { 'tab-active': mode === 'file' }]} onclick={() => (mode = 'file')}>파일</button>
		</div>

		{#if mode === 'text'}
			<BigText class="textarea w-full font-mono" bind:value={text} rows={4} placeholder="해시할 텍스트 (UTF-8)" />
		{:else}
			<DropZone {onfiles} label={file ? `📎 ${file.name} (${formatBytes(file.data.length)}) — 다른 파일 선택` : undefined} />
		{/if}

		<div class="grid gap-4 lg:grid-cols-2">
			<fieldset class="fieldset">
				<legend class="fieldset-legend">HMAC 키 (선택)</legend>
				<div class="join w-full">
					<input id="hk" type="text" aria-label="HMAC 키" class="input join-item flex-1" bind:value={hmacKey} placeholder="비워두면 HMAC 계산 안 함" />
					<select class="select join-item w-auto" bind:value={hmacAlgo} aria-label="HMAC 알고리즘">
						{#each Object.keys(hmacAlgos) as n (n)}<option>{n}</option>{/each}
					</select>
				</div>
			</fieldset>
			<fieldset class="fieldset">
				<legend class="fieldset-legend">비교할 해시 (선택)</legend>
				<input id="cmp" type="text" class="input w-full font-mono" bind:value={compareTo} placeholder="붙여넣으면 일치하는 행을 표시" />
				{#if compareTo.trim() && results.length}
					<p class="label">
						{#if anyMatch}<span class="badge badge-success badge-soft">✓ 일치하는 해시 있음</span>
						{:else}<span class="badge badge-error badge-soft">일치하는 해시 없음</span>{/if}
					</p>
				{/if}
			</fieldset>
		</div>
	</div>
</section>

<section class="panel">
	<div class="card-body">
		<div class="flex items-center gap-2">
			<h2 class="card-title">결과</h2>
			{#if busy}<span class="loading loading-dots loading-sm"></span>{/if}
			<span class="flex-1"></span>
			<div role="tablist" class="tabs tabs-box tabs-xs">
				<button role="tab" aria-selected={format === 'hex'} class={['tab', { 'tab-active': format === 'hex' }]} onclick={() => (format = 'hex')}>hex</button>
				<button role="tab" aria-selected={format === 'HEX'} class={['tab', { 'tab-active': format === 'HEX' }]} onclick={() => (format = 'HEX')}>HEX</button>
				<button role="tab" aria-selected={format === 'base64'} class={['tab', { 'tab-active': format === 'base64' }]} onclick={() => (format = 'base64')}>base64</button>
			</div>
		</div>
		<table class="table table-sm">
			<tbody>
				{#if hmacHex}
					<tr class={matches(hmacHex) ? 'bg-success/15 text-success' : ''}>
						<th class="w-32 whitespace-nowrap">{hmacAlgo}</th>
						<td class="font-mono break-all">{fmt(hmacHex)}</td>
						<td class="w-px"><CopyButton text={fmt(hmacHex)} /></td>
					</tr>
				{/if}
				{#each results as r (r.name)}
					<tr class={matches(r.hex) ? 'bg-success/15 text-success' : ''}>
						<th class="w-32 whitespace-nowrap">{r.name}</th>
						<td class="font-mono break-all">{fmt(r.hex)}</td>
						<td class="w-px"><CopyButton text={fmt(r.hex)} /></td>
					</tr>
				{:else}
					<tr><td class="text-base-content/70">입력하면 바로 계산됩니다.</td></tr>
				{/each}
			</tbody>
		</table>
	</div>
</section>
