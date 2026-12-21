<script lang="ts">
	import { onMount } from 'svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as O from '#lib/oauth.js';

	type Tab = 'pkce' | 'build' | 'parse' | 'disco' | 'idt';
	const TABS: [Tab, string][] = [
		['pkce', 'PKCE'],
		['build', '인가 URL 만들기'],
		['parse', 'URL · 콜백 읽기'],
		['disco', 'Discovery'],
		['idt', 'id_token 검사']
	];
	let tab = $state<Tab>('pkce');
	function setTab(t: Tab) {
		tab = t;
		const u = new URL(location.href);
		if (t === 'pkce') u.searchParams.delete('tab');
		else u.searchParams.set('tab', t);
		history.replaceState(history.state, '', u);
	}

	// ── 공유 값 (탭끼리 이어 씀) ──
	let verifier = $state('');
	let method = $state<'S256' | 'plain'>('S256');
	const challenge = $derived(verifier ? O.pkceChallenge(verifier, method) : '');
	const verifierIssues = $derived(verifier ? O.checkVerifier(verifier) : []);
	let endpoint = $state('');
	let tokenEndpoint = $state('');
	let issuer = $state('');
	let clientId = $state('');
	let redirectUri = $state('http://localhost:8080/login/oauth2/code/my-client');
	let scope = $state('openid profile email');
	let responseType = $state('code');
	let stateVal = $state('');
	let nonce = $state('');
	let prompt = $state('');
	let usePkce = $state(true);

	onMount(() => {
		verifier = O.randomToken();
		stateVal = O.randomToken(16);
		nonce = O.randomToken(16);
		const t = new URLSearchParams(location.search).get('tab');
		if (TABS.some(([k]) => k === t)) tab = t as Tab;
	});

	const authUrl = $derived.by(() => {
		if (!endpoint) return { ok: false as const, error: 'authorization_endpoint 를 넣으세요 (Discovery 탭에서 채울 수 있음)' };
		try {
			return { ok: true as const, url: O.buildAuthUrl({ endpoint, clientId, redirectUri, scope, responseType, state: stateVal, nonce: scope.split(/\s+/).includes('openid') ? nonce : undefined, codeChallenge: usePkce && responseType.includes('code') ? challenge : undefined, codeChallengeMethod: method, prompt: prompt || undefined }) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});

	// ── URL 읽기 ──
	let urlIn = $state('');
	let expectState = $state(true);
	const urlInfo = $derived(urlIn.trim() ? O.parseOAuthUrl(urlIn, { state: expectState ? stateVal : undefined, issuer: issuer || undefined }) : null);
	const cbCode = $derived(urlInfo?.kind === 'callback' ? urlInfo.params.find((p) => p.key === 'code')?.value : undefined);
	let tokenAuth = $state<'none' | 'basic' | 'post'>('none');

	// ── Discovery ──
	let discoUrl = $state('');
	let discoText = $state('');
	let discoErr = $state('');
	let discoBusy = $state(false);
	const disco = $derived.by(() => {
		if (!discoText.trim()) return null;
		try {
			return { ok: true as const, ...O.readDiscovery(discoText) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});
	async function fetchDisco() {
		discoErr = '';
		let u = discoUrl.trim();
		if (!u) return;
		if (!/\/\.well-known\//.test(u)) u = u.replace(/\/$/, '') + '/.well-known/openid-configuration';
		discoBusy = true;
		try {
			const r = await fetch(u, { headers: { accept: 'application/json' } });
			if (!r.ok) throw new Error(`HTTP ${r.status}`);
			discoText = JSON.stringify(await r.json(), null, 2);
		} catch (e) {
			discoErr = `가져오지 못했습니다 (${(e as Error).message}). 서버가 브라우저 요청(CORS)을 막았을 수 있습니다. ${u} 를 브라우저·curl 로 열어 응답을 아래에 붙여 넣으세요.`;
		} finally {
			discoBusy = false;
		}
	}
	function useDisco() {
		if (!disco?.ok) return;
		const j = disco.raw as Record<string, string>;
		endpoint = j.authorization_endpoint ?? endpoint;
		tokenEndpoint = j.token_endpoint ?? tokenEndpoint;
		issuer = j.issuer ?? issuer;
		if (j.jwks_uri) jwksUrl = j.jwks_uri;
		setTab('build');
	}

	// ── id_token ──
	let idToken = $state('');
	let accessToken = $state('');
	let jwks = $state('');
	let jwksUrl = $state('');
	let jwksErr = $state('');
	let checkNonce = $state(true);
	let maxAge = $state('');
	async function fetchJwks() {
		jwksErr = '';
		try {
			const r = await fetch(jwksUrl);
			if (!r.ok) throw new Error(`HTTP ${r.status}`);
			jwks = JSON.stringify(await r.json(), null, 2);
		} catch (e) {
			jwksErr = `가져오지 못했습니다 (${(e as Error).message}). jwks_uri 응답을 직접 붙여 넣으세요.`;
		}
	}
	const idr = $derived.by(() => {
		if (!idToken.trim()) return null;
		try {
			return { ok: true as const, ...O.checkIdToken(idToken, { issuer: issuer || undefined, clientId: clientId || undefined, nonce: checkNonce ? nonce || undefined : undefined, accessToken: accessToken || undefined, maxAge: maxAge ? +maxAge : undefined, keys: jwks || undefined }) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});

	const LV: Record<string, string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info', ok: 'alert-success' };

	onHandoff('oauth', (h) => {
		const t = h.text.trim();
		if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(t)) {
			idToken = t;
			setTab('idt');
		} else if (t.startsWith('{')) {
			discoText = t;
			setTab('disco');
		} else {
			urlIn = t;
			expectState = false;
			setTab('parse');
		}
	});
</script>

{#snippet issues(list: O.Issue[])}
	{#if list.length}
		<ul class="flex flex-col gap-1">
			{#each list as i (i.msg)}<li class="alert {LV[i.level]} alert-soft py-2 text-sm">{i.msg}</li>{/each}
		</ul>
	{/if}
{/snippet}

<h1 class="page-title">OAuth · OIDC 도우미</h1>
<p class="page-lead">
	PKCE 값 만들기, 인가 요청 URL 만들기·읽기(콜백의 오류 코드 설명, state·iss 확인, 토큰 요청 curl), discovery 문서 점검, id_token 의 서명·iss·aud·exp·nonce·at_hash 검사. Keycloak·Auth0·Okta·Google·Spring Authorization Server 어디든 표준대로 봅니다. 토큰과 값은 브라우저 밖으로 나가지 않습니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	{#each TABS as [k, label] (k)}
		<button role="tab" id="tab-{k}" class="tab" class:tab-active={tab === k} aria-selected={tab === k} onclick={() => setTab(k)}>{label}</button>
	{/each}
</div>
<section class="panel rounded-tl-none" aria-labelledby="tab-{tab}">
	<div class="card-body gap-4">
		{#if tab === 'pkce'}
			<p class="text-base-content/70 text-sm">앱이 code_verifier 를 몰래 갖고 있다가 토큰 요청 때 보내고, 인가 요청에는 그 해시(code_challenge)만 보냅니다. 중간에 인가 코드를 가로채도 verifier 가 없으면 토큰으로 바꿀 수 없습니다.</p>
			<div class="flex flex-col gap-1">
				<div class="flex items-center gap-2 text-sm">
					<span class="font-medium">code_verifier</span>
					<button class="btn btn-xs" onclick={() => (verifier = O.randomToken())}>새로 만들기</button>
					<div class="ml-auto"><CopyButton text={verifier} /></div>
				</div>
				<input id="pkce-v" aria-label="code_verifier" class="input w-full font-mono text-sm" bind:value={verifier} spellcheck="false" autocomplete="off" />
				{@render issues(verifierIssues)}
			</div>
			<div class="flex flex-col gap-1">
				<div class="flex items-center gap-2 text-sm">
					<span class="font-medium">code_challenge</span>
					<div class="join" role="group" aria-label="방식">
						<button class="btn btn-xs join-item {method === 'S256' ? 'btn-active' : ''}" onclick={() => (method = 'S256')}>S256</button>
						<button class="btn btn-xs join-item {method === 'plain' ? 'btn-active' : ''}" onclick={() => (method = 'plain')}>plain</button>
					</div>
					<div class="ml-auto"><CopyButton text={challenge} /></div>
				</div>
				<output id="pkce-c" class="output font-mono text-sm break-all">{challenge}</output>
				<p class="text-base-content/70 text-xs">BASE64URL(SHA-256(code_verifier)), 끝의 = 없음. 같은 계산: <code>printf %s "$VERIFIER" | openssl dgst -sha256 -binary | openssl base64 -A | tr '+/' '-_' | tr -d '='</code></p>
			</div>
		{:else if tab === 'build'}
			<div class="grid gap-3 md:grid-cols-2">
				<label class="flex flex-col gap-1 text-sm md:col-span-2"><span>authorization_endpoint</span><input id="b-ep" class="input w-full font-mono text-sm" bind:value={endpoint} placeholder="https://auth.example.com/realms/demo/protocol/openid-connect/auth" spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>client_id</span><input id="b-cid" class="input w-full font-mono text-sm" bind:value={clientId} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>redirect_uri</span><input class="input w-full font-mono text-sm" bind:value={redirectUri} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>scope</span><input class="input w-full font-mono text-sm" bind:value={scope} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>response_type</span>
					<select class="select w-full" bind:value={responseType}><option value="code">code (권장)</option><option value="code id_token">code id_token (hybrid)</option><option value="id_token">id_token (implicit)</option><option value="token">token (implicit, 비권장)</option></select>
				</label>
				<label class="flex flex-col gap-1 text-sm"><span class="flex items-center gap-2">state <button class="btn btn-ghost btn-xs" onclick={() => (stateVal = O.randomToken(16))}>새로</button></span><input class="input w-full font-mono text-sm" bind:value={stateVal} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span class="flex items-center gap-2">nonce (scope 에 openid 일 때) <button class="btn btn-ghost btn-xs" onclick={() => (nonce = O.randomToken(16))}>새로</button></span><input class="input w-full font-mono text-sm" bind:value={nonce} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>prompt</span>
					<select class="select w-full" bind:value={prompt}><option value="">(없음)</option><option value="login">login</option><option value="consent">consent</option><option value="select_account">select_account</option><option value="none">none</option></select>
				</label>
				<label class="flex cursor-pointer items-center gap-2 self-end text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={usePkce} />PKCE ({method}, PKCE 탭의 verifier)</label>
			</div>
			{#if authUrl.ok}
				<div class="flex items-center gap-2"><span class="font-medium">인가 요청 URL</span><div class="ml-auto flex gap-2"><CopyButton text={authUrl.url} /><a class="btn btn-sm" href={authUrl.url} target="_blank" rel="noopener noreferrer">열기</a></div></div>
				<output id="b-url" class="output font-mono text-xs break-all">{authUrl.url}</output>
				<p class="text-base-content/70 text-xs">로그인 뒤 돌아온 주소를 「URL · 콜백 읽기」에 붙여 넣으면 state 를 비교하고 토큰 요청 curl 을 만들어 줍니다.</p>
			{:else}
				<p class="text-base-content/70 text-sm">{authUrl.error}</p>
			{/if}
		{:else if tab === 'parse'}
			<textarea id="p-in" class="textarea h-28 w-full font-mono text-xs" bind:value={urlIn} spellcheck="false" aria-label="URL" placeholder="https://app.example.com/callback?code=…&state=…  또는  인가 요청 URL"></textarea>
			<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={expectState} />「인가 URL 만들기」의 state({stateVal.slice(0, 8)}…)와 비교{issuer ? ` · issuer ${issuer} 와 iss 비교` : ''}</label>
			{#if urlInfo}
				<div class="flex flex-wrap items-center gap-2 text-sm">
					<span class="badge {urlInfo.kind === 'error' ? 'badge-error' : 'badge-neutral'}">{{ authorize: '인가 요청', callback: '콜백 (성공)', error: '콜백 (오류)', unknown: '알 수 없음' }[urlInfo.kind]}</span>
					{#if urlInfo.base}<span class="font-mono text-xs break-all">{urlInfo.base}</span>{/if}
				</div>
				{@render issues(urlInfo.issues)}
				<div class="overflow-x-auto">
					<table class="table-sm table" id="p-params">
						<thead><tr><th>파라미터</th><th>값</th><th>뜻</th></tr></thead>
						<tbody>
							{#each urlInfo.params as p, i (i)}
								<tr><td class="font-mono text-xs whitespace-nowrap">{p.key}{p.where === 'fragment' ? ' (#)' : ''}</td><td class="max-w-96 font-mono text-xs break-all">{p.value}</td><td class="text-base-content/70 text-xs">{p.desc ?? ''}</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if cbCode}
					<div class="flex flex-wrap items-center gap-2 text-sm">
						<span class="font-medium">토큰 요청</span>
						<div class="join" role="group" aria-label="클라이언트 인증">
							{#each [['none', '공개 클라이언트'], ['basic', 'client_secret_basic'], ['post', 'client_secret_post']] as [k, l] (k)}
								<button class="btn btn-xs join-item {tokenAuth === k ? 'btn-active' : ''}" onclick={() => (tokenAuth = k as typeof tokenAuth)}>{l}</button>
							{/each}
						</div>
						<input class="input input-sm grow font-mono" bind:value={tokenEndpoint} placeholder="token_endpoint" aria-label="token_endpoint" spellcheck="false" />
					</div>
					{@const curl = O.tokenCurl({ tokenEndpoint: tokenEndpoint || 'TOKEN_ENDPOINT', clientId: clientId || 'CLIENT_ID', redirectUri, code: cbCode, codeVerifier: usePkce ? verifier : undefined, auth: tokenAuth })}
					<div class="relative"><pre id="p-curl" class="output overflow-x-auto text-xs">{curl}</pre><div class="absolute top-2 right-2"><CopyButton text={curl} /></div></div>
					<p class="text-base-content/70 text-xs">client_secret 은 <code>$CLIENT_SECRET</code> 환경 변수로 둡니다. invalid_grant 가 오면 코드가 만료·재사용됐거나 redirect_uri·code_verifier 가 인가 요청 때와 다른 것입니다.</p>
				{/if}
			{/if}
		{:else if tab === 'disco'}
			<div class="flex flex-wrap gap-2">
				<input id="d-url" class="input input-sm grow font-mono" bind:value={discoUrl} placeholder="https://auth.example.com/realms/demo (뒤에 /.well-known/openid-configuration 을 붙여 가져옴)" spellcheck="false" onkeydown={(e) => e.key === 'Enter' && fetchDisco()} />
				<button class="btn btn-sm" onclick={fetchDisco} disabled={discoBusy}>가져오기</button>
			</div>
			{#if discoErr}<p class="text-warning text-sm">{discoErr}</p>{/if}
			<textarea id="d-in" class="textarea h-40 w-full font-mono text-xs" bind:value={discoText} spellcheck="false" aria-label="discovery JSON" placeholder={'{"issuer": "…", "authorization_endpoint": "…", …}'}></textarea>
			{#if disco && !disco.ok}<p class="text-error text-sm" role="alert">{disco.error}</p>{/if}
			{#if disco?.ok}
				<div class="flex flex-wrap items-center gap-2">
					<span class="badge badge-neutral">{disco.kind === 'oidc' ? 'OpenID Connect' : 'OAuth 2 (RFC 8414)'}</span>
					<span class="font-mono text-sm break-all">{disco.issuer}</span>
					<button class="btn btn-sm btn-primary ml-auto" onclick={useDisco}>이 값으로 인가 URL 만들기</button>
				</div>
				{@render issues(disco.issues)}
				<table class="table-sm table" id="d-eps"><tbody>
					{#each disco.endpoints as [l, u] (l)}<tr><th class="text-xs whitespace-nowrap">{l}</th><td class="font-mono text-xs break-all">{u}</td></tr>{/each}
				</tbody></table>
				<div class="flex flex-col gap-2">
					{#each disco.lists as [l, vs] (l)}
						<div class="flex flex-wrap items-baseline gap-1 text-sm"><span class="w-28 shrink-0 text-xs font-semibold">{l}</span>{#each vs as v (v)}<span class="badge badge-ghost badge-sm font-mono">{v}</span>{/each}</div>
					{/each}
				</div>
			{/if}
		{:else}
			<textarea id="i-tok" class="textarea h-28 w-full font-mono text-xs break-all" bind:value={idToken} spellcheck="false" aria-label="id_token" placeholder="eyJhbGciOiJSUzI1NiIs…"></textarea>
			<div class="grid gap-3 md:grid-cols-2">
				<label class="flex flex-col gap-1 text-sm"><span>기대한 issuer</span><input class="input input-sm w-full font-mono" bind:value={issuer} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>client_id</span><input class="input input-sm w-full font-mono" bind:value={clientId} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={checkNonce} />nonce 비교</span><input class="input input-sm w-full font-mono" bind:value={nonce} spellcheck="false" disabled={!checkNonce} /></label>
				<label class="flex flex-col gap-1 text-sm"><span>max_age (초, 보냈다면)</span><input class="input input-sm w-full" bind:value={maxAge} inputmode="numeric" /></label>
				<label class="flex flex-col gap-1 text-sm md:col-span-2"><span>access_token (at_hash 비교, 선택)</span><input class="input input-sm w-full font-mono" bind:value={accessToken} spellcheck="false" /></label>
				<div class="flex flex-col gap-1 text-sm md:col-span-2">
					<span class="flex flex-wrap items-center gap-2">JWKS (서명 검증, 선택)
						<input class="input input-xs grow font-mono" bind:value={jwksUrl} placeholder="jwks_uri" aria-label="jwks_uri" spellcheck="false" />
						<button class="btn btn-xs" onclick={fetchJwks} disabled={!jwksUrl}>가져오기</button>
					</span>
					{#if jwksErr}<span class="text-warning text-xs">{jwksErr}</span>{/if}
					<textarea class="textarea h-20 w-full font-mono text-xs" bind:value={jwks} spellcheck="false" aria-label="JWKS" placeholder={'{"keys":[…]}  또는 PEM 공개 키'}></textarea>
				</div>
			</div>
			{#if idr && !idr.ok}<p class="text-error text-sm" role="alert">{idr.error}</p>{/if}
			{#if idr?.ok}
				<ul class="flex flex-col gap-1" id="i-checks">
					{#each idr.checks as c (c.label)}
						<li class="flex items-baseline gap-2 text-sm">
							<span class="badge badge-sm shrink-0 {c.ok === true ? 'badge-success' : c.ok === false ? 'badge-error' : 'badge-ghost'}">{c.ok === true ? '통과' : c.ok === false ? '실패' : '확인 안 함'}</span>
							<span class="w-20 shrink-0 font-mono text-xs">{c.label}</span>
							<span class="break-all">{c.detail}</span>
						</li>
					{/each}
				</ul>
				<div class="grid gap-3 lg:grid-cols-2">
					<div><div class="mb-1 text-xs font-semibold">헤더</div><pre class="output text-xs">{JSON.stringify(idr.header, null, 2)}</pre></div>
					<div>
						<div class="mb-1 text-xs font-semibold">클레임</div>
						<table class="table-xs table"><tbody>
							{#each Object.entries(idr.payload) as [k, v] (k)}<tr><td class="font-mono">{k}</td><td class="font-mono break-all">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</td><td class="text-base-content/60">{O.CLAIM_DESC[k] ?? ''}</td></tr>{/each}
						</tbody></table>
					</div>
				</div>
			{/if}
		{/if}
	</div>
</section>
