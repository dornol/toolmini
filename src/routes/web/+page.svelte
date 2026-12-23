<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import { saveFile } from '#lib/download.js';
	import { writeZip } from '#lib/zip.js';
	import { tabFromUrl, writeTabUrl } from '#lib/tab-url.js';
	import { onHandoff, onFileHandoff, sendTo } from '#lib/handoff.js';
	import { formatBytes } from '#lib/utils.js';
	import { htmlToMarkdown, type Html2MdOptions } from '#lib/html2md.js';
	import * as W from '#lib/webasset.js';
	import type { Rgba } from '#lib/imgenc.js';

	const TABS = ['md', 'svg', 'datauri', 'favicon', 'meta'] as const;
	type Tab = (typeof TABS)[number];
	const TAB_LABEL: Record<Tab, string> = { md: 'HTML → Markdown', svg: 'SVG 줄이기', datauri: 'data URI', favicon: '파비콘 세트', meta: 'OG · 공유 미리보기' };
	let tab = $state<Tab>('md');
	function setTab(t: Tab) {
		tab = t;
		writeTabUrl(t, TABS[0]);
	}
	onMount(() => {
		const t = tabFromUrl(TABS);
		if (t) tab = t;
	});

	// ── HTML → Markdown ──
	let mdIn = $state('');
	let mdOpt = $state<Html2MdOptions>({ unknown: 'keep', bullet: '-', autolink: true });
	let mdNote = $state('');
	const mdOut = $derived(mdIn.trim() ? htmlToMarkdown(mdIn, mdOpt) : '');
	/** 웹 페이지·문서에서 복사한 서식 있는 글은 클립보드의 text/html 을 쓴다 */
	function mdPaste(e: ClipboardEvent) {
		const html = e.clipboardData?.getData('text/html');
		if (!html) return;
		e.preventDefault();
		mdIn = html;
		mdNote = `복사한 서식(text/html ${formatBytes(new TextEncoder().encode(html).length)})을 읽었습니다.`;
	}

	// ── SVG ──
	let svgIn = $state('');
	let svgOpt = $state<W.SvgOptions>({ ...W.DEFAULT_SVG });
	const svgRes = $derived(svgIn.trim() ? W.optimizeSvg(svgIn, svgOpt) : null);
	const svgUrl = (s: string) => URL.createObjectURL(new Blob([s], { type: 'image/svg+xml' }));
	let svgBefore = $state(''), svgAfter = $state('');
	$effect(() => {
		const r = svgRes;
		const a = r && !r.error ? svgUrl(svgIn) : '';
		const b = r && !r.error ? svgUrl(r.svg) : '';
		svgBefore = a;
		svgAfter = b;
		return () => {
			if (a) URL.revokeObjectURL(a);
			if (b) URL.revokeObjectURL(b);
		};
	});
	async function svgFiles(files: File[]) {
		if (files[0]) svgIn = await files[0].text();
	}

	// ── data URI ──
	type Uri = { name: string; mime: string; size: number; uri: string; alt?: string; altLabel?: string };
	let uri = $state<Uri | null>(null);
	let uriText = $state('');
	async function uriFiles(files: File[]) {
		const f = files[0];
		if (!f) return;
		const bytes = new Uint8Array(await f.arrayBuffer());
		const mime = f.type || 'application/octet-stream';
		const b64 = W.base64DataUri(bytes, mime);
		if (mime === 'image/svg+xml' || /\.svg$/i.test(f.name)) {
			const min = W.optimizeSvg(new TextDecoder().decode(bytes));
			const pct = W.svgDataUri(min.error ? new TextDecoder().decode(bytes) : min.svg);
			uri = { name: f.name, mime: 'image/svg+xml', size: bytes.length, uri: pct, alt: b64, altLabel: 'base64' };
		} else uri = { name: f.name, mime, size: bytes.length, uri: b64 };
	}
	$effect(() => {
		const t = uriText.trim();
		if (t.startsWith('<svg') || t.startsWith('<?xml')) {
			const min = W.optimizeSvg(t);
			uri = { name: 'svg', mime: 'image/svg+xml', size: new TextEncoder().encode(t).length, uri: W.svgDataUri(min.error ? t : min.svg), alt: W.base64DataUri(new TextEncoder().encode(t), 'image/svg+xml'), altLabel: 'base64' };
		}
	});
	const uriLen = (s: string) => new TextEncoder().encode(s).length;

	// ── 파비콘 ──
	let favSrc = $state<{ name: string; url: string; svg?: string; img: HTMLImageElement } | null>(null);
	let favName = $state('내 사이트');
	let favTheme = $state('#ffffff');
	let favPad = $state(0);
	let favBg = $state('#ffffff');
	let favBase = $state('/');
	let favFiles = $state<(W.FaviconFile & { url?: string })[]>([]);
	let favErr = $state('');
	async function favLoad(files: File[]) {
		const f = files[0];
		if (!f) return;
		favErr = '';
		const svg = f.type === 'image/svg+xml' || /\.svg$/i.test(f.name) ? await f.text() : undefined;
		const url = URL.createObjectURL(f);
		const img = new Image();
		try {
			await new Promise((ok, no) => {
				img.onload = ok;
				img.onerror = () => no(new Error('그림을 읽지 못했습니다'));
				img.src = url;
			});
		} catch (e) {
			favErr = (e as Error).message;
			return;
		}
		if (favSrc) URL.revokeObjectURL(favSrc.url);
		favSrc = { name: f.name, url, svg, img };
	}
	const hex = (c: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) || 0) as [number, number, number];
	/** 원본을 크기마다 canvas 에 다시 그린다 (SVG 는 그 크기로 그려 또렷하게, 비트맵은 큰 것 하나를 fitSquare 로 줄여 고르게) */
	function rgbaOf(img: HTMLImageElement, w: number, h: number): Rgba {
		const c = document.createElement('canvas');
		c.width = w;
		c.height = h;
		const g = c.getContext('2d')!;
		g.drawImage(img, 0, 0, w, h);
		return { w, h, data: new Uint8Array(g.getImageData(0, 0, w, h).data.buffer) };
	}
	$effect(() => {
		const s = favSrc;
		if (!s) return;
		const opts = { name: favName, themeColor: favTheme, bgColor: favBg, pad: favPad / 100, appleBg: hex(favBg), svg: s.svg, base: favBase || '/' };
		const nw = s.img.naturalWidth || 512,
			nh = s.img.naturalHeight || 512;
		let render: ((size: number, bg?: [number, number, number], pad?: number) => Rgba) | undefined;
		let base: Rgba;
		if (s.svg) {
			// SVG: 크기마다 그 해상도로 그린 뒤 맞춘다
			const k = Math.max(nw, nh);
			render = (size, bg, pad) => W.fitSquare(rgbaOf(s.img, Math.round((nw / k) * size * 2), Math.round((nh / k) * size * 2)), size, pad ?? 0, bg);
			base = rgbaOf(s.img, nw, nh);
		} else {
			const k = Math.min(1, 1024 / Math.max(nw, nh));
			base = rgbaOf(s.img, Math.max(1, Math.round(nw * k)), Math.max(1, Math.round(nh * k)));
		}
		const files = W.faviconSet(base, opts, render);
		// 앞의 미리 보기 주소를 놓아 준다 (favFiles 를 읽으면 이 effect 가 스스로를 다시 부른다)
		untrack(() => favFiles).forEach((f) => f.url && URL.revokeObjectURL(f.url));
		favFiles = files.map((f) => ({ ...f, url: f.name.endsWith('.png') ? URL.createObjectURL(new Blob([f.data as BlobPart], { type: 'image/png' })) : undefined }));
	});
	const favHtml = $derived(W.faviconHtml({ svg: favSrc?.svg, base: favBase || '/', themeColor: favTheme }));
	async function favZip() {
		saveFile((await writeZip(favFiles.map((f) => ({ name: f.name, data: f.data })))) as BlobPart, 'favicons.zip', 'application/zip');
	}

	// ── 메타 ──
	let metaIn = $state('');
	let metaUrl = $state('');
	const meta = $derived(metaIn.trim() ? W.readMeta(metaIn) : null);
	const metaCard = $derived(meta ? W.card(meta, metaUrl || undefined) : null);
	const metaF = $derived(meta ? W.metaFindings(meta, metaUrl || undefined) : []);
	const metaSnip = $derived(meta ? W.metaSnippet(meta, metaUrl || undefined) : '');
	const badge = (l: string) => (l === 'bad' ? 'badge-error' : l === 'warn' ? 'badge-warning' : l === 'ok' ? 'badge-success' : 'badge-ghost');
	const LV: Record<string, string> = { bad: '위험', warn: '주의', info: '참고', ok: '좋음' };

	onHandoff('web', (h) => {
		const t = h.text;
		if (h.target === 'svg') {
			setTab('svg');
			svgIn = t;
		} else if (h.target === 'meta') {
			setTab('meta');
			metaIn = t;
		} else {
			setTab('md');
			mdIn = t;
		}
	});
	onFileHandoff('web', async (h) => {
		if (h.target === 'favicon') {
			setTab('favicon');
			await favLoad([h.file]);
		} else if (h.target === 'datauri') {
			setTab('datauri');
			await uriFiles([h.file]);
		} else {
			setTab('svg');
			await svgFiles([h.file]);
		}
	});
</script>

<h1 class="page-title">HTML · 웹 자산</h1>
<p class="page-lead">웹 페이지·문서에서 복사한 HTML 을 Markdown 으로, SVG 를 줄이고, 파일을 data URI 로, 그림 하나로 파비콘 세트(ico·PNG·매니페스트)를, 페이지 HTML 에서 공유 미리보기(OG·트위터 카드)를 만들고 점검합니다. 모두 브라우저 안에서만 처리합니다.</p>

<div role="tablist" class="tabs tabs-lift">
	{#each TABS as t (t)}
		<button role="tab" class="tab" aria-selected={tab === t} class:tab-active={tab === t} onclick={() => setTab(t)}>{TAB_LABEL[t]}</button>
	{/each}
</div>

{#if tab === 'md'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<p class="text-sm">웹 페이지·위키·메일·문서 편집기에서 복사해 아래에 붙여 넣으면 서식(text/html)을 읽어 GFM Markdown 으로 바꿉니다. HTML 소스를 붙여 넣어도 됩니다. GFM 명세 예제 672개를 Markdown 으로 바꿔 cmark-gfm 으로 다시 그렸을 때 원래 HTML 이 그대로 나오는지로 확인했습니다 (날 HTML 이 든 예제 빼고 전부).</p>
			<div class="flex flex-wrap items-center gap-3 text-sm">
				<label class="flex items-center gap-1">Markdown 에 없는 태그 <select class="select select-sm w-auto" bind:value={mdOpt.unknown} id="md-unknown"><option value="keep">HTML 그대로 (u·sup·kbd·details)</option><option value="text">글만</option></select></label>
				<label class="flex items-center gap-1">글머리표 <select class="select select-sm w-auto" bind:value={mdOpt.bullet}><option>-</option><option>*</option><option>+</option></select></label>
				<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={mdOpt.autolink} /> 글이 주소와 같으면 &lt;주소&gt;</label>
				<button class="btn btn-sm" id="md-sample" onclick={() => (mdIn = '<h2>예시</h2><p><b>굵게</b>, <i>기울임</i>, <a href="https://example.com">링크</a></p><ul><li>하나</li><li>둘<ul><li>안쪽</li></ul></li></ul><table><tr><th>이름</th><th align="right">값</th></tr><tr><td>a</td><td>1</td></tr></table><pre><code class="language-js">console.log(1)</code></pre>')}>예시</button>
			</div>
			<div class="grid gap-3 md:grid-cols-2">
				<textarea id="md-in" class="textarea h-72 w-full font-mono text-xs" bind:value={mdIn} onpaste={mdPaste} spellcheck="false" aria-label="HTML" placeholder="여기에 붙여 넣기 (Ctrl/⌘+V)"></textarea>
				<div class="flex flex-col gap-2">
					<div class="flex items-center gap-2">
						<span class="text-sm font-semibold">Markdown</span>
						{#if mdOut}<span class="ml-auto"></span><button class="btn btn-xs" onclick={() => sendTo('md-to-pdf', mdOut)}>md → PDF·Word 로</button><CopyButton text={mdOut} />{/if}
					</div>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre class="output h-64 overflow-auto text-xs" id="md-out" tabindex="0">{mdOut}</pre>
				</div>
			</div>
			{#if mdNote}<p class="text-base-content/70 text-xs" role="status">{mdNote}</p>{/if}
		</div>
	</section>
{:else if tab === 'svg'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<p class="text-sm">편집기(Inkscape·Illustrator·Sketch·Figma)가 남긴 흔적, 기본값 속성, 쓰이지 않는 id 를 지우고 숫자를 줄입니다. 위에서 이어받는 값(fill-opacity 등)·참조되는 id·&lt;style&gt;·글 공백은 지킵니다. 원래와 줄인 SVG 를 Chromium·Firefox·WebKit 에서 그려 픽셀로 비교해 확인했습니다.</p>
			<div class="flex flex-wrap items-center gap-3 text-sm">
				<label class="flex items-center gap-1">소수 자리 <input type="number" min="0" max="8" class="input input-sm w-16" bind:value={svgOpt.precision} id="svg-prec" /></label>
				<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={svgOpt.editor} /> 편집기 흔적·주석</label>
				<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={svgOpt.ids} /> 쓰이지 않는 id</label>
				<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={svgOpt.title} /> &lt;title&gt;·&lt;desc&gt; 도 (화면 읽기 이름이 사라짐)</label>
				<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={svgOpt.dims} /> width·height 지우기 (viewBox 로)</label>
				<button class="btn btn-sm" id="svg-sample" onclick={() => (svgIn = W.SAMPLE_SVG)}>예시</button>
			</div>
			<DropZone accept=".svg,image/svg+xml" onfiles={svgFiles} label="SVG 파일을 끌어다 놓거나 클릭 · 아래에 소스를 붙여 넣어도 됨" />
			<textarea id="svg-in" class="textarea h-40 w-full font-mono text-xs" bind:value={svgIn} spellcheck="false" aria-label="SVG"></textarea>
			{#if svgRes?.error}
				<p class="text-error text-sm" role="alert">{svgRes.error}</p>
			{:else if svgRes}
				<p class="text-sm" id="svg-info"><b>{formatBytes(svgRes.before)} → {formatBytes(svgRes.after)}</b> ({Math.round((1 - svgRes.after / svgRes.before) * 100)}% 줄임){svgRes.removed.length ? ` · ${svgRes.removed.join(' · ')}` : ''}</p>
				<div class="flex flex-wrap gap-4">
					<figure class="text-center text-xs"><img src={svgBefore} alt="원래 SVG" class="bg-base-200 h-32 w-32 border object-contain" /><figcaption>원래</figcaption></figure>
					<figure class="text-center text-xs"><img src={svgAfter} alt="줄인 SVG" class="bg-base-200 h-32 w-32 border object-contain" /><figcaption>줄인 것</figcaption></figure>
				</div>
				<div class="flex items-center gap-2">
					<CopyButton text={svgRes.svg} />
					<button class="btn btn-sm" id="svg-save" onclick={() => saveFile(svgRes.svg, 'image.min.svg', 'image/svg+xml')}>내려받기</button>
					<button class="btn btn-sm" onclick={() => (setTab('datauri'), (uriText = svgRes.svg))}>data URI 로</button>
				</div>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="output max-h-60 overflow-auto text-xs break-all whitespace-pre-wrap" id="svg-out" tabindex="0">{svgRes.svg}</pre>
			{/if}
		</div>
	</section>
{:else if tab === 'datauri'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<p class="text-sm">파일을 <code>data:</code> 주소로 바꿔 HTML·CSS·Markdown 에 바로 넣습니다. SVG 는 base64 대신 꼭 필요한 글자만 % 인코딩해 더 짧고 gzip 도 잘 됩니다 (세 브라우저에서 &lt;img&gt;·CSS 배경으로 불러 원래와 같게 그려지는지 확인).</p>
			<DropZone onfiles={uriFiles} label="파일을 끌어다 놓거나 클릭 (그림·글꼴·아무 파일)" />
			<textarea class="textarea h-24 w-full font-mono text-xs" bind:value={uriText} spellcheck="false" aria-label="SVG 소스" placeholder="또는 SVG 소스를 붙여 넣기"></textarea>
			{#if uri}
				<p class="text-sm" id="uri-info">{uri.name} · {uri.mime} · 원래 {formatBytes(uri.size)} → data URI {formatBytes(uriLen(uri.uri))}{#if uri.alt} (base64 면 {formatBytes(uriLen(uri.alt))}){/if}{#if uri.size > 10240} · <span class="text-warning">10KB 가 넘으면 따로 두고 캐시하는 편이 대개 낫습니다</span>{/if}</p>
				{#if uri.mime.startsWith('image/')}<img src={uri.uri} alt="미리 보기" class="bg-base-200 max-h-32 max-w-48 border object-contain" />{/if}
				{#each W.dataUriUses(uri.uri, uri.mime) as u (u.label)}
					<div>
						<div class="flex items-center gap-2 text-sm"><span class="font-semibold">{u.label}</span><span class="ml-auto"><CopyButton text={u.code} /></span></div>
						<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
						<pre class="output max-h-24 overflow-auto text-xs break-all whitespace-pre-wrap" tabindex="0">{u.code.length > 2000 ? u.code.slice(0, 2000) + ` … (${u.code.length.toLocaleString()}자)` : u.code}</pre>
					</div>
				{/each}
				{#if uri.alt}
					<div>
						<div class="flex items-center gap-2 text-sm"><span class="font-semibold">{uri.altLabel}</span><span class="ml-auto"><CopyButton text={uri.alt} /></span></div>
					</div>
				{/if}
			{/if}
		</div>
	</section>
{:else if tab === 'favicon'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<p class="text-sm">정사각형에 가까운 그림이나 SVG 하나로 favicon.ico(16·32·48), PNG, apple-touch-icon, Android·PWA 아이콘(maskable 포함), site.webmanifest, 넣을 HTML 을 만듭니다. 만든 ICO·PNG 는 세 브라우저와 Pillow·ImageMagick 이 읽는 것으로 확인했습니다.</p>
			<DropZone accept="image/*,.svg" onfiles={favLoad} label="그림(PNG·SVG·JPEG…)을 끌어다 놓거나 클릭" />
			{#if favErr}<p class="text-error text-sm" role="alert">{favErr}</p>{/if}
			<div class="flex flex-wrap items-center gap-3 text-sm">
				<label class="flex items-center gap-1">이름 <input class="input input-sm w-36" bind:value={favName} id="fav-name" /></label>
				<label class="flex items-center gap-1">테마 색 <input type="color" bind:value={favTheme} aria-label="테마 색" /></label>
				<label class="flex items-center gap-1">홈 화면 배경 <input type="color" bind:value={favBg} aria-label="홈 화면 배경 색" /></label>
				<label class="flex items-center gap-1">여백 <input type="range" min="0" max="30" bind:value={favPad} class="range range-xs w-24" aria-label="여백" />{favPad}%</label>
				<label class="flex items-center gap-1">경로 <input class="input input-sm w-24 font-mono" bind:value={favBase} aria-label="경로" /></label>
			</div>
			{#if favFiles.length}
				<div class="flex flex-wrap items-end gap-4" id="fav-files">
					{#each favFiles as f (f.name)}
						<figure class="text-center text-xs">
							{#if f.url}<img src={f.url} alt={f.name} style="width:{Math.min(96, f.size ?? 32)}px;height:{Math.min(96, f.size ?? 32)}px" class="mx-auto border" />{/if}
							<figcaption title={f.note}>{f.name}<br /><span class="text-base-content/70">{formatBytes(typeof f.data === 'string' ? f.data.length : f.data.length)}</span></figcaption>
						</figure>
					{/each}
				</div>
				<div class="flex items-center gap-2"><button class="btn btn-sm btn-primary" id="fav-zip" onclick={favZip}>모두 zip 으로</button></div>
				<div class="flex items-center gap-2 text-sm"><span class="font-semibold">&lt;head&gt; 에 넣을 것</span><span class="ml-auto"><CopyButton text={favHtml} /></span></div>
				<pre class="output text-xs" id="fav-html">{favHtml}</pre>
			{/if}
		</div>
	</section>
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<p class="text-sm">페이지 HTML(브라우저의 「페이지 소스 보기」나 <code>curl -s 주소</code>)을 붙여 넣으면 메신저·SNS 에 링크를 붙였을 때 보일 카드와, OG·트위터 메타에서 흔히 틀리는 것(상대 주소 그림, 크기 없는 그림, body 안의 메타, SVG 그림…)을 짚고 채운 메타 태그를 만듭니다. 메타 읽기는 세 브라우저의 DOMParser 와 같게 읽는지로 확인했습니다.</p>
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<label class="flex items-center gap-1">페이지 주소 <input class="input input-sm w-72 font-mono" bind:value={metaUrl} placeholder="https://… (상대 주소 풀기용, 선택)" aria-label="페이지 주소" /></label>
				<button class="btn btn-sm" id="meta-sample" onclick={() => ((metaIn = W.SAMPLE_HTML), (metaUrl = 'https://blog.example.com/boot4'))}>예시</button>
			</div>
			<textarea id="meta-in" class="textarea h-40 w-full font-mono text-xs" bind:value={metaIn} spellcheck="false" aria-label="페이지 HTML"></textarea>
			{#if meta && metaCard}
				<div class="grid gap-4 md:grid-cols-2" id="meta-cards">
					<div>
						<p class="mb-1 text-xs font-semibold">큰 그림 카드 {metaCard.large ? '(이 페이지)' : ''}</p>
						<div class="border-base-300 overflow-hidden rounded-lg border">
							<div class="bg-base-200 flex aspect-[1.91/1] items-center justify-center text-xs">{#if metaCard.image}<span class="text-base-content/70 break-all p-2">그림: {metaCard.image}</span>{:else}<span class="text-base-content/70">그림 없음</span>{/if}</div>
							<div class="p-3">
								<p class="text-base-content/70 text-xs uppercase">{metaCard.site}</p>
								<p class="line-clamp-2 font-semibold">{metaCard.title || '(제목 없음)'}</p>
								<p class="text-base-content/80 line-clamp-2 text-sm">{metaCard.description}</p>
							</div>
						</div>
					</div>
					<div>
						<p class="mb-1 text-xs font-semibold">작은 카드 {metaCard.large ? '' : '(이 페이지)'}</p>
						<div class="border-base-300 flex overflow-hidden rounded-lg border">
							<div class="bg-base-200 flex w-24 shrink-0 items-center justify-center text-xs">{metaCard.image ? '그림' : '—'}</div>
							<div class="min-w-0 p-3">
								<p class="truncate font-semibold">{metaCard.title || '(제목 없음)'}</p>
								<p class="text-base-content/80 line-clamp-2 text-sm">{metaCard.description}</p>
								<p class="text-base-content/70 truncate text-xs">{metaCard.site}</p>
							</div>
						</div>
						<p class="text-base-content/70 mt-2 text-xs">그림은 불러오지 않습니다 (바깥 주소로 요청하지 않음). 서비스마다 자르는 길이·모양은 조금씩 다릅니다.</p>
					</div>
				</div>
				<ul class="flex flex-col gap-2" id="meta-findings">
					{#each metaF as f, i (i)}
						<li class="flex items-start gap-2 text-sm"><span class="badge badge-sm badge-soft {badge(f.level)} mt-0.5 shrink-0">{LV[f.level]}</span><span><span class="font-mono text-xs">{f.key}</span> — {f.title}{#if f.fix}<span class="text-base-content/70 block text-xs">→ {f.fix}</span>{/if}</span></li>
					{/each}
				</ul>
				<details>
					<summary class="cursor-pointer text-sm">읽은 메타 {meta.tags.length}개</summary>
					<table class="table-xs mt-2 table">
						<tbody>
							{#each meta.tags as t, i (i)}<tr><td class="font-mono">{t.attr}="{t.key}"</td><td class="break-all">{t.value}</td><td>{t.inBody ? 'body' : ''}</td></tr>{/each}
						</tbody>
					</table>
				</details>
				<div class="flex items-center gap-2 text-sm"><span class="font-semibold">채운 메타 태그</span><span class="ml-auto"><CopyButton text={metaSnip} /></span></div>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="output overflow-x-auto text-xs" id="meta-snippet" tabindex="0">{metaSnip}</pre>
			{/if}
		</div>
	</section>
{/if}
