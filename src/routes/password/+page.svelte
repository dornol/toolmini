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
			? { label: '약함', cls: 'progress-error', pct: 25 }
			: entropy < 60
				? { label: '보통', cls: 'progress-warning', pct: 50 }
				: entropy < 100
					? { label: '강함', cls: 'progress-success', pct: 75 }
					: { label: '매우 강함', cls: 'progress-success', pct: 100 }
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

<h1 class="page-title">비밀번호 생성기</h1>
<p class="page-lead">crypto.getRandomValues 기반의 안전한 난수로 생성합니다. 생성된 비밀번호는 어디에도 저장·전송되지 않습니다.</p>

<section class="panel">
	<div class="card-body">
		<div class="grid gap-6 lg:grid-cols-2">
			<div>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">길이: {len}</legend>
					<div class="flex items-center gap-3">
						<input id="len" type="range" aria-label="길이" min="4" max="64" class="range range-primary range-sm flex-1" bind:value={length} />
						<input type="number" min="4" max="256" class="input input-sm w-20" bind:value={length} aria-label="길이" />
					</div>
				</fieldset>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">개수</legend>
					<input id="cnt" type="number" aria-label="개수" min="1" max="100" class="input input-sm w-24" bind:value={count} />
				</fieldset>
			</div>
			<div>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">문자 종류</legend>
					<label class="label text-base-content"><input type="checkbox" class="checkbox checkbox-sm checkbox-primary" bind:checked={useUpper} /> 대문자 A-Z</label>
					<label class="label text-base-content"><input type="checkbox" class="checkbox checkbox-sm checkbox-primary" bind:checked={useLower} /> 소문자 a-z</label>
					<label class="label text-base-content"><input type="checkbox" class="checkbox checkbox-sm checkbox-primary" bind:checked={useDigits} /> 숫자 0-9</label>
					<label class="label text-base-content"><input type="checkbox" class="checkbox checkbox-sm checkbox-primary" bind:checked={useSymbols} /> 특수문자</label>
					<label class="label text-base-content">
						<input type="checkbox" class="checkbox checkbox-sm checkbox-primary" bind:checked={noAmbiguous} /> 헷갈리는 문자 제외
						<span class="text-base-content/70 font-mono text-xs">0 O 1 l I |</span>
					</label>
				</fieldset>
				{#if useSymbols}
					<fieldset class="fieldset">
						<legend class="fieldset-legend">사용할 특수문자</legend>
						<div class="join w-full">
							<input id="sym" type="text" aria-label="사용할 특수문자" class="input join-item flex-1 font-mono" bind:value={symbols} />
							<button class="btn join-item" onclick={() => (symbols = DEFAULT_SYMBOLS)}>기본값</button>
						</div>
					</fieldset>
				{/if}
			</div>
		</div>

		<div class="mt-2 flex items-center gap-3">
			<progress class="progress w-48 {strength.cls}" value={pool.length > 1 ? strength.pct : 0} max="100"></progress>
			<span class="text-base-content/70 text-sm">
				{#if pool.length > 1}
					<strong class="text-base-content">{strength.label}</strong> · 엔트로피 약 {entropy.toFixed(0)}비트 · 문자 풀 {pool.length}자
				{:else}
					문자 종류를 하나 이상 선택하세요.
				{/if}
			</span>
		</div>
	</div>
</section>

<section class="panel">
	<div class="card-body">
		<div class="flex items-center gap-2">
			<h2 class="card-title">결과</h2>
			<span class="flex-1"></span>
			<CopyButton text={list.join('\n')} label="전체 복사" />
			<button class="btn btn-primary btn-sm" onclick={generate} disabled={pool.length < 2}>다시 생성</button>
		</div>
		<table class="table">
			<tbody>
				{#each list as pw, i (i)}
					<tr class="hover:bg-base-200">
						<td class="pw font-mono text-base tracking-wide break-all">{pw}</td>
						<td class="w-px"><CopyButton text={pw} /></td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</section>
