<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import * as S from '#lib/sechead.js';

	let { initial = '' }: { initial?: string } = $props();
	// svelte-ignore state_referenced_locally
	let text = $state(initial);
	let https = $state<'auto' | 'yes' | 'no'>('auto');
	let out = $state<'spring' | 'nginx'>('spring');

	const report = $derived(text.trim() ? S.analyze(text, { https: https === 'auto' ? undefined : https === 'yes' }) : null);
	const rec = $derived(report ? S.recommend(report) : null);
	const snippet = $derived(rec ? (out === 'spring' ? S.springSnippet(rec) : S.nginxSnippet(rec)) : '');
	const ORDER: S.Level[] = ['bad', 'warn', 'info', 'ok'];
	const sorted = $derived(report ? [...report.findings].sort((a, b) => ORDER.indexOf(a.level) - ORDER.indexOf(b.level)) : []);
	const badge = (l: S.Level) => (l === 'bad' ? 'badge-error' : l === 'warn' ? 'badge-warning' : l === 'ok' ? 'badge-success' : 'badge-ghost');
	const LABEL: Record<S.Level, string> = { bad: '위험', warn: '주의', info: '참고', ok: '좋음' };
</script>

{#snippet item(f: S.Finding)}
	<li class="flex items-start gap-2 text-sm">
		<span class="badge badge-sm {badge(f.level)} badge-soft mt-0.5 shrink-0">{LABEL[f.level]}</span>
		<span class="min-w-0">
			<span class="font-mono text-xs">{f.header}</span> — {f.title}
			{#if f.detail}<span class="text-base-content/70 block text-xs">{f.detail}</span>{/if}
			{#if f.fix}<span class="text-base-content/80 block text-xs">→ {f.fix}</span>{/if}
		</span>
	</li>
{/snippet}

<section class="panel rounded-tl-none">
	<div class="card-body gap-3">
		<p class="text-sm">
			응답 헤더를 붙여 넣으면(<code>curl -sI https://…</code>·<code>curl -v</code>·개발자 도구 Network 의 Response Headers) CSP 를 지시어마다 풀어 위험한 값을 짚고, HSTS·X-Frame-Options·Referrer-Policy·Permissions-Policy·nosniff·쿠키 속성·버전 노출을 봅니다. 판정은 Chromium·Firefox·WebKit 에 같은 헤더를 실제로 걸어 막히는지·보내는지·저장하는지 잰 결과(CSP 34가지·iframe 17가지·Referrer-Policy 15가지·쿠키 22가지)와 맞추었고, 만든 Spring Security·nginx 설정은 Spring Boot 3.5·4.2 와 nginx 1.24·최신에 넣어 응답을 확인했습니다.
		</p>
		<div class="flex flex-wrap items-center gap-2">
			<button class="btn btn-sm" onclick={() => (text = S.SAMPLE)} id="sh-sample">예시</button>
			<label class="flex items-center gap-1 text-sm"
				>https 사이트
				<select class="select select-sm w-auto" bind:value={https} aria-label="https 여부"><option value="auto">자동 (HTTP/2·TLS 줄로)</option><option value="yes">예</option><option value="no">아니오 (http)</option></select></label
			>
		</div>
		<textarea id="sh-in" class="textarea h-40 w-full font-mono text-xs" bind:value={text} spellcheck="false" aria-label="응답 헤더" placeholder={'HTTP/2 200\ncontent-security-policy: default-src \'self\'\nstrict-transport-security: max-age=31536000\n…'}></textarea>
		{#if report}
			{#each report.parsed.notes as n (n)}<p class="text-base-content/70 text-xs">{n}</p>{/each}
			{#if !report.parsed.headers.length}
				<p class="text-warning text-sm" role="status">헤더를 찾지 못했습니다. 「이름: 값」 줄을 붙여 넣으세요.</p>
			{:else}
				<div class="flex flex-wrap gap-2 text-sm" id="sh-score">
					<span class="badge badge-error badge-soft">위험 {report.score.bad}</span>
					<span class="badge badge-warning badge-soft">주의 {report.score.warn}</span>
					<span class="badge badge-success badge-soft">좋음 {report.score.ok}</span>
					<span class="text-base-content/70">헤더 {report.parsed.headers.length}개{report.parsed.status ? ` · ${report.parsed.status}` : ''}{report.parsed.https === undefined ? ' · https 인지 모름' : report.parsed.https ? ' · https' : ' · http'}</span>
				</div>
				<ul class="flex flex-col gap-2" id="sh-findings" aria-label="점검 결과">
					{#each sorted as f, i (i)}{@render item(f)}{/each}
				</ul>
			{/if}
		{/if}
	</div>
</section>

{#if report?.directives.length}
	<section class="panel">
		<div class="card-body gap-2">
			<h2 class="card-title text-base">CSP 지시어</h2>
			<div class="overflow-x-auto">
				<table class="table-sm table" id="sh-csp">
					<thead><tr><th>지시어</th><th>값</th><th>뜻 · 점검</th></tr></thead>
					<tbody>
						{#each report.directives as d, i (i)}
							<tr class="align-top">
								<td class="font-mono text-xs whitespace-nowrap">{d.name}{#if report.policies.length > 1}<span class="text-base-content/70"> #{d.policy + 1}</span>{/if}{#if d.reportOnly}<span class="badge badge-xs badge-ghost ml-1">Report-Only</span>{/if}</td>
								<td class="font-mono text-xs break-all">{d.values.join(' ') || '(없음)'}</td>
								<td class="text-xs">
									<span class="text-base-content/70">{S.CSP_DIRECTIVES[d.name] ?? ''}</span>
									{#if d.notes.length}<ul class="mt-1 flex flex-col gap-1">{#each d.notes as n, j (j)}{@render item(n)}{/each}</ul>{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="text-base-content/70 text-xs">지시어가 없으면 default-src 를 따르지만 base-uri·form-action·frame-ancestors 는 따르지 않습니다. CSP 헤더가 여럿이면(또는 쉼표로 이으면) 모두가 허용해야 실행됩니다.</p>
		</div>
	</section>
{/if}

{#if report?.cookies.length}
	<section class="panel">
		<div class="card-body gap-2">
			<h2 class="card-title text-base">쿠키</h2>
			<ul class="flex flex-col gap-3" id="sh-cookies">
				{#each report.cookies as c, i (i)}
					<li>
						<code class="text-xs break-all">{c.cookie.raw}</code>
						<ul class="mt-1 flex flex-col gap-1">{#each c.findings as f, j (j)}{@render item(f)}{/each}</ul>
					</li>
				{/each}
			</ul>
			<details class="text-sm">
				<summary class="cursor-pointer">Spring Boot 세션 쿠키 설정</summary>
				<div class="mt-2 flex justify-end"><CopyButton text={S.SPRING_COOKIE} /></div>
				<pre class="output text-xs">{S.SPRING_COOKIE}</pre>
				<p class="text-base-content/70 text-xs">Tomcat 은 https 요청이면 세션 쿠키에 Secure 를 스스로 붙입니다. nginx 뒤에서 http 로 받으면 붙지 않으니 forward-headers-strategy 를 켜세요.</p>
			</details>
		</div>
	</section>
{/if}

{#if rec}
	<section class="panel">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 class="card-title text-base">권장 설정</h2>
				<div class="join ml-auto">
					<button class={['btn btn-sm join-item', { 'btn-active': out === 'spring' }]} onclick={() => (out = 'spring')} id="sh-spring">Spring Security</button>
					<button class={['btn btn-sm join-item', { 'btn-active': out === 'nginx' }]} onclick={() => (out = 'nginx')} id="sh-nginx">nginx</button>
				</div>
				<CopyButton text={snippet} />
			</div>
			<pre class="output text-xs" id="sh-snippet">{snippet}</pre>
			<ul class="text-base-content/70 list-disc pl-5 text-xs">
				<li>지금 CSP 는 그대로 두고 빠진 object-src·base-uri·frame-ancestors·form-action 만 채웠습니다. {rec.reportOnly ? 'CSP 가 없어서 시작점을 Report-Only 로 넣었습니다: 위반 보고를 보고 맞춘 뒤 바꾸세요.' : "'unsafe-inline' 은 nonce 로 바꾸는 일이 앱 쪽 일이라 그대로 두었습니다."}</li>
				{#if out === 'spring'}
					<li>Spring Security 는 HSTS 를 https 요청에만 붙입니다. nginx·로드밸런서 뒤라면 <code>server.forward-headers-strategy=native</code> 와 X-Forwarded-Proto 가 있어야 붙습니다 (Boot 3.5·4.2 에서 확인).</li>
					<li>아무 설정 없을 때 기본으로 붙는 것: {S.SPRING_DEFAULTS.map((h) => `${h.name}: ${h.value}`).join(' · ')}</li>
				{:else}
					<li><code>location</code> 에 <code>add_header</code> 가 하나라도 있으면 server 의 add_header 는 하나도 상속되지 않습니다 (그 location 에 다시 적거나 include 로). <code>always</code> 가 없으면 4xx·5xx 응답에는 붙지 않습니다.</li>
					<li>앱과 nginx 가 같은 헤더를 둘 다 붙이면 두 번 나가 X-Frame-Options 처럼 값이 여럿이 됩니다. 한 곳에서만 붙이세요 (위 proxy_hide_header).</li>
				{/if}
			</ul>
		</div>
	</section>
{/if}
