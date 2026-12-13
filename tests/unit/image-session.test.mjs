// image-session.ts: IndexedDB 에서 꺼낸 자동 저장본을 믿기 전에 모양 확인, 다음 객체 번호, 짧은 시각 (IndexedDB 자체는 브라우저에서)
import { it } from 'vitest';
import assert from 'node:assert/strict';
import * as S from '../../src/lib/image-session.ts';

const good = () => ({
	v: 1,
	blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
	name: 'capture.png',
	savedAt: 1_700_000_000_000,
	adjust: { brightness: 100, contrast: 100, saturate: 100, grayscale: false },
	doc: {
		geo: [{ t: 'crop', r: { x: 0, y: 0, w: 10, h: 10 } }, { t: 'rotate', dir: 1 }, { t: 'flip', axis: 'h' }, { t: 'resize', w: 5, h: 5 }],
		objs: [
			{ id: 3, t: 'redact', r: { x: 1, y: 1, w: 2, h: 2 }, color: '#000000' },
			{ id: 7, t: 'arrow', a: { x: 0, y: 0 }, b: { x: 3, y: 3 }, color: '#ef4444', width: 2 },
			{ id: 8, t: 'pen', pts: [{ x: 0, y: 0 }], color: '#ef4444', width: 2 },
			{ id: 9, t: 'text', at: { x: 1, y: 1 }, text: 'hi', color: '#000', size: 12, bg: false, outline: true },
			{ id: 10, t: 'step', at: { x: 1, y: 1 }, n: 1, color: '#000', size: 10 },
			{ id: 12, t: 'zoom', c: { x: 2, y: 2 }, r: { x: 5, y: 5, w: 4, h: 4 }, k: 2, shape: 'circle', color: '#000', width: 1 }
		]
	}
});

it('올바른 저장본은 그대로', () => {
	const s = good();
	assert.equal(S.checkSession(s), s);
});

it('형식이 다르거나 깨진 저장본은 버린다', () => {
	const bad = [
		null,
		'x',
		{ ...good(), v: 2 },
		{ ...good(), blob: 'not a blob' },
		{ ...good(), name: 1 },
		{ ...good(), savedAt: NaN },
		{ ...good(), adjust: { brightness: 100 } },
		{ ...good(), doc: { geo: [], objs: 'x' } },
		{ ...good(), doc: { geo: [{ t: 'rotate', dir: 2 }], objs: [] } },
		{ ...good(), doc: { geo: [{ t: 'resize', w: 0, h: 5 }], objs: [] } },
		{ ...good(), doc: { geo: [], objs: [{ id: 1, t: 'nope' }] } },
		{ ...good(), doc: { geo: [], objs: [{ id: 1, t: 'redact', r: { x: 0, y: 0, w: 'a', h: 1 } }] } },
		{ ...good(), doc: { geo: [], objs: [{ id: 1, t: 'pen', pts: [] }] } },
		{ ...good(), doc: { geo: [], objs: [{ id: 1, t: 'zoom', c: { x: 0, y: 0 }, r: { x: 0, y: 0, w: 1, h: 1 }, k: 0 }] } },
		{ ...good(), doc: { geo: [], objs: [{ t: 'redact', r: { x: 0, y: 0, w: 1, h: 1 } }] } }
	];
	bad.forEach((b, i) => assert.equal(S.checkSession(b), null, `#${i}`));
});

it('다음 객체 번호는 가장 큰 번호 + 1', () => {
	assert.equal(S.nextObjId(good().doc), 13);
	assert.equal(S.nextObjId({ geo: [], objs: [] }), 1);
});

it('짧은 시각', () => {
	const now = 10_000_000;
	assert.equal(S.ago(now - 5_000, now), '방금');
	assert.equal(S.ago(now - 5 * 60_000, now), '5분 전');
	assert.equal(S.ago(now - 3 * 3_600_000, now), '3시간 전');
	assert.equal(S.ago(now - 2 * 86_400_000, now), '2일 전');
	assert.equal(S.ago(now + 5_000, now), '방금');
});
