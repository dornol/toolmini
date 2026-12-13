<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import * as T from '#lib/topology.js';
	import type { GNode, GEdge, Placed, NodeKind } from '#lib/topology.js';

	let text = $state('');
	let selected = $state<string | null>(null);
	let netFocus = $state<string | null>(null);
	let svgEl = $state<SVGSVGElement>();

	async function loadSample(id: 'ok' | 'bad' | 'k8s') {
		const m = await import('#lib/topology-samples.js');
		text = id === 'ok' ? m.COMPOSE_OK : id === 'bad' ? m.COMPOSE_BAD : m.K8S;
		selected = null;
		netFocus = null;
	}
	async function onFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (f) text = await f.text();
	}

	const res = $derived.by(() => {
		if (!text.trim()) return { g: null, err: '' };
		try {
			return { g: T.build(text), err: '' };
		} catch (e) {
			return { g: null, err: e instanceof Error ? e.message : String(e) };
		}
	});
	const g = $derived(res.g);
	const L = $derived(g ? T.layout(g) : null);
	const byId = $derived(new Map((L?.nodes ?? []).map((n) => [n.id, n])));
	const sel = $derived(selected ? byId.get(selected) : undefined);
	const rel = $derived(sel && g ? g.edges.filter((e) => e.from === sel.id || e.to === sel.id) : []);
	const errCount = $derived(g?.issues.filter((i) => i.level === 'error').length ?? 0);
	const warnCount = $derived(g?.issues.filter((i) => i.level === 'warning').length ?? 0);
	const problemNodes = $derived(new Map((g?.issues ?? []).filter((i) => i.level !== 'info').flatMap((i) => i.nodes.map((n) => [n, i.level] as const))));

	// 선택한 노드와 이어진 것
	const near = $derived.by(() => {
		const s = new Set<string>();
		if (selected) {
			s.add(selected);
			for (const e of g?.edges ?? []) {
				if (e.from === selected) s.add(e.to);
				if (e.to === selected) s.add(e.from);
			}
		} else if (netFocus) {
			for (const n of g?.nodes ?? []) if (n.chips?.includes(`net:${netFocus}`)) s.add(n.id);
		}
		return s;
	});
	const dim = (id: string) => near.size > 0 && !near.has(id);
	const edgeOn = (e: GEdge) => (selected ? e.from === selected || e.to === selected : netFocus ? near.has(e.from) && near.has(e.to) : false);

	const STYLE: Record<NodeKind, { tag: string; cls: string }> = {
		service: { tag: '서비스', cls: 'k-main' },
		workload: { tag: '', cls: 'k-main' },
		port: { tag: '포트', cls: 'k-entry' },
		ingress: { tag: 'Ingress', cls: 'k-entry' },
		'k8s-service': { tag: 'Service', cls: 'k-svc' },
		hpa: { tag: 'HPA', cls: 'k-svc' },
		network: { tag: '네트워크', cls: 'k-svc' },
		volume: { tag: '볼륨', cls: 'k-store' },
		bind: { tag: '호스트 경로', cls: 'k-store' },
		pvc: { tag: 'PVC', cls: 'k-store' },
		secret: { tag: 'secret', cls: 'k-conf' },
		config: { tag: 'config', cls: 'k-conf' },
		configmap: { tag: 'ConfigMap', cls: 'k-conf' },
		'k8s-secret': { tag: 'Secret', cls: 'k-conf' },
		serviceaccount: { tag: 'ServiceAccount', cls: 'k-conf' }
	};
	const EDGE_NAME: Record<GEdge['kind'], string> = { depends: '기다림', network: '네트워크', mount: '마운트', port: '게시', route: '라우팅', select: 'selector', ref: '참조', scale: '스케일' };

	function path(e: GEdge): string {
		const a = byId.get(e.from),
			b = byId.get(e.to);
		if (!a || !b) return '';
		if (a.x === b.x) {
			// 같은 열: 오른쪽으로 둥글게
			const x = a.x + a.w,
				y1 = a.y + a.h / 2,
				y2 = b.y + b.h / 2;
			return `M${x},${y1} C${x + 40},${y1} ${x + 40},${y2} ${x},${y2}`;
		}
		const [l, r] = a.x < b.x ? [a, b] : [b, a];
		const x1 = l.x + l.w,
			y1 = l.y + l.h / 2,
			x2 = r.x,
			y2 = r.y + r.h / 2;
		const dx = (x2 - x1) / 2;
		return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
	}
	function mid(e: GEdge): [number, number] {
		const a = byId.get(e.from)!,
			b = byId.get(e.to)!;
		if (a.x === b.x) return [a.x + a.w + 30, (a.y + a.h / 2 + b.y + b.h / 2) / 2];
		const [l, r] = a.x < b.x ? [a, b] : [b, a];
		return [(l.x + l.w + r.x) / 2, (l.y + l.h / 2 + r.y + r.h / 2) / 2];
	}
	const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
	const chipLine = (n: Placed) => (n.chips ?? []).join('  ');

	function pick(id: string) {
		selected = selected === id ? null : id;
		netFocus = null;
	}
	function saveSvg() {
		if (!svgEl) return;
		const clone = svgEl.cloneNode(true) as SVGSVGElement;
		const cs = getComputedStyle(svgEl);
		// 테마 색을 박아 넣어 밖에서도 같게 보이게
		clone.querySelectorAll<SVGElement>('*').forEach((el, i) => {
			const src = svgEl!.querySelectorAll<SVGElement>('*')[i];
			const s = getComputedStyle(src);
			el.setAttribute('style', `fill:${s.fill};stroke:${s.stroke};stroke-width:${s.strokeWidth};stroke-dasharray:${s.strokeDasharray};opacity:${s.opacity};font:${s.font}`);
		});
		clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
		clone.setAttribute('style', `background:${cs.backgroundColor}`);
		const blob = new Blob([clone.outerHTML], { type: 'image/svg+xml' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `${g?.kind ?? 'topology'}.svg`;
		a.click();
		URL.revokeObjectURL(a.href);
	}

	onHandoff('topology', (h) => {
		text = h.text;
		selected = null;
	});
</script>

<h1 class="page-title">compose · K8s 구조 그림</h1>
<p class="page-lead">
	<code>docker-compose.yml</code> 이나 Kubernetes 매니페스트를 붙여 넣으면 무엇이 무엇에 이어지는지 그림으로 보여 주고, <strong>이어져야 하는데 끊긴 곳</strong>을 찾습니다. compose 는 포트 → 서비스 → (depends_on) → 볼륨·시크릿,
	K8s 는 Ingress → Service → (selector) 파드 → ConfigMap·Secret·PVC 순서로 왼쪽에서 오른쪽으로 놓습니다. Helm 차트는 <code>helm template . </code> 결과를, kustomize 는 <code>kubectl kustomize</code> 결과를 넣으세요.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">YAML</h2>
			<div class="ml-auto flex flex-wrap gap-1.5">
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('ok')}>예시: compose (프록시·API·DB·캐시)</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('bad')}>예시: compose 실수 모음</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('k8s')}>예시: Kubernetes (끊긴 연결 포함)</button>
				<label class="btn btn-xs btn-ghost border-base-300">파일<input type="file" class="hidden" accept=".yml,.yaml,.json,text/*" onchange={onFile} /></label>
			</div>
		</div>
		<textarea
			wrap="off"
			class="textarea h-56 w-full font-mono text-xs"
			bind:value={text}
			spellcheck="false"
			aria-label="compose 또는 Kubernetes YAML"
			placeholder={'services:\n  web:\n    image: nginx\n    ports: ["8080:80"]\n    depends_on: [api]\n  api:\n    image: my/api\n…\n\n또는 apiVersion: apps/v1 / kind: Deployment … (--- 로 여러 개)'}
		></textarea>
		{#if res.err}<div role="alert" class="alert alert-error alert-soft text-sm">{res.err}</div>{/if}
	</div>
</section>

{#if g && L}
	<section class="panel mt-4" aria-labelledby="g-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="g-h" class="font-semibold">{g.kind === 'compose' ? 'docker compose' : 'Kubernetes'} 구조</h2>
				<span class="badge badge-sm {errCount ? 'badge-error' : warnCount ? 'badge-warning' : 'badge-success'}">{errCount ? `오류 ${errCount}` : warnCount ? `주의 ${warnCount}` : '끊긴 곳 없음'}</span>
				{#if g.networks?.length}
					<span class="text-base-content/60 ml-2 text-xs">네트워크</span>
					{#each g.networks as net (net)}
						<button class="btn btn-xs {netFocus === net ? 'btn-primary' : 'btn-ghost border-base-300'}" onclick={() => ((netFocus = netFocus === net ? null : net), (selected = null))}>{net}</button>
					{/each}
				{/if}
				<button class="btn btn-xs btn-ghost border-base-300 ml-auto" onclick={saveSvg}>SVG 저장</button>
			</div>
			<p class="text-base-content/60 text-xs">상자를 누르면 이어진 것만 밝게 보입니다. 빨간 점선은 끊긴 연결, 점선 상자는 YAML 에 없는데 참조만 된 것입니다.</p>
			<div class="border-base-300 bg-base-200/40 overflow-auto rounded-box border">
				<svg bind:this={svgEl} id="topology-svg" width={L.width + 40} height={L.height} style="max-width:100%;height:auto" viewBox="0 0 {L.width + 40} {L.height}" role="img" aria-label="구조 그림" class="topo">
					<defs>
						<marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="arrow" /></marker>
						<marker id="arr-bad" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="arrow-bad" /></marker>
					</defs>
					{#each g.edges as e, i (i)}
						{@const a = byId.get(e.from)}
						{@const b = byId.get(e.to)}
						{#if a && b}
							<path
								d={path(e)}
								class="edge e-{e.kind}"
								class:broken={e.broken}
								class:on={edgeOn(e)}
								class:dim={near.size > 0 && !edgeOn(e)}
								marker-end={a.x <= b.x ? (e.broken ? 'url(#arr-bad)' : 'url(#arr)') : undefined}
								marker-start={a.x > b.x ? (e.broken ? 'url(#arr-bad)' : 'url(#arr)') : undefined}
							><title>{a.label} → {b.label} · {EDGE_NAME[e.kind]}{e.label ? ` · ${e.label}` : ''}{e.broken ? ' · 끊김' : ''}</title></path>
							{#if e.label && (edgeOn(e) || e.broken)}
								{@const [mx, my] = mid(e)}
								<text x={mx} y={my - 4} text-anchor="middle" class="elabel" class:bad={e.broken}>{cut(e.label, 14)}</text>
							{/if}
						{/if}
					{/each}
					{#each L.nodes as n (n.id)}
						{@const st = STYLE[n.kind]}
						{@const prob = problemNodes.get(n.id)}
						<g
							class="node {st.cls}"
							class:missing={n.missing}
							class:sel={selected === n.id}
							class:dim={dim(n.id)}
							class:p-error={prob === 'error'}
							class:p-warning={prob === 'warning'}
							transform="translate({n.x},{n.y})"
							role="button"
							tabindex="0"
							aria-label="{st.tag || n.sub} {n.label}"
							onclick={() => pick(n.id)}
							onkeydown={(ev) => (ev.key === 'Enter' || ev.key === ' ') && (ev.preventDefault(), pick(n.id))}
						>
							<title>{n.label}{n.sub ? `\n${n.sub}` : ''}{n.chips?.length ? `\n${n.chips.join(', ')}` : ''}</title>
							<rect width={n.w} height={n.h} rx="8" class="box" />
							<rect width="4" height={n.h - 12} x="0" y="6" rx="2" class="stripe" />
							<text x="12" y="18" class="lbl">{cut(n.label, 22)}{#if prob}<tspan class="warnmark" dx="4">{prob === 'error' ? '●' : '▲'}</tspan>{/if}</text>
							<text x="12" y="34" class="sub">{cut((st.tag && n.kind !== 'workload' && !n.sub?.startsWith(st.tag) ? st.tag + ' · ' : '') + (n.sub ?? ''), 29)}</text>
							{#if n.chips?.length}<text x="12" y="52" class="chip">{cut(chipLine(n), 30)}</text>{/if}
						</g>
					{/each}
				</svg>
			</div>
			{#if sel}
				<div class="bg-base-200 rounded-box p-3 text-sm" id="node-detail">
					<div class="flex items-center gap-2">
						<strong class="font-mono">{sel.label}</strong>
						<span class="text-base-content/60 text-xs">{STYLE[sel.kind].tag || sel.sub}</span>
						{#if sel.missing}<span class="badge badge-sm badge-warning">YAML 에 없음</span>{/if}
						<button class="btn btn-xs btn-ghost ml-auto" onclick={() => (selected = null)}>닫기</button>
					</div>
					{#if sel.sub}<div class="text-base-content/70 mt-1 font-mono text-xs break-all">{sel.sub}</div>{/if}
					{#if sel.details.length}
						<table class="table-xs mt-2 table">
							<tbody>
								{#each sel.details as [k, v], i (i)}
									<tr><th class="font-mono font-normal whitespace-nowrap">{k}</th><td class="font-mono break-all">{v}</td></tr>
								{/each}
							</tbody>
						</table>
					{/if}
					{#if sel.chips?.length}<div class="mt-2 flex flex-wrap gap-1">{#each sel.chips as c (c)}<span class="badge badge-sm badge-ghost font-mono">{c}</span>{/each}</div>{/if}
					{#if rel.length}
						<ul class="mt-2 space-y-0.5 text-xs">
							{#each rel as e, i (i)}
								<li class:text-error={e.broken}>
									{e.from === sel.id ? '→' : '←'}
									<button class="link font-mono" onclick={() => (selected = e.from === sel.id ? e.to : e.from)}>{byId.get(e.from === sel.id ? e.to : e.from)?.label}</button>
									<span class="text-base-content/60">{EDGE_NAME[e.kind]}{e.label ? ` · ${e.label}` : ''}</span>{#if e.broken}&nbsp;· 끊김{/if}
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			{/if}
		</div>
	</section>

	<section class="panel mt-4" aria-labelledby="iss-h">
		<div class="card-body gap-2">
			<h2 id="iss-h" class="font-semibold">점검 {g.issues.length}건</h2>
			{#if !g.issues.length}
				<p class="text-success text-sm" id="no-issues">끊긴 연결이나 흔한 실수를 찾지 못했습니다.</p>
			{:else}
				<ul class="space-y-2" id="issues">
					{#each g.issues as it, i (i)}
						<li class="text-sm">
							<span class="badge badge-sm {it.level === 'error' ? 'badge-error' : it.level === 'warning' ? 'badge-warning' : 'badge-info'} badge-soft">{it.level === 'error' ? '오류' : it.level === 'warning' ? '주의' : '참고'}</span>
							{#if it.nodes.length}
								<button class="link link-hover font-medium" onclick={() => ((selected = it.nodes[0]), (netFocus = null), svgEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))}>{it.title}</button>
							{:else}<span class="font-medium">{it.title}</span>{/if}
							<div class="text-base-content/70 text-xs">{it.detail}</div>
						</li>
					{/each}
				</ul>
			{/if}
			<p class="text-base-content/60 mt-1 text-xs">
				{#if g.kind === 'k8s'}
					YAML 에 없는 ConfigMap·Secret·PVC 는 클러스터에 이미 있을 수 있어 '주의'로 둡니다. 실제 상태는 <code>kubectl get endpoints</code>, <code>kubectl describe ingress</code>, <code>kubectl get events</code> 로 확인하세요.
				{:else}
					<code>docker compose config</code> 가 거부하는 것(없는 네트워크·볼륨·서비스, 순환)과, 통과하지만 띄우면 실패하는 것(포트 충돌, healthcheck 없는 service_healthy, 컨테이너 안 localhost)을 함께 봅니다.
				{/if}
			</p>
		</div>
	</section>
{/if}

<style>
	.topo {
		font-family: var(--font-mono, ui-monospace, monospace);
		user-select: none;
	}
	.edge {
		fill: none;
		stroke: color-mix(in oklab, var(--color-base-content) 35%, transparent);
		stroke-width: 1.4;
		transition: opacity 0.15s;
	}
	.edge.e-depends {
		stroke-dasharray: 5 3;
	}
	.edge.e-select,
	.edge.e-route,
	.edge.e-port {
		stroke: color-mix(in oklab, var(--color-primary) 60%, transparent);
		stroke-width: 1.8;
	}
	.edge.on {
		stroke: var(--color-primary);
		stroke-width: 2.4;
	}
	.edge.broken {
		stroke: var(--color-error);
		stroke-dasharray: 4 3;
		stroke-width: 2;
	}
	.edge.dim {
		opacity: 0.15;
	}
	.arrow {
		fill: color-mix(in oklab, var(--color-base-content) 50%, transparent);
	}
	.arrow-bad {
		fill: var(--color-error);
	}
	.elabel {
		font-size: 10px;
		fill: var(--color-base-content);
		paint-order: stroke;
		stroke: var(--color-base-100);
		stroke-width: 3px;
	}
	.elabel.bad {
		fill: var(--color-error);
	}
	.node {
		cursor: pointer;
		transition: opacity 0.15s;
	}
	.node:focus-visible {
		outline: none;
	}
	.node:focus-visible .box {
		stroke-width: 2.5;
	}
	.node .box {
		fill: var(--color-base-100);
		stroke: var(--color-base-300);
		stroke-width: 1.2;
	}
	.node.sel .box {
		stroke: var(--color-primary);
		stroke-width: 2.4;
	}
	.node.missing .box {
		stroke-dasharray: 5 3;
		fill: color-mix(in oklab, var(--color-warning) 8%, var(--color-base-100));
		stroke: var(--color-warning);
	}
	.node.p-error:not(.sel) .box {
		stroke: var(--color-error);
		stroke-width: 1.8;
	}
	.node.dim {
		opacity: 0.25;
	}
	.lbl {
		font-size: 12px;
		font-weight: 600;
		fill: var(--color-base-content);
	}
	.sub,
	.chip {
		font-size: 10px;
		fill: color-mix(in oklab, var(--color-base-content) 60%, transparent);
	}
	.chip {
		fill: color-mix(in oklab, var(--color-base-content) 45%, transparent);
	}
	.warnmark {
		font-size: 9px;
		fill: var(--color-warning);
	}
	.p-error .warnmark {
		fill: var(--color-error);
	}
	.k-main .stripe {
		fill: var(--color-primary);
	}
	.k-entry .stripe {
		fill: var(--color-accent);
	}
	.k-svc .stripe {
		fill: var(--color-secondary);
	}
	.k-store .stripe {
		fill: var(--color-info);
	}
	.k-conf .stripe {
		fill: color-mix(in oklab, var(--color-base-content) 35%, transparent);
	}
</style>
