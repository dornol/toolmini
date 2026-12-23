import { it } from 'vitest';
// handoff.ts: 홈 화면 → 도구 페이지로 붙여 넣은 글 넘기기 (sessionStorage 흉내)
import assert from 'node:assert/strict';
const store = new Map();
globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { sendTo, takeHandoff } = await import('../../src/lib/handoff.ts');
const t = (name, fn) => it(name, fn);

t('받는 도구만 꺼내고, 꺼내면 지운다', () => {
	assert.equal(sendTo('gclog', 'log', 'x'), true);
	assert.equal(takeHandoff('jwt'), undefined);
	assert.deepEqual(takeHandoff('gclog'), { slug: 'gclog', text: 'log', target: 'x' });
	assert.equal(takeHandoff('gclog'), undefined);
});

t('5분 지난 것은 버린다', () => {
	store.set('toolmini-handoff', JSON.stringify({ slug: 'jwt', text: 'a', at: Date.now() - 6 * 60 * 1000 }));
	assert.equal(takeHandoff('jwt'), undefined);
	assert.equal(store.size, 0);
});

t('저장 실패·깨진 값', () => {
	const orig = globalThis.sessionStorage.setItem;
	globalThis.sessionStorage.setItem = () => {
		throw new Error('QuotaExceededError');
	};
	assert.equal(sendTo('jwt', 'x'), false);
	globalThis.sessionStorage.setItem = orig;
	store.set('toolmini-handoff', '{broken');
	assert.equal(takeHandoff('jwt'), undefined);
});

t('파일 넘기기: 받는 도구만, 한 번만, 5분 지나면 버림', async () => {
	const { sendFileTo, takeFileHandoff } = await import('../../src/lib/handoff.ts');
	const f = new File([new Uint8Array([1, 2, 3])], 'a.bin');
	sendFileTo('pdf', f, 'x');
	assert.equal(takeFileHandoff('hwp'), undefined);
	const h = takeFileHandoff('pdf');
	assert.equal(h.file, f);
	assert.equal(h.target, 'x');
	assert.equal(takeFileHandoff('pdf'), undefined);
	const now = Date.now;
	sendFileTo('pdf', f);
	Date.now = () => now() + 6 * 60 * 1000;
	try {
		assert.equal(takeFileHandoff('pdf'), undefined);
	} finally {
		Date.now = now;
	}
	// 새로 보낸 것이 앞의 것을 덮는다
	sendFileTo('pdf', f);
	sendFileTo('jar', f);
	assert.equal(takeFileHandoff('pdf'), undefined);
	assert.equal(takeFileHandoff('jar').slug, 'jar');
});
