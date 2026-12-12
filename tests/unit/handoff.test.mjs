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
