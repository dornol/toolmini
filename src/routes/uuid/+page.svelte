<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';

	let version = $state<'v4' | 'v7'>('v4');
	let count = $state(5);
	let upper = $state(false);
	let hyphens = $state(true);
	let list = $state<string[]>([]);

	function hex(bytes: Uint8Array) {
		return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
	}

	/** crypto.randomUUID는 보안 컨텍스트(https/localhost)에서만 존재 → getRandomValues로 직접 생성 */
	function uuidv4() {
		const b = crypto.getRandomValues(new Uint8Array(16));
		b[6] = (b[6] & 0x0f) | 0x40;
		b[8] = (b[8] & 0x3f) | 0x80;
		const h = hex(b);
		return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
	}

	/** RFC 9562 UUIDv7: 48비트 unix ms 타임스탬프 + 랜덤 */
	function uuidv7() {
		const b = crypto.getRandomValues(new Uint8Array(16));
		const ts = Date.now();
		for (let i = 0; i < 6; i++) b[i] = Math.floor(ts / 2 ** (8 * (5 - i))) & 0xff;
		b[6] = (b[6] & 0x0f) | 0x70;
		b[8] = (b[8] & 0x3f) | 0x80;
		const h = hex(b);
		return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
	}

	function generate() {
		const n = Math.min(Math.max(1, count || 1), 1000);
		list = Array.from({ length: n }, () => (version === 'v4' ? uuidv4() : uuidv7()));
	}

	let shown = $derived(list.map((u) => (hyphens ? u : u.replace(/-/g, ''))).map((u) => (upper ? u.toUpperCase() : u)));

	$effect(() => {
		if (list.length === 0) generate();
	});
</script>

<h1>UUID 생성기</h1>
<p class="lead">v4는 완전 랜덤, v7은 시간순 정렬이 가능해 DB 키로 쓰기 좋습니다.</p>

<section class="panel">
	<div class="row">
		<div class="tabs" style="margin:0">
			<button class:active={version === 'v4'} onclick={() => ((version = 'v4'), generate())}>v4</button>
			<button class:active={version === 'v7'} onclick={() => ((version = 'v7'), generate())}>v7</button>
		</div>
		<input type="number" min="1" max="1000" bind:value={count} aria-label="개수" />
		<label class="inline"><input type="checkbox" bind:checked={upper} /> 대문자</label>
		<label class="inline"><input type="checkbox" bind:checked={hyphens} /> 하이픈</label>
		<span class="spacer"></span>
		<button onclick={generate}>생성</button>
		<CopyButton text={shown.join('\n')} label="전체 복사" />
	</div>
</section>

<section class="panel">
	<table>
		<tbody>
			{#each shown as u, i (i)}
				<tr>
					<td class="mono">{u}</td>
					<td style="width:1%"><CopyButton text={u} /></td>
				</tr>
			{/each}
		</tbody>
	</table>
</section>
