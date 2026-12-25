<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import { ALGOS, DEFAULT_PARAMS, hashPassword, verifyPassword, detect, type Algo, type Params } from '#lib/crypt.js';

	let tab = $state<'hash' | 'verify' | 'htpasswd'>('hash');

	urlTab(['hash', 'verify', 'htpasswd'], () => tab, (t) => (tab = t));
	let htText = $state('');
	const Htpasswd = () => import('./Htpasswd.svelte');

	// ── 생성 ──
	let algo = $state<Algo>('bcrypt');
	let params = $state<Params>({ ...DEFAULT_PARAMS });
	let password = $state('');
	let customSalt = $state('');
	let useCustomSalt = $state(false);
	let hash = $state('');
	let hashing = $state(false);
	let elapsed = $state(0);
	let genError = $state('');

	let meta = $derived(ALGOS.find((a) => a.id === algo)!);
	let groups = $derived([...new Set(ALGOS.map((a) => a.group))]);
	let pwBytes = $derived(new TextEncoder().encode(password).length);
	let saltHint = $derived(
		algo.startsWith('sha') && algo.endsWith('crypt') ? '최대 16자, $ 제외' : algo === 'md5crypt' || algo === 'apr1' ? '최대 8자, $ 제외' : ''
	);

	$effect(() => {
		void algo;
		hash = '';
		genError = '';
	});

	async function generate() {
		hashing = true;
		genError = '';
		await new Promise((r) => setTimeout(r, 20));
		const t = performance.now();
		try {
			if (useCustomSalt && customSalt.includes('$')) throw new Error('salt에 $ 문자는 쓸 수 없습니다');
			hash = await hashPassword(algo, password, $state.snapshot(params), useCustomSalt ? customSalt : '');
			elapsed = performance.now() - t;
		} catch (e) {
			genError = e instanceof Error ? e.message : String(e);
		} finally {
			hashing = false;
		}
	}

	// ── 검증 ──
	let vPassword = $state('');
	let vHash = $state('');
	let result = $state<boolean | null>(null);
	let checking = $state(false);
	let vError = $state('');
	let detected = $derived(vHash.trim() ? detect(vHash) : null);
	let detectedMeta = $derived(detected ? ALGOS.find((a) => a.id === detected.algo) : null);

	$effect(() => {
		void vPassword;
		void vHash;
		result = null;
		vError = '';
	});

	async function verify() {
		checking = true;
		await new Promise((r) => setTimeout(r, 20));
		try {
			result = await verifyPassword(vPassword, vHash);
		} catch (e) {
			vError = e instanceof Error ? e.message : String(e);
		} finally {
			checking = false;
		}
	}

	function sendToVerify() {
		vHash = hash;
		vPassword = password;
		tab = 'verify';
	}

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('password-hash', (h) => {
		if (h.target === 'htpasswd') {
			tab = 'htpasswd';
			htText = h.text;
			return;
		}
		tab = 'verify'; vHash = h.text.trim();
	});
</script>

<h1 class="page-title">패스워드 해시</h1>
<p class="page-lead">bcrypt · Argon2 · scrypt · PBKDF2 · Unix crypt($1$ $5$ $6$ $apr1$) 해시를 만들고, 붙여넣은 해시의 형식을 자동으로 알아내 검증합니다.</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" aria-selected={tab === 'hash'} class={['tab', { 'tab-active': tab === 'hash' }]} onclick={() => (tab = 'hash')}>해시 생성</button>
	<button role="tab" aria-selected={tab === 'verify'} class={['tab', { 'tab-active': tab === 'verify' }]} onclick={() => (tab = 'verify')}>검증</button>
	<button role="tab" aria-selected={tab === 'htpasswd'} class={['tab', { 'tab-active': tab === 'htpasswd' }]} onclick={() => (tab = 'htpasswd')}>.htpasswd</button>
</div>

{#if tab === 'hash'}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<div class="grid gap-4 lg:grid-cols-2">
				<div>
					<fieldset class="fieldset">
						<legend class="fieldset-legend">알고리즘</legend>
						<select id="algo" aria-label="알고리즘" class="select w-full" bind:value={algo}>
							{#each groups as g (g)}
								<optgroup label={g}>
									{#each ALGOS.filter((a) => a.group === g) as a (a.id)}
										<option value={a.id}>{a.label}  {a.prefix}</option>
									{/each}
								</optgroup>
							{/each}
						</select>
						<p class="label whitespace-normal">{meta.where}</p>
						{#if meta.weak}
							<div role="alert" class="alert alert-warning alert-soft py-2 text-xs">⚠ 새로 저장하는 비밀번호에는 쓰지 마세요. 레거시 호환·검증용입니다.</div>
						{/if}
					</fieldset>

					<fieldset class="fieldset">
						<legend class="fieldset-legend">비밀번호</legend>
						<input id="pw" type="text" class="input w-full" bind:value={password} placeholder="평문 비밀번호" autocomplete="off" />
						{#if algo === 'bcrypt' && pwBytes > 72}
							<p class="label text-warning">⚠ bcrypt는 앞 72바이트까지만 사용합니다 (현재 {pwBytes}바이트)</p>
						{/if}
					</fieldset>
				</div>

				<div>
					<fieldset class="fieldset">
						<legend class="fieldset-legend">파라미터</legend>
						{#if algo === 'bcrypt'}
							<label class="label" for="cost">cost: <strong class="text-base-content">{params.cost}</strong> (2^{params.cost}회)</label>
							<input id="cost" type="range" min="4" max="15" class="range range-primary range-sm w-full" bind:value={params.cost} />
							<p class="label">1 오를 때마다 2배 느려짐. 10~12 권장.</p>
						{:else if algo.startsWith('argon2')}
							<div class="grid grid-cols-3 gap-2">
								<label class="input input-sm"><span class="label">m</span><input type="number" min="8" bind:value={params.memory} aria-label="memory" /><span class="label">KiB</span></label>
								<label class="input input-sm"><span class="label">t</span><input type="number" min="1" bind:value={params.iterations} aria-label="iterations" /></label>
								<label class="input input-sm"><span class="label">p</span><input type="number" min="1" max="16" bind:value={params.parallelism} aria-label="parallelism" /></label>
							</div>
							<p class="label whitespace-normal">OWASP 권장: m=19456 (19 MiB), t=2, p=1</p>
						{:else if algo === 'sha512crypt' || algo === 'sha256crypt'}
							<label class="input input-sm w-48"><span class="label">rounds</span><input type="number" min="1000" max="999999999" bind:value={params.rounds} aria-label="rounds" /></label>
							<p class="label">기본 5000 (기본값이면 해시에 rounds= 생략)</p>
						{:else if algo === 'scrypt'}
							<div class="grid grid-cols-3 gap-2">
								<label class="input input-sm"><span class="label">ln</span><input type="number" min="1" max="20" bind:value={params.ln} aria-label="ln" /></label>
								<label class="input input-sm"><span class="label">r</span><input type="number" min="1" bind:value={params.r} aria-label="r" /></label>
								<label class="input input-sm"><span class="label">p</span><input type="number" min="1" bind:value={params.parallelism} aria-label="p" /></label>
							</div>
							<p class="label whitespace-normal">N = 2^{params.ln} · 메모리 약 {Math.round((128 * params.r * 2 ** params.ln) / 1024 / 1024)} MiB. OWASP 권장은 ln=17</p>
						{:else if algo === 'pbkdf2-django'}
							<label class="input input-sm w-56"><span class="label">iterations</span><input type="number" min="1000" bind:value={params.pbkdf2Iterations} aria-label="pbkdf2 iterations" /></label>
							<p class="label">OWASP 권장 600,000 · Django 5.2 기본 1,000,000</p>
						{:else}
							<p class="label">조절할 파라미터가 없습니다.</p>
						{/if}
					</fieldset>

					{#if algo !== 'bcrypt' && algo !== 'sha1-htpasswd'}
						<fieldset class="fieldset">
							<legend class="fieldset-legend">
								<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={useCustomSalt} /> salt 직접 지정 (재현·테스트용)</label>
							</legend>
							{#if useCustomSalt}
								<input type="text" class="input input-sm w-full font-mono" bind:value={customSalt} placeholder={saltHint || 'salt'} />
							{/if}
						</fieldset>
					{/if}
				</div>
			</div>

			<div class="flex items-center gap-3">
				<button class="btn btn-primary" onclick={generate} disabled={hashing}>
					{#if hashing}<span class="loading loading-spinner loading-sm"></span> 계산 중…{:else}해시 생성{/if}
				</button>
				{#if hash && !hashing}<span class="text-base-content/70 text-sm">{elapsed.toFixed(0)} ms</span>{/if}
			</div>
			{#if genError}<div role="alert" class="alert alert-error alert-soft text-sm">{genError}</div>{/if}

			{#if hash}
				<fieldset class="fieldset">
					<legend class="fieldset-legend">결과</legend>
					<div class="flex items-center gap-2">
						<div id="out" class="output flex-1">{hash}</div>
						<CopyButton text={hash} />
					</div>
				</fieldset>
				<div><button class="btn btn-sm btn-soft" onclick={sendToVerify}>→ 검증 탭으로 보내기</button></div>
			{/if}
		</div>
	</section>
{:else if tab === 'htpasswd'}
	{#await Htpasswd() then m}<m.default initial={htText} />{/await}
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<fieldset class="fieldset">
				<legend class="fieldset-legend">해시</legend>
				<input
					id="vhash"
					type="text"
					class="input w-full font-mono {vHash.trim() && !detected ? 'input-error' : ''}"
					bind:value={vHash}
					placeholder="$2b$10$...  $6$...  $argon2id$...  pbkdf2_sha256$...  {'{SHA}'}..."
				/>
				{#if detected && detectedMeta}
					<div class="mt-1 flex flex-wrap items-center gap-2">
						<span class="badge badge-primary badge-soft">{detectedMeta.label}</span>
						{#each Object.entries(detected.info) as [k, v] (k)}
							<span class="text-base-content/70 text-xs">{k} <span class="text-base-content font-mono">{v}</span></span>
						{/each}
					</div>
					<p class="label whitespace-normal">{detectedMeta.where}</p>
				{:else if vHash.trim()}
					<p class="label text-error">알 수 없는 형식입니다. 지원: $2a/b/y$ · $argon2id/i/d$ · $5$ · $6$ · $1$ · $apr1$ · $scrypt$ · pbkdf2_sha256$ · {'{SHA}'}</p>
				{/if}
			</fieldset>

			<fieldset class="fieldset">
				<legend class="fieldset-legend">비밀번호</legend>
				<input id="vpw" type="text" class="input w-full" bind:value={vPassword} placeholder="평문 비밀번호" autocomplete="off" />
			</fieldset>

			<div class="flex items-center gap-3">
				<button class="btn btn-primary" onclick={verify} disabled={!detected || checking}>
					{#if checking}<span class="loading loading-spinner loading-sm"></span> 확인 중…{:else}검증{/if}
				</button>
				{#if result === true}
					<span class="badge badge-success badge-soft badge-lg">✓ 일치</span>
				{:else if result === false}
					<span class="badge badge-error badge-soft badge-lg">✗ 불일치</span>
				{/if}
			</div>
			{#if vError}<div role="alert" class="alert alert-error alert-soft text-sm">{vError}</div>{/if}
		</div>
	</section>
{/if}
