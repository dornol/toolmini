<script lang="ts">
	import { onDestroy } from 'svelte';
	import { cleanSvg } from '#lib/hwp.js';
	import type { PageInfo, RenderReq, RenderRes } from './render.worker';

	let { bytes, restricted, fileName }: { bytes: Uint8Array; restricted: boolean; fileName: string } = $props();

	// 한 번 받은 뒤로는 묻지 않고 바로 연다 (브라우저 캐시에 있음)
	const FLAG = 'toolmini-rhwp-ready';
	let approved = $state(typeof localStorage !== 'undefined' && localStorage.getItem(FLAG) === '1');
	let phase = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
	let error = $state('');
	let pages = $state.raw<PageInfo[]>([]);
	let svgs = $state.raw<Map<number, string>>(new Map());
	let failed = $state.raw<Set<number>>(new Set());
	let fit = $state(true);
	let openMs = $state(0);
	let worker: Worker | null = null;
	const asked = new Set<number>();
	let waiters: (() => void)[] = [];

	function send(m: RenderReq, transfer: Transferable[] = []) {
		worker!.postMessage(m, transfer);
	}

	function start() {
		approved = true;
		phase = 'loading';
		error = '';
		if (!worker) {
			worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' });
			worker.onmessage = (e: MessageEvent<RenderRes>) => onMsg(e.data);
			worker.onerror = (e) => {
				phase = 'error';
				error = `원본 보기를 준비하지 못했습니다: ${e.message || '워커 오류'}`;
			};
		}
		pages = [];
		svgs = new Map();
		failed = new Set();
		asked.clear();
		send({ type: 'open', bytes: bytes.slice() });
	}

	function onMsg(m: RenderRes) {
		if (m.type === 'opened') {
			localStorage.setItem(FLAG, '1');
			pages = m.pages;
			openMs = m.ms;
			phase = 'ready';
		} else if (m.type === 'page') {
			svgs = new Map(svgs).set(m.n, cleanSvg(m.svg, `p${m.n}`));
			flush();
		} else if (m.stage === 'page' && m.n !== undefined) {
			failed = new Set(failed).add(m.n);
			flush();
		} else {
			phase = 'error';
			error = m.stage === 'load' ? `해석기를 받지 못했습니다: ${m.message}` : `이 문서는 원본 보기로 그리지 못했습니다: ${m.message}`;
		}
	}

	function flush() {
		if (pages.every((_, i) => svgs.has(i) || failed.has(i))) {
			for (const w of waiters) w();
			waiters = [];
		}
	}

	function want(n: number) {
		if (asked.has(n)) return;
		asked.add(n);
		send({ type: 'page', n });
	}

	/** 화면 가까이 온 쪽만 그린다 */
	/** 화면 가까이 오면 그 쪽을 그린다 (attachment) */
	function lazy(n: number) {
		return (node: HTMLElement) => {
			const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && want(n), { rootMargin: '600px 0px' });
			io.observe(node);
			return () => io.disconnect();
		};
	}

	// 파일이 바뀌면 다시 연다
	$effect(() => {
		void bytes;
		if (approved) start();
	});

	onDestroy(() => {
		worker?.terminate();
	});

	async function printAll() {
		pages.forEach((_, i) => want(i));
		if (!pages.every((_, i) => svgs.has(i) || failed.has(i))) await new Promise<void>((r) => waiters.push(r));
		const w = pages[0];
		const frame = document.createElement('iframe');
		frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
		document.body.appendChild(frame);
		const d = frame.contentDocument!;
		d.open();
		d.write(
			`<!doctype html><meta charset="utf-8"><title>${fileName.replace(/[<&]/g, '')}</title><style>@page{size:${(w.width / 96) * 25.4}mm ${(w.height / 96) * 25.4}mm;margin:0}body{margin:0}.pg{break-after:page;width:100%}.pg svg{display:block;width:100%;height:auto}</style>` +
				pages.map((_, i) => `<div class="pg">${svgs.get(i) ?? ''}</div>`).join('')
		);
		d.close();
		frame.contentWindow!.focus();
		frame.contentWindow!.print();
		setTimeout(() => frame.remove(), 1000);
	}

	const hasEq = $derived([...svgs.values()].some((s) => s.includes('HyhwpEQ')));
	const MB = 11;
</script>

<div class="flex flex-col gap-3">
	{#if phase === 'idle'}
		<div class="flex flex-wrap items-center gap-3">
			<p class="text-sm">
				쪽 모양·글꼴 크기·표 테두리·배경색까지 원본에 가깝게 그립니다. 그리는 엔진(rhwp)이 커서 처음 한 번 약 {MB}MB 를 받습니다.
			</p>
			<button class="btn btn-primary btn-sm" onclick={start}>원본 보기 준비 (약 {MB}MB)</button>
		</div>
	{:else if phase === 'loading'}
		<p class="text-sm" aria-live="polite"><span class="loading loading-spinner loading-xs"></span> 원본 보기 준비 중… (처음엔 약 {MB}MB 를 받습니다)</p>
	{:else if phase === 'error'}
		<div role="alert" class="alert alert-error alert-soft text-sm">
			{error}
			<button class="btn btn-xs" onclick={start}>다시</button>
		</div>
	{:else}
		<div class="flex flex-wrap items-center gap-2 text-sm">
			<span class="text-base-content/70" aria-live="polite">{pages.length}쪽 · 여는 데 {Math.round(openMs)}ms</span>
			<div class="join ml-auto">
				<button class={['btn btn-xs join-item', { 'btn-active': fit }]} aria-pressed={fit} onclick={() => (fit = true)}>폭 맞춤</button>
				<button class={['btn btn-xs join-item', { 'btn-active': !fit }]} aria-pressed={!fit} onclick={() => (fit = false)}>실제 크기</button>
			</div>
			{#if !restricted}
				<button class="btn btn-xs" onclick={printAll}>인쇄 · PDF로 저장</button>
			{/if}
		</div>
		{#if restricted}
			<p class="text-base-content/70 text-xs">배포용 문서라 보기만 됩니다 (글자 선택·복사·인쇄를 막아 둔 문서).</p>
		{/if}
		{#if hasEq}
			<p class="text-base-content/70 text-xs">수식은 한컴 수식 글꼴(HyhwpEQ)이 설치된 컴퓨터에서만 제대로 보입니다. 없으면 네모로 보일 수 있습니다.</p>
		{/if}
		<div id="hwp-pages" class={['bg-base-300 rounded-box flex flex-col items-center gap-4 overflow-x-auto p-4', { 'select-none': restricted }]} oncopy={(e) => restricted && e.preventDefault()}>
			{#each pages as pg, i (i)}
				<div
					class="hwp-page bg-white shadow"
					style:width={fit ? '100%' : `${pg.width}px`}
					style:max-width={fit ? `${pg.width}px` : 'none'}
					style:aspect-ratio="{pg.width} / {pg.height}"
					{@attach lazy(i)}
					role="group"
					aria-label="{i + 1}쪽"
				>
					{#if svgs.has(i)}
						{@html svgs.get(i)}
					{:else if failed.has(i)}
						<p class="p-4 text-sm text-red-700">{i + 1}쪽을 그리지 못했습니다.</p>
					{/if}
				</div>
			{/each}
		</div>
	{/if}
</div>

<style>
	.hwp-page :global(.hwp-page-svg) {
		display: block;
		width: 100%;
		height: 100%;
	}
	/* 종이는 테마와 상관없이 흰색 (문서 글자색이 검정이라) */
	.hwp-page {
		color-scheme: light;
	}
</style>
