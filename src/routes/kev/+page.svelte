<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import CopyButton from '#lib/CopyButton.svelte';
	import { kevCsv, exportName, today } from '#lib/vuln-export.js';
	import { saveFile } from '#lib/download.js';
	import * as K from '#lib/kev.js';
	import type { KevCatalog, KevItem } from '#lib/kev.js';
	import * as V from '#lib/vuln.js';
	import type { Report } from '#lib/vuln.js';
	import ExternalLink from '@lucide/svelte/icons/external-link';

	let catalog = $state<KevCatalog | null>(null);
	let status = $state<'loading' | 'ok' | 'error'>('loading');
	let error = $state('');
	let watchText = $state('');
	let importMsg = $state('');
	/** 내 제품 목록 파일 불러오기: 지금 목록 뒤에 없는 줄만 붙인다 */
	async function importWatch(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		if (file.size > 1024 * 1024) {
			importMsg = '1 MB 가 넘는 파일은 내 제품 목록이 아닌 것 같습니다';
			return;
		}
		const r = K.mergeWatch(watchText, await file.text());
		watchText = r.text;
		importMsg = `${file.name}: ${r.added}줄 추가${r.dup ? `, ${r.dup}줄은 이미 있음` : ''}`;
	}
	let seen = $state<Set<string> | null>(null);
	let days = $state(30);
	let query = $state('');
	let mine = $state(false);
	let ransomware = $state(false);
	let fresh = $state(false);
	let limit = $state(100);
	// 내 버전 검사 (버전까지 적은 줄을 /vuln 과 같은 방법으로)
	let vstatus = $state<'idle' | 'loading' | 'ok' | 'error'>('idle');
	let vprogress = $state('');
	let verror = $state('');
	let vreports = $state<Report[]>([]);

	const watchList = $derived(K.parseWatch(watchText));
	const vlines = $derived(K.versionLines(watchList));
	const items = $derived(catalog?.items ?? []);
	const shown = $derived(K.filterItems(items, { days, query, mine, ransomware, fresh }, watchList, seen));
	const newCount = $derived(seen ? items.filter((x) => !seen!.has(x.cve)).length : 0);
	const mineCount = $derived(watchList.length ? items.filter((x) => K.matches(x, watchList).length).length : 0);
	const inPeriod = (d: number) => K.filterItems(items, { days: d, query: '', mine: false, ransomware: false, fresh: false }, [], null).length;
	// 내 버전에 걸린 실제 공격 취약점
	const vhits = $derived(vreports.map((r) => ({ r, kev: r.findings.filter((f) => f.kev) })));

	async function load() {
		status = 'loading';
		error = '';
		try {
			catalog = await K.fetchCatalog(fetch);
			const s = K.loadSeen();
			// 처음 열면 지금 것을 모두 본 것으로 (다음에 열 때 새로 추가된 것만 「새」)
			if (!s) K.saveSeen(catalog.items);
			seen = s ?? new Set(catalog.items.map((x) => x.cve));
			status = 'ok';
		} catch (e) {
			error = (e as Error).message;
			status = 'error';
		}
	}

	function markSeen() {
		if (!catalog) return;
		K.saveSeen(catalog.items);
		seen = new Set(catalog.items.map((x) => x.cve));
		fresh = false;
	}

	async function checkVersions() {
		const targets = V.parseInput(vlines.join('\n')).targets;
		if (!targets.length) return;
		vstatus = 'loading';
		verror = '';
		try {
			const r = await V.check(fetch, targets, { onProgress: (t) => (vprogress = t) });
			vreports = r.reports;
			vstatus = 'ok';
		} catch (e) {
			verror = (e as Error).message;
			vstatus = 'error';
		}
	}

	onMount(() => {
		watchText = K.loadWatch();
		load();
	});
	$effect(() => K.saveWatch(watchText));

	const vulnLink = (cve: string) => `${resolve('/vuln')}?q=${encodeURIComponent(cve)}`;
	const nvd = (cve: string) => `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(cve)}`;
	const isNew = (x: KevItem) => seen != null && !seen.has(x.cve);
</script>

<h1 class="page-title">실제 공격 취약점 (KEV)</h1>
<p class="page-lead">
	미국 CISA 가 <strong>실제 공격에 쓰인 것이 확인된</strong> 취약점만 모은 목록(Known Exploited Vulnerabilities)을 최근 추가된 순서로 봅니다. 「내 제품」을 적어 두면 이름이 맞는 항목을 강조하고, 지난번 확인한 뒤 새로 추가된 것을 표시합니다.
	열 때 공개 목록을 <a class="link" href="https://github.com/cisagov/kev-data" target="_blank" rel="noopener noreferrer">GitHub 미러</a>에서 받아 올 뿐 아무것도 보내지 않고, 내 제품 목록은 이 브라우저에만 저장합니다.
</p>

<section class="panel" aria-labelledby="watch-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="watch-h" class="font-semibold">내 제품</h2>
			<span class="text-base-content/60 text-xs">이 브라우저에 저장</span>
			<div class="ml-auto flex gap-2">
				<button class="btn btn-xs btn-soft" onclick={() => (watchText = K.WATCH_SAMPLE)}>예시</button>
				<label class="btn btn-xs btn-ghost border-base-300" title="저장해 둔 목록 파일의 줄을 지금 목록 뒤에 붙입니다 (이미 있는 줄은 빼고)">파일 불러오기<input type="file" class="hidden" accept=".txt,text/plain" onchange={importWatch} /></label>
				<button class="btn btn-xs btn-ghost border-base-300" onclick={() => saveFile(K.watchFile(watchText, today()), exportName('kev-watch', today(), 'txt'), 'text/plain;charset=utf-8')} disabled={!watchText.trim()} title="다른 브라우저·PC 로 옮기려면 파일로 저장해 거기서 불러오세요">파일로 저장</button>
				<CopyButton text={watchText.trim()} />
			</div>
		</div>
		<textarea
			class="textarea h-28 w-full font-mono text-sm"
			bind:value={watchText}
			spellcheck="false"
			aria-label="내 제품 목록"
			placeholder={'한 줄에 하나씩 (업체·제품 이름, 버전은 있어도 됨)\nFortinet\nMicrosoft Exchange\ntomcat 9.0.80'}
		></textarea>
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
			<span class="text-base-content/70" aria-live="polite">{#if watchList.length}{watchList.length}개 · 전체 목록에서 {mineCount}건이 이름이 맞음{/if}{#if importMsg}{watchList.length ? ' · ' : ''}<span id="watch-import">{importMsg}</span>{/if}</span>
			{#if vlines.length}
				<button class="btn btn-sm btn-soft" onclick={checkVersions} disabled={vstatus === 'loading'} title="버전까지 적은 {vlines.length}줄을 공개 취약점 DB(OSV)에 물어 그 버전에 걸린 실제 공격 취약점을 봅니다">
					{#if vstatus === 'loading'}<span class="loading loading-spinner loading-xs"></span>{/if}내 버전 검사 ({vlines.length})
				</button>
				{#if vstatus === 'loading'}<span class="text-base-content/70">{vprogress}</span>{/if}
			{/if}
		</div>
		<p class="text-base-content/60 text-xs">
			업체·제품 이름에 들어 있는 낱말로 맞춥니다 (세 글자 이상, 대소문자·띄어쓰기 무시). <code>톰캣</code>·<code>log4j</code> 처럼 취약점 검사가 아는 이름은 영문 이름으로도 맞춥니다. 이름이 맞아도 내 버전에 걸리는지는 모르므로, 버전까지 적은 줄은 「내 버전 검사」로 확인하세요.
		</p>
		{#if vstatus === 'error'}<p role="alert" class="alert alert-error alert-soft py-2 text-sm">{verror}</p>{/if}
		{#if vstatus === 'ok'}
			<ul class="flex flex-col gap-2" aria-label="내 버전 검사 결과">
				{#each vhits as h (h.r.target.label + h.r.target.version)}
					<li class="alert alert-soft py-2 text-sm {h.kev.length ? 'alert-error' : 'alert-success'}">
						<div>
							<strong>{h.r.target.label} {h.r.target.version}</strong>:
							{#if h.kev.length}
								실제 공격 중인 취약점 {h.kev.length}건 ({h.kev.map((f) => f.key).join(', ')}). {V.upgradeTo(h.r.advice) !== '—' ? `${V.upgradeTo(h.r.advice)} 로 올리세요.` : ''}
							{:else}
								실제 공격 중인 취약점은 없습니다{h.r.findings.length ? ` (알려진 취약점 ${h.r.findings.length}건)` : ''}.
							{/if}
							<a class="link" href={`${resolve('/vuln')}?q=${encodeURIComponent(`${h.r.target.label} ${h.r.target.version}`)}`}>자세히</a>
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</section>

{#if status === 'loading'}
	<p class="text-base-content/70 flex items-center gap-2 text-sm"><span class="loading loading-spinner loading-sm"></span>CISA KEV 목록을 받는 중 (약 2MB)</p>
{:else if status === 'error'}
	<div role="alert" class="alert alert-error alert-soft">
		<span>{error}</span>
		<button class="btn btn-sm" onclick={load}>다시 시도</button>
	</div>
{:else if catalog}
	<section class="panel" aria-labelledby="list-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="list-h" class="font-semibold">목록 {shown.length}건</h2>
				<span class="text-base-content/60 text-xs">전체 {items.length}건 · 7일 {inPeriod(7)} · 30일 {inPeriod(30)} · 목록 날짜 {catalog.released}</span>
				{#if newCount}<span class="badge badge-sm badge-primary">지난번 뒤로 새로 {newCount}건</span>{/if}
				<div class="ml-auto flex items-center gap-2">
					{#if newCount}<button class="btn btn-xs btn-soft" onclick={markSeen}>모두 확인함</button>{/if}
					<CopyButton text={K.itemsText(shown)} label="목록 복사" />
					<button class="btn btn-xs btn-ghost border-base-300" onclick={() => saveFile(kevCsv(shown, (x) => K.matches(x, watchList).length > 0), exportName('kev', today(), 'csv'), 'text/csv;charset=utf-8')} disabled={!shown.length}>CSV 저장</button>
				</div>
			</div>
			<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
				<div class="join" role="group" aria-label="추가된 기간">
					{#each K.PERIODS as p (p.days)}<button class="btn join-item btn-xs {days === p.days ? 'btn-active' : ''}" aria-pressed={days === p.days} onclick={() => ((days = p.days), (limit = 100))}>{p.label}</button>{/each}
				</div>
				<input type="search" class="input input-sm w-56" bind:value={query} placeholder="업체·제품·CVE·내용" aria-label="검색" />
				<label class="flex cursor-pointer items-center gap-1.5 text-sm"><input type="checkbox" class="toggle toggle-xs" bind:checked={mine} disabled={!watchList.length} /> 내 제품만</label>
				<label class="flex cursor-pointer items-center gap-1.5 text-sm"><input type="checkbox" class="toggle toggle-xs" bind:checked={ransomware} /> 랜섬웨어에 쓰임</label>
				<label class="flex cursor-pointer items-center gap-1.5 text-sm"><input type="checkbox" class="toggle toggle-xs" bind:checked={fresh} disabled={!newCount} /> 새 것만</label>
			</div>
			{#if shown.length}
				<div class="overflow-x-auto">
					<table class="table-sm table" id="kev-list">
						<thead><tr><th>추가</th><th>CVE</th><th>업체 · 제품</th><th>내용</th><th>조치 기한</th></tr></thead>
						<tbody>
							{#each shown.slice(0, limit) as x (x.cve)}
								{const m = $derived(K.matches(x, watchList))}
								<tr class={m.length ? 'bg-warning/10' : ''}>
									<td class="whitespace-nowrap tabular-nums">{x.added}{#if isNew(x)}<div><span class="badge badge-xs badge-primary">새</span></div>{/if}</td>
									<td class="whitespace-nowrap">
										<a class="link link-hover font-mono" href={vulnLink(x.cve)} title="취약점 검사에서 걸리는 패키지·버전 보기">{x.cve}</a>
										<a class="link link-hover text-base-content/60 ml-1 text-xs" href={nvd(x.cve)} target="_blank" rel="noopener noreferrer">NVD<ExternalLink class="ml-0.5 inline size-3" aria-hidden="true" /></a>
										{#if x.ransomware}<div><span class="badge badge-xs badge-error">랜섬웨어</span></div>{/if}
									</td>
									<td class="min-w-36">{x.vendor} · {x.product}{#if m.length}<div class="text-warning-content text-xs">내 제품: {m.map((w) => w.raw).join(', ')}</div>{/if}</td>
									<td class="min-w-64 text-sm">
										<div class="font-semibold">{x.name}</div>
										<details>
											<summary class="text-base-content/70 cursor-pointer text-xs">설명·조치</summary>
											<p class="mt-1">{x.description}</p>
											<p class="mt-1"><strong>조치</strong>: {x.action}</p>
											{#if x.cwes.length}<p class="text-base-content/60 mt-1 text-xs">{x.cwes.join(' · ')}</p>{/if}
										</details>
									</td>
									<td class="whitespace-nowrap tabular-nums">{x.due ?? ''}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if shown.length > limit}<button class="btn btn-sm btn-ghost self-start" onclick={() => (limit += 200)}>더 보기 ({shown.length - limit}건 남음)</button>{/if}
			{:else}
				<p class="text-base-content/70 text-sm">조건에 맞는 항목이 없습니다.</p>
			{/if}
			<p class="text-base-content/60 text-xs">조치 기한은 미국 연방 기관에 주어진 기한입니다. CVE 를 누르면 취약점 검사에서 걸리는 패키지·버전 범위와 고쳐진 버전을 봅니다.</p>
		</div>
	</section>
{/if}
