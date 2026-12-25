<script lang="ts">
	import { onHandoff, onFileHandoff } from '#lib/handoff.js';
	import DropZone from '#lib/DropZone.svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as J from '#lib/jar.js';
	import type { Report, ClassDetail, Lib, Finding } from '#lib/jar.js';
	import { isZip } from '#lib/zip.js';
	import { javaOfMajor, isLts } from '#lib/javaver.js';
	import { formatBytes } from '#lib/utils.js';
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { sendTo } from '#lib/handoff.js';
	import ShieldAlert from '@lucide/svelte/icons/shield-alert';

	let fileName = $state('');
	let report = $state<Report | null>(null);
	let cls = $state<ClassDetail | null>(null);
	let error = $state('');
	let busy = $state(false);
	let progress = $state<[number, number] | null>(null);
	let runJava = $state<number | null>(null);
	let query = $state('');
	let sort = $state<'name' | 'size' | 'java'>('name');
	let errText = $state('');

	onFileHandoff('jar', (h) => open(h.file));
	async function open(f: File) {
		error = '';
		report = null;
		cls = null;
		fileName = f.name;
		busy = true;
		progress = null;
		try {
			const b = new Uint8Array(await f.arrayBuffer());
			if (b[0] === 0xca && b[1] === 0xfe && b[2] === 0xba && b[3] === 0xbe) cls = J.classDetail(b) ?? null;
			else if (isZip(b)) report = await J.analyzeArchive(b, (d, t) => (progress = [d, t]));
			else error = 'jar·war·ear(zip) 나 .class 파일이 아닙니다';
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
			progress = null;
		}
	}

	const runMajor = $derived(runJava ? runJava + 44 : null);
	// group·버전을 아는 라이브러리(pom.properties 가 든 것)만 취약점 검사로 넘긴다
	const coords = $derived(report ? [...new Set(report.libs.filter((l) => l.group && l.artifact && l.version && /^\d/.test(l.version)).map((l) => `${l.group}:${l.artifact}:${l.version}`))] : []);
	function checkVulns() {
		if (coords.length && sendTo('vuln', coords.join('\n'), 'run')) goto(resolve('/vuln'));
	}
	const libs = $derived.by(() => {
		if (!report) return [];
		const ls = [...report.libs];
		if (sort === 'size') ls.sort((a, b) => b.size - a.size);
		else if (sort === 'java') ls.sort((a, b) => (b.maxMajor ?? 0) - (a.maxMajor ?? 0) || a.file.localeCompare(b.file));
		else ls.sort((a, b) => a.file.localeCompare(b.file));
		return ls;
	});
	const tooNew = $derived(report && runMajor ? report.libs.filter((l) => (l.maxMajor ?? 0) > runMajor) : []);
	const found = $derived.by(() => {
		if (!report || query.trim().length < 2) return [];
		const q = query.trim().toLowerCase().replace(/\./g, '/');
		const out: { cls: string; where: string }[] = [];
		for (const c of report.appClasses) if (c.toLowerCase().includes(q)) out.push({ cls: c, where: '(앱 클래스)' });
		for (const l of report.libs) for (const c of l.classes) if (c.toLowerCase().includes(q)) out.push({ cls: c, where: l.file });
		return out.slice(0, 200);
	});
	const err = $derived(errText.trim() ? J.explainVersionError(errText) : undefined);
	const JAVA_CHOICES = [8, 11, 17, 21, 25, 26, 27];
	const LEVEL: Record<Finding['level'], string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info', success: 'alert-success' };
	const KIND: Record<Report['kind'], string> = { 'boot-jar': 'Spring Boot 실행 jar', 'boot-war': 'Spring Boot 실행 war', war: 'WAR', ear: 'EAR', jar: 'JAR' };
	const javaBadge = (m?: number) => (m ? javaOfMajor(m).replace('Java ', '') : '');
	const libName = (l: Lib) => (l.group ? `${l.group}:${l.artifact}` : l.artifact);
	const majorRows = [52, 55, 61, 65, 69, 70, 71];

	// 홈 화면에서 넘긴 UnsupportedClassVersionError 메시지
	onHandoff('jar', (h) => {
		errText = h.text.trim();
	});
</script>

<h1 class="page-title">JAR · class 검사</h1>
<p class="page-lead">
	jar·war·ear 나 .class 파일을 넣으면 실행하려면 Java 몇 이상이 필요한지(class 파일 버전), MANIFEST, Multi-Release·모듈 여부를 보여 줍니다. Spring Boot 실행 jar·war 는 안에 든 라이브러리마다 버전·필요한 Java, 여러 jar 에 겹친 클래스, SLF4J 구현 둘·javax 라이브러리, layers.idx 를 짚고, 클래스가 어느 jar 에 있는지 찾을 수 있습니다. 파일은 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<h2 id="in-h" class="font-semibold">파일</h2>
		<DropZone onfiles={(f) => open(f[0])} accept=".jar,.war,.ear,.class,.zip" label="jar · war · ear · .class 파일을 끌어다 놓거나 클릭해서 선택" />
		{#if busy}
			<div class="flex items-center gap-2 text-sm"><span class="loading loading-spinner loading-sm"></span>{fileName} 읽는 중{#if progress} — 라이브러리 {progress[0]}/{progress[1]}{/if}</div>
		{/if}
		{#if error}<div role="alert" class="alert alert-error alert-soft text-sm">{error}</div>{/if}
	</div>
</section>

{#if cls}
	<section class="panel" aria-labelledby="cls-h">
		<div class="card-body gap-3">
			<h2 id="cls-h" class="font-semibold">{fileName}</h2>
			<div role="status" class="alert alert-success alert-soft text-base font-semibold">{javaOfMajor(cls.major)} 이상에서 실행 (class 파일 버전 {cls.major}.{cls.minor}{cls.preview ? ', 미리보기 기능 사용' : ''})</div>
			<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
				<dt class="text-base-content/70">이름</dt><dd class="font-mono break-all">{cls.name}</dd>
				<dt class="text-base-content/70">종류</dt><dd>{cls.kind}{cls.access.length ? ` (${cls.access.join(' ')})` : ''}</dd>
				{#if cls.superName}<dt class="text-base-content/70">상위 클래스</dt><dd class="font-mono break-all">{cls.superName}</dd>{/if}
				{#if cls.interfaces.length}<dt class="text-base-content/70">인터페이스</dt><dd class="font-mono break-all">{cls.interfaces.join(', ')}</dd>{/if}
				{#if cls.source}<dt class="text-base-content/70">소스 파일</dt><dd class="font-mono">{cls.source}</dd>{/if}
			</dl>
			{#if cls.preview}<p class="text-warning text-sm">미리보기(preview) 기능으로 컴파일됐습니다: 정확히 Java {cls.major - 44} 에서 --enable-preview 로만 실행됩니다.</p>{/if}
		</div>
	</section>
{/if}

{#if report}
	{const r = $derived(report)}
	<section class="panel" aria-labelledby="sum-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-baseline gap-2">
				<h2 id="sum-h" class="font-semibold break-all">{fileName}</h2>
				<span class="badge badge-neutral badge-sm">{KIND[r.kind]}</span>
				<span class="text-base-content/70 text-xs">{formatBytes(r.size)} · 항목 {r.entries.toLocaleString()}개 · 앱 클래스 {r.appClasses.length}개{r.libs.length ? ` · 라이브러리 ${r.libs.length}개` : ''}</span>
			</div>
			{#if r.needMajor}
				<div role="status" class="alert alert-success alert-soft text-base font-semibold">{javaOfMajor(r.needMajor)} 이상에서 실행됩니다</div>
			{/if}
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<span>이 Java 에서 돌리면?</span>
				<div class="join">
					{#each JAVA_CHOICES as v (v)}<button class="btn btn-xs join-item {runJava === v ? 'btn-primary' : ''}" onclick={() => (runJava = runJava === v ? null : v)}>{v}{isLts(v) ? '' : '*'}</button>{/each}
				</div>
				<span class="text-base-content/60 text-xs">* LTS 아님</span>
			</div>
			{#if runJava && r.needMajor}
				{#if r.needMajor > runJava + 44}
					<div role="alert" class="alert alert-error alert-soft text-sm">
						Java {runJava} 에서는 UnsupportedClassVersionError 가 납니다. {r.appMax && r.appMax > runJava + 44 ? `앱 클래스부터 ${javaOfMajor(r.appMax)} 로 컴파일됐습니다. ` : ''}{tooNew.length ? `더 높은 Java 가 필요한 라이브러리 ${tooNew.length}개: ${tooNew.slice(0, 6).map((l) => `${l.file}(${javaBadge(l.maxMajor)})`).join(', ')}${tooNew.length > 6 ? ' …' : ''}` : ''}
					</div>
				{:else}
					<div role="status" class="alert alert-success alert-soft text-sm">Java {runJava} 에서 class 버전 문제는 없습니다.</div>
				{/if}
			{/if}
		</div>
	</section>

	<section class="panel" aria-labelledby="dx-h">
		<div class="card-body gap-3">
			<h2 id="dx-h" class="font-semibold">진단</h2>
			{#each r.findings as f, i (i)}
				<div class="rounded-box border-base-300 border">
					<div role="note" class="alert {LEVEL[f.level]} alert-soft rounded-b-none text-sm"><strong>{f.title}</strong></div>
					<div class="grid gap-3 p-3 text-sm md:grid-cols-2">
						<ul class="list-disc space-y-0.5 pl-5">{#each f.facts as x, j (j)}<li class="break-all">{x}</li>{/each}</ul>
						<ul class="list-disc space-y-0.5 pl-5">{#each f.advice as x, j (j)}<li>{x}</li>{/each}</ul>
					</div>
				</div>
			{/each}
		</div>
	</section>

	{#if r.libs.length}
		<section class="panel" aria-labelledby="lib-h">
			<div class="card-body gap-2">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="lib-h" class="font-semibold">라이브러리 {r.libs.length}개</h2>
					{#if coords.length}
						<button class="btn btn-xs btn-soft" onclick={checkVulns} title="group·버전을 아는 {coords.length}개의 이름·버전을 공개 취약점 DB(OSV)에 묻습니다{coords.length < r.libs.length ? ` (pom.properties 가 없는 ${r.libs.length - coords.length}개는 빠짐)` : ''}"><ShieldAlert class="size-3.5" aria-hidden="true" />취약점 전체 검사 ({coords.length})</button>
					{/if}
					<div class="join ml-auto" role="group" aria-label="정렬">
						<button class="btn btn-xs join-item {sort === 'name' ? 'btn-active' : ''}" onclick={() => (sort = 'name')}>이름</button>
						<button class="btn btn-xs join-item {sort === 'size' ? 'btn-active' : ''}" onclick={() => (sort = 'size')}>크기</button>
						<button class="btn btn-xs join-item {sort === 'java' ? 'btn-active' : ''}" onclick={() => (sort = 'java')}>필요한 Java</button>
					</div>
				</div>
				<div class="max-h-[32rem] overflow-auto">
					<table class="table-xs table">
						<thead><tr><th>파일</th><th>라이브러리</th><th>버전</th><th class="text-right">클래스</th><th>Java</th><th class="text-right">크기</th></tr></thead>
						<tbody>
							{#each libs as l (l.path)}
								<tr class={runMajor && (l.maxMajor ?? 0) > runMajor ? 'bg-error/10' : ''}>
									<td class="font-mono break-all">{l.file}{#if l.path.includes('lib-provided')}<span class="badge badge-ghost badge-xs ml-1">provided</span>{/if}</td>
									<td class="font-mono text-[11px] break-all">{libName(l)}</td>
									<td class="font-mono">{l.version ?? ''}</td>
									<td class="text-right tabular-nums">{l.classes.length}</td>
									<td>{javaBadge(l.maxMajor)}{#if l.sampled}<span class="text-base-content/60" title="200개 표본">~</span>{/if}{#if l.multiRelease}<span class="badge badge-ghost badge-xs ml-1" title="Multi-Release">MR {l.multiRelease.join(',')}</span>{/if}{#if l.error}<span class="text-error" title={l.error}> 오류</span>{/if}</td>
									<td class="text-right tabular-nums">{formatBytes(l.size)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	{/if}

	<section class="panel" aria-labelledby="find-h">
		<div class="card-body gap-2">
			<h2 id="find-h" class="font-semibold">클래스 찾기</h2>
			<input class="input input-sm w-full font-mono" placeholder="클래스·패키지 이름 일부 (예: LogFactory, org.slf4j.impl)" bind:value={query} aria-label="클래스 찾기" />
			{#if found.length}
				<div class="max-h-72 overflow-auto">
					<table class="table-xs table">
						<tbody>{#each found as x, i (i)}<tr><td class="font-mono break-all">{x.cls.replace(/\.class$/, '').replace(/\//g, '.')}</td><td class="font-mono text-base-content/70 break-all">{x.where}</td></tr>{/each}</tbody>
					</table>
				</div>
			{:else if query.trim().length >= 2}<p class="text-base-content/70 text-sm">없습니다.</p>{/if}
			{#if r.duplicates.length}
				<details class="text-sm">
					<summary class="cursor-pointer">여러 jar 에 있는 클래스 {r.duplicates.length}개</summary>
					<div class="mt-1 max-h-72 overflow-auto">
						<table class="table-xs table"><tbody>{#each r.duplicates.slice(0, 500) as d (d.cls)}<tr><td class="font-mono break-all">{d.cls}</td><td class="font-mono text-base-content/70 break-all">{d.libs.join(', ')}</td></tr>{/each}</tbody></table>
					</div>
				</details>
			{/if}
		</div>
	</section>

	<section class="panel" aria-labelledby="mf-h">
		<div class="card-body gap-3">
			<h2 id="mf-h" class="font-semibold">MANIFEST{r.boot?.layers ? ' · layers.idx' : ''}</h2>
			<div class="grid gap-4 lg:grid-cols-2">
				<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-xs">
					{#each Object.entries(r.manifest) as [k, v] (k)}<dt class="text-base-content/70">{k}</dt><dd class="font-mono break-all">{v}</dd>{:else}<dt>MANIFEST.MF 없음</dt><dd></dd>{/each}
				</dl>
				{#if r.boot?.layers}
					<div>
						<table class="table-xs table">
							<thead><tr><th>층 (Docker 이미지 순서)</th><th>항목</th></tr></thead>
							<tbody>{#each r.boot.layers as l (l.name)}<tr><td class="font-mono">{l.name}</td><td class="font-mono text-[11px] break-all">{l.entries.join(', ') || '(비어 있음)'}</td></tr>{/each}</tbody>
						</table>
						<div class="mt-2 flex items-start gap-2">
							<code class="bg-base-200 rounded-box min-w-0 flex-1 px-2 py-1 text-xs break-all">java -Djarmode=tools -jar {fileName || 'app.jar'} extract --layers --launcher</code>
							<CopyButton text={`java -Djarmode=tools -jar ${fileName || 'app.jar'} extract --layers --launcher`} />
						</div>
					</div>
				{/if}
			</div>
		</div>
	</section>
{/if}

<section class="panel" aria-labelledby="err-h">
	<div class="card-body gap-3">
		<h2 id="err-h" class="font-semibold">버전 오류 메시지 풀기</h2>
		<textarea class="textarea h-20 w-full font-mono text-xs" bind:value={errText} spellcheck="false" aria-label="오류 메시지" placeholder={'Exception in thread "main" java.lang.UnsupportedClassVersionError: com/example/App has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0\n또는: Unsupported class file major version 69'}></textarea>
		{#if err}
			<div role="status" class="alert {err.have ? 'alert-error' : 'alert-warning'} alert-soft text-sm">
				<div>
					<p class="font-semibold">{javaOfMajor(err.need)} 로 만든 클래스{err.cls ? ` (${err.cls})` : ''}를 {err.have ? `${javaOfMajor(err.have)} 까지만 아는 ` : '그 버전을 모르는 '}{err.tool} 가 읽으려 했습니다.</p>
					<ul class="mt-1 list-disc pl-5">
						{#if err.have}<li>실행하는 Java 를 {javaOfMajor(err.need)} 이상으로 올리거나, 빌드의 대상 버전(Gradle <code>options.release = {err.have - 44}</code>, Maven <code>maven.compiler.release</code>)을 낮추세요.</li>{/if}
						{#if !err.have}<li>Gradle 이면 Gradle 버전마다 돌릴 수 있는 Java 가 정해져 있습니다 (Gradle 문서의 Compatibility Matrix). 빌드용 JDK 는 툴체인으로 따로 두고, Gradle 을 돌리는 JDK 를 지원 범위 안으로.</li><li>오래된 플러그인(Groovy·ASM 을 쓰는 것)이면 플러그인을 올리세요.</li>{/if}
						<li>여러 JDK 가 깔려 있으면 <code>java -version</code>, <code>echo $JAVA_HOME</code>, IDE 의 프로젝트 SDK 가 같은지 보세요.</li>
					</ul>
				</div>
			</div>
		{:else if errText.trim()}<p class="text-base-content/70 text-sm">버전 오류 메시지를 찾지 못했습니다.</p>{/if}
		<details class="text-xs">
			<summary class="cursor-pointer">class 버전 ↔ Java 표</summary>
			<table class="table-xs mt-1 table w-auto">
				<thead><tr><th>major</th><th>Java</th></tr></thead>
				<tbody>{#each majorRows as m (m)}<tr><td class="tabular-nums">{m}</td><td>{javaOfMajor(m)}{isLts(m - 44) ? ' (LTS)' : ''}</td></tr>{/each}</tbody>
			</table>
			<p class="text-base-content/60 mt-1">Java 9 부터 major = Java 버전 + 44 (Java 8 = 52).</p>
		</details>
	</div>
</section>
