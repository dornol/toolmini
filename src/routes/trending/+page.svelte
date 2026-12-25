<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { untrack } from 'svelte';
	import * as T from '#lib/trending.js';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Star from '@lucide/svelte/icons/star';
	import GitFork from '@lucide/svelte/icons/git-fork';
	import Heart from '@lucide/svelte/icons/heart';
	import Download from '@lucide/svelte/icons/download';
	import TrendingUp from '@lucide/svelte/icons/trending-up';
	import ExternalLink from '@lucide/svelte/icons/external-link';

	type Tab = 'github' | 'hf';
	let tab = $state<Tab>('github');
	urlTab(['github', 'hf'], () => tab, (t) => (tab = t));

	// ── GitHub ──
	let period = $state<T.Period>('week');
	let language = $state('');
	let gh = $state<{ status: 'idle' | 'loading' | 'ok' | 'error'; repos: T.Repo[]; at: number; error: string }>({ status: 'idle', repos: [], at: 0, error: '' });
	let ghReq = 0;

	async function loadGithub(fresh = false) {
		const id = ++ghReq;
		gh.status = 'loading';
		try {
			const r = await T.cachedFetch(T.githubSearchUrl(period, language), (j) => T.parseGithub(j), (res) => T.githubError(res.status, res.headers), fresh);
			if (id !== ghReq) return;
			gh = { status: 'ok', repos: r.data, at: r.at, error: '' };
		} catch (e) {
			if (id !== ghReq) return;
			gh = { ...gh, status: 'error', error: e instanceof TypeError ? '네트워크 오류로 GitHub 에 연결하지 못했습니다' : (e as Error).message };
		}
	}

	// ── Hugging Face ──
	let kind = $state<T.HfKind>('models');
	let sort = $state<T.HfSort>('trendingScore');
	let task = $state('');
	let hf = $state<{ status: 'idle' | 'loading' | 'ok' | 'error'; items: T.HfItem[]; at: number; error: string }>({ status: 'idle', items: [], at: 0, error: '' });
	let hfReq = 0;

	async function loadHf(fresh = false) {
		const id = ++hfReq;
		hf.status = 'loading';
		const k = kind;
		try {
			const r = await T.cachedFetch(T.hfUrl(k, sort, task), (j) => T.parseHf(k, j), (res) => `Hugging Face 응답 ${res.status}`, fresh);
			if (id !== hfReq) return;
			hf = { status: 'ok', items: r.data, at: r.at, error: '' };
		} catch (e) {
			if (id !== hfReq) return;
			hf = { ...hf, status: 'error', error: e instanceof TypeError ? '네트워크 오류로 Hugging Face 에 연결하지 못했습니다' : (e as Error).message };
		}
	}

	// 조건이 바뀌면 다시 불러온다 (보고 있는 탭만). 불러오기 안에서 gh·hf 를 읽고 쓰므로 untrack:
	// 그러지 않으면 결과를 넣을 때마다 이 effect 가 다시 돌아, 저장된 결과로 끝없이 되풀이한다.
	$effect(() => {
		if (tab !== 'github') return;
		void period;
		void language;
		untrack(() => loadGithub());
	});
	$effect(() => {
		if (tab !== 'hf') return;
		if (!T.hfSortable(kind, sort)) sort = 'trendingScore';
		if (!T.hfTaskFilter(kind)) task = '';
		void task;
		untrack(() => loadHf());
	});

	const ghPage = $derived(T.githubTrendingPage(period, language));
	const ago = (at: number) => {
		const m = Math.round((Date.now() - at) / 60000);
		return m < 1 ? '방금' : `${m}분 전`;
	};
	const date = (s: string) => (s ? s.slice(0, 10) : '');
</script>

<h1 class="page-title">트렌딩</h1>
<p class="page-lead">
	GitHub 에서 새로 뜬 저장소와 Hugging Face 에서 뜨는 모델·데이터셋·Spaces 를 봅니다. 이 페이지는 고른 조건으로 GitHub·Hugging Face 공개 API 에 직접 요청하고, 결과는 이 브라우저에 30분 저장해 둡니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" id="tab-github" aria-selected={tab === 'github'} class={['tab', { 'tab-active': tab === 'github' }]} onclick={() => (tab = 'github')}>GitHub</button>
	<button role="tab" id="tab-hf" aria-selected={tab === 'hf'} class={['tab', { 'tab-active': tab === 'hf' }]} onclick={() => (tab = 'hf')}>Hugging Face</button>
</div>

{#if tab === 'github'}
	<section class="panel rounded-tl-none" aria-labelledby="tab-github">
		<div class="card-body gap-4">
			<div class="flex flex-wrap items-center gap-3">
				<div class="join" role="group" aria-label="기간">
					{#each T.PERIODS as p (p.id)}
						<button class="btn btn-sm join-item {period === p.id ? 'btn-primary' : ''}" aria-pressed={period === p.id} onclick={() => (period = p.id)}>{p.label}</button>
					{/each}
				</div>
				<select class="select select-sm w-44" bind:value={language} aria-label="언어">
					<option value="">모든 언어</option>
					{#each T.GH_LANGUAGES as l (l)}<option value={l}>{l}</option>{/each}
				</select>
				<div class="ml-auto flex items-center gap-2 text-sm">
					{#if gh.status === 'ok'}<span class="text-base-content/70">{ago(gh.at)} 받음</span>{/if}
					<button class="btn btn-sm btn-ghost" onclick={() => loadGithub(true)} disabled={gh.status === 'loading'} title="저장해 둔 결과를 버리고 다시 받기 (로그인 없이 분당 10번까지)">
						<RefreshCw class="size-4" aria-hidden="true" />새로 받기
					</button>
				</div>
			</div>
			<p class="text-base-content/70 text-sm">
				GitHub 공식 trending 은 API 가 없어서, <strong>기간 안에 새로 만들어진 저장소</strong>를 별이 많은 순으로 보여 줍니다. 오래된 저장소가 다시 뜬 것은 빠집니다.
				{#if ghPage}
					같은 기간의 공식 trending 은 <a class="link" href={ghPage} target="_blank" rel="noopener noreferrer">github.com/trending</a> 에서 볼 수 있습니다.
				{:else}
					공식 trending 에는 1년 기간이 없습니다.
				{/if}
			</p>

			{#if gh.status === 'error'}
				<div role="alert" class="alert alert-error alert-soft">
					<span>{gh.error}</span>
					<button class="btn btn-sm" onclick={() => loadGithub(true)}>다시 시도</button>
				</div>
			{:else if gh.status === 'loading' && !gh.repos.length}
				<p class="text-base-content/70" aria-live="polite"><span class="loading loading-dots loading-sm align-middle"></span> 불러오는 중</p>
			{:else if gh.status === 'ok' && !gh.repos.length}
				<p class="text-base-content/70">조건에 맞는 저장소가 없습니다.</p>
			{/if}

			{#if gh.repos.length}
				<ol class="divide-base-300 divide-y {gh.status === 'loading' ? 'opacity-50' : ''}" aria-busy={gh.status === 'loading'} id="gh-list">
					{#each gh.repos as r, i (r.name)}
						<li class="flex gap-3 py-3">
							<span class="text-base-content/60 w-6 shrink-0 text-right font-mono text-sm tabular-nums">{i + 1}</span>
							<div class="min-w-0 flex-1">
								<a class="link link-hover font-semibold break-all" href={r.url} target="_blank" rel="noopener noreferrer">{r.name}</a>
								{#if r.desc}<p class="text-base-content/80 mt-0.5 text-sm break-words">{r.desc}</p>{/if}
								<div class="text-base-content/70 mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
									{#if r.language}<span class="badge badge-sm badge-ghost">{r.language}</span>{/if}
									<span class="flex items-center gap-1" title="별 {r.stars.toLocaleString()}개"><Star class="size-3.5" aria-hidden="true" />{T.compact(r.stars)}</span>
									<span class="flex items-center gap-1" title="만든 뒤 하루 평균 별"><TrendingUp class="size-3.5" aria-hidden="true" />하루 {T.compact(r.perDay)}</span>
									<span class="flex items-center gap-1" title="포크 {r.forks.toLocaleString()}개"><GitFork class="size-3.5" aria-hidden="true" />{T.compact(r.forks)}</span>
									<span>{date(r.created)} 생성</span>
									{#each r.topics as t (t)}<span class="badge badge-xs badge-outline">{t}</span>{/each}
								</div>
							</div>
						</li>
					{/each}
				</ol>
			{/if}
		</div>
	</section>
{:else}
	<section class="panel rounded-tl-none" aria-labelledby="tab-hf">
		<div class="card-body gap-4">
			<div class="flex flex-wrap items-center gap-3">
				<div class="join" role="group" aria-label="종류">
					{#each T.HF_KINDS as k (k.id)}
						<button class="btn btn-sm join-item {kind === k.id ? 'btn-primary' : ''}" aria-pressed={kind === k.id} onclick={() => (kind = k.id)}>{k.label}</button>
					{/each}
				</div>
				<select class="select select-sm w-40" bind:value={sort} aria-label="정렬">
					{#each T.HF_SORTS as s (s.id)}<option value={s.id} disabled={!T.hfSortable(kind, s.id)}>{s.label}</option>{/each}
				</select>
				{#if T.hfTaskFilter(kind)}
					<select class="select select-sm w-60" bind:value={task} aria-label="주제">
						<option value="">모든 주제</option>
						{#each T.HF_TASKS as [id, label] (id)}<option value={id}>{label}</option>{/each}
					</select>
				{/if}
				<div class="ml-auto flex items-center gap-2 text-sm">
					{#if hf.status === 'ok'}<span class="text-base-content/70">{ago(hf.at)} 받음</span>{/if}
					<button class="btn btn-sm btn-ghost" onclick={() => loadHf(true)} disabled={hf.status === 'loading'} title="저장해 둔 결과를 버리고 다시 받기">
						<RefreshCw class="size-4" aria-hidden="true" />새로 받기
					</button>
				</div>
			</div>
			<p class="text-base-content/70 text-sm">
				Hugging Face 의 트렌딩은 최근 좋아요를 기준으로 한 점수라 기간을 고를 수 없습니다. 주제로는 거를 수 있습니다 (Spaces 제외).
				<a class="link" href="https://huggingface.co/{kind === 'models' ? 'models' : kind}" target="_blank" rel="noopener noreferrer">Hugging Face 에서 보기</a>
			</p>

			{#if hf.status === 'error'}
				<div role="alert" class="alert alert-error alert-soft">
					<span>{hf.error}</span>
					<button class="btn btn-sm" onclick={() => loadHf(true)}>다시 시도</button>
				</div>
			{:else if hf.status === 'loading' && !hf.items.length}
				<p class="text-base-content/70" aria-live="polite"><span class="loading loading-dots loading-sm align-middle"></span> 불러오는 중</p>
			{:else if hf.status === 'ok' && !hf.items.length}
				<p class="text-base-content/70">조건에 맞는 항목이 없습니다.</p>
			{/if}

			{#if hf.items.length}
				<ol class="divide-base-300 divide-y {hf.status === 'loading' ? 'opacity-50' : ''}" aria-busy={hf.status === 'loading'} id="hf-list">
					{#each hf.items as m, i (m.id)}
						<li class="flex gap-3 py-3">
							<span class="text-base-content/60 w-6 shrink-0 text-right font-mono text-sm tabular-nums">{i + 1}</span>
							<div class="min-w-0 flex-1">
								<a class="link link-hover font-semibold break-all" href={m.url} target="_blank" rel="noopener noreferrer">{m.id}<ExternalLink class="ml-1 inline size-3 opacity-60" aria-hidden="true" /></a>
								{#if m.desc}<p class="text-base-content/80 mt-0.5 text-sm break-words">{m.desc}</p>{/if}
								<div class="text-base-content/70 mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
									{#if m.task}<span class="badge badge-sm badge-ghost">{m.task}</span>{/if}
									{#if m.sdk}<span class="badge badge-sm badge-ghost">{m.sdk}</span>{/if}
									<span class="flex items-center gap-1" title="좋아요 {m.likes.toLocaleString()}"><Heart class="size-3.5" aria-hidden="true" />{T.compact(m.likes)}</span>
									{#if m.downloads != null}<span class="flex items-center gap-1" title="최근 30일 다운로드 {m.downloads.toLocaleString()}"><Download class="size-3.5" aria-hidden="true" />{T.compact(m.downloads)}</span>{/if}
									{#if m.trending != null}<span class="flex items-center gap-1" title="트렌딩 점수"><TrendingUp class="size-3.5" aria-hidden="true" />{m.trending}</span>{/if}
									{#if m.created}<span>{date(m.created)} 생성</span>{/if}
								</div>
							</div>
						</li>
					{/each}
				</ol>
			{/if}
		</div>
	</section>
{/if}
