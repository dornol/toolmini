<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import * as J from '#lib/jvmflags.js';
	import * as M from '#lib/jvmmem.js';
	import type { Jdk, Verdict } from '#lib/jvmflags.js';

	let text = $state('');
	let jdk = $state<Jdk>(21);
	let onlyBad = $state(false);

	const SAMPLES = {
		legacy: `# JDK 8 시절 Tomcat setenv.sh
JAVA_OPTS="-server -Xms2g -Xmx2g -XX:PermSize=256m -XX:MaxPermSize=512m \\
  -XX:+UseConcMarkSweepGC -XX:+UseParNewGC -XX:CMSInitiatingOccupancyFraction=70 -XX:+UseCMSInitiatingOccupancyOnly \\
  -XX:+PrintGCDetails -XX:+PrintGCDateStamps -Xloggc:/var/log/app/gc.log \\
  -XX:+UseGCLogFileRotation -XX:NumberOfGCLogFiles=10 -XX:GCLogFileSize=20M \\
  -XX:+AggressiveOpts -XX:+UseBiasedLocking -XX:+HeapDumpOnOutOfMemoryError \\
  -Djava.security.egd=file:/dev/./urandom"`,
		docker: `# docker run --memory=768m --cpus=1 …
ENTRYPOINT ["java", "-XX:+UseZGC", "-XX:+ZGenerational", "-Xmx1g", "-XX:MaxRAMPercentage=75.0", "--add-opens", "java.base/java.lang=ALL-UNNAMED", "-XX:+HeapDumpOnOutOfMemoryError", "-XX:HeapDumpPath=/dumps", "-jar", "/app/app.jar"]`,
		broken: 'java -Xms4g -Xmx2g -XX:+UseG1GC -XX:+UseParallelGC -Xmx3g -jar app.jar'
	};

	// 컨테이너 한도: 붙여 넣은 글(docker run --memory · compose · K8s limits)에서 찾으면 채우고, 직접 고칠 수 있다
	let memText = $state('1g');
	let cpus = $state(2);
	let lastFound = '';
	$effect(() => {
		const l = M.containerLimits(text);
		const key = JSON.stringify(l);
		if (key === lastFound) return;
		lastFound = key;
		if (l.mem) memText = `${Math.round(l.mem / 1048576)}m`;
		if (l.cpus) cpus = l.cpus;
	});
	const mem = $derived(M.memSize(memText));
	const a = $derived(J.analyze(text, jdk));
	const heap = $derived(mem && cpus > 0 ? M.heapFor(J.parseFlags(text), mem, cpus, jdk) : null);
	// 힙 밖 예산: 스레드 수(Tomcat 기본 200)와 메타스페이스 어림은 앱마다 달라 칸으로
	let threads = $state(200);
	let metaMb = $state(128);
	const budget = $derived(heap && mem ? M.nativeFor(J.parseFlags(text), jdk, heap, mem, { threads: Math.max(0, threads || 0), metaspace: Math.max(0, metaMb || 0) * 1048576 }) : null);
	const allNotes = $derived([...(heap?.notes ?? []), ...(budget?.notes ?? [])]);
	const MB = (n: number) => `${(n / 1048576).toLocaleString('en-US', { maximumFractionDigits: 0 })}MB`;
	const MAX_FROM: Record<string, string> = { Xmx: '-Xmx', MaxRAMPercentage: '메모리 × MaxRAMPercentage', MinRAMPercentage: '메모리 × MinRAMPercentage (작은 컨테이너)', '기본 최대 힙': '기본 최대 힙 126MB', 'compressed oops': 'compressed oops 한계 (약 30GB)' };
	const fixedText = $derived(a.fixed.args.join(' '));
	const rows = $derived(onlyBad ? a.rows.filter((r) => J.JDKS.some((j) => r.byJdk[j].status !== 'ok')) : a.rows);
	const counts = $derived({
		error: a.rows.filter((r) => r.byJdk[jdk].status === 'error').length,
		warn: a.rows.filter((r) => r.byJdk[jdk].status === 'warn').length
	});

	function cell(v: Verdict) {
		if (!v.known) return { label: '—', cls: 'text-base-content/40', title: '판정 표에 없는 옵션' };
		if (v.status === 'ok') return { label: v.msg ? '뜸·알림' : '뜸', cls: v.msg ? 'text-info' : 'text-success', title: v.msg || '그대로 뜬다' };
		if (v.status === 'warn') {
			const k = J.warnKind(v.msg);
			return { label: k === 'ignored' ? '무시' : k === 'deprecated' ? '곧 없어짐' : '경고', cls: 'text-warning', title: v.msg };
		}
		return { label: '안 뜸', cls: 'text-error font-semibold', title: v.msg };
	}

	onHandoff('jvm-flags', (h) => (text = h.text));
</script>

<h1 class="page-title">JVM 옵션 점검</h1>
<p class="page-lead">
	<code>java …</code> 명령, <code>JAVA_OPTS</code>·<code>JAVA_TOOL_OPTIONS</code>, Dockerfile <code>ENTRYPOINT</code>, K8s <code>env</code> 를 붙여 넣으면 옵션마다 뜻과 <strong>JDK 8 · 11 · 17 · 21 · 25 에서 그대로 뜨는지</strong>를 보여 주고, 고른 JDK 에서 뜨도록 고친 옵션(PermGen → Metaspace, CMS → G1, 옛 GC 로그 → <code>-Xlog</code> 하나)을 만듭니다. 판정은 Temurin JDK 에서 옵션마다 <code>java &lt;옵션&gt; -version</code> 을 실제로 돌린 결과입니다. 입력은 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">옵션</h2>
			<div class="ml-auto flex flex-wrap gap-1.5">
				<button class="btn btn-xs btn-soft" onclick={() => (text = SAMPLES.legacy)}>예시: JDK 8 시절 Tomcat</button>
				<button class="btn btn-xs btn-soft" onclick={() => (text = SAMPLES.docker)}>예시: Dockerfile</button>
				<button class="btn btn-xs btn-soft" onclick={() => (text = SAMPLES.broken)}>예시: 뜨지 않는 조합</button>
			</div>
		</div>
		<textarea class="textarea h-36 w-full font-mono text-xs" bind:value={text} spellcheck="false" aria-label="JVM 옵션" placeholder={'java -Xmx2g -XX:+UseG1GC -XX:MaxPermSize=256m -jar app.jar\n또는 JAVA_OPTS="…" · ENTRYPOINT ["java", …] · 한 줄에 하나씩'}></textarea>
		<div class="flex flex-wrap items-center gap-2 text-sm">
			<span>옮겨 갈 JDK</span>
			<div class="join" role="group" aria-label="옮겨 갈 JDK">
				{#each J.JDKS as j (j)}
					<button class={['btn btn-xs join-item', { 'btn-active': jdk === j }]} aria-pressed={jdk === j} onclick={() => (jdk = j)}>{j}</button>
				{/each}
			</div>
			<span class="text-base-content/60 text-xs">시험한 판: {J.VERSIONS.map((v) => v.split(':')[1]).join(' · ')} (Temurin, x86-64)</span>
		</div>
	</div>
</section>

{#if text.trim() && !a.rows.length}
	<div role="alert" class="alert alert-warning alert-soft mb-4 text-sm">JVM 옵션을 찾지 못했습니다. <code>-Xmx…</code> · <code>-XX:…</code> · <code>-D…</code> 처럼 <code>-</code> 로 시작하는 옵션을 넣어 주세요.</div>
{:else if a.rows.length}
	<section class="panel" aria-labelledby="sum-h">
		<div class="card-body gap-3">
			<h2 id="sum-h" class="font-semibold">JDK {jdk} 에서</h2>
			<div id="jvm-verdict" role="status" class={['alert alert-soft text-sm', a.starts ? (counts.warn ? 'alert-warning' : 'alert-success') : 'alert-error']}>
				{#if !a.starts}JVM 이 뜨지 않습니다 — 아래 「고친 옵션」을 쓰세요.
				{:else if counts.warn}뜨지만 경고 {counts.warn}개 (곧 없어지거나 무시되는 옵션).
				{:else}그대로 뜹니다.{/if}
			</div>
			{#if a.issues.length}
				<ul class="space-y-1 text-sm" aria-label="옵션끼리 점검">
					{#each a.issues as i, k (k)}
						<li class="flex items-baseline gap-2">
							<span class={['badge badge-xs', i.level === 'error' ? 'badge-error' : i.level === 'warn' ? 'badge-warning' : 'badge-ghost']}>{i.level === 'error' ? '안 뜸' : i.level === 'warn' ? '주의' : '참고'}</span>
							<span>{i.msg}</span>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</section>

	<section class="panel" aria-labelledby="fix-h">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="fix-h" class="font-semibold">JDK {jdk} 용 고친 옵션</h2>
				<div class="ml-auto"><CopyButton text={fixedText} /></div>
			</div>
			<pre id="jvm-fixed" class="bg-base-200 rounded-box overflow-x-auto p-3 font-mono text-xs whitespace-pre-wrap break-all">{fixedText || '(남는 옵션 없음)'}</pre>
			{#if a.fixed.changes.length}
				<table class="table-xs table" aria-label="바꾼 것">
					<thead><tr><th>원래</th><th>바꾼 것</th><th>이유</th></tr></thead>
					<tbody>
						{#each a.fixed.changes as c, k (k)}
							<tr>
								<td class="font-mono break-all">{c.from}</td>
								<td class="font-mono break-all">{c.to || '(뺌)'}</td>
								<td>{c.why}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{:else}
				<p class="text-base-content/70 text-xs">바꿀 것이 없습니다.</p>
			{/if}
		</div>
	</section>

	<section class="panel" aria-labelledby="tb-h">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="tb-h" class="font-semibold">옵션 {a.rows.length}개 × JDK</h2>
				<label class="ml-auto flex items-center gap-1 text-xs"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={onlyBad} />JDK 마다 다른 것만</label>
			</div>
			<div class="overflow-x-auto">
				<table class="table-xs table">
					<thead>
						<tr>
							<th>옵션</th>
							<th>뜻</th>
							{#each J.JDKS as j (j)}<th class={['text-center', { 'bg-base-200': j === jdk }]}>{j}</th>{/each}
						</tr>
					</thead>
					<tbody>
						{#each rows as r (r.flag.index)}
							<tr>
								<td class="font-mono break-all">{r.flag.raw}</td>
								<td class="min-w-48">
									{#if r.meaning}<span class="badge badge-xs badge-ghost mr-1">{r.meaning.cat}</span>{r.meaning.ko}{:else}<span class="text-base-content/50">모르는 옵션 (판정 없음)</span>{/if}
								</td>
								{#each J.JDKS as j (j)}
									{const c = $derived(cell(r.byJdk[j]))}
									<td class={['text-center whitespace-nowrap', c.cls, { 'bg-base-200': j === jdk }]} title={c.title}>{c.label}</td>
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="text-base-content/60 text-xs">칸에 마우스를 올리면 JVM 이 실제로 낸 경고·오류 문구가 보입니다. 「뜸·알림」은 뜨지만 권고가 나온 것(예: NUMA 라이브러리 없음)입니다.</p>
		</div>
	</section>

	<section class="panel" aria-labelledby="mem-h">
		<div class="card-body gap-3">
			<h2 id="mem-h" class="font-semibold">컨테이너에서 힙 (JDK {jdk})</h2>
			<div class="flex flex-wrap items-end gap-3 text-sm">
				<label class="flex flex-col gap-1">
					<span class="text-xs">메모리 한도 <span class="text-base-content/60">(512m · 1g · 768Mi · 2Gi)</span></span>
					<input id="jvm-mem" class={['input input-sm w-32 font-mono', { 'input-error': !mem }]} bind:value={memText} spellcheck="false" />
				</label>
				<label class="flex flex-col gap-1">
					<span class="text-xs">CPU</span>
					<input id="jvm-cpus" type="number" min="0.1" step="0.5" class="input input-sm w-24" bind:value={cpus} />
				</label>
				<label class="flex flex-col gap-1">
					<span class="text-xs">스레드 수</span>
					<input id="jvm-threads" type="number" min="0" step="10" class="input input-sm w-24" bind:value={threads} />
				</label>
				<label class="flex flex-col gap-1">
					<span class="text-xs">메타스페이스 어림 (MB)</span>
					<input id="jvm-meta" type="number" min="0" step="16" class="input input-sm w-28" bind:value={metaMb} />
				</label>
				<span class="text-base-content/60 text-xs">붙여 넣은 글에 <code>--memory</code> · <code>mem_limit</code> · K8s <code>limits</code> 가 있으면 채웁니다</span>
			</div>
			{#if heap && mem}
				<div id="jvm-heap" class="grid gap-2 sm:grid-cols-4">
					<div class="rounded-box border-base-300 border p-2"><div class="text-base-content/60 text-xs">최대 힙</div><div class="text-lg font-semibold tabular-nums">{MB(heap.max)}</div><div class="text-base-content/60 text-xs">{MAX_FROM[heap.maxFrom]} · 메모리의 {Math.round((heap.max / mem) * 100)}%</div></div>
					<div class="rounded-box border-base-300 border p-2"><div class="text-base-content/60 text-xs">처음 힙</div><div class="text-lg font-semibold tabular-nums">{MB(heap.init)}</div></div>
					<div class="rounded-box border-base-300 border p-2"><div class="text-base-content/60 text-xs">힙 밖에 남는 메모리</div><div class={['text-lg font-semibold tabular-nums', { 'text-error': heap.max >= mem }]}>{heap.max >= mem ? '없음' : MB(mem - heap.max)}</div><div class="text-base-content/60 text-xs">메타스페이스 · 스레드 스택 · 코드 캐시 · 다이렉트 버퍼</div></div>
					<div class="rounded-box border-base-300 border p-2"><div class="text-base-content/60 text-xs">GC</div><div class="text-lg font-semibold">{heap.gc}</div><div class="text-base-content/60 text-xs">{heap.gcAuto ? (heap.serverClass ? 'JVM 이 고름 (서버급)' : 'JVM 이 고름 (서버급 아님)') : '옵션으로 고름'}</div></div>
				</div>
				{#if budget}
					<div class="overflow-x-auto">
						<table id="jvm-budget" class="table-xs table" aria-label="컨테이너 메모리 예산">
							<thead><tr><th>쓰는 곳</th><th class="text-right">크기</th><th class="w-1/3">메모리 중</th><th>설명</th></tr></thead>
							<tbody>
								{#each budget.items as it (it.key)}
									<tr class={{ 'text-base-content/60': !it.inTotal }}>
										<td class="whitespace-nowrap">{it.label}</td>
										<td class="text-right tabular-nums">{it.bytes == null ? '—' : MB(it.bytes)}</td>
										<td><div class={['h-1.5 rounded', it.inTotal ? 'bg-primary/60' : 'bg-base-content/20']} style="width: {Math.min(100, ((it.bytes ?? 0) / mem) * 100)}%"></div></td>
										<td class="text-xs">{it.note}</td>
									</tr>
								{/each}
								<tr class="font-semibold">
									<td>합 (다이렉트 버퍼 빼고)</td>
									<td class={['text-right tabular-nums', { 'text-error': budget.total > mem }]}>{MB(budget.total)}</td>
									<td colspan="2" class="text-xs font-normal">메모리 {MB(mem)} 의 {Math.round((budget.total / mem) * 100)}%</td>
								</tr>
							</tbody>
						</table>
					</div>
				{/if}
				{#if allNotes.length}
					<ul class="space-y-1 text-sm" aria-label="컨테이너 메모리 점검">
						{#each allNotes as n, k (k)}
							<li class="flex items-baseline gap-2">
								<span class={['badge badge-xs', n.level === 'error' ? 'badge-error' : n.level === 'warn' ? 'badge-warning' : 'badge-ghost']}>{n.level === 'error' ? '위험' : n.level === 'warn' ? '주의' : '참고'}</span>
								<span>{n.msg}</span>
							</li>
						{/each}
					</ul>
				{/if}
				<p class="text-base-content/60 text-xs">JVM 의 기본 크기 고르기를 그대로 따라 계산합니다: Temurin JDK 8~25 를 <code>docker run --memory --cpus</code> 로 띄워 얻은 800가지 결과와 바이트까지 같습니다. 컨테이너 한도는 JVM 이 cgroup 에서 읽습니다 (JDK 8u191+ · 10+). 힙 밖 기본값(스택 1MB · 코드 캐시 240MB · 다이렉트 버퍼 = 최대 힙)과 GC 자료 크기는 같은 JDK 에서 <code>PrintFlagsFinal</code> · Native Memory Tracking 으로 잰 값입니다. 실제로 얼마나 쓰는지는 <code>-XX:NativeMemoryTracking=summary</code> 를 켜고 <code>jcmd 1 VM.native_memory summary</code> 로 확인하세요. Spring Boot 빌드팩(Paketo) 이미지는 힙을 따로 계산하니 <a class="link" href="/docker?tab=jvm">Docker · 컨테이너의 JVM 메모리</a> 탭에서 Paketo 계산을 보세요.</p>
			{:else}
				<p class="text-error text-xs">메모리 한도를 읽지 못했습니다.</p>
			{/if}
		</div>
	</section>

	{#if a.xlog && jdk >= 11}
		<section class="panel" aria-labelledby="xl-h">
			<div class="card-body gap-2">
				<h2 id="xl-h" class="font-semibold">GC 로그 (JDK 9+ 통합 로깅)</h2>
				<div class="flex items-center gap-2">
					<code class="bg-base-200 rounded px-2 py-1 font-mono text-xs break-all">{a.xlog}</code>
					<CopyButton text={a.xlog} />
				</div>
				<p class="text-base-content/70 text-xs"><code>gc*</code> 는 PrintGCDetails, <code>time,uptime</code> 은 PrintGCDateStamps·TimeStamps, <code>filecount·filesize</code> 는 돌려 쓰기와 같습니다. 이 로그는 <a class="link" href="/gclog">GC 로그 분석</a>에 그대로 넣을 수 있습니다.</p>
			</div>
		</section>
	{/if}
{/if}
