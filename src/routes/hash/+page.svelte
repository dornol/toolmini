<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import {
		md5,
		sha1,
		sha224,
		sha256,
		sha384,
		sha512,
		sha3,
		keccak,
		blake2b,
		blake2s,
		blake3,
		ripemd160,
		sm3,
		whirlpool,
		crc32,
		xxhash64,
		createHMAC,
		createMD5,
		createSHA1,
		createSHA256,
		createSHA384,
		createSHA512,
		createSHA3,
		type IDataType
	} from 'hash-wasm';
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import { bytesToBase64, hexToBytes, formatBytes } from '#lib/utils.js';

	const algos: { name: string; fn: (d: IDataType) => Promise<string> }[] = [
		{ name: 'MD5', fn: (d) => md5(d) },
		{ name: 'SHA-1', fn: (d) => sha1(d) },
		{ name: 'SHA-224', fn: (d) => sha224(d) },
		{ name: 'SHA-256', fn: (d) => sha256(d) },
		{ name: 'SHA-384', fn: (d) => sha384(d) },
		{ name: 'SHA-512', fn: (d) => sha512(d) },
		{ name: 'SHA3-256', fn: (d) => sha3(d, 256) },
		{ name: 'SHA3-512', fn: (d) => sha3(d, 512) },
		{ name: 'Keccak-256', fn: (d) => keccak(d, 256) },
		{ name: 'BLAKE2b-512', fn: (d) => blake2b(d, 512) },
		{ name: 'BLAKE2s-256', fn: (d) => blake2s(d, 256) },
		{ name: 'BLAKE3', fn: (d) => blake3(d) },
		{ name: 'RIPEMD-160', fn: (d) => ripemd160(d) },
		{ name: 'SM3', fn: (d) => sm3(d) },
		{ name: 'Whirlpool', fn: (d) => whirlpool(d) },
		{ name: 'CRC32', fn: (d) => crc32(d) },
		{ name: 'xxHash64', fn: (d) => xxhash64(d) }
	];

	const hmacAlgos = {
		'HMAC-MD5': createMD5,
		'HMAC-SHA1': createSHA1,
		'HMAC-SHA256': createSHA256,
		'HMAC-SHA384': createSHA384,
		'HMAC-SHA512': createSHA512,
		'HMAC-SHA3-256': () => createSHA3(256)
	} as const;
	type HmacName = keyof typeof hmacAlgos;

	let mode = $state<'text' | 'file'>('text');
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
		Promise.all(algos.map(async (a) => ({ name: a.name, hex: await a.fn(data) }))).then((r) => {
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
			const h = await createHMAC(hmacAlgos[algo](), key);
			h.init();
			h.update(data);
			const out = h.digest('hex');
			if (tk === hmacToken) hmacHex = out;
		})();
	});

	function fmt(hex: string) {
		if (!hex) return '';
		if (format === 'HEX') return hex.toUpperCase();
		if (format === 'base64') return bytesToBase64(hexToBytes(hex));
		return hex;
	}

	function matches(hex: string) {
		const c = compareTo.trim();
		if (!c || !hex) return false;
		return c.toLowerCase() === hex || c === bytesToBase64(hexToBytes(hex));
	}
	let anyMatch = $derived(results.some((r) => matches(r.hex)) || matches(hmacHex));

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
			<button role="tab" aria-selected={mode === 'text'} class="tab" class:tab-active={mode === 'text'} onclick={() => (mode = 'text')}>텍스트</button>
			<button role="tab" aria-selected={mode === 'file'} class="tab" class:tab-active={mode === 'file'} onclick={() => (mode = 'file')}>파일</button>
		</div>

		{#if mode === 'text'}
			<textarea class="textarea w-full font-mono" bind:value={text} rows="4" placeholder="해시할 텍스트 (UTF-8)"></textarea>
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
				<button role="tab" aria-selected={format === 'hex'} class="tab" class:tab-active={format === 'hex'} onclick={() => (format = 'hex')}>hex</button>
				<button role="tab" aria-selected={format === 'HEX'} class="tab" class:tab-active={format === 'HEX'} onclick={() => (format = 'HEX')}>HEX</button>
				<button role="tab" aria-selected={format === 'base64'} class="tab" class:tab-active={format === 'base64'} onclick={() => (format = 'base64')}>base64</button>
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
