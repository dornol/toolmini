<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { onFileHandoff } from '#lib/handoff.js';
	import { onMount } from 'svelte';
	import DropZone from '#lib/DropZone.svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import { toHex } from '#lib/bytes.js';
	import {
		makeQr,
		qrToSvg,
		qrToCanvas,
		ECC_INFO,
		wifiPayload,
		parseWifi,
		vcardPayload,
		mailtoPayload,
		telPayload,
		smsPayload,
		type Ecc,
		type WifiAuth,
		type QrMatrix
	} from '#lib/qr.js';
	import type { ReadResult } from 'zxing-wasm/reader';
	import { saveBlob, saveFile } from '#lib/download.js';

	type Tab = 'qr' | 'barcode' | 'read';
	let tab = $state<Tab>('qr');
	urlTab(['qr', 'barcode', 'read'], () => tab, (t) => (tab = t));

	const saveSvg = (svg: string, name: string) => saveFile(svg, name, 'image/svg+xml');

	// ── QR ───────────────────────────────────────
	type Kind = 'text' | 'wifi' | 'vcard' | 'email' | 'tel' | 'sms';
	const KINDS: { id: Kind; label: string }[] = [
		{ id: 'text', label: '텍스트 / URL' },
		{ id: 'wifi', label: 'Wi-Fi' },
		{ id: 'vcard', label: '연락처' },
		{ id: 'email', label: '이메일' },
		{ id: 'tel', label: '전화' },
		{ id: 'sms', label: 'SMS' }
	];
	let kind = $state<Kind>('text');
	let text = $state('https://github.com');
	let wifi = $state({ ssid: '', password: '', auth: 'WPA' as WifiAuth, hidden: false });
	let contact = $state({ name: '', org: '', title: '', phone: '', email: '', url: '', address: '', note: '' });
	let mail = $state({ to: '', subject: '', body: '' });
	let phone = $state('');
	let smsBody = $state('');

	let ecc = $state<Ecc>('M');
	let size = $state(512);
	let margin = $state(4);
	let fg = $state('#000000');
	let bg = $state('#ffffff');
	let transparent = $state(false);
	let logo = $state<{ img: HTMLImageElement; href: string; name: string } | null>(null);
	let logoRatio = $state(0.22);

	let payload = $derived.by(() => {
		switch (kind) {
			case 'text':
				return text;
			case 'wifi':
				return wifi.ssid ? wifiPayload(wifi.ssid, wifi.password, wifi.auth, wifi.hidden) : '';
			case 'vcard':
				return contact.name ? vcardPayload(contact) : '';
			case 'email':
				return mail.to ? mailtoPayload(mail.to, mail.subject, mail.body) : '';
			case 'tel':
				return phone ? telPayload(phone) : '';
			case 'sms':
				return phone ? smsPayload(phone, smsBody) : '';
		}
	});

	// 로고를 넣으면 가려지는 부분을 복구할 수 있도록 H로 올린다
	let effectiveEcc = $derived<Ecc>(logo ? 'H' : ecc);

	let qr = $derived.by((): { ok: true; m: QrMatrix } | { ok: false; error: string } | null => {
		if (!payload) return null;
		try {
			return { ok: true, m: makeQr(payload, effectiveEcc) };
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			return { ok: false, error: /too big|amount of data/i.test(msg) ? `데이터가 너무 깁니다 (${new TextEncoder().encode(payload).length}바이트). 오류 정정 레벨을 낮추거나 내용을 줄이세요.` : msg };
		}
	});

	let canvas = $state<HTMLCanvasElement>();
	let pixelSize = $state(0);
	$effect(() => {
		if (!canvas || !qr?.ok) return;
		pixelSize = qrToCanvas(canvas, qr.m, { margin, fg, bg, transparent }, size, logo ? { img: logo.img, ratio: logoRatio } : undefined);
	});

	let lowContrast = $derived.by(() => {
		const lum = (h: string) => {
			const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
			return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
		};
		const [a, b] = [lum(fg), lum(transparent ? '#ffffff' : bg)];
		return { ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), inverted: a > b };
	});

	function onLogo(files: File[]) {
		const f = files[0];
		const reader = new FileReader();
		reader.onload = () => {
			const img = new Image();
			img.onload = () => (logo = { img, href: reader.result as string, name: f.name });
			img.src = reader.result as string;
		};
		reader.readAsDataURL(f);
	}

	function downloadPng() {
		canvas?.toBlob((b) => b && saveBlob(b, 'qrcode.png'));
	}
	function downloadSvg() {
		if (!qr?.ok) return;
		saveSvg(qrToSvg(qr.m, { margin, fg, bg, transparent }, logo ? { href: logo.href, ratio: logoRatio } : undefined), 'qrcode.svg');
	}

	// ── 바코드 (bwip-js, 탭을 열 때 불러옴) ────────────
	type Sym = { id: string; label: string; sample: string; hint: string; twoD?: boolean };
	const SYMS: Sym[] = [
		{ id: 'code128', label: 'Code 128', sample: 'TOOLMINI-2026', hint: 'ASCII 전체. 물류·일반 용도에 가장 많이 씀' },
		{ id: 'ean13', label: 'EAN-13', sample: '880123456789', hint: '숫자 12자리(검증 숫자 자동) 또는 13자리. 880은 한국 국가 코드' },
		{ id: 'ean8', label: 'EAN-8', sample: '8801234', hint: '숫자 7자리 또는 8자리' },
		{ id: 'upca', label: 'UPC-A', sample: '01234567890', hint: '숫자 11자리 또는 12자리 (북미)' },
		{ id: 'upce', label: 'UPC-E', sample: '0123456', hint: '숫자 7자리 또는 8자리' },
		{ id: 'code39', label: 'Code 39', sample: 'CODE-39', hint: '대문자, 숫자, - . 공백 $ / + %' },
		{ id: 'itf14', label: 'ITF-14', sample: '1880123456789', hint: '숫자 13자리(검증 숫자 자동) 또는 14자리. 박스 단위 물류' },
		{ id: 'rationalizedCodabar', label: 'Codabar', sample: 'A12345B', hint: 'A-D로 시작·끝, 숫자와 - $ : / . +' },
		{ id: 'gs1-128', label: 'GS1-128', sample: '(01)08801234567893(17)271231(10)LOT42', hint: '(AI)값 형식. 유통기한·로트 등' },
		{ id: 'datamatrix', label: 'Data Matrix', sample: 'toolmini', hint: '작은 2D 코드. 부품·의약품 표시', twoD: true },
		{ id: 'pdf417', label: 'PDF417', sample: 'toolmini PDF417', hint: '신분증·탑승권에 쓰는 가로형 2D 코드', twoD: true },
		{ id: 'azteccode', label: 'Aztec', sample: 'toolmini', hint: '항공·철도 승차권에 쓰는 2D 코드', twoD: true }
	];
	let symId = $state('code128');
	let sym = $derived(SYMS.find((s) => s.id === symId)!);
	let bcText = $state('TOOLMINI-2026');
	let bcScale = $state(3);
	let bcHeight = $state(15);
	let bcShowText = $state(true);
	let bcFg = $state('#000000');
	let bcBg = $state('#ffffff');
	let bwip = $state.raw<typeof import('bwip-js/browser') | null>(null);
	let bwipLoading = $state(false);
	let bcCanvas = $state<HTMLCanvasElement>();
	let bcError = $state('');

	$effect(() => {
		if (tab === 'barcode' && !bwip && !bwipLoading) {
			bwipLoading = true;
			import('bwip-js/browser').then((m) => {
				bwip = m;
				bwipLoading = false;
			});
		}
	});

	function selectSym(id: string) {
		symId = id;
		bcText = SYMS.find((s) => s.id === id)!.sample;
	}

	let bcOpts = $derived({
		bcid: symId,
		text: bcText,
		scale: bcScale,
		...(sym.twoD ? {} : { height: bcHeight, includetext: bcShowText }),
		// EAN/UPC는 숫자를 가드 바 사이에 두는 표준 배치를 유지한다
		...(sym.twoD || /^(ean|upc)/.test(symId) ? {} : { textxalign: 'center' as const, textyoffset: 2 }),
		barcolor: bcFg.slice(1),
		backgroundcolor: bcBg.slice(1),
		paddingwidth: 4,
		paddingheight: 4
	});

	$effect(() => {
		if (!bwip || !bcCanvas) return;
		try {
			bcError = '';
			if (!bcText) throw new Error('내용을 입력하세요');
			bwip.toCanvas(bcCanvas, bcOpts);
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			// "bwipp.ean13badLength: EAN-13 must be 12 or 13 digits" → 뒷부분만
			bcError = msg.replace(/^bwipp\.\w+:\s*/, '').replace(/^bwip-js:\s*/, '');
			const ctx = bcCanvas.getContext('2d');
			ctx?.clearRect(0, 0, bcCanvas.width, bcCanvas.height);
		}
	});

	function bcPng() {
		bcCanvas?.toBlob((b) => b && saveBlob(b, `${symId}.png`));
	}
	function bcSvg() {
		if (bwip) saveSvg(bwip.toSVG(bcOpts), `${symId}.svg`);
	}

	// ── 읽기 (zxing-wasm, 필요할 때 불러옴) ─────────────
	let reading = $state(false);
	let readError = $state('');
	let results = $state.raw<ReadResult[]>([]);
	let imgUrl = $state('');
	let imgSize = $state({ w: 0, h: 0 });
	let readerReady: Promise<typeof import('zxing-wasm/reader')> | null = null;

	function loadReader() {
		readerReady ??= Promise.all([import('zxing-wasm/reader'), import('zxing-wasm/reader/zxing_reader.wasm?url')]).then(([z, wasm]) => {
			// 기본값은 CDN에서 wasm을 받으므로 우리 사이트의 파일을 쓰게 한다
			z.prepareZXingModule({
				overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasm.default : prefix + path) },
				fireImmediately: false
			});
			return z;
		});
		return readerReady;
	}

	onFileHandoff('qr', (h) => {
		tab = 'read';
		readFile(h.file);
	});
	async function readFile(file: Blob) {
		reading = true;
		readError = '';
		results = [];
		if (imgUrl) URL.revokeObjectURL(imgUrl);
		imgUrl = URL.createObjectURL(file);
		const img = new Image();
		img.onload = () => (imgSize = { w: img.naturalWidth, h: img.naturalHeight });
		img.src = imgUrl;
		try {
			const z = await loadReader();
			results = await z.readBarcodes(file, { tryHarder: true, maxNumberOfSymbols: 32, tryInvert: true, tryRotate: true });
			if (!results.length) readError = '코드를 찾지 못했습니다. 더 선명하거나 크게 자른 이미지를 써 보세요.';
		} catch (e) {
			readError = e instanceof Error ? e.message : String(e);
		} finally {
			reading = false;
		}
	}

	onMount(() => {
		// 읽기 탭에서는 Ctrl+V로 이미지를 붙여넣을 수 있다
		const onPaste = (e: ClipboardEvent) => {
			if (tab !== 'read') return;
			const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
			if (f) {
				e.preventDefault();
				readFile(f);
			}
		};
		window.addEventListener('paste', onPaste);
		return () => window.removeEventListener('paste', onPaste);
	});

	/** 생성한 QR/바코드를 바로 읽기 탭에서 확인 */
	function verify(c: HTMLCanvasElement | undefined) {
		c?.toBlob((b) => {
			if (!b) return;
			tab = 'read';
			readFile(b);
		});
	}

	const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());
	const COLORS = ['#22c55e', '#f97316', '#3b82f6', '#e11d48', '#a855f7'];
</script>

<h1 class="page-title">QR · 바코드</h1>
<p class="page-lead">QR 코드와 1D/2D 바코드를 만들고, 이미지 속 코드를 읽습니다. 모두 브라우저 안에서 처리됩니다.</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" aria-selected={tab === 'qr'} class={['tab', { 'tab-active': tab === 'qr' }]} onclick={() => (tab = 'qr')}>QR 코드</button>
	<button role="tab" aria-selected={tab === 'barcode'} class={['tab', { 'tab-active': tab === 'barcode' }]} onclick={() => (tab = 'barcode')}>바코드</button>
	<button role="tab" aria-selected={tab === 'read'} class={['tab', { 'tab-active': tab === 'read' }]} onclick={() => (tab = 'read')}>읽기</button>
</div>

{#if tab === 'qr'}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<div class="grid gap-6 lg:grid-cols-[1fr_auto]">
				<div class="min-w-0">
					<div class="flex flex-wrap gap-1">
						{#each KINDS as k (k.id)}
							<button class="btn btn-sm {kind === k.id ? 'btn-primary' : 'btn-ghost'}" onclick={() => (kind = k.id)}>{k.label}</button>
						{/each}
					</div>

					{#if kind === 'text'}
						<fieldset class="fieldset">
							<legend class="fieldset-legend">내용</legend>
							<textarea id="qr-text" aria-label="내용" class="textarea h-28 w-full" bind:value={text}></textarea>
						</fieldset>
					{:else if kind === 'wifi'}
						<div class="grid gap-x-3 sm:grid-cols-2">
							<fieldset class="fieldset"><legend class="fieldset-legend">네트워크 이름 (SSID)</legend><input id="wifi-ssid" class="input w-full" bind:value={wifi.ssid} /></fieldset>
							<fieldset class="fieldset">
								<legend class="fieldset-legend">보안</legend>
								<select class="select w-full" bind:value={wifi.auth}><option value="WPA">WPA/WPA2/WPA3</option><option value="WEP">WEP</option><option value="nopass">없음</option></select>
							</fieldset>
							{#if wifi.auth !== 'nopass'}
								<fieldset class="fieldset"><legend class="fieldset-legend">비밀번호</legend><input id="wifi-pass" class="input w-full" bind:value={wifi.password} autocomplete="off" /></fieldset>
							{/if}
							<label class="label mt-6 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={wifi.hidden} /> 숨겨진 네트워크</label>
						</div>
						<p class="text-base-content/70 text-xs">휴대폰 카메라로 찍으면 바로 연결 화면이 뜹니다.</p>
					{:else if kind === 'vcard'}
						<div class="grid gap-x-3 sm:grid-cols-2">
							<fieldset class="fieldset"><legend class="fieldset-legend">이름 *</legend><input id="vc-name" class="input w-full" bind:value={contact.name} /></fieldset>
							<fieldset class="fieldset"><legend class="fieldset-legend">전화</legend><input class="input w-full" bind:value={contact.phone} placeholder="010-1234-5678" /></fieldset>
							<fieldset class="fieldset"><legend class="fieldset-legend">이메일</legend><input class="input w-full" bind:value={contact.email} /></fieldset>
							<fieldset class="fieldset"><legend class="fieldset-legend">회사</legend><input class="input w-full" bind:value={contact.org} /></fieldset>
							<fieldset class="fieldset"><legend class="fieldset-legend">직함</legend><input class="input w-full" bind:value={contact.title} /></fieldset>
							<fieldset class="fieldset"><legend class="fieldset-legend">웹사이트</legend><input class="input w-full" bind:value={contact.url} /></fieldset>
						</div>
					{:else if kind === 'email'}
						<fieldset class="fieldset"><legend class="fieldset-legend">받는 사람</legend><input id="mail-to" class="input w-full" bind:value={mail.to} /></fieldset>
						<fieldset class="fieldset"><legend class="fieldset-legend">제목</legend><input class="input w-full" bind:value={mail.subject} /></fieldset>
						<fieldset class="fieldset"><legend class="fieldset-legend">본문</legend><textarea class="textarea w-full" bind:value={mail.body}></textarea></fieldset>
					{:else}
						<fieldset class="fieldset"><legend class="fieldset-legend">전화번호</legend><input id="tel" class="input w-full" bind:value={phone} placeholder="010-1234-5678" /></fieldset>
						{#if kind === 'sms'}<fieldset class="fieldset"><legend class="fieldset-legend">메시지</legend><textarea class="textarea w-full" bind:value={smsBody}></textarea></fieldset>{/if}
					{/if}

					{#if payload && kind !== 'text'}
						<fieldset class="fieldset">
							<legend class="fieldset-legend">인코딩되는 문자열</legend>
							<pre class="output qr-payload max-h-32 overflow-auto text-xs">{payload}</pre>
						</fieldset>
					{/if}

					<div class="divider my-2"></div>
					<div class="grid gap-x-4 sm:grid-cols-2">
						<fieldset class="fieldset">
							<legend class="fieldset-legend">오류 정정</legend>
							<div class="join">
								{#each ['L', 'M', 'Q', 'H'] as const as e (e)}
									<button class="btn btn-sm join-item {effectiveEcc === e ? 'btn-neutral' : ''}" onclick={() => (ecc = e)} disabled={!!logo} title={ECC_INFO[e]}>{e}</button>
								{/each}
							</div>
							<p class="label">{logo ? '로고가 있어 H로 고정' : ECC_INFO[effectiveEcc] + ' — 높을수록 훼손에 강하지만 촘촘해짐'}</p>
						</fieldset>
						<fieldset class="fieldset">
							<legend class="fieldset-legend">크기 {pixelSize ? `· ${pixelSize}px` : ''}</legend>
							<input type="range" min="128" max="2048" step="32" class="range range-sm w-full" bind:value={size} aria-label="크기" />
							<label class="label text-xs">여백 <input type="number" min="0" max="10" class="input input-xs w-16" bind:value={margin} /> 모듈 (표준 권장 4)</label>
						</fieldset>
						<fieldset class="fieldset">
							<legend class="fieldset-legend">색상</legend>
							<div class="flex items-center gap-3 text-sm">
								<label class="flex items-center gap-1">전경 <input type="color" bind:value={fg} class="h-8 w-10 cursor-pointer" /></label>
								<label class="flex items-center gap-1">배경 <input type="color" bind:value={bg} disabled={transparent} class="h-8 w-10 cursor-pointer" /></label>
								<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={transparent} /> 투명</label>
							</div>
							{#if lowContrast.ratio < 4 || lowContrast.inverted}
								<p class="label text-warning whitespace-normal">⚠ {lowContrast.inverted ? '전경이 배경보다 밝으면 못 읽는 스캐너가 많습니다' : '대비가 낮아 인식이 어려울 수 있습니다'}</p>
							{/if}
						</fieldset>
						<fieldset class="fieldset">
							<legend class="fieldset-legend">가운데 로고</legend>
							{#if logo}
								<div class="flex items-center gap-2 text-sm">
									<span class="truncate">{logo.name}</span>
									<button class="btn btn-xs" onclick={() => (logo = null)}>제거</button>
								</div>
								<input type="range" min="0.1" max="0.3" step="0.01" class="range range-xs w-full" bind:value={logoRatio} />
								<p class="label">크기 {Math.round(logoRatio * 100)}% {logoRatio > 0.25 ? '— 너무 크면 못 읽을 수 있음' : ''}</p>
							{:else}
								<DropZone onfiles={onLogo} accept="image/*" label="로고 이미지 선택" />
							{/if}
						</fieldset>
					</div>
				</div>

				<div class="flex flex-col items-center gap-3 lg:w-80">
					{#if qr?.ok}
						<div class="rounded-box border-base-300 bg-[repeating-conic-gradient(#e5e7eb_0_25%,#fff_0_50%)] border bg-[length:16px_16px] p-2">
							<canvas id="qr-canvas" bind:this={canvas} class="block h-auto w-full max-w-72" style="image-rendering: pixelated"></canvas>
						</div>
						<p class="text-base-content/70 qr-info text-xs">버전 {qr.m.version} · {qr.m.size}×{qr.m.size} 모듈 · {qr.m.mode} · {new TextEncoder().encode(payload).length}바이트</p>
						<div class="flex flex-wrap justify-center gap-2">
							<button class="btn btn-sm btn-primary" onclick={downloadPng}>PNG</button>
							<button class="btn btn-sm" onclick={downloadSvg}>SVG</button>
							<button class="btn btn-sm btn-ghost" onclick={() => verify(canvas)}>인식 확인</button>
						</div>
					{:else if qr && !qr.ok}
						<div role="alert" class="alert alert-error alert-soft text-sm" id="qr-error">{qr.error}</div>
					{:else}
						<p class="text-base-content/70 text-sm">내용을 입력하면 QR 코드가 나타납니다</p>
					{/if}
				</div>
			</div>
		</div>
	</section>
{:else if tab === 'barcode'}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<div class="flex flex-wrap gap-1">
				{#each SYMS as s (s.id)}
					<button class="btn btn-sm {symId === s.id ? 'btn-primary' : 'btn-ghost'}" onclick={() => selectSym(s.id)}>{s.label}</button>
				{/each}
			</div>
			<fieldset class="fieldset">
				<legend class="fieldset-legend">내용</legend>
				<input id="bc-text" class="input w-full font-mono {bcError ? 'input-error' : ''}" bind:value={bcText} />
				<p class="label whitespace-normal">{sym.hint}</p>
			</fieldset>
			<div class="flex flex-wrap items-end gap-5">
				<label class="fieldset"><span class="fieldset-legend">배율 {bcScale}</span><input type="range" min="1" max="8" class="range range-sm w-40" bind:value={bcScale} /></label>
				{#if !sym.twoD}
					<label class="fieldset"><span class="fieldset-legend">높이 {bcHeight}mm</span><input type="range" min="5" max="40" class="range range-sm w-40" bind:value={bcHeight} /></label>
					<label class="label mb-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={bcShowText} /> 숫자/문자 표시</label>
				{/if}
				<label class="mb-2 flex items-center gap-1 text-sm">막대 <input type="color" bind:value={bcFg} class="h-8 w-10" /></label>
				<label class="mb-2 flex items-center gap-1 text-sm">배경 <input type="color" bind:value={bcBg} class="h-8 w-10" /></label>
			</div>
			<div class="bg-base-200 rounded-box flex min-h-40 items-center justify-center overflow-auto p-4">
				{#if !bwip}
					<span class="loading loading-spinner"></span>
				{/if}
				<canvas id="bc-canvas" bind:this={bcCanvas} class="max-w-full {bcError || !bwip ? 'hidden' : ''}"></canvas>
				{#if bcError}<div role="alert" class="alert alert-error alert-soft text-sm" id="bc-error">{bcError}</div>{/if}
			</div>
			<div class="flex gap-2">
				<button class="btn btn-sm btn-primary" onclick={bcPng} disabled={!!bcError || !bwip}>PNG</button>
				<button class="btn btn-sm" onclick={bcSvg} disabled={!!bcError || !bwip}>SVG</button>
				<button class="btn btn-sm btn-ghost" onclick={() => verify(bcCanvas)} disabled={!!bcError || !bwip}>인식 확인</button>
			</div>
		</div>
	</section>
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<DropZone onfiles={(f) => readFile(f[0])} accept="image/*" label="이미지를 끌어다 놓거나 클릭해서 선택 · Ctrl/⌘+V로 붙여넣기" />
			<p class="text-base-content/70 text-xs">QR, Data Matrix, Aztec, PDF417, EAN/UPC, Code 128/39/93, ITF, Codabar 등을 읽습니다. 한 이미지에 여러 개가 있어도 됩니다. (카메라 스캔은 HTTPS에서만 가능해 지원하지 않습니다)</p>
			{#if reading}<div class="flex items-center gap-2 text-sm"><span class="loading loading-spinner loading-sm"></span> 읽는 중…</div>{/if}
			{#if readError}<div role="alert" class="alert alert-warning alert-soft text-sm" id="read-error">{readError}</div>{/if}
			{#if imgUrl}
				<div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
					<div class="relative w-fit max-w-full">
						<img src={imgUrl} alt="입력 이미지" class="rounded-box block max-h-96 max-w-full" />
						{#if imgSize.w && results.length}
							<svg class="absolute inset-0 h-full w-full" viewBox="0 0 {imgSize.w} {imgSize.h}" preserveAspectRatio="none">
								{#each results as r, i (i)}
									{const p = $derived(r.position)}
									<polygon
										points="{p.topLeft.x},{p.topLeft.y} {p.topRight.x},{p.topRight.y} {p.bottomRight.x},{p.bottomRight.y} {p.bottomLeft.x},{p.bottomLeft.y}"
										fill="{COLORS[i % COLORS.length]}33"
										stroke={COLORS[i % COLORS.length]}
										stroke-width={Math.max(2, imgSize.w / 200)}
									/>
								{/each}
							</svg>
						{/if}
					</div>
					<div class="space-y-3">
						{#each results as r, i (i)}
							{const w = $derived(parseWifi(r.text))}
							<div class="read-result border-base-300 rounded-box border p-3" style="border-left: 4px solid {COLORS[i % COLORS.length]}">
								<div class="mb-1 flex flex-wrap items-center gap-2">
									<span class="badge badge-primary badge-soft read-format">{r.format}</span>
									{#if r.ecLevel}<span class="badge badge-ghost badge-sm">EC {r.ecLevel}</span>{/if}
									{#if r.version}<span class="badge badge-ghost badge-sm">버전 {r.version}</span>{/if}
									<span class="flex-1"></span>
									<CopyButton text={r.text} />
								</div>
								<div class="output read-text text-sm">{r.text}</div>
								{#if isUrl(r.text)}
									<a class="link link-primary mt-1 block text-xs break-all" href={r.text} target="_blank" rel="noopener noreferrer nofollow">링크 열기 ↗</a>
								{/if}
								{#if w}
									<table class="table table-xs mt-1">
										<tbody>
											<tr><th>SSID</th><td>{w.ssid}</td></tr>
											<tr><th>보안</th><td>{w.auth}</td></tr>
											<tr><th>비밀번호</th><td class="font-mono">{w.password}</td></tr>
										</tbody>
									</table>
								{/if}
								<details class="mt-1 text-xs">
									<summary class="text-base-content/70 cursor-pointer">원시 바이트 ({r.bytes.length})</summary>
									<div class="font-mono break-all">{toHex(r.bytes)}</div>
								</details>
							</div>
						{/each}
					</div>
				</div>
			{/if}
		</div>
	</section>
{/if}
