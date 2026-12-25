<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import { saveFile } from '#lib/download.js';
	import { pomToGradle, gradleToPom, detectBuildKind, DEFAULT_CONV } from '#lib/buildconv.js';

	let input = $state('');
	let dir = $state<'auto' | 'pom' | 'gradle'>('auto');
	let indent = $state<'\t' | '    '>(DEFAULT_CONV.indent as '\t');
	let fileIdx = $state(0);

	async function loadSample(id: 'POM' | 'GRADLE') {
		const m = await import('#lib/buildconv-samples.js');
		input = m[id];
		dir = 'auto';
	}
	async function onFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (f) input = await f.text();
	}

	const kind = $derived(dir === 'auto' ? detectBuildKind(input) : dir);
	const r = $derived.by(() => {
		if (!input.trim()) return null;
		if (!kind) return { ok: false as const, error: 'pom.xml 인지 build.gradle.kts 인지 알 수 없습니다. 위에서 방향을 고르세요.' };
		try {
			return { ok: true as const, ...(kind === 'pom' ? pomToGradle(input, { indent }) : gradleToPom(input, { indent })) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});
	$effect(() => {
		if (r?.ok && fileIdx >= r.files.length) fileIdx = 0;
	});

	const PREF = 'buildconv-indent';
	onMount(() => {
		const v = localStorage.getItem(PREF);
		if (v === 'tab') indent = '\t';
		else if (v === '4') indent = '    ';
	});
	$effect(() => {
		localStorage.setItem(PREF, indent === '\t' ? 'tab' : '4');
	});

	onHandoff('buildconv', (h) => {
		input = h.text;
		dir = 'auto';
	});
</script>

<h1 class="page-title">pom.xml ↔ build.gradle.kts</h1>
<p class="page-lead">
	Maven 과 Gradle(Kotlin DSL) 빌드 파일을 서로 옮깁니다. 의존성 scope ↔ configuration, BOM(import ↔ platform·dependencyManagement), properties 변수, Spring Boot·Kotlin·Lombok·MapStruct 설정, 저장소를 Spring Initializr 가 만드는 모양으로 바꿉니다. 옮기지 못한 것은 아래에 알려 줍니다.
</p>

<section class="panel">
	<div class="card-body gap-4">
		<div class="flex flex-wrap items-center gap-3">
			<div class="join" role="group" aria-label="방향">
				<button class="btn btn-sm join-item {dir === 'auto' ? 'btn-primary' : ''}" aria-pressed={dir === 'auto'} onclick={() => (dir = 'auto')}>자동{dir === 'auto' && kind ? ` (${kind === 'pom' ? 'pom → Gradle' : 'Gradle → pom'})` : ''}</button>
				<button class="btn btn-sm join-item {dir === 'pom' ? 'btn-primary' : ''}" aria-pressed={dir === 'pom'} onclick={() => (dir = 'pom')}>pom.xml → Gradle</button>
				<button class="btn btn-sm join-item {dir === 'gradle' ? 'btn-primary' : ''}" aria-pressed={dir === 'gradle'} onclick={() => (dir = 'gradle')}>Gradle → pom.xml</button>
			</div>
			<select class="select select-sm w-auto" bind:value={indent} aria-label="들여쓰기">
				<option value={'\t'}>탭 들여쓰기</option>
				<option value={'    '}>공백 4칸</option>
			</select>
			<div class="ml-auto flex flex-wrap gap-2">
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('POM')}>예시: pom.xml</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('GRADLE')}>예시: build.gradle.kts</button>
				<label class="btn btn-xs btn-ghost border-base-300">파일 열기<input type="file" class="hidden" accept=".xml,.kts,.gradle" onchange={onFile} /></label>
			</div>
		</div>
		<div class="grid gap-4 xl:grid-cols-2">
			<div>
				<textarea id="bc-in" wrap="off" class="textarea h-[32rem] w-full font-mono text-xs" bind:value={input} spellcheck="false" aria-label="pom.xml 또는 build.gradle.kts" placeholder={'<project>…</project>  또는  plugins { … } dependencies { … }\n\nGradle 쪽은 settings.gradle.kts 의 rootProject.name 줄을 같이 붙이면 artifactId 로 씁니다.'}></textarea>
				{#if r && !r.ok}<p class="text-error mt-1 text-sm" role="alert">{r.error}</p>{/if}
			</div>
			<div class="min-w-0">
				{#if r?.ok}
					<div class="mb-2 flex flex-wrap items-center gap-2">
						<div role="tablist" class="tabs tabs-box tabs-sm" aria-label="파일">
							{#each r.files as f, i (f.name)}
								<button role="tab" class={['tab', { 'tab-active': fileIdx === i }]} aria-selected={fileIdx === i} onclick={() => (fileIdx = i)}>{f.name}</button>
							{/each}
						</div>
						<div class="ml-auto flex gap-2">
							<CopyButton text={r.files[fileIdx]?.code ?? ''} />
							<button class="btn btn-sm" onclick={() => r?.ok && saveFile(r.files[fileIdx].code, r.files[fileIdx].name, 'text/plain;charset=utf-8')}>다운로드</button>
						</div>
					</div>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre id="bc-out" tabindex="0" aria-label="변환 결과" class="output h-[29rem] overflow-auto whitespace-pre text-xs">{r.files[fileIdx]?.code}</pre>
					{#if r.notes.length}
						<ul class="mt-2 space-y-1 text-sm" id="bc-notes">
							{#each r.notes as n (n)}<li class="bg-base-200 rounded-field px-2 py-1">{n}</li>{/each}
						</ul>
					{/if}
				{/if}
			</div>
		</div>
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">옮긴 뒤 확인할 것</summary>
			<ul class="mt-2 list-disc space-y-1 pl-5">
				<li>버전 충돌을 푸는 방식이 다릅니다: Maven 은 의존성 나무에서 가까운 것, Gradle 은 높은 버전을 고릅니다. <code>./gradlew dependencies</code> 와 <code>mvn dependency:tree</code> 로 실제 버전을 비교하세요 (<a class="link" href={resolve('/deps')}>의존성 트리 분석</a>).</li>
				<li>Gradle 의 <code>developmentOnly</code>(devtools)·<code>annotationProcessor</code> 는 Maven 에서 optional 의존성과 <code>annotationProcessorPaths</code> 로 나뉩니다. 실행 jar 에는 둘 다 들어가지 않습니다.</li>
				<li>Gradle 9 는 JUnit 5 를 돌리려면 <code>junit-platform-launcher</code> 가 필요해 넣었습니다. Maven(surefire)은 알아서 붙입니다.</li>
				<li>Groovy DSL(<code>build.gradle</code>)과 버전 카탈로그(<code>libs.versions.toml</code>)는 읽지 않습니다.</li>
			</ul>
		</details>
	</div>
</section>
