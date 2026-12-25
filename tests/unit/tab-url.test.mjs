import { it, beforeEach } from 'vitest';
// tab-url.ts: ?tab= 읽기(고를 수 있는 탭만)와 쓰기(첫 탭이면 빼고, 다른 쿼리·해시는 그대로, 방문 기록은 안 늘림)
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

it('탭이 있는 쪽은 ?tab= 을 따른다: let tab = $state 를 쓰는 쪽은 모두 urlTab(또는 tabFromUrl)을 쓰고, 넘긴 탭 목록이 그 쪽의 탭 타입과 같다', async () => {
	const fs = await import('node:fs');
	const dir = new URL('../../src/routes/', import.meta.url);
	const missing = [];
	let n = 0;
	for (const slug of fs.readdirSync(dir)) {
		const f = new URL(`${slug}/+page.svelte`, dir);
		if (!fs.existsSync(f)) continue;
		const src = fs.readFileSync(f, 'utf8');
		const decl = /^\s*let tab = \$state<([^>]*)>/m.exec(src);
		if (!decl) continue;
		if (/tabFromUrl/.test(src)) continue;
		const call = /urlTab\(\[([^\]]*)\]/.exec(src);
		if (!call) {
			missing.push(slug);
			continue;
		}
		// 탭 타입: let tab = $state<'a' | 'b'> 또는 type Tab = 'a' | 'b'
		const union = /'/.test(decl[1]) ? decl[1] : (/^\s*type Tab = ([^;]*);/m.exec(src)?.[1] ?? '');
		const keys = (s) => [...s.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
		assert.deepEqual(keys(call[1]), keys(union), slug);
		n++;
	}
	assert.deepEqual(missing, []);
	assert.ok(n >= 25, `${n}`);
});

it('urlTab 을 부르는 곳마다: 넘긴 탭 목록이 그 변수의 탭 타입(인라인 유니온 또는 type 별칭)과 같다 — tab 이 아닌 mode·kind 도', async () => {
	const fs = await import('node:fs');
	const dir = new URL('../../src/routes/', import.meta.url);
	const keys = (s) => [...s.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
	const seen = [];
	for (const slug of fs.readdirSync(dir)) {
		const f = new URL(`${slug}/+page.svelte`, dir);
		if (!fs.existsSync(f)) continue;
		const src = fs.readFileSync(f, 'utf8');
		for (const [, list, v] of src.matchAll(/urlTab\(\[([^\]]*)\], \(\) => (\w+),/g)) {
			const decl = new RegExp(`^\\s*let ${v} = \\$state<([^>]*)>`, 'm').exec(src);
			assert.ok(decl, `${slug}: ${v} 선언`);
			const union = /'/.test(decl[1]) ? decl[1] : (new RegExp(`^\\s*type ${decl[1].trim()} = ([^;]*);`, 'm').exec(src)?.[1] ?? '');
			assert.deepEqual(keys(list), keys(union), `${slug}: ${v}`);
			seen.push(`${slug}:${v}`);
		}
	}
	for (const x of ['bytes:kind', 'hash:mode', 'base64:mode', 'uuid:kind', 'text:tab', 'keypair:type']) assert.ok(seen.includes(x), x);
	assert.equal(seen.length, 30);
});

it('history.replaceState·pushState 에 null 상태를 넘기지 않는다: SvelteKit 의 방문 기록 정보가 지워져 뒤로 가기가 화면을 바꾸지 않는다 (세 브라우저 확인: tests/fixtures/widgets historyBack)', () => {
	const dir = new URL('../../src/', import.meta.url);
	const hits = fs
		.readdirSync(dir, { recursive: true })
		.filter((f) => /\.(ts|svelte)$/.test(f))
		.flatMap((f) =>
			fs
				.readFileSync(new URL(f, dir), 'utf8')
				.split('\n')
				.map((l, i) => [l, i])
				.filter(([l]) => /history\.(replace|push)State\(\s*(null|undefined|\{\s*\})\s*,/.test(l) && !/^\s*(\/\/|\*)/.test(l))
				.map(([, i]) => `${f}:${i + 1}`)
		);
	assert.deepEqual(hits, []);
});

it('urlTab 을 쓰는 페이지는 ?tab= 을 직접 읽거나 적지 않는다 (urlTab 한 곳에서: 같은 일을 두 번 하다 한쪽만 고치면 어긋난다)', () => {
	const dir = new URL('../../src/', import.meta.url);
	const pages = fs.readdirSync(dir, { recursive: true }).filter((f) => /\.svelte$/.test(f) && /urlTab\(/.test(fs.readFileSync(new URL(f, dir), 'utf8')));
	assert.ok(pages.length >= 30, `${pages.length}`);
	const bad = pages.filter((f) => /searchParams\.(set|delete)\(\s*'tab'|\.get\(\s*'tab'\s*\)/.test(fs.readFileSync(new URL(f, dir), 'utf8')));
	assert.deepEqual(bad, []);
});
