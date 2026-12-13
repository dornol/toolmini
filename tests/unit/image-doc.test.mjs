// image-doc.ts 의 돋보기 계산 (그리기는 브라우저에서): 자리 잡기, 원본 영역, 옮기기, 회전·자르기·크기 바꾸기 뒤 좌표
import { it } from 'vitest';
import assert from 'node:assert/strict';
import * as D from '../../src/lib/image-doc.ts';

const zoom = (over = {}) => ({ id: 1, t: 'zoom', c: { x: 100, y: 100 }, r: { x: 300, y: 50, w: 200, h: 100 }, k: 2, shape: 'rect', color: '#ef4444', width: 4, ...over });
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const rectNear = (a, b) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

it('원본 영역 = 렌즈 크기 / 배율, 가운데는 c', () => {
	assert.deepEqual(D.zoomSrc(zoom()), { x: 50, y: 75, w: 100, h: 50 });
	assert.deepEqual(D.zoomSrc(zoom({ k: 4 })), { x: 75, y: 87.5, w: 50, h: 25 });
});

it('자리 잡기: 오른쪽이 비면 오른쪽, 원본과 겹치지 않고 캔버스 안', () => {
	const src = { x: 100, y: 100, w: 80, h: 40 };
	const z = D.placeZoom(src, 2, 1000, 600);
	assert.equal(z.k, 2);
	assert.deepEqual(z.c, { x: 140, y: 120 });
	assert.equal(z.r.w, 160);
	assert.equal(z.r.h, 80);
	assert.ok(z.r.x >= src.x + src.w, '오른쪽');
	assert.equal(overlap(z.r, src), 0);
});

it('자리 잡기: 오른쪽 끝이면 왼쪽, 위아래만 남으면 아래나 위', () => {
	const right = D.placeZoom({ x: 900, y: 100, w: 80, h: 40 }, 2, 1000, 600);
	assert.ok(right.r.x + right.r.w <= 900, '왼쪽');
	// 가로가 꽉 찬 원본 → 아래
	const wide = D.placeZoom({ x: 10, y: 10, w: 280, h: 20 }, 2, 600, 400);
	assert.ok(wide.r.y >= 30, JSON.stringify(wide));
	assert.ok(wide.r.x >= 0 && wide.r.x + wide.r.w <= 600);
	// 아래도 없으면 위
	const bottom = D.placeZoom({ x: 10, y: 360, w: 280, h: 20 }, 2, 600, 400);
	assert.ok(bottom.r.y + bottom.r.h <= 360, JSON.stringify(bottom));
});

it('자리 잡기: 렌즈가 캔버스의 60% 를 넘으면 배율을 줄인다 (최소 1배)', () => {
	const z = D.placeZoom({ x: 0, y: 0, w: 400, h: 100 }, 3, 1000, 1000);
	assert.equal(z.k, 1.5);
	assert.equal(z.r.w, 600);
	assert.equal(D.placeZoom({ x: 0, y: 0, w: 900, h: 900 }, 2, 1000, 1000).k, 1);
});

it('누른 곳: 렌즈 → 원본 → 밖, 원 모양은 모서리를 빼고', () => {
	const o = zoom();
	assert.equal(D.zoomPart(o, { x: 400, y: 100 }, 2), 'lens');
	assert.equal(D.zoomPart(o, { x: 60, y: 80 }, 2), 'src');
	assert.equal(D.zoomPart(o, { x: 250, y: 300 }, 2), null);
	const c = zoom({ shape: 'circle' });
	assert.equal(D.zoomPart(c, { x: 302, y: 52 }, 1), null, '렌즈 사각형의 모서리는 원 밖');
	assert.equal(D.zoomPart(c, { x: 400, y: 100 }, 1), 'lens');
	assert.ok(D.hit(o, { x: 400, y: 100 }, 2) && !D.hit(o, { x: 250, y: 300 }, 2));
});

it('옮기기: 객체 전체는 렌즈와 원본을 함께, 부분 옮기기는 한쪽만', () => {
	const o = zoom();
	const all = D.moveObj(o, 10, -5);
	assert.deepEqual(all.c, { x: 110, y: 95 });
	assert.deepEqual(all.r, { x: 310, y: 45, w: 200, h: 100 });
	const lens = D.moveZoomPart(o, 'lens', 10, 0);
	assert.deepEqual([lens.c, lens.r.x], [o.c, 310]);
	const src = D.moveZoomPart(o, 'src', 0, 20);
	assert.deepEqual([src.c, src.r], [{ x: 100, y: 120 }, o.r]);
});

it('경계 상자는 렌즈와 원본을 함께, 손잡이는 렌즈에만', () => {
	assert.deepEqual(D.bbox(zoom()), { x: 50, y: 50, w: 450, h: 100 });
	const hs = D.handles(zoom());
	assert.equal(hs.length, 8);
	assert.ok(hs.every(({ p }) => p.x >= 300 && p.x <= 500 && p.y >= 50 && p.y <= 150));
	// 사각 선택에 둘 다 들어와야 고른다
	assert.equal(D.inMarquee([zoom()], { x: 290, y: 40, w: 220, h: 120 }).length, 0);
	assert.equal(D.inMarquee([zoom()], { x: 40, y: 40, w: 470, h: 120 }).length, 1);
});

it('렌즈 크기 바꾸기: 배율은 그대로라 원본 영역도 같이 바뀌고 가운데는 그대로', () => {
	const o = zoom();
	const r = D.resizeObj(o, o, 'se', { x: 600, y: 250 }, false);
	assert.deepEqual(r.r, { x: 300, y: 50, w: 300, h: 200 });
	assert.deepEqual(r.c, o.c);
	assert.deepEqual(D.zoomSrc(r), { x: 25, y: 50, w: 150, h: 100 });
});

it('회전·뒤집기·자르기·크기 바꾸기 뒤에도 원본 영역이 같은 그림 위치를 가리킨다', () => {
	const W = 800, H = 600;
	const o = zoom();
	const src = D.zoomSrc(o);
	const corners = (r) => [
		{ x: r.x, y: r.y },
		{ x: r.x + r.w, y: r.y + r.h }
	];
	const box = (ps) => {
		const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
		return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
	};
	// 오른쪽 90°: (x, y) → (H - y, x)
	const rot = D.transformObj(o, { t: 'rotate', dir: 1 }, W, H);
	assert.ok(rectNear(D.zoomSrc(rot), box(corners(src).map((p) => ({ x: H - p.y, y: p.x })))));
	// 좌우 뒤집기
	const flip = D.transformObj(o, { t: 'flip', axis: 'h' }, W, H);
	assert.ok(rectNear(D.zoomSrc(flip), box(corners(src).map((p) => ({ x: W - p.x, y: p.y })))));
	// 자르기
	const crop = D.transformObj(o, { t: 'crop', r: { x: 20, y: 30, w: 600, h: 400 } }, W, H);
	assert.ok(rectNear(D.zoomSrc(crop), { x: src.x - 20, y: src.y - 30, w: src.w, h: src.h }));
	// 절반 크기: 위치·크기·굵기 모두 절반
	const half = D.transformObj(o, { t: 'resize', w: 400, h: 300 }, W, H);
	assert.ok(rectNear(D.zoomSrc(half), { x: src.x / 2, y: src.y / 2, w: src.w / 2, h: src.h / 2 }));
	assert.equal(half.k, 2);
	assert.equal(half.width, 2);
});
