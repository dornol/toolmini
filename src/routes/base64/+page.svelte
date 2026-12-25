<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import BigText from '#lib/BigText.svelte';
	import { onHandoff, onFileHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import { bytesToBase64, toUrlSafe, formatBytes } from '#lib/utils.js';
	import { decodeBase64, hexDump, basicAuth, parseBasic } from '#lib/base64.js';
	import * as Z from '#lib/compress.js';
	import { saveFile } from '#lib/download.js';

	let mode = $state<'encode' | 'decode'>('encode');

	urlTab(['encode', 'decode'], () => mode, (t) => (mode = t));
	let input = $state('');
	let urlSafe = $state(false);

	let output = $derived.by((): { text: string; error?: string; note?: string; binary?: boolean } => {
		if (!input) return { text: '' };
		try {
			if (mode === 'encode') {
				const b64 = bytesToBase64(new TextEncoder().encode(input));
				return { text: urlSafe ? toUrlSafe(b64) : b64 };
			}
			const d = decodeBase64(input);
			const from = d.dataUrl !== undefined ? `data: URL(${d.dataUrl || '형식 없음'})에서 꺼냄 · ` : '';
			if (d.text === null) return { text: hexDump(d.bytes), binary: true, note: `${from}UTF-8 텍스트가 아닌 바이트 ${formatBytes(d.bytes.length)}라 16진수로 보여 줍니다` };
			return { text: d.text, note: from ? from.replace(/ · $/, '') : undefined };
		} catch (e) {
			return { text: '', error: mode === 'decode' ? `올바른 Base64가 아닙니다: ${(e as Error).message}` : '인코딩 실패' };
		}
	});

	function swap() {
		const out = output.text;
		mode = mode === 'encode' ? 'decode' : 'encode';
		input = out;
	}

	// 파일 → Base64 / Data URL
	let fileInfo = $state<{ name: string; size: number; type: string; b64: string } | null>(null);
	let asDataUrl = $state(true);
	let fileOut = $derived(fileInfo ? (asDataUrl ? `data:${fileInfo.type || 'application/octet-stream'};base64,${fileInfo.b64}` : fileInfo.b64) : '');

	onFileHandoff('base64', (h) => {
		if (h.target === 'gzip') {
			zMode = 'inflate';
			onZFiles([h.file]);
		} else if (!h.target || h.target === 'file') onfiles([h.file]);
	});
	async function onfiles([f]: File[]) {
		const b64 = bytesToBase64(new Uint8Array(await f.arrayBuffer()));
		fileInfo = { name: f.name, size: f.size, type: f.type, b64 };
	}

	// ── gzip · zlib ──
	let zMode = $state<'inflate' | 'deflate'>('inflate');
	let zIn = $state('');
	let zFile = $state<{ name: string; bytes: Uint8Array } | null>(null);
	let zFormat = $state<'auto' | Z.Format>('auto');
	let zOutFmt = $state<'base64' | 'hex'>('base64');
	let zRes = $state<{ error?: string; text?: string; binary?: boolean; bytes?: Uint8Array; info?: string; notes?: string[]; header?: Z.GzipHeader } | null>(null);
	const ZSAMPLE = 'H4sICAC5VWkA/2hlbGxvLnR4dAB7M7XjdevUt1NnvGnZ8WbWFB2F9KrMAoU3MzredM95M6/1dXfH6+4lCh/mz2jgejOElAIAey243tcAAAA=';
	async function zRun() {
		zRes = null;
		try {
			if (zMode === 'inflate') {
				const bytes = zFile ? zFile.bytes : Z.readInput(zIn).bytes;
				if (!bytes.length) return;
				const r = Z.inflate(bytes, zFormat === 'auto' ? undefined : zFormat);
				let text: string | null = null;
				try {
					text = new TextDecoder('utf-8', { fatal: true }).decode(r.bytes);
				} catch {
					/* 바이너리 */
				}
				const h = r.header;
				const info = `${r.format === 'gzip' ? 'gzip' : r.format === 'zlib' ? 'zlib' : 'raw deflate'} · ${formatBytes(bytes.length)} → ${formatBytes(r.bytes.length)}${h?.name ? ` · 원래 이름 ${h.name}` : ''}${h?.mtime ? ` · 시각 ${h.mtime.toISOString().replace('.000', '')}` : ''}${h ? ` · ${h.os} · ${h.level}` : ''}${r.zlibLevel ? ` · 압축 수준 ${r.zlibLevel}` : ''}`;
				zRes = text === null ? { text: hexDump(r.bytes), binary: true, bytes: r.bytes, info, notes: [...r.notes, 'UTF-8 글이 아니라 16진수로 보여 줍니다'], header: h } : { text, bytes: r.bytes, info, notes: r.notes, header: h };
			} else {
				const data = zFile ? zFile.bytes : new TextEncoder().encode(zIn);
				const f = zFormat === 'auto' ? 'gzip' : zFormat;
				const out = await Z.deflate(data, f);
				const text = zOutFmt === 'base64' ? bytesToBase64(out) : [...out].map((x) => x.toString(16).padStart(2, '0')).join('');
				zRes = { text, bytes: out, info: `${f === 'raw' ? 'raw deflate' : f} · ${formatBytes(data.length)} → ${formatBytes(out.length)} (${Z.ratio(data.length, out.length)})` };
			}
		} catch (e) {
			zRes = { error: (e as Error).message };
		}
	}
	async function onZFiles([f]: File[]) {
		zFile = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
		await zRun();
	}
	$effect(() => {
		void [zIn, zMode, zFormat, zOutFmt];
		if (zIn || zFile) zRun();
		else zRes = null;
	});
	const zSave = () => {
		if (!zRes?.bytes) return;
		const base = zFile?.name.replace(/\.(gz|z|zz|deflate)$/i, '') ?? 'data';
		const name = zMode === 'inflate' ? (zRes.header?.name ?? (zRes.binary ? base + '.bin' : base + '.txt')) : `${base}.${zFormat === 'zlib' ? 'zz' : zFormat === 'raw' ? 'deflate' : 'gz'}`;
		saveFile(zRes.bytes as BlobPart, name, 'application/octet-stream');
	};

	// ── Basic 인증 ──
	let baUser = $state('admin');
	let baPass = $state('p@ss:word');
	let baHeader = $state('');
	const baOut = $derived(basicAuth(baUser, baPass));
	const baRead = $derived.by(() => {
		if (!baHeader.trim()) return null;
		try {
			return { ok: true as const, ...parseBasic(baHeader) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('base64', (h) => {
		if (h.target === 'gzip') {
			zMode = 'inflate';
			zIn = h.text.trim();
		} else if (h.target === 'basic') baHeader = h.text.trim();
		else {
			mode = 'decode';
			input = h.text.trim();
		}
	});
</script>

<h1 class="page-title">Base64</h1>
<p class="page-lead">UTF-8 텍스트 ↔ Base64, 파일 → Base64 / Data URL, gzip·zlib 압축 풀기·만들기, HTTP Basic 인증 헤더</p>

<section class="panel">
	<div class="card-body">
		<div class="flex flex-wrap items-center gap-4">
			<div role="tablist" class="tabs tabs-box tabs-sm">
				<button role="tab" aria-selected={mode === 'encode'} class={['tab', { 'tab-active': mode === 'encode' }]} onclick={() => (mode = 'encode')}>인코딩</button>
				<button role="tab" aria-selected={mode === 'decode'} class={['tab', { 'tab-active': mode === 'decode' }]} onclick={() => (mode = 'decode')}>디코딩</button>
			</div>
			{#if mode === 'encode'}
				<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={urlSafe} /> URL-safe (-_ , 패딩 제거)</label>
			{:else}
				<span class="text-base-content/70 text-sm">URL-safe 형식도 자동 인식</span>
			{/if}
		</div>
		<div class="grid gap-4 lg:grid-cols-2">
			<fieldset class="fieldset">
				<legend class="fieldset-legend">입력</legend>
				<BigText id="in" aria-label="입력" class="textarea w-full font-mono" bind:value={input} rows={8} />
			</fieldset>
			<fieldset class="fieldset">
				<legend class="fieldset-legend flex w-full items-center gap-2">
					<span class="flex-1">출력</span>
					<button class="btn btn-xs btn-ghost border-base-300" onclick={swap} disabled={!output.text || output.binary}>⇄ 바꾸기</button>
					<CopyButton text={output.text} />
				</legend>
				<textarea id="o" aria-label="출력" class="textarea w-full font-mono {output.error ? 'textarea-error' : ''}" readonly rows="8" value={output.text}></textarea>
				{#if output.error}<p class="label text-error">{output.error}</p>{:else if output.note}<p class="label text-base-content/70">{output.note}</p>{/if}
			</fieldset>
		</div>
	</div>
</section>

<section class="panel">
	<div class="card-body">
		<h2 class="card-title">파일 → Base64</h2>
		<DropZone {onfiles} />
		{#if fileInfo}
			<div class="flex flex-wrap items-center gap-3">
				<span class="text-base-content/70 flex-1 text-sm">{fileInfo.name} · {formatBytes(fileInfo.size)} → {formatBytes(fileOut.length)}</span>
				<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm toggle-primary" bind:checked={asDataUrl} /> Data URL 형식</label>
				<CopyButton text={fileOut} />
			</div>
			<textarea
				class="textarea w-full font-mono"
				readonly
				rows="6"
				value={fileOut.length > 200_000 ? fileOut.slice(0, 200_000) + '\n… (미리보기 생략, 복사 버튼은 전체 복사)' : fileOut}
			></textarea>
		{/if}
	</div>
</section>

<section class="panel" aria-labelledby="gz-h">
	<div class="card-body gap-3">
		<h2 class="card-title" id="gz-h">gzip · zlib 압축</h2>
		<div class="flex flex-wrap items-center gap-3">
			<div class="join" role="group" aria-label="방향">
				<button class="btn btn-sm join-item {zMode === 'inflate' ? 'btn-primary' : ''}" aria-pressed={zMode === 'inflate'} onclick={() => (zMode = 'inflate')}>풀기</button>
				<button class="btn btn-sm join-item {zMode === 'deflate' ? 'btn-primary' : ''}" aria-pressed={zMode === 'deflate'} onclick={() => (zMode = 'deflate')}>압축</button>
			</div>
			<label class="flex items-center gap-2 text-sm">형식
				<select class="select select-sm w-auto" bind:value={zFormat} id="gz-format">
					<option value="auto">{zMode === 'inflate' ? '자동 (1F 8B · 78 …)' : 'gzip'}</option>
					<option value="gzip">gzip</option>
					<option value="zlib">zlib (deflate)</option>
					<option value="raw">raw deflate</option>
				</select>
			</label>
			{#if zMode === 'deflate'}
				<label class="flex items-center gap-2 text-sm">결과
					<select class="select select-sm w-auto" bind:value={zOutFmt}><option value="base64">Base64</option><option value="hex">16진수</option></select>
				</label>
			{/if}
			<button class="btn btn-xs btn-ghost border-base-300 ml-auto" onclick={() => ((zFile = null), (zMode = 'inflate'), (zFormat = 'auto'), (zIn = ZSAMPLE))}>예시</button>
		</div>
		{#if zFile}
			<p class="text-sm">파일 <code>{zFile.name}</code> ({formatBytes(zFile.bytes.length)}) <button class="btn btn-xs btn-ghost border-base-300" onclick={() => ((zFile = null), (zRes = null))}>파일 빼기</button></p>
		{:else}
			<BigText id="gz-in" aria-label="압축할 글 또는 풀 Base64·16진수" class="textarea h-28 w-full font-mono text-sm" bind:value={zIn} spellcheck="false" placeholder={zMode === 'inflate' ? 'H4sI… (gzip Base64), eJ… (zlib Base64) 또는 1f8b… 16진수' : '압축할 글'} />
		{/if}
		<DropZone onfiles={onZFiles} />
		{#if zRes?.error}
			<div role="alert" class="alert alert-error alert-soft text-sm" id="gz-error">{zRes.error}</div>
		{:else if zRes}
			<div class="flex flex-wrap items-center gap-2">
				<p class="text-base-content/70 text-sm" id="gz-info">{zRes.info}</p>
				<span class="ml-auto flex gap-1"><CopyButton text={zRes.text ?? ''} /><button class="btn btn-xs btn-ghost border-base-300" onclick={zSave}>파일로 저장</button></span>
			</div>
			<pre class="output max-h-80 overflow-auto break-all whitespace-pre-wrap" id="gz-out">{(zRes.text ?? '').length > 200_000 ? zRes.text?.slice(0, 200_000) + '\n…' : zRes.text}</pre>
			{#each zRes.notes ?? [] as n (n)}<p class="text-warning text-sm">{n}</p>{/each}
		{/if}
		<p class="text-base-content/70 text-xs">Python gzip·zlib·GNU gzip 이 만든 파일(압축 수준 0~9, 파일 이름이 든 것, 멤버 여럿, 끝에 0 이 붙은 것)을 풀고, 여기서 만든 것을 Python 이 푸는지 맞춰 봤습니다. 망가진 파일은 CRC32·Adler-32 로 짚습니다.</p>
	</div>
</section>

<section class="panel" aria-labelledby="ba-h">
	<div class="card-body gap-3">
		<h2 class="card-title" id="ba-h">HTTP Basic 인증 헤더</h2>
		<div class="grid gap-3 md:grid-cols-2">
			<label class="flex flex-col gap-1 text-sm"><span>아이디</span><input class="input w-full font-mono" bind:value={baUser} id="ba-user" autocomplete="off" spellcheck="false" /></label>
			<label class="flex flex-col gap-1 text-sm"><span>비밀번호</span><input class="input w-full font-mono" bind:value={baPass} id="ba-pass" autocomplete="off" spellcheck="false" /></label>
		</div>
		<div class="flex items-start gap-2">
			<pre class="output min-w-0 flex-1 break-all whitespace-pre-wrap" id="ba-out">Authorization: {baOut.value}</pre>
			<CopyButton text={`Authorization: ${baOut.value}`} />
		</div>
		<p class="text-base-content/70 text-xs">curl 은 <code>-u '{baUser}:…'</code>, Spring <code>RestClient</code> 는 <code>.defaultHeaders(h -&gt; h.setBasicAuth(user, pass))</code> 가 같은 값을 넣습니다.</p>
		{#each baOut.notes as n (n)}<p class="text-warning text-sm">{n}</p>{/each}
		<label class="flex flex-col gap-1 text-sm"><span>받은 헤더 풀기</span><input class="input w-full font-mono" bind:value={baHeader} id="ba-header" placeholder="Authorization: Basic dXNlcjpwYXNz" autocomplete="off" spellcheck="false" /></label>
		{#if baRead && !baRead.ok}
			<p class="text-error text-sm" role="alert">{baRead.error}</p>
		{:else if baRead?.ok}
			<p class="font-mono text-sm" id="ba-read">아이디 <code>{baRead.user}</code> · 비밀번호 <code>{baRead.pass}</code></p>
			{#each baRead.notes as n (n)}<p class="text-warning text-sm">{n}</p>{/each}
			<p class="text-base-content/70 text-xs">Basic 인증은 암호화가 아니라 Base64 로 적기만 한 것이라 HTTPS 없이 쓰면 그대로 보입니다.</p>
		{/if}
	</div>
</section>
