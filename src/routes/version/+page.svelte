<script lang="ts">
	import { onMount } from 'svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as V from '#lib/verrange.js';

	const SCHEMES: { key: V.Scheme; label: string; hint: string }[] = [
		{ key: 'npm', label: 'npm (SemVer)', hint: '^1.2.3 · ~1.2 · 1.x · >=1 <2 · 1.0.0 - 1.3.0 · a || b' },
		{ key: 'maven', label: 'Maven', hint: '[1.0,2.0) · (,1.0],[1.2,) · [1.0] · 1.0(권장)' },
		{ key: 'gradle', label: 'Gradle', hint: '1.+ · [1.0,2.0) · ]1.0,2.0] · (,2.0] · latest.release' }
	];
	const EXAMPLES: Record<V.Scheme, { range: string; versions: string }> = {
		npm: { range: '^1.2.3', versions: '1.2.2\n1.2.3\n1.2.10\n1.3.0-beta.1\n1.9.0\n2.0.0-rc.1\n2.0.0' },
		maven: { range: '[5.3,6.0)', versions: '5.2.25.RELEASE\n5.3.0\n5.3.39\n6.0.0-M5\n6.0.0-RC1\n6.0.0\n6.1.14' },
		gradle: { range: '[1.0,2.0)', versions: '0.9\n1.0\n1.5\n1.10\n2.0-rc1\n2.0' }
	};
	let scheme = $state<V.Scheme>('npm');
	let range = $state(EXAMPLES.npm.range);
	let versionsText = $state(EXAMPLES.npm.versions);
	let includePre = $state(false);
	let a = $state('1.0-SNAPSHOT');
	let b = $state('1.0');

	function setScheme(s: V.Scheme) {
		const ex = EXAMPLES[scheme];
		// 손대지 않은 예시면 새 체계의 예시로
		if (range === ex.range && versionsText === ex.versions) {
			range = EXAMPLES[s].range;
			versionsText = EXAMPLES[s].versions;
		}
		scheme = s;
		const u = new URL(location.href);
		u.searchParams.set('scheme', s);
		history.replaceState(history.state, '', u);
	}
	onMount(() => {
		const s = new URLSearchParams(location.search).get('scheme');
		if (s === 'npm' || s === 'maven' || s === 'gradle') setScheme(s);
	});
	onHandoff('version', (h) => {
		const lines = h.text.trim().split(/\r?\n/);
		if (h.target === 'maven' || h.target === 'gradle' || h.target === 'npm') scheme = h.target;
		range = lines[0].trim();
		if (lines.length > 1) versionsText = lines.slice(1).join('\n');
	});

	const versions = $derived(
		versionsText
			.split(/[\r\n,]+/)
			.map((v) => v.trim())
			.filter(Boolean)
	);
	const result = $derived.by(() => {
		try {
			return { ok: true as const, ...V.evaluate(scheme, range, versions, includePre) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});
	const compared = $derived.by(() => {
		if (!a.trim() || !b.trim()) return null;
		try {
			const c = V.compareFor(scheme)(a.trim(), b.trim());
			return { c: c as number | undefined, canonical: scheme === 'maven' ? [V.mavenCanonical(a.trim()), V.mavenCanonical(b.trim())] : null };
		} catch (e) {
			return { c: undefined, error: (e as Error).message };
		}
	});
	const resultText = $derived(result.ok ? result.sorted.map((v) => `${result.matched.includes(v) ? '✓' : ' '} ${v}${v === result.best ? '  ← 고를 버전' : ''}`).join('\n') : '');
</script>

<h1 class="page-title">버전 비교 · 범위</h1>
<p class="page-lead">npm <code>^1.2.3</code>, Maven <code>[1.0,2.0)</code>, Gradle <code>1.+</code> 같은 범위에 어떤 버전이 맞는지, 버전을 어떤 순서로 보는지 그 도구의 규칙 그대로 계산합니다. node-semver·maven-artifact·Gradle 이 낸 결과와 맞춰 봤습니다.</p>

<div class="mb-3 join" role="group" aria-label="버전 체계">
	{#each SCHEMES as s (s.key)}
		<button class="btn btn-sm join-item {scheme === s.key ? 'btn-primary' : ''}" aria-pressed={scheme === s.key} onclick={() => setScheme(s.key)} id="scheme-{s.key}">{s.label}</button>
	{/each}
</div>

<div class="grid gap-4 xl:grid-cols-2">
	<section class="panel mb-0">
		<div class="card-body gap-3">
			<label class="flex flex-col gap-1 text-sm">
				<span class="font-semibold">범위</span>
				<input id="ver-range" class="input w-full font-mono" bind:value={range} spellcheck="false" autocomplete="off" />
				<span class="text-base-content/60 text-xs">{SCHEMES.find((s) => s.key === scheme)?.hint}</span>
			</label>
			<label class="flex flex-col gap-1 text-sm">
				<span class="font-semibold">버전 목록 <span class="text-base-content/60 font-normal">(한 줄에 하나, 쉼표도 됨)</span></span>
				<textarea id="ver-list" class="textarea h-64 w-full font-mono text-sm" bind:value={versionsText} spellcheck="false"></textarea>
			</label>
			{#if scheme === 'npm'}
				<label class="flex items-center gap-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={includePre} /> 프리릴리스도 맞는 것으로 (--include-prerelease)</label>
			{/if}
		</div>
	</section>

	<section class="panel mb-0">
		<div class="card-body gap-3">
			{#if !result.ok}
				<div role="alert" class="alert alert-error alert-soft text-sm" id="ver-error">{result.error}</div>
			{:else}
				<div>
					<h2 class="font-semibold">이 범위의 뜻</h2>
					<ul class="mt-1 list-inside list-disc text-sm" id="ver-explain">
						{#each result.explain as e (e)}<li>{e}</li>{/each}
					</ul>
					{#if result.normalized && result.normalized !== range.trim()}
						<p class="text-base-content/70 mt-1 text-xs">node-semver 로 풀면 <code id="ver-normalized">{result.normalized}</code></p>
					{/if}
				</div>
				<p class="text-sm" id="ver-best">
					{#if result.best}맞는 버전 {result.matched.length}개 중 고를 버전: <strong class="font-mono">{result.best}</strong>{:else}<span class="text-warning">맞는 버전이 없습니다</span>{/if}
				</p>
				<div class="flex items-center gap-2">
					<h3 class="text-sm font-semibold">낮은 것부터</h3>
					<span class="ml-auto"><CopyButton text={resultText} /></span>
				</div>
				<ul class="font-mono text-sm" id="ver-sorted">
					{#each result.sorted as v, i (i)}
						<li class={result.matched.includes(v) ? (v === result.best ? 'text-success font-bold' : 'text-success') : 'text-base-content/70'}>{result.matched.includes(v) ? '✓' : '·'} {v}{v === result.best ? ' ← 고를 버전' : ''}</li>
					{/each}
				</ul>
				{#if result.invalid.length}<p class="text-warning text-sm">SemVer 가 아니라 뺀 것: {result.invalid.join(', ')}</p>{/if}
				{#each result.notes as n (n)}<p class="text-base-content/70 text-xs">{n}</p>{/each}
			{/if}
		</div>
	</section>
</div>

<section class="panel" aria-labelledby="cmp-h">
	<div class="card-body gap-3">
		<h2 class="card-title" id="cmp-h">두 버전 비교</h2>
		<div class="flex flex-wrap items-center gap-2">
			<input class="input w-48 font-mono" bind:value={a} aria-label="버전 A" id="cmp-a" />
			<span class="font-mono text-lg" id="cmp-op">{compared && compared.c !== undefined ? (compared.c < 0 ? '<' : compared.c > 0 ? '>' : '=') : '?'}</span>
			<input class="input w-48 font-mono" bind:value={b} aria-label="버전 B" id="cmp-b" />
		</div>
		{#if compared?.error}
			<p class="text-error text-sm">{compared.error}</p>
		{:else if compared?.canonical}
			<p class="text-base-content/70 text-xs">Maven 이 읽은 꼴: <code>{compared.canonical[0]}</code> · <code>{compared.canonical[1]}</code> (ComparableVersion.getCanonical)</p>
		{/if}
		<p class="text-base-content/70 text-xs">
			{#if scheme === 'maven'}alpha &lt; beta &lt; milestone &lt; rc(cr) &lt; snapshot &lt; (ga·final·release) &lt; sp, 모르는 글자는 sp 보다 뒤 (사전 순). 1.0 = 1 = 1.0.0.
			{:else if scheme === 'gradle'}dev &lt; 다른 글자(대소문자 구분 사전 순) &lt; rc &lt; snapshot &lt; final &lt; ga &lt; release &lt; sp &lt; 숫자. 1.1 &lt; 1.1.0 (숫자가 하나 더 있으면 더 높음).
			{:else}1.0.0-alpha &lt; 1.0.0-alpha.1 &lt; 1.0.0-beta &lt; 1.0.0-rc.1 &lt; 1.0.0. +빌드 정보는 순서에 들지 않습니다.{/if}
		</p>
	</div>
</section>
