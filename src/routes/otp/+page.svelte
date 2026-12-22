<script lang="ts">
	import { onMount } from 'svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as O from '#lib/otp.js';
	import { makeQr, qrToSvg } from '#lib/qr.js';

	let type = $state<'totp' | 'hotp'>('totp');
	let secretText = $state('JBSWY3DPEHPK3PXP');
	let algo = $state<O.Algo>('SHA1');
	let digits = $state(6);
	let period = $state(30);
	let counter = $state(0);
	let issuer = $state('Example');
	let account = $state('user@example.com');
	let uriIn = $state('');
	let uriNotes = $state<string[]>([]);
	let uriError = $state('');
	let check = $state('');
	let now = $state(Date.now());

	onMount(() => {
		const id = setInterval(() => (now = Date.now()), 500);
		return () => clearInterval(id);
	});
	onHandoff('otp', (h) => {
		const t = h.text.trim();
		if (/^otpauth:/i.test(t)) {
			uriIn = t;
			readUri();
		} else secretText = t;
	});

	const secret = $derived.by(() => {
		try {
			const b = O.base32Decode(secretText);
			if (!b.length) return { error: '비밀키가 비었습니다' };
			return { bytes: b };
		} catch (e) {
			return { error: (e as Error).message };
		}
	});
	const params = $derived<O.OtpParams | null>(secret.bytes ? { type, secret: secret.bytes, algo, digits, period, counter, issuer: issuer || undefined, account: account || undefined } : null);
	const step = $derived(O.timeStep(now, period));
	const left = $derived(period - (Math.floor(now / 1000) % period));
	let codes = $state<{ prev: string; cur: string; next: string } | null>(null);
	$effect(() => {
		const p = params, s = step;
		if (!p) return void (codes = null);
		const c = p.type === 'totp' ? s : p.counter;
		Promise.all([O.hotp(p.secret, Math.max(0, c - 1), p.digits, p.algo), O.hotp(p.secret, c, p.digits, p.algo), O.hotp(p.secret, c + 1, p.digits, p.algo)]).then(([prev, cur, next]) => (codes = { prev, cur, next }));
	});
	const uri = $derived(params ? O.buildUri(params) : '');
	const qrSvg = $derived(uri ? qrToSvg(makeQr(uri, 'M'), { margin: 2, fg: '#000000', bg: '#ffffff', transparent: false }) : '');
	let verified = $state<{ ok: boolean; offset?: number } | null>(null);
	$effect(() => {
		const p = params, c = check.replace(/\s/g, ''), t = now;
		if (!p || c.length !== p.digits) return void (verified = null);
		O.verify(p, c, t, 2).then((r) => (verified = r));
	});
	function readUri() {
		uriError = '';
		uriNotes = [];
		try {
			const { params: p, notes } = O.parseUri(uriIn);
			type = p.type;
			secretText = O.base32Encode(p.secret);
			algo = p.algo;
			digits = p.digits;
			period = p.period;
			counter = p.counter;
			issuer = p.issuer ?? '';
			account = p.account ?? '';
			uriNotes = notes;
		} catch (e) {
			uriError = (e as Error).message;
		}
	}
	const fmt = (c: string) => (c.length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : c);
</script>

<h1 class="page-title">OTP (TOTP · HOTP)</h1>
<p class="page-lead">Google Authenticator·Microsoft Authenticator 가 보여 주는 6자리 코드를 계산하고, 받은 코드가 맞는지·시계가 몇 칸 어긋났는지 봅니다. otpauth:// 주소와 QR 을 만들고 읽습니다. 비밀키는 브라우저 밖으로 나가지 않습니다.</p>

<div class="grid gap-4 xl:grid-cols-2">
	<section class="panel mb-0">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<div class="join" role="group" aria-label="종류">
					<button class="btn btn-sm join-item {type === 'totp' ? 'btn-primary' : ''}" aria-pressed={type === 'totp'} onclick={() => (type = 'totp')}>TOTP (시간)</button>
					<button class="btn btn-sm join-item {type === 'hotp' ? 'btn-primary' : ''}" aria-pressed={type === 'hotp'} onclick={() => (type = 'hotp')}>HOTP (카운터)</button>
				</div>
				<button class="btn btn-xs btn-ghost border-base-300 ml-auto" id="otp-random" onclick={() => (secretText = O.base32Encode(O.randomSecret()))}>새 비밀키</button>
			</div>
			<label class="flex flex-col gap-1 text-sm"><span>비밀키 (Base32)</span><input id="otp-secret" class="input w-full font-mono" bind:value={secretText} spellcheck="false" autocomplete="off" /></label>
			{#if secret.error}<p class="text-error text-sm" role="alert" id="otp-secret-error">{secret.error}</p>{/if}
			<div class="grid grid-cols-3 gap-2">
				<label class="flex flex-col gap-1 text-sm"><span>알고리즘</span><select class="select select-sm" bind:value={algo}><option>SHA1</option><option>SHA256</option><option>SHA512</option></select></label>
				<label class="flex flex-col gap-1 text-sm"><span>자리수</span><select class="select select-sm" bind:value={digits}><option value={6}>6</option><option value={7}>7</option><option value={8}>8</option></select></label>
				{#if type === 'totp'}
					<label class="flex flex-col gap-1 text-sm"><span>주기 (초)</span><input type="number" min="1" class="input input-sm" bind:value={period} /></label>
				{:else}
					<label class="flex flex-col gap-1 text-sm"><span>카운터</span><input type="number" min="0" class="input input-sm" bind:value={counter} id="otp-counter" /></label>
				{/if}
			</div>
			<div class="grid grid-cols-2 gap-2">
				<label class="flex flex-col gap-1 text-sm"><span>발급자 (issuer)</span><input class="input input-sm" bind:value={issuer} /></label>
				<label class="flex flex-col gap-1 text-sm"><span>계정</span><input class="input input-sm" bind:value={account} /></label>
			</div>
			<label class="flex flex-col gap-1 text-sm">
				<span>otpauth:// 주소 읽기</span>
				<span class="flex gap-2"><input id="otp-uri-in" class="input input-sm flex-1 font-mono" bind:value={uriIn} placeholder="otpauth://totp/Example:user?secret=…" spellcheck="false" /><button class="btn btn-sm" onclick={readUri}>읽기</button></span>
			</label>
			{#if uriError}<p class="text-error text-sm" role="alert">{uriError}</p>{/if}
			{#each uriNotes as n (n)}<p class="text-warning text-sm">{n}</p>{/each}
		</div>
	</section>

	<section class="panel mb-0">
		<div class="card-body gap-3">
			{#if codes && params}
				<div class="flex items-end gap-4">
					<div>
						<p class="text-base-content/60 text-xs">{type === 'totp' ? `지금 코드 (${left}초 남음)` : `카운터 ${counter} 의 코드`}</p>
						<p class="font-mono text-4xl font-bold tracking-widest" id="otp-code">{fmt(codes.cur)}</p>
					</div>
					<CopyButton text={codes.cur} />
				</div>
				{#if type === 'totp'}<progress class="progress progress-primary w-full" value={left} max={period}></progress>{/if}
				<p class="text-base-content/70 font-mono text-sm">이전 {fmt(codes.prev)} · 다음 {fmt(codes.next)}</p>
				<label class="flex flex-col gap-1 text-sm">
					<span>받은 코드 확인</span>
					<input id="otp-check" class="input w-48 font-mono" bind:value={check} inputmode="numeric" placeholder={'0'.repeat(digits)} />
				</label>
				{#if verified}
					<p class="text-sm {verified.ok ? 'text-success' : 'text-error'}" id="otp-verify">
						{#if !verified.ok}맞지 않습니다 (앞뒤 {type === 'totp' ? '2칸' : '20번'}까지 봄). 비밀키·알고리즘·자리수·기기 시계를 확인하세요
						{:else if verified.offset === 0}맞습니다
						{:else if type === 'totp'}맞습니다. 다만 {Math.abs(verified.offset!) * period}초 {verified.offset! < 0 ? '전' : '뒤'} 코드라 기기 시계가 어긋났을 수 있습니다
						{:else}맞습니다. 카운터가 {verified.offset}만큼 앞서 있어 서버 카운터를 {counter + verified.offset! + 1} 로 맞춰야 합니다{/if}
					</p>
				{/if}
				<div class="flex items-start gap-3">
					<div class="w-40 shrink-0 bg-white p-1" id="otp-qr">{@html qrSvg}</div>
					<div class="min-w-0 flex-1">
						<p class="text-base-content/60 text-xs">인증 앱에 등록할 주소 (QR 과 같음)</p>
						<p class="font-mono text-xs break-all" id="otp-uri">{uri}</p>
						<CopyButton text={uri} />
					</div>
				</div>
			{/if}
			<p class="text-base-content/70 text-xs">RFC 4226·6238 의 시험 벡터와 oathtool·pyotp 가 낸 코드로 맞춰 봤습니다. Google Authenticator 는 SHA1·6자리·30초 외의 설정을 무시하는 판이 있습니다.</p>
		</div>
	</section>
</div>
