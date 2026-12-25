<script lang="ts">
	import { onFileHandoff } from '#lib/handoff.js';
	import { tabFromUrl, writeTabUrl } from '#lib/tab-url.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as A from '#lib/ascii.js';
	import * as Art from '#lib/asciiart.js';
	import { onMount } from 'svelte';

	type Tab = 'table' | 'convert' | 'keys' | 'art';
	let tab = $state<Tab>('table');

	// ── ASCII 아트 ──
	let artText = $state('Hello 2026');
	let bo = $state<Art.BannerOptions>({ ...Art.DEFAULT_BANNER });
	const bannerOut = $derived(Art.banner(artText, bo));
	const PREFIXES: [string, string][] = [
		['', '없음'],
		['// ', '// (Java·JS)'],
		['# ', '# (셸·YAML·Python)'],
		['-- ', '-- (SQL)'],
		[' * ', ' * (블록 주석)']
	];
	let ao = $state<Art.ArtOptions>({ ...Art.DEFAULT_ART, cols: 72 });
	let img = $state.raw<{ px: Uint8ClampedArray; w: number; h: number; name: string; scaled: boolean } | null>(null);
	let imgError = $state('');
	const artOut = $derived(img ? Art.imageToAscii(img.px, img.w, img.h, ao) : null);
	const MAX_SIDE = 1600;
	onFileHandoff('ascii', (h) => {
		setTab('art');
		loadImage(h.file, h.file.name);
	});
	async function loadImage(file: Blob, name: string) {
		imgError = '';
		try {
			const bmp = await createImageBitmap(file);
			// 아주 큰 그림은 먼저 줄인다 (글자 칸은 많아야 400개)
			const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
			const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
			const cv = new OffscreenCanvas(w, h);
			const ctx = cv.getContext('2d')!;
			ctx.drawImage(bmp, 0, 0, w, h);
			img = { px: ctx.getImageData(0, 0, w, h).data, w, h, name, scaled: k < 1 };
		} catch {
			imgError = '그림을 읽지 못했습니다 (PNG·JPEG·GIF·WebP·SVG)';
		}
	}
	function onImageFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (f) loadImage(f, f.name);
	}
	function onPaste(e: ClipboardEvent) {
		if (tab !== 'art') return;
		const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
		if (f) {
			e.preventDefault();
			loadImage(f, '붙여 넣은 그림');
		}
	}
	/** 견본: 밝기가 고르게 바뀌는 원 */
	function sampleImage() {
		const w = 160, h = 120;
		const px = new Uint8ClampedArray(w * h * 4);
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				const d = Math.hypot(x - 80, y - 60) / 55;
				const v = d < 1 ? Math.round(40 + 200 * (x / w) * (1 - d * 0.5)) : 255;
				px.set([v, v, v, 255], (y * w + x) * 4);
			}
		img = { px, w, h, name: '견본 (원)', scaled: false };
	}
	const TABS: [Tab, string][] = [
		['table', 'ASCII 표'],
		['convert', '문자 ↔ 코드'],
		['keys', '키 코드'],
		['art', 'ASCII 아트']
	];
	function setTab(t: Tab) {
		tab = t;
		writeTabUrl(t, 'table');
	}
	onMount(() => {
		tab = tabFromUrl(TABS.map(([k]) => k)) ?? tab;
	});

	// ── 표 ──
	let q = $state('');
	let range = $state<'ascii' | 'ext'>('ascii');
	type Kind = 'all' | A.Row['kind'] | 'letter';
	let kind = $state<Kind>('all');
	const KINDS: [Kind, string][] = [
		['all', '전체'],
		['control', '제어 문자'],
		['digit', '숫자'],
		['letter', '영문자'],
		['symbol', '기호·공백']
	];
	let rows = $derived.by(() => {
		let r = range === 'ascii' ? A.ASCII : A.EXTENDED;
		if (range === 'ascii' && kind !== 'all')
			r = r.filter((x) => (kind === 'letter' ? x.kind === 'upper' || x.kind === 'lower' : kind === 'symbol' ? x.kind === 'symbol' || x.kind === 'space' : x.kind === kind));
		return A.searchRows(q, r);
	});
	const utf8 = (n: number) => [...new TextEncoder().encode(String.fromCharCode(n))].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');

	// ── 변환 ──
	let text = $state('Hello, 한글 😀');
	let unit = $state<A.Unit>('cp');
	let outputs = $derived(A.FORMATS.filter((f) => f.units.includes(unit)).map((f) => ({ ...f, out: f.fn(text, unit), warn: f.note?.(text) ?? null })));
	let codes = $state('U+D55C \\uAE00 &#x1F600; 0x21');
	let base = $state<10 | 16 | 8 | 2>(10);
	let asBytes = $state(false);
	let decoded = $derived(A.decode(codes, { base, bytes: asBytes }));
	const UNITS: [A.Unit, string, string][] = [
		['cp', '코드포인트', '글자 하나에 숫자 하나 (😀 = U+1F600)'],
		['utf16', 'UTF-16', 'Java char · JS 문자열 단위. 😀 는 두 개(서로게이트 쌍)'],
		['utf8', 'UTF-8 바이트', '파일·네트워크에 실리는 바이트. 한글은 3바이트']
	];

	// ── 키 코드 ──
	type KeyInfo = { key: string; code: string; keyCode: number; location: number; mods: string; repeat: boolean; composing: boolean; type: string };
	let last = $state<KeyInfo | null>(null);
	let log = $state<KeyInfo[]>([]);
	let keyBox = $state('');
	const LOC = ['표준', '왼쪽', '오른쪽', '숫자 키패드'];
	function onKey(e: KeyboardEvent) {
		const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean).join('+');
		const k: KeyInfo = { key: e.key, code: e.code, keyCode: e.keyCode, location: e.location, mods, repeat: e.repeat, composing: e.isComposing, type: e.type };
		last = k;
		log = [k, ...log].slice(0, 12);
		// 단축키가 브라우저 동작(뒤로 가기, 찾기 등)을 일으키지 않게. Tab·Esc 는 포커스 이동에 필요하니 둔다
		if (e.key !== 'Tab' && e.key !== 'Escape' && (e.ctrlKey || e.metaKey || e.altKey || /^F\d{1,2}$/.test(e.key))) e.preventDefault();
	}
	const showKey = (k: string) => (k === ' ' ? '" " (Space)' : k);
	let snippet = $derived(
		last
			? `window.addEventListener('keydown', (e) => {\n  if (e.isComposing) return; // 한글 입력 조합 중에는 무시\n  if (${[last.mods.includes('Ctrl') && 'e.ctrlKey', last.mods.includes('Meta') && 'e.metaKey', last.mods.includes('Alt') && 'e.altKey', last.mods.includes('Shift') && 'e.shiftKey'].filter(Boolean).concat(`e.key === ${JSON.stringify(last.key)}`).join(' && ')}) {\n    e.preventDefault();\n    // ...\n  }\n});`
			: ''
	);
</script>

<h1 class="page-title">ASCII · 문자 코드</h1>
<p class="page-lead">ASCII 표(제어 문자 이름·이스케이프·Ctrl 키), 글자를 10진·16진·\u·&#x;·%XX 로 바꾸고 되돌리기, 키보드 이벤트의 key·code·keyCode 를 확인하고, 글자 배너·그림을 ASCII 아트로 만듭니다.</p>

<svelte:window onpaste={onPaste} />

<div role="tablist" class="tabs tabs-lift">
	{#each TABS as [k, l] (k)}
		<button role="tab" aria-selected={tab === k} class={['tab', { 'tab-active': tab === k }]} onclick={() => setTab(k)}>{l}</button>
	{/each}
</div>

{#if tab === 'table'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<input id="ascii-q" type="search" class="input input-sm w-full sm:w-64" placeholder="A, 65, 0x1b, ^C, \n, esc, 줄바꿈" aria-label="ASCII 검색" bind:value={q} />
				<div class="join" role="group" aria-label="범위">
					<button class="btn btn-sm join-item {range === 'ascii' ? 'btn-neutral' : ''}" aria-pressed={range === 'ascii'} onclick={() => (range = 'ascii')}>0–127 ASCII</button>
					<button class="btn btn-sm join-item {range === 'ext' ? 'btn-neutral' : ''}" aria-pressed={range === 'ext'} onclick={() => (range = 'ext')}>128–255 Latin-1 · Windows-1252</button>
				</div>
			</div>
			{#if range === 'ascii'}
				<div class="flex flex-wrap gap-1" role="group" aria-label="종류">
					{#each KINDS as [k, l] (k)}
						<button class="btn btn-xs {kind === k ? 'btn-primary' : 'btn-ghost border-base-300'}" aria-pressed={kind === k} onclick={() => (kind = k)}>{l}</button>
					{/each}
				</div>
			{:else}
				<p class="text-base-content/70 text-sm">
					128 이상은 ASCII 가 아닙니다. 같은 바이트라도 ISO-8859-1(Latin-1)과 Windows-1252 는 0x80–0x9F 가 다릅니다. "깨진 모양"은 그 글자를 UTF-8 로 저장한 파일을 Windows-1252(또는 Latin-1)로 잘못 열었을 때 보이는 글자입니다 — <code>Ã©</code> 가 보이면 원래 <code>é</code> 입니다.
				</p>
			{/if}
			<div class="overflow-x-auto">
				{#if range === 'ascii'}
					<table class="table table-sm table-pin-rows" id="ascii-table">
						<thead><tr><th>10진</th><th>16진</th><th>8진</th><th>2진</th><th>문자</th><th>이름</th><th>이스케이프 · Ctrl</th><th>HTML</th></tr></thead>
						<tbody class="font-mono">
							{#each rows as r (r.dec)}
								<tr class="hover:bg-base-200">
									<td>{r.dec}</td>
									<td>{r.hex}</td>
									<td>{r.oct}</td>
									<td class="text-base-content/70">{r.bin}</td>
									<td class="font-semibold {r.kind === 'control' || r.kind === 'space' ? 'text-info' : 'text-base'}">{r.char}</td>
									<td class="font-sans text-xs">
										{#if r.ctrl}<span class="font-medium">{r.ctrl.name}</span>{#if r.ctrl.ko}<span class="text-base-content/70"> — {r.ctrl.ko}</span>{/if}{:else if r.kind === 'space'}Space{/if}
									</td>
									<td>{[r.ctrl?.esc, r.caret].filter(Boolean).join('  ')}</td>
									<td class="text-base-content/70">{r.entity ?? ''}</td>
								</tr>
							{:else}
								<tr><td colspan="8" class="text-base-content/70 text-center font-sans">맞는 문자가 없습니다.</td></tr>
							{/each}
						</tbody>
					</table>
				{:else}
					<table class="table table-sm table-pin-rows" id="ext-table">
						<thead><tr><th>10진</th><th>16진</th><th>Latin-1</th><th>Windows-1252</th><th>HTML</th><th>UTF-8 바이트</th><th>깨진 모양</th></tr></thead>
						<tbody class="font-mono">
							{#each rows as r (r.dec)}
								<tr class="hover:bg-base-200">
									<td>{r.dec}</td>
									<td>{r.hex}</td>
									<td class="font-semibold">{r.dec < 160 ? '(제어)' : r.char}</td>
									<td class={r.cp1252 !== undefined ? 'text-warning font-semibold' : 'text-base-content/70'}>{r.cp1252 !== undefined ? r.cp1252 || '(정의 안 됨)' : '같음'}</td>
									<td class="text-base-content/70">{r.entity ?? ''}</td>
									<td>{r.dec >= 160 ? utf8(r.dec) : ''}</td>
									<td>{r.mojibake ?? ''}</td>
								</tr>
							{:else}
								<tr><td colspan="7" class="text-base-content/70 text-center font-sans">맞는 문자가 없습니다.</td></tr>
							{/each}
						</tbody>
					</table>
				{/if}
			</div>
			<p class="text-base-content/70 text-xs">
				대문자와 소문자는 32(0x20) 차이라 <code>c ^ 0x20</code> 으로 바뀝니다. 숫자 글자는 <code>c - '0'</code>(48)로 값이 됩니다. Ctrl+글자는 그 글자의 코드에서 64 를 뺀 제어 문자입니다(Ctrl+C = 3). Java 문자열 이스케이프는 <code>\b \t \n \f \r</code> 만 있고 나머지는 <code>\u001b</code> 처럼 씁니다.
			</p>
		</div>
	</section>
{:else if tab === 'convert'}
	<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
		<section class="panel rounded-tl-none mb-0">
			<div class="card-body gap-3">
				<h2 class="section-title mb-0">문자 → 코드</h2>
				<textarea id="conv-text" aria-label="변환할 문자열" class="textarea h-20 w-full" bind:value={text}></textarea>
				<div class="join" role="group" aria-label="단위">
					{#each UNITS as [u, l, tip] (u)}
						<button class="btn btn-sm join-item {unit === u ? 'btn-neutral' : ''}" aria-pressed={unit === u} title={tip} onclick={() => (unit = u)}>{l}</button>
					{/each}
				</div>
				<p class="text-base-content/70 -mt-1 text-xs">{UNITS.find((x) => x[0] === unit)?.[2]}</p>
				<dl class="space-y-2" id="conv-out">
					{#each outputs as o (o.key)}
						<div>
							<dt class="flex items-center gap-2 text-xs font-semibold">{o.label}<span class="ml-auto"><CopyButton text={o.out} /></span></dt>
							<dd class="output mt-1 text-xs" data-fmt={o.key}>{o.out}</dd>
							{#if o.warn}<dd class="text-warning mt-1 text-xs">{o.warn}</dd>{/if}
						</div>
					{/each}
				</dl>
				<p class="text-base-content/70 text-xs">글자마다 이름·범주·보이지 않는 문자를 보려면 <a class="link" href="../text/">문자열 · 한글 도구</a>의 유니코드 검사를, EUC-KR 바이트나 Java byte[] 는 <a class="link" href="../bytes/">바이트 변환</a>을 쓰세요.</p>
			</div>
		</section>
		<section class="panel mb-0">
			<div class="card-body gap-3">
				<h2 class="section-title mb-0">코드 → 문자</h2>
				<textarea id="conv-codes" aria-label="코드" class="textarea h-20 w-full font-mono" bind:value={codes}></textarea>
				<p class="text-base-content/70 -mt-1 text-xs">U+AC00 · 가 · \u&#123;1F600&#125; · &amp;#xAC00; · &amp;#44032; · &amp;amp; · %EA%B0%80 · \xEA · 0x41 · 0b1000001 을 섞어 써도 됩니다. \x 와 %XX 는 UTF-8 바이트로 읽습니다.</p>
				<div class="flex flex-wrap items-center gap-3 text-sm">
					<label class="flex items-center gap-2">
						접두사 없는 숫자
						<select id="conv-base" class="select select-sm w-28" bind:value={base}>
							<option value={10}>10진수</option>
							<option value={16}>16진수</option>
							<option value={8}>8진수</option>
							<option value={2}>2진수</option>
						</select>
					</label>
					<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={asBytes} /> 숫자를 UTF-8 바이트로 읽기</label>
				</div>
				{#if decoded.error}<div role="alert" class="alert alert-error alert-soft py-2 text-sm">{decoded.error}</div>{/if}
				<div class="flex items-center gap-2">
					<h3 class="text-xs font-semibold">결과</h3>
					<span class="ml-auto"><CopyButton text={decoded.text} /></span>
				</div>
				<p class="output text-lg" id="conv-result">{decoded.text}</p>
				{#if decoded.tokens.length}
					<div class="flex flex-wrap gap-1" id="conv-tokens">
						{#each decoded.tokens.slice(0, 200) as t, i (i)}
							<span class="badge badge-sm {t.error ? 'badge-error' : 'badge-ghost'} font-mono" title={t.error ?? t.note ?? ''}>{t.src} → {t.cp !== undefined ? A.codeLabel(t.cp) : '?'}</span>
						{/each}
					</div>
				{/if}
			</div>
		</section>
	</div>
{:else if tab === 'art'}
	<section class="panel rounded-tl-none" aria-labelledby="banner-h">
		<div class="card-body gap-3">
			<h2 class="card-title" id="banner-h">글자 배너</h2>
			<div class="flex flex-wrap items-end gap-3">
				<label class="flex min-w-56 flex-1 flex-col gap-1 text-sm"><span>글자 <span class="text-base-content/60">(영문·숫자·기호, 여러 줄 가능)</span></span><textarea id="banner-in" class="textarea h-16 w-full font-mono" bind:value={artText} spellcheck="false"></textarea></label>
				<label class="flex flex-col gap-1 text-sm"><span>칠하기</span>
					<select id="banner-fill" class="select select-sm w-32" bind:value={bo.fill}>
						<option value="█">█ 블록</option>
						<option value="#"># 샵</option>
						<option value="*">* 별</option>
						<option value="self">그 글자로</option>
					</select>
				</label>
				<label class="flex flex-col gap-1 text-sm"><span>글자 간격</span><input type="number" min="0" max="4" class="input input-sm w-20" bind:value={bo.gap} /></label>
				<label class="flex flex-col gap-1 text-sm"><span>주석 머리</span>
					<select class="select select-sm w-44" bind:value={bo.prefix} id="banner-prefix">{#each PREFIXES as [v, l] (v)}<option value={v}>{l}</option>{/each}</select>
				</label>
				<span class="ml-auto"><CopyButton text={bannerOut.text} /></span>
			</div>
			{#if bannerOut.unsupported.length}<p class="text-warning text-sm" id="banner-unsupported">글꼴에 없는 글자는 ? 로 그렸습니다: {bannerOut.unsupported.join(' ')}</p>{/if}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 긴 결과는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<pre class="output overflow-x-auto break-normal! whitespace-pre! leading-tight" id="banner-out" tabindex="0" aria-label="배너">{bannerOut.text}</pre>
			<p class="text-base-content/70 text-xs">Spring Boot 는 <code>src/main/resources/banner.txt</code> 에 넣으면 시작할 때 찍힙니다. 너비 {bannerOut.width}칸.</p>
		</div>
	</section>
	<section class="panel" aria-labelledby="img-art-h">
		<div class="card-body gap-3">
			<h2 class="card-title" id="img-art-h">그림 → ASCII</h2>
			<div class="flex flex-wrap items-end gap-3">
				<label class="flex flex-col gap-1 text-sm"><span>그림 <span class="text-base-content/60">(파일 선택 또는 Ctrl+V)</span></span><input id="art-file" type="file" accept="image/*" class="file-input file-input-sm" onchange={onImageFile} /></label>
				<button class="btn btn-sm" onclick={sampleImage}>견본 그림</button>
				<label class="flex flex-col gap-1 text-sm"><span>글자 수 (가로)</span><input id="art-cols" type="number" min="4" max="400" class="input input-sm w-24" bind:value={ao.cols} /></label>
				<label class="flex flex-col gap-1 text-sm"><span>글자 단계</span>
					<select id="art-ramp" class="select select-sm w-44" bind:value={ao.ramp}>
						<option value="standard">기본 (@%#*+=-:.)</option>
						<option value="blocks">블록 (█▓▒░)</option>
						<option value="detailed">자세히 (70단계)</option>
						<option value="braille">점자 (⣿, 2×4 점)</option>
					</select>
				</label>
				{#if ao.ramp === 'braille'}<label class="flex flex-col gap-1 text-sm"><span>점 기준 밝기</span><input type="range" min="1" max="254" class="range range-xs w-32" bind:value={ao.threshold} aria-label="점 기준 밝기" /></label>{/if}
				<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={ao.invert} id="art-invert" /> 반전 (어두운 화면용)</label>
				{#if artOut}<span class="ml-auto"><CopyButton text={artOut.text} /></span>{/if}
			</div>
			{#if imgError}<p class="text-error text-sm" role="alert">{imgError}</p>{/if}
			{#if artOut && img}
				<p class="text-base-content/70 text-xs" id="art-info">{img.name} · {img.w}×{img.h}{img.scaled ? ' (먼저 줄임)' : ''} → {artOut.cols}×{artOut.rows} 글자</p>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 긴 결과는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="output overflow-x-auto break-normal! whitespace-pre! text-[10px] leading-[1.15]" id="art-out" tabindex="0" aria-label="ASCII 아트">{artOut.text}</pre>
			{/if}
			<p class="text-base-content/70 text-xs">투명한 곳은 흰 배경에 합성하고 밝기(ITU-R 601)로 바꾼 뒤 Pillow 의 <code>Image.BOX</code> 와 같은 셈으로 줄입니다. 고정폭 글꼴의 글자 칸이 세로로 긴 만큼 줄 수를 절반으로 잡습니다. 그림은 이 브라우저 밖으로 보내지 않습니다.</p>
		</div>
	</section>
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<label class="text-sm" for="key-input">여기를 누르고 키를 눌러 보세요</label>
			<input id="key-input" class="input input-lg w-full font-mono" autocomplete="off" placeholder="아무 키나 누르기 (한글 입력도 됩니다)" bind:value={keyBox} onkeydown={onKey} />
			{#if last}
				<div class="grid grid-cols-2 gap-2 sm:grid-cols-4" id="key-last">
					{#each [['e.key', showKey(last.key)], ['e.code', last.code || '(없음)'], ['e.keyCode', String(last.keyCode)], ['조합 키', last.mods || '없음'], ['e.location', `${last.location} (${LOC[last.location]})`], ['e.repeat', String(last.repeat)], ['e.isComposing', String(last.composing)]] as [k, v] (k)}
						<div class="bg-base-200 rounded-box p-3">
							<div class="text-base-content/70 text-xs">{k}</div>
							<div class="font-mono text-lg font-semibold break-all" data-k={k}>{v}</div>
						</div>
					{/each}
				</div>
				{#if last.keyCode === 229 || last.composing}
					<div role="note" class="alert alert-warning alert-soft text-sm">
						한글 입력기가 조합 중인 키입니다 (keyCode 229, isComposing true). Enter 로 전송하는 입력창에서 마지막 글자가 두 번 들어가거나 전송이 두 번 되는 문제가 여기서 생깁니다. <code>if (e.isComposing) return;</code> 으로 걸러 내세요.
					</div>
				{/if}
				<div class="flex items-center gap-2">
					<h2 class="text-sm font-semibold">이 키를 처리하는 코드</h2>
					<span class="ml-auto"><CopyButton text={snippet} /></span>
				</div>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="output overflow-x-auto break-normal! whitespace-pre! text-xs" id="key-snippet" tabindex="0" aria-label="키 처리 코드">{snippet}</pre>
				<div class="overflow-x-auto">
					<table class="table table-sm" id="key-log">
						<thead><tr><th>key</th><th>code</th><th>keyCode</th><th>조합 키</th><th>위치</th><th>조합 중</th></tr></thead>
						<tbody class="font-mono">
							{#each log as k, i (i)}
								<tr><td>{showKey(k.key)}</td><td>{k.code}</td><td>{k.keyCode}</td><td>{k.mods}</td><td class="font-sans">{LOC[k.location]}</td><td>{k.composing ? '예' : ''}</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
			<p class="text-base-content/70 text-xs">
				<b>key</b> 는 입력된 글자(배열·Shift 에 따라 a, A, ㅁ), <b>code</b> 는 물리 키 위치(KeyA, 배열과 상관없음)입니다. 단축키는 code 로, 글자 입력은 key 로 처리하세요. keyCode 는 오래된 속성(deprecated)이라 새 코드에서는 쓰지 마세요.
			</p>
		</div>
	</section>
{/if}
