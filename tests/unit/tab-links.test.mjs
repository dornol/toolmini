// 알림 본문의 탭 이름 → 링크 (tab-links.ts · HintBox): 열쇠가 실제 /server-tools 탭이고, 진단 알림에서 말하는 탭 이름은 모두 링크가 된다
import { it } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TAB_NAMES, splitTabLinks } from '../../src/lib/tab-links.ts';
import { TABS } from './diag-tabs.mjs';

const page = fs.readFileSync(new URL('../../src/routes/server-tools/+page.svelte', import.meta.url), 'utf8');
const tabKeys = [...page.matchAll(/^\t\t\['(\w+)', '/gm)].map((m) => m[1]);

it('열쇠마다 /server-tools 의 탭이 있다', () => {
	assert.ok(tabKeys.length >= 15, tabKeys.join());
	for (const [name, key] of TAB_NAMES) assert.ok(tabKeys.includes(key), `${name} → ${key}`);
});

it('나누기: 긴 이름부터 (「한도 탭」 ⊂ 「컨테이너 한도 탭」 · 「디스크 탭」 ⊂ 「디스크 I/O 탭」), 이름이 없으면 그대로', () => {
	assert.deepEqual(splitTabLinks('(한도 탭 · 컨테이너 한도 탭).'), ['(', { text: '한도 탭', tab: 'limits' }, ' · ', { text: '컨테이너 한도 탭', tab: 'cgroup' }, ').']);
	assert.deepEqual(splitTabLinks('디스크 I/O 탭과 디스크 탭'), [{ text: '디스크 I/O 탭', tab: 'iostat' }, '과 ', { text: '디스크 탭', tab: 'disk' }]);
	assert.deepEqual(splitTabLinks('OOM 탭에'), [{ text: 'OOM 탭', tab: 'oom' }, '에']);
	assert.deepEqual(splitTabLinks('탭 없음'), ['탭 없음']);
	assert.deepEqual(splitTabLinks(''), []);
});

it('정답 자료 전부의 진단 알림에서 「… 탭」 은 모두 링크가 된다 (이름표에 없는 탭을 말하지 않는다)', () => {
	const left = new Set();
	let links = 0;
	for (const [key, { dir, hints }] of Object.entries(TABS)) {
		const d = new URL(`../fixtures/${dir}/`, import.meta.url);
		for (const f of fs.readdirSync(d).filter((f) => !/\.(sh|py|java|conf|c|mjs)$/.test(f))) {
			let hs;
			try {
				hs = hints(fs.readFileSync(new URL(f, d), 'utf8'));
			} catch {
				continue;
			}
			for (const h of hs ?? [])
				for (const p of splitTabLinks(h.body)) {
					if (typeof p !== 'string') links++;
					else for (const m of p.matchAll(/(\S+ )?\S*탭/g)) left.add(`${key}: ${m[0]}`);
				}
		}
	}
	assert.deepEqual([...left], []);
	assert.ok(links > 0);
});
