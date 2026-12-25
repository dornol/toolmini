<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { onHandoff } from '#lib/handoff.js';
	import { resolve } from '$app/paths';
	import CopyButton from '#lib/CopyButton.svelte';
	import { uuidv4, uuidv7, createUlidGenerator, inspectId } from '#lib/ids.js';
	import { formatZoned, relativeKo, KST } from '#lib/time.js';
	import * as N from '#lib/nanoid.js';

	type Kind = 'v4' | 'v7' | 'ulid' | 'nanoid';
	const KINDS: { value: Kind; label: string; desc: string }[] = [
		{ value: 'v4', label: 'UUID v4', desc: '완전 랜덤' },
		{ value: 'v7', label: 'UUID v7', desc: '시간순 정렬 (DB 키 권장)' },
		{ value: 'ulid', label: 'ULID', desc: '시간순 정렬, 26자, URL-safe' },
		{ value: 'nanoid', label: 'NanoID', desc: '짧은 랜덤 ID — 알파벳·길이를 정해서 (npm nanoid 와 같은 방식)' }
	];

	let kind = $state<Kind>('v4');

	urlTab(['v4', 'v7', 'ulid', 'nanoid'], () => kind, (t) => ((kind = t), generate()));
	let count = $state(5);
	let upper = $state(false);
	let hyphens = $state(true);
	let monotonic = $state(true);
	let list = $state<string[]>([]);
	let nAlpha = $state(N.URL_ALPHABET);
	let nSize = $state(21);
	let nRate = $state(1000);
	const nErr = $derived(N.alphabetError(nAlpha));
	const nCol = $derived(nErr ? null : N.collision([...nAlpha].length, Math.max(1, Number(nSize) || 1)));

	const nextUlid = createUlidGenerator();

	function generate() {
		const n = Math.min(Math.max(1, Number(count) || 1), 1000);
		if (kind === 'nanoid' && nErr) return;
		const size = Math.min(Math.max(1, Number(nSize) || 21), 256);
		list = Array.from({ length: n }, () => (kind === 'v4' ? uuidv4() : kind === 'v7' ? uuidv7() : kind === 'nanoid' ? N.nanoid(size, nAlpha) : nextUlid(monotonic)));
	}

	let shown = $derived(
		list.map((u) => {
			if (kind === 'ulid' || kind === 'nanoid') return u; // ULID 표준 표기는 대문자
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
<p class="page-lead">UUID v4 · v7, ULID, NanoID 를 생성하고, 붙여넣은 ID에서 버전·생성 시각을 읽어냅니다.</p>

<section class="panel">
	<div class="card-body">
		<div class="flex flex-wrap items-center gap-4">
			<div role="tablist" class="tabs tabs-box tabs-sm">
				{#each KINDS as k (k.value)}
					<button role="tab" aria-selected={kind === k.value} class={['tab', { 'tab-active': kind === k.value }]} onclick={() => ((kind = k.value), generate())}>{k.label}</button>
				{/each}
			</div>
			<span class="text-base-content/70 text-sm">{KINDS.find((k) => k.value === kind)?.desc}</span>
		</div>
		<div class="flex flex-wrap items-center gap-4">
			<label class="input input-sm w-32">
				<span class="label">개수</span>
				<input type="number" min="1" max="1000" bind:value={count} aria-label="개수" />
			</label>
			{#if kind === 'nanoid'}
				<label class="input input-sm w-28"><span class="label">길이</span><input type="number" min="1" max="256" bind:value={nSize} aria-label="길이" id="nano-size" /></label>
				<select class="select select-sm w-auto" aria-label="알파벳 고르기" onchange={(e) => ((nAlpha = (e.currentTarget as HTMLSelectElement).value), generate())}>
					{#each N.ALPHABETS as a (a.id)}<option value={a.chars} selected={a.chars === nAlpha}>{a.label}</option>{/each}
				</select>
			{:else if kind === 'ulid'}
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
		{#if kind === 'nanoid'}
			<label class="input input-sm w-full font-mono"><span class="label">알파벳</span><input bind:value={nAlpha} aria-label="알파벳" id="nano-alpha" spellcheck="false" /></label>
			{#if nErr}<p class="text-error text-sm" role="alert">{nErr}</p>{:else if nCol}
				<p class="text-sm" id="nano-collision">
					{[...nAlpha].length}자 알파벳 × {nSize}자 = <b>{nCol.bits.toFixed(1)}비트</b> (UUID v4 는 122비트). 충돌 확률 1% 까지 약 <b>{N.koCount(nCol.ids)}개</b> —
					초당 <input type="number" min="1" class="input input-xs w-24" bind:value={nRate} aria-label="초당 개수" />개씩이면 {N.koDuration(nCol.ids / Math.max(1, Number(nRate) || 1))}
				</p>
				<p class="text-base-content/70 text-xs">마스크로 바이트를 잘라 범위 밖은 버리므로(거부 샘플링) 글자마다 확률이 같습니다. 같은 바이트 열이면 npm nanoid 5 의 customRandom 과 같은 ID 가 나오는 것을 확인했습니다. Java 는 <code>com.aventrix.jnanoid:jnanoid</code> 의 <code>NanoIdUtils.randomNanoId(random, alphabet, size)</code>.</p>
			{/if}
		{/if}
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
