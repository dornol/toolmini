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

<h1>Bcrypt</h1>
<p class="lead">bcrypt 해시를 만들거나, 평문 비밀번호가 해시와 일치하는지 확인합니다.</p>

<div class="grid2">
	<section class="panel">
		<h2>해시 생성</h2>
		<label for="pw">비밀번호</label>
		<input id="pw" type="text" bind:value={password} placeholder="평문 비밀번호" autocomplete="off" />
		{#if pwBytes > 72}
			<p class="error">⚠ bcrypt는 앞 72바이트까지만 사용합니다. (현재 {pwBytes}바이트)</p>
		{/if}

		<label for="rounds">Cost (salt rounds): <strong>{rounds}</strong></label>
		<input id="rounds" type="range" min="4" max="15" bind:value={rounds} style="width:100%" />
		<p class="hint">cost가 1 오를 때마다 계산 시간이 2배. 일반적으로 10~12 사용.</p>

		<div class="row" style="margin-top:1rem">
			<button onclick={generate} disabled={!password || hashing}>
				{hashing ? '계산 중…' : '해시 생성'}
			</button>
			{#if hash && !hashing}<span class="hint">{elapsed.toFixed(0)} ms</span>{/if}
		</div>

		<label for="out">결과</label>
		<div class="row">
			<div id="out" class="output" style="flex:1">{hash}</div>
			<CopyButton text={hash} />
		</div>
		{#if hash}
			<button class="small" style="margin-top:.5rem" onclick={() => ((cHash = hash), (cPassword = password))}>
				→ 검증 쪽으로 보내기
			</button>
		{/if}
	</section>

	<section class="panel">
		<h2>매치 검증</h2>
		<label for="cpw">비밀번호</label>
		<input id="cpw" type="text" bind:value={cPassword} placeholder="평문 비밀번호" autocomplete="off" />

		<label for="chash">bcrypt 해시</label>
		<input id="chash" type="text" class="mono" bind:value={cHash} placeholder="$2b$10$..." />
		{#if info}
			<p class="hint">
				버전 <strong>${info.version}</strong> · cost <strong>{info.cost}</strong> · salt
				<span class="mono">{info.salt}</span>
			</p>
		{:else if cHash.trim()}
			<p class="error">해시 형식이 올바르지 않습니다.</p>
		{/if}

		<div class="row" style="margin-top:1rem">
			<button onclick={compare} disabled={!cHash.trim() || checking}>
				{checking ? '확인 중…' : '검증'}
			</button>
			{#if result === true}
				<span class="badge ok">✓ 일치</span>
			{:else if result === false}
				<span class="badge err">✗ 불일치</span>
			{/if}
		</div>
		{#if error}<p class="error">{error}</p>{/if}
	</section>
</div>
