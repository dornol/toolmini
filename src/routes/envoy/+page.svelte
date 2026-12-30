<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import * as E from '#lib/envoy.js';
	import Download from '@lucide/svelte/icons/download';
	import { saveFile } from '#lib/download.js';
	import ProxyForm from '#lib/ProxyForm.svelte';
	import { resolve } from '$app/paths';

	let o = $state<E.EnvoyOptions>({ ...E.DEFAULTS, domains: [...E.DEFAULTS.domains], upstreams: [...E.DEFAULTS.upstreams] });

	const errors = $derived(E.validate(o));
	const conf = $derived(errors.length ? '' : E.build(o));
	const spring = $derived(E.springConfig(o));
	const checks = $derived(E.checks(o));
	const run = $derived(E.runCommand(o));
	const site = $derived(o.domains.find((d) => d !== '_' && !d.startsWith('*')) ?? 'example.com');

	const download = () => saveFile(conf, 'envoy.yaml', 'text/yaml;charset=utf-8');
</script>

<h1 class="page-title">Envoy 설정 만들기</h1>
<p class="page-lead">
	Spring Boot 앞에 둘 Envoy 설정(envoy.yaml, 정적 v3 bootstrap: listener·route·cluster)을 만듭니다. HTTPS(Let's Encrypt 는 certbot standalone, 인증 경로는 Envoy 가 넘겨 줌)·HTTP→HTTPS 이동·HTTP/2·TLS 1.2 이상·X-Forwarded 헤더(밖에서 온 값은 덮어씀)·보안 헤더·HSTS·업로드 크기(413, chunked 포함)·응답 대기(504)·gzip·WebSocket, 여러 백엔드(weight·LEAST_REQUEST·backup 은 priority 1·같은 사용자는 같은 서버(RING_HASH 쿠키)·헬스체크·이상 감지·연결 실패면 다른 서버로), SPA(프론트엔드 웹 서버) + API 구성과 Docker 실행 명령, Spring 쪽 설정까지. 만든 설정은 Envoy 1.39·1.36 에서 --mode validate 와 실제 요청으로 확인한 형태입니다. 다른 프록시는 <a class="link" href={resolve('/nginx')}>nginx</a>·<a class="link" href={resolve('/apache')}>Apache</a>·<a class="link" href={resolve('/traefik')}>Traefik</a>·<a class="link" href={resolve('/caddy')}>Caddy</a>·<a class="link" href={resolve('/haproxy')}>HAProxy</a>.
</p>

<div class="grid gap-4 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
	<ProxyForm bind:o server="envoy" />

	<div class="flex min-w-0 flex-col gap-4">
		<section class="panel" aria-labelledby="out-h">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="out-h" class="font-mono font-semibold">{E.CONFIG_PATH}</h2>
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
						<div role="note" class="ev-check alert {c.level === 'warning' ? 'alert-warning' : 'alert-info'} alert-soft py-2 text-sm">{c.text}</div>
					{/each}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 설정 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre id="ev-conf" class="bg-base-200 rounded-box max-h-[40rem] overflow-auto p-3 font-mono text-xs leading-relaxed" tabindex="0" aria-label="Envoy 설정">{conf}</pre>
				{/if}
			</div>
		</section>

		<section class="panel" aria-labelledby="sp-h">
			<div class="card-body gap-3">
				<div class="flex items-center gap-2">
					<h2 id="sp-h" class="font-semibold">Spring Boot application.yml</h2>
					<CopyButton text={spring} />
				</div>
				<p class="text-base-content/70 text-sm">Envoy 뒤에서는 Spring 이 보는 요청이 http://127.0.0.1:8080 이라, 이 설정이 없으면 redirect 가 http 로 가거나 OAuth 콜백 주소·로그의 IP 가 틀립니다.</p>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="bg-base-200 rounded-box overflow-x-auto p-3 font-mono text-xs" tabindex="0" aria-label="Spring 설정">{spring}</pre>
				<details class="text-sm">
					<summary class="cursor-pointer">확인·실행 명령</summary>
					<pre id="ev-run" class="bg-base-200 rounded-box mt-2 overflow-x-auto p-3 font-mono text-xs">docker run --rm -v ./envoy.yaml:{E.CONFIG_PATH}:ro{o.tls === 'none' ? '' : ' -v /etc/letsencrypt:/etc/letsencrypt:ro'} {o.image} --mode validate -c {E.CONFIG_PATH}   # 문법·인증서 확인
{run}   # 80·443 을 열려고 ENVOY_UID=0
docker restart envoy   # 설정·인증서를 바꾸면 (정적 설정)
docker logs -f envoy
curl -I {o.tls === 'none' ? 'http' : 'https'}://{site}/</pre>
				</details>
			</div>
		</section>
	</div>
</div>
