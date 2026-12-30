<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import * as A from '#lib/apache.js';
	import Download from '@lucide/svelte/icons/download';
	import { saveFile } from '#lib/download.js';
	import ProxyForm from '#lib/ProxyForm.svelte';
	import { resolve } from '$app/paths';

	let o = $state<A.ApacheOptions>({ ...A.DEFAULTS, domains: [...A.DEFAULTS.domains], upstreams: [...A.DEFAULTS.upstreams] });

	const errors = $derived(A.validate(o));
	const conf = $derived(errors.length ? '' : A.build(o));
	const spring = $derived(A.springConfig(o));
	const checks = $derived(A.checks(o));
	const fileName = $derived(A.fileName(o.name));
	const L = $derived(A.LAYOUTS[o.layout]);
	const logName = $derived(o.name.trim().replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'app');
	const logDir = $derived(o.layout === 'debian' ? '/var/log/apache2' : o.layout === 'rhel' ? '/var/log/httpd' : '/usr/local/apache2/logs');

	const download = () => saveFile(conf, fileName, 'text/plain;charset=utf-8');
</script>

<h1 class="page-title">Apache 설정 만들기</h1>
<p class="page-lead">
	Spring Boot 앞에 둘 Apache httpd 2.4 리버스 프록시 설정(VirtualHost)을 만듭니다. HTTPS·HTTP→HTTPS 이동·HTTP/2·WebSocket·X-Forwarded 헤더·업로드 크기·타임아웃·gzip·보안 헤더, 여러 백엔드(balancer, 같은 사용자는 같은 서버), SPA(Vue·React) + API 구성과 Spring 쪽 설정까지. Debian·Ubuntu(apache2), RHEL 계열(httpd), Docker 공식 이미지마다 파일 위치·로그 경로·켜야 할 모듈을 맞춥니다. 만든 설정은 httpd 2.4.72·2.4.46, Debian 12, Rocky 9 에서 configtest 와 실제 요청으로 확인한 형태입니다. 다른 프록시는 <a class="link" href={resolve('/nginx')}>nginx</a>·<a class="link" href={resolve('/traefik')}>Traefik</a>·<a class="link" href={resolve('/caddy')}>Caddy</a>·<a class="link" href={resolve('/haproxy')}>HAProxy</a>·<a class="link" href={resolve('/envoy')}>Envoy</a>.
</p>

<div class="grid gap-4 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
	<ProxyForm bind:o server="apache" />

	<div class="flex min-w-0 flex-col gap-4">
		<section class="panel" aria-labelledby="out-h">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="out-h" class="font-semibold">{L.dir}{fileName}</h2>
					{#if conf}
						<div class="ml-auto flex gap-2">
							<CopyButton text={conf} />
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
						<div role="note" class="ap-check alert {c.level === 'warning' ? 'alert-warning' : 'alert-info'} alert-soft py-2 text-sm">{c.text}</div>
					{/each}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 설정 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre id="ap-conf" class="bg-base-200 rounded-box max-h-[40rem] overflow-auto p-3 font-mono text-xs leading-relaxed" tabindex="0" aria-label="Apache 설정">{conf}</pre>
				{/if}
			</div>
		</section>

		<section class="panel" aria-labelledby="sp-h">
			<div class="card-body gap-3">
				<div class="flex items-center gap-2">
					<h2 id="sp-h" class="font-semibold">Spring Boot application.yml</h2>
					<CopyButton text={spring} />
				</div>
				<p class="text-base-content/70 text-sm">Apache 뒤에서는 Spring 이 보는 요청이 http://127.0.0.1:8080 이라, 이 설정이 없으면 redirect 가 http 로 가거나 OAuth 콜백 주소·로그의 IP 가 틀립니다.</p>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="bg-base-200 rounded-box overflow-x-auto p-3 font-mono text-xs" tabindex="0" aria-label="Spring 설정">{spring}</pre>
				<details class="text-sm">
					<summary class="cursor-pointer">적용·확인 명령</summary>
					<pre class="bg-base-200 rounded-box mt-2 overflow-x-auto p-3 font-mono text-xs">{L.test}   # 문법 확인
{L.reload}   # 끊김 없이 적용
curl -I https://{o.domains[0] ?? 'example.com'}/       # 응답 확인
tail -f {logDir}/{logName}.error.log</pre>
				</details>
			</div>
		</section>
	</div>
</div>
