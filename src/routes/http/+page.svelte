<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import * as H from '#lib/http.js';
	import { onMount } from 'svelte';
	import { onHandoff } from '#lib/handoff.js';
	import type { CorsMessage } from '#lib/corsdiag.js';
	import * as M from '#lib/mime.js';

	type Tab = 'status' | 'headers' | 'cors' | 'mime' | 'security';
	// 보안 헤더 탭은 누를 때 불러온다
	let secText = $state('');
	const SecurityHeaders = () => import('./SecurityHeaders.svelte');
	let tab = $state<Tab>('status');
	function setTab(t: Tab) {
		tab = t;
		const u = new URL(location.href);
		if (t === 'status') u.searchParams.delete('tab');
		else u.searchParams.set('tab', t);
		history.replaceState(history.state, '', u);
	}
	// CORS 오류 문구·curl 출력 읽기 (corsdiag.ts 는 curl -v 분석기를 함께 불러와서 CORS 탭에서만 읽는다)
	let CD = $state<typeof import('#lib/corsdiag.js') | null>(null);
	$effect(() => {
		if (tab === 'cors' && !CD) import('#lib/corsdiag.js').then((m) => (CD = m));
	});
	let pasteText = $state('');
	let pasteOpen = $state(false);
	let pasteMsgs = $state<CorsMessage[]>([]);
	let pasteNotes = $state<string[]>([]);
	async function applyPaste(text = pasteText) {
		const m = CD ?? (CD = await import('#lib/corsdiag.js'));
		const f = m.fillFromPaste(text);
		const p = f.patch;
		if (p.pageOrigin) pageOrigin = p.pageOrigin;
		if (p.url) url = p.url;
		if (p.method) method = p.method;
		if (p.headers !== undefined) reqHeaders = p.headers;
		if (p.credentials) credentials = p.credentials;
		if (p.preflightStatus) preflightStatus = p.preflightStatus;
		if (p.preflightHeaders !== undefined) preflightHeaders = p.preflightHeaders;
		if (p.responseHeaders !== undefined) responseHeaders = p.responseHeaders;
		if (p.sameHeaders !== undefined) sameHeaders = p.sameHeaders;
		pasteMsgs = f.messages;
		const filled = Object.keys(p).filter((k) => k !== 'sameHeaders');
		pasteNotes = [...(filled.length ? [] : ['채울 수 있는 값을 찾지 못했습니다. 콘솔의 빨간 CORS 오류 줄, curl -v 출력, 응답 헤더를 붙여 넣으세요.']), ...f.notes];
	}
	onMount(() => {
		const t = new URLSearchParams(location.search).get('tab');
		if (t === 'cors' || t === 'headers' || t === 'mime' || t === 'security') tab = t;
	});
	onHandoff('http', (h) => {
		if (h.target === 'security') {
			tab = 'security';
			// CSP 값만 붙여 넣었으면 헤더 이름을 붙여 준다
			secText = /^\s*[\w-]+\s*:/m.test(h.text) ? h.text : `Content-Security-Policy: ${h.text.trim()}`;
			return;
		}
		if (h.target === 'mime') {
			tab = 'mime';
			mq = h.text.trim().replace(/^content-type\s*:\s*/i, '');
			return;
		}
		tab = 'cors';
		pasteText = h.text;
		pasteOpen = true;
		applyPaste(h.text);
	});

	// ── MIME ──
	let mq = $state('');
	let mOnlyDiff = $state(false);
	const mRows = $derived(M.searchMime(mq).filter((r) => !mOnlyDiff || M.mimeNotes(r).length));
	const mCt = $derived(mq.includes('/') ? M.parseContentType(mq) : null);

	// ── 상태 코드 ──
	let sq = $state('');
	type Filter = 'all' | 'common' | '1' | '2' | '3' | '4' | '5' | 'proxy';
	let sf = $state<Filter>('all');
	let springV = $state<6 | 7>(6);
	const FILTERS: [Filter, string][] = [
		['all', '전체'],
		['common', '자주 쓰는 것'],
		['1', '1xx'],
		['2', '2xx'],
		['3', '3xx'],
		['4', '4xx'],
		['5', '5xx'],
		['proxy', 'nginx·Cloudflare·ALB']
	];
	let statusList = $derived.by(() => {
		let l = H.STATUS;
		if (sf === 'common') l = l.filter((s) => s.common);
		else if (sf === 'proxy') l = l.filter((s) => s.source);
		else if (sf !== 'all') l = l.filter((s) => String(s.code)[0] === sf && !s.source);
		return H.searchStatus(sq, l).toSorted((a, b) => a.code - b.code);
	});
	const tone = (c: number) => (c < 200 ? 'badge-ghost' : c < 300 ? 'badge-success' : c < 400 ? 'badge-info' : c < 500 ? 'badge-warning' : 'badge-error');

	// ── 헤더 ──
	let hq = $state('');
	let hc = $state<H.HeaderCat | 'all'>('all');
	let headerList = $derived(H.searchHeaders(hq, hc === 'all' ? H.HEADERS : H.HEADERS.filter((h) => h.cat === hc)));

	// ── CORS ──
	const PRESETS: { label: string; v: Partial<H.CorsInput> & { same?: boolean } }[] = [
		{
			label: 'JWT + JSON (정상)',
			v: {
				method: 'POST',
				headers: 'Content-Type: application/json\nAuthorization: Bearer eyJhbGciOi...',
				credentials: 'same-origin',
				preflightStatus: 200,
				preflightHeaders: 'Access-Control-Allow-Origin: http://localhost:3000\nAccess-Control-Allow-Methods: GET, POST, PUT, DELETE\nAccess-Control-Allow-Headers: Authorization, Content-Type\nAccess-Control-Max-Age: 3600\nVary: Origin',
				same: true
			}
		},
		{
			label: 'Spring Security가 OPTIONS를 401로',
			v: {
				method: 'PUT',
				headers: 'Content-Type: application/json\nAuthorization: Bearer eyJhbGciOi...',
				credentials: 'same-origin',
				preflightStatus: 401,
				preflightHeaders: 'WWW-Authenticate: Bearer\nVary: Origin',
				same: true
			}
		},
		{
			label: '쿠키 + Allow-Origin: *',
			v: {
				method: 'GET',
				headers: '',
				credentials: 'include',
				preflightStatus: 200,
				preflightHeaders: 'Access-Control-Allow-Origin: *',
				same: true
			}
		},
		{
			label: 'Spring + nginx 헤더 중복',
			v: {
				method: 'GET',
				headers: 'Authorization: Bearer eyJhbGciOi...',
				credentials: 'same-origin',
				preflightStatus: 200,
				preflightHeaders: 'Access-Control-Allow-Origin: http://localhost:3000\nAccess-Control-Allow-Origin: http://localhost:3000\nAccess-Control-Allow-Methods: GET, POST\nAccess-Control-Allow-Headers: Authorization',
				same: true
			}
		},
		{
			label: "method: 'patch'",
			v: {
				method: 'patch',
				headers: 'Content-Type: application/json',
				credentials: 'same-origin',
				preflightStatus: 200,
				preflightHeaders: 'Access-Control-Allow-Origin: *\nAccess-Control-Allow-Methods: GET, POST, PATCH, DELETE\nAccess-Control-Allow-Headers: Content-Type',
				same: true
			}
		}
	];
	let pageOrigin = $state('http://localhost:3000');
	let url = $state('https://api.example.com/users/1');
	let method = $state('PUT');
	let reqHeaders = $state('Content-Type: application/json\nAuthorization: Bearer eyJhbGciOi...');
	let credentials = $state<H.Credentials>('same-origin');
	let preflightStatus = $state(200);
	let preflightHeaders = $state('Access-Control-Allow-Origin: http://localhost:3000\nAccess-Control-Allow-Methods: GET, POST\nAccess-Control-Allow-Headers: *');
	let sameHeaders = $state(true);
	let responseHeaders = $state('Access-Control-Allow-Origin: http://localhost:3000');
	let readHeaders = $state('');
	let springStyle = $state<'security' | 'mvc' | 'nginx'>('security');

	function applyPreset(p: (typeof PRESETS)[number]) {
		const { same, ...v } = p.v;
		if (v.method !== undefined) method = v.method;
		if (v.headers !== undefined) reqHeaders = v.headers;
		if (v.credentials) credentials = v.credentials;
		if (v.preflightStatus) preflightStatus = v.preflightStatus;
		if (v.preflightHeaders !== undefined) preflightHeaders = v.preflightHeaders;
		if (same !== undefined) sameHeaders = same;
	}

	let input = $derived<H.CorsInput>({
		pageOrigin,
		url,
		method,
		headers: reqHeaders,
		credentials,
		preflightStatus: Number(preflightStatus) || 0,
		preflightHeaders,
		responseHeaders: sameHeaders ? preflightHeaders : responseHeaders,
		readHeaders
	});
	let result = $derived(H.checkCors(input));
	let spring = $derived(springStyle === 'nginx' ? (CD ? CD.nginxCors(input) : '') : H.springCors(input, springStyle));
	let curl = $derived(result.crossOrigin && result.preflight ? H.preflightCurl(input) : '');
	const mark = (ok: H.Step['ok']) => (ok === true ? '✓' : ok === false ? '✕' : ok === 'warn' ? '!' : '•');
	const markClass = (ok: H.Step['ok']) => (ok === true ? 'text-success' : ok === false ? 'text-error' : ok === 'warn' ? 'text-warning' : 'text-base-content/60');
	function addHeader(line: string) {
		const name = line.split(':')[0].toLowerCase();
		const lines = reqHeaders.split('\n').filter((l) => l.trim() && l.split(':')[0].trim().toLowerCase() !== name);
		reqHeaders = [...lines, line].join('\n');
	}
</script>

<h1 class="page-title">HTTP 상태 코드 · 헤더</h1>
<p class="page-lead">상태 코드와 헤더의 뜻, Spring 상수와 어떤 예외가 그 코드가 되는지 찾고, CORS 오류가 왜 나는지 단계별로 짚어 Spring·nginx 설정을 만들어 줍니다. <strong>보안 헤더</strong> 탭은 응답 헤더의 CSP·HSTS·쿠키 속성 등을 점검합니다. 브라우저 콘솔의 CORS 오류 문구나 curl 출력을 붙여 넣으면 값을 채워 줍니다. 판정은 Chromium 에서 32가지 응답으로 확인했습니다.</p>

<div role="tablist" class="tabs tabs-lift">
	{#each [['status', '상태 코드'], ['headers', '헤더'], ['cors', 'CORS 점검'], ['security', '보안 헤더'], ['mime', 'MIME 형식']] as [k, l] (k)}
		<button role="tab" aria-selected={tab === k} class="tab" class:tab-active={tab === k} onclick={() => setTab(k as Tab)}>{l}</button>
	{/each}
</div>

{#if tab === 'status'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<input id="status-q" type="search" class="input input-sm w-full sm:w-72" placeholder="404, 4xx, 충돌, csrf, MaxUploadSize…" aria-label="상태 코드 검색" bind:value={sq} />
				<div class="join" role="group" aria-label="Spring 버전">
					{#each [[6, 'Boot 3 · Spring 6'], [7, 'Boot 4 · Spring 7']] as [v, l] (v)}
						<button class="btn btn-sm join-item {springV === v ? 'btn-neutral' : ''}" aria-pressed={springV === v} onclick={() => (springV = v as 6 | 7)}>{l}</button>
					{/each}
				</div>
			</div>
			<div class="flex flex-wrap gap-1" role="group" aria-label="분류">
				{#each FILTERS as [k, l] (k)}
					<button class="btn btn-xs {sf === k ? 'btn-primary' : 'btn-ghost border-base-300'}" aria-pressed={sf === k} onclick={() => (sf = k)}>{l}</button>
				{/each}
			</div>
			<p class="text-base-content/70 text-xs" aria-live="polite">{statusList.length}개</p>
			<ul class="divide-base-300 divide-y" id="status-list">
				{#each statusList as s (s.code)}
					{@const ref = H.springRef(s, springV)}
					<li class="py-3" data-code={s.code}>
						<div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
							<span class="badge {tone(s.code)} {s.code < 200 ? '' : 'badge-soft'} font-mono font-semibold">{s.code}</span>
							<span class="font-semibold">{s.reason}</span>
							<span class="text-base-content/70 text-sm">{s.ko}</span>
							{#if s.source}<span class="badge badge-ghost badge-sm">{s.source}</span>{/if}
							{#if ref}
								<span class="ml-auto flex items-center gap-1">
									<code class="text-xs">{ref}</code>
									<CopyButton text={ref} />
								</span>
							{/if}
						</div>
						<p class="mt-1 text-sm">{s.desc}</p>
						{#if s.exceptions}
							<p class="text-base-content/70 mt-1 text-xs"><span class="font-semibold">이 코드가 되는 예외:</span> {s.exceptions.join(' · ')}</p>
						{/if}
						{#if s.tip}<p class="text-base-content/70 mt-1 text-xs">💡 {s.tip}</p>{/if}
					</li>
				{:else}
					<li class="text-base-content/70 py-6 text-center text-sm">맞는 상태 코드가 없습니다.</li>
				{/each}
			</ul>
		</div>
	</section>
{:else if tab === 'headers'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<input id="header-q" type="search" class="input input-sm w-full sm:w-72" placeholder="cache, 쿠키, 한글 파일명, x-forwarded…" aria-label="헤더 검색" bind:value={hq} />
			<div class="flex flex-wrap gap-1" role="group" aria-label="분류">
				{#each ['all', ...H.HEADER_CATS] as c (c)}
					<button class="btn btn-xs {hc === c ? 'btn-primary' : 'btn-ghost border-base-300'}" aria-pressed={hc === c} onclick={() => (hc = c as typeof hc)}>{c === 'all' ? '전체' : c}</button>
				{/each}
			</div>
			<ul class="divide-base-300 divide-y" id="header-list">
				{#each headerList as h (h.name)}
					<li class="py-3">
						<div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
							<span class="font-mono font-semibold">{h.name}</span>
							<span class="badge badge-ghost badge-sm">{h.dir}</span>
							<span class="badge badge-ghost badge-sm">{h.cat}</span>
							{#if h.spring}
								<span class="ml-auto flex max-w-full min-w-0 items-center gap-1"><code class="min-w-0 text-xs break-all">HttpHeaders.{h.spring}</code><CopyButton text={`HttpHeaders.${h.spring}`} /></span>
							{/if}
						</div>
						<p class="mt-1 text-sm">{h.desc}</p>
						{#if h.example}
							<div class="mt-1 flex items-center gap-2">
								<code class="bg-base-200 min-w-0 rounded px-2 py-0.5 text-xs break-all">{h.name}: {h.example}</code>
								<CopyButton text={`${h.name}: ${h.example}`} />
							</div>
						{/if}
						{#if h.tip}<p class="text-base-content/70 mt-1 text-xs">💡 {h.tip}</p>{/if}
					</li>
				{:else}
					<li class="text-base-content/70 py-6 text-center text-sm">맞는 헤더가 없습니다.</li>
				{/each}
			</ul>
		</div>
	</section>
{:else if tab === 'security'}
	{#await SecurityHeaders() then m}
		<m.default initial={secText} />
	{/await}
{:else if tab === 'mime'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-3">
				<input id="mime-q" type="search" class="input input-sm w-full sm:w-80" placeholder=".mjs, report.xlsx, text/html; charset=utf-8" aria-label="확장자·파일 이름·Content-Type" bind:value={mq} />
				<label class="flex items-center gap-1 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={mOnlyDiff} /> 서버마다 다르거나 빠진 것만</label>
				<span class="text-base-content/60 ml-auto text-xs">{mRows.length}개</span>
			</div>
			{#if mCt}
				<p class="text-sm" id="mime-ct">형식 <code>{mCt.type}</code>{#each Object.entries(mCt.params) as [k, v] (k)} · {k}=<code>{v}</code>{/each}</p>
				{#each mCt.notes as n (n)}<p class="text-warning text-sm">{n}</p>{/each}
			{/if}
			<div class="overflow-x-auto">
				<table class="table-xs table" id="mime-table">
					<thead><tr><th>확장자</th><th>표준</th><th>nginx</th><th>Spring Boot (Tomcat)</th><th>Spring MediaTypeFactory</th><th>설명 · 알림</th></tr></thead>
					<tbody>
						{#each mRows as r (r.ext)}
							{@const notes = M.mimeNotes(r)}
							<tr>
								<td class="font-mono font-semibold">.{r.ext}</td>
								<td class="font-mono text-xs break-all">{r.std}</td>
								{#each [r.nginx, r.tomcat, r.spring] as v, i (i)}
									<td class="font-mono text-xs break-all {!v ? 'text-warning' : v !== r.std ? 'text-base-content/70 italic' : ''}">{v ?? '없음'}</td>
								{/each}
								<td class="text-xs">{r.desc}{#each notes as n (n)}<p class="text-base-content/70 mt-0.5">{n}</p>{/each}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="text-base-content/70 text-xs">nginx 1.29 의 conf/mime.types, Tomcat 10.1 의 conf/web.xml, spring-web 6.2 의 mime.types 에서 그대로 뽑았습니다. 기울인 글씨는 표준과 다른 값, "없음"은 기본값(nginx default_type, Tomcat 은 형식 없이)으로 나갑니다.</p>
		</div>
	</section>
{:else}
	<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
		<section class="panel rounded-tl-none mb-0">
			<div class="card-body gap-3">
				<details class="rounded-box border-base-300 border" bind:open={pasteOpen}>
					<summary class="cursor-pointer px-3 py-2 text-sm font-medium">콘솔 오류 · curl 출력 붙여 넣어 채우기</summary>
					<div class="flex flex-col gap-2 px-3 pb-3">
						<textarea id="cors-paste" class="textarea textarea-sm h-28 w-full font-mono text-xs" bind:value={pasteText} spellcheck="false" aria-label="콘솔 오류나 curl 출력" placeholder="Access to fetch at '…' from origin '…' has been blocked by CORS policy: …&#10;또는 curl -v 출력, curl -i 응답, 개발자 도구의 응답 헤더"></textarea>
						<div class="flex items-center gap-2">
							<button class="btn btn-sm btn-primary" id="cors-paste-apply" onclick={() => applyPaste()} disabled={!pasteText.trim()}>읽고 채우기</button>
							<span class="text-base-content/60 text-xs">Chrome·Firefox·Safari 콘솔 문구, curl -v, curl 명령 + -i 응답</span>
						</div>
						{#each pasteNotes as n (n)}<p class="text-warning text-xs">{n}</p>{/each}
						{#each pasteMsgs as m (m.line)}
							<div class="alert alert-error alert-soft block text-sm" role="note">
								<div class="font-semibold">{m.title} <span class="badge badge-ghost badge-sm font-normal">{m.browser}</span></div>
								<p class="mt-1">{m.detail}</p>
								{#if m.fixes.length}<ul class="mt-1 list-disc pl-5">{#each m.fixes as f (f)}<li>{f}</li>{/each}</ul>{/if}
							</div>
						{/each}
					</div>
				</details>
				<div class="flex flex-wrap items-center gap-1">
					<span class="text-base-content/70 mr-1 text-xs">예시</span>
					{#each PRESETS as p (p.label)}
						<button class="btn btn-xs btn-ghost border-base-300" onclick={() => applyPreset(p)}>{p.label}</button>
					{/each}
				</div>
				<h2 class="section-title mb-0">브라우저가 보내는 요청</h2>
				<div class="grid gap-2 sm:grid-cols-2">
					<label class="text-sm">
						페이지 출처 (프론트엔드)
						<input id="cors-origin" class="input input-sm mt-1 w-full font-mono" bind:value={pageOrigin} />
					</label>
					<label class="text-sm">
						요청 URL (API)
						<input id="cors-url" class="input input-sm mt-1 w-full font-mono" bind:value={url} />
					</label>
					<label class="text-sm">
						메서드
						<input id="cors-method" class="input input-sm mt-1 w-full font-mono" list="methods" bind:value={method} />
						<datalist id="methods">{#each ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as m (m)}<option value={m}></option>{/each}</datalist>
					</label>
					<label class="text-sm">
						credentials (쿠키·인증 정보)
						<select id="cors-cred" class="select select-sm mt-1 w-full" bind:value={credentials}>
							<option value="same-origin">same-origin (fetch 기본, 다른 출처엔 쿠키 안 보냄)</option>
							<option value="include">include (axios withCredentials: true)</option>
							<option value="omit">omit</option>
						</select>
					</label>
				</div>
				<label class="text-sm">
					요청 헤더 (코드에서 직접 넣는 것)
					<textarea id="cors-headers" class="textarea textarea-sm mt-1 h-20 w-full font-mono" bind:value={reqHeaders}></textarea>
				</label>
				<div class="flex flex-wrap gap-1">
					<button class="btn btn-xs btn-ghost border-base-300" onclick={() => addHeader('Content-Type: application/json')}>+ JSON 본문</button>
					<button class="btn btn-xs btn-ghost border-base-300" onclick={() => addHeader('Authorization: Bearer eyJhbGciOi...')}>+ Bearer 토큰</button>
					<button class="btn btn-xs btn-ghost border-base-300" onclick={() => addHeader('X-Request-Id: 1')}>+ 커스텀 헤더</button>
				</div>

				<h2 class="section-title mt-2 mb-0">서버 응답 헤더</h2>
				<p class="text-base-content/70 -mt-2 text-xs">개발자 도구 Network 탭이나 <code>curl -i</code> 결과를 그대로 붙여 넣어도 됩니다.</p>
				<label class="text-sm">
					사전 요청(OPTIONS) 응답 상태
					<input id="cors-status" type="number" class="input input-sm mt-1 ml-2 w-24 font-mono" bind:value={preflightStatus} />
				</label>
				<textarea id="cors-preflight" aria-label="사전 요청 응답 헤더" class="textarea textarea-sm h-28 w-full font-mono" bind:value={preflightHeaders}></textarea>
				<label class="flex items-center gap-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={sameHeaders} /> 실제 응답에도 같은 CORS 헤더가 붙음</label>
				{#if !sameHeaders}
					<textarea id="cors-response" aria-label="실제 응답 헤더" class="textarea textarea-sm h-20 w-full font-mono" bind:value={responseHeaders}></textarea>
				{/if}
				<label class="text-sm">
					JS에서 읽을 응답 헤더 <span class="text-base-content/70">(선택, 쉼표로 구분)</span>
					<input id="cors-read" class="input input-sm mt-1 w-full font-mono" placeholder="Location, X-Total-Count, Content-Disposition" bind:value={readHeaders} />
				</label>
			</div>
		</section>

		<div class="space-y-4">
			<section class="panel mb-0" aria-live="polite">
				<div class="card-body gap-3" id="cors-result">
					{#if result.error}
						<div role="alert" class="alert alert-error alert-soft text-sm">{result.error}</div>
					{:else}
						<div role="status" class="alert {result.allowed ? (result.steps.some((s) => s.ok === 'warn') ? 'alert-warning' : 'alert-success') : 'alert-error'} alert-soft" id="cors-verdict">
							<span class="font-semibold">{!result.crossOrigin ? '같은 출처 — CORS 없음' : result.allowed ? '허용됨: 응답을 읽을 수 있습니다' : '차단됨: CORS 오류'}</span>
						</div>
						{#if result.crossOrigin}
							<p class="text-sm">
								{#if result.preflight}
									<span class="font-semibold">사전 요청(OPTIONS)이 먼저 갑니다.</span> 이유: {result.preflightReasons.join(', ')}
								{:else}
									단순 요청이라 사전 요청 없이 바로 보냅니다.
								{/if}
							</p>
							{#if result.ignored.length}
								<p class="text-warning text-xs">{result.ignored.join(', ')} 은(는) 브라우저가 정하는 헤더라 코드에서 넣어도 무시됩니다.</p>
							{/if}
							<ol class="space-y-2" id="cors-steps">
								{#each result.steps as s, i (i)}
									<li class="flex gap-2 text-sm">
										<span class="w-4 shrink-0 text-center font-bold {markClass(s.ok)}" aria-hidden="true">{mark(s.ok)}</span>
										<span class="sr-only">{s.ok === true ? '통과' : s.ok === false ? '실패' : s.ok === 'warn' ? '주의' : '정보'}:</span>
										<div class="min-w-0">
											<p class={s.ok === false ? 'text-error font-semibold' : ''}>{s.title}</p>
											{#if s.detail}<p class="text-base-content/70 text-xs whitespace-pre-wrap">{s.detail}</p>{/if}
											{#if s.fix}<p class="mt-0.5 text-xs"><span class="font-semibold">고치기:</span> <code class="break-all">{s.fix}</code></p>{/if}
										</div>
									</li>
								{/each}
							</ol>
							{#if result.readable.length}
								<table class="table table-sm" id="cors-readable">
									<thead><tr><th>응답 헤더</th><th>JS에서 읽기</th></tr></thead>
									<tbody>
										{#each result.readable as r (r.name)}
											<tr><td class="font-mono">{r.name}</td><td class={r.ok ? 'text-success' : 'text-error'}>{r.ok ? '가능' : '불가'} <span class="text-base-content/70 text-xs">— {r.why}</span></td></tr>
										{/each}
									</tbody>
								</table>
							{/if}
						{/if}
					{/if}
				</div>
			</section>

			{#if result.crossOrigin && !result.error}
				<section class="panel mb-0">
					<div class="card-body gap-2">
						<div class="flex flex-wrap items-center gap-2">
							<h2 class="text-sm font-semibold">{springStyle === 'nginx' ? 'nginx 설정' : 'Spring 설정'}</h2>
							<div class="join" role="group" aria-label="설정 방식">
								<button class="btn btn-xs join-item {springStyle === 'security' ? 'btn-neutral' : ''}" aria-pressed={springStyle === 'security'} onclick={() => (springStyle = 'security')}>Spring Security</button>
								<button class="btn btn-xs join-item {springStyle === 'mvc' ? 'btn-neutral' : ''}" aria-pressed={springStyle === 'mvc'} onclick={() => (springStyle = 'mvc')}>WebMvcConfigurer</button>
								<button class="btn btn-xs join-item {springStyle === 'nginx' ? 'btn-neutral' : ''}" aria-pressed={springStyle === 'nginx'} onclick={() => (springStyle = 'nginx')}>nginx</button>
							</div>
							<span class="ml-auto"><CopyButton text={spring} /></span>
						</div>
						<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
						<pre class="output overflow-x-auto break-normal! whitespace-pre! max-h-80 overflow-auto text-xs" id="cors-spring" tabindex="0" aria-label="{springStyle === 'nginx' ? 'nginx' : 'Spring'} 설정 코드">{spring}</pre>
						<p class="text-base-content/70 text-xs">
							{springStyle === 'security'
								? 'Spring Security를 쓰면 이 방식이어야 합니다. WebMvcConfigurer만 설정하면 사전 요청이 인증 필터에서 먼저 401·403으로 막힙니다.'
								: springStyle === 'mvc'
									? 'Spring Security가 없는 프로젝트용입니다.'
									: 'nginx 1.31 과 Chromium 에서 확인한 형태입니다. 사전 요청은 nginx 가 204 로 바로 답하고, always 로 오류 응답에도 붙이며, 앱이 붙인 CORS 헤더는 숨겨 중복을 막습니다. 출처가 여럿이면 map 에 줄을 더하세요.'}
							nginx나 API Gateway에서도 CORS 헤더를 붙이고 있다면 한 곳만 남기세요.
						</p>
						{#if curl}
							<div class="mt-2 flex items-center gap-2">
								<h2 class="text-sm font-semibold">사전 요청 재현</h2>
								<span class="ml-auto"><CopyButton text={curl} /></span>
							</div>
							<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
							<pre class="output overflow-x-auto break-normal! whitespace-pre! text-xs" id="cors-curl" tabindex="0" aria-label="사전 요청 curl">{curl}</pre>
						{/if}
					</div>
				</section>
			{/if}
		</div>
	</div>
{/if}
