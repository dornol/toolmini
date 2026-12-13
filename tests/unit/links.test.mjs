// links.ts 기본 목록: id 가 겹치지 않고, 주소는 https, 검색으로 새로 넣은 링크를 찾는다
import { it } from 'vitest';
import assert from 'node:assert/strict';
import * as L from '../../src/lib/links.ts';

const all = L.GROUPS.flatMap((g) => g.items);

it('id 는 모두 다르고 주소는 https', () => {
	assert.equal(new Set(all.map((l) => l.id)).size, all.length);
	assert.equal(new Set(L.GROUPS.map((g) => g.id)).size, L.GROUPS.length);
	for (const l of all) {
		assert.match(l.url, /^https:\/\//, l.id);
		for (const m of l.more ?? []) assert.match(m.url, /^https:\/\//, `${l.id} ${m.label}`);
	}
});

it('언어·서버·프론트엔드 링크', () => {
	const group = (id) => L.GROUPS.find((g) => g.id === id).items.map((l) => l.id);
	assert.ok(group('server').includes('traefik'));
	assert.deepEqual(group('frontend'), ['react', 'svelte', 'vite']);
	for (const id of ['typescript', 'go', 'rust']) assert.ok(group('runtime').includes(id), id);
	// endoflife.date 에 있는 제품만 eol 을 단다 (TypeScript·Vite 는 없음)
	const eol = Object.fromEntries(all.map((l) => [l.id, l.eol]));
	assert.deepEqual([eol.traefik, eol.go, eol.rust, eol.react, eol.svelte, eol.typescript, eol.vite], ['traefik', 'go', 'rust', 'react', 'svelte', undefined, undefined]);
});

it('검색: 한글 별칭·영문 이름으로 찾는다', () => {
	const ids = (q) => L.searchLinks(q, [], []).map((f) => f.item.id);
	assert.ok(ids('러스트').includes('rust'));
	assert.ok(ids('golang').includes('go'));
	assert.ok(ids('리버스 프록시').includes('traefik'));
	assert.ok(ids('스벨트').includes('svelte'));
});
