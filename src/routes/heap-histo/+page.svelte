<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { maxOf } from '#lib/utils.js';
	import { onHandoff } from '#lib/handoff.js';
	import FindingList from '#lib/FindingList.svelte';
	import * as H from '#lib/histo.js';
	import type { Kind } from '#lib/histo.js';

	let before = $state('');
	let after = $state('');
	let filter = $state<'mine' | 'all'>('all');
	let topN = $state(30);

	async function loadSample(id: 'j21' | 'j8' | 'one') {
		const m = await import('#lib/histo-samples.js');
		if (id === 'j21') [before, after] = [m.J21_BEFORE, m.J21_AFTER];
		else if (id === 'j8') [before, after] = [m.J8_ALL, ''];
		else [before, after] = [m.J21_AFTER, ''];
	}
	async function onFile(e: Event, which: 'before' | 'after') {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!f) return;
		const t = await f.text();
		if (which === 'before') before = t;
		else after = t;
	}

	const snaps = $derived.by(() => {
		const a = H.parseHistos(before, after.trim() ? '앞' : '');
		const b = H.parseHistos(after, '뒤');
		return [...a, ...b];
	});
	const last = $derived(snaps[snaps.length - 1]);
	const cmp = $derived(snaps.length >= 2 ? H.compare(snaps) : null);
	const notes = $derived(last ? H.inspect(last) : []);
	const KIND: Record<Kind, { label: string; cls: string }> = {
		app: { label: '앱', cls: 'badge-primary' },
		lib: { label: '라이브러리', cls: 'badge-secondary' },
		jdk: { label: 'JDK', cls: 'badge-ghost' },
		array: { label: '배열', cls: 'badge-ghost' }
	};
	const deltas = $derived.by(() => {
		if (!cmp) return [];
		const d = filter === 'mine' ? cmp.deltas.filter((x) => x.kind === 'app' || x.kind === 'lib') : cmp.deltas;
		return d.slice(0, topN);
	});
	const maxD = $derived(Math.max(1, maxOf(deltas.map((d) => Math.abs(d.dBytes)))));
	const topRows = $derived(last ? (filter === 'mine' ? last.rows.filter((r) => ['app', 'lib'].includes(H.kindOf(r.cls))) : last.rows).slice(0, topN) : []);
	const num = (n: number) => n.toLocaleString('en-US');
	const sign = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '');
	const pct = (b: number) => (last?.total.bytes ? ((b / last.total.bytes) * 100).toFixed(1) : '0');

	onHandoff('heap-histo', (h) => {
		before = h.text;
		after = '';
	});
</script>

<h1 class="page-title">힙 히스토그램 비교</h1>
<p class="page-lead">
	<code>jmap -histo:live</code> 나 <code>jcmd PID GC.class_histogram</code> 출력을 붙여 넣으면 힙을 차지한 클래스를 보여 주고, 시간 차를 두고 뜬 두 개 이상을 넣으면 <strong>매번 늘어난 클래스</strong>와 <strong>같은 수만큼 함께 늘어난 묶음</strong>(예: Session 하나에 HashMap 노드 하나)을 찾아 누수 후보와 그것을 붙잡은 컬렉션을 짚습니다. 힙 덤프보다 훨씬 가볍게(잠깐 멈춤) 뜰 수 있습니다. 출력은 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">히스토그램</h2>
			<div class="ml-auto flex flex-wrap gap-1.5">
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('j21')}>예시: 앞·뒤 비교 (JDK 21 jcmd)</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('j8')}>예시: 3개 이어 붙임 (JDK 8 jmap)</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('one')}>예시: 하나만</button>
			</div>
		</div>
		<div class="grid gap-3 md:grid-cols-2">
			<div class="flex flex-col gap-1">
				<div class="flex items-center gap-2 text-sm">
					<span>앞 (기준) <span class="text-base-content/60 text-xs">· 여러 개 이어 붙여도 됨</span></span>
					<label class="btn btn-xs btn-ghost border-base-300 ml-auto">파일<input type="file" class="hidden" accept=".txt,.log,text/*" onchange={(e) => onFile(e, 'before')} /></label>
				</div>
				<BigText wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={before} spellcheck="false" aria-label="앞 히스토그램" placeholder={' num     #instances         #bytes  class name (module)\n-------------------------------------------------------\n   1:         48733        5293544  [B (java.base@21)\n   2:         43520        1044480  java.lang.String (java.base@21)\n…\nTotal        262814       13358216'} />
			</div>
			<div class="flex flex-col gap-1">
				<div class="flex items-center gap-2 text-sm">
					<span>뒤 <span class="text-base-content/60 text-xs">· 비교할 때만</span></span>
					<label class="btn btn-xs btn-ghost border-base-300 ml-auto">파일<input type="file" class="hidden" accept=".txt,.log,text/*" onchange={(e) => onFile(e, 'after')} /></label>
				</div>
				<BigText wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={after} spellcheck="false" aria-label="뒤 히스토그램" placeholder="몇 분 뒤(부하가 비슷할 때) 같은 방법으로 뜬 히스토그램" />
			</div>
		</div>
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">히스토그램 뜨는 법</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p><code>jcmd PID GC.class_histogram &gt; h1.txt</code> (JDK 9+) 또는 <code>jmap -histo:live PID &gt; h1.txt</code>. 둘 다 Full GC 를 한 번 돌려 살아 있는 객체만 셉니다. 몇 분 뒤 같은 명령으로 <code>h2.txt</code> 를 떠서 비교하세요. 컨테이너는 <code>kubectl exec 파드 -- jcmd 1 GC.class_histogram</code>.</p>
				<p>누수는 여러 번 떠서 <strong>매번</strong> 늘어나는지로 판단합니다. 한 번 늘어난 것은 캐시 채우기·지연 로딩일 수 있습니다. 크기는 얕은 크기(객체 자신만)입니다. 무엇이 붙잡고 있는지는 힙 덤프(Eclipse MAT)로 확인하세요.</p>
			</div>
		</details>
	</div>
</section>

{#if (before.trim() || after.trim()) && !snaps.length}
	<div role="alert" class="alert alert-warning alert-soft mb-4 text-sm">히스토그램으로 보이지 않습니다. <code>num #instances #bytes class name</code> 표를 붙여 넣어 주세요.</div>
{:else if last}
	<section class="panel" aria-labelledby="sum-h">
		<div class="card-body gap-3">
			<h2 id="sum-h" class="font-semibold">{cmp ? `히스토그램 ${snaps.length}개 비교` : '히스토그램'}</h2>
			<div class="overflow-x-auto">
				<table class="table-xs table">
					<thead><tr><th>이름</th><th class="text-right">객체 수</th><th class="text-right">크기</th><th class="text-right">클래스</th><th>명령</th></tr></thead>
					<tbody>
						{#each snaps as s, i (i)}
							<tr>
								<td>{s.label}</td>
								<td class="text-right tabular-nums">{num(s.total.count)}</td>
								<td class="text-right tabular-nums">{H.fmtBytes(s.total.bytes)}{#if i > 0}<span class="ml-1 text-xs {s.total.bytes > snaps[i - 1].total.bytes ? 'text-error' : 'text-success'}">({sign(s.total.bytes - snaps[i - 1].total.bytes)}{H.fmtBytes(Math.abs(s.total.bytes - snaps[i - 1].total.bytes))})</span>{/if}</td>
								<td class="text-right tabular-nums">{s.rows.length}</td>
								<td class="font-mono text-xs">{s.cmd ?? ''}{#if s.live === false}<span class="text-warning ml-1">(live 아님: 죽은 객체 포함)</span>{/if}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>
	</section>

	<section class="panel" aria-labelledby="dx-h">
		<div class="card-body gap-3">
			<h2 id="dx-h" class="font-semibold">진단</h2>
			<FindingList findings={[...(cmp?.findings ?? []), ...notes.filter((x) => !cmp || x.level !== 'info')]} factsLabel="히스토그램에서 확인됨" />
		</div>
	</section>

	{#if cmp?.clusters.length}
		<section class="panel" aria-labelledby="cl-h">
			<div class="card-body gap-2">
				<h2 id="cl-h" class="font-semibold">함께 늘어난 묶음</h2>
				<p class="text-base-content/70 text-xs">거의 같은 수만큼 늘어난 클래스들입니다. 대개 한 객체(맨 위 앱 클래스)가 나머지를 하나씩 가지거나, 컬렉션 노드(HashMap$Node 등)가 그 객체를 붙잡고 있는 관계입니다.</p>
				<div class="grid gap-3 md:grid-cols-2">
					{#each cmp.clusters as c, i (i)}
						<div class="rounded-box border-base-300 border p-2">
							<div class="mb-1 text-sm font-semibold">약 {num(c.dCount)}개씩 늘어남</div>
							<ul class="space-y-0.5 text-xs">
								{#each c.members as m (m.cls)}
									<li class="flex items-baseline gap-2">
										<span class="badge badge-xs {KIND[m.kind].cls}">{KIND[m.kind].label}</span>
										<span class="min-w-0 flex-1 font-mono break-all">{H.prettyClass(m.cls)}</span>
										<span class="tabular-nums">+{num(m.dCount)}</span>
										<span class="text-base-content/60 w-16 text-right tabular-nums">+{H.fmtBytes(m.dBytes)}</span>
									</li>
								{/each}
							</ul>
						</div>
					{/each}
				</div>
			</div>
		</section>
	{/if}

	<section class="panel" aria-labelledby="tb-h">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="tb-h" class="font-semibold">{cmp ? '많이 늘어난 클래스 (크기 차이 순)' : '많이 차지한 클래스'}</h2>
				<div class="join ml-auto" role="group" aria-label="클래스 거르기">
					<button class="btn btn-xs join-item {filter === 'all' ? 'btn-active' : ''}" onclick={() => (filter = 'all')}>모두</button>
					<button class="btn btn-xs join-item {filter === 'mine' ? 'btn-active' : ''}" onclick={() => (filter = 'mine')}>앱·라이브러리만</button>
				</div>
				<select class="select select-xs w-auto" bind:value={topN} aria-label="보일 개수">
					<option value={30}>30개</option>
					<option value={100}>100개</option>
					<option value={100000}>모두</option>
				</select>
			</div>
			<div class="max-h-[36rem] overflow-auto">
				{#if cmp}
					<table class="table-xs table">
						<thead>
							<tr>
								<th>클래스</th>
								{#each snaps as s, i (i)}<th class="text-right">{s.label}</th>{/each}
								<th class="text-right">개수 차이</th>
								<th class="text-right">크기 차이</th>
							</tr>
						</thead>
						<tbody>
							{#each deltas as d (d.cls)}
								<tr>
									<td class="max-w-0 min-w-56">
										<div class="flex items-baseline gap-1">
											<span class="badge badge-xs {KIND[d.kind].cls}">{KIND[d.kind].label}</span>
											<span class="truncate font-mono" title={d.cls}>{H.prettyClass(d.cls)}</span>
											{#if d.steady && snaps.length > 2}<span class="text-error text-xs" title="매번 늘었습니다">↗</span>{/if}
										</div>
										<div class="h-1 rounded {d.dBytes >= 0 ? 'bg-error/60' : 'bg-success/60'}" style="width: {(Math.abs(d.dBytes) / maxD) * 100}%"></div>
									</td>
									{#each d.counts as c, i (i)}<td class="text-right tabular-nums">{num(c)}</td>{/each}
									<td class="text-right tabular-nums {d.dCount > 0 ? 'text-error' : d.dCount < 0 ? 'text-success' : ''}">{sign(d.dCount)}{num(Math.abs(d.dCount))}</td>
									<td class="text-right tabular-nums {d.dBytes > 0 ? 'text-error' : d.dBytes < 0 ? 'text-success' : ''}">{sign(d.dBytes)}{H.fmtBytes(Math.abs(d.dBytes))}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				{:else}
					<table class="table-xs table">
						<thead><tr><th class="text-right">#</th><th>클래스</th><th class="text-right">객체 수</th><th class="text-right">크기</th><th class="text-right">비율</th></tr></thead>
						<tbody>
							{#each topRows as r (r.cls)}
								{const k = $derived(H.kindOf(r.cls))}
								<tr>
									<td class="text-base-content/60 text-right tabular-nums">{r.rank}</td>
									<td class="max-w-0 min-w-56">
										<div class="flex items-baseline gap-1">
											<span class="badge badge-xs {KIND[k].cls}">{KIND[k].label}</span>
											<span class="truncate font-mono" title={r.cls}>{H.prettyClass(r.cls)}</span>
										</div>
										<div class="bg-primary/60 h-1 rounded" style="width: {pct(r.bytes)}%"></div>
									</td>
									<td class="text-right tabular-nums">{num(r.count)}</td>
									<td class="text-right tabular-nums">{H.fmtBytes(r.bytes)}</td>
									<td class="text-right tabular-nums">{pct(r.bytes)}%</td>
								</tr>
							{/each}
						</tbody>
					</table>
				{/if}
			</div>
		</div>
	</section>
{/if}
