<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import * as C from '#lib/caddy.js';
	import Download from '@lucide/svelte/icons/download';
	import { saveFile } from '#lib/download.js';
	import ProxyForm from '#lib/ProxyForm.svelte';
	import { resolve } from '$app/paths';

	let o = $state<C.CaddyOptions>({ ...C.DEFAULTS, domains: [...C.DEFAULTS.domains], upstreams: [...C.DEFAULTS.upstreams] });

	const errors = $derived(C.validate(o));
	const conf = $derived(errors.length ? '' : C.build(o));
	const spring = $derived(C.springConfig(o));
	const checks = $derived(C.checks(o));
	const site = $derived(o.domains.find((d) => d !== '_' && !d.startsWith('*')) ?? 'example.com');

	const download = () => saveFile(conf, 'Caddyfile', 'text/plain;charset=utf-8');
</script>

<h1 class="page-title">Caddy 설정 만들기</h1>
<p class="page-lead">
	Spring Boot 앞에 둘 Caddy 2 리버스 프록시 설정(Caddyfile)을 만듭니다. 도메인만 적으면 Caddy 가 인증서를 받고 갱신하며 HTTP→HTTPS 이동도 스스로 하고, X-Forwarded 헤더와 WebSocket 도 따로 설정 없이 넘깁니다. 여기에 HTTP/2·보안 헤더·HSTS·업로드 크기(413)·응답 대기(504)·zstd·gzip 압축, 여러 백엔드(가중치·연결 적은 쪽·같은 사용자는 같은 서버·예비 서버)와 헬스체크, SPA(Vue·React) + API·정적 경로 구성과 Spring 쪽 설정까지. 만든 설정은 Caddy 2.11·2.8 에서 validate·caddy fmt 와 실제 요청으로, 인증서 발급은 ACME 시험 서버(Pebble)로 확인한 형태입니다. 다른 프록시는 <a class="link" href={resolve('/nginx')}>nginx</a>·<a class="link" href={resolve('/apache')}>Apache</a>·<a class="link" href={resolve('/traefik')}>Traefik</a>·<a class="link" href={resolve('/haproxy')}>HAProxy</a>·<a class="link" href={resolve('/envoy')}>Envoy</a>.
</p>

<div class="grid gap-4 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
	<ProxyForm bind:o server="caddy" />

	<div class="flex min-w-0 flex-col gap-4">
		<section class="panel" aria-labelledby="out-h">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="out-h" class="font-mono font-semibold">/etc/caddy/Caddyfile</h2>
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
						<div role="note" class="cd-check alert {c.level === 'warning' ? 'alert-warning' : 'alert-info'} alert-soft py-2 text-sm">{c.text}</div>
					{/each}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 설정 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre id="cd-conf" class="bg-base-200 rounded-box max-h-[40rem] overflow-auto p-3 font-mono text-xs leading-relaxed" tabindex="0" aria-label="Caddyfile">{conf}</pre>
				{/if}
			</div>
		</section>

		<section class="panel" aria-labelledby="sp-h">
			<div class="card-body gap-3">
				<div class="flex items-center gap-2">
					<h2 id="sp-h" class="font-semibold">Spring Boot application.yml</h2>
					<CopyButton text={spring} />
				</div>
				<p class="text-base-content/70 text-sm">Caddy 뒤에서는 Spring 이 보는 요청이 http://127.0.0.1:8080 이라, 이 설정이 없으면 redirect 가 http 로 가거나 OAuth 콜백 주소·로그의 IP 가 틀립니다.</p>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="bg-base-200 rounded-box overflow-x-auto p-3 font-mono text-xs" tabindex="0" aria-label="Spring 설정">{spring}</pre>
				<details class="text-sm">
					<summary class="cursor-pointer">적용·확인 명령</summary>
					<pre class="bg-base-200 rounded-box mt-2 overflow-x-auto p-3 font-mono text-xs">caddy validate --config /etc/caddy/Caddyfile   # 문법 확인
systemctl reload caddy                         # 끊김 없이 적용 (Docker: docker exec &lt;컨테이너&gt; caddy reload --config /etc/caddy/Caddyfile)
journalctl -u caddy -f                         # 인증서 발급·오류 확인
curl -I https://{site}/</pre>
				</details>
			</div>
		</section>
	</div>
</div>
