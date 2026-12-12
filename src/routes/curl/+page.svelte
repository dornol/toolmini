<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as C from '#lib/curl.js';
	import { isCurlVerbose } from '#lib/curlv.js';
	import { onMount } from 'svelte';
	import Verbose from './Verbose.svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';

	let tab = $state<'convert' | 'verbose'>('convert');
	let vtext = $state('');
	onMount(() => {
		if (location.hash === '#verbose') tab = 'verbose';
		// API 요청 모음에서 "변환 도구에서 열기"
		const inc = sessionStorage.getItem('curl-incoming');
		if (inc) {
			sessionStorage.removeItem('curl-incoming');
			input = inc;
			tab = 'convert';
		}
	});
	function saveToRequests() {
		sessionStorage.setItem('requests-incoming', parsed?.ok ? C.toCurl(parsed.req) : input);
		goto(resolve('/requests'));
	}
	function setTab(t: 'convert' | 'verbose') {
		tab = t;
		history.replaceState(null, '', t === 'verbose' ? '#verbose' : location.pathname + location.search);
	}

	const SAMPLE = `curl 'https://api.example.com/v1/orders?status=paid' \\
  -H 'accept: application/json' \\
  -H 'authorization: Bearer eyJhbGciOiJIUzI1NiJ9.e30.x' \\
  -H 'content-type: application/json' \\
  -b 'SESSION=abc123' \\
  --data-raw $'{"item":"키보드","qty":2,"note":"it\\'s a gift"}' \\
  --compressed`;

	let input = $state(SAMPLE);
	let target = $state<C.Target>('fetch');
	let jsonObject = $state(true);

	const KIND_LABEL: Record<C.InputKind, string> = { curl: 'curl', fetch: 'fetch (크롬 Copy as fetch)', http: 'HTTP 요청 원문' };

	let looksVerbose = $derived(isCurlVerbose(input));
	let parsed = $derived.by(() => {
		if (!input.trim() || looksVerbose) return null;
		try {
			return { ok: true as const, ...C.parseAny(input) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});
	let code = $derived(parsed?.ok ? C.generate(parsed.req, target, { jsonObject }) : '');
	let bodyPreview = $derived.by(() => {
		if (!parsed?.ok || !parsed.req.body) return '';
		const b = parsed.req.body;
		if (b.kind === 'multipart') return b.parts.map((p) => `${p.name} = ${p.file ? '파일 ' + p.value : p.value}${p.type ? ` (${p.type})` : ''}`).join('\n');
		if (b.file) return `파일 ${b.file}`;
		return b.text;
	});

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('curl', (h) => {
		if (h.target === 'verbose') { vtext = h.text; setTab('verbose'); } else { input = h.text; setTab('convert'); }
	});
</script>

<h1 class="page-title">curl 변환 · -v 분석</h1>
<p class="page-lead">
	curl 명령을 fetch·Java HttpClient·Spring RestClient·Python requests 코드로 바꿉니다. 크롬 개발자 도구의 "Copy as cURL (bash/cmd)", "Copy as fetch", HTTP 요청 원문도 읽고,
	거꾸로 curl로도 만듭니다. <code>curl -v</code> 출력을 붙여 넣으면 리다이렉트마다 요청·응답을 이어 그리고 어디서 왜 막혔는지 짚습니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" class="tab" class:tab-active={tab === 'convert'} aria-selected={tab === 'convert'} onclick={() => setTab('convert')}>명령 변환</button>
	<button role="tab" class="tab" class:tab-active={tab === 'verbose'} aria-selected={tab === 'verbose'} onclick={() => setTab('verbose')}>curl -v 출력 분석</button>
</div>

{#if tab === 'verbose'}
	<Verbose bind:text={vtext} />
{:else}
{#if looksVerbose}
	<div role="alert" class="alert alert-info alert-soft mb-3 text-sm">
		curl -v 출력으로 보입니다. <button class="link" onclick={() => { vtext = input; setTab('verbose'); }}>curl -v 출력 분석 탭에서 보기</button>
	</div>
{/if}
<div class="grid gap-4 xl:grid-cols-2">
	<section class="panel mb-0">
		<div class="card-body">
			<div class="flex flex-wrap items-center gap-2">
				<h2 class="font-semibold">입력</h2>
				{#if parsed?.ok}<span class="badge badge-soft badge-primary" id="in-kind">{KIND_LABEL[parsed.kind]}</span>{/if}
				<span class="ml-auto flex gap-1">
					{#if parsed?.ok}<button class="btn btn-xs btn-soft" onclick={saveToRequests} title="API 요청 모음에 이 요청을 저장하고 폼으로 편집">요청 모음에 저장</button>{/if}
					<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (input = '')}>지우기</button>
				</span>
			</div>
			<textarea
				id="curl-input"
				aria-label="curl 명령, fetch 코드 또는 HTTP 요청"
				class="textarea h-72 w-full font-mono text-sm {parsed && !parsed.ok ? 'textarea-error' : ''}"
				bind:value={input}
				spellcheck="false"
				placeholder="curl 'https://…' -H '…' --data-raw '…'"
			></textarea>
			{#if parsed && !parsed.ok}<p class="text-error text-sm" role="alert" id="curl-error">{parsed.error}</p>{/if}
			{#if parsed?.ok}
				<div class="overflow-x-auto">
					<table class="table table-sm" id="req-summary">
						<tbody>
							<tr><th class="w-24">요청</th><td class="font-mono text-sm break-all"><span class="font-semibold" data-k="method">{parsed.req.method}</span> <span data-k="url">{parsed.req.url}</span></td></tr>
							{#each parsed.req.headers as [k, v], i (i)}
								<tr><th class="font-normal">{#if i === 0}헤더{:else}<span class="sr-only">헤더</span>{/if}</th><td class="font-mono text-sm break-all"><span class="text-base-content/70">{k}:</span> {v}</td></tr>
							{/each}
							{#if parsed.req.user}<tr><th class="font-normal">인증</th><td class="font-mono text-sm">Basic {parsed.req.user[0]}:{'•'.repeat(parsed.req.user[1].length)}</td></tr>{/if}
							{#if bodyPreview}<tr><th class="font-normal">본문</th><td class="font-mono text-sm break-all whitespace-pre-wrap" data-k="body">{bodyPreview}</td></tr>{/if}
						</tbody>
					</table>
				</div>
				{#each parsed.req.warnings as w (w)}<p class="text-warning text-sm">{w}</p>{/each}
			{/if}
		</div>
	</section>

	<section class="panel mb-0">
		<div class="card-body">
			<div class="flex flex-wrap items-center gap-2">
				<div class="join flex-wrap" role="group" aria-label="출력 언어">
					{#each C.TARGETS as t (t.key)}
						<button class="btn btn-sm join-item {target === t.key ? 'btn-primary' : ''}" aria-pressed={target === t.key} onclick={() => (target = t.key)}>{t.label}</button>
					{/each}
				</div>
				<span class="ml-auto"><CopyButton text={code} /></span>
			</div>
			<pre class="output h-[30rem] overflow-auto" id="code-out">{code}</pre>
			{#if target !== 'curl'}
				<label class="label cursor-pointer gap-2 text-sm whitespace-normal">
					<input type="checkbox" class="checkbox checkbox-sm" bind:checked={jsonObject} id="json-object" />
					<span>JSON 본문을 객체로 풀어 쓰기 — 다시 직렬화해도 값이 그대로일 때만 (큰 정수·1.0·\u 이스케이프가 있으면 문자열 그대로)</span>
				</label>
			{/if}
			<p class="text-base-content/70 text-xs">
				curl은 -L이 없으면 리다이렉트를 따라가지 않지만 fetch·requests·RestClient는 따라갑니다. 브라우저에서 fetch를 쓰면 Cookie·Origin 같은 헤더는 브라우저가 정합니다. 입력은 브라우저 밖으로 나가지 않습니다.
			</p>
		</div>
	</section>
</div>
{/if}
