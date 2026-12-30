<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as N from '#lib/nginx.js';
	import Download from '@lucide/svelte/icons/download';
	import { saveFile } from '#lib/download.js';
	import { onHandoff } from '#lib/handoff.js';
	import ConfReader from './ConfReader.svelte';
	import ErrorLog from './ErrorLog.svelte';
	import ProxyForm from '#lib/ProxyForm.svelte';
	import { resolve } from '$app/paths';

	type Tab = 'make' | 'read' | 'errlog';
	let tab = $state<Tab>('make');
	urlTab(['make', 'read', 'errlog'], () => tab, (t) => (tab = t));
	let readText = $state('');
	let errText = $state('');
	onHandoff('nginx', (h) => {
		if (h.target === 'errlog') {
			errText = h.text;
			tab = 'errlog';
		} else {
			readText = h.text;
			tab = 'read';
		}
	});

	let o = $state<N.NginxOptions>({ ...N.DEFAULTS, domains: [...N.DEFAULTS.domains], upstreams: [...N.DEFAULTS.upstreams] });

	const errors = $derived(N.validate(o));
	const conf = $derived(errors.length ? '' : N.build(o));
	const spring = $derived(N.springConfig(o));
	const checks = $derived(N.checks(o));
	const fileName = $derived(N.fileName(o.name));

	const download = () => saveFile(conf, fileName, 'text/plain;charset=utf-8');
</script>

<h1 class="page-title">nginx 설정 만들기 · 읽기</h1>
<p class="page-lead">
	<b>만들기</b>: Spring Boot 앞에 둘 nginx 리버스 프록시 설정을 만듭니다. HTTPS·HTTP→HTTPS 이동·HTTP/2·WebSocket·X-Forwarded 헤더·업로드 크기·타임아웃·gzip·보안 헤더, SPA(Vue·React) + API 구성과 Spring 쪽 설정까지. 만든 설정은 nginx 1.24·1.31 에서 <code>nginx -t</code> 와 실제 요청으로 확인한 형태입니다. 다른 프록시는 <a class="link" href={resolve('/apache')}>Apache</a>·<a class="link" href={resolve('/traefik')}>Traefik</a>·<a class="link" href={resolve('/caddy')}>Caddy</a>·<a class="link" href={resolve('/haproxy')}>HAProxy</a>·<a class="link" href={resolve('/envoy')}>Envoy</a>. <b>읽기</b>: 붙여 넣은 설정에서 요청 URL 이 어느 server·location 으로 가는지, rewrite·proxy_pass 뒤 백엔드가 받는 주소와 정적 파일 경로를 nginx 규칙대로 따라가고 흔한 실수를 짚습니다. <b>오류 로그</b>: error.log 나 <code>nginx -t</code> 출력을 붙여 넣으면 502·504·413·403·500 이 왜 났는지(거부·시간 초과·끊김·큰 헤더·본문 크기·권한·내부 이동 순환·요청 제한·설정 오류) 경로·백엔드별로 묶어 짚습니다.
</p>

<div role="tablist" class="tabs tabs-border mb-4">
	<button role="tab" id="tab-make" class={['tab', { 'tab-active': tab === 'make' }]} aria-selected={tab === 'make'} onclick={() => (tab = 'make')}>만들기</button>
	<button role="tab" id="tab-read" class={['tab', { 'tab-active': tab === 'read' }]} aria-selected={tab === 'read'} onclick={() => (tab = 'read')}>설정 읽기 · 요청 따라가기</button>
	<button role="tab" id="tab-errlog" class={['tab', { 'tab-active': tab === 'errlog' }]} aria-selected={tab === 'errlog'} onclick={() => (tab = 'errlog')}>오류 로그 (error.log)</button>
</div>

{#if tab === 'read'}
	<ConfReader bind:text={readText} />
{:else if tab === 'errlog'}
	<ErrorLog bind:text={errText} />
{:else}

<div class="grid gap-4 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
	<ProxyForm bind:o server="nginx" />

	<div class="flex min-w-0 flex-col gap-4">
		<section class="panel" aria-labelledby="out-h">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="out-h" class="font-semibold">/etc/nginx/conf.d/{fileName}</h2>
					{#if conf}
						<div class="ml-auto flex gap-2">
							<CopyButton text={conf} />
							<button class="btn btn-xs btn-ghost border-base-300" onclick={() => ((readText = conf), (tab = 'read'))}>이 설정으로 요청 따라가기</button>
							<button class="btn btn-xs btn-ghost border-base-300" onclick={download}><Download size={14} /> 내려받기</button>
						</div>
					{/if}
				</div>
				{#if errors.length}
					<div role="alert" class="alert alert-error alert-soft text-sm">
						<ul class="list-disc pl-4">{#each errors as e (e)}<li>{e}</li>{/each}</ul>
					</div>
				{:else}
					{#each checks as c (c.text)}
						<div role="note" class="alert {c.level === 'warning' ? 'alert-warning' : 'alert-info'} alert-soft py-2 text-sm">{c.text}</div>
					{/each}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 설정 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre class="bg-base-200 rounded-box max-h-[40rem] overflow-auto p-3 font-mono text-xs leading-relaxed" tabindex="0" aria-label="nginx 설정">{conf}</pre>
				{/if}
			</div>
		</section>

		<section class="panel" aria-labelledby="sp-h">
			<div class="card-body gap-3">
				<div class="flex items-center gap-2">
					<h2 id="sp-h" class="font-semibold">Spring Boot application.yml</h2>
					<CopyButton text={spring} />
				</div>
				<p class="text-base-content/70 text-sm">nginx 뒤에서는 Spring 이 보는 요청이 http://127.0.0.1:8080 이라, 이 설정이 없으면 redirect 가 http 로 가거나 OAuth 콜백 주소·로그의 IP 가 틀립니다.</p>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="bg-base-200 rounded-box overflow-x-auto p-3 font-mono text-xs" tabindex="0" aria-label="Spring 설정">{spring}</pre>
				<details class="text-sm">
					<summary class="cursor-pointer">적용·확인 명령</summary>
					<pre class="bg-base-200 rounded-box mt-2 overflow-x-auto p-3 font-mono text-xs">sudo nginx -t                 # 문법 확인
sudo systemctl reload nginx   # 끊김 없이 적용
curl -I https://{o.domains[0] ?? 'example.com'}/       # 응답 확인
tail -f /var/log/nginx/{o.name.trim().replace(/[^A-Za-z0-9_]/g, '_') || 'app'}.error.log</pre>
				</details>
			</div>
		</section>
	</div>
</div>
{/if}
