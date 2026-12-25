import { it } from 'vitest';
// 도구 목록(tools.ts)과 라우트가 맞는지, 합친 도구의 예전 주소가 새 탭으로 가는지
import assert from 'node:assert/strict';
import fs from 'node:fs';
const root = new URL('../../', import.meta.url).pathname;
const src = fs.readFileSync(root + 'src/lib/tools.ts', 'utf8');
const slugs = [...src.matchAll(/^\t\{ slug: '([^']+)'/gm)].map((m) => m[1]);

it('도구마다 페이지가 있고 slug 가 겹치지 않는다', () => {
	assert.ok(slugs.length > 40);
	assert.equal(new Set(slugs).size, slugs.length);
	for (const s of slugs) assert.ok(fs.existsSync(`${root}src/routes/${s}/+page.svelte`), s);
});

it('합친 도구의 예전 주소는 목록에서 빠지고 새 탭으로 옮겨 간다', () => {
	const moved = {
		'pq-keypair': '../keypair/?tab=pq',
		'image-convert': '../image-edit/?tab=convert',
		jq: '../json/?tab=jq',
		'bg-remove': '../image-edit/?tab=bg'
	};
	for (const [old, to] of Object.entries(moved)) {
		assert.ok(!slugs.includes(old), old);
		const page = fs.readFileSync(`${root}src/routes/${old}/+page.svelte`, 'utf8');
		assert.match(page, /<Redirect to="([^"]+)"/);
		assert.equal(page.match(/<Redirect to="([^"]+)"/)[1], to);
		const target = to.match(/^\.\.\/([^/]+)\//)[1];
		assert.ok(slugs.includes(target), target);
	}
	// 새 페이지가 그 쿼리를 읽는다
	assert.match(fs.readFileSync(root + 'src/routes/keypair/+page.svelte', 'utf8'), /get\('type'\) === 'pq'/);
	// ?tab= 은 urlTab 이 읽는다 (url-tab.svelte.ts): 옮겨 간 탭이 그 페이지 urlTab 목록에 있어야 열린다. 실제로 열리는지는 widgets 의 urlTabs
	for (const to of Object.values(moved)) {
		const [, target, key] = to.match(/^\.\.\/([^/]+)\/\?tab=(\w+)$/);
		const list = /urlTab\(\[([^\]]*)\]/.exec(fs.readFileSync(`${root}src/routes/${target}/+page.svelte`, 'utf8'));
		assert.ok(list && list[1].includes(`'${key}'`), `${target} 의 urlTab 에 ${key}`);
	}
	// jq 공유 링크(#jq=…)도 jq 탭으로
	assert.match(fs.readFileSync(root + 'src/routes/json/+page.svelte', 'utf8'), /h\.has\('jq'\) \|\| h\.has\('path'\)/);
});

it('넓게 보는 도구: 표·이미지·나란히 비교 도구만, 앱 시작 스크립트와 같은 저장 키', () => {
	const wide = [...src.matchAll(/^\t\{ slug: '([^']+)', wide: true,/gm)].map((m) => m[1]).sort();
	assert.deepEqual(wide, ['accesslog', 'applog', 'boot-upgrade', 'build', 'buildconv', 'codegen', 'csv', 'deps', 'diff', 'dmp', 'docker', 'gclog', 'heap-histo', 'hserr', 'image-edit', 'json', 'jvm-flags', 'k8s', 'kev', 'locks', 'metrics', 'openapi-diff', 'pdf', 'requests', 'spring-config', 'spring-startup', 'stacktrace', 'vuln']);
	const key = /WIDTH_KEY = '([^']+)'/.exec(src)[1];
	assert.match(fs.readFileSync(root + 'src/app.html', 'utf8'), new RegExp(`localStorage\\.getItem\\('${key}'\\) === 'wide'`));
});

it('도구마다 README 에 설명이 있다 (/slug 로 적힘): 새 도구를 더하고 README 를 빠뜨리지 않게', () => {
	const readme = fs.readFileSync(root + 'README.md', 'utf8');
	const missing = slugs.filter((s) => !new RegExp(`/${s.replace(/[-]/g, '\\-')}(?![\\w-])`).test(readme));
	assert.deepEqual(missing, []);
});

it('/server-tools 의 탭마다 그 명령이 도구 검색어·설명에 있다 (탭을 더하고 검색어를 빠뜨리지 않게)', () => {
	const page = fs.readFileSync(`${root}src/routes/server-tools/+page.svelte`, 'utf8');
	const labels = [...page.matchAll(/^\t\t\['[\w-]+', '[^']*\(([^)]+)\)'\]/gm)].map((m) => m[1]);
	assert.ok(labels.length >= 7, labels.join());
	const entry = /\{ slug: 'server-tools'[^\n]*/.exec(src)[0];
	const words = labels.flatMap((l) => l.split('·'));
	assert.deepEqual(words.filter((w) => !entry.toLowerCase().includes(w.toLowerCase())), [], words.join());
});
