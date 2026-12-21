<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as V from '#lib/vuln.js';
	import type { Report, Finding, Severity, IdReport } from '#lib/vuln.js';
	import ExternalLink from '@lucide/svelte/icons/external-link';

	let text = $state('');
	let status = $state<'idle' | 'loading' | 'ok' | 'error'>('idle');
	let progress = $state('');
	let error = $state('');
	let reports = $state<Report[]>([]);
	let idReports = $state<IdReport[]>([]);
	let notes = $state<string[]>([]);
	let onlyHigh = $state(false);
	let req = 0;

	const parsed = $derived(V.parseInput(text));
	const withVulns = $derived(reports.filter((r) => r.findings.length));
	const clean = $derived(reports.filter((r) => !r.findings.length));

	async function run() {
		const { targets, ids } = parsed;
		if (!targets.length && !ids.length) return;
		const id = ++req;
		status = 'loading';
		error = '';
		progress = '';
		try {
			const onProgress = (t: string) => id === req && (progress = t);
			// CVE 번호를 먼저 (적다), 그다음 제품·패키지
			const looked = ids.length ? await V.lookup(fetch, ids, { onProgress }) : { reports: [], notes: [] };
			const r = targets.length ? await V.check(fetch, targets, { onProgress }) : { reports: [], notes: [] };
			if (id !== req) return;
			idReports = looked.reports;
			// 위험한 것부터: 실제 공격 중 → 심각·높음 수 → 건수
			const risk = (x: Report) => {
				const c = V.counts(x.findings);
				return c.kev * 1e6 + c.critical * 1e4 + c.high * 1e2 + x.findings.length;
			};
			reports = r.reports.sort((a, b) => risk(b) - risk(a));
			notes = [...new Set([...looked.notes, ...r.notes])];
			status = 'ok';
		} catch (e) {
			if (id !== req) return;
			error = (e as Error).message;
			status = 'error';
		}
	}

	async function onFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (f) text = await f.text();
	}

	const SEV_CLASS: Record<Severity, string> = { critical: 'badge-error', high: 'badge-warning', medium: 'badge-info', low: 'badge-ghost', unknown: 'badge-ghost' };
	const LEVEL_CLASS = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info', ok: 'alert-success' } as const;
	const shown = (list: Finding[]) => (onlyHigh ? list.filter((f) => f.kev || f.severity === 'critical' || f.severity === 'high') : list);
	const copyText = $derived((idReports.length ? V.idText(idReports) + '\n' : '') + (reports.length ? V.reportText(reports) : ''));
	const summaryTitle = $derived(
		[idReports.length ? `취약점 번호 ${idReports.length}개` : '', reports.length ? `${reports.length}개 중 ${withVulns.length}개에 취약점` : ''].filter(Boolean).join(' · ')
	);
	const pct = (x: number) => (x >= 0.1 ? `${Math.round(x * 100)}%` : `${(x * 100).toFixed(1)}%`);

	// 의존성 분석·홈 화면에서 넘겨받기. 의존성 분석의 「취약점 검사」는 바로 검사한다
	onHandoff('vuln', (h) => {
		text = h.text;
		if (h.target === 'run') run();
	});
</script>

<h1 class="page-title">취약점 검사 · 버전별</h1>
<p class="page-lead">
	제품·라이브러리와 버전을 넣으면 그 버전에 걸린 알려진 취약점(CVE)과 고쳐진 버전, <strong>실제로 공격에 쓰이는지</strong>(CISA KEV)·악용 가능성(FIRST EPSS), 그 계열의 지원 종료일을 모아 어디까지 올리면 되는지 알려 줍니다.
	「검사」를 누르면 넣은 <strong>이름과 버전</strong>을 공개 취약점 DB <a class="link" href="https://osv.dev/" target="_blank" rel="noopener noreferrer">OSV</a>(GitHub Advisory·Bitnami 등)와 endoflife.date 에 보내 묻고, CVE 번호로 KEV·EPSS 를 받습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">검사할 것</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				<button class="btn btn-xs btn-soft" onclick={() => (text = V.SAMPLE)}>예시</button>
				<label class="btn btn-xs btn-ghost border-base-300">파일 열기<input type="file" class="hidden" accept=".txt,.log,.json,text/*,application/json" onchange={onFile} /></label>
			</div>
		</div>
		<textarea
			wrap="off"
			class="textarea h-40 w-full font-mono text-sm"
			bind:value={text}
			spellcheck="false"
			aria-label="검사할 제품·라이브러리와 버전"
			placeholder={'한 줄에 하나씩\ntomcat 9.0.80\nspring-boot 2.7.18\norg.springframework:spring-web:5.3.20\nnpm:lodash@4.17.20\nrequests==2.25.0\n\n또는 gradle dependencies·mvn dependency:tree 출력, package-lock.json'}
		></textarea>
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<button class="btn btn-primary btn-sm" onclick={run} disabled={(!parsed.targets.length && !parsed.ids.length) || status === 'loading'}>
				{#if status === 'loading'}<span class="loading loading-spinner loading-xs"></span>{/if}검사
			</button>
			<span class="text-base-content/70 text-sm" aria-live="polite">
				{#if status === 'loading'}{progress || '시작하는 중'}
				{:else if parsed.targets.length || parsed.ids.length}
					{V.KIND_LABEL[parsed.kind] ? `${V.KIND_LABEL[parsed.kind]} 에서 ` : ''}{[parsed.targets.length ? `${parsed.targets.length}개` : '', parsed.ids.length ? `취약점 번호 ${parsed.ids.length}개` : ''].filter(Boolean).join(' · ')}
				{/if}
			</span>
		</div>
		{#if parsed.errors.length}
			<ul class="text-warning flex flex-col gap-0.5 text-sm" aria-label="읽지 못한 줄">
				{#each parsed.errors as e, i (i)}<li>{e.line ? `${e.line}째 줄 ` : ''}<code>{e.input}</code>: {e.error}</li>{/each}
			</ul>
		{/if}
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">적는 법 · 알아듣는 이름</summary>
			<div class="mt-2 flex flex-col gap-1.5">
				<p><strong>제품 이름 + 버전</strong>: <code>tomcat 9.0.80</code>, <code>톰캣 버전: 9.0.80</code>. 같은 코드를 담은 Maven 패키지들(Tomcat 이면 tomcat-embed-core·catalina·coyote …)과 서버 배포판 자료(Bitnami)를 함께 묻고, 같은 CVE 는 하나로 합칩니다.</p>
				<p>알아듣는 이름: {V.PRODUCTS.map((p) => p.label).join(', ')}</p>
				<p><strong>패키지</strong>: Maven <code>group:artifact:버전</code>, npm <code>이름@버전</code>, PyPI <code>이름==버전</code>, 그 밖에는 <code>go:모듈 버전</code>·<code>cargo:</code>·<code>nuget:</code>·<code>gem:</code>·<code>composer:</code> 를 앞에 붙입니다.</p>
				<p><strong>통째로</strong>: <code>gradle dependencies</code>·<code>mvn dependency:tree</code> 출력(모든 구성을 합쳐서, 실제 쓰는 버전), <code>pom.xml</code>·<code>build.gradle(.kts)</code>·<code>libs.versions.toml</code>(적힌 버전만: 부모 pom·BOM·플러그인이 정하는 버전은 모르므로 줄 번호와 함께 알림), <code>package-lock.json</code>·<code>yarn.lock</code>·<code>pnpm-lock.yaml</code>, <code>requirements.txt</code>(<code>==</code> 고정 버전), <code>go.mod</code>·<code>go.sum</code>, <code>Cargo.lock</code>, CycloneDX·SPDX JSON(SBOM), purl(<code>pkg:maven/…@버전</code>). 의존성 트리 분석·JAR 분석 화면의 「취약점 전체 검사」로도 넘어옵니다.</p>
				<p><strong>취약점 번호</strong>: <code>CVE-2021-44228</code>·<code>GHSA-…</code> 를 한 줄에 하나씩 넣으면 그 취약점의 설명·등급, 걸리는 패키지와 버전 범위·고쳐진 버전, 실제 공격 여부를 봅니다.</p>
				<p>고쳐진 버전은 OSV 자료의 범위로 계산하고, 「올리세요」 버전은 같은 계열(endoflife.date 의 9.0·18 같은 계열, 모르면 메이저)에서 모두 고쳐지는 가장 낮은 버전과 그 계열의 최신 버전입니다. 자료에 없는 취약점·배포판(RHEL·Ubuntu 패키지)의 백포트 수정은 모릅니다.</p>
			</div>
		</details>
	</div>
</section>

{#if status === 'error'}
	<div role="alert" class="alert alert-error alert-soft mb-4">
		<span>{error}</span>
		<button class="btn btn-sm" onclick={run}>다시 시도</button>
	</div>
{/if}

{#if status === 'ok' || (status === 'loading' && (reports.length || idReports.length))}
	<section class="panel {status === 'loading' ? 'opacity-50' : ''}" aria-labelledby="sum-h" aria-busy={status === 'loading'}>
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="sum-h" class="font-semibold">결과: {summaryTitle}</h2>
				<div class="ml-auto flex items-center gap-3">
					<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={onlyHigh} /> 높음 이상·실제 공격만</label>
					<CopyButton text={copyText} label="결과 복사" />
				</div>
			</div>
			{#each notes as n (n)}<div role="note" class="alert alert-warning alert-soft text-sm">{n}</div>{/each}
			{#if reports.length > 1}
				<div class="overflow-x-auto">
					<table class="table-sm table" id="vuln-summary">
						<thead><tr><th>대상</th><th>버전</th><th class="text-right">취약점</th><th>등급</th><th>올릴 버전</th></tr></thead>
						<tbody>
							{#each withVulns as r, i (i)}
								{@const c = V.counts(r.findings)}
								<tr>
									<td class="break-all"><a class="link link-hover" href="#t-{i}">{r.target.label}</a></td>
									<td class="font-mono">{r.target.version}</td>
									<td class="text-right tabular-nums">{r.findings.length}</td>
									<td class="whitespace-nowrap">
										{#if c.kev}<span class="badge badge-sm badge-error">공격 중 {c.kev}</span>{/if}
										{#if c.critical}<span class="badge badge-sm badge-error badge-soft">심각 {c.critical}</span>{/if}
										{#if c.high}<span class="badge badge-sm badge-warning badge-soft">높음 {c.high}</span>{/if}
										{#if c.medium + c.low + c.unknown}<span class="badge badge-sm badge-ghost">그 밖 {c.medium + c.low + c.unknown}</span>{/if}
									</td>
									<td class="font-mono whitespace-nowrap">{V.upgradeTo(r.advice)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if clean.length}
					<p class="text-base-content/70 text-sm">알려진 취약점 없음: {clean.map((r) => `${r.target.label} ${r.target.version}`).join(', ')}</p>
				{/if}
			{/if}
		</div>
	</section>

	{#each idReports as r, i (i)}
		<section class="panel" id="id-{i}" aria-labelledby="id-{i}-h">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="id-{i}-h" class="font-mono font-semibold">{r.cve ?? r.id}{r.cve && r.cve !== r.id ? ` (${r.id})` : ''}</h2>
					{#if r.found}
						<span class="badge badge-sm badge-soft {SEV_CLASS[r.severity]}">{V.SEVERITY_LABEL[r.severity]}{r.score != null ? ` ${r.score}` : ''}</span>
						{#if r.kev}<span class="badge badge-sm badge-error" title="CISA KEV 에 {r.kev.added} 추가">실제 공격 중{r.kev.ransomware ? ' · 랜섬웨어' : ''}</span>{/if}
						{#if r.epss}<span class="badge badge-sm badge-ghost" title="앞으로 30일 안에 악용될 확률 (FIRST EPSS)">EPSS {pct(r.epss.score)}</span>{/if}
						{#if r.published}<span class="text-base-content/60 text-xs">{r.published} 공개</span>{/if}
					{/if}
				</div>
				{#if !r.found}
					<p role="note" class="alert alert-warning alert-soft py-2 text-sm">OSV 에서 찾지 못했습니다. 번호가 맞는지, 아직 공개되지 않았거나 예약만 된 번호인지 확인하세요.</p>
				{:else}
					{#if r.summary}<p class="font-semibold">{r.summary}</p>{/if}
					{#if r.details}<p class="text-base-content/80 text-sm">{r.details}</p>{/if}
					{#if r.packages.length}
						<div class="overflow-x-auto">
							<table class="table-sm table">
								<thead><tr><th>생태계</th><th>패키지</th><th>걸리는 버전 → 고쳐진 버전</th></tr></thead>
								<tbody>
									{#each r.packages as p (p.ecosystem + p.name)}
										<tr>
											<td class="whitespace-nowrap">{p.ecosystem}</td>
											<td class="font-mono break-all">{p.name}</td>
											<td class="text-sm"><ul>{#each p.ranges as x (x.text)}<li>{x.text}{#if x.fixed} → <span class="font-mono">{x.fixed}</span>{/if}</li>{/each}</ul>{#if !p.ranges.length}<span class="text-base-content/60">범위 정보 없음</span>{/if}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{:else}
						<p class="text-base-content/70 text-sm">패키지 자료가 없습니다 (운영체제·장비·상용 제품의 취약점일 수 있습니다). 원문을 보세요.</p>
					{/if}
					<p class="text-base-content/60 text-xs">
						{#if r.cwe.length}{r.cwe.join(' · ')} · {/if}{#if r.related}배포판 공지 {r.related}개 · {/if}
						{#each r.refs as ref, k (ref.url)}{k ? ' · ' : ''}<a class="link" href={ref.url} target="_blank" rel="noopener noreferrer">{ref.label}</a>{/each}
					</p>
				{/if}
			</div>
		</section>
	{/each}

	{#each reports.length > 1 ? withVulns : reports as r, i (i)}
		{@const c = V.counts(r.findings)}
		{@const list = shown(r.findings)}
		<section class="panel" id="t-{i}" aria-labelledby="t-{i}-h">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-baseline gap-2">
					<h2 id="t-{i}-h" class="font-semibold break-all">{r.target.label} <span class="font-mono">{r.target.version}</span></h2>
					<span class="text-base-content/70 text-sm">취약점 {r.findings.length}건{#if r.findings.length}: 심각 {c.critical} · 높음 {c.high} · 보통 {c.medium} · 낮음 {c.low}{c.unknown ? ` · 등급 없음 ${c.unknown}` : ''}{/if}</span>
				</div>
				<ul class="flex flex-col gap-2">
					{#each r.advice.lines as l (l.text)}<li role={l.level === 'error' ? 'alert' : 'note'} class="alert alert-soft py-2 text-sm {LEVEL_CLASS[l.level]}">{l.text}</li>{/each}
				</ul>
				{#if list.length}
					<div class="overflow-x-auto">
						<table class="table-sm table">
							<thead><tr><th>취약점</th><th>등급</th><th>고쳐진 버전</th><th class="text-right" title="앞으로 30일 안에 악용될 확률 (FIRST EPSS)">EPSS</th><th>내용</th></tr></thead>
							<tbody>
								{#each list as f (f.key)}
									<tr>
										<td class="whitespace-nowrap">
											<a class="link link-hover font-mono" href={V.osvLink(f.ids[0])} target="_blank" rel="noopener noreferrer">{f.key}<ExternalLink class="ml-0.5 inline size-3 opacity-60" aria-hidden="true" /></a>
											{#if f.published}<div class="text-base-content/60 text-xs">{f.published}</div>{/if}
										</td>
										<td class="whitespace-nowrap">
											<span class="badge badge-sm badge-soft {SEV_CLASS[f.severity]}">{V.SEVERITY_LABEL[f.severity]}{f.score != null ? ` ${f.score}` : ''}</span>
											{#if f.kev}<div><span class="badge badge-sm badge-error mt-1" title="CISA KEV 에 {f.kev.added} 추가{f.kev.ransomware ? ' · 랜섬웨어에 쓰임' : ''}">실제 공격 중{f.kev.ransomware ? ' · 랜섬웨어' : ''}</span></div>{/if}
										</td>
										<td class="font-mono whitespace-nowrap">{f.fixed ?? '없음'}{#if f.otherLine}<div class="text-base-content/60 font-sans text-xs">다른 계열</div>{/if}</td>
										<td class="text-right tabular-nums">{f.epss ? pct(f.epss.score) : ''}</td>
										<td class="min-w-64 text-sm">{f.summary}<div class="text-base-content/60 text-xs">{f.sources.join(' · ')}</div></td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{:else if r.findings.length}
					<p class="text-base-content/70 text-sm">높음 이상이거나 실제 공격 중인 취약점은 없습니다.</p>
				{/if}
				{#if r.eol}
					<p class="text-base-content/60 text-xs">지원 종료: <a class="link" href={r.eol.page} target="_blank" rel="noopener noreferrer">endoflife.date</a></p>
				{/if}
			</div>
		</section>
	{/each}
{/if}
