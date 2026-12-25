<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import { onMount } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as C from '#lib/color.js';
	import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down';

	function tryParse(s: string) {
		try {
			return { ok: true as const, ...C.parse(s) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	}

	// ── 변환 ──
	let input = $state('#6d28d9');
	let parsed = $derived(tryParse(input));
	let rgb = $derived(parsed.ok ? parsed.rgb : null);
	let hex = $derived(rgb ? C.toHex(rgb) : '#000000');
	let swatch = $derived(rgb ? C.formats(rgb).find((f) => f.key === 'rgb')!.value : 'transparent');
	let fmts = $derived(rgb ? C.formats(rgb) : []);
	let outOfGamut = $derived(rgb ? !C.inGamut(rgb) : false);
	let named = $derived(rgb ? C.nearestNamed(rgb) : null);
	let palette = $derived(rgb ? C.scale(rgb) : []);
	const EXAMPLES = ['#6d28d9', 'rgb(14 165 233)', 'hsl(152 60% 40%)', 'oklch(70% 0.25 145)', 'tomato', '0xFF2196F3'];

	// ── 대비 ──
	let fgText = $state('#64748b');
	let bgText = $state('#ffffff');
	let fg = $derived(tryParse(fgText));
	let bg = $derived(tryParse(bgText));
	let ratio = $derived(fg.ok && bg.ok ? C.contrast(fg.rgb, bg.rgb) : null);
	/** WCAG는 반올림하지 않고 비교한다. 표시는 소수 둘째 자리에서 내림 (4.499 → 4.49) */
	let ratioText = $derived(ratio === null ? '–' : (Math.floor(ratio * 100) / 100).toFixed(2));
	const CHECKS = [
		{ key: 'aa', label: 'AA 본문', need: 4.5, desc: '일반 크기 글자' },
		{ key: 'aa-large', label: 'AA 큰 글자', need: 3, desc: '24px 이상 또는 굵게 18.66px 이상' },
		{ key: 'aaa', label: 'AAA 본문', need: 7, desc: '더 엄격한 기준' },
		{ key: 'aaa-large', label: 'AAA 큰 글자', need: 4.5, desc: '' },
		{ key: 'ui', label: 'UI 요소', need: 3, desc: '아이콘·입력칸 테두리·포커스 표시 (1.4.11)' }
	];
	let target = $state(4.5);
	let suggestion = $derived(fg.ok && bg.ok && ratio !== null && ratio < target ? C.suggest(fg.rgb, bg.rgb, target) : null);
	let fgCss = $derived(fg.ok ? C.formats(fg.rgb)[1].value : 'transparent');
	let bgCss = $derived(bg.ok ? C.formats(bg.rgb)[1].value : 'transparent');

	function swap() {
		[fgText, bgText] = [bgText, fgText];
	}

	onMount(() => {
		const q = new URLSearchParams(location.search);
		if (q.get('c')) input = q.get('c')!;
		if (q.get('fg')) fgText = q.get('fg')!;
		if (q.get('bg')) bgText = q.get('bg')!;
	});

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('color', (h) => {
		input = h.text.trim();
	});
</script>

{#snippet picker(value: string, set: (s: string) => void, label: string)}
	<input
		type="color"
		class="rounded-field border-base-300 h-10 w-12 shrink-0 cursor-pointer border bg-transparent p-0.5"
		aria-label={label}
		value={value}
		oninput={(e) => set(e.currentTarget.value)}
	/>
{/snippet}

{#snippet sug(label: string, s: C.Rgb | null)}
	{#if s && bg.ok}
		{const h = $derived(C.toHex(s))}
		<div class="bg-base-100 rounded-field border-base-300 flex items-center gap-3 border p-2 pr-3" data-suggest={label}>
			<span class="rounded-field grid h-10 w-16 place-items-center text-sm font-semibold" style:background={bgCss} style:color={h}>가나</span>
			<span>
				<span class="block font-mono text-sm">{h}</span>
				<span class="text-base-content/70 block text-xs">{label} · {(Math.floor(C.contrast(s, bg.rgb) * 100) / 100).toFixed(2)}:1</span>
			</span>
			<button class="btn btn-xs" onclick={() => (fgText = h)}>적용</button>
		</div>
	{/if}
{/snippet}

<h1 class="page-title">색상 변환 · 대비 검사</h1>
<p class="page-lead">HEX·RGB·HSL·OKLCH·Lab 등 CSS 색 표기를 서로 바꾸고, 글자색과 배경색의 WCAG 대비를 확인합니다.</p>

<section class="panel">
	<div class="card-body gap-4">
		<div class="flex flex-wrap items-start gap-4">
			<div
				class="checker rounded-box border-base-300 size-28 shrink-0 overflow-hidden border"
				role="img"
				aria-label="색 미리보기 {rgb ? hex : ''}"
			>
				<div class="size-full" style:background={swatch} id="swatch"></div>
			</div>
			<div class="min-w-0 flex-1 space-y-2">
				<label class="fieldset-legend pt-0" for="color-input">색 (CSS 표기, 이름, 0xAARRGGBB)</label>
				<div class="flex gap-2">
					<input
						id="color-input"
						class="input min-w-0 flex-1 font-mono {parsed.ok ? '' : 'input-error'}"
						bind:value={input}
						spellcheck="false"
						autocomplete="off"
					/>
					{@render picker(rgb ? C.toHex(rgb, false) : '#000000', (s) => (input = s), '색 고르기')}
				</div>
				{#if !parsed.ok}<p class="text-error text-sm" role="alert">{parsed.error}</p>{/if}
				<div class="flex flex-wrap gap-1.5">
					{#each EXAMPLES as ex (ex)}
						<button class="btn btn-xs btn-ghost border-base-300 font-mono font-normal" onclick={() => (input = ex)}>{ex}</button>
					{/each}
				</div>
				{#if named}
					<p class="text-base-content/70 text-sm">
						가장 가까운 이름 있는 색:
						<button class="link font-mono" onclick={() => (input = named.name)}>{named.name}</button>
						{#if named.distance < 0.002}(같은 색){/if}
					</p>
				{/if}
			</div>
		</div>

		{#if outOfGamut && rgb}
			<div class="alert alert-soft alert-warning text-sm" role="status" id="gamut-note">
				<span>
					sRGB 범위를 벗어난 색입니다{C.inP3(rgb) ? ' (Display P3 안에는 들어갑니다)' : ''}. HEX·RGB·HSL 값은 명도와 색상을 유지한 채 채도를 줄인
					가장 가까운 색입니다 (CSS Color 4 색역 매핑).
				</span>
			</div>
		{/if}

		{#if rgb}
			<table class="table table-sm" id="formats">
				<tbody>
					{#each fmts as f (f.key)}
						<tr data-fmt={f.key}>
							<th class="w-36 font-normal">{f.label}</th>
							<td class="font-mono text-sm break-all">
								{f.value}
								{#if f.note}<span class="text-base-content/70 block font-sans text-xs">{f.note}</span>{/if}
							</td>
							<td class="w-0"><CopyButton text={f.value} /></td>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}
	</div>
</section>

{#if palette.length}
	<section class="panel">
		<div class="card-body">
			<h2 class="card-title text-base">명도 단계 (OKLCH)</h2>
			<p class="text-base-content/70 text-sm">색상은 그대로 두고 명도만 고르게 나눈 50~950 단계입니다. 누르면 그 색으로 바뀝니다.</p>
			<div class="grid grid-cols-6 gap-2 sm:grid-cols-11" id="palette">
				{#each palette as p (p.step)}
					{const h = $derived(C.toHex(p.color))}
					<button class="group text-left" onclick={() => (input = h)} aria-label="{p.step} {h}">
						<span class="rounded-field border-base-300 block h-12 border" style:background={h}></span>
						<span class="mt-1 block text-xs font-semibold">{p.step}</span>
						<span class="text-base-content/70 block font-mono text-[11px] group-hover:underline">{h}</span>
					</button>
				{/each}
			</div>
		</div>
	</section>
{/if}

<section class="panel">
	<div class="card-body gap-4">
		<h2 class="card-title text-base">대비 검사 (WCAG 2.2)</h2>
		<div class="grid items-end gap-3 md:grid-cols-[1fr_auto_1fr]">
			<div>
				<label class="fieldset-legend" for="fg-input">글자색</label>
				<div class="flex gap-2">
					<input id="fg-input" class="input min-w-0 flex-1 font-mono {fg.ok ? '' : 'input-error'}" bind:value={fgText} spellcheck="false" />
					{@render picker(fg.ok ? C.toHex(fg.rgb, false) : '#000000', (s) => (fgText = s), '글자색 고르기')}
				</div>
			</div>
			<button class="btn btn-ghost btn-square border-base-300 mb-0.5" aria-label="글자색과 배경색 바꾸기" onclick={swap}>
				<ArrowUpDown class="size-4 md:rotate-90" aria-hidden="true" />
			</button>
			<div>
				<label class="fieldset-legend" for="bg-input">배경색</label>
				<div class="flex gap-2">
					<input id="bg-input" class="input min-w-0 flex-1 font-mono {bg.ok ? '' : 'input-error'}" bind:value={bgText} spellcheck="false" />
					{@render picker(bg.ok ? C.toHex(bg.rgb, false) : '#ffffff', (s) => (bgText = s), '배경색 고르기')}
				</div>
			</div>
		</div>
		{#if !fg.ok}<p class="text-error text-sm">글자색: {fg.error}</p>{/if}
		{#if !bg.ok}<p class="text-error text-sm">배경색: {bg.error}</p>{/if}

		{#if ratio !== null}
			<div class="grid gap-4 md:grid-cols-[1fr_16rem]">
				<div class="checker rounded-box border-base-300 overflow-hidden border">
					<div class="space-y-2 p-5" style:background={bgCss} style:color={fgCss} id="preview">
						<p class="text-2xl font-bold">큰 글자 미리보기 24px</p>
						<p>본문 크기 글자입니다. 다람쥐 헌 쳇바퀴에 타고파. The quick brown fox jumps over the lazy dog.</p>
						<p class="text-sm">작은 글자 14px — 보조 설명이나 캡션</p>
					</div>
				</div>
				<div>
					<p class="text-base-content/70 text-sm">대비</p>
					<p class="font-mono text-4xl font-bold" id="ratio">{ratioText}<span class="text-base-content/70 text-xl">:1</span></p>
					<ul class="mt-3 space-y-1.5" id="checks">
						{#each CHECKS as c (c.key)}
							{const ok = $derived(ratio >= c.need)}
							<li class="flex items-center gap-2 text-sm" data-check={c.key}>
								<span class="badge badge-sm badge-soft w-14 justify-center {ok ? 'badge-success' : 'badge-error'}">{ok ? '통과' : '미달'}</span>
								<span>{c.label}</span>
								<span class="text-base-content/70 ml-auto font-mono text-xs">{c.need}:1</span>
							</li>
						{/each}
					</ul>
				</div>
			</div>

			<div class="flex flex-wrap items-center gap-2">
				<span class="text-sm">맞출 기준</span>
				<div class="join">
					{#each [3, 4.5, 7] as t (t)}
						<button class="btn btn-xs join-item {target === t ? 'btn-primary' : ''}" aria-pressed={target === t} onclick={() => (target = t)}>{t}:1</button>
					{/each}
				</div>
			</div>
			{#if suggestion}
				<div class="bg-base-200 rounded-box p-4" id="suggest">
					<p class="mb-2 text-sm">
						{target}:1을 넘는 가장 가까운 글자색 (OKLCH에서 명도만 조정해 색상은 유지):
					</p>
					<div class="flex flex-wrap gap-3">
						{@render sug('어둡게', suggestion.darker)}
						{@render sug('밝게', suggestion.lighter)}
						{#if !suggestion.darker && !suggestion.lighter}
							<p class="text-sm">이 배경에서는 명도만 바꿔서는 {target}:1을 만들 수 없습니다. 배경색을 바꿔 보세요.</p>
						{/if}
					</div>
				</div>
			{:else if ratio >= target}
				<p class="text-success text-sm">이미 {target}:1 기준을 넘습니다.</p>
			{/if}
			<p class="text-base-content/70 text-xs">
				반투명 색은 배경 위에 합성한 결과로 계산합니다 (배경이 반투명이면 흰 바탕 위에 먼저 합성). WCAG는 비율을 반올림하지 않으므로 4.499:1은 4.5:1 기준에 미달입니다.
			</p>
		{/if}
	</div>
</section>

<style>
	/* 반투명 색을 알아볼 수 있게 체크무늬 바탕 */
	.checker {
		background-color: #fff;
		background-image:
			linear-gradient(45deg, #ddd 25%, transparent 25%), linear-gradient(-45deg, #ddd 25%, transparent 25%),
			linear-gradient(45deg, transparent 75%, #ddd 75%), linear-gradient(-45deg, transparent 75%, #ddd 75%);
		background-size: 16px 16px;
		background-position:
			0 0,
			0 8px,
			8px -8px,
			-8px 0;
	}
</style>
