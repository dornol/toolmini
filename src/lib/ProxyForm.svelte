<script lang="ts">
	// nginx·Apache·Traefik·Caddy·HAProxy·Envoy 설정 만들기가 같이 쓰는 입력 폼 (선택지는 NginxOptions, 나머지는 저마다 몇 개가 더 있다)
	import type { NginxOptions } from '#lib/nginx.js';
	import { LAYOUTS, type ApacheOptions, type Layout } from '#lib/apache.js';
	import type { TraefikOptions } from '#lib/traefik.js';
	import type { CaddyOptions } from '#lib/caddy.js';
	import { LAYOUTS as HP_LAYOUTS, type HaproxyOptions, type Layout as HpLayout } from '#lib/haproxy.js';
	import type { EnvoyOptions } from '#lib/envoy.js';

	let { o = $bindable(), server }: { o: NginxOptions | ApacheOptions | TraefikOptions | CaddyOptions | HaproxyOptions | EnvoyOptions; server: 'nginx' | 'apache' | 'traefik' | 'caddy' | 'haproxy' | 'envoy' } = $props();
	const ap = $derived(server === 'apache' ? (o as ApacheOptions) : null);
	const tr = $derived(server === 'traefik' ? (o as TraefikOptions) : null);
	const cd = $derived(server === 'caddy' ? (o as CaddyOptions) : null);
	const hp = $derived(server === 'haproxy' ? (o as HaproxyOptions) : null);
	const ev = $derived(server === 'envoy' ? (o as EnvoyOptions) : null);
	/** Let's Encrypt 를 스스로 받는 것 (Traefik·Caddy) */
	const auto = $derived(tr ?? cd);
	/** 헬스체크 경로를 쓰는 것 */
	const health = $derived(tr?.provider === 'file' ? tr : (cd ?? hp ?? ev));
	/** 파일을 직접 주지 못해 SPA 는 프론트엔드 웹 서버로 넘기는 것 */
	const front = $derived(tr ?? hp ?? ev);
	/** WebSocket 을 설정 없이 넘기는 것 */
	const autoWs = $derived(!!(tr ?? cd ?? hp ?? ev));
	const label = $derived(server === 'apache' ? 'Apache' : server === 'caddy' ? 'Caddy' : server === 'haproxy' ? 'HAProxy' : server === 'envoy' ? 'Envoy' : 'nginx');
	const lbNames = $derived(server === 'nginx' ? ['round robin', 'least_conn', '같은 IP 는 같은 서버 (ip_hash, 세션 유지)'] : server === 'apache' ? ['byrequests', 'bybusyness', '같은 사용자는 같은 서버 (ROUTEID 쿠키, 세션 유지)'] : server === 'traefik' ? ['wrr', 'p2c, 3.7 이상', '같은 사용자는 같은 서버 (sticky 쿠키, 세션 유지)'] : server === 'caddy' ? ['round_robin, weight 가 있으면 weighted_round_robin', 'least_conn', '같은 사용자는 같은 서버 (cookie, 세션 유지)'] : server === 'envoy' ? ['ROUND_ROBIN, weight 는 load_balancing_weight', 'LEAST_REQUEST', '같은 사용자는 같은 서버 (RING_HASH + 쿠키, 세션 유지)'] : ['roundrobin', 'leastconn', '같은 사용자는 같은 서버 (cookie, 세션 유지)']);

	let domainsText = $state(o.domains.join(' '));
	let upstreamsText = $state(o.upstreams.join('\n'));
	$effect(() => {
		o.domains = domainsText.split(/[\s,]+/).filter(Boolean);
	});
	$effect(() => {
		o.upstreams = upstreamsText
			.split('\n')
			.map((s) => s.trim())
			.filter(Boolean);
	});
</script>

<section class="panel" aria-labelledby="opt-h">
	<div class="card-body gap-4">
		<h2 id="opt-h" class="font-semibold">설정</h2>

		<fieldset class="flex min-w-0 flex-col gap-2">
			<legend class="mb-1 text-sm font-medium">사이트</legend>
			{#if tr}
				<label class="flex flex-col gap-1">
					<span class="text-sm">설정 방식</span>
					<select id="tr-provider" class="select select-sm w-full" bind:value={tr.provider}>
						<option value="docker">Docker 라벨 (compose 의 앱 컨테이너에)</option>
						<option value="file">파일 (dynamic/*.yml, 다른 기계의 주소도)</option>
					</select>
				</label>
				<label class="flex flex-col gap-1">
					<span class="text-sm">Traefik 버전 (traefik version)</span>
					<select id="tr-ver" class="select select-sm w-full" bind:value={tr.modern}>
						<option value={true}>3.7 이상</option>
						<option value={false}>3.0 ~ 3.6</option>
					</select>
				</label>
			{/if}
			{#if hp}
				<label class="flex flex-col gap-1">
					<span class="text-sm">설치 (파일 위치·로그)</span>
					<select id="hp-layout" class="select select-sm w-full" bind:value={hp.layout}>
						{#each Object.entries(HP_LAYOUTS) as [k, v] (k)}<option value={k as HpLayout}>{v.label}</option>{/each}
					</select>
				</label>
			{/if}
			{#if ap}
				<label class="flex flex-col gap-1">
					<span class="text-sm">서버 (파일 위치·로그·모듈 켜는 법)</span>
					<select id="ap-layout" class="select select-sm w-full" bind:value={ap.layout}>
						{#each Object.entries(LAYOUTS) as [k, v] (k)}<option value={k as Layout}>{v.label}</option>{/each}
					</select>
				</label>
			{/if}
			<label class="flex flex-col gap-1"><span class="text-sm">이름 (파일 이름{server === 'nginx' ? '·upstream 이름' : server === 'apache' || server === 'caddy' ? '·로그 이름' : server === 'haproxy' ? '·backend 이름' : server === 'envoy' ? '·클러스터 이름' : '·라우터·서비스 이름'})</span><input class="input input-sm w-full font-mono" bind:value={o.name} spellcheck="false" /></label>
			<label class="flex flex-col gap-1"><span class="text-sm">도메인 (띄어쓰기로 여러 개, 모두 받으려면 _ )</span><input class="input input-sm w-full font-mono" bind:value={domainsText} spellcheck="false" /></label>
			<label class="flex flex-col gap-1">
				<span class="text-sm">구성</span>
				<select class="select select-sm w-full" bind:value={o.mode}>
					<option value="proxy">전부 Spring Boot 로 넘기기</option>
					<option value="spa">프론트엔드(SPA) 정적 파일 + API 만 Spring Boot 로</option>
				</select>
			</label>
			{#if o.mode === 'spa' && front}
				<label class="flex flex-col gap-1"><span class="text-sm">프론트엔드 웹 서버 ({tr ? 'Traefik' : label} 은 파일을 직접 주지 못함, host:port)</span><input id="tr-front" class="input input-sm w-full font-mono" bind:value={front.frontUrl} spellcheck="false" /></label>
				<label class="flex flex-col gap-1"><span class="text-sm">API 경로</span><input class="input input-sm w-full font-mono" bind:value={o.apiPrefix} spellcheck="false" /></label>
			{:else if o.mode === 'spa'}
				<label class="flex flex-col gap-1"><span class="text-sm">빌드 결과 폴더 (index.html 위치)</span><input class="input input-sm w-full font-mono" bind:value={o.root} spellcheck="false" /></label>
				<label class="flex flex-col gap-1"><span class="text-sm">API 경로</span><input class="input input-sm w-full font-mono" bind:value={o.apiPrefix} spellcheck="false" /></label>
			{/if}
		</fieldset>

		<fieldset class="flex min-w-0 flex-col gap-2">
			<legend class="mb-1 text-sm font-medium">백엔드 (Spring Boot)</legend>
			<label class="flex flex-col gap-1">
				<span class="text-sm">{tr?.provider === 'docker' ? '앱 컨테이너 주소 (라벨 방식은 포트만 씀, host:port)' : '주소 (한 줄에 하나, host:port)'}</span>
				<textarea class="textarea textarea-sm h-20 w-full font-mono" bind:value={upstreamsText} spellcheck="false" placeholder="127.0.0.1:8080&#10;app2:8080 weight=2&#10;app3:8080 backup"></textarea>
			</label>
			{#if o.upstreams.length > 1}
				<label class="flex flex-col gap-1">
					<span class="text-sm">나누는 방식</span>
					<select class="select select-sm w-full" bind:value={o.balance}>
						<option value="round_robin">돌아가며 ({lbNames[0]})</option>
						<option value="least_conn">연결이 적은 쪽 ({lbNames[1]})</option>
						<option value="ip_hash">{lbNames[2]}</option>
					</select>
				</label>
				{#if health}
					<label class="flex flex-col gap-1"><span class="text-sm">살아 있는지 볼 경로 ({cd ? 'health_uri, 비우면 실패한 요청으로만 판단' : hp ? 'option httpchk, 비우면 TCP 연결만' : ev ? 'health_checks, 비우면 502·503·504 가 이어질 때만 뺌' : 'healthCheck'})</span><input id="px-health" class="input input-sm w-full font-mono" bind:value={health.healthPath} spellcheck="false" /></label>
				{/if}
			{/if}
		</fieldset>

		<fieldset class="flex min-w-0 flex-col gap-2">
			<legend class="mb-1 text-sm font-medium">HTTPS</legend>
			<select class="select select-sm w-full" bind:value={o.tls} aria-label="HTTPS 인증서">
				<option value="letsencrypt">Let's Encrypt ({auto ? `${label === 'Caddy' ? 'Caddy' : 'Traefik'} 가 발급·갱신` : 'certbot'})</option>
				<option value="files">인증서 파일 직접</option>
				<option value="none">HTTPS 없음 (HTTP 만)</option>
			</select>
			{#if o.tls === 'letsencrypt' && auto}
				<label class="flex flex-col gap-1"><span class="text-sm">Let's Encrypt 계정 메일 (선택)</span><input class="input input-sm w-full font-mono" bind:value={auto.email} spellcheck="false" /></label>
			{/if}
			{#if o.tls === 'files'}
				<label class="flex flex-col gap-1"><span class="text-sm">인증서 (체인 포함 fullchain)</span><input class="input input-sm w-full font-mono" bind:value={o.certPath} spellcheck="false" /></label>
				<label class="flex flex-col gap-1"><span class="text-sm">개인키</span><input class="input input-sm w-full font-mono" bind:value={o.keyPath} spellcheck="false" /></label>
			{/if}
			{#if o.tls !== 'none'}
				<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={o.redirectHttp} /> HTTP 로 오면 HTTPS 로 이동 (301)</label>
				<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={o.http2} /> HTTP/2</label>
				{#if o.http2 && server === 'nginx'}
					<label class="flex items-center gap-2 pl-6 text-sm">
						nginx 버전
						<select class="select select-xs w-auto" bind:value={o.modernHttp2} aria-label="nginx 버전">
							<option value={true}>1.25.1 이상 (http2 on;)</option>
							<option value={false}>1.25.0 이하 (listen ... http2)</option>
						</select>
					</label>
				{/if}
				<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={o.hsts} /> HSTS (브라우저가 https 만 쓰게)</label>
			{/if}
		</fieldset>

		<fieldset class="flex min-w-0 flex-col gap-2">
			<legend class="mb-1 text-sm font-medium">요청</legend>
			<label class="flex items-center gap-2 text-sm">업로드 최대 <input class="input input-sm w-24" type="number" min="0" bind:value={o.maxBodyMB} aria-label="업로드 최대 MB" /> MB</label>
			<label class="flex items-center gap-2 text-sm">응답 대기 <input class="input input-sm w-24" type="number" min="1" bind:value={o.readTimeoutS} aria-label="응답 대기 초" /> 초</label>
			{#if !autoWs}<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={o.websocket} /> WebSocket (STOMP·SockJS)</label>{/if}
			{#if o.websocket && !autoWs}
				<label class="flex flex-col gap-1 pl-6"><span class="text-sm">WebSocket 경로 (비우면 모든 경로)</span><input class="input input-sm w-full font-mono" bind:value={o.websocketPath} spellcheck="false" /></label>
				{#if ap}
					<label class="flex items-center gap-2 pl-6 text-sm">
						httpd 버전
						<select id="ap-ws" class="select select-xs w-auto" bind:value={ap.modernWs} aria-label="httpd 버전">
							<option value={true}>2.4.47 이상 (upgrade=websocket)</option>
							<option value={false}>2.4.46 이하 (mod_proxy_wstunnel)</option>
						</select>
					</label>
				{/if}
			{/if}
			{#if server !== 'apache' && server !== 'caddy' && server !== 'envoy'}
				<label class="flex items-center gap-2 text-sm">IP 마다 초당 <input class="input input-sm w-20" type="number" min="0" bind:value={o.rateLimit} aria-label="초당 요청 제한" /> 건까지 (0 = 제한 없음)</label>
			{/if}
		</fieldset>

		<fieldset class="flex min-w-0 flex-col gap-2">
			<legend class="mb-1 text-sm font-medium">그 밖에</legend>
			<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={o.gzip} /> {server === 'nginx' ? 'gzip' : server === 'apache' ? 'gzip (mod_deflate)' : server === 'caddy' ? 'zstd·gzip (encode)' : server === 'haproxy' ? 'gzip (compression)' : server === 'envoy' ? 'gzip (compressor 필터)' : 'gzip·brotli (compress)'} 압축</label>
			<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={o.securityHeaders} /> 보안 헤더 (nosniff·X-Frame-Options·Referrer-Policy, 버전 숨김)</label>
			<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={o.accessLog} /> {tr ? '접속 로그 (accessLog)' : hp ? '접속 로그 (option httplog, 끄면 오류만)' : ev ? '접속 로그 (표준 출력)' : '사이트별 로그 파일'}</label>
			{#if !front}<label class="flex flex-col gap-1"><span class="text-sm">{label} 가 바로 줄 정적 파일 경로 (선택, 예: /static/)</span><input class="input input-sm w-full font-mono" bind:value={o.staticPath} spellcheck="false" /></label>{/if}
			{#if o.staticPath && !front}<label class="flex flex-col gap-1"><span class="text-sm">그 파일이 있는 폴더</span><input class="input input-sm w-full font-mono" bind:value={o.staticDir} spellcheck="false" /></label>{/if}
		</fieldset>
	</div>
</section>
