<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import * as G from '#lib/imggen.js';
	import type { Format } from '#lib/imggen.js';
	import { saveFile } from '#lib/download.js';
	import { writeZip } from '#lib/zip.js';
	import { tabFromUrl, writeTabUrl } from '#lib/tab-url.js';
	import Dices from '@lucide/svelte/icons/dices';
	import Download from '@lucide/svelte/icons/download';

	const TABS = ['placeholder', 'pattern', 'avatar', 'upload'] as const;
	type Tab = (typeof TABS)[number];
	const TAB_LABEL: Record<Tab, string> = { placeholder: '자리 표시 그림', pattern: '무늬 · 배경', avatar: '아바타', upload: '업로드 시험 파일' };
	let tab = $state<Tab>('placeholder');
	function setTab(t: Tab) {
		tab = t;
		writeTabUrl(t, TABS[0]);
	}
	onMount(() => {
		const t = tabFromUrl(TABS);
		if (t) tab = t;
	});

	type Made = { bytes: Uint8Array; name: string; mime: string; url: string; w: number; h: number };
	/** 파일을 만들어 미리 보기 주소까지 (이전 주소는 놓아 준다) */
	function made(prev: Made | null, bytes: Uint8Array, name: string, mime: string, w: number, h: number): Made {
		if (prev) URL.revokeObjectURL(prev.url);
		return { bytes, name, mime, url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime })), w, h };
	}
	// 내려받기는 octet-stream 으로 (Firefox 는 image/webp 를 받지 않고 여는 일이 있다)
	const save = (m: Made) => saveFile(m.bytes as BlobPart, m.name);
	async function saveZip(files: { name: string; data: Uint8Array | string }[], name: string) {
		saveFile((await writeZip(files)) as BlobPart, name, 'application/zip');
	}
	const randomSeed = () => Math.random().toString(36).slice(2, 8);

	// ── 자리 표시 ──
	let phW = $state(800), phH = $state(600), phBg = $state('#cccccc'), phFg = $state('#555555'), phText = $state(''), phCross = $state(false), phBorder = $state(false);
	let phFmt = $state<Format>('png'), phQ = $state(85);
	let ph = $state<Made | null>(null), phError = $state('');
	const phUnsupported = $derived(G.unsupportedChars(phText));
	const phOpts = $derived<G.PlaceholderOptions>({ w: phW, h: phH, bg: phBg, fg: phFg, text: phText.trim() || undefined, cross: phCross, border: phBorder });
	$effect(() => {
		const o = phOpts, f = phFmt, q = phQ;
		try {
			const img = G.placeholder(o);
			const info = G.fmtInfo(f);
			ph = made(untrack(() => ph), G.encode(img, f, { quality: q }), `placeholder-${o.w}x${o.h}.${info.ext}`, info.mime, img.w, img.h);
			phError = '';
		} catch (e) {
			phError = (e as Error).message;
		}
	});
	let phList = $state('320x240, 640x480, 1280x720, 1920x1080');
	const phParsed = $derived(G.parseDimsList(phList));
	async function phZip() {
		const info = G.fmtInfo(phFmt);
		const files = phParsed.ok.map((d) => ({ name: `placeholder-${d.w}x${d.h}.${info.ext}`, data: G.encode(G.placeholder({ ...phOpts, w: d.w, h: d.h, text: phOpts.text }), phFmt, { quality: phQ }) }));
		await saveZip(files, `placeholders-${info.ext}.zip`);
	}

	// ── 무늬 ──
	let paKind = $state<G.PatternKind>('noise'), paW = $state(1200), paH = $state(630), paSeed = $state('toolmini'), paPalette = $state('auto'), paCell = $state(0);
	let paCustom = $state(['#0f172a', '#2563eb', '#f0abfc']);
	let paFmt = $state<Format>('png'), paQ = $state(85), paCount = $state(6);
	let pa = $state<Made | null>(null), paError = $state('');
	const paColors = $derived(paPalette === 'auto' ? undefined : paPalette === 'custom' ? paCustom : G.PALETTES[+paPalette]);
	const paOpts = $derived<G.PatternOptions>({ kind: paKind, w: paW, h: paH, seed: paSeed, colors: paColors, cell: paCell || undefined });
	$effect(() => {
		const o = paOpts, f = paFmt, q = paQ;
		try {
			const img = G.pattern(o);
			const info = G.fmtInfo(f);
			pa = made(untrack(() => pa), G.encode(img, f, { quality: q }), `${o.kind}-${o.seed}-${o.w}x${o.h}.${info.ext}`, info.mime, img.w, img.h);
			paError = '';
		} catch (e) {
			paError = (e as Error).message;
		}
	});
	async function paZip() {
		const info = G.fmtInfo(paFmt);
		const files = Array.from({ length: Math.min(50, Math.max(1, paCount)) }, (_, i) => {
			const seed = `${paSeed}-${i + 1}`;
			return { name: `${paKind}-${seed}.${info.ext}`, data: G.encode(G.pattern({ ...paOpts, seed }), paFmt, { quality: paQ }) };
		});
		await saveZip(files, `${paKind}-${paSeed}.zip`);
	}

	// ── 아바타 ──
	let idIn = $state('user@example.com'), idSize = $state(128);
	let idPng = $state<Made | null>(null);
	const idSvg = $derived(G.identiconSvg(idIn, idSize));
	$effect(() => {
		const s = idIn, n = idSize;
		if (!(n >= 8 && n <= 2048)) return;
		idPng = made(untrack(() => idPng), G.encode(G.identicon(s, n), 'png'), `identicon-${n}.png`, 'image/png', n, n);
	});
	let avName = $state('김민준'), avSize = $state(128), avShape = $state<G.AvatarShape>('circle');
	const avSvg = $derived(G.avatarSvg(avName, avSize, avShape));
	let avNames = $state('김민준\n이서연\n박지호\nJohn Smith\ndev@example.com');
	async function avZip() {
		const names = avNames.split('\n').map((s) => s.trim()).filter(Boolean);
		await saveZip(names.map((n, i) => ({ name: `avatar-${String(i + 1).padStart(2, '0')}.svg`, data: G.avatarSvg(n, avSize, avShape) })), 'avatars.zip');
	}
	async function idZip() {
		const names = avNames.split('\n').map((s) => s.trim()).filter(Boolean);
		await saveZip(names.map((n, i) => ({ name: `identicon-${String(i + 1).padStart(2, '0')}.png`, data: G.encode(G.identicon(n, idSize), 'png') })), 'identicons.zip');
	}
	/** SVG → PNG (글자는 이 브라우저의 글꼴로 그려진다) */
	async function svgToPng(svg: string, size: number, name: string) {
		const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
		try {
			const img = new Image();
			img.src = url;
			await img.decode();
			const c = document.createElement('canvas');
			c.width = c.height = size;
			c.getContext('2d')!.drawImage(img, 0, 0, size, size);
			const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
			if (blob) saveFile(blob, name);
		} finally {
			URL.revokeObjectURL(url);
		}
	}

	// ── 업로드 시험 ──
	let upFmt = $state<Format>('jpeg'), upLimit = $state('5MB'), upBinary = $state(true), upExact = $state('');
	const upBytes = $derived(G.parseByteSize(upLimit, upBinary));
	const upBase = $derived.by(() => {
		const img = G.pattern({ kind: 'noise', w: 640, h: 480, seed: 'upload' });
		G.drawCentered(img, 'UPLOAD TEST', [255, 255, 255, 255], 0.6, 0.15);
		return img;
	});
	const upNatural = $derived(upFmt === 'ico' ? 0 : G.encode(upBase, upFmt).length);
	const upSet = $derived(upBytes !== null && upFmt !== 'ico' ? G.limitSet(upBase, upFmt, upBytes).map((x) => ({ size: x.size, error: x.error })) : []);
	let upError = $state('');
	function saveSized(size: number) {
		upError = '';
		try {
			const info = G.fmtInfo(upFmt);
			saveFile(G.encode(upBase, upFmt, { padTo: size }) as BlobPart, `exact-${size}.${info.ext}`);
		} catch (e) {
			upError = (e as Error).message;
		}
	}
	async function saveLimitZip() {
		if (upBytes === null) return;
		const info = G.fmtInfo(upFmt);
		const set = G.limitSet(upBase, upFmt, upBytes).filter((x) => x.bytes);
		await saveZip(set.map((x) => ({ name: `${x.size === upBytes ? 'limit' : x.size < upBytes! ? 'under' : 'over'}-${x.size}.${info.ext}`, data: x.bytes! })), `limit-${upBytes}.zip`);
	}
	const upExactBytes = $derived(G.parseByteSize(upExact, upBinary));
	const springLimit = $derived(upBytes === null ? '' : upBytes % 1048576 === 0 ? `${upBytes / 1048576}MB` : upBytes % 1024 === 0 ? `${upBytes / 1024}KB` : `${upBytes}B`);
	const nginxLimit = $derived(upBytes === null ? '' : upBytes % 1048576 === 0 ? `${upBytes / 1048576}m` : upBytes % 1024 === 0 ? `${upBytes / 1024}k` : `${upBytes}`);

	async function saveOrientations() {
		const files: { name: string; data: Uint8Array }[] = [];
		for (let o = 1; o <= 8; o++) {
			const st = G.storeForOrientation(G.orientationUpright(o), o);
			files.push({ name: `orientation-${o}.jpg`, data: G.encode(st, 'jpeg', { quality: 90, exif: o }) });
			files.push({ name: `orientation-${o}.png`, data: G.encode(st, 'png', { exif: o }) });
		}
		await saveZip(files, 'exif-orientation-1-8.zip');
	}
	let odd = $state<G.OddFile[]>([]);
	function loadOdd() {
		if (!odd.length) odd = G.oddFiles();
	}
	const saveOdd = (f: G.OddFile) => saveFile(f.bytes as BlobPart, f.name, 'application/octet-stream');
	async function saveOddZip() {
		loadOdd();
		await saveZip(
			odd.map((f) => ({ name: f.name, data: f.bytes })),
			'upload-test-files.zip'
		);
	}
	const fmtLen = (n: number) => G.fmtBytes(n);
	const fakedata = resolve('/fakedata');
	const imageEdit = resolve('/image-edit');
</script>

<h1 class="page-title">테스트 이미지 생성</h1>
<p class="page-lead">
	자리 표시 그림, 무늬 배경, 아바타와 업로드 시험용 파일(정확한 바이트 수, EXIF 방향, CMYK·16비트·애니메이션·압축 폭탄·잘린 파일)을 만듭니다. 인코더를 직접 써서 어느 브라우저에서든 같은 시드면 바이트까지 같은 파일이 나오고, 만든 파일은 Pillow·ImageMagick·Java ImageIO 로 읽어 맞춰 두었습니다. 그림은 이 브라우저 안에서만 만듭니다. 글자·표 데이터는
	<a class="link" href={fakedata}>테스트 데이터</a>, 사진 변환·AVIF 는 <a class="link" href={imageEdit}>이미지 편집</a>에서.
</p>

<div role="tablist" class="tabs tabs-lift">
	{#each TABS as t (t)}
		<button role="tab" class={['tab', { 'tab-active': tab === t }]} aria-selected={tab === t} onclick={() => setTab(t)}>{TAB_LABEL[t]}</button>
	{/each}
</div>

{#snippet fmtPicker(value: Format, set: (f: Format) => void, q: number, setQ: (n: number) => void, id: string, noIco = false)}
	<label class="flex flex-col gap-1 text-sm"
		><span>형식</span>
		<select class="select select-sm w-auto" {id} value={value} onchange={(e) => set((e.currentTarget as HTMLSelectElement).value as Format)}>
			{#each G.FORMATS.filter((f) => !(noIco && f.id === 'ico')) as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
		</select></label
	>
	{#if value === 'jpeg'}<label class="flex flex-col gap-1 text-sm"><span>품질 {q}</span><input type="range" class="range range-xs w-32" min="10" max="100" value={q} oninput={(e) => setQ(+(e.currentTarget as HTMLInputElement).value)} aria-label="JPEG 품질" /></label>{/if}
{/snippet}

{#snippet preview(m: Made | null, error: string, id: string)}
	{#if error}
		<div role="alert" class="alert alert-error alert-soft text-sm" id="{id}-error">{error}</div>
	{:else if m}
		<div class="flex flex-wrap items-center gap-3 text-sm">
			<button class="btn btn-sm btn-primary" onclick={() => save(m)} id="{id}-save"><Download class="size-4" aria-hidden="true" />{m.name}</button>
			<span class="text-base-content/70" id="{id}-info">{m.w}×{m.h} · {fmtLen(m.bytes.length)}</span>
		</div>
		<div class="bg-base-200 rounded-box flex justify-center overflow-auto p-3" style="background-image: repeating-conic-gradient(#0000000d 0 25%, transparent 0 50%); background-size: 16px 16px">
			<img src={m.url} alt="만든 그림 미리 보기" class="max-h-96 max-w-full object-contain" style="image-rendering: {m.w <= 64 ? 'pixelated' : 'auto'}" />
		</div>
	{/if}
{/snippet}

{#if tab === 'placeholder'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-end gap-3">
				<label class="flex flex-col gap-1 text-sm"><span>너비</span><input id="ph-w" type="number" class="input input-sm w-24" min="1" max="10000" bind:value={phW} /></label>
				<label class="flex flex-col gap-1 text-sm"><span>높이</span><input id="ph-h" type="number" class="input input-sm w-24" min="1" max="10000" bind:value={phH} /></label>
				<label class="flex flex-col gap-1 text-sm"><span>배경</span><input type="color" class="h-8 w-12" bind:value={phBg} aria-label="배경색" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>글자</span><input type="color" class="h-8 w-12" bind:value={phFg} aria-label="글자색" /></label>
				<label class="flex min-w-40 flex-1 flex-col gap-1 text-sm"><span>글자 <span class="text-base-content/70">(비우면 「{phW}×{phH}」, 영문·숫자·기호)</span></span><input id="ph-text" class="input input-sm w-full" bind:value={phText} placeholder="{phW}×{phH}" /></label>
				<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={phCross} />대각선</label>
				<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={phBorder} />테두리</label>
				{@render fmtPicker(phFmt, (f) => (phFmt = f), phQ, (n) => (phQ = n), 'ph-fmt')}
			</div>
			{#if phUnsupported.length}<p class="text-warning text-sm" id="ph-unsupported">글꼴에 없는 글자는 ? 로 그립니다: {phUnsupported.join(' ')}</p>{/if}
			{@render preview(ph, phError, 'ph')}
			<details class="text-sm">
				<summary class="cursor-pointer">여러 크기를 한꺼번에 (zip)</summary>
				<div class="mt-2 flex flex-wrap items-end gap-2">
					<label class="flex flex-1 flex-col gap-1"><span class="text-base-content/70 text-xs">가로×세로를 쉼표·줄바꿈으로</span><input id="ph-list" class="input input-sm w-full font-mono" bind:value={phList} /></label>
					<button class="btn btn-sm" id="ph-zip" disabled={!phParsed.ok.length} onclick={phZip}>{phParsed.ok.length}장 zip</button>
				</div>
				{#if phParsed.bad.length}<p class="text-warning mt-1 text-xs">읽지 못한 것: {phParsed.bad.join(', ')}</p>{/if}
			</details>
		</div>
	</section>
{:else if tab === 'pattern'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-end gap-3">
				<label class="flex flex-col gap-1 text-sm"
					><span>무늬</span><select id="pa-kind" class="select select-sm w-auto" bind:value={paKind}>{#each G.PATTERNS as [k, l] (k)}<option value={k}>{l}</option>{/each}</select></label
				>
				<label class="flex flex-col gap-1 text-sm"><span>너비</span><input id="pa-w" type="number" class="input input-sm w-24" min="1" max="8000" bind:value={paW} /></label>
				<label class="flex flex-col gap-1 text-sm"><span>높이</span><input id="pa-h" type="number" class="input input-sm w-24" min="1" max="8000" bind:value={paH} /></label>
				<label class="flex flex-col gap-1 text-sm"
					><span>시드</span><span class="flex gap-1"><input id="pa-seed" class="input input-sm w-32 font-mono" bind:value={paSeed} /><button class="btn btn-sm btn-square" aria-label="다른 시드" onclick={() => (paSeed = randomSeed())}><Dices class="size-4" aria-hidden="true" /></button></span></label
				>
				<label class="flex flex-col gap-1 text-sm"
					><span>색</span><select id="pa-palette" class="select select-sm w-auto" bind:value={paPalette}
						><option value="auto">시드로 고르기</option>{#each G.PALETTES as p, i (i)}<option value={String(i)}>묶음 {i + 1} ({p.join(' ')})</option>{/each}<option value="custom">직접</option></select
					></label
				>
				{#if paPalette === 'custom'}
					{#each paCustom as _, i (i)}<input type="color" class="h-8 w-10" bind:value={paCustom[i]} aria-label="색 {i + 1}" />{/each}
				{/if}
				{#if paKind !== 'linear' && paKind !== 'radial' && paKind !== 'blobs'}<label class="flex flex-col gap-1 text-sm"><span>칸 크기 <span class="text-base-content/70">(0 = 알아서)</span></span><input type="number" class="input input-sm w-20" min="0" max="2000" bind:value={paCell} /></label>{/if}
				{@render fmtPicker(paFmt, (f) => (paFmt = f), paQ, (n) => (paQ = n), 'pa-fmt')}
			</div>
			{@render preview(pa, paError, 'pa')}
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<label class="flex items-center gap-2">시드만 바꿔 <input type="number" class="input input-sm w-20" min="1" max="50" bind:value={paCount} aria-label="장 수" />장</label>
				<button class="btn btn-sm" id="pa-zip" onclick={paZip}>zip ({paSeed}-1 … {paSeed}-{Math.min(50, Math.max(1, paCount))})</button>
				<span class="text-base-content/70 text-xs">1200×630 은 Open Graph 미리 보기 크기</span>
			</div>
		</div>
	</section>
{:else if tab === 'avatar'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-4">
			<div class="grid gap-6 md:grid-cols-2">
				<div class="flex flex-col gap-2">
					<h2 class="font-semibold">Identicon <span class="text-base-content/70 text-xs font-normal">(SHA-256 → 5×5 좌우 대칭)</span></h2>
					<label class="flex flex-col gap-1 text-sm"><span>값 (아이디·메일)</span><input id="id-in" class="input input-sm w-full font-mono" bind:value={idIn} /></label>
					<label class="flex items-center gap-2 text-sm">크기 <input type="number" class="input input-sm w-24" min="8" max="2048" bind:value={idSize} aria-label="identicon 크기" /> px</label>
					<div class="flex items-center gap-3">
						{#if idPng}<img src={idPng.url} alt="identicon" width="96" height="96" class="rounded" style="image-rendering: pixelated" id="id-img" />{/if}
						<div class="flex flex-col gap-1">
							{#if idPng}<button class="btn btn-sm" onclick={() => idPng && save(idPng)}>PNG</button>{/if}
							<button class="btn btn-sm" onclick={() => saveFile(idSvg, `identicon-${idSize}.svg`)}>SVG</button>
						</div>
					</div>
				</div>
				<div class="flex flex-col gap-2">
					<h2 class="font-semibold">이름 머리글자 <span class="text-base-content/70 text-xs font-normal">(한글은 이름 두 글자, 배경색은 이름으로)</span></h2>
					<label class="flex flex-col gap-1 text-sm"><span>이름</span><input id="av-name" class="input input-sm w-full" bind:value={avName} /></label>
					<div class="flex flex-wrap items-center gap-2 text-sm">
						크기 <input type="number" class="input input-sm w-24" min="16" max="1024" bind:value={avSize} aria-label="아바타 크기" />
						<select class="select select-sm w-auto" bind:value={avShape} aria-label="모양"><option value="circle">원</option><option value="rounded">둥근 네모</option><option value="square">네모</option></select>
					</div>
					<div class="flex items-center gap-3">
						<span class="size-24" id="av-preview">{@html avSvg.replace(/width="\d+" height="\d+"/, 'width="96" height="96"')}</span>
						<div class="flex flex-col gap-1">
							<button class="btn btn-sm" onclick={() => saveFile(avSvg, 'avatar.svg')}>SVG</button>
							<button class="btn btn-sm" onclick={() => svgToPng(avSvg, avSize, 'avatar.png')}>PNG</button>
						</div>
					</div>
					<p class="text-base-content/70 text-xs">PNG 는 이 브라우저의 글꼴로 그려 브라우저마다 조금 다를 수 있습니다. SVG 는 보는 쪽 글꼴을 씁니다.</p>
				</div>
			</div>
			<div class="flex flex-col gap-2">
				<label class="flex flex-col gap-1 text-sm"><span>여러 명 (한 줄에 하나)</span><textarea id="av-names" class="textarea h-24 w-full" bind:value={avNames}></textarea></label>
				<div class="flex flex-wrap gap-2">
					<button class="btn btn-sm" id="av-zip" onclick={avZip}>머리글자 SVG zip</button>
					<button class="btn btn-sm" id="id-zip" onclick={idZip}>identicon PNG zip</button>
				</div>
			</div>
		</div>
	</section>
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<h2 class="font-semibold">정확한 파일 크기 <span class="text-base-content/70 text-xs font-normal">(업로드 한도 시험: 한도 −1 · 한도 · +1 바이트)</span></h2>
			<div class="flex flex-wrap items-end gap-3">
				{@render fmtPicker(upFmt, (f) => (upFmt = f), 85, () => {}, 'up-fmt', true)}
				<label class="flex flex-col gap-1 text-sm"><span>한도</span><input id="up-limit" class="input input-sm w-32 font-mono" bind:value={upLimit} placeholder="5MB" /></label>
				<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={upBinary} />1MB = 1,048,576 바이트 (Spring·nginx)</label>
			</div>
			{#if upBytes === null}
				<p class="text-error text-sm" role="alert">한도를 읽지 못했습니다 (예: 5MB, 512KB, 10m, 1048576)</p>
			{:else}
				<p class="text-sm" id="up-bytes">한도 <strong>{fmtLen(upBytes)}</strong> · 이 형식으로 그림만 담으면 {fmtLen(upNatural)}</p>
				<ul class="flex flex-col gap-1 text-sm" id="up-set">
					{#each upSet as x (x.size)}
						<li class="flex flex-wrap items-center gap-2">
							<span class="badge badge-sm {x.size > upBytes ? 'badge-error' : 'badge-success'} badge-soft">{x.size < upBytes ? '한도 − 1' : x.size === upBytes ? '딱 한도' : '한도 + 1'}</span>
							<span class="font-mono">{x.size.toLocaleString('en-US')} B</span>
							{#if x.error}<span class="text-warning text-xs">{x.error}</span>{:else}<button class="btn btn-xs" onclick={() => saveSized(x.size)}>받기</button>{/if}
						</li>
					{/each}
				</ul>
				<div class="flex flex-wrap items-end gap-2">
					<button class="btn btn-sm btn-primary" id="up-zip" onclick={saveLimitZip}>세 개 zip</button>
					<label class="flex flex-col gap-1 text-sm"><span class="text-base-content/70 text-xs">다른 크기 하나</span><input class="input input-sm w-32 font-mono" bind:value={upExact} placeholder="123456" aria-label="원하는 파일 크기" /></label>
					<button class="btn btn-sm" disabled={upExactBytes === null} onclick={() => upExactBytes !== null && saveSized(upExactBytes)}>받기</button>
				</div>
				{#if upError}<div role="alert" class="alert alert-warning alert-soft text-sm">{upError}</div>{/if}
				<details class="text-sm" open>
					<summary class="cursor-pointer">이 한도를 서버에 걸려면</summary>
					<pre class="output mt-2 text-xs" id="up-config"># Spring Boot (application.properties) — 1MB = 1,048,576 바이트
spring.servlet.multipart.max-file-size={springLimit}
spring.servlet.multipart.max-request-size={springLimit}   # 요청 전체 (여러 파일·multipart 경계 포함)

# nginx — 요청 본문 전체에 걸린다 (넘으면 413)
client_max_body_size {nginxLimit};</pre>
					<p class="text-base-content/70 mt-1 text-xs">multipart 요청은 파일보다 경계·머리글만큼(수백 바이트) 큽니다. 「딱 한도」 파일이 nginx 의 client_max_body_size 에 걸리면 413, Spring 의 max-file-size 를 넘으면 MaxUploadSizeExceededException 입니다.</p>
				</details>
			{/if}
		</div>
	</section>
	<section class="panel">
		<div class="card-body gap-2">
			<h2 class="font-semibold">EXIF 방향 1~8</h2>
			<p class="text-sm">휴대폰 사진처럼 픽셀은 돌아간 채 저장하고 EXIF 의 Orientation 값으로 바로 세우게 한 그림 16장 (JPEG·PNG). 제대로 처리하면 모두 위쪽 화살표·「EXIF n」 이 똑바로 보입니다.</p>
			<div><button class="btn btn-sm" id="exif-zip" onclick={saveOrientations}>방향 1~8 zip</button></div>
		</div>
	</section>
	<section class="panel">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 class="font-semibold">특이한 파일</h2>
				<button class="btn btn-sm ml-auto" onclick={loadOdd} disabled={odd.length > 0} id="odd-show">목록 보기</button>
				<button class="btn btn-sm btn-primary" onclick={saveOddZip} id="odd-zip">모두 zip</button>
			</div>
			{#if odd.length}
				<ul class="flex flex-col gap-2 text-sm" id="odd-list">
					{#each odd as f (f.id)}
						<li class="border-base-300 flex flex-wrap items-start gap-2 border-b pb-2">
							<button class="btn btn-xs" onclick={() => saveOdd(f)}>받기</button>
							<span class="min-w-0 flex-1"><code class="break-all">{f.name}</code> <span class="text-base-content/70">({fmtLen(f.bytes.length)})</span><br /><span class="text-base-content/80">{f.note}</span></span>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-base-content/70 text-sm">CMYK·16비트·인터레이스·반투명·애니메이션·EXIF 방향·압축 폭탄·확장자와 다른 내용·잘린 파일·빈 파일·스크립트가 든 SVG·한글(NFC·NFD)·확장자 둘 — 업로드·썸네일 처리에서 실제로 문제가 되는 파일과 Pillow·Java ImageIO 가 어떻게 반응하는지.</p>
			{/if}
		</div>
	</section>
{/if}
