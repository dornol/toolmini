// trending.ts: 요청 주소 만들기·응답 정리 (가상 응답으로), 저장 30분
import { it, vi, afterEach } from 'vitest';
import assert from 'node:assert/strict';
import * as T from '../../src/lib/trending.ts';

const NOW = Date.parse('2026-03-10T12:00:00Z');

it('GitHub 검색 주소: 기간 시작일(UTC)·언어·별 순', () => {
	const u = new URL(T.githubSearchUrl('week', '', NOW));
	assert.equal(u.origin + u.pathname, 'https://api.github.com/search/repositories');
	assert.equal(u.searchParams.get('q'), 'created:>=2026-03-03');
	assert.equal(u.searchParams.get('sort'), 'stars');
	assert.equal(u.searchParams.get('order'), 'desc');
	assert.equal(new URL(T.githubSearchUrl('day', 'C++', NOW)).searchParams.get('q'), 'created:>=2026-03-09 language:"C++"');
	assert.equal(new URL(T.githubSearchUrl('year', 'C#', NOW)).searchParams.get('q'), 'created:>=2025-03-10 language:"C#"');
});

it('공식 trending 페이지 주소 (1년은 없음)', () => {
	assert.equal(T.githubTrendingPage('day'), 'https://github.com/trending?since=daily');
	assert.equal(T.githubTrendingPage('month', 'C++'), 'https://github.com/trending/c%2B%2B?since=monthly');
	assert.equal(T.githubTrendingPage('week', 'Jupyter Notebook'), 'https://github.com/trending/jupyter-notebook?since=weekly');
	assert.equal(T.githubTrendingPage('year'), null);
});

it('GitHub 응답 정리: 하루 평균 별, 이상한 항목·주소 거르기', () => {
	const json = {
		total_count: 3,
		items: [
			{ full_name: 'example-org/fast-tool', html_url: 'https://github.com/example-org/fast-tool', description: '예시 도구', language: 'Rust', stargazers_count: 1000, forks_count: 12, created_at: '2026-03-06T12:00:00Z', topics: ['cli', 'rust', 1] },
			{ full_name: 'someone/new', html_url: 'javascript:alert(1)', description: null, language: null, stargazers_count: 5, forks_count: 0, created_at: '2026-03-10T06:00:00Z' },
			{ html_url: 'https://github.com/x/y' }
		]
	};
	const r = T.parseGithub(json, NOW);
	assert.equal(r.length, 2);
	assert.deepEqual(r[0], { name: 'example-org/fast-tool', url: 'https://github.com/example-org/fast-tool', desc: '예시 도구', language: 'Rust', stars: 1000, forks: 12, created: '2026-03-06T12:00:00Z', topics: ['cli', 'rust'], perDay: 250 });
	// 하루가 안 된 저장소는 하루로 친다, 주소가 이상하면 이름으로 만든다
	assert.equal(r[1].perDay, 5);
	assert.equal(r[1].url, 'https://github.com/someone/new');
	assert.equal(r[1].language, null);
	assert.throws(() => T.parseGithub({ message: 'API rate limit exceeded' }), /형식/);
});

it('GitHub 한도 초과 안내', () => {
	const h = (o) => ({ get: (k) => o[k] ?? null });
	assert.match(T.githubError(403, h({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(NOW / 1000 + 42) }), NOW), /분당 10번.*42초 뒤/);
	assert.match(T.githubError(429, h({}), NOW), /60초 뒤/);
	assert.equal(T.githubError(403, h({ 'x-ratelimit-remaining': '7' }), NOW), 'GitHub 응답 403');
	assert.equal(T.githubError(500, h({}), NOW), 'GitHub 응답 500');
});

it('Hugging Face 주소: 종류·정렬·주제', () => {
	assert.equal(T.hfUrl('models', 'trendingScore'), 'https://huggingface.co/api/models?sort=trendingScore&direction=-1&limit=30');
	assert.equal(T.hfUrl('models', 'likes', 'text-generation'), 'https://huggingface.co/api/models?sort=likes&direction=-1&limit=30&pipeline_tag=text-generation');
	assert.equal(T.hfUrl('datasets', 'downloads', 'translation'), 'https://huggingface.co/api/datasets?sort=downloads&direction=-1&limit=30&filter=task_categories%3Atranslation');
	// Spaces 는 다운로드 정렬·주제가 없다
	assert.equal(T.hfUrl('spaces', 'downloads', 'text-generation'), 'https://huggingface.co/api/spaces?sort=trendingScore&direction=-1&limit=30');
	assert.equal(T.hfSortable('spaces', 'downloads'), false);
	assert.equal(T.hfTaskFilter('spaces'), false);
});

it('Hugging Face 응답 정리: 종류별 주소, 설명 한 줄로, 이상한 id 거르기', () => {
	const models = T.parseHf('models', [
		{ id: 'example-lab/tiny-lm-1b', likes: 321, downloads: 45678, trendingScore: 88, pipeline_tag: 'text-generation', createdAt: '2026-03-01T00:00:00.000Z' },
		{ id: '../../evil', likes: 1 },
		{ likes: 3 }
	]);
	assert.deepEqual(models, [{ id: 'example-lab/tiny-lm-1b', url: 'https://huggingface.co/example-lab/tiny-lm-1b', likes: 321, downloads: 45678, trending: 88, task: 'text-generation', sdk: null, created: '2026-03-01T00:00:00.000Z', desc: '' }]);
	const ds = T.parseHf('datasets', [{ id: 'example-lab/qa-set', likes: 2, description: '\n\t\n\t\tOverview\n\n' + '긴 설명 '.repeat(60) }]);
	assert.equal(ds[0].url, 'https://huggingface.co/datasets/example-lab/qa-set');
	assert.ok(ds[0].desc.startsWith('Overview 긴 설명'));
	assert.ok(ds[0].desc.length <= 180 && ds[0].desc.endsWith('…'));
	const sp = T.parseHf('spaces', [{ id: 'example-lab/demo', likes: 9, sdk: 'gradio' }]);
	assert.deepEqual([sp[0].url, sp[0].sdk, sp[0].downloads, sp[0].trending], ['https://huggingface.co/spaces/example-lab/demo', 'gradio', null, null]);
	assert.throws(() => T.parseHf('models', { error: 'x' }), /형식/);
});

it('숫자 줄여 쓰기', () => {
	assert.deepEqual([999, 1234, 12345, 150000000].map(T.compact), ['999', '1.2천', '1.2만', '1.5억']);
	assert.equal(T.compact(20000), '2만');
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

it('저장: 30분 안에는 다시 요청하지 않고, fresh 면 다시, 실패는 저장하지 않는다', async () => {
	const store = new Map();
	vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) });
	vi.useFakeTimers({ now: NOW });
	let calls = 0;
	let ok = true;
	vi.stubGlobal('fetch', async () => {
		calls++;
		return { ok, status: ok ? 200 : 503, json: async () => [{ id: 'a/b', likes: calls }] };
	});
	const parse = (j) => T.parseHf('models', j);
	const err = (res) => `응답 ${res.status}`;
	const a = await T.cachedFetch('u1', parse, err);
	assert.equal(a.data[0].likes, 1);
	const b = await T.cachedFetch('u1', parse, err);
	assert.equal(calls, 1);
	assert.equal(b.data[0].likes, 1);
	await T.cachedFetch('u1', parse, err, true);
	assert.equal(calls, 2);
	vi.setSystemTime(NOW + T.CACHE_TTL + 1);
	ok = false;
	await assert.rejects(T.cachedFetch('u1', parse, err), /응답 503/);
	assert.equal(JSON.parse(store.get('trending-cache')).u1.data[0].likes, 2);
});
