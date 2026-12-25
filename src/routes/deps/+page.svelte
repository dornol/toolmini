<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as P from '#lib/deps.js';
	import type { Analysis, Dep, Lib, Tree, Finding } from '#lib/deps.js';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { sendTo } from '#lib/handoff.js';
	import ShieldAlert from '@lucide/svelte/icons/shield-alert';

	let text = $state('');
	let other = $state('');
	let showCompare = $state(false);
	let treeIdx = $state<number | null>(null);
	let query = $state('');
	let sel = $state<string | null>(null);
	let open = $state(new Set<number>());
	let onlyProblems = $state(false);

	async function loadSample(id: 'GRADLE' | 'MAVEN' | 'BOOT4' | 'COMPARE') {
		const s = await import('#lib/deps-samples.js');
		if (id === 'COMPARE') {
			text = s.BEFORE;
			other = s.GRADLE;
			showCompare = true;
		} else {
			text = s[id];
			other = '';
		}
		treeIdx = null;
		sel = null;
		open = new Set();
	}
	async function onFile(e: Event, which: 'a' | 'b') {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!f) return;
		const t = await f.text();
		if (which === 'a') text = t;
		else other = t;
		treeIdx = null;
	}

	const parsed = $derived(text.trim() ? P.parse(text) : null);
	const ti = $derived(parsed ? (treeIdx ?? P.defaultTree(parsed)) : 0);
	const tree = $derived(parsed?.trees[ti]);
	const a = $derived.by((): Analysis | null => (tree && parsed ? P.analyze(tree, parsed.tool) : null));
	const parsedB = $derived(showCompare && other.trim() ? P.parse(other) : null);
	const b = $derived.by((): Analysis | null => {
		if (!parsedB || !parsedB.trees.length) return null;
		// 같은 이름의 구성이 있으면 그것과 비교
		const i = tree ? parsedB.trees.findIndex((t) => t.name === tree.name && t.project === tree.project) : -1;
		return P.analyze(parsedB.trees[i >= 0 ? i : P.defaultTree(parsedB)], parsedB.tool);
	});
	const diff = $derived(a && b ? P.diffTrees(a, b) : []);

	const conflictKeys = $derived(new Set(a?.conflicts.map((c) => c.key) ?? []));
	const findingKeys = $derived(new Set(a?.findings.flatMap((f) => f.keys) ?? []));
	const lib = $derived(sel && a ? a.libs.get(sel) : undefined);
	const matches = $derived.by(() => {
		if (!a || !query.trim()) return [];
		const q = query.trim().toLowerCase();
		return [...a.libs.values()].filter((l) => `${l.key}:${l.version}`.toLowerCase().includes(q)).slice(0, 50);
	});

	function treeName(t: Tree) {
		return `${t.project ? t.project + ' · ' : ''}${t.name}`;
	}
	function pick(k: string) {
		sel = k;
		if (!a || !tree) return;
		// 그 라이브러리가 나오는 곳까지 트리를 펼친다
		const next = new Set(open);
		for (const d of a.libs.get(k)?.occ ?? []) for (const p of P.pathOf(tree, d).slice(0, -1)) next.add(p.id);
		open = next;
		requestAnimationFrame(() => document.getElementById('lib-h')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
	}
	function toggle(id: number) {
		const n = new Set(open);
		if (n.has(id)) n.delete(id);
		else n.add(id);
		open = n;
	}
	function expandAll(v: boolean) {
		open = v && tree ? new Set(tree.deps.filter((d) => d.children.length).map((d) => d.id)) : new Set();
	}
	/** 문제 있는 라이브러리로 가는 노드만 */
	const problemPath = $derived.by(() => {
		const s = new Set<number>();
		if (!a || !tree) return s;
		for (const d of tree.deps) {
			const k = P.key(d);
			const hot = (d.requested && d.requested !== d.version && !d.constraint) || d.conflictWith || findingKeys.has(k);
			if (hot) for (const p of P.pathOf(tree, d)) s.add(p.id);
		}
		return s;
	});
	const LEVEL: Record<Finding['level'], string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info' };
	const LEVEL_LABEL: Record<Finding['level'], string> = { error: '문제', warning: '주의', info: '참고' };
	const KIND: Record<string, [string, string]> = { major: ['주 버전 다름', 'badge-error'], down: ['낮아짐', 'badge-warning'], up: ['올라감', 'badge-ghost'] };
	const DIFF: Record<string, [string, string]> = { down: ['낮아짐', 'badge-warning'], removed: ['빠짐', 'badge-error badge-soft'], added: ['새로 들어옴', 'badge-info badge-soft'], up: ['올라감', 'badge-success badge-soft'] };
	const occLabel = (d: Dep) => (d.project ? `project ${d.project}` : `${d.group}:${d.artifact}`);
	const snippetsFor = (l: Lib) => (tree && parsed ? P.snippets(l, tree, parsed.tool) : []);

	// 라이브러리 목록(group:artifact:version)을 취약점 검사로 넘겨 바로 검사
	function checkVulns() {
		if (!a) return;
		const lines = [...a.libs.values()].filter((l) => /^\d/.test(l.version)).map((l) => `${l.key}:${l.version}`);
		if (sendTo('vuln', lines.join('\n'), 'run')) goto(resolve('/vuln'));
	}

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('deps', (h) => {
		text = h.text;
	});
</script>

<h1 class="page-title">의존성 트리 분석</h1>
<p class="page-lead">
	<code>gradle dependencies</code> 나 <code>mvn dependency:tree</code> 출력을 붙여 넣으면 버전이 바뀐 라이브러리(누가 어떤 버전을 원했고 무엇으로 정해졌는지), 원한 것보다 <strong>낮아진</strong> 버전, 같이 움직여야 하는데 버전이 섞인 라이브러리(Spring·Jackson·Netty 등), 함께 있으면 안 되는 라이브러리(SLF4J 구현 둘, javax·jakarta)를 짚습니다. 라이브러리를 고르면 어디서 들어왔는지와 버전을 맞추는 Gradle·Maven 설정을 보여 주고, 업그레이드 전후 트리를 비교할 수 있습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">트리 출력</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('GRADLE')}>예시: Gradle 충돌</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('MAVEN')}>예시: Maven -Dverbose</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('BOOT4')}>예시: Spring Boot 4</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('COMPARE')}>예시: 전후 비교</button>
			</div>
		</div>
		<textarea wrap="off" class="textarea h-44 w-full font-mono text-xs" bind:value={text} oninput={() => { treeIdx = null; sel = null; }} spellcheck="false" aria-label="트리 출력" placeholder={'runtimeClasspath - Runtime classpath of source set \'main\'.\n+--- org.springframework.boot:spring-boot-starter-web -> 3.5.0\n|    +--- ...\n\n또는\n\n[INFO] com.example:app:jar:1.0\n[INFO] +- org.springframework.boot:spring-boot-starter-web:jar:3.5.0:compile'}></textarea>
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={showCompare} /> 다른 트리와 비교</label>
			<label class="btn btn-xs btn-ghost border-base-300 ml-auto">파일 열기<input type="file" class="hidden" accept=".txt,.log,text/*" onchange={(e) => onFile(e, 'a')} /></label>
		</div>
		{#if showCompare}
			<div class="flex items-center gap-2">
				<h3 class="text-sm font-semibold">비교할 트리 (바꾼 뒤)</h3>
				<label class="btn btn-xs btn-ghost border-base-300 ml-auto">파일 열기<input type="file" class="hidden" accept=".txt,.log,text/*" onchange={(e) => onFile(e, 'b')} /></label>
			</div>
			<textarea wrap="off" class="textarea h-32 w-full font-mono text-xs" bind:value={other} spellcheck="false" aria-label="비교할 트리"></textarea>
		{/if}
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">출력 얻는 법</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p>Gradle: <code>./gradlew dependencies --configuration runtimeClasspath</code> (하위 프로젝트는 <code>./gradlew :api:dependencies …</code>). 구성 이름 없이 돌린 전체 출력도 읽고, 구성을 골라 볼 수 있습니다.</p>
				<p>Maven: <code>mvn dependency:tree -Dverbose</code> — <code>-Dverbose</code> 가 있어야 충돌로 빠진 버전(omitted for conflict)과 dependencyManagement 가 바꾼 버전이 보입니다.</p>
				<p>Spring Boot 가 관리하는 버전은 Gradle 에서 <code>g:a -&gt; 버전</code> 처럼 요청 버전 없이 보입니다. 아래 진단의 취약 버전은 Log4Shell 같은 이름 있는 큰 것만 봅니다. 전체는 「취약점 전체 검사」로 봅니다.</p>
			</div>
		</details>
	</div>
</section>

{#if parsed && !parsed.trees.length}
	<div role="alert" class="alert alert-warning alert-soft mb-4 text-sm">트리를 찾지 못했습니다. <code>+---</code>(Gradle)·<code>+-</code>(Maven) 로 시작하는 줄이 있는 출력을 넣어 주세요.</div>
{:else if parsed && a && tree}
	{#if parsed.insight}
		<div role="note" class="alert alert-info alert-soft mb-4 text-sm">dependencyInsight 출력으로 보입니다. 거꾸로 된 트리라 일부만 읽습니다. 전체를 보려면 <code>dependencies --configuration runtimeClasspath</code> 출력을 넣어 주세요.</div>
	{/if}
	<section class="panel" aria-labelledby="sum-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="sum-h" class="font-semibold">{parsed.tool === 'gradle' ? 'Gradle' : 'Maven'} · {treeName(tree)}</h2>
				{#if parsed.trees.length > 1}
					<select class="select select-sm ml-auto w-auto" aria-label="구성 고르기" value={ti} onchange={(e) => { treeIdx = +(e.currentTarget as HTMLSelectElement).value; sel = null; open = new Set(); }}>
						{#each parsed.trees as t, i (i)}<option value={i}>{treeName(t)} ({t.deps.length})</option>{/each}
					</select>
				{/if}
			</div>
			<div class="stats stats-vertical sm:stats-horizontal bg-base-200">
				<div class="stat py-2"><div class="stat-title">라이브러리</div><div class="stat-value text-2xl">{a.libs.size}</div></div>
				<div class="stat py-2"><div class="stat-title">버전 바뀜</div><div class="stat-value text-2xl">{a.conflicts.length}</div><div class="stat-desc">낮아짐 {a.conflicts.filter((c) => c.kind !== 'up').length}</div></div>
				{#if a.boot}<div class="stat py-2"><div class="stat-title">Spring Boot</div><div class="stat-value text-2xl">{a.boot}</div></div>{/if}
				{#if a.spring}<div class="stat py-2"><div class="stat-title">Spring Framework</div><div class="stat-value text-2xl">{a.spring}</div></div>{/if}
			</div>
			<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
				<button class="btn btn-sm btn-soft" onclick={checkVulns}><ShieldAlert class="size-4" aria-hidden="true" />취약점 전체 검사</button>
				<span class="text-base-content/70 text-xs">이 구성의 라이브러리 {a.libs.size}개 이름·버전을 공개 취약점 DB(OSV)에 물어 CVE·고쳐진 버전을 봅니다 (아래 진단은 이름 있는 큰 취약점만)</span>
			</div>
		</div>
	</section>

	{#if a.findings.length}
		<section class="panel" aria-labelledby="dx-h">
			<div class="card-body gap-3">
				<h2 id="dx-h" class="font-semibold">진단</h2>
				{#each a.findings as f, i (i)}
					<div class="rounded-box border-base-300 border">
						<div role="note" class="alert {LEVEL[f.level]} alert-soft rounded-b-none text-sm">
							<span class="badge badge-sm">{LEVEL_LABEL[f.level]}</span><strong>{f.title}</strong>
						</div>
						<div class="grid gap-3 p-3 text-sm md:grid-cols-2">
							<ul class="list-disc space-y-0.5 pl-5">
								{#each f.facts as x, j (j)}<li class="font-mono text-xs break-all">{x}</li>{/each}
							</ul>
							<ul class="list-disc space-y-0.5 pl-5">
								{#each f.advice as x, j (j)}<li>{x}</li>{/each}
							</ul>
							{#if f.keys.length}
								<div class="flex flex-wrap gap-1 md:col-span-2">
									{#each f.keys.slice(0, 12) as k (k)}<button class="btn btn-xs btn-ghost border-base-300 font-mono" onclick={() => pick(k)}>{k.split(':')[1]}</button>{/each}
								</div>
							{/if}
						</div>
					</div>
				{/each}
			</div>
		</section>
	{/if}

	{#if diff.length || (b && a)}
		<section class="panel" aria-labelledby="diff-h">
			<div class="card-body gap-2">
				<h2 id="diff-h" class="font-semibold">비교: 바뀐 라이브러리 {diff.length}개</h2>
				{#if diff.length}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<div class="max-h-96 overflow-auto" tabindex="0" aria-label="바뀐 라이브러리 비교">
						<table class="table-xs table">
							<thead><tr><th>라이브러리</th><th>전</th><th>후</th><th></th></tr></thead>
							<tbody>
								{#each diff as r (r.key)}
									<tr>
										<td class="font-mono break-all">{r.key}</td>
										<td class="font-mono">{r.before ?? ''}</td>
										<td class="font-mono">{r.after ?? ''}</td>
										<td><span class="badge badge-sm {DIFF[r.kind][1]}">{DIFF[r.kind][0]}</span></td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{:else}
					<p class="text-base-content/70 text-sm">두 트리의 라이브러리 버전이 같습니다.</p>
				{/if}
			</div>
		</section>
	{/if}

	{#if a.conflicts.length}
		<section class="panel" aria-labelledby="cf-h">
			<div class="card-body gap-2">
				<h2 id="cf-h" class="font-semibold">버전이 바뀐 라이브러리</h2>
				<p class="text-base-content/70 text-xs">요청한 버전과 실제로 쓰는 버전이 다른 것. 올라간 것은 대개 괜찮고, 낮아지거나 주 버전이 다르면 실행 중 오류가 날 수 있습니다.</p>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<div class="max-h-[28rem] overflow-auto" tabindex="0" aria-label="버전이 바뀐 라이브러리">
					<table class="table-xs table">
						<thead><tr><th>라이브러리</th><th>쓰는 버전</th><th>원한 버전 (누가)</th><th></th></tr></thead>
						<tbody>
							{#each a.conflicts as c (c.key)}
								<tr class="hover:bg-base-200 cursor-pointer" onclick={() => pick(c.key)}>
									<td class="font-mono break-all">{c.key}</td>
									<td class="font-mono font-semibold">{c.version}</td>
									<td>
										{#each c.asks.slice(0, 4) as x, j (j)}<div class="font-mono break-all"><span class={P.compareVersions(x.version, c.version) > 0 ? 'text-warning font-semibold' : ''}>{x.version}</span> <span class="text-base-content/60">← {x.by}</span></div>{/each}
										{#if c.asks.length > 4}<div class="text-base-content/60">외 {c.asks.length - 4}곳</div>{/if}
									</td>
									<td><span class="badge badge-sm {KIND[c.kind][1]}">{KIND[c.kind][0]}</span></td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	{/if}

	<section class="panel" aria-labelledby="lib-h">
		<div class="card-body gap-3">
			<h2 id="lib-h" class="font-semibold">라이브러리 찾기 · 어디서 들어왔나</h2>
			<input class="input input-sm w-full font-mono" placeholder="이름으로 찾기 (예: jackson-databind, guava, netty)" bind:value={query} aria-label="라이브러리 찾기" />
			{#if matches.length}
				<div class="flex flex-wrap gap-1">
					{#each matches as m (m.key)}<button class="btn btn-xs font-mono {sel === m.key ? 'btn-primary' : 'btn-ghost border-base-300'}" onclick={() => pick(m.key)}>{m.artifact}:{m.version}</button>{/each}
				</div>
			{/if}
			{#if lib}
				<div class="rounded-box border-base-300 flex flex-col gap-3 border p-3">
					<div class="flex flex-wrap items-baseline gap-2">
						<span class="font-mono font-semibold break-all">{lib.key}</span>
						<span class="badge badge-neutral badge-sm">{lib.version}</span>
						{#if lib.requested.filter((v) => v !== lib.version).length}<span class="text-base-content/70 text-xs">원한 버전: {lib.requested.join(', ')}</span>{/if}
					</div>
					<div>
						<h3 class="mb-1 text-xs font-semibold">들어온 경로 {lib.occ.length}곳</h3>
						<ul class="space-y-1 text-xs">
							{#each lib.occ.slice(0, 20) as d (d.id)}
								<li class="font-mono break-all">
									{#each P.pathOf(tree, d) as p, k (p.id)}{#if k > 0}<span class="text-base-content/60"> → </span>{/if}<span class={k === P.pathOf(tree, d).length - 1 ? 'font-semibold' : ''}>{occLabel(p)}{p.requested || p.version ? ':' : ''}{p.requested && p.requested !== p.version ? `${p.requested}→${p.version}` : p.version}</span>{/each}
									{#if d.conflictWith}<span class="badge badge-warning badge-xs ml-1">{d.conflictWith} 에 밀림</span>{/if}
									{#if d.managedFrom && d.managedFrom !== d.version}<span class="badge badge-ghost badge-xs ml-1">관리 버전 (원래 {d.managedFrom})</span>{/if}
									<span class="text-base-content/60 ml-1">{d.line}번 줄</span>
								</li>
							{/each}
						</ul>
					</div>
					<div class="grid gap-2 lg:grid-cols-2">
						{#each snippetsFor(lib) as s (s.label)}
							<div>
								<div class="mb-1 flex items-center gap-2"><span class="text-xs font-semibold">{s.label}</span><span class="ml-auto"><CopyButton text={s.code} /></span></div>
								<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
								<pre class="bg-base-200 rounded-box overflow-auto p-2 text-xs" tabindex="0" aria-label={s.label}>{s.code}</pre>
							</div>
						{/each}
					</div>
				</div>
			{/if}
		</div>
	</section>

	<section class="panel" aria-labelledby="tree-h">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="tree-h" class="font-semibold">트리 ({tree.deps.length}줄)</h2>
				<label class="ml-auto flex cursor-pointer items-center gap-2 text-xs"><input type="checkbox" class="toggle toggle-xs" bind:checked={onlyProblems} /> 문제로 가는 길만</label>
				<button class="btn btn-xs btn-ghost border-base-300" onclick={() => expandAll(true)}>모두 펼치기</button>
				<button class="btn btn-xs btn-ghost border-base-300" onclick={() => expandAll(false)}>모두 접기</button>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 트리는 키보드로 스크롤할 수 있어야 한다 -->
			<div class="bg-base-200 rounded-box max-h-[36rem] overflow-auto p-2 font-mono text-xs" tabindex="0" role="region" aria-label="바뀐 라이브러리 비교">
				{#snippet node(id: number)}
					{const d = $derived(tree!.deps[id])}
					{const k = $derived(P.key(d))}
					{const changed = $derived(d.requested && d.requested !== d.version && !d.constraint)}
					{const isOpen = $derived(open.has(id) || (onlyProblems && problemPath.has(id)))}
					{#if !onlyProblems || problemPath.has(id)}
						<div class="tree-row {sel === k ? 'bg-primary/15' : ''}" style="padding-left: {d.depth * 1.1}rem">
							{#if d.children.length}
								<button class={['chev', { open: isOpen }]} onclick={() => toggle(id)} aria-label={isOpen ? '접기' : '펼치기'} aria-expanded={isOpen}><ChevronRight size={12} /></button>
							{:else}<span class="chev"></span>{/if}
							<button class="min-w-0 text-left break-all {d.repeated || d.constraint || d.unresolved ? 'text-base-content/60' : ''}" onclick={() => !d.project && pick(k)}>
								{#if d.project}<span class="text-info">project {d.project}</span>{:else}<span>{d.group}:</span><span class="font-semibold">{d.artifact}</span>{/if}
								{#if d.version || d.requested}<span>:{#if changed}<span class={P.compareVersions(d.requested!, d.version) > 0 ? 'text-warning' : 'text-base-content/60'}>{d.requested}</span> → <span class="font-semibold">{d.version}</span>{:else}{d.version}{/if}</span>{/if}
								{#if d.conflictWith}<span class="text-warning"> (→ {d.conflictWith})</span>{/if}
								{#if d.scope && d.scope !== 'compile'}<span class="text-base-content/60"> [{d.scope}]</span>{/if}
								{#if d.repeated}<span class="text-base-content/60"> (*)</span>{/if}
								{#if d.constraint}<span class="text-base-content/60"> (제약)</span>{/if}
								{#if d.failed}<span class="text-error"> FAILED</span>{/if}
								{#if findingKeys.has(k) || conflictKeys.has(k)}<span class="text-warning"> ●</span>{/if}
							</button>
						</div>
						{#if isOpen}{#each d.children as c (c)}{@render node(c)}{/each}{/if}
					{/if}
				{/snippet}
				{#each tree.tops as id (id)}{@render node(id)}{/each}
			</div>
		</div>
	</section>
{/if}

<style>
	.tree-row {
		display: flex;
		align-items: flex-start;
		gap: 0.25rem;
		line-height: 1.5;
	}
	.chev {
		flex-shrink: 0;
		width: 14px;
		height: 18px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		transition: transform 0.1s;
	}
	.chev.open {
		transform: rotate(90deg);
	}
</style>
