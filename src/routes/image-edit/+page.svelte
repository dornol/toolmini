<script lang="ts">
	import { onMount, tick } from 'svelte';
	import type { Component } from 'svelte';
	import DropZone from '#lib/DropZone.svelte';
	import ImageConvertPanel from '#lib/ImageConvertPanel.svelte';
	import BgRemovePanel from '#lib/BgRemovePanel.svelte';
	import { formatBytes } from '#lib/utils.js';
	import { finalize, cssFilter, NO_ADJUST, FONT, type Adjust } from '#lib/image-ops.js';
	import * as D from '#lib/image-doc.js';
	import type { Obj, ObjType, Doc, Pt, Rect, Handle, Fill } from '#lib/image-doc.js';
	import MousePointer2 from '@lucide/svelte/icons/mouse-pointer-2';
	import CropIcon from '@lucide/svelte/icons/crop';
	import Grid3x3 from '@lucide/svelte/icons/grid-3x3';
	import Droplets from '@lucide/svelte/icons/droplets';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Focus from '@lucide/svelte/icons/focus';
	import Square from '@lucide/svelte/icons/square';
	import Circle from '@lucide/svelte/icons/circle';
	import MoveUpRight from '@lucide/svelte/icons/move-up-right';
	import Minus from '@lucide/svelte/icons/minus';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Highlighter from '@lucide/svelte/icons/highlighter';
	import Type from '@lucide/svelte/icons/type';
	import ListOrdered from '@lucide/svelte/icons/list-ordered';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import FlipH from '@lucide/svelte/icons/flip-horizontal-2';
	import FlipV from '@lucide/svelte/icons/flip-vertical-2';
	import Undo2 from '@lucide/svelte/icons/undo-2';
	import Redo2 from '@lucide/svelte/icons/redo-2';
	import ZoomIn from '@lucide/svelte/icons/zoom-in';
	import ZoomOut from '@lucide/svelte/icons/zoom-out';
	import Keyboard from '@lucide/svelte/icons/keyboard';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import ScanSearch from '@lucide/svelte/icons/scan-search';
	import { OcrEngine, OCR_TOTAL, ocrModelsCached, type Progress } from '#lib/ocr-engine.js';
	import { findInImage } from '#lib/image-redact.js';
	import { KINDS, defaultKinds, type Kind } from '#lib/redact.js';
	import { loadSession, saveSession, clearSession, nextObjId, ago, autosaveOn, setAutosave, type Session } from '#lib/image-session.js';

	// ── 도구 ──
	type Tool = 'select' | 'crop' | ObjType;
	const TOOLS: { id: Tool; label: string; key: string; icon: Component; tip: string }[] = [
		{ id: 'select', label: '선택', key: 'V', icon: MousePointer2, tip: '객체를 골라 옮기고 크기 조절 · 빈 곳을 끌면 여러 개 선택' },
		{ id: 'crop', label: '자르기', key: 'C', icon: CropIcon, tip: '끈 영역만 남기기' },
		{ id: 'mosaic', label: '모자이크', key: 'M', icon: Grid3x3, tip: '영역을 픽셀화' },
		{ id: 'blur', label: '블러', key: 'B', icon: Droplets, tip: '영역을 흐리게' },
		{ id: 'redact', label: '가리기', key: 'X', icon: EyeOff, tip: '단색으로 완전히 덮기 (민감 정보에 가장 안전)' },
		{ id: 'spotlight', label: '강조', key: 'S', icon: Focus, tip: '영역 밖을 어둡게' },
		{ id: 'rect', label: '사각형', key: 'R', icon: Square, tip: 'Shift: 정사각형' },
		{ id: 'ellipse', label: '타원', key: 'O', icon: Circle, tip: 'Shift: 원' },
		{ id: 'arrow', label: '화살표', key: 'A', icon: MoveUpRight, tip: 'Shift: 45° 단위' },
		{ id: 'line', label: '선', key: 'L', icon: Minus, tip: 'Shift: 45° 단위' },
		{ id: 'pen', label: '펜', key: 'P', icon: Pencil, tip: '자유 곡선' },
		{ id: 'highlight', label: '형광펜', key: 'H', icon: Highlighter, tip: '밑의 글자가 비치는 형광펜' },
		{ id: 'text', label: '텍스트', key: 'T', icon: Type, tip: '클릭한 곳에 바로 입력 · 더블클릭으로 고치기' },
		{ id: 'step', label: '번호', key: 'N', icon: ListOrdered, tip: '클릭할 때마다 ① ② ③ 순서 번호' },
		{ id: 'zoom', label: '돋보기', key: 'Z', icon: ScanSearch, tip: '끈 영역을 옆에 크게 보여 주기 · 렌즈와 원본 영역을 따로 옮길 수 있음' }
	];
	const KEY_TOOL = Object.fromEntries(TOOLS.map((t) => [t.key.toLowerCase(), t.id]));
	const LABEL: Record<ObjType, string> = Object.fromEntries(TOOLS.filter((t) => t.id !== 'select' && t.id !== 'crop').map((t) => [t.id, t.label])) as Record<ObjType, string>;

	// ── 스타일 컨트롤 ──
	type Ctl = 'color' | 'width' | 'fill' | 'round' | 'block' | 'radius' | 'redactColor' | 'dim' | 'size' | 'bg' | 'outline' | 'stepSize' | 'hlColor' | 'hlWidth' | 'zoomK' | 'shape';
	const CTLS: Record<ObjType, Ctl[]> = {
		mosaic: ['block'],
		blur: ['radius'],
		redact: ['redactColor'],
		spotlight: ['dim'],
		rect: ['color', 'width', 'fill', 'round'],
		ellipse: ['color', 'width', 'fill'],
		arrow: ['color', 'width'],
		line: ['color', 'width'],
		pen: ['color', 'width'],
		highlight: ['hlColor', 'hlWidth'],
		text: ['color', 'size', 'bg', 'outline'],
		step: ['color', 'stepSize'],
		zoom: ['color', 'width', 'zoomK', 'shape']
	};
	const OBJKEY: Record<Ctl, string> = { color: 'color', width: 'width', fill: 'fill', round: 'round', block: 'block', radius: 'radius', redactColor: 'color', dim: 'dim', size: 'size', bg: 'bg', outline: 'outline', stepSize: 'size', hlColor: 'color', hlWidth: 'width', zoomK: 'k', shape: 'shape' };
	type Style = { color: string; width: number; fill: Fill; round: boolean; block: number; radius: number; redactColor: string; dim: number; size: number; bg: boolean; outline: boolean; stepSize: number; hlColor: string; hlWidth: number; zoomK: number; shape: D.ZoomShape };
	let style = $state<Style>({ color: '#ef4444', width: 4, fill: 'none', round: true, block: 12, radius: 8, redactColor: '#000000', dim: 0.55, size: 32, bg: false, outline: true, stepSize: 18, hlColor: '#facc15', hlWidth: 20, zoomK: 2, shape: 'rect' });
	const PALETTE = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#3b82f6', '#a855f7', '#ffffff', '#000000'];

	// ── 문서 · 기록 ──
	let base = $state.raw<ImageBitmap | null>(null);
	let fileName = $state('image');
	let fileSize = $state(0);
	let doc = $state.raw<Doc>({ geo: [], objs: [] });
	let past = $state.raw<{ doc: Doc; key?: string; at: number }[]>([]);
	let future = $state.raw<Doc[]>([]);
	let live = $state.raw<Doc | null>(null);
	let sel = $state.raw<number[]>([]);
	let tool = $state<Tool>('select');
	function setTool(t: Tool) {
		if (t === tool) return;
		commitText();
		tool = t;
		// 다른 그리기 도구로 바꾸면 선택을 풀어, 설정 줄이 그 도구의 설정을 보이게 한다
		if (t !== 'select') sel = [];
	}
	let adjust = $state<Adjust>({ ...NO_ADJUST });
	let format = $state<'image/png' | 'image/jpeg' | 'image/webp'>('image/png');
	let quality = $state(0.92);
	let loadError = $state('');
	let nextId = 1;
	let clip: Obj[] = [];

	/** key가 같은 연속 변경(슬라이더 끌기 등)은 기록 하나로 묶는다 */
	function commit(next: Doc, key?: string) {
		const last = past[past.length - 1];
		if (!(key && last?.key === key && Date.now() - last.at < 1500)) past = [...past.slice(-199), { doc, key, at: Date.now() }];
		else past = [...past.slice(0, -1), { ...last, at: Date.now() }];
		doc = next;
		future = [];
		sel = sel.filter((id) => next.objs.some((o) => o.id === id));
	}
	function undo() {
		const last = past[past.length - 1];
		if (!last) return;
		future = [doc, ...future];
		doc = last.doc;
		past = past.slice(0, -1);
		sel = sel.filter((id) => doc.objs.some((o) => o.id === id));
	}
	function redo() {
		if (!future.length) return;
		past = [...past, { doc, at: 0 }];
		doc = future[0];
		future = future.slice(1);
	}

	let shown = $derived(live ?? doc);
	let baseCanvas = $derived(base ? D.renderBase(base, shown.geo) : null);
	let W = $derived(baseCanvas?.width ?? 0);
	let H = $derived(baseCanvas?.height ?? 0);

	// ── 그리기 상태 ──
	type Drag =
		| { mode: 'create'; draft: Obj; start: Pt }
		| { mode: 'move'; start: Pt; orig: Obj[]; moved: boolean; part?: 'lens' | 'src' }
		| { mode: 'resize'; start: Obj; h: Handle }
		| { mode: 'marquee'; start: Pt; now: Pt; add: boolean }
		| { mode: 'crop'; start: Pt; now: Pt }
		| { mode: 'pan'; x: number; y: number; sl: number; st: number };
	let drag = $state.raw<Drag | null>(null);
	let cropRatio = $state<number | null>(null);

	// ── 텍스트 입력 ──
	let editing = $state<{ id: number | null; at: Pt; value: string } | null>(null);
	let editor = $state<HTMLTextAreaElement>();

	let composite = $derived.by(() => {
		if (!baseCanvas) return null;
		const objs = drag?.mode === 'create' ? [...shown.objs, drag.draft] : shown.objs;
		return D.renderDoc(baseCanvas, objs, editing?.id ?? undefined);
	});

	let view = $state<HTMLCanvasElement>();
	$effect(() => {
		if (!view || !composite) return;
		view.width = composite.width;
		view.height = composite.height;
		view.getContext('2d')!.drawImage(composite, 0, 0);
	});

	// ── 확대 ──
	let stage = $state<HTMLDivElement>();
	let stageW = $state(800);
	let stageH = $state(600);
	let zoom = $state<number | 'fit'>('fit');
	let fitScale = $derived(W ? Math.min(1, (stageW - 32) / W, (stageH - 32) / H) : 1);
	let scale = $derived(zoom === 'fit' ? fitScale : zoom);
	const ZOOMS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, 4, 6, 8];
	function zoomStep(dir: 1 | -1, around?: { cx: number; cy: number }) {
		const cur = scale;
		const next = dir > 0 ? (ZOOMS.find((z) => z > cur + 1e-6) ?? 8) : ([...ZOOMS].reverse().find((z) => z < cur - 1e-6) ?? 0.1);
		setZoom(next, around);
	}
	async function setZoom(z: number | 'fit', around?: { cx: number; cy: number }) {
		if (!stage) return;
		const old = scale;
		const r = stage.getBoundingClientRect();
		const cx = around?.cx ?? r.left + r.width / 2;
		const cy = around?.cy ?? r.top + r.height / 2;
		// 커서 아래의 이미지 지점이 그대로 있도록 스크롤을 맞춘다
		const ix = (stage.scrollLeft + cx - r.left - pad()) / old;
		const iy = (stage.scrollTop + cy - r.top - pad()) / old;
		zoom = z;
		await tick();
		stage.scrollLeft = ix * scale + pad() - (cx - r.left);
		stage.scrollTop = iy * scale + pad() - (cy - r.top);
	}
	const pad = () => 16;

	// ── 불러오기 ──
	async function load(file: Blob, name = 'image') {
		loadError = '';
		try {
			let bmp: ImageBitmap;
			try {
				bmp = await createImageBitmap(file);
			} catch {
				const url = URL.createObjectURL(file);
				const img = new Image();
				img.src = url;
				await img.decode();
				bmp = await createImageBitmap(img);
				URL.revokeObjectURL(url);
			}
			srcBlob = file;
			srcName = name;
			found = null;
			arError = '';
			base = bmp;
			doc = { geo: [], objs: [] };
			past = [];
			future = [];
			sel = [];
			editing = null;
			adjust = { ...NO_ADJUST };
			zoom = 'fit';
			fileName = name.replace(/\.[^.]+$/, '') || 'image';
			fileSize = file.size;
			const s = Math.min(bmp.width, bmp.height);
			style.width = Math.max(2, Math.round(s / 200));
			style.block = Math.max(6, Math.round(s / 60));
			style.radius = Math.max(4, Math.round(s / 80));
			style.size = Math.max(14, Math.round(s / 22));
			style.stepSize = Math.max(10, Math.round(s / 40));
			style.hlWidth = Math.max(10, Math.round(s / 45));
			return true;
		} catch {
			loadError = '이미지를 열 수 없습니다. PNG, JPG, GIF, WebP, SVG, BMP를 지원합니다.';
			return false;
		}
	}

	// ── 좌표 ──
	function toImage(e: { clientX: number; clientY: number }, clamp = false): Pt {
		const r = view!.getBoundingClientRect();
		const p = { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
		return clamp ? { x: Math.max(0, Math.min(W, p.x)), y: Math.max(0, Math.min(H, p.y)) } : p;
	}
	const tol = () => 6 / scale;
	const selected = $derived(shown.objs.filter((o) => sel.includes(o.id)));

	function newObj(type: ObjType, a: Pt, b: Pt, shift: boolean): Obj {
		const id = nextId++;
		const r = D.dragRect(a, b, shift && (type === 'rect' || type === 'ellipse' || type === 'spotlight' || type === 'zoom'));
		switch (type) {
			case 'mosaic':
				return { id, t: type, r, block: style.block };
			case 'blur':
				return { id, t: type, r, radius: style.radius };
			case 'redact':
				return { id, t: type, r, color: style.redactColor };
			case 'spotlight':
				return { id, t: type, r, dim: style.dim };
			case 'rect':
				return { id, t: type, r, color: style.color, width: style.width, fill: style.fill, round: style.round };
			case 'ellipse':
				return { id, t: type, r, color: style.color, width: style.width, fill: style.fill };
			case 'arrow':
			case 'line':
				return { id, t: type, a, b: shift ? D.snapAngle(a, b) : b, color: style.color, width: style.width };
			case 'pen':
				return { id, t: type, pts: [a], color: style.color, width: style.width };
			case 'highlight':
				return { id, t: type, pts: [a], color: style.hlColor, width: style.hlWidth };
			case 'step':
				return { id, t: type, at: a, n: D.nextStep(doc.objs), color: style.color, size: style.stepSize };
			case 'text':
				return { id, t: type, at: a, text: '', color: style.color, size: style.size, bg: style.bg, outline: style.outline };
			case 'zoom': {
				// 끈 영역이 원본, 렌즈는 옆 빈자리에
				const z = D.placeZoom(r, style.zoomK, W, H);
				return { id, t: type, c: z.c, r: z.r, k: z.k, shape: style.shape, color: style.color, width: style.width };
			}
		}
	}

	/** 돋보기 하나만 골랐을 때 렌즈·원본 중 누른 쪽만 옮긴다 */
	function movePart(objs: Obj[], p: Pt): 'lens' | 'src' | undefined {
		return objs.length === 1 && objs[0].t === 'zoom' ? (D.zoomPart(objs[0], p, tol()) ?? undefined) : undefined;
	}

	function handleAt(p: Pt): { o: Obj; h: Handle } | null {
		if (selected.length !== 1) return null;
		const o = selected[0];
		const t = tol() * 1.5;
		for (const { h, p: q } of D.handles(o)) if (Math.abs(p.x - q.x) <= t && Math.abs(p.y - q.y) <= t) return { o, h };
		return null;
	}

	let spaceDown = $state(false);

	function down(e: PointerEvent) {
		if (!composite) return;
		// 기본 동작(포커스 이동)이 막 연 텍스트 입력창을 blur 시키지 않도록
		e.preventDefault();
		if (editing) {
			commitText();
			if (tool === 'text') return;
		}
		if (e.button === 1 || spaceDown) {
			e.preventDefault();
			drag = { mode: 'pan', x: e.clientX, y: e.clientY, sl: stage!.scrollLeft, st: stage!.scrollTop };
			(e.currentTarget as Element).setPointerCapture(e.pointerId);
			return;
		}
		if (e.button !== 0) return;
		const p = toImage(e);
		(e.currentTarget as Element).setPointerCapture(e.pointerId);

		const hh = handleAt(p);
		if (hh && tool !== 'crop') {
			drag = { mode: 'resize', start: hh.o, h: hh.h };
			return;
		}
		if (tool === 'crop') {
			drag = { mode: 'crop', start: toImage(e, true), now: toImage(e, true) };
			return;
		}
		if (tool === 'select') {
			const o = D.pick(shown.objs, p, tol());
			if (o) {
				if (e.shiftKey) {
					sel = sel.includes(o.id) ? sel.filter((x) => x !== o.id) : [...sel, o.id];
					return;
				}
				if (!sel.includes(o.id)) sel = [o.id];
				const orig = shown.objs.filter((x) => sel.includes(x.id));
				drag = { mode: 'move', start: p, orig, moved: false, part: movePart(orig, p) };
			} else {
				if (!e.shiftKey) sel = [];
				drag = { mode: 'marquee', start: p, now: p, add: e.shiftKey };
			}
			return;
		}
		// 그리기 도구: 선택된 객체 위를 누르면 옮기기
		const onSel = selected.find((o) => D.hit(o, p, tol()));
		if (onSel) {
			drag = { mode: 'move', start: p, orig: selected, moved: false, part: movePart(selected, p) };
			return;
		}
		if (tool === 'text') {
			const t = D.pick(
				shown.objs.filter((o) => o.t === 'text'),
				p,
				tol()
			);
			if (t && t.t === 'text') startEdit(t);
			else startEdit(null, p);
			return;
		}
		if (tool === 'step') {
			const o = newObj('step', p, p, false);
			commit({ ...doc, objs: [...doc.objs, o] });
			sel = [o.id];
			return;
		}
		drag = { mode: 'create', draft: newObj(tool, p, p, e.shiftKey), start: p };
	}

	function move(e: PointerEvent) {
		if (!drag) {
			updateCursor(e);
			return;
		}
		const d = drag;
		if (d.mode === 'pan') {
			stage!.scrollLeft = d.sl - (e.clientX - d.x);
			stage!.scrollTop = d.st - (e.clientY - d.y);
			return;
		}
		const p = toImage(e);
		switch (d.mode) {
			case 'create': {
				const o = d.draft;
				if (o.t === 'pen' || o.t === 'highlight') {
					const last = o.pts[o.pts.length - 1];
					if (Math.hypot(p.x - last.x, p.y - last.y) * scale < 2) return;
					// 형광펜 + Shift: 곧은 선
					drag = { ...d, draft: { ...o, pts: e.shiftKey ? [o.pts[0], p] : [...o.pts, p] } };
				} else {
					const n = newObj(o.t, d.start, p, e.shiftKey);
					drag = { ...d, draft: { ...n, id: o.id } as Obj };
				}
				break;
			}
			case 'move': {
				let dx = p.x - d.start.x;
				let dy = p.y - d.start.y;
				if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
				const moved = new Map(d.orig.map((o) => [o.id, d.part && o.t === 'zoom' ? D.moveZoomPart(o, d.part, dx, dy) : D.moveObj(o, dx, dy)]));
				live = { ...doc, objs: doc.objs.map((o) => moved.get(o.id) ?? o) };
				drag = { ...d, moved: d.moved || Math.hypot(dx, dy) * scale > 2 };
				break;
			}
			case 'resize': {
				const n = D.resizeObj(d.start, d.start, d.h, p, e.shiftKey);
				live = { ...doc, objs: doc.objs.map((o) => (o.id === n.id ? n : o)) };
				break;
			}
			case 'marquee':
				drag = { ...d, now: p };
				break;
			case 'crop':
				drag = { ...d, now: toImage(e, true) };
				break;
		}
	}

	function up(e: PointerEvent) {
		const d = drag;
		drag = null;
		if (!d) return;
		switch (d.mode) {
			case 'create': {
				const o = d.draft;
				const b = D.bbox(o);
				const big = o.t === 'zoom' ? o.r.w / o.k >= 3 && o.r.h / o.k >= 3 : 'r' in o ? o.r.w >= 3 && o.r.h >= 3 : 'a' in o ? Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) >= 3 : true;
				if (!big || b.w <= 0) return;
				commit({ ...doc, objs: [...doc.objs, o] });
				sel = PATH_SELECT.has(o.t) ? [] : [o.id];
				break;
			}
			case 'move':
			case 'resize':
				if (live && (d.mode === 'resize' || d.moved)) commit(live);
				live = null;
				break;
			case 'marquee': {
				const r = D.dragRect(d.start, d.now, false);
				if (r.w * scale < 3 && r.h * scale < 3) break;
				const got = D.inMarquee(shown.objs, r).map((o) => o.id);
				sel = d.add ? [...new Set([...sel, ...got])] : got;
				break;
			}
			case 'crop': {
				const r = D.dragRect(d.start, d.now, e.shiftKey && !cropRatio, cropRatio ?? undefined);
				const c = { x: Math.round(Math.max(0, r.x)), y: Math.round(Math.max(0, r.y)), w: 0, h: 0 };
				c.w = Math.round(Math.min(W, r.x + r.w)) - c.x;
				c.h = Math.round(Math.min(H, r.y + r.h)) - c.y;
				if (c.w >= 2 && c.h >= 2) geo({ t: 'crop', r: c });
				break;
			}
		}
	}
	// 펜·형광펜은 그린 뒤 선택하지 않는다 (이어서 그리기 편하게)
	const PATH_SELECT = new Set<ObjType>(['pen', 'highlight']);

	function dblclick(e: MouseEvent) {
		const p = toImage(e);
		const t = D.pick(shown.objs, p, tol());
		if (t?.t === 'text') startEdit(t);
	}

	let cursor = $state('crosshair');
	const HANDLE_CURSOR: Record<string, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', a: 'move', b: 'move' };
	function updateCursor(e: PointerEvent) {
		if (spaceDown) return void (cursor = 'grab');
		const p = toImage(e);
		const hh = handleAt(p);
		if (hh) return void (cursor = HANDLE_CURSOR[hh.h]);
		if (tool === 'select') return void (cursor = D.pick(shown.objs, p, tol()) ? 'move' : 'default');
		if (selected.some((o) => D.hit(o, p, tol()))) return void (cursor = 'move');
		cursor = tool === 'text' ? 'text' : 'crosshair';
	}

	// ── 텍스트 편집 ──
	async function startEdit(o: Extract<Obj, { t: 'text' }> | null, at?: Pt) {
		editing = o ? { id: o.id, at: o.at, value: o.text } : { id: null, at: at!, value: '' };
		if (o) sel = [o.id];
		await tick();
		editor?.focus();
		editor?.select();
	}
	function commitText() {
		const e = editing;
		if (!e) return;
		editing = null;
		const text = e.value.replace(/\s+$/, '');
		if (e.id === null) {
			if (!text) return;
			const o = { ...newObj('text', e.at, e.at, false), text } as Obj;
			commit({ ...doc, objs: [...doc.objs, o] });
			sel = [o.id];
		} else {
			const cur = doc.objs.find((o) => o.id === e.id);
			if (!cur || cur.t !== 'text' || cur.text === text) return;
			commit({ ...doc, objs: text ? doc.objs.map((o) => (o.id === e.id ? { ...cur, text } : o)) : doc.objs.filter((o) => o.id !== e.id) });
		}
	}
	let editStyle = $derived.by(() => {
		if (!editing) return null;
		const o = editing.id !== null ? (doc.objs.find((x) => x.id === editing!.id) as Extract<Obj, { t: 'text' }> | undefined) : undefined;
		return { color: o?.color ?? style.color, size: o?.size ?? style.size };
	});

	// ── 기하 연산 ──
	function geo(g: D.Geo) {
		commit(D.applyGeo(doc, g, W, H));
		sel = [];
		if (g.t !== 'flip') zoom = 'fit';
	}

	// ── 선택한 객체 다루기 ──
	function updateSel(fn: (o: Obj) => Obj, key?: string) {
		if (!sel.length) return;
		commit({ ...doc, objs: doc.objs.map((o) => (sel.includes(o.id) ? fn(o) : o)) }, key);
	}
	function del() {
		if (!sel.length) return;
		commit({ ...doc, objs: doc.objs.filter((o) => !sel.includes(o.id)) });
		sel = [];
	}
	function duplicate(objs = selected, offset = 12 / Math.max(scale, 0.25)) {
		if (!objs.length) return;
		const copies = objs.map((o) => ({ ...D.moveObj(o, offset, offset), id: nextId++, ...(o.t === 'step' ? { n: D.nextStep(doc.objs) } : {}) }) as Obj);
		commit({ ...doc, objs: [...doc.objs, ...copies] });
		sel = copies.map((o) => o.id);
	}
	function reorder(where: 'front' | 'back' | 'up' | 'down') {
		if (!sel.length) return;
		const objs = [...doc.objs];
		const picked = objs.filter((o) => sel.includes(o.id));
		let rest = objs.filter((o) => !sel.includes(o.id));
		if (where === 'front') rest = [...rest, ...picked];
		else if (where === 'back') rest = [...picked, ...rest];
		else {
			// 한 칸씩
			const arr = [...objs];
			const idx = arr.map((o, i) => (sel.includes(o.id) ? i : -1)).filter((i) => i >= 0);
			for (const i of where === 'up' ? idx.reverse() : idx) {
				const j = where === 'up' ? i + 1 : i - 1;
				if (j < 0 || j >= arr.length || sel.includes(arr[j].id)) continue;
				[arr[i], arr[j]] = [arr[j], arr[i]];
			}
			rest = arr;
		}
		commit({ ...doc, objs: rest });
	}

	// ── 스타일 컨트롤 ──
	let activeTypes = $derived<ObjType[]>(selected.length ? [...new Set(selected.map((o) => o.t))] : tool === 'select' || tool === 'crop' ? [] : [tool]);
	let ctls = $derived.by(() => {
		if (!activeTypes.length) return [] as Ctl[];
		return CTLS[activeTypes[0]].filter((c) => activeTypes.every((t) => CTLS[t].includes(c)));
	});
	function getCtl(c: Ctl): never {
		const o = selected.find((x) => CTLS[x.t].includes(c));
		return (o ? (o as Record<string, unknown>)[OBJKEY[c]] : style[c]) as never;
	}
	function setCtl(c: Ctl, v: unknown) {
		(style as Record<string, unknown>)[c] = v;
		if (selected.length) updateSel((o) => (CTLS[o.t].includes(c) ? ({ ...o, [OBJKEY[c]]: v } as Obj) : o), 'ctl:' + c + sel.join(','));
	}
	function bump(dir: 1 | -1) {
		const c = (['width', 'hlWidth', 'size', 'stepSize', 'block', 'radius'] as Ctl[]).find((x) => ctls.includes(x));
		if (!c) return;
		const v = Number(getCtl(c));
		setCtl(c, Math.max(1, Math.round(v + dir * Math.max(1, v * 0.15))));
	}

	// ── 키보드 ──
	let showKeys = $state(false);
	let keysDialog = $state<HTMLDialogElement>();
	$effect(() => {
		if (showKeys) keysDialog?.showModal();
		else keysDialog?.close();
	});

	onMount(() => {
		const typing = (t: EventTarget | null) => !!(t as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]');
		const onKey = (e: KeyboardEvent) => {
			if (tab !== 'edit' || !base || typing(e.target) || showKeys) return;
			const mod = e.metaKey || e.ctrlKey;
			const k = e.key.toLowerCase();
			if (mod) {
				const act: Record<string, () => void> = {
					z: () => (e.shiftKey ? redo() : undo()),
					y: redo,
					a: () => (sel = shown.objs.map((o) => o.id)),
					d: () => duplicate(),
					c: () => (e.shiftKey ? copyImage() : sel.length ? (clip = selected) : undefined),
					s: download,
					'=': () => zoomStep(1),
					'+': () => zoomStep(1),
					'-': () => zoomStep(-1),
					'0': () => setZoom('fit'),
					'1': () => setZoom(1),
					']': () => reorder(e.shiftKey ? 'front' : 'up'),
					'[': () => reorder(e.shiftKey ? 'back' : 'down')
				};
				const f = act[k];
				if (f && !(k === 'c' && !e.shiftKey && !sel.length)) {
					e.preventDefault();
					f();
				}
				return;
			}
			if (e.key === ' ' && !(e.target as HTMLElement)?.closest?.('button, a')) {
				e.preventDefault();
				spaceDown = true;
				cursor = 'grab';
				return;
			}
			if (e.key === 'Escape') {
				if (drag) {
					drag = null;
					live = null;
				} else if (sel.length) sel = [];
				else setTool('select');
				return;
			}
			if (e.key === 'Delete' || e.key === 'Backspace') {
				if (sel.length) {
					e.preventDefault();
					del();
				}
				return;
			}
			if (e.key.startsWith('Arrow') && sel.length) {
				e.preventDefault();
				const s = (e.shiftKey ? 10 : 1) / Math.min(1, scale);
				const dx = e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0;
				const dy = e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0;
				updateSel((o) => D.moveObj(o, dx, dy), 'nudge' + sel.join(','));
				return;
			}
			if (e.key === 'Enter' && selected.length === 1 && selected[0].t === 'text') {
				e.preventDefault();
				startEdit(selected[0]);
				return;
			}
			if (e.key === '[' || e.key === ']') return bump(e.key === ']' ? 1 : -1);
			if (e.key === '?') return void (showKeys = true);
			if (e.altKey || e.shiftKey) return;
			const t = KEY_TOOL[k];
			if (t) setTool(t as Tool);
		};
		const onKeyUp = (e: KeyboardEvent) => {
			if (e.key === ' ') {
				spaceDown = false;
				cursor = tool === 'select' ? 'default' : 'crosshair';
			}
		};
		const onPaste = (e: ClipboardEvent) => {
			if (tab !== 'edit' || typing(e.target)) return;
			const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
			if (f) {
				e.preventDefault();
				if (!base || !doc.objs.length || confirm('지금 편집 중인 이미지를 붙여 넣은 이미지로 바꿀까요?')) load(f, 'pasted');
				return;
			}
			if (clip.length && base) {
				e.preventDefault();
				duplicate(clip);
			}
		};
		const onWheel = (e: WheelEvent) => {
			if (tab !== 'edit' || !(e.ctrlKey || e.metaKey) || !base) return;
			e.preventDefault();
			zoomStep(e.deltaY < 0 ? 1 : -1, { cx: e.clientX, cy: e.clientY });
		};
		window.addEventListener('keydown', onKey);
		window.addEventListener('keyup', onKeyUp);
		window.addEventListener('paste', onPaste);
		window.addEventListener('wheel', onWheel, { passive: false });
		return () => {
			window.removeEventListener('keydown', onKey);
			window.removeEventListener('keyup', onKeyUp);
			window.removeEventListener('paste', onPaste);
			window.removeEventListener('wheel', onWheel);
		};
	});

	// ── 크기 조절 ──
	let resizeW = $state(0);
	let resizeH = $state(0);
	let keepRatio = $state(true);
	$effect(() => {
		resizeW = W;
		resizeH = H;
	});
	function setResizeW(v: number) {
		resizeW = v;
		if (keepRatio && W) resizeH = Math.max(1, Math.round((v * H) / W));
	}
	function setResizeH(v: number) {
		resizeH = v;
		if (keepRatio && H) resizeW = Math.max(1, Math.round((v * W) / H));
	}

	// ── 저장 ──
	let exportInfo = $state('');
	function output(fillBg: string | null) {
		return finalize(D.renderDoc(baseCanvas!, doc.objs), adjust, fillBg);
	}
	async function download() {
		if (!baseCanvas) return;
		commitText();
		const out = output(format === 'image/jpeg' ? '#ffffff' : null);
		const blob = await new Promise<Blob | null>((res) => out.toBlob(res, format, format === 'image/png' ? undefined : quality));
		if (!blob) return;
		exportInfo = `${formatBytes(blob.size)} · ${out.width}×${out.height}`;
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `${fileName}-edited.${format.split('/')[1].replace('jpeg', 'jpg')}`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	}
	let canCopy = $state(false);
	onMount(() => (canCopy = window.isSecureContext && 'ClipboardItem' in window));

	/** 편집 / 여러 장 변환 (예전 /image-convert) / 배경 제거 (예전 /bg-remove) */
	type Tab = 'edit' | 'convert' | 'bg';
	let tab = $state<Tab>('edit');
	let bgPanel = $state<ReturnType<typeof BgRemovePanel>>();
	onMount(() => {
		const t = new URLSearchParams(location.search).get('tab');
		if (t === 'convert' || t === 'bg') tab = t;
	});
	function setTab(t: Tab) {
		tab = t;
		const u = new URL(location.href);
		if (t !== 'edit') u.searchParams.set('tab', t);
		else u.searchParams.delete('tab');
		history.replaceState(history.state, '', u);
	}
	function editFrom(f: Blob, name: string) {
		if (!base || !doc.objs.length || confirm('지금 편집 중인 이미지를 이 이미지로 바꿀까요?')) {
			load(f, name);
			setTab('edit');
		}
	}
	/** 지금 모습(자르기·주석 포함) 그대로 배경 제거 탭으로 */
	async function sendToBg() {
		const blob = await new Promise<Blob | null>((res) => output(null).toBlob(res, 'image/png'));
		if (!blob || !bgPanel) return;
		await bgPanel.load(blob, fileName);
		setTab('bg');
	}
	let copied = $state(false);
	async function copyImage() {
		if (!baseCanvas || !canCopy) return;
		const blob = await new Promise<Blob | null>((res) => output(null).toBlob(res, 'image/png'));
		if (!blob) return;
		await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
		copied = true;
		setTimeout(() => (copied = false), 1200);
	}

	// ── 자동 저장 (이 브라우저의 IndexedDB 에만) ──
	let srcBlob: Blob | null = null;
	let srcName = 'image';
	let autosave = $state(true);
	let saved = $state.raw<Session | null>(null);
	let saveError = $state('');
	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	function saveNow() {
		clearTimeout(saveTimer);
		if (!base || !srcBlob || !autosave) return Promise.resolve();
		return saveSession({ blob: srcBlob, name: srcName, doc: $state.snapshot(doc) as Doc, adjust: $state.snapshot(adjust) })
			.then(() => (saveError = ''))
			.catch(() => (saveError = '자동 저장하지 못했습니다 (저장 공간 부족·사생활 보호 모드 등).'));
	}
	$effect(() => {
		// 문서·보정·이미지가 바뀔 때마다 조금 기다렸다가 저장
		void doc;
		void $state.snapshot(adjust);
		if (!base || !autosave) return;
		clearTimeout(saveTimer);
		saveTimer = setTimeout(saveNow, 500);
	});
	onMount(() => {
		autosave = autosaveOn();
		if (autosave) loadSession().then((x) => (saved = base ? null : x), () => {});
		return () => clearTimeout(saveTimer);
	});
	let savedUrl = $state('');
	$effect(() => {
		if (!saved) return;
		const u = URL.createObjectURL(saved.blob);
		savedUrl = u;
		return () => URL.revokeObjectURL(u);
	});
	async function resume() {
		const x = saved;
		if (!x) return;
		if (!(await load(x.blob, x.name))) return;
		doc = x.doc;
		adjust = { ...x.adjust };
		nextId = Math.max(nextId, nextObjId(x.doc));
		saved = null;
	}
	async function forget() {
		saved = null;
		await clearSession().catch(() => {});
	}
	function toggleAutosave(on: boolean) {
		autosave = on;
		setAutosave(on);
		if (!on) forget();
	}
	/** 다른 이미지: 지금 것을 저장해 두고 처음 화면으로 (거기서 이어서 편집 가능) */
	async function closeImage() {
		commitText();
		await saveNow();
		base = null;
		found = null;
		saved = autosave ? await loadSession().catch(() => null) : null;
	}

	// ── 민감정보 자동 가리기 (OCR → 민감정보 규칙 → 가리기 객체) ──
	const ocr = new OcrEngine();
	onMount(() => () => ocr.dispose());
	type CoverStyle = 'redact' | 'mosaic' | 'blur';
	const AR_KINDS = KINDS.filter((k) => k.kind !== 'custom');
	let arKinds = $state<Kind[]>([...defaultKinds()].filter((k) => k !== 'custom'));
	let arCustom = $state('');
	let arCover = $state<CoverStyle>('redact');
	let arPhase = $state<'idle' | 'download' | 'prepare' | 'run'>('idle');
	let arProgress = $state<Progress>({ loaded: 0, total: 0 });
	let arRun = $state({ done: 0, total: 0 });
	let arError = $state('');
	let arCached = $state(false);
	let arAbort: AbortController | null = null;
	let found = $state.raw<{ label: string; value: string; ids: number[] }[] | null>(null);
	let arLines = $state(0);
	onMount(() => {
		ocrModelsCached().then((v) => (arCached = v));
	});
	const MB = (n: number) => `${(n / 1048576).toFixed(1)}MB`;
	const MASK_TYPES = new Set<ObjType>(['redact', 'mosaic', 'blur']);
	const covers = (a: Rect, b: Rect) => a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h;

	async function autoRedact() {
		if (!baseCanvas || arPhase !== 'idle') return;
		commitText();
		arError = '';
		const startBase = base;
		const startGeo = doc.geo;
		const w = W;
		const h = H;
		try {
			arAbort = new AbortController();
			await ocr.prepare({ phase: (p) => (arPhase = p), progress: (p) => (arProgress = p), warn: (m) => (arError = m) }, arAbort.signal);
			arCached = true;
			arPhase = 'run';
			arRun = { done: 0, total: 0 };
			const r = await ocr.run(await createImageBitmap(baseCanvas), false, (done, total) => (arRun = { done, total }));
			if (base !== startBase || doc.geo !== startGeo) throw new Error('찾는 동안 이미지를 자르거나 돌려서 결과를 버렸습니다. 다시 눌러 주세요.');
			arLines = r.lines.length;
			const custom = arCustom.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
			const kinds = new Set<Kind>([...arKinds, ...(custom.length ? (['custom'] as Kind[]) : [])]);
			const hits = findInImage(r.pieces, { kinds, custom }, w, h);
			// 이미 가린 자리는 또 만들지 않는다 (다시 눌러도 겹치지 않게)
			const masks = doc.objs.filter((o): o is Extract<Obj, { t: 'redact' | 'mosaic' | 'blur' }> => MASK_TYPES.has(o.t));
			const added: Extract<Obj, { t: 'redact' | 'mosaic' | 'blur' }>[] = [];
			const list = hits.map((hit) => {
				const ids: number[] = [];
				for (const rect of hit.rects) {
					const old = masks.find((m) => covers(m.r, rect)) ?? added.find((m) => covers(m.r, rect));
					if (old) {
						ids.push(old.id);
						continue;
					}
					const id = nextId++;
					added.push(arCover === 'mosaic' ? { id, t: 'mosaic', r: rect, block: style.block } : arCover === 'blur' ? { id, t: 'blur', r: rect, radius: style.radius } : { id, t: 'redact', r: rect, color: style.redactColor });
					ids.push(id);
				}
				return { label: hit.label, value: hit.value, ids };
			});
			if (added.length) commit({ ...doc, objs: [...doc.objs, ...added] });
			found = list;
			setTool('select');
			sel = added.map((o) => o.id);
		} catch (e) {
			arError = (e as Error)?.name === 'AbortError' ? '다운로드를 취소했습니다.' : (e as Error).message;
		} finally {
			arPhase = 'idle';
			arAbort = null;
		}
	}
	const short = (v: string) => (v.length > 28 ? v.slice(0, 26) + '…' : v).replace(/\s+/g, ' ');

	const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
	const MOD = mac ? '⌘' : 'Ctrl';
	const KEYS: [string, string][] = [
		['V C M B X S R O A L P H T N Z', '도구 바꾸기 (버튼에 적힌 글자)'],
		['돋보기(Z): 렌즈 / 원본 영역 끌기', '그 부분만 옮기기 (둘 다 옮기려면 방향키)'],
		['Shift + 끌기', '정사각형·원, 45° 선, 이동 방향 고정, 비율 유지'],
		['Delete / Backspace', '선택한 객체 지우기'],
		['방향키 (Shift: 10px)', '선택한 객체 옮기기'],
		['[ / ]', '굵기·크기 줄이기 / 키우기'],
		['Enter · 더블클릭', '텍스트 고치기 (입력 중 Enter: 완료, Shift+Enter: 줄바꿈)'],
		['Esc', '그리기 취소 → 선택 해제 → 선택 도구'],
		[`${MOD}+Z / ${MOD}+Shift+Z`, '실행 취소 / 다시 실행'],
		[`${MOD}+A`, '객체 모두 선택'],
		[`${MOD}+D · ${MOD}+C → ${MOD}+V`, '복제 · 객체 복사·붙여넣기'],
		[`${MOD}+] / ${MOD}+[`, '앞으로 / 뒤로 (Shift: 맨 앞 / 맨 뒤)'],
		[`${MOD}+ + / ${MOD}+ - / ${MOD}+0 / ${MOD}+1`, '확대 / 축소 / 화면에 맞춤 / 100%'],
		[`${MOD}+휠`, '커서 위치 기준 확대·축소'],
		['Space + 끌기 · 가운데 버튼', '화면 이동'],
		[`${MOD}+S / ${MOD}+Shift+C`, '다운로드 / 이미지 클립보드 복사'],
		[`${MOD}+V`, '이미지 붙여넣기 (새로 열기)'],
		['?', '이 도움말']
	];

	let marquee = $derived(drag?.mode === 'marquee' ? D.dragRect(drag.start, drag.now, false) : null);
	let cropPreview = $derived(drag?.mode === 'crop' ? D.dragRect(drag.start, drag.now, false, cropRatio ?? undefined) : null);
	const objLabel = (o: Obj) => `${LABEL[o.t]}${o.t === 'text' ? ` "${o.text.slice(0, 12)}${o.text.length > 12 ? '…' : ''}"` : o.t === 'step' ? ` ${o.n}` : o.t === 'zoom' ? ` ${o.k}×` : ''}`;
	const sizeOf = (r: Rect) => `${Math.round(r.w)}×${Math.round(r.h)}`;
</script>

<h1 class="page-title">이미지 편집 · 변환 · 배경 제거</h1>
<p class="page-lead">
	스크린샷의 민감 정보를 모자이크·블러·가리기로 처리하고(글자를 읽어 이메일·전화·토큰 등을 자동으로 찾아 가릴 수도 있습니다), 도형·화살표·텍스트·번호·돋보기로 표시합니다. 그린 뒤에도 골라서 옮기고 고칠 수 있고, 편집 내용은 이 브라우저에 자동 저장됩니다. <strong>여러 장 변환</strong> 탭에서는 여러 이미지를 PNG·JPG·WebP 로 바꾸고 크기를 맞추고, <strong>배경 제거</strong> 탭에서는 AI 모델로 배경을 지웁니다. <kbd class="kbd kbd-sm">?</kbd> 로 단축키를 볼 수 있습니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" id="tab-edit" aria-selected={tab === 'edit'} class="tab" class:tab-active={tab === 'edit'} onclick={() => setTab('edit')}>편집 · 가리기</button>
	<button role="tab" id="tab-convert" aria-selected={tab === 'convert'} class="tab" class:tab-active={tab === 'convert'} onclick={() => setTab('convert')}>여러 장 변환 · 크기</button>
	<button role="tab" id="tab-bg" aria-selected={tab === 'bg'} class="tab" class:tab-active={tab === 'bg'} onclick={() => setTab('bg')}>배경 제거</button>
</div>

<!-- 탭을 바꿔도 편집 중인 그림·변환 목록을 잃지 않도록 숨기기만 한다 -->
<div class:hidden={tab !== 'convert'}>
	<ImageConvertPanel onedit={(f) => editFrom(f, f.name)} />
</div>
<div class:hidden={tab !== 'bg'}>
	<BgRemovePanel bind:this={bgPanel} active={tab === 'bg'} onedit={editFrom} />
</div>
<div class:hidden={tab !== 'edit'}>

{#if !base}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			{#if saved}
				<div class="border-base-300 bg-base-200/50 flex flex-wrap items-center gap-3 rounded-lg border p-3" id="resume">
					{#if savedUrl}<img src={savedUrl} alt="" class="h-14 w-20 rounded object-contain" />{/if}
					<div class="min-w-0 flex-1 text-sm">
						<p class="font-semibold">이어서 편집할 수 있는 이미지가 있습니다</p>
						<p class="text-base-content/70 truncate text-xs">{saved.name} · 객체 {saved.doc.objs.length}개 · {ago(saved.savedAt)} 저장</p>
					</div>
					<button class="btn btn-primary btn-sm" onclick={resume}>이어서 편집</button>
					<button class="btn btn-ghost btn-sm" onclick={forget}>지우기</button>
				</div>
			{/if}
			<DropZone onfiles={(f) => load(f[0], f[0].name)} accept="image/*" label="이미지를 끌어다 놓거나 클릭해서 선택 · Ctrl/⌘+V로 붙여넣기" />
			{#if loadError}<div role="alert" class="alert alert-error alert-soft text-sm">{loadError}</div>{/if}
		</div>
	</section>
{:else}
	<section class="panel rounded-tl-none mb-3">
		<div class="card-body gap-2 px-3 py-3">
			<div class="flex flex-wrap items-center gap-2">
				<div class="flex flex-wrap gap-1" role="toolbar" aria-label="도구">
					{#each TOOLS as t (t.id)}
						{@const Icon = t.icon}
						<button
							class="btn btn-sm btn-square relative {tool === t.id ? 'btn-primary' : 'btn-ghost'}"
							title="{t.label} ({t.key}) — {t.tip}"
							aria-label="{t.label} ({t.key})"
							aria-pressed={tool === t.id}
							aria-keyshortcuts={t.key}
							data-tool={t.id}
							onclick={() => setTool(t.id)}
						>
							<Icon size={18} aria-hidden="true" />
							<span class="absolute right-0.5 bottom-0 text-[9px] leading-none opacity-70" aria-hidden="true">{t.key}</span>
						</button>
					{/each}
				</div>
				<span class="bg-base-300 hidden h-6 w-px sm:block"></span>
				<div class="flex gap-1">
					<button class="btn btn-sm btn-square btn-ghost" title="왼쪽으로 90° 회전" aria-label="왼쪽으로 90° 회전" onclick={() => geo({ t: 'rotate', dir: -1 })}><RotateCcw size={18} aria-hidden="true" /></button>
					<button class="btn btn-sm btn-square btn-ghost" title="오른쪽으로 90° 회전" aria-label="오른쪽으로 90° 회전" onclick={() => geo({ t: 'rotate', dir: 1 })}><RotateCw size={18} aria-hidden="true" /></button>
					<button class="btn btn-sm btn-square btn-ghost" title="좌우 반전" aria-label="좌우 반전" onclick={() => geo({ t: 'flip', axis: 'h' })}><FlipH size={18} aria-hidden="true" /></button>
					<button class="btn btn-sm btn-square btn-ghost" title="상하 반전" aria-label="상하 반전" onclick={() => geo({ t: 'flip', axis: 'v' })}><FlipV size={18} aria-hidden="true" /></button>
				</div>
				<span class="flex-1"></span>
				<div class="flex gap-1">
					<button class="btn btn-sm btn-square btn-ghost" onclick={undo} disabled={!past.length} title="실행 취소 ({MOD}+Z)" aria-label="실행 취소"><Undo2 size={18} aria-hidden="true" /></button>
					<button class="btn btn-sm btn-square btn-ghost" onclick={redo} disabled={!future.length} title="다시 실행 ({MOD}+Shift+Z)" aria-label="다시 실행"><Redo2 size={18} aria-hidden="true" /></button>
					<button class="btn btn-sm btn-square btn-ghost" onclick={() => (showKeys = true)} title="단축키 (?)" aria-label="단축키 보기"><Keyboard size={18} aria-hidden="true" /></button>
					<button class="btn btn-sm btn-ghost" id="edit-to-bg" onclick={sendToBg} title="지금 모습 그대로 배경 제거 탭으로">배경 제거</button>
					<button class="btn btn-sm btn-ghost" onclick={closeImage}>다른 이미지</button>
				</div>
			</div>

			<!-- 도구·선택별 설정 -->
			<div class="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2 text-sm" id="tool-options">
				{#if selected.length}
					<span class="badge badge-soft badge-primary">{selected.length === 1 ? objLabel(selected[0]) : `${selected.length}개 선택`}</span>
				{/if}
				{#if tool === 'crop' && !selected.length}
					<div class="join" role="group" aria-label="자르기 비율">
						{#each [[null, '자유'], [1, '1:1'], [4 / 3, '4:3'], [16 / 9, '16:9'], [3 / 4, '3:4'], [9 / 16, '9:16']] as [r, l] (l)}
							<button class="btn btn-xs join-item {cropRatio === r ? 'btn-neutral' : ''}" aria-pressed={cropRatio === r} onclick={() => (cropRatio = r as number | null)}>{l}</button>
						{/each}
					</div>
					<span class="text-base-content/70 text-xs">남길 영역을 끌면 바로 잘립니다. Shift: 정사각형</span>
				{/if}
				{#if tool === 'select' && !selected.length}
					<span class="text-base-content/70 text-xs">객체를 클릭해 고르거나 빈 곳을 끌어 여러 개 선택 · Shift+클릭: 추가 선택</span>
				{/if}
				{#each ctls as c (c)}
					{#if c === 'color' || c === 'hlColor' || c === 'redactColor'}
						<div class="flex items-center gap-1.5">
							<input type="color" value={getCtl(c)} oninput={(e) => setCtl(c, e.currentTarget.value)} class="h-7 w-8 cursor-pointer" aria-label="색" />
							{#each c === 'hlColor' ? ['#facc15', '#4ade80', '#60a5fa', '#f472b6', '#fb923c'] : PALETTE as p (p)}
								<button
									class="h-5 w-5 rounded-full border {getCtl(c) === p ? 'ring-primary ring-2 ring-offset-1' : 'border-base-300'}"
									style="background:{p}"
									aria-label="색 {p}"
									onclick={() => setCtl(c, p)}
								></button>
							{/each}
						</div>
					{:else if c === 'width' || c === 'hlWidth'}
						<label class="flex items-center gap-2">굵기 <input type="range" min="1" max={c === 'hlWidth' ? 80 : 40} class="range range-xs w-24" value={getCtl(c)} oninput={(e) => setCtl(c, +e.currentTarget.value)} /><span class="w-6 font-mono text-xs">{getCtl(c)}</span></label>
					{:else if c === 'fill'}
						<div class="join" role="group" aria-label="채우기">
							{#each [['none', '테두리'], ['semi', '반투명'], ['solid', '채움']] as [v, l] (v)}
								<button class="btn btn-xs join-item {getCtl(c) === v ? 'btn-neutral' : ''}" aria-pressed={getCtl(c) === v} onclick={() => setCtl(c, v)}>{l}</button>
							{/each}
						</div>
					{:else if c === 'round'}
						<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-xs" checked={getCtl(c)} onchange={(e) => setCtl(c, e.currentTarget.checked)} /> 둥근 모서리</label>
					{:else if c === 'block'}
						<label class="flex items-center gap-2">블록 <input type="range" min="3" max="64" class="range range-xs w-24" value={getCtl(c)} oninput={(e) => setCtl(c, +e.currentTarget.value)} /><span class="w-8 font-mono text-xs">{getCtl(c)}px</span></label>
					{:else if c === 'radius'}
						<label class="flex items-center gap-2">강도 <input type="range" min="2" max="40" class="range range-xs w-24" value={getCtl(c)} oninput={(e) => setCtl(c, +e.currentTarget.value)} /><span class="w-8 font-mono text-xs">{getCtl(c)}px</span></label>
						<span class="text-warning text-xs">약한 블러는 복원될 수 있어요. 비밀번호·토큰은 가리기(X)를 쓰세요.</span>
					{:else if c === 'dim'}
						<label class="flex items-center gap-2">어둡게 <input type="range" min="0.1" max="0.9" step="0.05" class="range range-xs w-24" value={getCtl(c)} oninput={(e) => setCtl(c, +e.currentTarget.value)} /><span class="w-8 font-mono text-xs">{Math.round(Number(getCtl(c)) * 100)}%</span></label>
					{:else if c === 'size' || c === 'stepSize'}
						<label class="flex items-center gap-2">크기 <input type="range" min={c === 'size' ? 10 : 6} max={c === 'size' ? 200 : 80} class="range range-xs w-24" value={getCtl(c)} oninput={(e) => setCtl(c, +e.currentTarget.value)} /><span class="w-8 font-mono text-xs">{getCtl(c)}</span></label>
					{:else if c === 'bg'}
						<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-xs" checked={getCtl(c)} onchange={(e) => setCtl(c, e.currentTarget.checked)} /> 어두운 배경</label>
					{:else if c === 'zoomK'}
						<label class="flex items-center gap-2">배율 <input type="range" min="1.5" max="6" step="0.5" class="range range-xs w-24" value={getCtl(c)} oninput={(e) => setCtl(c, +e.currentTarget.value)} /><span class="w-8 font-mono text-xs">{getCtl(c)}×</span></label>
					{:else if c === 'shape'}
						<div class="join" role="group" aria-label="돋보기 모양">
							{#each [['rect', '사각형'], ['circle', '원']] as [v, l] (v)}
								<button class="btn btn-xs join-item {getCtl(c) === v ? 'btn-neutral' : ''}" aria-pressed={getCtl(c) === v} onclick={() => setCtl(c, v)}>{l}</button>
							{/each}
						</div>
					{:else if c === 'outline'}
						<label class="flex items-center gap-1"><input type="checkbox" class="checkbox checkbox-xs" checked={getCtl(c)} onchange={(e) => setCtl(c, e.currentTarget.checked)} /> 외곽선</label>
					{/if}
				{/each}
				{#if selected.length}
					<span class="flex-1"></span>
					<div class="flex gap-1">
						<button class="btn btn-xs btn-ghost" onclick={() => reorder('front')} title="맨 앞으로 ({MOD}+Shift+])">맨 앞</button>
						<button class="btn btn-xs btn-ghost" onclick={() => reorder('back')} title="맨 뒤로 ({MOD}+Shift+[)">맨 뒤</button>
						<button class="btn btn-xs btn-ghost" onclick={() => duplicate()} title="복제 ({MOD}+D)">복제</button>
						<button class="btn btn-xs btn-ghost text-error" onclick={del} title="지우기 (Delete)" aria-label="선택한 객체 지우기"><Trash2 size={14} aria-hidden="true" /> 지우기</button>
					</div>
				{/if}
			</div>
		</div>
	</section>

	<div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_17rem]">
		<div class="relative">
			<div
				bind:this={stage}
				bind:clientWidth={stageW}
				bind:clientHeight={stageH}
				class="rounded-box h-[72vh] overflow-auto bg-[repeating-conic-gradient(#d4d4d8_0_25%,#f4f4f5_0_50%)] bg-[length:20px_20px]"
				id="stage"
			>
				<div class="flex min-h-full min-w-full items-center justify-center" style="padding:{pad()}px; width:max-content; height:max-content">
					<div class="relative shadow-lg" style="width:{W * scale}px; height:{H * scale}px">
						<canvas
							id="edit-canvas"
							bind:this={view}
							class="block h-full w-full touch-none select-none"
							style="filter:{cssFilter(adjust)}; cursor:{drag?.mode === 'pan' ? 'grabbing' : cursor}; image-rendering:{scale >= 2 ? 'pixelated' : 'auto'}"
							onpointerdown={down}
							onpointermove={move}
							onpointerup={up}
							onpointercancel={() => {
								drag = null;
								live = null;
							}}
							ondblclick={dblclick}
							oncontextmenu={(e) => e.preventDefault()}
						></canvas>
						<svg class="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 {W} {H}" preserveAspectRatio="none" aria-hidden="true">
							{#each selected as o (o.id)}
								{@const b = D.bbox(o)}
								{#if D.LINE_TYPES.has(o.t) && 'a' in o}
									<line x1={o.a.x} y1={o.a.y} x2={o.b.x} y2={o.b.y} stroke="#3b82f6" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" />
								{:else if o.t === 'zoom'}
									{@const zs = D.zoomSrc(o)}
									{#each [o.r, zs] as q, i (i)}
										<rect x={q.x} y={q.y} width={q.w} height={q.h} fill="none" stroke="#3b82f6" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" />
									{/each}
								{:else}
									<rect x={b.x} y={b.y} width={b.w} height={b.h} fill="none" stroke="#3b82f6" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" />
								{/if}
								{#if selected.length === 1}
									{#each D.handles(o) as { h, p } (h)}
										<rect x={p.x - 5 / scale} y={p.y - 5 / scale} width={10 / scale} height={10 / scale} fill="#fff" stroke="#3b82f6" vector-effect="non-scaling-stroke" rx={h === 'a' || h === 'b' ? 5 / scale : 1 / scale} />
									{/each}
								{/if}
							{/each}
							{#if marquee}
								<rect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} fill="rgba(59,130,246,0.1)" stroke="#3b82f6" vector-effect="non-scaling-stroke" />
							{/if}
							{#if cropPreview}
								<path fill="rgba(0,0,0,0.5)" fill-rule="evenodd" d="M0 0H{W}V{H}H0Z M{cropPreview.x} {cropPreview.y}h{cropPreview.w}v{cropPreview.h}h-{cropPreview.w}Z" />
								<rect x={cropPreview.x} y={cropPreview.y} width={cropPreview.w} height={cropPreview.h} fill="none" stroke="#fff" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" />
								<text x={cropPreview.x + 6 / scale} y={cropPreview.y - 6 / scale} fill="#fff" font-size={12 / scale} font-family={FONT} stroke="#000" stroke-width={3 / scale} paint-order="stroke">{sizeOf(cropPreview)}</text>
							{/if}
						</svg>
						{#if editing && editStyle}
							<textarea
								id="text-editor"
								bind:this={editor}
								bind:value={editing.value}
								aria-label="텍스트 입력 (Enter: 완료, Shift+Enter: 줄바꿈, Esc: 취소)"
								rows={Math.max(1, editing.value.split('\n').length)}
								class="absolute resize-none overflow-hidden border border-dashed border-sky-500 bg-transparent p-0 leading-[1.25] font-semibold outline-none"
								style="left:{editing.at.x * scale}px; top:{editing.at.y * scale}px; font-size:{editStyle.size * scale}px; color:{editStyle.color}; font-family:{FONT}; min-width:{Math.max(40, editStyle.size * scale * 2)}px; width:{Math.max(2, ...editing.value.split('\n').map((l) => l.length + 1))}em"
								onkeydown={(e) => {
									if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
										e.preventDefault();
										commitText();
									} else if (e.key === 'Escape') {
										e.preventDefault();
										editing = null;
									}
									e.stopPropagation();
								}}
								onblur={commitText}
							></textarea>
						{/if}
					</div>
				</div>
			</div>
			<div class="bg-base-100/90 absolute right-3 bottom-3 flex items-center gap-1 rounded-full px-2 py-1 shadow" role="group" aria-label="확대">
				<button class="btn btn-xs btn-circle btn-ghost" onclick={() => zoomStep(-1)} aria-label="축소 ({MOD}+-)"><ZoomOut size={14} aria-hidden="true" /></button>
				<button class="btn btn-xs btn-ghost w-14 font-mono" onclick={() => setZoom(zoom === 'fit' ? 1 : 'fit')} title="화면에 맞춤 ↔ 100%" id="zoom-label">{Math.round(scale * 100)}%</button>
				<button class="btn btn-xs btn-circle btn-ghost" onclick={() => zoomStep(1)} aria-label="확대 ({MOD}+ +)"><ZoomIn size={14} aria-hidden="true" /></button>
			</div>
		</div>

		<div class="space-y-4">
			<section class="panel mb-0" aria-labelledby="ar-h" id="auto-redact">
				<div class="card-body gap-2 p-4">
					<h2 id="ar-h" class="text-sm font-semibold">민감정보 자동 가리기</h2>
					<p class="text-base-content/70 text-xs">글자를 읽어 이메일·전화·주민번호·카드번호·IP·토큰·키·비밀번호 값을 찾아 가립니다. 브라우저 안에서만 처리합니다.</p>
					<details class="text-xs">
						<summary class="cursor-pointer">찾을 항목 · 가리는 방식</summary>
						<div class="mt-2 grid grid-cols-1 gap-1">
							{#each AR_KINDS as k (k.kind)}
								<label class="flex items-center gap-1" title={k.hint}>
									<input type="checkbox" class="checkbox checkbox-xs" checked={arKinds.includes(k.kind)} onchange={(e) => (arKinds = e.currentTarget.checked ? [...arKinds, k.kind] : arKinds.filter((x) => x !== k.kind))} />
									{k.label}
								</label>
							{/each}
						</div>
						<label class="mt-2 block">직접 넣은 말 (쉼표로 구분: 회사·서버·사람 이름 등)
							<input class="input input-xs mt-1 w-full" bind:value={arCustom} placeholder="예: 우리회사, prod-db-01" />
						</label>
						<div class="join mt-2 w-full" role="group" aria-label="가리는 방식">
							{#each [['redact', '가리기'], ['mosaic', '모자이크'], ['blur', '블러']] as [v, l] (v)}
								<button class="btn btn-xs join-item flex-1 {arCover === v ? 'btn-neutral' : ''}" aria-pressed={arCover === v} onclick={() => (arCover = v as CoverStyle)}>{l}</button>
							{/each}
						</div>
					</details>
					{#if arPhase === 'download'}
						<div class="flex items-center gap-2 text-xs" aria-live="polite">
							<progress class="progress progress-primary flex-1" value={arProgress.loaded} max={arProgress.total}></progress>
							<span>{MB(arProgress.loaded)} / {MB(arProgress.total)}</span>
							<button class="btn btn-xs btn-ghost" onclick={() => arAbort?.abort()}>취소</button>
						</div>
					{:else if arPhase !== 'idle'}
						<p class="text-xs" aria-live="polite">{arPhase === 'prepare' ? '모델 준비 중…' : arRun.total ? `글자 읽는 중… ${arRun.done} / ${arRun.total}` : '글자 영역 찾는 중…'}</p>
					{:else}
						<button class="btn btn-sm" id="auto-redact-run" onclick={autoRedact}>{arCached ? '찾아서 가리기' : `모델 받고 찾기 (${MB(OCR_TOTAL)}, 처음 한 번)`}</button>
					{/if}
					{#if arError}<p role="alert" class="text-error text-xs">{arError}</p>{/if}
					{#if found}
						{#if found.length}
							<p class="text-xs" id="auto-redact-summary">{found.length}개를 찾아 가렸습니다. 빠진 곳이 없는지 꼭 확인하세요.</p>
							<ul class="max-h-40 overflow-auto text-xs">
								{#each found as f, i (i)}
									<li>
										<button class="hover:bg-base-200 w-full truncate rounded px-1 py-0.5 text-left" onclick={() => (sel = f.ids.filter((id) => doc.objs.some((o) => o.id === id)))} title="이 객체 선택">
											<span class="badge badge-ghost badge-xs mr-1">{f.label}</span><span class="font-mono">{short(f.value)}</span>
										</button>
									</li>
								{/each}
							</ul>
						{:else}
							<p class="text-xs" id="auto-redact-summary">찾은 민감정보가 없습니다 (읽은 글자 {arLines}줄). 글자가 작거나 흐리면 못 읽을 수 있습니다.</p>
						{/if}
					{/if}
				</div>
			</section>

			<section class="panel mb-0">
				<div class="card-body gap-2 p-4">
					<h2 class="text-sm font-semibold">저장</h2>
					<p class="text-base-content/70 text-xs" id="img-info">{W}×{H}px · 원본 {formatBytes(fileSize)}</p>
					<div class="join w-full">
						{#each [['image/png', 'PNG'], ['image/jpeg', 'JPG'], ['image/webp', 'WebP']] as [v, l] (v)}
							<button class="btn btn-xs join-item flex-1 {format === v ? 'btn-neutral' : ''}" aria-pressed={format === v} onclick={() => (format = v as typeof format)}>{l}</button>
						{/each}
					</div>
					{#if format !== 'image/png'}
						<label class="flex items-center gap-2 text-xs">품질 <input type="range" min="0.3" max="1" step="0.01" class="range range-xs flex-1" bind:value={quality} /> <span class="font-mono">{Math.round(quality * 100)}</span></label>
					{/if}
					<button class="btn btn-primary btn-sm" onclick={download} title="{MOD}+S">다운로드</button>
					{#if canCopy}<button class="btn btn-sm" onclick={copyImage} title="{MOD}+Shift+C">{copied ? '✓ 복사됨' : '클립보드에 복사'}</button>{/if}
					{#if exportInfo}<p class="text-base-content/70 export-info text-xs">저장됨: {exportInfo}</p>{/if}
					<p class="text-base-content/70 text-xs">EXIF(촬영 위치·기기 정보)는 저장 파일에 포함되지 않습니다.</p>
					<label class="flex items-center gap-1 text-xs" title="원본 이미지와 편집 내용을 이 브라우저(IndexedDB)에만 저장합니다. 서버로 보내지 않습니다. 끄면 저장본도 지웁니다.">
						<input type="checkbox" class="checkbox checkbox-xs" id="autosave" checked={autosave} onchange={(e) => toggleAutosave(e.currentTarget.checked)} /> 자동 저장 (이 브라우저에만, 닫아도 이어서 편집)
					</label>
					{#if saveError}<p class="text-warning text-xs">{saveError}</p>{/if}
				</div>
			</section>

			<section class="panel mb-0">
				<div class="card-body gap-2 p-4">
					<h2 class="text-sm font-semibold">크기</h2>
					<div class="flex items-center gap-1 text-xs">
						<input type="number" min="1" class="input input-xs w-20" value={resizeW} oninput={(e) => setResizeW(+e.currentTarget.value)} aria-label="너비" id="resize-w" />
						×
						<input type="number" min="1" class="input input-xs w-20" value={resizeH} oninput={(e) => setResizeH(+e.currentTarget.value)} aria-label="높이" id="resize-h" />
						px
					</div>
					<div class="flex flex-wrap gap-1">
						{#each [25, 50, 75] as pc (pc)}
							<button class="btn btn-xs btn-ghost border-base-300" onclick={() => setResizeW(Math.round((W * pc) / 100))}>{pc}%</button>
						{/each}
						<label class="ml-auto flex items-center gap-1 text-xs"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={keepRatio} /> 비율 유지</label>
					</div>
					<button class="btn btn-xs" disabled={!resizeW || !resizeH || (resizeW === W && resizeH === H)} onclick={() => geo({ t: 'resize', w: resizeW, h: resizeH })} id="resize-apply">크기 바꾸기</button>
				</div>
			</section>

			<section class="panel mb-0">
				<div class="card-body gap-2 p-4">
					<h2 class="text-sm font-semibold">보정</h2>
					{#each [['brightness', '밝기'], ['contrast', '대비'], ['saturate', '채도']] as [k, l] (k)}
						<label class="flex items-center gap-2 text-xs">
							<span class="w-8">{l}</span>
							<input type="range" min="0" max="200" class="range range-xs flex-1" bind:value={adjust[k as 'brightness']} />
							<span class="w-9 text-right font-mono">{adjust[k as 'brightness']}%</span>
						</label>
					{/each}
					<div class="flex items-center justify-between">
						<label class="flex items-center gap-1 text-xs"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={adjust.grayscale} /> 흑백</label>
						<button class="btn btn-xs btn-ghost" onclick={() => (adjust = { ...NO_ADJUST })}>초기화</button>
					</div>
				</div>
			</section>

			{#if doc.objs.length}
				<section class="panel mb-0">
					<div class="card-body gap-1 p-4">
						<h2 class="text-sm font-semibold">객체 <span class="text-base-content/70 font-normal">{doc.objs.length}</span></h2>
						<ul class="op-list max-h-48 overflow-auto text-xs">
							{#each [...doc.objs].reverse() as o (o.id)}
								<li>
									<button
										class="hover:bg-base-200 w-full rounded px-2 py-1 text-left {sel.includes(o.id) ? 'bg-primary/15 font-semibold' : ''}"
										aria-pressed={sel.includes(o.id)}
										onclick={(e) => (sel = e.shiftKey ? (sel.includes(o.id) ? sel.filter((x) => x !== o.id) : [...sel, o.id]) : [o.id])}
									>
										{objLabel(o)}
									</button>
								</li>
							{/each}
						</ul>
					</div>
				</section>
			{/if}
		</div>
	</div>

	<dialog class="modal" bind:this={keysDialog} onclose={() => (showKeys = false)} aria-labelledby="keys-title">
		<div class="modal-box max-w-xl">
			<h2 class="mb-3 text-lg font-semibold" id="keys-title">단축키</h2>
			<table class="table table-sm">
				<tbody>
					{#each KEYS as [k, d] (k)}
						<tr><td class="font-mono text-xs whitespace-nowrap">{k}</td><td class="text-sm">{d}</td></tr>
					{/each}
				</tbody>
			</table>
			<div class="modal-action"><button class="btn btn-sm" onclick={() => (showKeys = false)}>닫기</button></div>
		</div>
		<form method="dialog" class="modal-backdrop"><button aria-label="닫기">닫기</button></form>
	</dialog>
{/if}
</div>
