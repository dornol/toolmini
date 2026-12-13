<script lang="ts">
	// Mermaid 다이어그램 편집기: 고치는 대로 그려 보고 SVG·PNG 로 저장하거나 Markdown 문서에 넣는다.
	import CopyButton from '#lib/CopyButton.svelte';
	import { EXAMPLES, renderMermaid, withInit, errorLine, sizedSvg } from '#lib/mermaid.js';

	let {
		code = $bindable(EXAMPLES[0].code),
		active = true,
		oninsert
	}: { code?: string; active?: boolean; oninsert?: (block: string) => void } = $props();

	let theme = $state<'default' | 'neutral' | 'dark' | 'forest' | 'base'>('default');
	let fit = $state(true);
	let svg = $state('');
	let error = $state('');
	let busy = $state(false);
	let pngBusy = $state(false);
	let gen = 0;

	const userInit = $derived(/^\s*(---[\s\S]*?---\s*)?%%\{\s*init/.test(code));
	const source = $derived(withInit(code, { theme }));

	// 고치는 동안 너무 자주 그리지 않게 잠깐 기다렸다가 그린다. 탭이 보일 때만 mermaid 를 불러온다
	$effect(() => {
		if (!active) return;
		const src = source;
		const my = ++gen;
		if (!src.trim()) {
			svg = '';
			error = '';
			return;
		}
		const t = setTimeout(async () => {
			busy = true;
			const r = await renderMermaid(src);
			if (my !== gen) return;
			busy = false;
			if ('svg' in r) {
				svg = r.svg;
				error = '';
			} else error = r.error; // 마지막으로 그린 그림은 남겨 둔다
		}, 250);
		return () => clearTimeout(t);
	});
	// mermaid 는 init 지시문을 떼고 줄을 세므로 그대로 쓴다
	const errLine = $derived(error ? errorLine(error) : null);

	function save(blob: Blob, name: string) {
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = name;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	}
	const kind = $derived(/^\s*(?:%%\{[\s\S]*?\}%%\s*)?(\w+)/.exec(code)?.[1] ?? 'diagram');
	function saveSvg() {
		save(new Blob([sizedSvg(svg).svg], { type: 'image/svg+xml' }), `${kind}.svg`);
	}
	/** PNG: 캔버스가 오염되지 않게 HTML 글상자(foreignObject) 없이 다시 그린 뒤 2배로 */
	async function savePng() {
		pngBusy = true;
		try {
			const r = await renderMermaid(withInit(code, { theme, htmlLabels: false, flowchart: { htmlLabels: false } }));
			if (!('svg' in r)) throw new Error(r.error);
			const s = sizedSvg(r.svg, 2);
			const img = new Image();
			img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s.svg);
			await img.decode();
			const c = document.createElement('canvas');
			c.width = s.width;
			c.height = s.height;
			const g = c.getContext('2d')!;
			g.fillStyle = theme === 'dark' ? '#1f2020' : '#ffffff';
			g.fillRect(0, 0, c.width, c.height);
			g.drawImage(img, 0, 0, s.width, s.height);
			const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
			if (!blob) throw new Error('PNG 를 만들지 못했습니다');
			save(blob, `${kind}.png`);
		} catch (e) {
			error = 'PNG 저장 실패: ' + (e instanceof Error ? e.message : String(e));
		} finally {
			pngBusy = false;
		}
	}
	const block = $derived('```mermaid\n' + code.trim() + '\n```\n');
</script>

<section class="panel rounded-tl-none" aria-labelledby="mmd-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="mmd-h" class="font-semibold">Mermaid 다이어그램</h2>
			<select
				class="select select-sm w-auto"
				aria-label="예시"
				onchange={(e) => {
					const i = +(e.currentTarget as HTMLSelectElement).value;
					if (i >= 0) code = EXAMPLES[i].code;
					(e.currentTarget as HTMLSelectElement).value = '-1';
				}}
			>
				<option value="-1">예시 불러오기…</option>
				{#each EXAMPLES as ex, i (i)}<option value={i}>{ex.name}</option>{/each}
			</select>
			<select class="select select-sm w-auto" bind:value={theme} aria-label="테마" disabled={userInit} title={userInit ? '글에 %%{init} 이 있어 그 설정을 따릅니다' : ''}>
				<option value="default">기본</option>
				<option value="neutral">흑백</option>
				<option value="forest">초록</option>
				<option value="dark">어두운</option>
				<option value="base">base</option>
			</select>
			<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={fit} /> 화면에 맞추기</label>
			<span class="flex-1"></span>
			<CopyButton text={block} label="Markdown 블록 복사" />
			<button class="btn btn-sm" onclick={saveSvg} disabled={!svg}>SVG 저장</button>
			<button class="btn btn-sm" onclick={savePng} disabled={!svg || pngBusy}>{pngBusy ? 'PNG 만드는 중…' : 'PNG 저장'}</button>
			{#if oninsert}<button class="btn btn-sm btn-primary" onclick={() => oninsert(block)} disabled={!code.trim()}>문서에 넣기</button>{/if}
		</div>
		<div class="grid gap-4 lg:h-[calc(100vh-300px)] lg:min-h-[480px] lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
			<textarea
				class="editor textarea bg-base-100 h-[50vh] w-full resize-none p-4 font-mono text-sm leading-relaxed lg:h-full"
				bind:value={code}
				spellcheck="false"
				aria-label="Mermaid 코드"
				id="mmd-code"
			></textarea>
			<div class="flex min-h-0 flex-col gap-2 lg:h-full">
				{#if error}
					<div role="alert" class="alert alert-warning alert-soft flex-none py-2 text-xs" id="mmd-error">
						<span><strong>{errLine ? `${errLine}번째 줄 근처 ` : ''}문법 오류</strong> — {error.split('\n').slice(0, 4).join(' ')}{svg ? ' (아래는 마지막으로 그린 그림)' : ''}</span>
					</div>
				{/if}
				<div class="border-base-300 rounded-box relative h-[50vh] flex-1 overflow-auto border p-4 lg:h-auto lg:min-h-0 {theme === 'dark' && !userInit ? 'bg-[#1f2020]' : 'bg-white'}" id="mmd-view" class:fit>
					{#if busy && !svg}<span class="loading loading-spinner loading-sm absolute top-3 right-3"></span>{/if}
					<!-- mermaid 가 securityLevel 'strict' 로 만든 SVG. 맞추지 않으면 원래 크기(px)로 -->
					{@html fit || !svg ? svg : sizedSvg(svg).svg}
				</div>
				<p class="text-base-content/60 flex-none text-xs">
					<a class="link" href="https://mermaid.js.org/intro/syntax-reference.html" target="_blank" rel="noopener">문법 안내 (mermaid.js.org)</a> · 그리는 것은 모두 브라우저 안에서. PNG 는 2배 크기로 저장합니다.
				</p>
			</div>
		</div>
	</div>
</section>

<style>
	/* 가로·세로 모두 상자 안에 들어오게 (작은 그림은 키우지 않는다: mermaid 가 넣은 max-width 를 그대로 둠) */
	#mmd-view.fit :global(svg) {
		display: block;
		height: 100%;
		margin: 0 auto;
	}
</style>
