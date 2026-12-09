<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import { createHMAC, createSHA256, createSHA384, createSHA512 } from 'hash-wasm';
	import { base64ToBytes, bytesToBase64, toUrlSafe } from '#lib/utils.js';

	// WebCrypto(crypto.subtle)는 https에서만 동작하므로 hash-wasm으로 HMAC 계산
	const hashers = { '256': createSHA256, '384': createSHA384, '512': createSHA512 } as const;

	let token = $state('');
	let secret = $state('');
	let now = $state(Date.now());

	$effect(() => {
		const id = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(id);
	});

	function decodePart(part: string) {
		return JSON.parse(new TextDecoder().decode(base64ToBytes(part)));
	}

	let decoded = $derived.by(() => {
		const t = token.trim();
		if (!t) return null;
		const parts = t.split('.');
		if (parts.length !== 3) return { error: 'JWT는 점(.)으로 구분된 3개 부분이어야 합니다.' };
		try {
			return {
				header: decodePart(parts[0]) as Record<string, unknown>,
				payload: decodePart(parts[1]) as Record<string, unknown>,
				signingInput: `${parts[0]}.${parts[1]}`,
				signature: parts[2]
			};
		} catch (e) {
			return { error: `디코딩 실패: ${e instanceof Error ? e.message : e}` };
		}
	});

	const timeClaims = ['exp', 'iat', 'nbf', 'auth_time'];
	function fmtTime(sec: number) {
		const d = new Date(sec * 1000);
		return `${d.toLocaleString('ko-KR')} (${d.toISOString()})`;
	}
	function relative(sec: number) {
		const diff = Math.round(sec - now / 1000);
		const abs = Math.abs(diff);
		const s =
			abs < 60 ? `${abs}초` : abs < 3600 ? `${Math.floor(abs / 60)}분` : abs < 86400 ? `${Math.floor(abs / 3600)}시간` : `${Math.floor(abs / 86400)}일`;
		return diff >= 0 ? `${s} 후` : `${s} 전`;
	}

	// HS256/384/512 서명 검증
	let verify = $state<boolean | null>(null);
	let verifyNote = $state('');
	$effect(() => {
		const d = decoded;
		const key = secret;
		verify = null;
		verifyNote = '';
		if (!d || 'error' in d || !key) return;
		const alg = String(d.header.alg ?? '');
		const m = /^HS(256|384|512)$/.exec(alg);
		if (!m) {
			verifyNote = `${alg || '알 수 없는'} 알고리즘은 시크릿 검증을 지원하지 않습니다 (HS256/384/512만).`;
			return;
		}
		(async () => {
			const h = await createHMAC(hashers[m[1] as keyof typeof hashers](), key);
			h.init();
			h.update(d.signingInput);
			const sig = h.digest('binary');
			if (decoded === d && secret === key) verify = toUrlSafe(bytesToBase64(sig)) === d.signature.replace(/=+$/, '');
		})();
	});
</script>

<h1 class="page-title">JWT 디코더</h1>
<p class="page-lead">토큰은 브라우저 밖으로 나가지 않습니다. 운영 토큰도 안심하고 붙여넣으세요.</p>

<section class="panel">
	<div class="card-body">
		<fieldset class="fieldset">
			<legend class="fieldset-legend">JWT</legend>
			<textarea
				id="tok"
				class="textarea w-full font-mono {decoded && 'error' in decoded ? 'textarea-error' : ''}"
				bind:value={token}
				rows="4"
				placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
			></textarea>
			{#if decoded && 'error' in decoded}<p class="label text-error">{decoded.error}</p>{/if}
		</fieldset>
	</div>
</section>

{#if decoded && !('error' in decoded)}
	{@const exp = typeof decoded.payload.exp === 'number' ? decoded.payload.exp : null}
	{@const times = timeClaims.filter((c) => typeof decoded.payload[c] === 'number')}
	<div class="mb-4 flex flex-wrap gap-2">
		<span class="badge badge-neutral">alg: {String(decoded.header.alg)}</span>
		{#if exp !== null}
			{#if exp * 1000 < now}
				<span class="badge badge-error badge-soft">만료됨 · {relative(exp)}</span>
			{:else}
				<span class="badge badge-success badge-soft">유효 · {relative(exp)} 만료</span>
			{/if}
		{:else}
			<span class="badge badge-warning badge-soft">exp 없음</span>
		{/if}
	</div>

	<div class="grid gap-4 lg:grid-cols-2">
		{#each [['Header', decoded.header], ['Payload', decoded.payload]] as const as [title, obj] (title)}
			<section class="panel">
				<div class="card-body">
					<div class="flex items-center">
						<h2 class="card-title flex-1">{title}</h2>
						<CopyButton text={JSON.stringify(obj, null, 2)} />
					</div>
					<pre class="output overflow-x-auto">{JSON.stringify(obj, null, 2)}</pre>
				</div>
			</section>
		{/each}
	</div>

	{#if times.length}
		<section class="panel">
			<div class="card-body">
				<h2 class="card-title">시간 클레임</h2>
				<table class="table table-sm">
					<tbody>
						{#each times as c (c)}
							{@const v = decoded.payload[c] as number}
							<tr><th class="w-24">{c}</th><td>{fmtTime(v)}</td><td class="text-base-content/60">{relative(v)}</td></tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>
	{/if}

	<section class="panel">
		<div class="card-body">
			<h2 class="card-title">서명 검증 (HMAC)</h2>
			<input type="text" class="input w-full" bind:value={secret} placeholder="HS256/384/512 시크릿" />
			{#if verify === true}<div><span class="badge badge-success badge-soft">✓ 서명 일치</span></div>
			{:else if verify === false}<div><span class="badge badge-error badge-soft">✗ 서명 불일치</span></div>{/if}
			{#if verifyNote}<p class="text-base-content/60 text-sm">{verifyNote}</p>{/if}
		</div>
	</section>
{/if}
