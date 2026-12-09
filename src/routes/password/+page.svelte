<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';

	const SETS = {
		upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
		lower: 'abcdefghijklmnopqrstuvwxyz',
		digits: '0123456789'
	};
	const DEFAULT_SYMBOLS = '!@#$%^&*()-_=+[]{};:,.?/~';
	const AMBIGUOUS = new Set('0O1lI|`\'"');

	let length = $state(20);
	let count = $state(5);
	let useUpper = $state(true);
	let useLower = $state(true);
	let useDigits = $state(true);
	let useSymbols = $state(true);
	let symbols = $state(DEFAULT_SYMBOLS);
	let noAmbiguous = $state(false);
	let list = $state<string[]>([]);

	/** 활성화된 문자 그룹 (각 그룹에서 최소 1자 보장) */
	let groups = $derived.by(() => {
		const raw = [
			useUpper && SETS.upper,
			useLower && SETS.lower,
			useDigits && SETS.digits,
			useSymbols && symbols
		].filter((g): g is string => !!g);
		return raw
			.map((g) => [...new Set(g)].filter((c) => !(noAmbiguous && AMBIGUOUS.has(c))).join(''))
			.filter((g) => g.length > 0);
	});
	let pool = $derived([...new Set(groups.join(''))].join(''));
	let len = $derived(Math.min(Math.max(Number(length) || 0, 4), 256));
	let entropy = $derived(pool.length > 1 ? len * Math.log2(pool.length) : 0);
	let strength = $derived(
		entropy < 40
			? { label: '약함', cls: 'weak', pct: 25 }
			: entropy < 60
				? { label: '보통', cls: 'fair', pct: 50 }
				: entropy < 100
					? { label: '강함', cls: 'strong', pct: 75 }
					: { label: '매우 강함', cls: 'strong', pct: 100 }
	);

	/** 0 ≤ n < max 균등 난수 (rejection sampling으로 modulo bias 제거) */
	function randomInt(max: number): number {
		const limit = Math.floor(0x1_0000_0000 / max) * max;
		const buf = new Uint32Array(1);
		do crypto.getRandomValues(buf);
		while (buf[0] >= limit);
		return buf[0] % max;
	}

	function generateOne(): string {
		// 각 그룹에서 1자씩 먼저 뽑고 나머지는 전체 풀에서 → 셔플
		const chars = groups.slice(0, len).map((g) => g[randomInt(g.length)]);
		while (chars.length < len) chars.push(pool[randomInt(pool.length)]);
		for (let i = chars.length - 1; i > 0; i--) {
			const j = randomInt(i + 1);
			[chars[i], chars[j]] = [chars[j], chars[i]];
		}
		return chars.join('');
	}

	function generate() {
		if (pool.length < 2) {
			list = [];
			return;
		}
		const n = Math.min(Math.max(Number(count) || 1, 1), 100);
		list = Array.from({ length: n }, generateOne);
	}

	// 옵션이 바뀌면 즉시 다시 생성
	$effect(() => {
		void [len, count, pool];
		generate();
	});
</script>

<h1>비밀번호 생성기</h1>
<p class="lead">crypto.getRandomValues 기반의 안전한 난수로 생성합니다. 생성된 비밀번호는 어디에도 저장·전송되지 않습니다.</p>

<section class="panel">
	<div class="grid2">
		<div>
			<label for="len">길이: <strong>{len}</strong></label>
			<div class="row" style="flex-wrap:nowrap">
				<input id="len" type="range" min="4" max="64" bind:value={length} style="flex:1" />
				<input type="number" min="4" max="256" bind:value={length} aria-label="길이" />
			</div>

			<label for="cnt">개수</label>
			<input id="cnt" type="number" min="1" max="100" bind:value={count} />
		</div>
		<div>
			<span class="label">문자 종류</span>
			<div class="checks">
				<label class="inline"><input type="checkbox" bind:checked={useUpper} /> 대문자 A-Z</label>
				<label class="inline"><input type="checkbox" bind:checked={useLower} /> 소문자 a-z</label>
				<label class="inline"><input type="checkbox" bind:checked={useDigits} /> 숫자 0-9</label>
				<label class="inline"><input type="checkbox" bind:checked={useSymbols} /> 특수문자</label>
				<label class="inline"><input type="checkbox" bind:checked={noAmbiguous} /> 헷갈리는 문자 제외 <span class="mono hint" style="margin:0">0 O 1 l I |</span></label>
			</div>
			{#if useSymbols}
				<label for="sym">사용할 특수문자</label>
				<div class="row" style="flex-wrap:nowrap">
					<input id="sym" type="text" class="mono" bind:value={symbols} />
					<button class="small" onclick={() => (symbols = DEFAULT_SYMBOLS)}>기본값</button>
				</div>
			{/if}
		</div>
	</div>

	<div class="strength">
		<div class="bar"><div class="fill {strength.cls}" style="width:{pool.length > 1 ? strength.pct : 0}%"></div></div>
		<span class="hint" style="margin:0">
			{#if pool.length > 1}
				<strong>{strength.label}</strong> · 엔트로피 약 {entropy.toFixed(0)}비트 · 문자 풀 {pool.length}자
			{:else}
				문자 종류를 하나 이상 선택하세요.
			{/if}
		</span>
	</div>
</section>

<section class="panel">
	<div class="row" style="margin-bottom:.5rem">
		<h2 style="margin:0">결과</h2>
		<span class="spacer"></span>
		<CopyButton text={list.join('\n')} label="전체 복사" />
		<button onclick={generate} disabled={pool.length < 2}>다시 생성</button>
	</div>
	<table>
		<tbody>
			{#each list as pw, i (i)}
				<tr>
					<td class="mono pw">{pw}</td>
					<td style="width:1%"><CopyButton text={pw} /></td>
				</tr>
			{/each}
		</tbody>
	</table>
</section>

<style>
	.label {
		display: block;
		font-size: 0.85rem;
		color: var(--muted);
		margin-bottom: 0.4rem;
	}
	.checks {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}
	.pw {
		font-size: 0.95rem;
		letter-spacing: 0.02em;
	}
	.strength {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin-top: 1.25rem;
	}
	.bar {
		width: 180px;
		height: 6px;
		border-radius: 3px;
		background: var(--border);
		overflow: hidden;
	}
	.fill {
		height: 100%;
		transition: width 0.2s;
	}
	.fill.weak {
		background: var(--err);
	}
	.fill.fair {
		background: #e0a100;
	}
	.fill.strong {
		background: var(--ok);
	}
</style>
