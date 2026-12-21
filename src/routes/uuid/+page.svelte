<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import { resolve } from '$app/paths';
	import CopyButton from '#lib/CopyButton.svelte';
	import { uuidv4, uuidv7, createUlidGenerator, inspectId } from '#lib/ids.js';
	import { formatZoned, relativeKo, KST } from '#lib/time.js';

	type Kind = 'v4' | 'v7' | 'ulid';
	const KINDS: { value: Kind; label: string; desc: string }[] = [
		{ value: 'v4', label: 'UUID v4', desc: '완전 랜덤' },
		{ value: 'v7', label: 'UUID v7', desc: '시간순 정렬 (DB 키 권장)' },
		{ value: 'ulid', label: 'ULID', desc: '시간순 정렬, 26자, URL-safe' }
	];

	let kind = $state<Kind>('v4');
	let count = $state(5);
	let upper = $state(false);
	let hyphens = $state(true);
	let monotonic = $state(true);
	let list = $state<string[]>([]);

	const nextUlid = createUlidGenerator();

	function generate() {
		const n = Math.min(Math.max(1, Number(count) || 1), 1000);
		list = Array.from({ length: n }, () => (kind === 'v4' ? uuidv4() : kind === 'v7' ? uuidv7() : nextUlid(monotonic)));
	}

	let shown = $derived(
		list.map((u) => {
			if (kind === 'ulid') return u; // ULID 표준 표기는 대문자
			const s = hyphens ? u : u.replace(/-/g, '');
			return upper ? s.toUpperCase() : s;
		})
	);

	$effect(() => {
		if (list.length === 0) generate();
	});

	// ── 해석기 ──
	let probe = $state('');
	let inspected = $derived.by(() => {
		if (!probe.trim()) return null;
		try {
			return inspectId(probe);
		} catch (e) {
			return { error: (e as Error).message };
		}
	});
	let timeInfo = $derived.by(() => {
		if (!inspected || 'error' in inspected || inspected.timeMs === undefined) return null;
		const frac = inspected.subMsNs ? String(inspected.subMsNs).padStart(6, '0').replace(/0+$/, '') : '';
		return { kst: formatZoned(inspected.timeMs, KST, frac), utc: formatZoned(inspected.timeMs, 'UTC', frac), rel: relativeKo(inspected.timeMs) };
	});

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('uuid', (h) => {
		probe = h.text.trim();
	});
</script>

<h1 class="page-title">UUID / ULID</h1>
<p class="page-lead">UUID v4 · v7, ULID를 생성하고, 붙여넣은 ID에서 버전·생성 시각을 읽어냅니다.</p>

<section class="panel">
	<div class="card-body">
		<div class="flex flex-wrap items-center gap-4">
			<div role="tablist" class="tabs tabs-box tabs-sm">
				{#each KINDS as k (k.value)}
					<button role="tab" aria-selected={kind === k.value} class="tab" class:tab-active={kind === k.value} onclick={() => ((kind = k.value), generate())}>{k.label}</button>
				{/each}
			</div>
			<span class="text-base-content/70 text-sm">{KINDS.find((k) => k.value === kind)?.desc}</span>
		</div>
		<div class="flex flex-wrap items-center gap-4">
			<label class="input input-sm w-32">
				<span class="label">개수</span>
				<input type="number" min="1" max="1000" bind:value={count} aria-label="개수" />
			</label>
			{#if kind === 'ulid'}
				<label class="label text-sm" title="같은 밀리초에 여러 개를 만들 때 랜덤부를 1씩 증가시켜 정렬 순서를 보장">
					<input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={monotonic} /> 단조 증가 (monotonic)
				</label>
			{:else}
				<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={upper} /> 대문자</label>
				<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={hyphens} /> 하이픈</label>
			{/if}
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
						<td class="w-px">
							<div class="flex gap-1">
								<button class="btn btn-xs btn-ghost" onclick={() => (probe = u)} title="아래 해석기로">🔍</button>
								<CopyButton text={u} />
							</div>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</section>

<section class="panel">
	<div class="card-body">
		<h2 class="card-title">ID 해석</h2>
		<input
			id="probe"
			type="text"
			class="input w-full font-mono {inspected && 'error' in inspected ? 'input-error' : ''}"
			bind:value={probe}
			placeholder="UUID 또는 ULID를 붙여넣기"
		/>
		{#if inspected && 'error' in inspected}
			<p class="text-error text-sm">{inspected.error}</p>
		{:else if inspected}
			<div class="flex flex-wrap gap-2">
				<span class="badge badge-primary badge-soft">{inspected.kind}{inspected.version !== undefined ? ` v${inspected.version}` : ''}</span>
				{#if inspected.variant}<span class="badge badge-ghost">variant: {inspected.variant}</span>{/if}
				{#if inspected.note}<span class="badge badge-ghost">{inspected.note}</span>{/if}
			</div>
			<div class="overflow-x-auto">
				<table class="table table-sm">
					<tbody>
						{#if timeInfo}
							<tr>
								<th class="w-28">생성 시각</th>
								<td class="id-time font-mono">
									{timeInfo.kst.date} {timeInfo.kst.time} KST <span class="text-base-content/70">({timeInfo.rel})</span><br />
									<span class="text-base-content/70">{timeInfo.utc.iso}</span>
								</td>
								<td class="w-px">
									<a class="btn btn-xs btn-ghost" href="{resolve('/')}timestamp/?q={inspected.timeMs}">타임스탬프 →</a>
								</td>
							</tr>
						{/if}
						<tr>
							<th>UUID 표기</th>
							<td class="font-mono">{inspected.uuid}</td>
							<td><CopyButton text={inspected.uuid} /></td>
						</tr>
						<tr>
							<th>ULID 표기</th>
							<td class="font-mono">{inspected.ulid}</td>
							<td><CopyButton text={inspected.ulid} /></td>
						</tr>
					</tbody>
				</table>
			</div>
			<p class="text-base-content/70 text-xs">UUID와 ULID는 둘 다 128비트라 서로 같은 값을 다른 표기로 바꿀 수 있습니다.</p>
		{/if}
	</div>
</section>
