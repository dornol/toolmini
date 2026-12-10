<script lang="ts" module>
	export type ChartPoint = { t: number; v: number; label?: string };
	export type ChartSeries = { name: string; slot: 1 | 2 | 3; mark: 'line' | 'dot'; points: ChartPoint[] };
</script>

<script lang="ts">
	/**
	 * 시간(초) × 값 그래프. 축은 하나, 계열은 최대 3개(범례 + 표시), 가로선(기준값) 하나.
	 * 마우스·터치를 올리면 가장 가까운 점의 값을 보여 준다. 색은 CSS light-dark() 로 테마를 따른다.
	 */
	let {
		series,
		unit,
		title,
		ref,
		log = false,
		height = 220
	}: { series: ChartSeries[]; unit: string; title: string; ref?: { v: number; label: string }; log?: boolean; height?: number } = $props();

	let width = $state(640);
	const pad = { l: 52, r: 12, t: 10, b: 28 };

	const all = $derived(series.flatMap((s) => s.points));
	// Math.max(...arr) 는 점이 아주 많으면 호출 스택을 넘으므로 reduce
	// reduce 에 Math.min 을 그대로 넘기면 index·배열까지 인자로 받아 NaN 이 된다: 두 값만 넘긴다
	const fold = (xs: number[], f: (a: number, b: number) => number, init: number) => xs.reduce((acc, x) => f(acc, x), init);
	const tMin = $derived(all.length ? fold(all.map((p) => p.t), Math.min, Infinity) : 0);
	const tMax = $derived(all.length ? fold(all.map((p) => p.t), Math.max, -Infinity) : 1);
	const vMaxRaw = $derived(fold(all.map((p) => p.v), Math.max, Math.max(ref?.v ?? 0, 0)));
	const vMinPos = $derived(Math.max(1e-3, fold(all.filter((p) => p.v > 0).map((p) => p.v), Math.min, vMaxRaw || 1)));

	function niceMax(v: number) {
		if (v <= 0) return 1;
		const e = 10 ** Math.floor(Math.log10(v));
		const n = v / e;
		return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * e;
	}
	const vMax = $derived(niceMax(vMaxRaw * 1.02));
	const logLo = $derived(10 ** Math.floor(Math.log10(vMinPos)));
	const logHi = $derived(10 ** Math.ceil(Math.log10(Math.max(vMaxRaw, logLo * 10))));

	const x = (t: number) => pad.l + ((t - tMin) / (tMax - tMin || 1)) * (width - pad.l - pad.r);
	const y = (v: number) => {
		const h = height - pad.t - pad.b;
		if (log) {
			const lv = Math.log10(Math.max(v, logLo));
			return pad.t + h - ((lv - Math.log10(logLo)) / (Math.log10(logHi) - Math.log10(logLo))) * h;
		}
		return pad.t + h - (v / vMax) * h;
	};

	const yTicks = $derived.by(() => {
		if (log) {
			const out: number[] = [];
			for (let v = logLo; v <= logHi * 1.001; v *= 10) out.push(v);
			return out;
		}
		return [0, 0.25, 0.5, 0.75, 1].map((f) => f * vMax);
	});
	const xTicks = $derived.by(() => {
		const span = tMax - tMin || 1;
		const steps = [0.001, 0.01, 0.1, 0.5, 1, 5, 10, 30, 60, 300, 600, 1800, 3600, 7200, 21600, 43200, 86400];
		const step = steps.find((s) => span / s <= 6) ?? 86400;
		const out: number[] = [];
		for (let t = Math.ceil(tMin / step) * step; t <= tMax; t += step) out.push(t);
		return out;
	});
	const fmtV = (v: number) => (v === 0 ? '0' : v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v >= 0.01 ? v.toFixed(3) : v.toPrecision(2));
	function fmtT(t: number) {
		if (t < 60) return `${+t.toFixed(t < 1 ? 3 : 1)}s`;
		if (t < 3600) return `${Math.floor(t / 60)}m${Math.round(t % 60) ? Math.round(t % 60) + 's' : ''}`;
		return `${Math.floor(t / 3600)}h${Math.floor((t % 3600) / 60) ? Math.floor((t % 3600) / 60) + 'm' : ''}`;
	}

	const linePath = (pts: ChartPoint[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');

	// ── 마우스 위치의 가장 가까운 점 ──
	let hover = $state<{ px: number; items: { s: ChartSeries; p: ChartPoint }[] } | null>(null);
	let svgEl: SVGSVGElement;
	function nearest(pts: ChartPoint[], t: number) {
		let lo = 0, hi = pts.length - 1;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (pts[mid].t < t) lo = mid + 1;
			else hi = mid;
		}
		const a = pts[Math.max(0, lo - 1)], b = pts[lo];
		return !a ? b : !b ? a : Math.abs(a.t - t) <= Math.abs(b.t - t) ? a : b;
	}
	function move(e: PointerEvent) {
		const r = svgEl.getBoundingClientRect();
		const px = ((e.clientX - r.left) / r.width) * width;
		if (px < pad.l || px > width - pad.r) {
			hover = null;
			return;
		}
		const t = tMin + ((px - pad.l) / (width - pad.l - pad.r)) * (tMax - tMin);
		const items = series.filter((s) => s.points.length).map((s) => ({ s, p: nearest(s.points, t) }));
		// 가장 가까운 시각의 점들만
		const best = Math.min(...items.map((i) => Math.abs(i.p.t - t)));
		hover = { px, items: items.filter((i) => Math.abs(i.p.t - t) <= best + (tMax - tMin) / 200) };
	}
</script>

<div class="tchart w-full min-w-0" role="group" aria-label={title}>
	<div class="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
		<span class="font-medium">{title}</span>
		{#if series.length > 1}
			<span class="flex flex-wrap gap-3 text-xs" aria-hidden="true">
				{#each series as s (s.name)}
					<span class="flex items-center gap-1">
						{#if s.mark === 'line'}<svg width="16" height="8"><line x1="0" y1="4" x2="16" y2="4" class="s{s.slot}-stroke" stroke-width="2" /></svg>
						{:else}<svg width="10" height="10"><circle cx="5" cy="5" r="4" class="s{s.slot}-fill" /></svg>{/if}
						{s.name}
					</span>
				{/each}
			</span>
		{/if}
	</div>
	<div class="relative w-full" bind:clientWidth={width}>
		<svg bind:this={svgEl} viewBox="0 0 {width} {height}" width="100%" {height} role="img" aria-label="{title}: {series.map((s) => `${s.name} ${s.points.length}개`).join(', ')}" onpointermove={move} onpointerleave={() => (hover = null)}>
			{#each yTicks as v (v)}
				<line x1={pad.l} x2={width - pad.r} y1={y(v)} y2={y(v)} class="grid" />
				<text x={pad.l - 6} y={y(v)} dy="0.32em" text-anchor="end" class="tick">{fmtV(v)}</text>
			{/each}
			<text x="4" y={pad.t + 2} dy="0.7em" class="tick">{unit}</text>
			{#each xTicks as t (t)}
				<text x={x(t)} y={height - 8} text-anchor="middle" class="tick">{fmtT(t)}</text>
			{/each}
			{#if ref && (!log || ref.v > 0)}
				<line x1={pad.l} x2={width - pad.r} y1={y(ref.v)} y2={y(ref.v)} class="ref" />
				<text x={width - pad.r - 4} y={y(ref.v) - 4} text-anchor="end" class="tick">{ref.label}</text>
			{/if}
			{#each series as s (s.name)}
				{#if s.mark === 'line'}
					<path d={linePath(s.points)} fill="none" class="s{s.slot}-stroke" stroke-width="2" stroke-linejoin="round" />
				{:else}
					<g class="s{s.slot}-fill">
						{#each s.points as p, i (i)}<circle cx={x(p.t)} cy={y(p.v)} r="2.5" />{/each}
					</g>
				{/if}
			{/each}
			{#if hover}
				<line x1={hover.px} x2={hover.px} y1={pad.t} y2={height - pad.b} class="cross" />
				{#each hover.items as h (h.s.name)}
					<circle cx={x(h.p.t)} cy={y(h.p.v)} r="5" class="s{h.s.slot}-fill hot" />
				{/each}
			{/if}
		</svg>
		{#if hover && hover.items.length}
			<div class="tip" style:left="{Math.min(hover.px + 12, width - 200)}px" role="status">
				<div class="font-mono">{fmtT(hover.items[0].p.t)}</div>
				{#each hover.items as h (h.s.name)}
					<div>{h.s.name}: <strong>{fmtV(h.p.v)}{unit}</strong>{#if h.p.label}<span class="opacity-70"> · {h.p.label}</span>{/if}</div>
				{/each}
			</div>
		{/if}
	</div>
</div>

<style>
	.tchart {
		--s1: light-dark(#257de0, #338ced);
		--s2: light-dark(#f47230, #e76624);
		--s3: light-dark(#00b894, #00a888);
		margin: 0;
	}
	svg {
		display: block;
		touch-action: pan-y;
	}
	.grid {
		stroke: color-mix(in oklab, var(--color-base-content) 10%, transparent);
	}
	.ref {
		stroke: color-mix(in oklab, var(--color-base-content) 55%, transparent);
		stroke-dasharray: 4 4;
	}
	.cross {
		stroke: color-mix(in oklab, var(--color-base-content) 35%, transparent);
	}
	.tick {
		font-size: 11px;
		fill: color-mix(in oklab, var(--color-base-content) 70%, transparent);
	}
	.s1-stroke {
		stroke: var(--s1);
	}
	.s2-stroke {
		stroke: var(--s2);
	}
	.s3-stroke {
		stroke: var(--s3);
	}
	.s1-fill {
		fill: var(--s1);
	}
	.s2-fill {
		fill: var(--s2);
	}
	.s3-fill {
		fill: var(--s3);
	}
	.hot {
		stroke: var(--color-base-100);
		stroke-width: 2;
	}
	.tip {
		position: absolute;
		top: 4px;
		pointer-events: none;
		background: var(--color-base-100);
		border: 1px solid color-mix(in oklab, var(--color-base-content) 15%, transparent);
		border-radius: 6px;
		padding: 4px 8px;
		font-size: 12px;
		box-shadow: 0 2px 8px rgb(0 0 0 / 0.12);
		max-width: 260px;
	}
</style>
