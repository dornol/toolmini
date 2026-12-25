<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { onMount } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import PqKeyPanel from '#lib/PqKeyPanel.svelte';
	import { generateKey, isSupported, type KeyAlg, type Curve, type GeneratedKey } from '#lib/keys.js';
	import { saveFile } from '#lib/download.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { sendTo } from '#lib/handoff.js';

	const ALGS: { value: KeyAlg; label: string; desc: string }[] = [
		{ value: 'Ed25519', label: 'Ed25519', desc: '서명용. SSH·JWT(EdDSA)에 권장. 빠르고 키가 짧음' },
		{ value: 'ECDSA', label: 'ECDSA', desc: '서명용. NIST 곡선 (P-256 = JWT ES256)' },
		{ value: 'RSA', label: 'RSA', desc: '서명·암호화. 호환성 최고 (JWT RS256)' },
		{ value: 'X25519', label: 'X25519', desc: '키 교환(ECDH) 전용. SSH 형식 없음' }
	];

	let supported = $state(true);
	/** 일반(WebCrypto) / 양자내성(PQC) */
	let type = $state<'classic' | 'pq'>('classic');
	// 주소: ?tab=pq (다른 도구와 같게). 예전 링크 ?type=pq 도 연다
	urlTab(['classic', 'pq'], () => type, (t) => (type = t));
	let alg = $state<KeyAlg>('Ed25519');
	let rsaBits = $state<2048 | 3072 | 4096>(3072);
	let curve = $state<Curve>('P-256');
	let comment = $state('');
	let format = $state<'ssh' | 'pem' | 'jwk'>('ssh');

	let key = $state.raw<GeneratedKey | null>(null);
	let busy = $state(false);
	let elapsed = $state(0);
	let error = $state('');

	onMount(() => {
		supported = isSupported();
		const u = new URL(location.href);
		if (u.searchParams.get('type') === 'pq') {
			u.searchParams.delete('type');
			history.replaceState(history.state, '', u);
			type = 'pq';
		}
	});
	function setType(t: 'classic' | 'pq') {
		type = t;
	}

	// 옵션을 바꾸면 이전 결과는 다른 키이므로 지운다
	$effect(() => {
		void [alg, rsaBits, curve];
		key = null;
		error = '';
	});

	async function generate() {
		busy = true;
		error = '';
		const t = performance.now();
		try {
			key = await generateKey({ alg, rsaBits, curve, comment: comment.trim() });
			elapsed = performance.now() - t;
			if (!key.ssh && format === 'ssh') format = 'pem';
		} catch (e) {
			key = null;
			error = `생성 실패: ${e instanceof Error ? e.message : e} (이 브라우저가 해당 알고리즘을 지원하지 않을 수 있습니다)`;
		} finally {
			busy = false;
		}
	}

	type Out = { title: string; text: string; filename: string; secret: boolean };
	let outputs = $derived.by((): Out[] => {
		if (!key) return [];
		if (format === 'ssh' && key.ssh)
			return [
				{ title: '공개키', text: key.ssh.public, filename: `${key.sshName}.pub`, secret: false },
				{ title: '개인키', text: key.ssh.private, filename: key.sshName, secret: true }
			];
		if (format === 'jwk')
			return [
				{ title: '공개키 (JWK)', text: JSON.stringify(key.jwk.public, null, 2), filename: 'public.jwk.json', secret: false },
				{ title: '개인키 (JWK)', text: JSON.stringify(key.jwk.private, null, 2), filename: 'private.jwk.json', secret: true },
				{ title: 'JWKS (공개키 세트)', text: JSON.stringify({ keys: [key.jwk.public] }, null, 2), filename: 'jwks.json', secret: false }
			];
		return [
			{ title: '공개키 (SPKI)', text: key.pem.public, filename: 'public.pem', secret: false },
			{ title: '개인키 (PKCS#8)', text: key.pem.private, filename: 'private.pem', secret: true }
		];
	});

	// octet-stream: text/plain 이면 확장자 없는 id_rsa 같은 파일명에 브라우저가 .txt를 붙인다
	const download = (o: Out) => saveFile(o.text, o.filename);
	/** 서명 키(RSA·ECDSA·Ed25519, X25519 는 키 합의 전용)를 /jwt 서명 탭으로: 개인 JWK 째 (kid = RFC 7638 thumbprint 가 헤더에 들어간다) */
	const jwtSignable = $derived(!!key && (key.jwk.private.kty === 'RSA' || key.jwk.private.kty === 'EC' || key.jwk.private.crv === 'Ed25519'));
	function signJwt() {
		if (key && sendTo('jwt', JSON.stringify(key.jwk.private, null, 2), 'sign')) goto(resolve('/jwt'));
	}
</script>

<h1 class="page-title">비대칭키 생성기</h1>
<p class="page-lead">
	RSA · ECDSA · Ed25519 · X25519 키 쌍을 브라우저 WebCrypto로, 양자내성(ML-DSA · ML-KEM · SLH-DSA) 키 쌍을 순수 JS 로 생성합니다. 개인키는 어디에도 전송되지 않습니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" id="tab-classic" aria-selected={type === 'classic'} class={['tab', { 'tab-active': type === 'classic' }]} onclick={() => setType('classic')}>RSA · ECDSA · Ed25519 · X25519</button>
	<button role="tab" id="tab-pq" aria-selected={type === 'pq'} class={['tab', { 'tab-active': type === 'pq' }]} onclick={() => setType('pq')}>양자내성 (PQC)</button>
</div>

{#if type === 'pq'}
	<PqKeyPanel />
{:else}
{#if !supported}
	<div role="alert" class="alert alert-warning mb-4">
		<span>
			이 페이지는 <strong>https</strong> 또는 <strong>localhost</strong>에서만 동작합니다. (브라우저가 비보안 http에서는 WebCrypto를 막습니다)
			GitHub Pages 배포본은 https라 문제없습니다.
		</span>
	</div>
{/if}

<section class="panel rounded-tl-none">
	<div class="card-body">
		<fieldset class="fieldset">
			<legend class="fieldset-legend">알고리즘</legend>
			<div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
				{#each ALGS as a (a.value)}
					<label
						class="rounded-box flex cursor-pointer flex-col gap-1 border p-3 transition
							{alg === a.value ? 'border-primary bg-primary/10' : 'border-base-300 hover:border-base-content/30'}"
					>
						<span class="flex items-center gap-2 font-semibold">
							<input type="radio" class="radio radio-primary radio-xs" name="alg" value={a.value} bind:group={alg} />
							{a.label}
						</span>
						<span class="text-base-content/70 text-xs">{a.desc}</span>
					</label>
				{/each}
			</div>
		</fieldset>

		<div class="flex flex-wrap items-end gap-4">
			{#if alg === 'RSA'}
				<fieldset class="fieldset py-0">
					<legend class="fieldset-legend">키 길이</legend>
					<select id="rsa-bits" class="select select-sm w-auto" bind:value={rsaBits}>
						<option value={2048}>2048비트</option>
						<option value={3072}>3072비트 (권장)</option>
						<option value={4096}>4096비트</option>
					</select>
				</fieldset>
			{:else if alg === 'ECDSA'}
				<fieldset class="fieldset py-0">
					<legend class="fieldset-legend">곡선</legend>
					<select id="curve" class="select select-sm w-auto" bind:value={curve}>
						<option value="P-256">P-256 (ES256)</option>
						<option value="P-384">P-384 (ES384)</option>
						<option value="P-521">P-521 (ES512)</option>
					</select>
				</fieldset>
			{/if}
			{#if alg !== 'X25519'}
				<fieldset class="fieldset py-0">
					<legend class="fieldset-legend">SSH 코멘트 (선택)</legend>
					<input type="text" class="input input-sm w-56" bind:value={comment} placeholder="user@host" />
				</fieldset>
			{/if}
			<button class="btn btn-primary" onclick={generate} disabled={busy || !supported}>
				{#if busy}<span class="loading loading-spinner loading-sm"></span> 생성 중…{:else}키 쌍 생성{/if}
			</button>
			{#if key && !busy}<span class="text-base-content/70 pb-2 text-sm">{elapsed.toFixed(0)} ms</span>{/if}
		</div>
		{#if alg === 'RSA' && rsaBits === 4096}
			<p class="text-base-content/70 text-xs">RSA 4096은 몇 초 걸릴 수 있습니다.</p>
		{/if}
		{#if error}<div role="alert" class="alert alert-error alert-soft text-sm">{error}</div>{/if}
	</div>
</section>

{#if key}
	<section class="panel">
		<div class="card-body">
			<div class="flex flex-wrap items-center gap-3">
				<div role="tablist" class="tabs tabs-box tabs-sm">
					{#if key.ssh}
						<button role="tab" aria-selected={format === 'ssh'} class={['tab', { 'tab-active': format === 'ssh' }]} onclick={() => (format = 'ssh')}>OpenSSH</button>
					{/if}
					<button role="tab" aria-selected={format === 'pem'} class={['tab', { 'tab-active': format === 'pem' }]} onclick={() => (format = 'pem')}>PEM</button>
					<button role="tab" aria-selected={format === 'jwk'} class={['tab', { 'tab-active': format === 'jwk' }]} onclick={() => (format = 'jwk')}>JWK</button>
				</div>
				{#if format === 'ssh' && key.ssh}
					<span class="text-base-content/70 text-sm">지문 <code class="font-mono text-base-content">{key.ssh.fingerprint}</code></span>
				{:else if format === 'jwk'}
					<span class="text-base-content/70 text-sm">kid = RFC 7638 thumbprint</span>
				{/if}
				{#if jwtSignable}<button class="btn btn-sm ml-auto" id="keypair-to-jwt" onclick={signJwt}>이 키로 JWT 서명</button>{/if}
			</div>

			{#each outputs as o (o.filename)}
				<fieldset class="fieldset">
					<legend class="fieldset-legend flex w-full items-center gap-2">
						<span class="flex-1">
							{o.title}
							{#if o.secret}<span class="badge badge-error badge-soft badge-xs ml-1">비밀</span>{/if}
						</span>
						<button class="btn btn-xs btn-ghost border-base-300" onclick={() => download(o)}>⬇ {o.filename}</button>
						<CopyButton text={o.text} />
					</legend>
					<pre class="output key-output max-h-72 overflow-auto">{o.text}</pre>
				</fieldset>
			{/each}

			{#if format === 'ssh'}
				<p class="text-base-content/70 text-xs">
					개인키 파일 권한은 <code>chmod 600 {key.sshName}</code> 로 설정하세요. 개인키는 암호(passphrase) 없이 저장됩니다 —
					필요하면 <code>ssh-keygen -p -f {key.sshName}</code> 로 추가할 수 있습니다.
				</p>
			{/if}
		</div>
	</section>
{/if}
{/if}
