<script lang="ts">
	import { onMount } from 'svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as V from '#lib/vuln.js';
	import type { Report, Finding, Severity, IdReport, Comparison } from '#lib/vuln.js';
	import { OS_COMMANDS } from '#lib/vuln-os.js';
	import * as X from '#lib/vuln-export.js';
	import { saveFile } from '#lib/download.js';
	import ExternalLink from '@lucide/svelte/icons/external-link';

	let text = $state('');
	let status = $state<'idle' | 'loading' | 'ok' | 'error'>('idle');
	let progress = $state('');
	let error = $state('');
	let reports = $state<Report[]>([]);
	let idReports = $state<IdReport[]>([]);
	let notes = $state<string[]>([]);
	let onlyHigh = $state(false);
	let onlyFixed = $state(false);
	// 올리기 전후 비교: 지금(text)과 올린 뒤(after)
	let compare = $state(false);
	let after = $state('');
	let comparison = $state<Comparison | null>(null);
	let req = 0;

	const parsed = $derived(V.parseInput(text));
	const parsedAfter = $derived(compare ? V.parseInput(after) : null);
	const comparing = $derived(!!parsedAfter?.targets.length && !!parsed.targets.length);
	// 배포판 자체(Debian 12 등)·계열만 적은 것(node 16)은 지원 종료만: 결과 위에 따로. 취약점은 없어도 지원이 끝났거나 곧 끝나는 것도 여기서 보인다
	const eolOnly = (r: V.Report) => !!r.target.os || !!r.target.series;
	const osReports = $derived(reports.filter((r) => eolOnly(r) || (!V.total(r) && r.advice.lines.some((l) => l.level === 'error' || l.level === 'warning'))));
	const pkgReports = $derived(reports.filter((r) => !eolOnly(r)));
	const withVulns = $derived(pkgReports.filter((r) => V.total(r)));
	const clean = $derived(pkgReports.filter((r) => !V.total(r) && !osReports.includes(r)));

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
			const pair = comparing ? await V.checkPair(fetch, targets, parsedAfter!.targets, { onProgress }) : null;
			const r = pair ? { reports: pair.after, notes: pair.notes } : targets.length ? await V.check(fetch, targets, { onProgress }) : { reports: [], notes: [] };
			if (id !== req) return;
			comparison = pair ? V.compareReports(pair.before, pair.after) : null;
			idReports = looked.reports;
			// 위험한 것부터: 실제 공격 중 → 심각·높음 수 → 건수
			const risk = (x: Report) => {
				const c = V.counts(x.findings);
				return c.kev * 1e6 + c.critical * 1e4 + c.high * 1e2 + Math.min(V.total(x), 99);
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
	const shown = (list: Finding[]) => list.filter((f) => (!onlyHigh || f.kev || f.severity === 'critical' || f.severity === 'high') && (!onlyFixed || f.fixed));
	// 내려받기: 화면의 거르기와 상관없이 받은 결과 전부
	function saveCsv() {
		saveFile(X.reportCsv(reports), X.exportName('vuln', X.today(), 'csv'), 'text/csv;charset=utf-8');
	}
	async function saveXlsx() {
		saveFile((await X.reportXlsx(reports, { comparison })) as Uint8Array<ArrayBuffer>, X.exportName('vuln', X.today(), 'xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
	}
	function saveMd() {
		saveFile(X.reportMarkdown(reports, { date: X.today(), notes, comparison, ids: idReports }), X.exportName('vuln', X.today(), 'md'), 'text/markdown;charset=utf-8');
	}
	const copyText = $derived((comparison ? V.compareText(comparison) + '\n' : '') + (idReports.length ? V.idText(idReports) + '\n' : '') + (reports.length ? V.reportText(reports) : ''));
	const summaryTitle = $derived(
		[idReports.length ? `취약점 번호 ${idReports.length}개` : '', pkgReports.length ? `${comparison ? '올린 뒤 ' : ''}${pkgReports.length}개 중 ${withVulns.length}개에 취약점` : ''].filter(Boolean).join(' · ')
	);
	const pct = (x: number) => (x >= 0.1 ? `${Math.round(x * 100)}%` : `${(x * 100).toFixed(1)}%`);

	// 의존성 분석·홈 화면에서 넘겨받기. 의존성 분석의 「취약점 검사」는 바로 검사한다
	onHandoff('vuln', (h) => {
		text = h.text;
		if (h.target === 'run') run();
	});
	// 실제 공격 취약점(KEV) 화면의 링크: /vuln?q=CVE-… 는 바로 찾아본다
	onMount(() => {
		const q = new URLSearchParams(location.search).get('q');
		if (q && !text) {
			text = q;
			run();
		}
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
				<label class="flex cursor-pointer items-center gap-1.5 text-sm"><input type="checkbox" class="toggle toggle-xs" bind:checked={compare} /> 올리기 전후 비교</label>
				<button class="btn btn-xs btn-soft" onclick={() => (compare ? ((text = V.COMPARE_SAMPLE[0]), (after = V.COMPARE_SAMPLE[1])) : (text = V.SAMPLE))}>예시</button>
				<label class="btn btn-xs btn-ghost border-base-300">파일 열기<input type="file" class="hidden" accept=".txt,.log,.json,text/*,application/json" onchange={onFile} /></label>
			</div>
		</div>
		<div class="grid gap-3 {compare ? 'md:grid-cols-2' : ''}">
			<label class="flex flex-col gap-1">
				{#if compare}<span class="text-sm font-semibold">지금</span>{/if}
				<textarea
					id="vuln-in"
					wrap="off"
					class="textarea h-40 w-full font-mono text-sm"
					bind:value={text}
					spellcheck="false"
					aria-label="검사할 제품·라이브러리와 버전"
					placeholder={'한 줄에 하나씩\ntomcat 9.0.80\nspring-boot 2.7.18\norg.springframework:spring-web:5.3.20\nnpm:lodash@4.17.20\nCVE-2021-44228\n\n또는 의존성 트리, pom.xml·build.gradle, lock 파일, SBOM,\n/etc/os-release + 설치 패키지 목록(dpkg·apk·rpm)'}
				></textarea>
			</label>
			{#if compare}
				<label class="flex flex-col gap-1">
					<span class="text-sm font-semibold">올린 뒤</span>
					<textarea wrap="off" class="textarea h-40 w-full font-mono text-sm" bind:value={after} spellcheck="false" aria-label="올린 뒤 제품·라이브러리와 버전" placeholder={'같은 형식으로 올린 뒤의 목록\ntomcat 9.0.113\nnpm:lodash@4.17.21'}></textarea>
				</label>
			{/if}
		</div>
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<button class="btn btn-primary btn-sm" onclick={run} disabled={(!parsed.targets.length && !parsed.ids.length) || status === 'loading'}>
				{#if status === 'loading'}<span class="loading loading-spinner loading-xs"></span>{/if}검사
			</button>
			<span class="text-base-content/70 text-sm" aria-live="polite" id="vuln-status">
				{#if status === 'loading'}{progress || '시작하는 중'}
				{:else if parsed.targets.length || parsed.ids.length}
					{parsed.os ? `${parsed.os.label} 패키지 ${parsed.targets.length - 1}개` : `${V.KIND_LABEL[parsed.kind] ? `${V.KIND_LABEL[parsed.kind]} 에서 ` : ''}${[parsed.targets.length ? `${parsed.targets.length}개` : '', parsed.ids.length ? `취약점 번호 ${parsed.ids.length}개` : ''].filter(Boolean).join(' · ')}`}{#if comparing}{` → 올린 뒤 ${parsedAfter!.targets.length}개 비교`}{/if}
				{/if}
			</span>
		</div>
		{#each parsed.notes ?? [] as n (n)}<p role="note" class="alert alert-info alert-soft vuln-parse-note py-2 text-sm">{n}</p>{/each}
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
				<p><strong>통째로</strong>: <code>gradle dependencies</code>·<code>mvn dependency:tree</code> 출력(모든 구성을 합쳐서, 실제 쓰는 버전), <code>pom.xml</code>·<code>build.gradle(.kts)</code>·<code>libs.versions.toml</code>(적힌 버전만: 부모 pom·BOM·플러그인이 정하는 버전은 모르므로 줄 번호와 함께 알림), <code>package-lock.json</code>·<code>yarn.lock</code>·<code>pnpm-lock.yaml</code>, <code>requirements.txt</code>(<code>==</code> 고정 버전)·<code>poetry.lock</code>·<code>uv.lock</code>·<code>Pipfile.lock</code>, <code>composer.lock</code>, <code>Gemfile.lock</code>, NuGet <code>packages.lock.json</code>, <code>go.mod</code>·<code>go.sum</code>, <code>Cargo.lock</code>, CycloneDX·SPDX JSON(SBOM), purl(<code>pkg:maven/…@버전</code>). 의존성 트리 분석·JAR 분석 화면의 「취약점 전체 검사」로도 넘어옵니다.</p>
				<p><strong>운영체제 패키지</strong>: 서버·컨테이너에서 아래 명령의 출력을 통째로 넣으면 배포판 보안 공지(Debian·Ubuntu·Alpine·Rocky·AlmaLinux, RHEL·CentOS Stream 8~10 은 AlmaLinux 자료로)로 설치된 패키지를 보고, 배포판 판의 지원 종료도 알려 줍니다. 버전은 배포판 규칙(dpkg·rpm·apk)으로 비교합니다.</p>
				<ul class="ml-4 list-disc">
					<li>Debian·Ubuntu: <code>{OS_COMMANDS.dpkg}</code> (소스 패키지 이름. <code>dpkg -l</code> 도 읽지만 바이너리 이름이라 일부를 못 찾음)</li>
					<li>Alpine: <code>{OS_COMMANDS.apk}</code></li>
					<li>Rocky·Alma·RHEL: <code>{OS_COMMANDS.rpm}</code> (epoch 포함. <code>rpm -qa</code> 도 읽음)</li>
				</ul>
				<p><strong>올리기 전후 비교</strong>: 「올리기 전후 비교」를 켜고 지금과 올린 뒤의 목록(어떤 형식이든)을 넣으면 대상별로 해결되는 것·새로 생기는 것·그대로 남는 것을 나눠 보여 줍니다.</p>
				<p><strong>내보내기</strong>: 결과를 「엑셀 저장」(요약·취약점·전후 비교 시트, 버전·날짜를 글 그대로), 「CSV 저장」(취약점 한 건에 한 줄, 스크립트·시트용), 「Markdown 저장」(이슈·위키·보고서용 표)으로 받습니다. 화면의 거르기와 상관없이 받은 결과를 모두 담습니다. CSV 를 엑셀로 열면 <code>2.10</code> 같은 버전이 숫자 2.1 로 바뀌므로 엑셀에서는 엑셀 저장을 쓰세요.</p>
				<p><strong>취약점 번호</strong>: <code>CVE-2021-44228</code>·<code>GHSA-…</code> 를 한 줄에 하나씩 넣으면 그 취약점의 설명·등급, 걸리는 패키지와 버전 범위·고쳐진 버전, 실제 공격 여부를 봅니다.</p>
				<p>고쳐진 버전은 OSV 자료의 범위로 계산하고, 「올리세요」 버전은 같은 계열(endoflife.date 의 9.0·18 같은 계열, 모르면 메이저)에서 모두 고쳐지는 가장 낮은 버전과 그 계열의 최신 버전입니다. 자료에 없는 취약점은 모르고, 제품 이름(tomcat 9.0.80)으로 넣으면 배포판이 따로 고친(백포트) 것은 모르므로 배포판 패키지는 패키지 목록으로 넣으세요.</p>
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
					<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={onlyFixed} /> 고친 버전 있는 것만</label>
					<CopyButton text={copyText} label="결과 복사" />
					{#if reports.length || idReports.length}
						<div class="join">
							{#if reports.length}
								<button class="btn btn-xs btn-ghost border-base-300 join-item" onclick={saveXlsx} title="요약·취약점·전후 비교 시트. 버전·날짜를 글 그대로">엑셀 저장</button>
								<button class="btn btn-xs btn-ghost border-base-300 join-item" onclick={saveCsv} title="취약점 한 건에 한 줄 (스크립트·시트용. 엑셀은 2.10 같은 버전을 숫자로 바꿔 열므로 엑셀 저장을 쓰세요)">CSV 저장</button>
							{/if}
							<button class="btn btn-xs btn-ghost border-base-300 join-item" onclick={saveMd} title="이슈·위키·보고서에 붙일 Markdown">Markdown 저장</button>
						</div>
					{/if}
				</div>
			</div>
			{#each notes as n (n)}<div role="note" class="alert alert-warning alert-soft text-sm">{n}</div>{/each}
			{#each osReports as osReport, i (i)}
				<div class="flex flex-col gap-2" aria-label="배포판">
					<p class="text-sm"><strong>{osReport.target.os ? osReport.target.product?.label : `${osReport.target.label} ${osReport.target.version}`}</strong>{#if osReport.eol}: <a class="link" href={osReport.eol.page} target="_blank" rel="noopener noreferrer">endoflife.date</a>{/if}</p>
					{#each osReport.advice.lines as l (l.text)}<p role={l.level === 'error' ? 'alert' : 'note'} class="alert alert-soft py-2 text-sm {LEVEL_CLASS[l.level]}">{l.text}</p>{/each}
				</div>
			{/each}
			{#if comparison}
				{const cmp = $derived(comparison)}
				<div class="flex flex-col gap-2" id="vuln-compare">
					<h3 class="font-semibold">올리기 전후: 해결 {cmp.resolved} · 새로 생김 {cmp.added} · 남음 {cmp.kept}</h3>
					{#if cmp.rows.length}
						<div class="overflow-x-auto">
							<table class="table-sm table">
								<thead><tr><th>대상</th><th>지금 → 올린 뒤</th><th class="text-right">해결</th><th class="text-right">새로</th><th class="text-right">남음</th><th>새로 생기는 것·남는 높음 이상</th></tr></thead>
								<tbody>
									{#each cmp.rows as row (row.label)}
										{const worry = $derived([...row.added.map((f) => ({ f, tag: '새로' })), ...row.kept.filter((f) => f.kev || f.severity === 'critical' || f.severity === 'high').map((f) => ({ f, tag: '남음' }))])}
										<tr>
											<td class="break-all">{row.label}</td>
											<td class="font-mono whitespace-nowrap">{row.from ?? '(없음)'} → {row.to ?? '(뺌)'}</td>
											<td class="text-right tabular-nums">{row.resolved.length}</td>
											<td class="text-right tabular-nums {row.added.length ? 'text-error font-semibold' : ''}">{row.added.length}</td>
											<td class="text-right tabular-nums">{row.kept.length}</td>
											<td class="text-sm">
												{#each worry as w (w.tag + w.f.key)}<div><span class="badge badge-xs {w.tag === '새로' ? 'badge-error' : 'badge-ghost'}">{w.tag}</span> <a class="link link-hover font-mono" href={V.osvLink(w.f.ids[0])} target="_blank" rel="noopener noreferrer">{w.f.key}</a> <span class="badge badge-xs badge-soft {SEV_CLASS[w.f.severity]}">{V.SEVERITY_LABEL[w.f.severity]}</span>{#if w.f.kev} <span class="badge badge-xs badge-error">실제 공격 중</span>{/if}</div>{/each}
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{:else}
						<p class="text-base-content/70 text-sm">두 목록에서 달라진 것이 없습니다.</p>
					{/if}
					<p class="text-base-content/60 text-xs">아래는 올린 뒤의 결과입니다.</p>
				</div>
			{/if}
			{#if pkgReports.length > 1}
				<div class="overflow-x-auto">
					<table class="table-sm table" id="vuln-summary">
						<thead><tr><th>대상</th><th>버전</th><th class="text-right">취약점</th><th>등급</th><th>올릴 버전</th></tr></thead>
						<tbody>
							{#each withVulns as r, i (i)}
								{const c = $derived(V.counts(r.findings))}
								<tr>
									<td class="break-all"><a class="link link-hover" href="#t-{i}">{r.target.label}</a></td>
									<td class="font-mono">{r.target.version}</td>
									<td class="text-right tabular-nums">{V.total(r)}</td>
									<td class="whitespace-nowrap">
										{#if c.kev}<span class="badge badge-sm badge-error">공격 중 {c.kev}</span>{/if}
										{#if c.critical}<span class="badge badge-sm badge-error badge-soft">심각 {c.critical}</span>{/if}
										{#if c.high}<span class="badge badge-sm badge-warning badge-soft">높음 {c.high}</span>{/if}
										{#if c.medium + c.low + c.unknown}<span class="badge badge-sm badge-ghost">그 밖 {c.medium + c.low + c.unknown}</span>{/if}
										{#if r.skipped}<span class="badge badge-sm badge-ghost" title="취약점이 너무 많아 상세를 받지 않았습니다">상세 생략</span>{/if}
									</td>
									<td class="font-mono whitespace-nowrap">{V.upgradeTo(r.advice)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if clean.length}
					<p class="text-base-content/70 text-sm">알려진 취약점 없음 {clean.length}개: {clean.slice(0, 30).map((r) => `${r.target.label} ${r.target.version}`).join(', ')}{clean.length > 30 ? ` 외 ${clean.length - 30}개` : ''}</p>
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

	{#each pkgReports.length > 1 ? withVulns : pkgReports as r, i (i)}
		{const c = $derived(V.counts(r.findings))}
		{const list = $derived(shown(r.findings))}
		<section class="panel" id="t-{i}" aria-labelledby="t-{i}-h">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-baseline gap-2">
					<h2 id="t-{i}-h" class="font-semibold break-all">{r.target.label} <span class="font-mono">{r.target.version}</span></h2>
					<span class="text-base-content/70 text-sm">취약점 {V.total(r)}건{#if r.skipped} (상세는 실제 공격 중인 {r.findings.length}건만){:else if r.findings.length}: 심각 {c.critical} · 높음 {c.high} · 보통 {c.medium} · 낮음 {c.low}{c.unknown ? ` · 등급 없음 ${c.unknown}` : ''}{/if}</span>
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
					<p class="text-base-content/70 text-sm">고른 조건({[onlyHigh ? '높음 이상·실제 공격' : '', onlyFixed ? '고친 버전 있음' : ''].filter(Boolean).join(', ')})에 맞는 취약점은 없습니다.</p>
				{/if}
				{#if r.eol}
					<p class="text-base-content/60 text-xs">지원 종료: <a class="link" href={r.eol.page} target="_blank" rel="noopener noreferrer">endoflife.date</a></p>
				{/if}
			</div>
		</section>
	{/each}
{/if}
