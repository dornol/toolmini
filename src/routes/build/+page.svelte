<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import FindingList from '#lib/FindingList.svelte';
	import * as B from '#lib/buildlog.js';

	let text = $state('');
	let selLine = $state<number | null>(null);
	let logFilter = $state<'key' | 'err' | 'all'>('key');

	const SAMPLE_BUTTONS: [string, string][] = [
		['gradle-compile', 'Gradle 컴파일'],
		['gradle-test', 'Gradle 테스트'],
		['gradle-resolve', '의존성 없음'],
		['gradle-repo', '저장소 접속'],
		['gradle-toolchain', 'toolchain'],
		['gradle-plugin', '플러그인'],
		['gradle-typo', '스크립트 오타'],
		['gradle-oldjvm', 'Gradle JVM'],
		['maven-compile', 'Maven 컴파일'],
		['maven-test', 'Maven 테스트'],
		['maven-resolve', 'Maven 의존성'],
		['maven-release', 'release 버전'],
		['maven-badpom', 'pom 문법']
	];
	async function loadSample(id: string) {
		const m = await import('#lib/build-samples.js');
		text = m.SAMPLES.find((s) => s.id === id)!.text;
		selLine = null;
		logFilter = 'key';
	}
	async function onFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!f) return;
		text = await f.text();
		selLine = null;
	}

	const a = $derived(text.trim() ? B.analyze(text) : null);
	const unknown = $derived(!!a && a.tool === 'unknown' && a.outcome === 'unknown' && !a.compileErrors.length);
	const ERR = /error|FAILED|FAILURE|Could not|Exception|\[ERROR\]|^e: |^\s*> /;
	const shown = $derived.by(() => {
		if (!a) return [] as { n: number; t: string }[];
		const all = a.lines.map((t, i) => ({ n: i + 1, t }));
		if (logFilter === 'all') return all;
		if (logFilter === 'err') return all.filter((l) => ERR.test(l.t) || a.key.has(l.n));
		return all.filter((l) => a.key.has(l.n));
	});
	function goLine(n: number) {
		selLine = n;
		if (logFilter !== 'all' && !shown.some((l) => l.n === n)) logFilter = 'all';
		requestAnimationFrame(() => document.getElementById(`ln-${n}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
	}
	const headline = $derived.by(() => {
		if (!a) return null;
		const what = a.tool === 'gradle' ? 'Gradle' : a.tool === 'maven' ? 'Maven' : '빌드';
		if (a.outcome === 'success') return { cls: 'alert-success', text: `${what} 빌드 성공${a.info.took ? ` (${a.info.took})` : ''}` };
		if (a.outcome === 'fail') return { cls: 'alert-error', text: `${what} 빌드 실패${a.failedTask ? `: ${a.failedTask}` : ''}` };
		return { cls: 'alert-warning', text: `${what} 출력이지만 성공·실패 줄이 없습니다 (출력이 잘렸을 수 있음)` };
	});

	onHandoff('build', (h) => {
		text = h.text;
	});
</script>

<h1 class="page-title">빌드 실패 분석 (Gradle · Maven)</h1>
<p class="page-lead">
	빌드가 깨졌을 때 출력을 붙여 넣으면 실패한 태스크·골, 컴파일 오류, 실패한 테스트를 모으고, 의존성·플러그인을 못 받은 이유(DNS·인증·인증서·프록시), Java 버전이 안 맞는 경우(Gradle 실행 JVM·release·toolchain·class file version), 빌드 스크립트 오타를 <strong>확인한 사실</strong>과 <strong>추정한 원인</strong>으로 나눠 적습니다. stdout·stderr 가 섞인 CI 로그와 ANSI 색, GitHub Actions 시각 접두어도 읽습니다. 출력은 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">빌드 출력</h2>
			<div class="ml-auto flex flex-wrap gap-1.5">
				{#each SAMPLE_BUTTONS as [id, label] (id)}
					<button class="btn btn-xs btn-soft" onclick={() => loadSample(id)}>예시: {label}</button>
				{/each}
			</div>
		</div>
		<BigText wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={text} oninput={() => (selLine = null)} spellcheck="false" aria-label="빌드 출력" placeholder={'FAILURE: Build failed with an exception.\n\n* What went wrong:\nExecution failed for task \':compileJava\'.\n…\nBUILD FAILED in 5s\n\n또는\n\n[ERROR] Failed to execute goal org.apache.maven.plugins:maven-compiler-plugin:3.14.1:compile …'} />
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<label class="btn btn-xs btn-ghost border-base-300 ml-auto">파일 열기<input type="file" class="hidden" accept=".log,.txt,text/*" onchange={onFile} /></label>
		</div>
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">출력 얻는 법</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p>터미널: <code>./gradlew build 2&gt;&amp;1 | tee build.log</code>, <code>mvn -B package 2&gt;&amp;1 | tee build.log</code>. CI 는 실패한 단계의 로그 전체(GitHub Actions 는 ⋯ → View raw logs)를 넣으세요.</p>
				<p>Gradle 은 <code>* What went wrong:</code> 문단을, Maven 은 <code>[ERROR]</code> 줄을 주로 봅니다. 원인이 안 보이면 <code>--stacktrace</code>(Gradle)·<code>-e</code>(Maven) 를 붙여 다시 돌린 출력을 넣으세요.</p>
			</div>
		</details>
	</div>
</section>

{#if unknown}
	<div role="alert" class="alert alert-warning alert-soft mb-4 text-sm">Gradle·Maven 출력으로 보이지 않습니다. 빌드 명령의 출력 전체를 붙여 넣어 주세요.</div>
{:else if a && headline}
	<section class="panel" aria-labelledby="sum-h">
		<div class="card-body gap-3">
			<h2 id="sum-h" class="sr-only">요약</h2>
			<div role="status" class="alert {headline.cls} alert-soft text-base font-semibold break-all">{headline.text}</div>
			<div class="flex flex-wrap gap-2 text-xs">
				{#if a.info.gradle}<span class="badge badge-neutral badge-sm">Gradle {a.info.gradle}</span>{/if}
				{#if a.info.maven}<span class="badge badge-neutral badge-sm">Maven {a.info.maven}</span>{/if}
				{#if a.info.java}<span class="badge badge-neutral badge-soft badge-sm">Java {a.info.java}</span>{/if}
				{#if a.info.project}<span class="badge badge-ghost badge-sm font-mono">{a.info.project}</span>{/if}
				{#if a.info.took}<span class="badge badge-ghost badge-sm">{a.info.took}</span>{/if}
				{#if a.compileErrors.length}<span class="badge badge-error badge-soft badge-sm">컴파일 오류 {a.compileErrors.length}</span>{/if}
				{#if a.tests.total !== undefined}<span class="badge badge-sm {a.tests.failures.length ? 'badge-error' : 'badge-success'} badge-soft">테스트 {a.tests.total}개{a.tests.failures.length ? ` · 실패 ${a.tests.failures.length}` : ''}{a.tests.skipped ? ` · 건너뜀 ${a.tests.skipped}` : ''}</span>{/if}
			</div>
			{#if a.where}<p class="font-mono text-xs break-all">{a.where}</p>{/if}
		</div>
	</section>

	<section class="panel" aria-labelledby="dx-h">
		<div class="card-body gap-3">
			<h2 id="dx-h" class="font-semibold">진단</h2>
			<FindingList findings={a.findings} {goLine} />
		</div>
	</section>

	{#if a.compileErrors.length}
		<section class="panel" aria-labelledby="ce-h">
			<div class="card-body gap-2">
				<h2 id="ce-h" class="font-semibold">컴파일 오류 {a.compileErrors.length}개</h2>
				<div class="overflow-x-auto">
					<table class="table-xs table">
						<thead><tr><th>파일:줄</th><th>오류</th></tr></thead>
						<tbody>
							{#each a.compileErrors as e (e.n)}
								<tr>
									<td class="font-mono whitespace-nowrap"><button class="link link-hover" onclick={() => goLine(e.n)}>{e.file.replace(/^.*\/src\//, 'src/').replace(/^.*\//, '')}{e.line ? `:${e.line}` : ''}</button></td>
									<td class="font-mono break-all">{e.msg}{#if e.detail.length}<div class="text-base-content/60 whitespace-pre-wrap">{e.detail.join('\n')}</div>{/if}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	{/if}

	{#if a.tests.failures.length}
		<section class="panel" aria-labelledby="tf-h">
			<div class="card-body gap-2">
				<h2 id="tf-h" class="font-semibold">실패한 테스트 {a.tests.failures.length}개</h2>
				<div class="overflow-x-auto">
					<table class="table-xs table">
						<thead><tr><th>테스트</th><th>종류</th><th>예외</th><th>위치</th></tr></thead>
						<tbody>
							{#each a.tests.failures as t (t.n)}
								<tr>
									<td class="font-mono"><button class="link link-hover text-left break-all" onclick={() => goLine(t.n)}>{t.cls.replace(/^.*\./, '')}.{t.method}</button></td>
									<td class={t.kind === 'error' ? 'text-error' : 'text-warning'}>{t.kind === 'error' ? '오류' : '단언 실패'}</td>
									<td class="font-mono break-all">{t.exception?.replace(/^.*\./, '') ?? ''}{#if t.message}<div class="text-base-content/70">{t.message}</div>{/if}</td>
									<td class="font-mono whitespace-nowrap">{t.at ?? ''}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<p class="text-base-content/70 text-xs">자세한 출력은 <code>build/reports/tests/test/index.html</code>(Gradle)·<code>target/surefire-reports/</code>(Maven) 에 있습니다.</p>
			</div>
		</section>
	{/if}

	<section class="panel" aria-labelledby="log-h">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="log-h" class="font-semibold">빌드 출력</h2>
				<div class="join ml-auto" role="group" aria-label="줄 거르기">
					<button class="btn btn-xs join-item {logFilter === 'key' ? 'btn-active' : ''}" onclick={() => (logFilter = 'key')}>판정에 쓴 줄</button>
					<button class="btn btn-xs join-item {logFilter === 'err' ? 'btn-active' : ''}" onclick={() => (logFilter = 'err')}>오류 줄</button>
					<button class="btn btn-xs join-item {logFilter === 'all' ? 'btn-active' : ''}" onclick={() => (logFilter = 'all')}>모두 ({a.lines.length})</button>
				</div>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 로그는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="bg-base-200 rounded-box max-h-[32rem] overflow-auto p-2 font-mono text-xs" tabindex="0" role="region" aria-label="빌드 출력">
				{#each shown as l (l.n)}
					<div id="ln-{l.n}" class="flex gap-2 {selLine === l.n ? 'bg-warning/25' : ''} {a.key.has(l.n) ? 'font-semibold' : ''} {/\[ERROR\]|error:|FAILED|^e: /.test(l.t) ? 'text-error' : ''}">
						<span class="text-base-content/70 w-10 shrink-0 text-right tabular-nums select-none">{l.n}</span>
						<span class="min-w-0 break-all whitespace-pre-wrap">{l.t}</span>
					</div>
				{:else}
					<p class="text-base-content/60">표시할 줄이 없습니다.</p>
				{/each}
			</div>
		</div>
	</section>
{/if}
