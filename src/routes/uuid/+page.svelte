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
	function format(b: Uint8Array) {
		const h = hex(b);
		return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
	}

	/** crypto.randomUUID는 보안 컨텍스트(https/localhost)에서만 존재 → getRandomValues로 직접 생성 */
	function uuidv4() {
		const b = crypto.getRandomValues(new Uint8Array(16));
		b[6] = (b[6] & 0x0f) | 0x40;
		b[8] = (b[8] & 0x3f) | 0x80;
		return format(b);
	}

	/** RFC 9562 UUIDv7: 48비트 unix ms 타임스탬프 + 랜덤 */
	function uuidv7() {
		const b = crypto.getRandomValues(new Uint8Array(16));
		const ts = Date.now();
		for (let i = 0; i < 6; i++) b[i] = Math.floor(ts / 2 ** (8 * (5 - i))) & 0xff;
		b[6] = (b[6] & 0x0f) | 0x70;
		b[8] = (b[8] & 0x3f) | 0x80;
		return format(b);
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

<h1 class="page-title">UUID 생성기</h1>
<p class="page-lead">v4는 완전 랜덤, v7은 시간순 정렬이 가능해 DB 키로 쓰기 좋습니다.</p>

<section class="panel">
	<div class="card-body">
		<div class="flex flex-wrap items-center gap-4">
			<div role="tablist" class="tabs tabs-box tabs-sm">
				<button role="tab" class="tab" class:tab-active={version === 'v4'} onclick={() => ((version = 'v4'), generate())}>v4</button>
				<button role="tab" class="tab" class:tab-active={version === 'v7'} onclick={() => ((version = 'v7'), generate())}>v7</button>
			</div>
			<label class="input input-sm w-32">
				<span class="label">개수</span>
				<input type="number" min="1" max="1000" bind:value={count} aria-label="개수" />
			</label>
			<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={upper} /> 대문자</label>
			<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={hyphens} /> 하이픈</label>
			<span class="flex-1"></span>
			<CopyButton text={shown.join('\n')} label="전체 복사" />
			<button class="btn btn-primary btn-sm" onclick={generate}>생성</button>
		</div>
	</div>
</section>

<section class="panel">
	<div class="card-body py-3">
		<table class="table table-sm">
			<tbody>
				{#each shown as u, i (i)}
					<tr class="hover:bg-base-200">
						<td class="mono font-mono">{u}</td>
						<td class="w-px"><CopyButton text={u} /></td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</section>
