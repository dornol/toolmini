<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { onHandoff } from '#lib/handoff.js';
	import { onMount } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as J from '#lib/jasypt.js';
	import type { IvMode, Output } from '#lib/jasypt.js';
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';

	const STORE = 'jasypt-settings';

	// 비밀번호는 저장하지 않는다
	let password = $state('');
	let showPw = $state(false);
	let algorithm = $state(J.PRESETS[0].options.algorithm);
	let iterations = $state(J.PRESETS[0].options.iterations);
	let iv = $state<IvMode>(J.PRESETS[0].options.iv);
	let output = $state<Output>(J.PRESETS[0].options.output);
	let loaded = $state(false);

	onMount(() => {
		try {
			const s = JSON.parse(localStorage.getItem(STORE) ?? 'null');
			if (s && J.findAlgorithm(s.algorithm)) ({ algorithm, iterations, iv, output } = s);
		} catch {
			/* 기본값 */
		}
		loaded = true;
	});
	$effect(() => {
		const s = JSON.stringify({ algorithm, iterations, iv, output });
		if (loaded) localStorage.setItem(STORE, s);
	});

	const algo = $derived(J.findAlgorithm(algorithm)!);
	// AES 는 IV 를 결과에 넣어야만 다시 풀 수 있다
	$effect(() => {
		if (J.needsIv(algo) && iv === 'none') iv = 'random';
	});
	const settings = $derived({ algorithm: algo.id, iterations: Number(iterations), iv, output });
	const options = $derived({ ...settings, password });
	const activePreset = $derived(J.PRESETS.find((p) => p.options.algorithm === settings.algorithm && p.options.iterations === settings.iterations && p.options.iv === settings.iv && p.options.output === settings.output)?.id);

	function usePreset(id: string) {
		const p = J.PRESETS.find((x) => x.id === id)!.options;
		algorithm = p.algorithm;
		iterations = p.iterations;
		iv = p.iv;
		output = p.output;
	}

	type Tab = 'one' | 'file';
	let tab = $state<Tab>('one');
	urlTab(['one', 'file'], () => tab, (t) => (tab = t));

	// ── 값 하나 (반복 수가 크면 수백 ms 걸리므로 입력이 멈춘 뒤 계산) ──
	type Result = { value?: string | null; error?: string; busy?: boolean };
	let plain = $state('');
	let wrap = $state(true);
	let cipherIn = $state('');
	let encrypted = $state<Result>({});
	let decrypted = $state<Result>({});

	function live(run: () => Promise<string>, set: (r: Result) => void, skip: boolean) {
		if (skip) {
			set({});
			return;
		}
		let alive = true;
		set({ busy: true });
		const timer = setTimeout(() => {
			run().then(
				(value) => alive && set({ value }),
				(e) => alive && set({ error: (e as Error).message })
			);
		}, 150);
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	}
	$effect(() => {
		const o = options, p = plain, w = wrap;
		return live(async () => (w ? `ENC(${await J.encrypt(p, o)})` : J.encrypt(p, o)), (r) => (encrypted = r), !p || !o.password);
	});
	$effect(() => {
		const o = options, c = cipherIn;
		return live(() => J.decrypt(c, o), (r) => (decrypted = r), !c.trim() || !o.password);
	});

	let guesses = $state<J.Guess[] | null>(null);
	let guessError = $state('');
	let guessing = $state<{ done: number; total: number } | null>(null);
	// 입력이 바뀌면 추정 결과는 지운다
	$effect(() => {
		void cipherIn;
		void password;
		guesses = null;
	});
	async function runGuess() {
		guessError = '';
		guessing = { done: 0, total: 0 };
		try {
			guesses = await J.guess(cipherIn, password, [Number(iterations)], (done, total) => (guessing = { done, total }));
		} catch (e) {
			guesses = [];
			guessError = (e as Error).message;
		} finally {
			guessing = null;
		}
	}
	function useGuess(g: J.Guess) {
		algorithm = g.options.algorithm;
		iterations = g.options.iterations;
		iv = g.options.iv;
		output = g.options.output;
		guesses = null;
	}

	// ── 설정 파일 ──
	let config = $state('');
	let converted = $state<J.Converted | null>(null);
	let convertError = $state('');
	let converting = $state(false);
	let lastMode = $state<'decrypt' | 'encrypt'>('decrypt');
	async function convert(mode: 'decrypt' | 'encrypt') {
		convertError = '';
		converting = true;
		try {
			converted = await J.convertConfig(config, options, mode);
			lastMode = mode;
		} catch (e) {
			converted = null;
			convertError = (e as Error).message;
		} finally {
			converting = false;
		}
	}
	const encCount = $derived((config.match(/ENC\(/g) ?? []).length);
	const decCount = $derived((config.match(/DEC\(/g) ?? []).length);

	const snippet = $derived(J.springSnippet(settings));
	const cli = $derived(J.cliCommand(settings, 'decrypt', cipherIn.trim() || encrypted.value || 'ENC(...)'));
	const ivLabel = (v: IvMode) => (v === 'random' ? 'RandomIvGenerator' : 'NoIvGenerator');

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('jasypt', (h) => {
		if (h.text.trim().includes('\n')) { tab = 'file'; config = h.text; } else { tab = 'one'; cipherIn = (h.text.match(/ENC\(([^)]*)\)/)?.[1] ?? h.text).trim(); }
	});
</script>

<h1 class="page-title">Jasypt 암호화 · 복호화</h1>
<p class="page-lead">
	Spring 설정의 <code>ENC(...)</code> 값을 jasypt 와 똑같이 암호화·복호화합니다. jasypt-spring-boot 2.x ~ 6.x 의 기본값과 설정 파일 한꺼번에 바꾸기, 알고리즘 추정을 지원합니다. 비밀번호와 값은 브라우저 밖으로
	나가지 않고 저장되지도 않습니다.
</p>

<section class="panel" aria-labelledby="set-h">
	<div class="card-body gap-3">
		<h2 id="set-h" class="font-semibold">설정</h2>
		<div class="flex flex-wrap items-center gap-2">
			{#each J.PRESETS as p (p.id)}
				<button class="btn h-auto min-h-8 flex-col items-start gap-0 py-1 text-left {activePreset === p.id ? 'btn-primary' : 'btn-soft'}" aria-pressed={activePreset === p.id} onclick={() => usePreset(p.id)}>
					<span class="text-sm">{p.label}</span>
					<span class="text-xs font-normal opacity-80">{p.desc}</span>
				</button>
			{/each}
		</div>
		<div class="flex flex-wrap items-end gap-3">
			<label class="flex flex-col gap-1">
				<span class="text-sm">비밀번호 (jasypt.encryptor.password)</span>
				<div class="join">
					<input class="input input-sm join-item w-60 font-mono" type={showPw ? 'text' : 'password'} bind:value={password} autocomplete="off" spellcheck="false" />
					<button class="btn btn-sm join-item" onclick={() => (showPw = !showPw)} aria-label={showPw ? '비밀번호 숨기기' : '비밀번호 보기'} aria-pressed={showPw}>
						{#if showPw}<EyeOff size={16} />{:else}<Eye size={16} />{/if}
					</button>
				</div>
			</label>
			<label class="flex flex-col gap-1">
				<span class="text-sm">알고리즘</span>
				<select class="select select-sm w-80 font-mono" bind:value={algorithm}>
					{#each J.ALGORITHMS as a (a.id)}<option value={a.id}>{a.id}</option>{/each}
				</select>
			</label>
			<label class="flex flex-col gap-1">
				<span class="text-sm">반복 횟수</span>
				<input class="input input-sm w-32" type="number" min="1" bind:value={iterations} />
			</label>
			<label class="flex flex-col gap-1">
				<span class="text-sm">IV</span>
				<select class="select select-sm w-48" bind:value={iv}>
					<option value="random">RandomIvGenerator</option>
					<option value="none" disabled={J.needsIv(algo)}>NoIvGenerator</option>
				</select>
			</label>
			<label class="flex flex-col gap-1">
				<span class="text-sm">출력</span>
				<select class="select select-sm w-36" bind:value={output}>
					<option value="base64">base64</option>
					<option value="hexadecimal">hexadecimal</option>
				</select>
			</label>
		</div>
		<p class="text-base-content/70 text-xs">
			버전마다 알고리즘은 같고 <strong>반복 횟수</strong> 기본값만 다릅니다: 5.x 까지 1,000, 6.x 는 {J.boot6Iterations(algo.id).toLocaleString()} ({algo.id}). 6.x 로 올렸는데 기존 값이 안 풀리면 <code>jasypt.encryptor.key-obtention-iterations=1000</code> 을 넣으세요.
		</p>
		{#if J.needsIv(algo)}
			<p class="text-base-content/70 text-xs">AES 알고리즘은 IV 를 결과에 넣어야 다시 풀 수 있어 RandomIvGenerator 만 됩니다.</p>
		{:else if iv === 'random'}
			<p class="text-base-content/70 text-xs">jasypt-spring-boot 3.x 에서 알고리즘만 {algo.id} 로 바꾸면 IV 는 기본값(RandomIvGenerator)이 남습니다. 2.x 에서 만든 값을 풀려면 NoIvGenerator 로 맞추세요.</p>
		{/if}
	</div>
</section>

<section class="panel" aria-labelledby="work-h">
	<div class="card-body gap-3">
		<h2 id="work-h" class="sr-only">암호화 · 복호화</h2>
		<div role="tablist" class="tabs tabs-box tabs-sm w-fit">
			<button role="tab" aria-selected={tab === 'one'} class={['tab', { 'tab-active': tab === 'one' }]} onclick={() => (tab = 'one')}>값 하나</button>
			<button role="tab" aria-selected={tab === 'file'} class={['tab', { 'tab-active': tab === 'file' }]} onclick={() => (tab = 'file')}>설정 파일 한꺼번에</button>
		</div>

		{#if !password}<p role="status" class="text-warning text-sm">위에서 비밀번호를 넣으세요.</p>{/if}

		{#if tab === 'one'}
			<div class="grid gap-4 lg:grid-cols-2">
				<div class="flex min-w-0 flex-col gap-2">
					<h3 class="font-medium">암호화</h3>
					<label class="flex flex-col gap-1">
						<span class="text-sm">평문</span>
						<textarea id="plain" class="textarea h-24 w-full font-mono text-sm" bind:value={plain} spellcheck="false" placeholder="예: db-password"></textarea>
					</label>
					<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={wrap} /> ENC(...) 로 감싸기</label>
					{#if encrypted.error}
						<p role="alert" class="text-error text-sm">{encrypted.error}</p>
					{:else if encrypted.busy}
						<p class="text-base-content/70 text-sm" aria-live="polite">계산 중…</p>
					{:else if encrypted.value}
						<div class="flex items-start gap-2">
							<code id="enc-out" class="bg-base-200 rounded-box min-w-0 flex-1 p-2 font-mono text-xs break-all">{encrypted.value}</code>
							<CopyButton text={encrypted.value} />
						</div>
						<p class="text-base-content/70 text-xs">salt 가 무작위라 같은 평문도 매번 다른 값이 나오지만, 모두 같은 비밀번호로 풀립니다.</p>
					{/if}
				</div>
				<div class="flex min-w-0 flex-col gap-2">
					<h3 class="font-medium">복호화</h3>
					<label class="flex flex-col gap-1">
						<span class="text-sm">ENC(...) 값</span>
						<textarea id="cipher" class="textarea h-24 w-full font-mono text-sm" bind:value={cipherIn} spellcheck="false" placeholder="ENC(...) 또는 값만"></textarea>
					</label>
					{#if decrypted.error}
						<p role="alert" class="text-error text-sm">{decrypted.error}</p>
						<div class="flex items-center gap-2">
							<button class="btn btn-sm btn-soft" onclick={runGuess} disabled={!!guessing}>다른 설정으로 풀어 보기</button>
							{#if guessing}<span class="text-base-content/70 text-sm" aria-live="polite">{guessing.done} / {guessing.total} 조합 확인 중…</span>{/if}
						</div>
					{:else if decrypted.busy}
						<p class="text-base-content/70 text-sm" aria-live="polite">계산 중…</p>
					{:else if decrypted.value != null}
						<div class="flex items-start gap-2">
							<code id="dec-out" class="bg-base-200 rounded-box min-w-0 flex-1 p-2 font-mono text-sm break-all whitespace-pre-wrap">{decrypted.value}</code>
							<CopyButton text={decrypted.value ?? ''} />
						</div>
					{/if}
					{#if guesses}
						{#if guesses.length}
							<div role="status" class="flex flex-col gap-2">
								<p class="text-sm">이 설정으로 풀립니다:</p>
								<ul class="flex flex-col gap-2">
									{#each guesses as g, i (i)}
										<li class="border-base-300 rounded-box flex flex-wrap items-center gap-2 border p-2 text-sm">
											<span class="font-mono text-xs">{g.options.algorithm} · {ivLabel(g.options.iv)} · {g.options.output} · 반복 {g.options.iterations.toLocaleString()}</span>
											<code class="bg-base-200 rounded px-1 font-mono text-xs break-all">{g.plain}</code>
											<button class="btn btn-xs btn-primary ml-auto" onclick={() => useGuess(g)}>이 설정 쓰기</button>
										</li>
									{/each}
								</ul>
							</div>
						{:else}
							<p role="status" class="text-sm">{guessError || '지원하는 알고리즘·IV·출력과 반복 1,000·210,000·600,000 으로는 풀리지 않습니다. 비밀번호가 틀렸거나, 반복 횟수를 바꿔 쓰는 설정이거나, GCM·RSA 모드로 만든 값일 수 있습니다.'}</p>
						{/if}
					{/if}
				</div>
			</div>
		{:else}
			<p class="text-base-content/70 text-sm">
				application.yml · .properties 를 붙여 넣으세요. <code>ENC(...)</code> 는 평문으로 풀고, 암호화할 값은 <code>DEC(...)</code> 로 감싸 두면 <code>ENC(...)</code> 로 바꿉니다 (jasypt-maven-plugin 과 같은 표시).
			</p>
			<label class="flex flex-col gap-1">
				<span class="text-sm">설정</span>
				<textarea id="config" class="textarea h-48 w-full font-mono text-xs" bind:value={config} spellcheck="false" placeholder={'spring:\n  datasource:\n    username: DEC(app)\n    password: ENC(...)'}></textarea>
			</label>
			<div class="flex flex-wrap gap-2">
				<button class="btn btn-sm btn-primary" onclick={() => convert('decrypt')} disabled={!password || !encCount || converting}>ENC(...) {encCount}개 풀기</button>
				<button class="btn btn-sm btn-primary" onclick={() => convert('encrypt')} disabled={!password || !decCount || converting}>DEC(...) {decCount}개 암호화</button>
				{#if converting}<span class="text-base-content/70 self-center text-sm" aria-live="polite">처리 중…</span>{/if}
			</div>
			{#if convertError}<div role="alert" class="alert alert-error alert-soft text-sm">{convertError}</div>{/if}
			{#if converted}
				<div class="flex flex-wrap items-center gap-2">
					<span role="status" class="text-sm">{converted.count}개 {lastMode === 'decrypt' ? '풀었습니다' : '암호화했습니다'}{converted.failures.length ? ` · ${converted.failures.length}개 실패` : ''}</span>
					<div class="ml-auto flex gap-2">
						<CopyButton text={converted.text} label="결과 복사" />
						<button class="btn btn-xs btn-ghost border-base-300" onclick={() => ((config = converted!.text), (converted = null))}>입력에 덮어쓰기</button>
					</div>
				</div>
				{#if converted.failures.length}
					<ul class="text-error text-sm">
						{#each converted.failures as f (f.line + f.value)}<li>{f.line}번째 줄 <code class="font-mono text-xs">{f.value.length > 40 ? f.value.slice(0, 40) + '…' : f.value}</code>: {f.error}</li>{/each}
					</ul>
				{/if}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 결과 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="bg-base-200 rounded-box max-h-96 overflow-auto p-3 font-mono text-xs" tabindex="0" aria-label="변환 결과">{converted.text}</pre>
				{#if lastMode === 'decrypt'}<p class="text-warning text-xs">풀린 설정에는 비밀번호가 평문으로 들어 있습니다. 저장소에 올리지 마세요.</p>{/if}
			{/if}
		{/if}
	</div>
</section>

<section class="panel" aria-labelledby="snip-h">
	<div class="card-body gap-3">
		<h2 id="snip-h" class="font-semibold">Spring Boot 설정 · 확인 명령</h2>
		<div class="grid gap-3 lg:grid-cols-2">
			<div class="min-w-0">
				<div class="mb-1 flex items-center gap-2">
					<h3 class="text-sm font-medium">application.yml (jasypt-spring-boot)</h3>
					<CopyButton text={snippet} />
				</div>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="bg-base-200 rounded-box overflow-x-auto p-3 font-mono text-xs" tabindex="0" aria-label="application.yml 예시">{snippet}</pre>
				<p class="text-base-content/70 mt-1 text-xs">비밀번호는 파일에 쓰지 말고 환경변수 <code>JASYPT_ENCRYPTOR_PASSWORD</code> 나 <code>-Djasypt.encryptor.password=</code> 로 넘기세요.</p>
			</div>
			<div class="min-w-0">
				<div class="mb-1 flex items-center gap-2">
					<h3 class="text-sm font-medium">jasypt CLI 로 확인</h3>
					<CopyButton text={cli} />
				</div>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="bg-base-200 rounded-box overflow-x-auto p-3 font-mono text-xs whitespace-pre-wrap break-all" tabindex="0" aria-label="jasypt CLI 명령">{cli}</pre>
			</div>
		</div>
	</div>
</section>
