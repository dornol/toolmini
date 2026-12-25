<script lang="ts">
	import { NEED_KEY_PW } from '#lib/key-messages.js';
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { asyncResult } from '#lib/async-result.svelte.js';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as J from '#lib/jwt.js';

	let tab = $state<'decode' | 'sign'>('decode');

	urlTab(['decode', 'sign'], () => tab, (t) => (tab = t));
	let now = $state(Date.now());
	$effect(() => {
		const id = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(id);
	});

	// ── 디코드 · 검증 ──
	let token = $state('');
	let verifyKey = $state('');
	let verifyEnc = $state<'utf8' | 'base64' | 'hex'>('utf8');

	function decodePart(part: string) {
		return JSON.parse(new TextDecoder().decode(J.unb64url(part)));
	}

	let decoded = $derived.by(() => {
		const t = token.trim();
		if (!t) return null;
		const parts = t.split('.');
		if (parts.length === 5) return { error: '점(.)이 4개인 JWE(암호화된 토큰)입니다 — 키 없이는 내용을 볼 수 없습니다.' };
		if (parts.length !== 3) return { error: 'JWT는 점(.)으로 구분된 3개 부분이어야 합니다.' };
		try {
			const header = decodePart(parts[0]) as Record<string, unknown>;
			// RFC 7797: b64:false 면 가운데가 base64url 이 아닌 내용 그대로이고, 떼어 낸(detached) 토큰은 가운데가 비어 있다
			if (header.b64 === false || parts[1] === '') {
				let payload: Record<string, unknown> = {};
				if (parts[1]) {
					try {
						payload = JSON.parse(parts[1]);
					} catch {
						/* JSON 이 아닌 내용 */
					}
				}
				return { header, payload, note: parts[1] ? 'b64:false 토큰입니다: 가운데는 base64url 이 아닌 내용 그대로입니다.' : '내용을 떼어 낸(detached) 토큰입니다: 가운데가 비어 있고, 내용은 따로 전달됩니다 (RFC 7515 부록 F·RFC 7797).' };
			}
			return { header, payload: decodePart(parts[1]) as Record<string, unknown> };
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
		const s = abs < 60 ? `${abs}초` : abs < 3600 ? `${Math.floor(abs / 60)}분` : abs < 86400 ? `${Math.floor(abs / 3600)}시간` : `${Math.floor(abs / 86400)}일`;
		return diff >= 0 ? `${s} 후` : `${s} 전`;
	}

	let alg = $derived(decoded && !('error' in decoded) ? String(decoded.header.alg ?? '') : '');
	let isHs = $derived(/^HS/.test(alg));

	let verification = $derived.by((): { ok: boolean; note?: string } | { error: string } | null => {
		if (!decoded || 'error' in decoded || !verifyKey.trim()) return null;
		// 떼어 낸 토큰: 서명한 내용이 토큰에 없어 맞는지 알 수 없다 ("불일치"로 보이지 않게)
		if ('note' in decoded && token.trim().split('.')[1] === '') return { error: '내용을 떼어 낸 토큰이라 서명을 확인할 수 없습니다: 따로 받은 내용을 가운데에 넣으세요 (b64:false 면 내용 그대로, 아니면 base64url 로)' };
		try {
			const key = isHs ? J.secretKey(verifyKey, verifyEnc) : J.parseKey(verifyKey, decoded.header.kid as string | undefined).key;
			const ok = J.verifyToken(token, key);
			const weak = J.weakSecret(alg, key);
			return { ok, note: weak ?? undefined };
		} catch (e) {
			return { error: (e as Error).message };
		}
	});

	// 헤더가 담은·가리키는 키 (jwk·x5c·jku·x5u·kid·alg none·HS 에 공개 키): 검증 키를 넣지 않아도 보인다
	const headerIssues = $derived(decoded && !('error' in decoded) ? J.headerFindings(token, verifyKey) : []);
	const LV: Record<string, string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info' };

	// ── 서명 ──
	const nowSec = () => Math.floor(Date.now() / 1000);
	let sAlg = $state<J.Alg>('HS256');
	let sKid = $state('');
	let sPayload = $state(JSON.stringify({ sub: 'user-1', name: '홍길동', roles: ['ADMIN'], iat: nowSec(), exp: nowSec() + 3600 }, null, 2));
	let sKey = $state('');
	let sEnc = $state<'utf8' | 'base64' | 'hex'>('utf8');
	let sIsHs = $derived(sAlg.startsWith('HS'));
	// 풀어야 쓰는 개인 키: 암호 걸린 PKCS#8(ENCRYPTED PRIVATE KEY)은 평문 PEM 으로, OpenSSH 개인키(암호 있음·없음)는 JWK 로.
	// 푸는 모듈은 이때만 불러오고, 입력이 멈춘 뒤 (scrypt·bcrypt 는 무겁다)
	let sKeyPw = $state('');
	const sOpenSsh = $derived(sIsHs ? null : J.openSshEncrypted(sKey));
	// PuTTY .ppk 도: MAC·비밀번호를 확인하고 OpenSSH 키로 바꾼 뒤 JWK 로 (/ssh 키 탭과 같은 ppk-decrypt.ts)
	const sPpk = $derived(sIsHs ? null : J.ppkEncrypted(sKey));
	const sEncrypted = $derived(!sIsHs && (J.isEncryptedPem(sKey) || sOpenSsh === true || sPpk === true));
	const sNeedsDec = $derived(sEncrypted || sOpenSsh !== null || sPpk !== null);
	const sDecReq = $derived(
		!sIsHs && (sOpenSsh === false || sPpk === false || (sEncrypted && sKeyPw)) ? { src: sKey, pw: sKeyPw, kind: sOpenSsh !== null ? 'openssh' : sPpk !== null ? 'ppk' : 'pkcs8' } : null
	);
	const sDecrypted = asyncResult(
		() => sDecReq,
		async (r) => {
			if (r.kind === 'pkcs8') return J.decryptPrivatePem(r.src, r.pw);
			const O = await import('#lib/openssh-jwk.js');
			return JSON.stringify((r.kind === 'openssh' ? O.openSshPrivateJwk : O.ppkPrivateJwk)(r.src, r.pw).jwk);
		},
		(r) => (r.pw ? 300 : 0)
	);

	function setClaim(name: string, offset: number) {
		try {
			const o = JSON.parse(sPayload);
			o[name] = nowSec() + offset;
			sPayload = JSON.stringify(o, null, 2);
		} catch {
			/* JSON이 깨져 있으면 그대로 둔다 */
		}
	}
	function randomSecret() {
		const b = crypto.getRandomValues(new Uint8Array(Number(sAlg.slice(2)) / 8));
		sKey = btoa(String.fromCharCode(...b));
		sEnc = 'base64';
	}

	let signed = $derived.by((): { token: string; pub?: string; jwk?: string; note?: string } | { error: string } | null => {
		if (!sKey.trim()) return null;
		let payload: Record<string, unknown>;
		try {
			payload = JSON.parse(sPayload);
		} catch (e) {
			return { error: `페이로드 JSON 오류: ${(e as Error).message}` };
		}
		try {
			let key: J.Key;
			let kid = sKid.trim() || undefined;
			if (sIsHs) {
				// 키(PEM·OpenSSH·JWK)를 시크릿 칸에 넣었으면 서명하지 않는다: 키 글자를 HMAC 비밀로 쓴 토큰은 공개 키를 아는 누구나 만들 수 있다 (알고리즘 혼동)
				if (/-----BEGIN [A-Z0-9 ]*(KEY|CERTIFICATE)-----|^\s*(ssh-(ed25519|rsa)|ecdsa-sha2-nistp\d+) AAAA|"kty"\s*:\s*"(RSA|EC|OKP)"|^PuTTY-User-Key-File-/m.test(sKey)) {
					const alg = J.signAlgFor(sKey);
					const isPublic = /PUBLIC KEY-----|CERTIFICATE-----|^\s*(ssh-|ecdsa-)/.test(sKey) || (/"kty"/.test(sKey) && !/"d"\s*:/.test(sKey));
					const how = isPublic
						? `공개 키로는 서명할 수 없으니 짝인 개인 키를 넣고 알고리즘을 ${alg ?? '키에 맞는 것'}(으)로 바꾸세요`
						: `이 키로 서명하려면 알고리즘을 ${alg ?? 'RS256·ES256·EdDSA 중 키에 맞는 것'}(으)로 바꾸세요`;
					return { error: `${sAlg} 시크릿 칸에 ${isPublic ? '공개 ' : ''}키가 들어 있습니다. 키 글자를 HMAC 비밀로 쓰면 그 키를 아는 누구나 같은 토큰을 만듭니다. ${how}` };
				}
				key = J.secretKey(sKey, sEnc);
			}
			else {
				let keyText = sKey;
				if (sNeedsDec) {
					const d = sDecrypted.current;
					if (sEncrypted && !sKeyPw) return { error: NEED_KEY_PW };
					if (!d) return { error: '키를 푸는 중…' };
					if (d.error !== undefined) return { error: d.error };
					keyText = d.value;
				}
				const p = J.parseKey(keyText);
				key = p.key;
				kid ??= p.kid;
				if (!J.isPrivate(key)) return { error: '공개 키로는 서명할 수 없습니다 — 개인 키를 넣으세요' };
				if (!J.algsFor(key).includes(sAlg)) return { error: `${J.describeKey(key)}로는 ${sAlg} 서명을 할 수 없습니다. 가능한 알고리즘: ${J.algsFor(key).join(', ')}` };
			}
			const header: Record<string, unknown> = { alg: sAlg, typ: 'JWT', ...(kid ? { kid } : {}) };
			const tok = J.encode(header, payload, key);
			if (key.kty === 'oct') return { token: tok, note: J.weakSecret(sAlg, key) ?? undefined };
			return { token: tok, pub: J.publicPem(key), jwk: JSON.stringify({ keys: [{ ...J.toJwk(J.publicOf(key), kid), alg: sAlg, use: 'sig' }] }, null, 2) };
		} catch (e) {
			return { error: (e as Error).message };
		}
	});

	function openInDecoder() {
		if (signed && 'token' in signed) {
			token = signed.token;
			verifyKey = sIsHs ? sKey : (signed.pub ?? '');
			verifyEnc = sEnc;
			tab = 'decode';
		}
	}

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('jwt', (h) => {
		if (h.target === 'sign') {
			tab = 'sign';
			sKey = h.text;
			// 키에 맞는 알고리즘으로 (HS256 그대로면 키 글자를 HMAC 비밀로 써 버린다). 암호 걸린 PKCS#8 은 풀기 전엔 몰라 RS256 으로 두고 안내에 맡긴다
			const alg = J.signAlgFor(h.text);
			if (alg) sAlg = alg;
			else if (sAlg.startsWith('HS') && /PRIVATE KEY-----/.test(h.text)) sAlg = 'RS256';
		} else token = h.text.trim().replace(/^Bearer\s+/i, '');
	});
</script>

<h1 class="page-title">JWT 디코더 · 서명</h1>
<p class="page-lead">토큰을 풀어 보고, 시크릿이나 공개 키(PEM·JWK·JWKS)로 서명을 검증하고, 직접 서명한 토큰을 만듭니다. 토큰과 키는 브라우저 밖으로 나가지 않습니다.</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" class={['tab', { 'tab-active': tab === 'decode' }]} aria-selected={tab === 'decode'} onclick={() => (tab = 'decode')}>디코드 · 검증</button>
	<button role="tab" class={['tab', { 'tab-active': tab === 'sign' }]} aria-selected={tab === 'sign'} onclick={() => (tab = 'sign')}>서명 · 생성</button>
</div>

{#if tab === 'decode'}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<fieldset class="fieldset">
				<legend class="fieldset-legend">JWT</legend>
				<textarea
					id="tok"
					aria-label="JWT"
					class="textarea w-full font-mono {decoded && 'error' in decoded ? 'textarea-error' : ''}"
					bind:value={token}
					rows="4"
					placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
				></textarea>
				{#if decoded && 'error' in decoded}<p class="label text-error">{decoded.error}</p>
				{:else if decoded && 'note' in decoded && decoded.note}<p class="label text-info" id="jwt-detached-note">{decoded.note}</p>{/if}
			</fieldset>
		</div>
	</section>

	{#if decoded && !('error' in decoded)}
		{const exp = $derived(typeof decoded.payload.exp === 'number' ? decoded.payload.exp : null)}
		{const times = $derived(timeClaims.filter((c) => typeof decoded.payload[c] === 'number'))}
		<div class="mb-4 flex flex-wrap gap-2">
			<span class="badge badge-neutral">alg: {alg}</span>
			{#if decoded.header.kid}<span class="badge badge-ghost">kid: {String(decoded.header.kid)}</span>{/if}
			{#if alg === 'none'}<span class="badge badge-error badge-soft">서명 없음 (alg: none)</span>{/if}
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
						<pre class="output overflow-x-auto" data-part={title}>{JSON.stringify(obj, null, 2)}</pre>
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
								{const v = $derived(decoded.payload[c] as number)}
								<tr><th class="w-24">{c}</th><td>{fmtTime(v)}</td><td class="text-base-content/70">{relative(v)}</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			</section>
		{/if}

		<section class="panel">
			<div class="card-body">
				<h2 class="card-title">서명 검증</h2>
				{#if isHs}
					<div class="flex flex-wrap gap-2">
						<input type="text" class="input min-w-0 flex-1 font-mono" bind:value={verifyKey} placeholder="{alg} 시크릿" aria-label="시크릿" id="verify-key" />
						<select class="select w-auto" bind:value={verifyEnc} aria-label="시크릿 형식">
							<option value="utf8">문자열 그대로</option>
							<option value="base64">Base64 디코딩</option>
							<option value="hex">16진수</option>
						</select>
					</div>
					<p class="text-base-content/70 text-xs">Spring의 jjwt 예제처럼 시크릿을 Base64로 적어 두고 디코딩해서 쓰는 경우가 많습니다. 검증이 안 되면 형식을 바꿔 보세요.</p>
				{:else}
					<textarea
						class="textarea h-36 w-full font-mono text-xs"
						bind:value={verifyKey}
						placeholder={'공개 키 PEM, 인증서, JWK 또는 JWKS({"keys":[…]}) — JWKS면 토큰의 kid로 키를 고릅니다'}
						aria-label="검증 키"
						id="verify-key"
						spellcheck="false"
					></textarea>
				{/if}
				<div id="verify-result">
					{#if verification && 'error' in verification}<p class="text-error text-sm">{verification.error}</p>
					{:else if verification?.ok}<span class="badge badge-success badge-soft">✓ 서명 일치</span>
					{:else if verification}<span class="badge badge-error badge-soft">✗ 서명 불일치</span>{/if}
					{#if verification && 'note' in verification && verification.note}<p class="text-warning text-sm">{verification.note}</p>{/if}
				</div>
				{#if headerIssues.length}
					<ul class="flex flex-col gap-2" id="jwt-header-issues" aria-label="헤더 점검">
						{#each headerIssues as f, i (i)}
							<li role={f.level === 'info' ? undefined : 'alert'} class={['alert alert-soft py-2 text-sm', LV[f.level]]}>
								<div><div class="font-semibold">{f.title}</div><div class="text-xs">{f.detail}</div></div>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		</section>
	{/if}
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<div class="grid gap-4 lg:grid-cols-2">
				<div class="flex flex-col gap-2">
					<div class="flex flex-wrap items-end gap-2">
						<label class="form-control">
							<span class="label-text text-sm">알고리즘</span>
							<select class="select select-sm w-auto" bind:value={sAlg} id="sign-alg">
								{#each J.ALGS as a (a)}<option value={a}>{a}</option>{/each}
							</select>
						</label>
						<label class="form-control">
							<span class="label-text text-sm">kid (선택)</span>
							<input class="input input-sm w-40" bind:value={sKid} aria-label="kid" />
						</label>
					</div>
					<div class="flex flex-wrap items-center gap-1">
						<span class="mr-1 text-sm font-semibold">페이로드</span>
						<button class="btn btn-xs btn-ghost border-base-300" onclick={() => setClaim('iat', 0)}>iat = 지금</button>
						<button class="btn btn-xs btn-ghost border-base-300" onclick={() => setClaim('exp', 3600)}>exp +1시간</button>
						<button class="btn btn-xs btn-ghost border-base-300" onclick={() => setClaim('exp', 86400)}>exp +1일</button>
						<button class="btn btn-xs btn-ghost border-base-300" onclick={() => setClaim('exp', -60)}>만료된 토큰</button>
					</div>
					<textarea class="textarea h-52 w-full font-mono text-sm" bind:value={sPayload} aria-label="페이로드 JSON" id="sign-payload" spellcheck="false"></textarea>
				</div>
				<div class="flex flex-col gap-2">
					<span class="text-sm font-semibold">{sIsHs ? '시크릿' : '개인 키 (PEM 또는 JWK)'}</span>
					{#if sIsHs}
						<div class="flex flex-wrap gap-2">
							<input class="input input-sm min-w-0 flex-1 font-mono" bind:value={sKey} aria-label="시크릿" id="sign-key" />
							<select class="select select-sm w-auto" bind:value={sEnc} aria-label="시크릿 형식">
								<option value="utf8">문자열 그대로</option>
								<option value="base64">Base64 디코딩</option>
								<option value="hex">16진수</option>
							</select>
							<button class="btn btn-sm btn-ghost border-base-300" onclick={randomSecret}>무작위 생성</button>
						</div>
					{:else}
						<textarea
							class="textarea h-52 w-full font-mono text-xs"
							bind:value={sKey}
							placeholder="-----BEGIN PRIVATE KEY-----"
							aria-label="개인 키"
							id="sign-key"
							spellcheck="false"
						></textarea>
						{#if sEncrypted}
							<label class="flex items-center gap-2 text-sm">
								<span class="whitespace-nowrap">키 비밀번호</span>
								<input type="password" class="input input-sm min-w-0 flex-1" bind:value={sKeyPw} id="sign-key-pw" autocomplete="off" />
							</label>
						{/if}
						<p class="text-base-content/70 text-xs">PKCS#8(암호 걸린 것도: PBKDF2·scrypt × AES·3DES)·PKCS#1(RSA)·SEC1(EC) PEM, OpenSSH 개인키(id_ed25519·id_ecdsa·id_rsa, 암호 걸린 것도), PuTTY .ppk(v2·v3, 암호 걸린 것도) 또는 JWK. 키와 비밀번호는 브라우저 밖으로 나가지 않습니다. 키가 없으면 <a class="link" href="../keypair/">비대칭키 생성기</a>에서 만드세요.</p>
					{/if}
				</div>
			</div>
		</div>
	</section>

	{#if signed}
		<section class="panel">
			<div class="card-body">
				{#if 'error' in signed}
					<p class="text-error text-sm" role="alert" id="sign-error">{signed.error}</p>
				{:else}
					<div class="flex flex-wrap items-center gap-2">
						<h2 class="card-title flex-1">토큰</h2>
						<button class="btn btn-xs btn-ghost border-base-300" onclick={openInDecoder}>디코드 탭에서 열기</button>
						<CopyButton text={signed.token} />
					</div>
					<pre class="output break-all whitespace-pre-wrap" id="signed-token">{signed.token}</pre>
					{#if signed.note}<p class="text-warning text-sm">{signed.note}</p>{/if}
					{#if signed.pub}
						<div class="grid gap-4 lg:grid-cols-2">
							<div>
								<div class="flex items-center"><h3 class="flex-1 text-sm font-semibold">검증용 공개 키 (PEM)</h3><CopyButton text={signed.pub} /></div>
								<pre class="output overflow-x-auto text-xs">{signed.pub}</pre>
							</div>
							<div>
								<div class="flex items-center"><h3 class="flex-1 text-sm font-semibold">JWKS</h3><CopyButton text={signed.jwk ?? ''} /></div>
								<pre class="output overflow-x-auto text-xs" id="signed-jwks">{signed.jwk}</pre>
							</div>
						</div>
						<p class="text-base-content/70 text-xs">Spring Security 리소스 서버라면 JWKS를 jwk-set-uri로, PEM을 public-key-location으로 쓸 수 있습니다.</p>
					{/if}
				{/if}
			</div>
		</section>
	{/if}
{/if}
