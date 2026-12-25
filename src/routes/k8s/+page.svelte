<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import FindingList from '#lib/FindingList.svelte';
	import * as K from '#lib/k8spod.js';

	let text = $state('');
	let mask = $state(false);
	let selLine = $state<number | null>(null);
	let showAll = $state(false);

	const SAMPLE_BUTTONS: [string, string][] = [
		['crashloop', '오류로 종료'],
		['oom-java', 'OOMKilled (JVM)'],
		['spring-crash', 'Spring 시작 실패'],
		['imagetag', '이미지 태그'],
		['imagepull', '레지스트리 주소'],
		['pending-cpu', 'CPU 부족'],
		['pending-selector', 'nodeSelector'],
		['pvc', 'PVC'],
		['configmap', 'ConfigMap 없음'],
		['secret', 'Secret 마운트'],
		['liveness', 'liveness'],
		['readiness', 'readiness'],
		['nocmd', '실행 파일 없음'],
		['completed', '끝나는 작업'],
		['initfail', 'init 컨테이너'],
		['get-pods', '파드 목록'],
		['ok', '정상']
	];
	async function loadSample(id: string) {
		const m = await import('#lib/k8s-samples.js');
		text = m.SAMPLES.find((s) => s.id === id)!.text;
		selLine = null;
	}
	async function onFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!f) return;
		text = await f.text();
		selLine = null;
	}

	const a = $derived(text.trim() ? K.analyze(text) : null);
	const empty = $derived(!!a && !a.rows.length && !a.pods.length && !a.events.length);
	const mk = $derived(mask && text ? K.makeMasker(text) : (s: string) => s);
	const lines = $derived(text.replace(/\r\n?/g, '\n').split('\n'));
	const LV: Record<string, string> = { error: 'text-error', warning: 'text-warning', info: 'text-info', success: 'text-success' };
	const BADGE: Record<string, string> = { error: 'badge-error', warning: 'badge-warning', info: 'badge-info', success: 'badge-success' };
	const keyLines = $derived.by(() => {
		const s = new Set<number>();
		for (const p of a?.pods ?? []) for (const f of p.findings) for (const n of f.lines) s.add(n);
		return s;
	});
	const warnEvents = $derived(a ? a.events.filter((e) => e.type === 'Warning') : []);

	function goLine(n: number) {
		selLine = n;
		showAll = true;
		requestAnimationFrame(() => document.getElementById(`ln-${n}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
	}
	function goPod(name: string) {
		document.getElementById(`pod-${name}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
	}
	const stateText = (s?: K.ContainerState) => (s ? `${s.state}${s.reason ? ` (${s.reason})` : ''}${s.exitCode !== undefined ? ` 코드 ${s.exitCode}` : ''}` : '');

	onHandoff('k8s', (h) => {
		text = h.text;
	});
</script>

<h1 class="page-title">쿠버네티스 파드 장애 분석</h1>
<p class="page-lead">
	파드가 안 뜰 때 <code>kubectl get pods</code>, <code>kubectl describe pod</code>, <code>kubectl get events</code>, <code>kubectl logs --previous</code> 출력을 붙여 넣으면 파드마다 왜 멈췄는지 알려 줍니다. CrashLoopBackOff 는 종료 코드와 로그로, OOMKilled 는 메모리 limit 과 JVM 힙(-Xmx)을 견줘서, ImagePullBackOff·Pending·ConfigMap/Secret 없음·볼륨 마운트·probe 실패·init 컨테이너는 이벤트 메시지로 원인을 짚습니다. 출력은 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">kubectl 출력</h2>
			<div class="ml-auto flex flex-wrap gap-1.5">
				{#each SAMPLE_BUTTONS as [id, label] (id)}
					<button class="btn btn-xs btn-soft" onclick={() => loadSample(id)}>예시: {label}</button>
				{/each}
			</div>
		</div>
		<BigText wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={text} oninput={() => (selLine = null)} spellcheck="false" aria-label="kubectl 출력" placeholder={'$ kubectl describe pod -n shop api-7d9c…\nName:             api-7d9c…\nNamespace:        shop\n…\nEvents:\n  Type     Reason   Age  From     Message\n  ----     ------   ---- ----     -------\n  Warning  BackOff  10s  kubelet  Back-off restarting failed container'} />
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<label class="flex cursor-pointer items-center gap-2 text-sm">
				<input type="checkbox" class="toggle toggle-sm" bind:checked={mask} />
				IP·노드·레지스트리 주소 가리기
			</label>
			{#if mask && text}<CopyButton text={mk(text)} label="가린 출력 복사" />{/if}
			<label class="btn btn-xs btn-ghost border-base-300 ml-auto">파일 열기<input type="file" class="hidden" accept=".log,.txt,text/*" onchange={onFile} /></label>
		</div>
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">무엇을 붙여 넣나</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p>가장 쓸모 있는 것은 <code>kubectl describe pod -n 네임스페이스 파드</code> 입니다 (상태·마지막 종료 이유·종료 코드·limit·이벤트가 다 들어 있음). 여기에 <code>kubectl logs -n 네임스페이스 파드 --previous</code>(죽기 전 로그)를 이어 붙이면 로그까지 봅니다.</p>
				<p>여러 명령의 출력을 이어 붙여도 됩니다. <code>$ kubectl …</code> 줄이 있으면 그것으로 나눠 읽습니다. 이벤트는 1시간이 지나면 사라지니 일찍 떠 두세요: <code>kubectl get events -n 네임스페이스 --sort-by=.lastTimestamp</code></p>
			</div>
		</details>
	</div>
</section>

{#if empty}
	<div role="alert" class="alert alert-warning alert-soft mb-4 text-sm">kubectl 출력으로 보이지 않습니다. <code>kubectl describe pod</code> 또는 <code>kubectl get pods</code> 출력을 붙여 넣어 주세요.</div>
{:else if a}
	{#if a.rows.length}
		<section class="panel" aria-labelledby="pods-h">
			<div class="card-body gap-2">
				<h2 id="pods-h" class="font-semibold">파드 {a.rows.length}개 <span class="text-base-content/60 text-sm font-normal">· 문제 {a.listFindings.filter((x) => x.level === 'error').length} · 주의 {a.listFindings.filter((x) => x.level === 'warning').length}</span></h2>
				<div class="overflow-x-auto">
					<table class="table-xs table">
						<thead><tr><th>파드</th><th>READY</th><th>STATUS</th><th class="text-right">재시작</th><th>뜻</th></tr></thead>
						<tbody>
							{#each a.listFindings as x (x.row.n)}
								{const has = $derived(a.pods.some((p) => p.pod.name === x.row.name))}
								<tr>
									<td class="font-mono">{#if has}<button class="link link-hover" onclick={() => goPod(x.row.name)}>{x.row.name}</button>{:else}{x.row.name}{/if}</td>
									<td class="tabular-nums">{x.row.ready}</td>
									<td class="font-mono {LV[x.level]}">{x.row.status}</td>
									<td class="text-right tabular-nums">{x.row.restarts}</td>
									<td>{x.text}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if !a.pods.length && a.listFindings.some((x) => x.level !== 'success')}
					<p class="text-base-content/70 text-xs">목록만으로는 상태 이름의 뜻까지만 알 수 있습니다. 원인을 보려면 문제 파드의 <code>kubectl describe pod</code> 출력을 붙여 넣으세요.</p>
				{/if}
			</div>
		</section>
	{/if}

	{#each a.pods as r (r.pod.n)}
		{const p = $derived(r.pod)}
		<section class="panel" id="pod-{p.name}" aria-labelledby="ph-{p.n}">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-baseline gap-2">
					<h2 id="ph-{p.n}" class="font-mono font-semibold break-all">{p.name}</h2>
					<span class="badge badge-sm {BADGE[r.level]} badge-soft">{p.status ?? '?'}</span>
					{#if p.ns}<span class="badge badge-ghost badge-sm">네임스페이스 {p.ns}</span>{/if}
					{#if p.node}<span class="badge badge-ghost badge-sm">노드 {mk(p.node)}</span>{/if}
					{#if p.controlledBy}<span class="badge badge-ghost badge-sm">{p.controlledBy.replace(/-[a-z0-9]+$/, '')}</span>{/if}
					{#if p.qos}<span class="badge badge-ghost badge-sm">QoS {p.qos}</span>{/if}
				</div>
				{#if p.containers.length}
					<div class="overflow-x-auto">
						<table class="table-xs table">
							<thead><tr><th>컨테이너</th><th>지금</th><th>지난번 종료</th><th class="text-right">재시작</th><th>메모리 limit / request</th><th>이미지</th></tr></thead>
							<tbody>
								{#each p.containers as c (c.name + c.init)}
									<tr>
										<td class="font-mono">{c.name}{#if c.init}<span class="badge badge-ghost badge-xs ml-1">init</span>{/if}</td>
										<td class="font-mono {c.state?.state === 'Running' && c.ready ? 'text-success' : c.state?.state === 'Waiting' ? 'text-warning' : ''}">{stateText(c.state)}</td>
										<td class="font-mono {c.last?.reason === 'OOMKilled' || (c.last?.exitCode ?? 0) > 0 ? 'text-error' : ''}">{stateText(c.last)}</td>
										<td class="text-right tabular-nums">{c.restarts ?? ''}</td>
										<td class="tabular-nums">{c.limits.memory ?? '없음'} / {c.requests.memory ?? '없음'}</td>
										<td class="max-w-64 truncate font-mono" title={mk(c.image ?? '')}>{mk(c.image ?? '')}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
				<FindingList findings={r.findings} {mk} {goLine} factsLabel="출력에서 확인됨" />
				{#if p.events.length}
					<details class="text-xs" open={p.events.some((e) => e.type === 'Warning')}>
						<summary class="text-base-content/70 cursor-pointer">이벤트 {p.events.length}개</summary>
						<div class="mt-1 overflow-x-auto">
							<table class="table-xs table">
								<thead><tr><th>종류</th><th>이유</th><th>언제</th><th>메시지</th></tr></thead>
								<tbody>
									{#each p.events as e (e.n)}
										<tr>
											<td class={e.type === 'Warning' ? 'text-warning' : 'text-base-content/60'}>{e.type}</td>
											<td class="font-mono">{e.reason}</td>
											<td class="whitespace-nowrap tabular-nums">{e.age}</td>
											<td class="font-mono break-all">{mk(e.message)}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</details>
				{/if}
			</div>
		</section>
	{/each}

	{#if a.events.length && !a.pods.length}
		<section class="panel" aria-labelledby="ev-h">
			<div class="card-body gap-2">
				<h2 id="ev-h" class="font-semibold">이벤트 {a.events.length}개 <span class="text-base-content/60 text-sm font-normal">· Warning {warnEvents.length}</span></h2>
				<p class="text-base-content/70 text-xs">Warning 이벤트만 모았습니다. 파드 하나의 원인을 자세히 보려면 그 파드의 <code>kubectl describe pod</code> 를 붙여 넣으세요.</p>
				<div class="max-h-[28rem] overflow-auto">
					<table class="table-xs table">
						<thead><tr><th>대상</th><th>이유</th><th>언제</th><th>메시지</th></tr></thead>
						<tbody>
							{#each warnEvents as e (e.n)}
								<tr>
									<td class="font-mono whitespace-nowrap">{e.object}</td>
									<td class="font-mono text-warning">{e.reason}</td>
									<td class="whitespace-nowrap tabular-nums">{e.age}</td>
									<td class="font-mono break-all">{mk(e.message)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	{/if}

	<section class="panel" aria-labelledby="raw-h">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="raw-h" class="font-semibold">붙여 넣은 출력</h2>
				<button class="btn btn-xs btn-ghost border-base-300 ml-auto" onclick={() => (showAll = !showAll)}>{showAll ? '접기' : `펼치기 (${lines.length}줄)`}</button>
			</div>
			{#if showAll}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 로그는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<div class="bg-base-200 rounded-box max-h-[32rem] overflow-auto p-2 font-mono text-xs" tabindex="0" role="region" aria-label="붙여 넣은 출력">
					{#each lines as l, i (i)}
						<div id="ln-{i + 1}" class="flex gap-2 {selLine === i + 1 ? 'bg-warning/25' : ''} {keyLines.has(i + 1) ? 'font-semibold' : ''} {/^\s*\$ /.test(l) ? 'text-primary' : ''}">
							<span class="text-base-content/70 w-10 shrink-0 text-right tabular-nums select-none">{i + 1}</span>
							<span class="min-w-0 break-all whitespace-pre-wrap">{mk(l)}</span>
						</div>
					{/each}
				</div>
			{/if}
		</div>
	</section>
{/if}
