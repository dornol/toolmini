<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import * as T from '#lib/traefik.js';
	import Download from '@lucide/svelte/icons/download';
	import { saveFile } from '#lib/download.js';
	import ProxyForm from '#lib/ProxyForm.svelte';
	import { resolve } from '$app/paths';

	let o = $state<T.TraefikOptions>({ ...T.DEFAULTS, domains: [...T.DEFAULTS.domains], upstreams: [...T.DEFAULTS.upstreams] });

	const errors = $derived(T.validate(o));
	const built = $derived(errors.length ? null : T.build(o));
	const spring = $derived(T.springConfig(o));
	const checks = $derived(T.checks(o));
	const dynName = $derived(T.fileName(o.name));
	const files = $derived(
		built
			? [
					{ id: 'tr-compose', path: 'compose.yml', save: 'compose.yml', text: built.compose, note: o.provider === 'docker' ? 'Traefik 과 앱 컨테이너, 라우터·미들웨어는 앱의 labels 에' : 'Traefik 컨테이너 (앱은 dynamic 설정의 주소로)' },
					{ id: 'tr-static', path: 'traefik.yml', save: 'traefik.yml', text: built.static, note: '정적 설정: entryPoints·provider·인증서 발급 (바꾸면 다시 시작)' },
					{ id: 'tr-dynamic', path: `dynamic/${dynName}`, save: dynName, text: built.dynamic, note: o.provider === 'docker' ? '동적 설정: 백엔드 타임아웃·TLS (라벨이 @file 로 가리킴)' : '동적 설정: 라우터·미들웨어·서비스·TLS (저장하면 바로 반영)' }
				]
			: []
	);
</script>

<h1 class="page-title">Traefik 설정 만들기</h1>
<p class="page-lead">
	Spring Boot 앞에 둘 Traefik v3 리버스 프록시 설정을 만듭니다. compose.yml(Docker 라벨 방식은 앱 컨테이너의 labels)·정적 설정 traefik.yml·동적 설정 dynamic/*.yml 세 파일로, HTTPS(Let's Encrypt 는 Traefik 이 직접 발급·갱신)·HTTP→HTTPS 이동·HTTP/2·보안 헤더·HSTS·업로드 크기(413)·IP 마다 초당 요청 제한(429)·응답 대기(504)·압축, 여러 백엔드(weight·p2c·backup 은 failover·같은 사용자는 같은 서버), SPA(프론트엔드 컨테이너) + API 구성과 Spring 쪽 설정까지. X-Forwarded 헤더와 WebSocket 은 Traefik 이 알아서 합니다. 만든 설정은 Traefik 3.8·3.6·3.0 에서 라우터가 모두 켜지는지와 실제 요청으로, Let's Encrypt 는 ACME 시험 서버(Pebble)로 확인한 형태입니다. 다른 프록시는 <a class="link" href={resolve('/nginx')}>nginx</a>·<a class="link" href={resolve('/apache')}>Apache</a>·<a class="link" href={resolve('/caddy')}>Caddy</a>·<a class="link" href={resolve('/haproxy')}>HAProxy</a>·<a class="link" href={resolve('/envoy')}>Envoy</a>.
</p>

<div class="grid gap-4 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
	<ProxyForm bind:o server="traefik" />

	<div class="flex min-w-0 flex-col gap-4">
		{#if errors.length}
			<div role="alert" class="alert alert-error alert-soft text-sm">
				<ul class="list-disc pl-4">{#each errors as e (e)}<li>{e}</li>{/each}</ul>
			</div>
		{:else}
			{#each checks as c (c.text)}
				<div role="note" class="tr-check alert {c.level === 'warning' ? 'alert-warning' : 'alert-info'} alert-soft py-2 text-sm">{c.text}</div>
			{/each}
			{#each files as f (f.id)}
				<section class="panel" aria-labelledby="{f.id}-h">
					<div class="card-body gap-3">
						<div class="flex flex-wrap items-center gap-2">
							<h2 id="{f.id}-h" class="font-mono font-semibold">{f.path}</h2>
							<span class="text-base-content/70 text-sm">{f.note}</span>
							<div class="ml-auto flex gap-2">
								<CopyButton text={f.text} />
								<button class="btn btn-xs btn-ghost border-base-300" onclick={() => saveFile(f.text, f.save, 'text/yaml;charset=utf-8')}><Download size={14} /> 내려받기</button>
							</div>
						</div>
						<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 설정 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
						<pre id={f.id} class="bg-base-200 rounded-box max-h-[32rem] overflow-auto p-3 font-mono text-xs leading-relaxed" tabindex="0" aria-label={f.path}>{f.text}</pre>
					</div>
				</section>
			{/each}
		{/if}

		<section class="panel" aria-labelledby="sp-h">
			<div class="card-body gap-3">
				<div class="flex items-center gap-2">
					<h2 id="sp-h" class="font-semibold">Spring Boot application.yml</h2>
					<CopyButton text={spring} />
				</div>
				<p class="text-base-content/70 text-sm">Traefik 뒤에서는 Spring 이 보는 요청이 http://app:8080 이라, 이 설정이 없으면 redirect 가 http 로 가거나 OAuth 콜백 주소·로그의 IP 가 틀립니다.</p>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="bg-base-200 rounded-box overflow-x-auto p-3 font-mono text-xs" tabindex="0" aria-label="Spring 설정">{spring}</pre>
				<details class="text-sm">
					<summary class="cursor-pointer">적용·확인 명령</summary>
					<pre class="bg-base-200 rounded-box mt-2 overflow-x-auto p-3 font-mono text-xs">docker compose up -d                 # 띄우기 (traefik.yml 을 바꿨으면 docker compose restart traefik)
docker compose logs -f traefik       # 라우터·인증서 오류 확인 (모르는 필드는 라우터만 조용히 빠진다)
curl -I https://{o.domains.find((d) => d !== '_' && !d.startsWith('*')) ?? 'example.com'}/</pre>
				</details>
			</div>
		</section>
	</div>
</div>
