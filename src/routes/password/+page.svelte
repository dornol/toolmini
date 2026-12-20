<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import * as P from '#lib/password.js';

	const DEFAULT_SYMBOLS = P.DEFAULT_SYMBOLS;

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
	let groups = $derived(P.groupsFor({ upper: useUpper, lower: useLower, digits: useDigits, symbols: useSymbols && symbols, noAmbiguous }));
	let pool = $derived(P.poolOf(groups));
	let len = $derived(Math.min(Math.max(Number(length) || 0, 4), 256));
	let entropy = $derived(pool.length > 1 ? P.entropyBits(groups, len) : 0);
	let strength = $derived(P.strength(entropy));

	function generate() {
		if (pool.length < 2) {
			list = [];
			return;
		}
		const n = Math.min(Math.max(Number(count) || 1, 1), 100);
		list = Array.from({ length: n }, () => P.generate(groups, len));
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
