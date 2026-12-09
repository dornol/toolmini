<script lang="ts">
	import bcrypt from 'bcryptjs';
	import CopyButton from '#lib/CopyButton.svelte';

	// ── 해시 생성 ──
	let password = $state('');
	let rounds = $state(10);
	let hash = $state('');
	let hashing = $state(false);
	let elapsed = $state(0);
	let pwBytes = $derived(new TextEncoder().encode(password).length);

	async function generate() {
		if (!password) return;
		hashing = true;
		const t = performance.now();
		try {
			hash = await bcrypt.hash(password, rounds);
			elapsed = performance.now() - t;
		} finally {
			hashing = false;
		}
	}

	// ── 매치 검증 ──
	let cPassword = $state('');
	let cHash = $state('');
	let result = $state<boolean | null>(null);
	let checking = $state(false);
	let error = $state('');

	const HASH_RE = /^\$(2[abxy]?)\$(\d{2})\$([./A-Za-z0-9]{22})([./A-Za-z0-9]{31})$/;
	let info = $derived.by(() => {
		const m = HASH_RE.exec(cHash.trim());
		return m ? { version: m[1], cost: Number(m[2]), salt: m[3], digest: m[4] } : null;
	});

	// 입력이 바뀌면 이전 결과는 무효
	$effect(() => {
		void cPassword;
		void cHash;
		result = null;
		error = '';
	});

	async function compare() {
		if (!info) {
			error = '올바른 bcrypt 해시 형식이 아닙니다. ($2a$/$2b$/$2y$ + cost + 53자)';
			return;
		}
		checking = true;
		try {
			result = await bcrypt.compare(cPassword, cHash.trim());
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			checking = false;
		}
	}
</script>

<h1 class="page-title">Bcrypt</h1>
<p class="page-lead">bcrypt 해시를 만들거나, 평문 비밀번호가 해시와 일치하는지 확인합니다.</p>

<div class="grid gap-4 lg:grid-cols-2">
	<section class="panel">
		<div class="card-body">
			<h2 class="card-title">해시 생성</h2>
			<fieldset class="fieldset">
				<legend class="fieldset-legend">비밀번호</legend>
				<input id="pw" type="text" class="input w-full" bind:value={password} placeholder="평문 비밀번호" autocomplete="off" />
				{#if pwBytes > 72}
					<p class="label text-warning">⚠ bcrypt는 앞 72바이트까지만 사용합니다. (현재 {pwBytes}바이트)</p>
				{/if}
			</fieldset>

			<fieldset class="fieldset">
				<legend class="fieldset-legend">Cost (salt rounds): {rounds}</legend>
				<input id="rounds" type="range" min="4" max="15" class="range range-primary range-sm w-full" bind:value={rounds} />
				<p class="label">cost가 1 오를 때마다 계산 시간이 2배. 일반적으로 10~12 사용.</p>
			</fieldset>

			<div class="flex items-center gap-3">
				<button class="btn btn-primary" onclick={generate} disabled={!password || hashing}>
					{#if hashing}<span class="loading loading-spinner loading-sm"></span> 계산 중…{:else}해시 생성{/if}
				</button>
				{#if hash && !hashing}<span class="text-base-content/60 text-sm">{elapsed.toFixed(0)} ms</span>{/if}
			</div>

			<fieldset class="fieldset">
				<legend class="fieldset-legend">결과</legend>
				<div class="flex items-center gap-2">
					<div id="out" class="output flex-1">{hash}</div>
					<CopyButton text={hash} />
				</div>
			</fieldset>
			{#if hash}
				<div>
					<button class="btn btn-sm btn-soft" onclick={() => ((cHash = hash), (cPassword = password))}>
						→ 검증 쪽으로 보내기
					</button>
				</div>
			{/if}
		</div>
	</section>

	<section class="panel">
		<div class="card-body">
			<h2 class="card-title">매치 검증</h2>
			<fieldset class="fieldset">
				<legend class="fieldset-legend">비밀번호</legend>
				<input id="cpw" type="text" class="input w-full" bind:value={cPassword} placeholder="평문 비밀번호" autocomplete="off" />
			</fieldset>

			<fieldset class="fieldset">
				<legend class="fieldset-legend">bcrypt 해시</legend>
				<input
					id="chash"
					type="text"
					class="input w-full font-mono {cHash.trim() && !info ? 'input-error' : ''}"
					bind:value={cHash}
					placeholder="$2b$10$..."
				/>
				{#if info}
					<p class="label flex-wrap">
						버전 <span class="badge badge-sm badge-neutral">${info.version}</span>
						cost <span class="badge badge-sm badge-neutral">{info.cost}</span>
						salt <span class="font-mono">{info.salt}</span>
					</p>
				{:else if cHash.trim()}
					<p class="label text-error">해시 형식이 올바르지 않습니다.</p>
				{/if}
			</fieldset>

			<div class="flex items-center gap-3">
				<button class="btn btn-primary" onclick={compare} disabled={!cHash.trim() || checking}>
					{#if checking}<span class="loading loading-spinner loading-sm"></span> 확인 중…{:else}검증{/if}
				</button>
				{#if result === true}
					<span class="badge badge-success badge-soft badge-lg">✓ 일치</span>
				{:else if result === false}
					<span class="badge badge-error badge-soft badge-lg">✗ 불일치</span>
				{/if}
			</div>
			{#if error}<div role="alert" class="alert alert-error alert-soft text-sm">{error}</div>{/if}
		</div>
	</section>
</div>
