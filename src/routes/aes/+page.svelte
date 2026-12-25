<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { onHandoff } from '#lib/handoff.js';
	import { untrack } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import { MODES, KDFS, OPENSSL_DEFAULT_ITER, TAG_LEN, modeInfo, encrypt, decrypt, opensslEncrypt, opensslDecrypt, opensslCommand, type Mode, type OsslMode, type Kdf } from '#lib/aes.js';
	import { parseHex, toHex, decodeText } from '#lib/bytes.js';
	import { bytesToBase64, base64ToBytes } from '#lib/utils.js';

	type Fmt = 'hex' | 'base64' | 'text';
	type BinFmt = 'hex' | 'base64';

	let tab = $state<'raw' | 'openssl'>('raw');

	urlTab(['raw', 'openssl'], () => tab, (t) => (tab = t));
	let dir = $state<'enc' | 'dec'>('enc');

	const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));

	function toBytes(s: string, fmt: Fmt): Uint8Array {
		if (fmt === 'text') return new TextEncoder().encode(s);
		if (fmt === 'hex') return parseHex(s);
		const clean = s.replace(/\s/g, '');
		if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(clean)) throw new Error('Base64가 아닌 문자가 있습니다');
		return base64ToBytes(clean);
	}
	const fromBytes = (b: Uint8Array, fmt: BinFmt) => (fmt === 'hex' ? toHex(b, '') : bytesToBase64(b));
	/** 붙여넣은 암호문이 hex인지 base64인지 추정 */
	const guessBin = (s: string): BinFmt => (/^[0-9a-fA-F\s]+$/.test(s.trim()) && s.replace(/\s/g, '').length % 2 === 0 ? 'hex' : 'base64');
	const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

	// ── 키 직접 지정 ──
	let mode = $state<Mode>('gcm');
	let keyFmt = $state<Fmt>('hex');
	let key = $state(toHex(rand(32), ''));
	let ivFmt = $state<Fmt>('hex');
	let iv = $state(toHex(rand(12), ''));
	let freshIv = $state(true);
	let aad = $state('');
	let padding = $state(true);
	let prefixIv = $state(true);
	let outFmt = $state<BinFmt>('base64');
	let plaintext = $state('안녕하세요, AES!');
	let ciphertext = $state('');
	let rawOut = $state('');
	let rawPlain = $state<Uint8Array | null>(null);
	let rawError = $state('');

	let info = $derived(modeInfo(mode));
	let keyLen = $derived.by(() => {
		try {
			return toBytes(key, keyFmt).length;
		} catch {
			return -1;
		}
	});

	$effect(() => {
		// 모드가 바뀌면 IV 길이·키 길이를 맞춰 새로 만든다 (mode에만 반응)
		const m = modeInfo(mode);
		untrack(() => resetForMode(m));
	});

	function resetForMode(m: ReturnType<typeof modeInfo>) {
		if (m.ivLen) {
			iv = fromBytes(rand(m.ivLen), ivFmt === 'text' ? 'hex' : ivFmt);
			if (ivFmt === 'text') ivFmt = 'hex';
		}
		if (!m.keyLens.includes(keyLen)) {
			key = toHex(rand(m.keyLens.at(-1)!), '');
			keyFmt = 'hex';
		}
		if (!m.padding) padding = true;
		rawOut = '';
		rawPlain = null;
		rawError = '';
	}

	function newKey(bytes: number) {
		key = fromBytes(rand(bytes), keyFmt === 'text' ? 'hex' : keyFmt);
		if (keyFmt === 'text') keyFmt = 'hex';
	}
	function newIv() {
		iv = fromBytes(rand(info.ivLen), ivFmt === 'text' ? 'hex' : ivFmt);
		if (ivFmt === 'text') ivFmt = 'hex';
	}

	function runRaw() {
		rawError = '';
		rawOut = '';
		rawPlain = null;
		try {
			const k = toBytes(key, keyFmt);
			const a = info.aead && aad ? new TextEncoder().encode(aad) : undefined;
			if (dir === 'enc') {
				if (freshIv && info.ivLen) newIv();
				const ivb = info.ivLen ? toBytes(iv, ivFmt) : new Uint8Array();
				const ct = encrypt(mode, k, ivb, new TextEncoder().encode(plaintext), a, padding);
				const out = prefixIv && info.ivLen ? new Uint8Array([...ivb, ...ct]) : ct;
				rawOut = fromBytes(out, outFmt);
			} else {
				let data = toBytes(ciphertext, guessBin(ciphertext));
				let ivb: Uint8Array = new Uint8Array();
				if (info.ivLen) {
					if (prefixIv) {
						if (data.length < info.ivLen) throw new Error('암호문이 IV보다 짧습니다');
						ivb = data.slice(0, info.ivLen);
						data = data.slice(info.ivLen);
						iv = fromBytes(ivb, 'hex');
						ivFmt = 'hex';
					} else ivb = toBytes(iv, ivFmt);
				}
				rawPlain = decrypt(mode, k, ivb, data, a, padding);
			}
		} catch (e) {
			rawError = errMsg(e);
		}
	}

	let layout = $derived(
		[prefixIv && info.ivLen ? `IV(${info.ivLen})` : '', '암호문', info.aead ? `태그(${TAG_LEN})` : ''].filter(Boolean).join(' ‖ ')
	);

	// ── OpenSSL 호환 ──
	let oMode = $state<OsslMode>('cbc');
	let oBits = $state<128 | 192 | 256>(256);
	let kdf = $state<Kdf>('pbkdf2-sha256');
	let iter = $state(OPENSSL_DEFAULT_ITER);
	let password = $state('');
	let oPlain = $state('openssl과 호환되는 암호문입니다.');
	let oCipher = $state('');
	let oOut = $state('');
	let oDecoded = $state<Uint8Array | null>(null);
	let oDerived = $state<{ key: string; iv: string; salt: string } | null>(null);
	let oError = $state('');
	let oBusy = $state(false);

	let oParams = $derived({ mode: oMode, keyBits: oBits, kdf, iter: kdf.startsWith('pbkdf2') ? iter : 1 });
	let command = $derived(opensslCommand(oParams, dir === 'dec', password || 'PASSWORD'));

	async function runOpenssl() {
		oError = '';
		oOut = '';
		oDecoded = null;
		oDerived = null;
		if (!password) {
			oError = '비밀번호를 입력하세요';
			return;
		}
		oBusy = true;
		await new Promise((r) => setTimeout(r, 20));
		try {
			if (dir === 'enc') {
				const r = opensslEncrypt(oParams, password, new TextEncoder().encode(oPlain));
				oOut = bytesToBase64(r.data);
				oDerived = { key: toHex(r.key, ''), iv: toHex(r.iv, ''), salt: toHex(r.salt, '') };
			} else {
				const data = toBytes(oCipher, guessBin(oCipher));
				const r = opensslDecrypt(oParams, password, data);
				oDecoded = r.plaintext;
				oDerived = { key: toHex(r.key, ''), iv: toHex(r.iv, ''), salt: toHex(r.salt, '') };
			}
		} catch (e) {
			oError = errMsg(e);
		} finally {
			oBusy = false;
		}
	}

	$effect(() => {
		void [tab, dir];
		rawOut = '';
		rawPlain = null;
		rawError = '';
		oOut = '';
		oDecoded = null;
		oDerived = null;
		oError = '';
	});

	function sendToDecrypt() {
		if (tab === 'raw') ciphertext = rawOut;
		else oCipher = oOut;
		dir = 'dec';
	}

	// 홈 화면에서 넘긴 openssl enc 암호문 (U2FsdGVkX1…) → 비밀번호만 넣으면 풀리게
	onHandoff('aes', (h) => {
		tab = 'openssl';
		dir = 'dec';
		oCipher = h.text.trim();
	});
</script>

{#snippet plainView(b: Uint8Array)}
	{const text = $derived(decodeText(b, 'utf-8'))}
	<fieldset class="fieldset">
		<legend class="fieldset-legend flex w-full items-center gap-2">
			<span class="flex-1">평문 {text === null ? '(UTF-8이 아니어서 hex로 표시)' : ''}</span>
			<CopyButton text={text ?? toHex(b)} />
		</legend>
		<div class="output plain-out border-success/40 border">{text ?? toHex(b)}</div>
	</fieldset>
{/snippet}

<h1 class="page-title">AES 암호화</h1>
<p class="page-lead">AES-GCM · CBC · CTR · ECB와 ChaCha20-Poly1305로 암호화·복호화합니다. 비밀번호 모드는 <code>openssl enc</code>와 서로 호환됩니다. 모든 연산은 브라우저 안에서만 일어납니다.</p>

<div class="flex flex-wrap items-end gap-4">
	<div role="tablist" class="tabs tabs-lift">
		<button role="tab" aria-selected={tab === 'raw'} class={['tab', { 'tab-active': tab === 'raw' }]} onclick={() => (tab = 'raw')}>키 직접 지정</button>
		<button role="tab" aria-selected={tab === 'openssl'} class={['tab', { 'tab-active': tab === 'openssl' }]} onclick={() => (tab = 'openssl')}>비밀번호 (OpenSSL 호환)</button>
	</div>
	<span class="flex-1"></span>
	<div class="join mb-1">
		<button class="btn btn-sm join-item {dir === 'enc' ? 'btn-primary' : ''}" onclick={() => (dir = 'enc')}>🔒 암호화</button>
		<button class="btn btn-sm join-item {dir === 'dec' ? 'btn-primary' : ''}" onclick={() => (dir = 'dec')}>🔓 복호화</button>
	</div>
</div>

{#if tab === 'raw'}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<div class="grid gap-4 lg:grid-cols-2">
				<div>
					<fieldset class="fieldset">
						<legend class="fieldset-legend">알고리즘</legend>
						<select id="mode" aria-label="알고리즘" class="select w-full" bind:value={mode}>
							{#each MODES as m (m.id)}<option value={m.id}>{m.label}{m.id === 'ecb' ? ' ⚠' : ''}</option>{/each}
						</select>
						<p class="label whitespace-normal {mode === 'ecb' ? 'text-warning' : ''}">{info.note}</p>
						<p class="label">Java: <code class="java-transform">Cipher.getInstance("{info.java(padding)}")</code></p>
					</fieldset>

					<fieldset class="fieldset">
						<legend class="fieldset-legend flex w-full items-center gap-2">
							<span class="flex-1">키
								{#if keyLen > 0}<span class="badge badge-sm {info.keyLens.includes(keyLen) ? 'badge-success' : 'badge-error'} badge-soft key-len">{keyLen}바이트 · {keyLen * 8}bit</span>{/if}
							</span>
							{#each info.keyLens as n (n)}
								<button class="btn btn-xs btn-ghost border-base-300" onclick={() => newKey(n)}>랜덤 {n * 8}</button>
							{/each}
						</legend>
						<div class="join w-full">
							<select class="select join-item w-28" bind:value={keyFmt} aria-label="키 형식">
								<option value="hex">Hex</option><option value="base64">Base64</option><option value="text">텍스트</option>
							</select>
							<input id="key" type="text" aria-label="키" class="input join-item flex-1 font-mono text-sm" bind:value={key} spellcheck="false" />
						</div>
						{#if keyFmt === 'text'}<p class="label text-warning whitespace-normal">텍스트를 그대로 키로 쓰면 무작위성이 낮습니다. 비밀번호라면 "비밀번호" 탭(PBKDF2)을 쓰세요.</p>{/if}
					</fieldset>

					{#if info.ivLen}
						<fieldset class="fieldset">
							<legend class="fieldset-legend flex w-full items-center gap-2">
								<span class="flex-1">{info.aead ? 'Nonce' : 'IV'} <span class="text-base-content/70 font-normal">{info.ivLen}바이트</span></span>
								<button class="btn btn-xs btn-ghost border-base-300" onclick={newIv}>랜덤</button>
							</legend>
							<div class="join w-full">
								<select class="select join-item w-28" bind:value={ivFmt} aria-label="IV 형식">
									<option value="hex">Hex</option><option value="base64">Base64</option><option value="text">텍스트</option>
								</select>
								<input id="iv" type="text" aria-label="IV" class="input join-item flex-1 font-mono text-sm" bind:value={iv} spellcheck="false" disabled={dir === 'dec' && prefixIv} />
							</div>
							{#if dir === 'enc'}
								<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={freshIv} /> 암호화할 때마다 새 {info.aead ? 'nonce' : 'IV'} 생성</label>
							{:else if prefixIv}
								<p class="label">암호문 앞 {info.ivLen}바이트에서 읽습니다</p>
							{/if}
						</fieldset>
					{/if}
				</div>

				<div>
					{#if info.aead}
						<fieldset class="fieldset">
							<legend class="fieldset-legend">AAD <span class="text-base-content/70 font-normal">추가 인증 데이터 (선택, UTF-8)</span></legend>
							<input id="aad" aria-label="AAD" type="text" class="input w-full font-mono text-sm" bind:value={aad} placeholder="암호화되지 않지만 변조는 감지됨" />
						</fieldset>
					{/if}
					{#if info.padding}
						<fieldset class="fieldset">
							<legend class="fieldset-legend">패딩</legend>
							<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={padding} /> PKCS#7 (Java의 PKCS5Padding)</label>
						</fieldset>
					{/if}
					<fieldset class="fieldset">
						<legend class="fieldset-legend">암호문 형식</legend>
						{#if info.ivLen}
							<label class="label text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={prefixIv} /> IV를 암호문 앞에 붙이기</label>
						{/if}
						<p class="label font-mono">{layout}</p>
						{#if dir === 'enc'}
							<div class="join">
								<button class="btn btn-xs join-item {outFmt === 'base64' ? 'btn-neutral' : ''}" onclick={() => (outFmt = 'base64')}>Base64</button>
								<button class="btn btn-xs join-item {outFmt === 'hex' ? 'btn-neutral' : ''}" onclick={() => (outFmt = 'hex')}>Hex</button>
							</div>
						{/if}
					</fieldset>
				</div>
			</div>

			{#if dir === 'enc'}
				<fieldset class="fieldset">
					<legend class="fieldset-legend">평문 (UTF-8)</legend>
					<textarea id="plain" aria-label="평문" class="textarea h-24 w-full" bind:value={plaintext}></textarea>
				</fieldset>
			{:else}
				<fieldset class="fieldset">
					<legend class="fieldset-legend">암호문 <span class="text-base-content/70 font-normal">Hex 또는 Base64 (자동 감지)</span></legend>
					<textarea id="cipher" class="textarea h-24 w-full font-mono text-sm" bind:value={ciphertext} spellcheck="false"></textarea>
				</fieldset>
			{/if}

			<div><button class="btn btn-primary" onclick={runRaw}>{dir === 'enc' ? '🔒 암호화' : '🔓 복호화'}</button></div>
			{#if rawError}<div role="alert" class="alert alert-error alert-soft text-sm" id="raw-error">{rawError}</div>{/if}
			{#if rawOut}
				<fieldset class="fieldset">
					<legend class="fieldset-legend flex w-full items-center gap-2"><span class="flex-1">암호문</span><CopyButton text={rawOut} /></legend>
					<div class="output raw-out">{rawOut}</div>
				</fieldset>
				<div><button class="btn btn-sm btn-soft" onclick={sendToDecrypt}>→ 복호화로 보내기</button></div>
			{/if}
			{#if rawPlain}{@render plainView(rawPlain)}{/if}
		</div>
	</section>
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<div class="grid gap-4 lg:grid-cols-2">
				<div>
					<fieldset class="fieldset">
						<legend class="fieldset-legend">암호</legend>
						<div class="join w-full">
							<select id="o-bits" aria-label="키 길이" class="select join-item" bind:value={oBits}>
								<option value={128}>AES-128</option><option value={192}>AES-192</option><option value={256}>AES-256</option>
							</select>
							<select id="o-mode" aria-label="모드" class="select join-item flex-1" bind:value={oMode}>
								<option value="cbc">CBC</option><option value="ctr">CTR</option><option value="ecb">ECB ⚠</option>
							</select>
						</div>
					</fieldset>
					<fieldset class="fieldset">
						<legend class="fieldset-legend">비밀번호</legend>
						<input id="password" aria-label="비밀번호" type="text" class="input w-full" bind:value={password} autocomplete="off" />
					</fieldset>
				</div>
				<div>
					<fieldset class="fieldset">
						<legend class="fieldset-legend">키 유도 (KDF)</legend>
						<select id="kdf" aria-label="키 유도 방식" class="select w-full" bind:value={kdf}>
							{#each KDFS as k (k.id)}<option value={k.id}>{k.label}</option>{/each}
						</select>
						<p class="label whitespace-normal {kdf.startsWith('evp') ? 'text-warning' : ''}">{KDFS.find((k) => k.id === kdf)?.note}</p>
					</fieldset>
					{#if kdf.startsWith('pbkdf2')}
						<fieldset class="fieldset">
							<legend class="fieldset-legend">반복 횟수 <span class="text-base-content/70 font-normal">openssl 기본 {OPENSSL_DEFAULT_ITER.toLocaleString()}</span></legend>
							<input id="iter" aria-label="PBKDF2 반복 횟수" type="number" min="1" class="input w-full" bind:value={iter} />
						</fieldset>
					{/if}
				</div>
			</div>

			{#if dir === 'enc'}
				<fieldset class="fieldset">
					<legend class="fieldset-legend">평문 (UTF-8)</legend>
					<textarea id="o-plain" class="textarea h-24 w-full" bind:value={oPlain}></textarea>
				</fieldset>
			{:else}
				<fieldset class="fieldset">
					<legend class="fieldset-legend">암호문 <span class="text-base-content/70 font-normal">Base64 (U2FsdGVkX1… 로 시작) 또는 Hex</span></legend>
					<textarea id="o-cipher" aria-label="암호문" class="textarea h-24 w-full font-mono text-sm" bind:value={oCipher} spellcheck="false"></textarea>
				</fieldset>
			{/if}

			<div>
				<button class="btn btn-primary" onclick={runOpenssl} disabled={oBusy}>
					{#if oBusy}<span class="loading loading-spinner loading-sm"></span>{/if}{dir === 'enc' ? '🔒 암호화' : '🔓 복호화'}
				</button>
			</div>
			{#if oError}<div role="alert" class="alert alert-error alert-soft text-sm" id="o-error">{oError}</div>{/if}
			{#if oOut}
				<fieldset class="fieldset">
					<legend class="fieldset-legend flex w-full items-center gap-2"><span class="flex-1">암호문 (Base64)</span><CopyButton text={oOut} /></legend>
					<div class="output o-out">{oOut}</div>
				</fieldset>
				<div><button class="btn btn-sm btn-soft" onclick={sendToDecrypt}>→ 복호화로 보내기</button></div>
			{/if}
			{#if oDecoded}{@render plainView(oDecoded)}{/if}
			{#if oDerived}
				<table class="table table-xs derived w-auto font-mono">
					<tbody>
						<tr><th>salt</th><td>{oDerived.salt}</td></tr>
						<tr><th>key</th><td class="break-all">{oDerived.key}</td></tr>
						{#if oDerived.iv}<tr><th>iv</th><td>{oDerived.iv}</td></tr>{/if}
					</tbody>
				</table>
			{/if}

			<fieldset class="fieldset">
				<legend class="fieldset-legend flex w-full items-center gap-2"><span class="flex-1">같은 동작을 하는 openssl 명령</span><CopyButton text={command} /></legend>
				<div class="output o-cmd text-sm">{dir === 'enc' ? 'echo -n "평문" | ' : 'echo "암호문" | '}{command}</div>
				<p class="label whitespace-normal">결과는 <code>Salted__</code> + salt(8) + 암호문 구조이며, CryptoJS의 <code>AES.encrypt(msg, password)</code> 결과는 "EVP_BytesToKey · MD5" + AES-256-CBC로 복호화할 수 있습니다.</p>
			</fieldset>
		</div>
	</section>
{/if}
