<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import CopyButton from '#lib/CopyButton.svelte';
	import { KST, parseInstant, splitNs, formatZoned, epochIn, relativeKo, UNIT_LABEL, type Unit } from '#lib/time.js';

	let now = $state(Date.now());
	let paused = $state(false);
	let input = $state('');
	let unit = $state<Unit | 'auto'>('auto');
	let inputZone = $state(KST);
	let extraZone = $state('America/New_York');

	let zones = $state<string[]>([KST, 'UTC', 'America/New_York', 'Europe/London', 'Asia/Tokyo']);
	let localZone = $state('UTC');

	onMount(() => {
		localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		try {
			zones = Intl.supportedValuesOf('timeZone');
			if (!zones.includes('UTC')) zones = ['UTC', ...zones];
		} catch {
			/* 구형 브라우저: 기본 목록 유지 */
		}
		// 다른 도구에서 ?q= 로 넘겨줄 수 있음
		const q = page.url.searchParams.get('q');
		input = q ?? String(Math.floor(Date.now() / 1000));
		const id = setInterval(() => {
			if (!paused) now = Date.now();
		}, 250);
		return () => clearInterval(id);
	});

	let result = $derived.by(() => {
		if (!input.trim()) return null;
		try {
			const inst = parseInstant(input, unit, inputZone);
			const { ms, subMs } = splitNs(inst.ns);
			if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) throw new Error('표현할 수 있는 범위를 벗어났습니다 (±275,760년)');
			return { ...inst, ms, subMs };
		} catch (e) {
			return { error: (e as Error).message };
		}
	});

	let rows = $derived.by(() => {
		if (!result || 'error' in result) return [];
		const frac = result.subMs.replace(/0+$/, '');
		const list = [
			{ label: 'KST (한국)', zone: KST },
			{ label: 'UTC', zone: 'UTC' }
		];
		if (localZone !== KST && localZone !== 'UTC') list.push({ label: `로컬 (${localZone})`, zone: localZone });
		if (![KST, 'UTC', localZone].includes(extraZone)) list.push({ label: extraZone, zone: extraZone });
		return list.map((r) => ({ ...r, z: formatZoned(result.ms, r.zone, frac) }));
	});

	let epochs = $derived.by(() => {
		if (!result || 'error' in result) return [];
		return (['s', 'ms', 'us', 'ns'] as Unit[]).map((u) => ({ unit: u, value: epochIn(result.ns, u) }));
	});

	let nowKst = $derived(formatZoned(now, KST));
	const set = (v: string) => (input = v);

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('timestamp', (h) => {
		input = h.text.trim();
	});
</script>

<h1 class="page-title">타임스탬프 변환기</h1>
<p class="page-lead">Unix 타임스탬프 ↔ 날짜. 초·밀리초·마이크로초·나노초를 자릿수로 자동 감지하고, KST를 기본으로 여러 시간대를 함께 보여줍니다.</p>

<section class="panel">
	<div class="card-body py-4">
		<div class="flex flex-wrap items-center gap-x-6 gap-y-2">
			<div>
				<div class="text-base-content/70 text-xs">현재 시각 (KST)</div>
				<div class="font-mono text-lg font-semibold tabular-nums">{nowKst.date} {nowKst.time.slice(0, 8)} <span class="text-base-content/70 text-sm">({nowKst.weekday})</span></div>
			</div>
			<div>
				<div class="text-base-content/70 text-xs">Unix 초</div>
				<div class="flex items-center gap-1 font-mono text-lg tabular-nums">{Math.floor(now / 1000)} <CopyButton text={String(Math.floor(now / 1000))} /></div>
			</div>
			<div>
				<div class="text-base-content/70 text-xs">Unix 밀리초</div>
				<div class="flex items-center gap-1 font-mono text-lg tabular-nums">{now} <CopyButton text={String(now)} /></div>
			</div>
			<span class="flex-1"></span>
			<button class="btn btn-sm btn-ghost" onclick={() => (paused = !paused)}>{paused ? '▶ 재개' : '⏸ 멈춤'}</button>
			<button class="btn btn-sm" onclick={() => set(String(now))}>↓ 입력으로</button>
		</div>
	</div>
</section>

<section class="panel">
	<div class="card-body">
		<fieldset class="fieldset">
			<legend class="fieldset-legend">타임스탬프 또는 날짜</legend>
			<input
				id="ts-input"
				type="text"
				class="input input-lg w-full font-mono {result && 'error' in result ? 'input-error' : ''}"
				bind:value={input}
				placeholder="1733752800 · 1733752800123 · 2026-12-09 23:00:00 · 2026-12-09T14:00:00Z"
			/>
			{#if result && 'error' in result}
				<p class="label text-error">{result.error}</p>
			{:else if result}
				<p class="label">인식: <span class="badge badge-sm badge-soft badge-primary">{result.detected}</span></p>
			{/if}
		</fieldset>
		<div class="flex flex-wrap items-end gap-4">
			<fieldset class="fieldset py-0">
				<legend class="fieldset-legend">숫자 단위</legend>
				<select id="unit" aria-label="숫자 단위" class="select select-sm w-auto" bind:value={unit}>
					<option value="auto">자동 감지</option>
					{#each Object.entries(UNIT_LABEL) as [u, l] (u)}<option value={u}>{l}</option>{/each}
				</select>
			</fieldset>
			<fieldset class="fieldset py-0">
				<legend class="fieldset-legend">오프셋 없는 날짜의 기준 시간대</legend>
				<select id="input-zone" aria-label="오프셋 없는 날짜의 기준 시간대" class="select select-sm w-56" bind:value={inputZone}>
					{#each zones as z (z)}<option value={z}>{z}</option>{/each}
				</select>
			</fieldset>
			<div class="flex flex-wrap gap-1 pb-1">
				<button class="btn btn-xs btn-ghost" onclick={() => set('now')}>지금</button>
				<button class="btn btn-xs btn-ghost" onclick={() => set('0')}>Epoch 0</button>
				<button class="btn btn-xs btn-ghost" onclick={() => set('2147483647')}>2038 문제</button>
			</div>
		</div>
	</div>
</section>

{#if result && !('error' in result)}
	<section class="panel">
		<div class="card-body">
			<div class="flex flex-wrap items-center gap-3">
				<h2 class="card-title">날짜</h2>
				<span class="badge badge-ghost">{relativeKo(result.ms, now)}</span>
				<span class="flex-1"></span>
				<label class="text-base-content/70 flex items-center gap-2 text-sm">
					시간대 추가
					<select id="extra-zone" class="select select-xs w-52" bind:value={extraZone}>
						{#each zones as z (z)}<option value={z}>{z}</option>{/each}
					</select>
				</label>
			</div>
			<div class="overflow-x-auto">
				<table class="table table-sm">
					<thead><tr><th>시간대</th><th>날짜 · 시각</th><th>ISO 8601</th><th>RFC 2822</th></tr></thead>
					<tbody>
						{#each rows as r (r.zone)}
							<tr class="hover:bg-base-200">
								<th class="whitespace-nowrap">{r.label}</th>
								<td class="font-mono whitespace-nowrap">{r.z.date} {r.z.time} <span class="text-base-content/70">({r.z.weekday})</span></td>
								<td class="font-mono whitespace-nowrap"><span class="mr-1">{r.z.iso}</span><CopyButton text={r.z.iso} /></td>
								<td class="font-mono text-xs whitespace-nowrap">{r.z.rfc2822}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>
	</section>

	<section class="panel">
		<div class="card-body">
			<h2 class="card-title">Unix 타임스탬프</h2>
			<div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
				{#each epochs as e (e.unit)}
					<div class="bg-base-200 rounded-box p-3">
						<div class="text-base-content/70 flex items-center text-xs">
							<span class="flex-1">{UNIT_LABEL[e.unit]} ({e.unit})</span>
							<CopyButton text={e.value} />
						</div>
						<div class="epoch-{e.unit} mt-1 font-mono text-sm break-all">{e.value}</div>
					</div>
				{/each}
			</div>
			{#if Math.abs(result.ms) > 2147483647000}
				<p class="text-warning text-xs">⚠ 32비트 signed 초(int32) 범위를 벗어납니다 — 2038년 문제 영향 대상</p>
			{/if}
		</div>
	</section>
{/if}
