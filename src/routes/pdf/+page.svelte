<script lang="ts">
	import { onDestroy } from 'svelte';
	import DropZone from '#lib/DropZone.svelte';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { formatBytes } from '#lib/utils.js';
	import { openPdf, buildPdf, imageDoc, imageKind, parseRanges, chunks, rangeLabel, outName, PdfPasswordError, type ImageFit, type PageRef } from '#lib/pdf.js';
	import { openThumbDoc, closeThumbDoc, renderThumb } from '#lib/pdfthumb.js';
	import type { PDFDocument } from '@cantoo/pdf-lib';

	type Source = { id: string; name: string; size: number; kind: 'pdf' | 'image'; doc: PDFDocument; pages: number; sizes: [number, number][]; encrypted: boolean; imageUrl?: string };
	type Item = PageRef & { uid: number };
	type Locked = { file: File; bytes: Uint8Array; password: string; wrong: boolean };

	let sources = $state.raw<Source[]>([]);
	let items = $state<Item[]>([]);
	let selected = $state<Set<number>>(new Set());
	let locked = $state<Locked[]>([]);
	let errors = $state<string[]>([]);
	let busy = $state(false);
	let imageFit = $state<ImageFit>('a4');
	let thumbs = $state<Record<string, string>>({});
	let uid = 0,
		sid = 0;

	const byId = $derived(new Map(sources.map((s) => [s.id, s])));
	const total = $derived(items.length);
	let fileName = $state('');
	let outPassword = $state('');
	let splitMode = $state<'ranges' | 'every'>('ranges');
	let rangeText = $state('');
	let every = $state(1);
	let status = $state('');

	// ── 파일 넣기 ──
	async function onfiles(files: File[]) {
		busy = true;
		errors = [];
		for (const f of files) {
			try {
				await addFile(f);
			} catch (e) {
				errors = [...errors, `${f.name}: ${e instanceof Error ? e.message : String(e)}`];
			}
		}
		busy = false;
	}
	async function addFile(f: File, bytesIn?: Uint8Array, password?: string) {
		const bytes = bytesIn ?? new Uint8Array(await f.arrayBuffer());
		if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf' || new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-')) {
			let o;
			try {
				o = await openPdf(bytes, password);
			} catch (e) {
				if (e instanceof PdfPasswordError) {
					const rest = locked.filter((l) => l.file !== f);
					locked = [...rest, { file: f, bytes, password: '', wrong: e.wrong }];
					return;
				}
				throw e;
			}
			const id = `s${++sid}`;
			openThumbDoc(id, bytes, password).catch(() => {});
			addSource({ id, name: f.name, size: f.size, kind: 'pdf', doc: o.doc, pages: o.pages, sizes: o.sizes, encrypted: o.encrypted });
			if (!fileName) fileName = f.name.replace(/\.pdf$/i, '');
			return;
		}
		// 그림: JPEG·PNG 는 그대로, 나머지(WebP·GIF·BMP·AVIF…)는 브라우저가 풀어서 PNG 로
		let img = bytes;
		let kind = imageKind(bytes);
		if (!kind) {
			if (!f.type.startsWith('image/') && !/\.(webp|gif|bmp|avif|heic|tiff?|svg)$/i.test(f.name)) throw new Error('PDF 나 그림이 아닙니다');
			img = await toPng(f);
			kind = 'png';
		}
		const doc = await imageDoc(img, kind, imageFit);
		const { width, height } = doc.getPage(0).getSize();
		const id = `s${++sid}`;
		addSource({ id, name: f.name, size: f.size, kind: 'image', doc, pages: 1, sizes: [[width, height]], encrypted: false, imageUrl: URL.createObjectURL(new Blob([img as BlobPart], { type: kind === 'jpg' ? 'image/jpeg' : 'image/png' })) });
		if (!fileName) fileName = f.name.replace(/\.[^.]+$/, '');
	}
	async function toPng(f: File): Promise<Uint8Array> {
		let bmp: ImageBitmap;
		try {
			bmp = await createImageBitmap(f);
		} catch {
			throw new Error('이 브라우저가 풀지 못하는 그림 형식입니다');
		}
		const c = document.createElement('canvas');
		c.width = bmp.width;
		c.height = bmp.height;
		c.getContext('2d')!.drawImage(bmp, 0, 0);
		bmp.close();
		const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
		if (!b) throw new Error('그림을 바꾸지 못했습니다');
		return new Uint8Array(await b.arrayBuffer());
	}
	function addSource(s: Source) {
		sources = [...sources, s];
		items.push(...Array.from({ length: s.pages }, (_, i) => ({ uid: ++uid, src: s.id, index: i, rotate: 0 })));
		queueThumbs(s);
	}
	async function unlock(l: Locked) {
		const rest = locked.filter((x) => x !== l);
		try {
			await openPdf(l.bytes, l.password);
		} catch (e) {
			if (e instanceof PdfPasswordError) {
				locked = [...rest, { ...l, wrong: true }];
				return;
			}
			errors = [...errors, `${l.file.name}: ${e instanceof Error ? e.message : e}`];
			locked = rest;
			return;
		}
		locked = rest;
		await addFile(l.file, l.bytes, l.password);
	}

	// ── 미리보기 그림 (차례로 하나씩) ──
	let queue: Promise<void> = Promise.resolve();
	function queueThumbs(s: Source) {
		if (s.kind === 'image') {
			thumbs[`${s.id}:0`] = s.imageUrl!;
			return;
		}
		for (let i = 0; i < s.pages; i++) {
			queue = queue.then(async () => {
				if (!byId.has(s.id)) return; // 그 사이에 뺀 원본
				try {
					thumbs[`${s.id}:${i}`] = URL.createObjectURL(await renderThumb(s.id, i));
				} catch {
					/* 그리지 못한 쪽은 번호만 */
				}
			});
		}
	}

	function removeSource(id: string) {
		items = items.filter((it) => it.src !== id);
		const s = byId.get(id);
		sources = sources.filter((x) => x.id !== id);
		for (const k of Object.keys(thumbs)) if (k.startsWith(id + ':')) {
			URL.revokeObjectURL(thumbs[k]);
			delete thumbs[k];
		}
		if (s?.kind === 'pdf') closeThumbDoc(id);
	}
	function clearAll() {
		for (const s of sources) removeSource(s.id);
		selected = new Set();
		fileName = '';
		status = '';
	}
	onDestroy(clearAll);

	// ── 쪽 다루기 ──
	const sel = (u: number) => selected.has(u);
	function toggle(u: number, e?: MouseEvent) {
		const n = new Set(selected);
		// Shift 를 누르면 마지막으로 고른 쪽부터 여기까지
		if (e?.shiftKey && lastClicked !== null) {
			const a = items.findIndex((x) => x.uid === lastClicked),
				b = items.findIndex((x) => x.uid === u);
			for (let i = Math.min(a, b); i <= Math.max(a, b); i++) n.add(items[i].uid);
		} else if (n.has(u)) n.delete(u);
		else n.add(u);
		lastClicked = u;
		selected = n;
	}
	let lastClicked: number | null = null;
	const targets = () => (selected.size ? items.filter((x) => selected.has(x.uid)) : items);
	function rotate(list: Item[], by: number) {
		for (const it of list) it.rotate = (((it.rotate + by) % 360) + 360) % 360;
	}
	function remove(list: Item[]) {
		const gone = new Set(list.map((x) => x.uid));
		items = items.filter((x) => !gone.has(x.uid));
		selected = new Set([...selected].filter((u) => !gone.has(u)));
	}
	function move(i: number, d: number) {
		const j = i + d;
		if (j < 0 || j >= items.length) return;
		[items[i], items[j]] = [items[j], items[i]];
	}
	function duplicate(list: Item[]) {
		for (const it of list) {
			const i = items.findIndex((x) => x.uid === it.uid);
			items.splice(i + 1, 0, { ...it, uid: ++uid });
		}
	}
	// 끌어다 놓아 순서 바꾸기
	let dragUid = $state<number | null>(null);
	let overUid = $state<number | null>(null);
	function drop(target: number) {
		if (dragUid === null || dragUid === target) return;
		// 고른 쪽들을 끌면 함께 옮긴다
		const moving = sel(dragUid) ? items.filter((x) => selected.has(x.uid)) : items.filter((x) => x.uid === dragUid);
		const ids = new Set(moving.map((x) => x.uid));
		const rest = items.filter((x) => !ids.has(x.uid) || x.uid === target);
		let at = rest.findIndex((x) => x.uid === target);
		const fromIdx = items.findIndex((x) => x.uid === dragUid),
			toIdx = items.findIndex((x) => x.uid === target);
		if (ids.has(target)) return;
		if (fromIdx < toIdx) at++; // 뒤로 옮기면 놓은 쪽 다음에
		rest.splice(at, 0, ...moving);
		items = rest;
	}

	// ── 받기 ──
	const docs = () => new Map(sources.map((s) => [s.id, s.doc]));
	function save(bytes: Uint8Array, name: string) {
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
		a.download = name;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 2000);
	}
	async function run(fn: () => Promise<void>) {
		busy = true;
		status = '';
		errors = [];
		try {
			await fn();
		} catch (e) {
			errors = [e instanceof Error ? e.message : String(e)];
		} finally {
			busy = false;
		}
	}
	const refs = (l: Item[]): PageRef[] => l.map(({ src, index, rotate }) => ({ src, index, rotate }));
	const opts = () => ({ title: fileName.trim() || undefined, password: outPassword || undefined });
	const saveAll = () =>
		run(async () => {
			const b = await buildPdf(refs(items), docs(), opts());
			save(b, outName(fileName));
			status = `${items.length}쪽 · ${formatBytes(b.length)} 저장`;
		});
	const saveSelected = () =>
		run(async () => {
			const l = items.filter((x) => selected.has(x.uid));
			const b = await buildPdf(refs(l), docs(), opts());
			save(b, outName(fileName, `-${l.length}쪽`));
			status = `고른 ${l.length}쪽 · ${formatBytes(b.length)} 저장`;
		});
	/** 지금 순서의 쪽(1부터) 묶음마다 파일 하나 */
	const groups = $derived.by((): { groups: number[][]; error: string } => {
		if (!total) return { groups: [], error: '' };
		try {
			return { groups: splitMode === 'every' ? chunks(total, Math.max(1, Math.floor(every) || 1)) : parseRanges(rangeText, total), error: '' };
		} catch (e) {
			return { groups: [], error: rangeText.trim() ? (e as Error).message : '' };
		}
	});
	const saveSplit = () =>
		run(async () => {
			const gs = groups.groups;
			for (const [k, g] of gs.entries()) {
				const b = await buildPdf(refs(g.map((i) => items[i])), docs(), opts());
				save(b, outName(fileName, `-${rangeLabel(g)}`));
				status = `${k + 1}/${gs.length} 파일 저장`;
				// 여러 파일을 한꺼번에 받으면 브라우저가 막을 수 있어 조금씩 띄운다
				await new Promise((r) => setTimeout(r, 350));
			}
			status = `${gs.length}개 파일로 나눠 저장 (브라우저가 "여러 파일 받기"를 물으면 허용해 주세요)`;
		});

	const pageLabel = (it: Item) => {
		const s = byId.get(it.src);
		return s ? (sources.length > 1 ? `${s.name} · ${it.index + 1}쪽` : `${it.index + 1}쪽`) : '';
	};
	/** 화면에서 돌린 미리보기 크기: 옆으로 누우면 가로세로를 바꾼다 */
	const landscape = (it: Item) => {
		const [w, h] = byId.get(it.src)?.sizes[it.index] ?? [1, 1];
		const base = byId.get(it.src)?.doc.getPage(it.index).getRotation().angle ?? 0;
		const r = (base + it.rotate) % 180 !== 0;
		return r ? h > w : w > h;
	};
</script>

<h1 class="page-title">PDF 합치기 · 나누기 · 쪽 편집</h1>
<p class="page-lead">
	여러 PDF 와 그림을 넣고 쪽을 끌어 순서를 바꾸거나 돌리고 지운 뒤 하나로 받거나, 범위·몇 쪽씩으로 나눠 받습니다. 열기 암호가 걸린 PDF 는 암호를 넣으면 풀어서 다루고, 받을 파일에 새 암호를 걸 수도 있습니다. 파일은 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">파일</h2>
			<label class="ml-auto flex items-center gap-1 text-sm">
				그림은
				<select class="select select-xs w-auto" bind:value={imageFit} aria-label="그림 쪽 크기">
					<option value="a4">A4 에 맞춰</option>
					<option value="letter">Letter 에 맞춰</option>
					<option value="image">그림 크기 그대로</option>
				</select>
			</label>
			{#if sources.length}<button class="btn btn-xs btn-ghost" onclick={clearAll}>모두 비우기</button>{/if}
		</div>
		<DropZone {onfiles} multiple accept=".pdf,application/pdf,image/*" label="PDF·그림(JPG·PNG·WebP 등)을 끌어다 놓거나 클릭해서 선택 (여러 개 가능, 나중에 더 넣을 수 있음)" />
		{#if busy}<p class="text-sm" aria-live="polite"><span class="loading loading-spinner loading-xs"></span> 처리 중…</p>{/if}
		{#each errors as e, i (i)}<div role="alert" class="alert alert-error alert-soft py-2 text-sm">{e}</div>{/each}
		{#each locked as l (l.file)}
			<form
				class="alert alert-warning alert-soft flex flex-wrap items-center gap-2 py-2 text-sm"
				onsubmit={(e) => {
					e.preventDefault();
					unlock(l);
				}}
			>
				<span><b>{l.file.name}</b>: {l.wrong ? '암호가 맞지 않습니다.' : '열기 암호가 걸려 있습니다.'}</span>
				<input type="password" class="input input-sm w-48" placeholder="열기 암호" bind:value={l.password} aria-label="{l.file.name} 열기 암호" autocomplete="off" />
				<button class="btn btn-sm">열기</button>
				<button type="button" class="btn btn-sm btn-ghost" onclick={() => (locked = locked.filter((x) => x !== l))}>빼기</button>
			</form>
		{/each}
		{#if sources.length}
			<ul class="flex flex-wrap gap-2 text-xs" id="pdf-sources">
				{#each sources as s (s.id)}
					<li class="badge badge-ghost gap-1 py-3">
						{s.name} · {s.kind === 'image' ? '그림' : `${s.pages}쪽`} · {formatBytes(s.size)}{s.encrypted ? ' · 암호 풂' : ''}
						<button class="btn btn-ghost btn-xs px-1" onclick={() => removeSource(s.id)} aria-label="{s.name} 빼기">✕</button>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</section>

{#if total}
	<section class="panel mt-4" aria-labelledby="pg-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="pg-h" class="font-semibold">쪽 {total}개</h2>
				<span class="text-base-content/60 text-xs">끌어서 순서 바꾸기 · 눌러서 고르기(Shift 로 범위) · {selected.size ? `${selected.size}쪽 고름` : '고르지 않으면 버튼은 모든 쪽에'}</span>
				<span class="ml-auto flex flex-wrap gap-1">
					<button class="btn btn-xs" onclick={() => (selected = selected.size === total ? new Set() : new Set(items.map((x) => x.uid)))}>{selected.size === total ? '모두 풀기' : '모두 고르기'}</button>
					<button class="btn btn-xs" onclick={() => rotate(targets(), -90)} aria-label="왼쪽으로 돌리기"><RotateCcw class="size-3.5" /> 왼쪽</button>
					<button class="btn btn-xs" onclick={() => rotate(targets(), 90)} aria-label="오른쪽으로 돌리기"><RotateCw class="size-3.5" /> 오른쪽</button>
					<button class="btn btn-xs" onclick={() => duplicate(targets())} disabled={!selected.size}>복제</button>
					<button class="btn btn-xs" onclick={() => (items = items.toReversed())}>순서 뒤집기</button>
					<button class="btn btn-xs btn-error btn-soft" onclick={() => remove(targets())} disabled={!selected.size}><Trash2 class="size-3.5" /> 지우기</button>
				</span>
			</div>
			<ol class="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3" id="pdf-pages">
				{#each items as it, i (it.uid)}
					{@const t = thumbs[`${it.src}:${it.index}`]}
					<li
						class="rounded-box bg-base-100 relative flex flex-col items-center gap-1 border-2 p-2 text-xs transition
							{sel(it.uid) ? 'border-primary bg-primary/5' : 'border-base-300'} {overUid === it.uid && dragUid !== it.uid ? 'ring-primary ring-2' : ''} {dragUid === it.uid ? 'opacity-40' : ''}"
						draggable="true"
						ondragstart={(e) => {
							dragUid = it.uid;
							e.dataTransfer?.setData('text/plain', String(it.uid));
						}}
						ondragover={(e) => {
							e.preventDefault();
							overUid = it.uid;
						}}
						ondragleave={() => overUid === it.uid && (overUid = null)}
						ondrop={(e) => {
							e.preventDefault();
							drop(it.uid);
							dragUid = overUid = null;
						}}
						ondragend={() => (dragUid = overUid = null)}
					>
						<button class="flex h-40 w-full items-center justify-center" onclick={(e) => toggle(it.uid, e)} aria-pressed={sel(it.uid)} aria-label="{i + 1}번째 쪽 ({pageLabel(it)}) 고르기">
							{#if t}
								<img src={t} alt="" draggable="false" class="max-h-full max-w-full border border-black/10 shadow-sm transition-transform" style:transform="rotate({it.rotate}deg)" style:max-height={it.rotate % 180 ? '8.5rem' : undefined} style:max-width={it.rotate % 180 ? '8.5rem' : undefined} />
							{:else}
								<span class="bg-base-200 flex items-center justify-center {landscape(it) ? 'h-20 w-28' : 'h-28 w-20'}"><span class="loading loading-spinner loading-xs opacity-50"></span></span>
							{/if}
						</button>
						<div class="flex w-full items-center gap-1">
							<span class="font-semibold">{i + 1}</span>
							<span class="text-base-content/60 truncate" title={pageLabel(it)}>{pageLabel(it)}{it.rotate ? ` · ${it.rotate}°` : ''}</span>
						</div>
						<div class="flex w-full justify-between">
							<button class="btn btn-ghost btn-xs px-1" onclick={() => move(i, -1)} disabled={i === 0} aria-label="앞으로">←</button>
							<button class="btn btn-ghost btn-xs px-1" onclick={() => rotate([it], -90)} aria-label="왼쪽으로 돌리기"><RotateCcw class="size-3.5" /></button>
							<button class="btn btn-ghost btn-xs px-1" onclick={() => rotate([it], 90)} aria-label="오른쪽으로 돌리기"><RotateCw class="size-3.5" /></button>
							<button class="btn btn-ghost btn-xs px-1" onclick={() => remove([it])} aria-label="이 쪽 지우기"><Trash2 class="size-3.5" /></button>
							<button class="btn btn-ghost btn-xs px-1" onclick={() => move(i, 1)} disabled={i === total - 1} aria-label="뒤로">→</button>
						</div>
					</li>
				{/each}
			</ol>
		</div>
	</section>

	<section class="panel mt-4" aria-labelledby="out-h">
		<div class="card-body gap-3">
			<h2 id="out-h" class="font-semibold">받기</h2>
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<label class="input input-sm w-64"><span class="label">파일명</span><input type="text" bind:value={fileName} placeholder="document" aria-label="파일명" /></label>
				<label class="input input-sm w-56"><span class="label">새 열기 암호</span><input type="password" bind:value={outPassword} placeholder="없음" aria-label="받을 파일의 열기 암호" autocomplete="new-password" /></label>
				<span class="flex-1"></span>
				<button class="btn btn-sm" onclick={saveSelected} disabled={busy || !selected.size}>고른 쪽만 받기</button>
				<button class="btn btn-sm btn-primary" onclick={saveAll} disabled={busy}>한 PDF 로 받기 ({total}쪽)</button>
			</div>
			<div class="border-base-300 rounded-box flex flex-wrap items-center gap-2 border p-3 text-sm">
				<span class="font-medium">나눠 받기</span>
				<div role="radiogroup" class="join" aria-label="나누는 방법">
					<button role="radio" aria-checked={splitMode === 'ranges'} class="btn btn-xs join-item" class:btn-active={splitMode === 'ranges'} onclick={() => (splitMode = 'ranges')}>범위로</button>
					<button role="radio" aria-checked={splitMode === 'every'} class="btn btn-xs join-item" class:btn-active={splitMode === 'every'} onclick={() => (splitMode = 'every')}>몇 쪽씩</button>
				</div>
				{#if splitMode === 'ranges'}
					<input class="input input-sm w-64 font-mono" bind:value={rangeText} placeholder="1-3, 5, 8-끝" aria-label="쪽 범위" />
					<span class="text-base-content/60 text-xs">쉼표마다 파일 하나 · 지금 보이는 순서의 번호</span>
				{:else}
					<input type="number" min="1" max={total} class="input input-sm w-20" bind:value={every} aria-label="몇 쪽씩" /> 쪽씩
				{/if}
				<span class="flex-1"></span>
				{#if groups.groups.length}<span class="text-base-content/60 text-xs" id="pdf-split-plan">{groups.groups.length}개 파일: {groups.groups.slice(0, 6).map(rangeLabel).join(', ')}{groups.groups.length > 6 ? ' …' : ''}</span>{/if}
				<button class="btn btn-sm" onclick={saveSplit} disabled={busy || !groups.groups.length}>나눠 받기</button>
			</div>
			{#if groups.error}<p class="text-warning text-xs">{groups.error}</p>{/if}
			{#if status}<p class="text-success text-sm" aria-live="polite" id="pdf-status">{status}</p>{/if}
			<p class="text-base-content/60 text-xs">
				쪽을 그대로 옮겨 붙이므로 글자 선택·검색은 그대로 됩니다. 목차(책갈피)는 옮기지 않고, 양식 입력칸은 제대로 옮겨지지 않을 수 있습니다. 암호를 풀고 받은 파일에는 암호가 없습니다: 필요하면 새 열기 암호를 넣으세요 (AES-256).
			</p>
		</div>
	</section>
{/if}
