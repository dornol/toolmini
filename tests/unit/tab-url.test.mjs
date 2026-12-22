import { it, beforeEach } from 'vitest';
// tab-url.ts: ?tab= 읽기(고를 수 있는 탭만)와 쓰기(첫 탭이면 빼고, 다른 쿼리·해시는 그대로, 방문 기록은 안 늘림)
import assert from 'node:assert/strict';
import { tabFromUrl, writeTabUrl } from '../../src/lib/tab-url.ts';

let calls;
beforeEach(() => {
	calls = [];
	const loc = new URL('https://tools.example/ascii?x=1#h');
	globalThis.location = { get href() { return loc.href; }, get search() { return loc.search; } };
	globalThis.history = { state: { s: 1 }, replaceState: (st, _t, u) => { calls.push([st, String(u)]); const n = new URL(u); loc.search = n.search; loc.hash = n.hash; } };
});

it('고를 수 있는 탭만 읽는다', () => {
	assert.equal(tabFromUrl(['table', 'art']), null);
	writeTabUrl('art', 'table');
	assert.equal(tabFromUrl(['table', 'art']), 'art');
	assert.equal(tabFromUrl(['table']), null);
});

it('쓰기: 다른 쿼리·해시는 두고, 첫 탭이면 tab 을 뺀다, state 는 그대로', () => {
	writeTabUrl('art', 'table');
	assert.deepEqual(calls.at(-1), [{ s: 1 }, 'https://tools.example/ascii?x=1&tab=art#h']);
	writeTabUrl('table', 'table');
	assert.deepEqual(calls.at(-1), [{ s: 1 }, 'https://tools.example/ascii?x=1#h']);
});
