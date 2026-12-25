<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import { saveFile } from '#lib/download.js';
	import type * as BT from '#lib/bootupgrade.js';

	// 분석기는 Boot 메타데이터(약 300KB)를 품고 있어 이 페이지에서만 불러온다
	let B = $state<typeof BT | null>(null);
	import('#lib/bootupgrade.js').then((m) => (B = m));

	type F = { name: string; text: string };
	let files = $state<F[]>([{ name: 'application.yml', text: '' }]);
	let active = $state(0);
	let from = $state('auto');
	let to = $state('4.0');
	let levelFilter = $state<'all' | 'error' | 'warning' | 'info'>('all');

	const minors = $derived(B?.MINORS ?? ['2.7', '3.0', '3.1', '3.2', '3.3', '3.4', '3.5', '4.0', '4.1', '4.2']);
	const filled = $derived(files.filter((f) => f.text.trim()));
	const result = $derived(B && filled.length ? B.analyze(filled, from === 'auto' ? '' : from, to) : null);
	const fromUsed = $derived(from !== 'auto' ? from : result?.detected?.version ? result.detected.version.split('.').slice(0, 2).join('.') : minors[0]);
	const shown = $derived((result?.issues ?? []).filter((i) => levelFilter === 'all' || i.level === levelFilter));
	const count = (l: string) => result?.issues.filter((i) => i.level === l).length ?? 0;
	const rewritten = $derived((result?.files ?? []).filter((f) => f.rewritten));

	async function loadSample() {
		const m = await import('#lib/boot-samples.js');
		files = m.SAMPLE.map((x) => ({ ...x }));
		active = 0;
		from = 'auto';
		to = '4.0';
	}
	async function onFiles(list: File[]) {
		const add = await Promise.all(list.map(async (f) => ({ name: f.name, text: await f.text() })));
		files = [...files.filter((f) => f.text.trim()), ...add];
		active = files.length - add.length;
	}
	function addFile() {
		files = [...files, { name: `파일${files.length + 1}.java`, text: '' }];
		active = files.length - 1;
	}
	function removeFile(i: number) {
		files = files.filter((_, k) => k !== i);
		if (!files.length) files = [{ name: 'application.yml', text: '' }];
		active = Math.min(active, files.length - 1);
	}
	onHandoff('boot-upgrade', (h) => {
		const name = /^\s*(package|import)\s/m.test(h.text) ? 'Main.java' : /<project/.test(h.text) ? 'pom.xml' : /plugins\s*\{/.test(h.text) ? 'build.gradle.kts' : /^\s*[\w.-]+\s*=/m.test(h.text) ? 'application.properties' : 'application.yml';
		files = [{ name, text: h.text }];
		active = 0;
	});
	const LV: Record<string, string> = { error: 'badge-error', warning: 'badge-warning', info: 'badge-info' };
	const LV_LABEL: Record<string, string> = { error: '고쳐야 함', warning: '권장', info: '확인' };
	const KIND: Record<string, string> = { 'key-renamed': '키 이름 바뀜', 'key-removed': '키 없어짐', 'key-deprecated': '키 deprecated', 'key-unknown': '모르는 키', value: '값', jakarta: 'jakarta', 'class-moved': '패키지 이동', 'class-removed': '클래스 없어짐', api: 'API', starter: '스타터', java: 'Java', factories: '자동 설정' };
</script>

<h1 class="page-title">Spring Boot 업그레이드 검사</h1>
<p class="page-lead">
	application.yml·properties, Java·Kotlin 코드, pom.xml·build.gradle 을 넣으면 올릴 버전에서 이름이 바뀌었거나 없어진 설정 키, javax → jakarta, 옮겨 간 Boot 클래스, 없어진 Spring Security API, 이름이 바뀐 스타터, Java 버전을 줄 번호와 함께 짚고 고친 설정 파일을 만듭니다. 설정 키·클래스·스타터는 Boot {minors[0]}~{minors.at(-1)} jar 의 메타데이터에서 뽑았고, 설정 키 판정은 spring-boot-properties-migrator 결과와 맞춰 보았습니다. 파일은 브라우저 밖으로 나가지 않습니다.
</p>

<div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
	<section class="panel" aria-labelledby="in-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="in-h" class="font-semibold">파일</h2>
				<button class="btn btn-xs btn-soft ml-auto" onclick={loadSample}>예시 (Boot 2.7 프로젝트)</button>
			</div>
			<div class="flex flex-wrap items-end gap-3">
				<label class="text-sm">지금 버전
					<select id="bu-from" class="select select-sm mt-1 block w-auto min-w-44" bind:value={from}>
						<option value="auto">자동 (pom·gradle 에서){result?.detected?.version ? ` → ${result.detected.version}` : ''}</option>
						{#each minors as m (m)}<option value={m}>{m}</option>{/each}
					</select>
				</label>
				<span class="pb-2">→</span>
				<label class="text-sm">올릴 버전
					<select id="bu-to" class="select select-sm mt-1 block w-28" bind:value={to}>
						{#each minors as m (m)}<option value={m}>{m}</option>{/each}
					</select>
				</label>
			</div>
			<!-- tablist 안에는 탭만 둔다 (빼기·더하기 버튼은 옆에) -->
			<div class="flex flex-wrap items-center gap-1">
				<div role="tablist" class="tabs tabs-box tabs-sm flex-wrap">
					{#each files as f, i (i)}
						<button role="tab" class={['tab', { 'tab-active': i === active }]} aria-selected={i === active} onclick={() => (active = i)}>{f.name}</button>
					{/each}
				</div>
				{#if files.length > 1 && files[active]}<button class="btn btn-ghost btn-xs" aria-label="{files[active].name} 빼기" onclick={() => removeFile(active)}>×</button>{/if}
				<button class="btn btn-ghost btn-xs" onclick={addFile} aria-label="파일 더하기">+</button>
			</div>
			{#if files[active]}
				<input class="input input-sm w-full font-mono" bind:value={files[active].name} aria-label="파일 이름 (확장자로 형식을 정함)" />
				<textarea id="bu-text" class="textarea h-80 w-full font-mono text-xs" bind:value={files[active].text} spellcheck="false" aria-label="파일 내용" placeholder="application.yml, application.properties, *.java, *.kt, pom.xml, build.gradle(.kts), spring.factories 내용"></textarea>
			{/if}
			<DropZone onfiles={onFiles} multiple accept=".yml,.yaml,.properties,.java,.kt,.kts,.gradle,.xml,.factories,.toml" label="파일 여러 개를 끌어다 놓거나 클릭해서 선택" />
		</div>
	</section>

	<section class="panel" aria-labelledby="out-h">
		<div class="card-body gap-3">
			<h2 id="out-h" class="font-semibold">결과 {#if result}<span class="text-base-content/60 text-sm font-normal">Boot {fromUsed} → {to}</span>{/if}</h2>
			{#if !B}
				<p class="text-sm">Boot 메타데이터를 불러오는 중…</p>
			{:else if !result}
				<p class="text-base-content/70 text-sm">파일을 넣거나 예시를 눌러 보세요.</p>
			{:else}
				{#if from === 'auto' && !result.detected}
					<div role="note" class="alert alert-warning alert-soft py-2 text-sm">pom.xml·build.gradle 이 없어 지금 버전을 {minors[0]} 로 보았습니다. 지금 버전을 고르면 그 뒤의 변화만 봅니다.</div>
				{/if}
				<div class="flex flex-wrap gap-2" role="group" aria-label="수준 거르기">
					{#each [['all', `전체 ${result.issues.length}`], ['error', `고쳐야 함 ${count('error')}`], ['warning', `권장 ${count('warning')}`], ['info', `확인 ${count('info')}`]] as [k, l] (k)}
						<button class="btn btn-xs {levelFilter === k ? 'btn-neutral' : 'btn-ghost border-base-300'}" aria-pressed={levelFilter === k} onclick={() => (levelFilter = k as typeof levelFilter)}>{l}</button>
					{/each}
				</div>
				{#each result.files.filter((f) => f.error) as f (f.name)}
					<div role="alert" class="alert alert-error alert-soft py-2 text-sm">{f.name}: {f.error}</div>
				{/each}
				{#if !result.issues.length}
					<div role="status" class="alert alert-success alert-soft text-sm">바꿀 것을 찾지 못했습니다.</div>
				{/if}
				<ul class="flex flex-col gap-2" id="bu-issues">
					{#each shown as it, i (i)}
						<li class="border-base-300 rounded-box border p-2 text-sm">
							<div class="flex flex-wrap items-center gap-1.5">
								<span class="badge badge-sm {LV[it.level]}">{LV_LABEL[it.level]}</span>
								<span class="badge badge-sm badge-ghost">{KIND[it.kind]}</span>
								<button class="link text-base-content/60 font-mono text-xs" onclick={() => (active = Math.max(0, files.findIndex((f) => f.name === it.file)))}>{it.file}:{it.line}</button>
								{#if it.at}<span class="text-base-content/60 text-xs">Boot {it.at}</span>{/if}
							</div>
							<div class="mt-1 font-mono text-xs break-all">{it.subject}</div>
							<div class="mt-1 font-medium">{it.title}</div>
							{#if it.detail}<div class="text-base-content/70 mt-0.5 text-xs">{it.detail}</div>{/if}
							{#if it.replacement}<div class="mt-1 flex items-center gap-1"><code class="bg-success/10 rounded px-1 text-xs break-all">{it.replacement}</code><CopyButton text={it.replacement} /></div>{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</section>
</div>

{#if result}
	{#each rewritten as f (f.name)}
		<section class="panel mt-4" aria-label="고친 {f.name}">
			<div class="card-body gap-2">
				<div class="flex flex-wrap items-center gap-2">
					<h2 class="font-semibold">고친 {f.name}</h2>
					<span class="text-base-content/60 text-xs">키 {f.renamed}개 바꿈{f.dropped ? ` · 없어진 키 ${f.dropped}개 ${f.kind === 'yaml' ? '지움' : '주석 처리'}` : ''}{f.kind === 'yaml' ? ' · 주석은 빠집니다' : ''}</span>
					<span class="ml-auto flex gap-2"><CopyButton text={f.rewritten ?? ''} /><button class="btn btn-xs btn-ghost border-base-300" onclick={() => saveFile(f.rewritten ?? '', f.name, 'text/plain;charset=utf-8')}>내려받기</button></span>
				</div>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 결과 상자 -->
				<pre class="bg-base-200 rounded-box max-h-96 overflow-auto p-3 font-mono text-xs" tabindex="0">{f.rewritten}</pre>
			</div>
		</section>
	{/each}
	{#if result.notes.length}
		<section class="panel mt-4" aria-labelledby="notes-h">
			<div class="card-body gap-2">
				<h2 id="notes-h" class="font-semibold">코드로 다 잡을 수 없는 변화</h2>
				{#each result.notes as n (n.at)}
					<h3 class="mt-1 text-sm font-semibold">Boot {n.at}</h3>
					<ul class="list-disc pl-5 text-sm">{#each n.items as x (x)}<li>{x}</li>{/each}</ul>
				{/each}
				<p class="text-base-content/60 text-xs">실제 앱에서 확인하려면 spring-boot-properties-migrator 를 runtimeOnly 로 잠깐 넣고 띄워 보세요. 시작 로그에 바뀐 키를 알려 줍니다.</p>
			</div>
		</section>
	{/if}
{/if}
