// download.ts: 내려받기 링크를 누르고, 객체 URL 은 곧바로가 아니라 조금 뒤에 해제한다 (document·URL 은 가짜)
import { it, vi, beforeEach, afterEach } from 'vitest';
import assert from 'node:assert/strict';
import * as DL from '../../src/lib/download.ts';

let clicks, revoked, created;
beforeEach(() => {
	clicks = [];
	revoked = [];
	created = [];
	vi.useFakeTimers();
	vi.stubGlobal('document', { createElement: () => ({ click() { clicks.push({ href: this.href, download: this.download }); } }) });
	vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => (created.push(b), `blob:fake/${created.length}`));
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => revoked.push(u));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

it('saveFile: 형식을 붙인 Blob 으로 받고, URL 은 클릭 뒤 바로 해제하지 않는다', async () => {
	DL.saveFile('a,b\n1,2', 'data.csv', 'text/csv');
	assert.deepEqual(clicks, [{ href: 'blob:fake/1', download: 'data.csv' }]);
	assert.equal(created[0].type, 'text/csv');
	assert.equal(await created[0].text(), 'a,b\n1,2');
	assert.deepEqual(revoked, []);
	vi.advanceTimersByTime(10_000);
	assert.deepEqual(revoked, ['blob:fake/1']);
});

it('saveFile: 기본 형식은 octet-stream (확장자 없는 id_rsa 에 .txt 가 붙지 않게)', () => {
	DL.saveFile('key', 'id_rsa');
	assert.equal(created[0].type, 'application/octet-stream');
});

it('saveUrl: 이미 있는 주소는 해제하지 않는다 (미리보기에서 계속 씀)', () => {
	DL.saveUrl('blob:preview/1', 'a.png');
	vi.advanceTimersByTime(60_000);
	assert.deepEqual(clicks, [{ href: 'blob:preview/1', download: 'a.png' }]);
	assert.deepEqual(revoked, []);
});

it('canvasToBlob: toBlob 을 Promise 로, 형식·품질을 넘긴다', async () => {
	const calls = [];
	const canvas = { toBlob: (cb, type, q) => (calls.push([type, q]), cb('BLOB')) };
	assert.equal(await DL.canvasToBlob(canvas), 'BLOB');
	assert.equal(await DL.canvasToBlob(canvas, 'image/webp', 0.8), 'BLOB');
	assert.deepEqual(calls, [['image/png', undefined], ['image/webp', 0.8]]);
});
