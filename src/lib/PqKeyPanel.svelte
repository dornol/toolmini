<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import { generatePqKey, signTest, kemTest, sizes, findAlg, type Family, type PqKey } from '#lib/pq.js';
	import { bytesToBase64, formatBytes } from '#lib/utils.js';
	import { saveFile } from '#lib/download.js';

	const FAMILIES: { value: Family; title: string; std: string; desc: string }[] = [
		{ value: 'ML-DSA', title: 'ML-DSA', std: 'FIPS 204 · Dilithium', desc: '전자서명. 일반적인 용도의 1순위 권장' },
		{ value: 'ML-KEM', title: 'ML-KEM', std: 'FIPS 203 · Kyber', desc: '키 캡슐화(키 교환). TLS·SSH 하이브리드에 사용 중' },
		{ value: 'SLH-DSA', title: 'SLH-DSA', std: 'FIPS 205 · SPHINCS+', desc: '해시 기반 서명. 가장 보수적인 가정, 서명이 큼' }
	];

	let family = $state<Family>('ML-DSA');
	let mlkem = $state('ML-KEM-768');
	let mldsa = $state('ML-DSA-65');
	let slhHash = $state<'SHA2' | 'SHAKE'>('SHA2');
	let slhBits = $state<128 | 192 | 256>(128);
	let slhVariant = $state<'s' | 'f'>('f');

	let algName = $derived(
		family === 'ML-KEM' ? mlkem : family === 'ML-DSA' ? mldsa : `SLH-DSA-${slhHash}-${slhBits}${slhVariant}`
	);
	let info = $derived(sizes(algName));
	let level = $derived(findAlg(algName).level);

	let key = $state.raw<PqKey | null>(null);
	let busy = $state(false);
	let elapsed = $state(0);
	let format = $state<'pem' | 'raw' | 'jwk'>('pem');
	let rawEnc = $state<'hex' | 'base64'>('hex');

	// 테스트
	let message = $state('Hello, post-quantum world!');
	let sigResult = $state.raw<{ signature: Uint8Array; valid: boolean; ms: number } | null>(null);
	let kemResult = $state.raw<ReturnType<typeof kemTest> | null>(null);
	let testing = $state(false);

	$effect(() => {
		void algName;
		key = null;
		sigResult = null;
		kemResult = null;
	});

	/** 무거운 동기 연산 전에 스피너가 그려지도록 한 프레임 양보 */
	const nextFrame = () => new Promise((r) => setTimeout(r, 30));

	async function generate() {
		busy = true;
		sigResult = null;
		kemResult = null;
		await nextFrame();
		const t = performance.now();
		try {
			key = generatePqKey(algName);
			elapsed = performance.now() - t;
			if (format === 'jwk' && !key.jwk) format = 'pem';
		} finally {
			busy = false;
		}
	}

	async function runTest() {
		if (!key) return;
		testing = true;
		await nextFrame();
		try {
			if (key.family === 'ML-KEM') kemResult = kemTest(key);
			else {
				const t = performance.now();
				const r = signTest(key, message);
				sigResult = { ...r, ms: performance.now() - t };
			}
		} finally {
			testing = false;
		}
	}

	const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
	const enc = (b: Uint8Array) => (rawEnc === 'hex' ? hex(b) : bytesToBase64(b));

	type Out = { title: string; text: string; filename?: string; secret: boolean; note?: string };
	let outputs = $derived.by((): Out[] => {
		if (!key) return [];
		if (format === 'jwk' && key.jwk)
			return [
				{ title: '공개키 (JWK)', text: JSON.stringify(key.jwk.public, null, 2), filename: `${key.alg}.pub.jwk.json`, secret: false },
				{ title: '개인키 (JWK)', text: JSON.stringify(key.jwk.private, null, 2), filename: `${key.alg}.jwk.json`, secret: true }
			];
		if (format === 'raw')
			return [
				{ title: `공개키 · ${formatBytes(key.publicKey.length)}`, text: enc(key.publicKey), secret: false },
				{
					title: `시드 · ${key.seed.length} B`,
					text: enc(key.seed),
					secret: true,
					note: key.family === 'SLH-DSA' ? 'SK.seed ‖ SK.prf ‖ PK.seed' : '이 시드만 있으면 키 쌍 전체를 복원할 수 있습니다'
				},
				{ title: `개인키 (확장형) · ${formatBytes(key.secretKey.length)}`, text: enc(key.secretKey), secret: true }
			];
		return [
			{ title: '공개키 (SPKI)', text: key.pem.public, filename: `${key.alg}.pub.pem`, secret: false },
			{
				title: '개인키 (PKCS#8)',
				text: key.pem.private,
				filename: `${key.alg}.key.pem`,
				secret: true,
				note: key.family === 'SLH-DSA' ? undefined : 'seed 형식 — OpenSSL 3.5+, BouncyCastle 등에서 사용 가능'
			}
		];
	});

	const download = (o: Out) => saveFile(o.text, o.filename!);
</script>


<section class="panel rounded-tl-none">
	<div class="card-body">
		<p class="text-base-content/70 text-sm">NIST 표준 양자내성 암호(PQC). 순수 JS 구현(@noble/post-quantum)이라 http 에서도 동작합니다.</p>
		<fieldset class="fieldset">
			<legend class="fieldset-legend">알고리즘</legend>
			<div class="grid gap-2 md:grid-cols-3">
				{#each FAMILIES as f (f.value)}
					<label
						class="rounded-box flex cursor-pointer flex-col gap-1 border p-3 transition
							{family === f.value ? 'border-primary bg-primary/10' : 'border-base-300 hover:border-base-content/30'}"
					>
						<span class="flex items-center gap-2 font-semibold">
							<input type="radio" class="radio radio-primary radio-xs" name="family" value={f.value} bind:group={family} />
							{f.title}
							<span class="badge badge-ghost badge-xs font-normal">{f.std}</span>
						</span>
						<span class="text-base-content/70 text-xs">{f.desc}</span>
					</label>
				{/each}
			</div>
		</fieldset>

		<div class="flex flex-wrap items-end gap-4">
			{#if family === 'ML-KEM'}
				<fieldset class="fieldset py-0">
					<legend class="fieldset-legend">파라미터</legend>
					<select id="mlkem" class="select select-sm w-auto" bind:value={mlkem}>
						<option value="ML-KEM-512">ML-KEM-512</option>
						<option value="ML-KEM-768">ML-KEM-768 (권장)</option>
						<option value="ML-KEM-1024">ML-KEM-1024</option>
					</select>
				</fieldset>
			{:else if family === 'ML-DSA'}
				<fieldset class="fieldset py-0">
					<legend class="fieldset-legend">파라미터</legend>
					<select id="mldsa" aria-label="ML-DSA 파라미터" class="select select-sm w-auto" bind:value={mldsa}>
						<option value="ML-DSA-44">ML-DSA-44</option>
						<option value="ML-DSA-65">ML-DSA-65 (권장)</option>
						<option value="ML-DSA-87">ML-DSA-87</option>
					</select>
				</fieldset>
			{:else}
				<fieldset class="fieldset py-0">
					<legend class="fieldset-legend">해시</legend>
					<select id="slh-hash" class="select select-sm w-auto" bind:value={slhHash}>
						<option value="SHA2">SHA2</option>
						<option value="SHAKE">SHAKE</option>
					</select>
				</fieldset>
				<fieldset class="fieldset py-0">
					<legend class="fieldset-legend">보안 강도</legend>
					<select id="slh-bits" class="select select-sm w-auto" bind:value={slhBits}>
						<option value={128}>128</option>
						<option value={192}>192</option>
						<option value={256}>256</option>
					</select>
				</fieldset>
				<fieldset class="fieldset py-0">
					<legend class="fieldset-legend">변형</legend>
					<div role="tablist" class="tabs tabs-box tabs-sm">
						<button role="tab" aria-selected={slhVariant === 'f'} class={['tab', { 'tab-active': slhVariant === 'f' }]} onclick={() => (slhVariant = 'f')}>f · 빠른 서명</button>
						<button role="tab" aria-selected={slhVariant === 's'} class={['tab', { 'tab-active': slhVariant === 's' }]} onclick={() => (slhVariant = 's')}>s · 작은 서명</button>
					</div>
				</fieldset>
			{/if}
			<button class="btn btn-primary" onclick={generate} disabled={busy}>
				{#if busy}<span class="loading loading-spinner loading-sm"></span> 생성 중…{:else}키 쌍 생성{/if}
			</button>
			{#if key && !busy}<span class="text-base-content/70 pb-2 text-sm">{elapsed.toFixed(0)} ms</span>{/if}
		</div>

		<div class="stats stats-vertical sm:stats-horizontal bg-base-200 mt-2 w-full">
			<div class="stat py-3">
				<div class="stat-title">알고리즘</div>
				<div class="stat-value font-mono text-base">{algName}</div>
				<div class="stat-desc">NIST 보안 레벨 {level}</div>
			</div>
			<div class="stat py-3">
				<div class="stat-title">공개키</div>
				<div class="stat-value text-lg">{formatBytes(info.publicKey ?? 0)}</div>
			</div>
			<div class="stat py-3">
				<div class="stat-title">개인키</div>
				<div class="stat-value text-lg">{formatBytes(info.secretKey ?? 0)}</div>
			</div>
			<div class="stat py-3">
				<div class="stat-title">{family === 'ML-KEM' ? '암호문' : '서명'}</div>
				<div class="stat-value text-lg">{formatBytes((family === 'ML-KEM' ? info.cipherText : info.signature) ?? 0)}</div>
				<div class="stat-desc">참고: Ed25519 서명 64 B</div>
			</div>
		</div>
	</div>
</section>

{#if key}
	<section class="panel">
		<div class="card-body">
			<div class="flex flex-wrap items-center gap-3">
				<div role="tablist" class="tabs tabs-box tabs-sm">
					<button role="tab" aria-selected={format === 'pem'} class={['tab', { 'tab-active': format === 'pem' }]} onclick={() => (format = 'pem')}>PEM</button>
					<button role="tab" aria-selected={format === 'raw'} class={['tab', { 'tab-active': format === 'raw' }]} onclick={() => (format = 'raw')}>Raw</button>
					{#if key.jwk}
						<button role="tab" aria-selected={format === 'jwk'} class={['tab', { 'tab-active': format === 'jwk' }]} onclick={() => (format = 'jwk')}>JWK</button>
					{/if}
				</div>
				{#if format === 'raw'}
					<div role="tablist" class="tabs tabs-box tabs-xs">
						<button role="tab" aria-selected={rawEnc === 'hex'} class={['tab', { 'tab-active': rawEnc === 'hex' }]} onclick={() => (rawEnc = 'hex')}>hex</button>
						<button role="tab" aria-selected={rawEnc === 'base64'} class={['tab', { 'tab-active': rawEnc === 'base64' }]} onclick={() => (rawEnc = 'base64')}>base64</button>
					</div>
				{:else if format === 'jwk'}
					<span class="text-base-content/70 text-sm">kty "AKP" — <span class="badge badge-warning badge-soft badge-xs">IETF draft</span> draft-ietf-cose-dilithium</span>
				{/if}
			</div>

			{#each outputs as o (o.title)}
				<fieldset class="fieldset">
					<legend class="fieldset-legend flex w-full items-center gap-2">
						<span class="flex-1">
							{o.title}
							{#if o.secret}<span class="badge badge-error badge-soft badge-xs ml-1">비밀</span>{/if}
						</span>
						{#if o.filename}
							<button class="btn btn-xs btn-ghost border-base-300" onclick={() => download(o)}>⬇ {o.filename}</button>
						{/if}
						<CopyButton text={o.text} />
					</legend>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre class="output pq-output max-h-56 overflow-auto" tabindex="0" aria-label={o.title}>{o.text}</pre>
					{#if o.note}<p class="label">{o.note}</p>{/if}
				</fieldset>
			{/each}
		</div>
	</section>

	<section class="panel">
		<div class="card-body">
			<h2 class="card-title">{key.family === 'ML-KEM' ? '캡슐화 테스트' : '서명 테스트'}</h2>
			{#if key.family === 'ML-KEM'}
				<p class="text-base-content/70 text-sm">공개키로 무작위 공유 비밀을 캡슐화하고, 개인키로 디캡슐화해서 같은 비밀이 나오는지 확인합니다.</p>
				<div>
					<button class="btn btn-sm" onclick={runTest} disabled={testing}>
						{#if testing}<span class="loading loading-spinner loading-xs"></span>{/if}캡슐화 → 디캡슐화
					</button>
				</div>
				{#if kemResult}
					<div class="grid gap-3 lg:grid-cols-2">
						<fieldset class="fieldset">
							<legend class="fieldset-legend">공유 비밀 (송신 측)</legend>
							<div class="output">{hex(kemResult.sharedSecret)}</div>
						</fieldset>
						<fieldset class="fieldset">
							<legend class="fieldset-legend">복원한 공유 비밀 (수신 측)</legend>
							<div class="output">{hex(kemResult.recovered)}</div>
						</fieldset>
					</div>
					<div class="flex items-center gap-2">
						{#if kemResult.match}<span class="badge badge-success badge-soft">✓ 일치</span>{:else}<span class="badge badge-error badge-soft">✗ 불일치</span>{/if}
						<span class="text-base-content/70 text-sm">암호문 {formatBytes(kemResult.cipherText.length)}</span>
					</div>
				{/if}
			{:else}
				<div class="join w-full">
					<input type="text" class="input join-item flex-1" bind:value={message} aria-label="서명할 메시지" />
					<button class="btn join-item" onclick={runTest} disabled={testing}>
						{#if testing}<span class="loading loading-spinner loading-xs"></span>{/if}서명 → 검증
					</button>
				</div>
				{#if key.family === 'SLH-DSA' && slhVariant === 's'}
					<p class="text-base-content/70 text-xs">s 변형은 서명이 작은 대신 느립니다 (수 초 걸릴 수 있음).</p>
				{/if}
				{#if sigResult}
					<div class="flex items-center gap-2">
						{#if sigResult.valid}<span class="badge badge-success badge-soft">✓ 서명 검증 성공</span>{:else}<span class="badge badge-error badge-soft">✗ 검증 실패</span>{/if}
						<span class="text-base-content/70 text-sm">서명 {formatBytes(sigResult.signature.length)} · {sigResult.ms.toFixed(0)} ms</span>
						<span class="flex-1"></span>
						<CopyButton text={bytesToBase64(sigResult.signature)} label="서명 복사 (base64)" />
					</div>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre class="output max-h-32 overflow-auto" tabindex="0" aria-label="서명 (Base64)">{bytesToBase64(sigResult.signature)}</pre>
				{/if}
			{/if}
		</div>
	</section>
{/if}
