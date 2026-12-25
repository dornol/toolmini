<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { onHandoff } from '#lib/handoff.js';
	import { onMount } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as I from '#lib/ip.js';

	type Tab = 'calc' | 'contains' | 'merge' | 'mac';
	let macText = $state('');
	const MacPanel = () => import('./MacPanel.svelte');
	let tab = $state<Tab>('calc');
	urlTab(['calc', 'contains', 'merge', 'mac'], () => tab, (t) => (tab = t));

	// ── CIDR 계산 ──
	let input = $state('192.168.10.37/24');
	const EXAMPLES = ['192.168.10.37/24', '10.0.0.0/255.255.240.0', '172.16.5.4/30', '100.64.1.1/10', '2001:db8:abcd:12::1/64', '::ffff:203.0.113.9'];

	let parsed = $derived.by(() => {
		if (!input.trim()) return null;
		try {
			const p = I.parseNet(input);
			return { ok: true as const, ...p, info: I.info(p.net) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});

	function setLen(len: number) {
		if (!parsed?.ok) return;
		const max = I.bits(parsed.net.v);
		const l = Math.max(0, Math.min(max, len));
		input = `${I.formatAddr(parsed.addr.v, parsed.addr.n)}/${l}`;
	}

	/** 주소의 비트열을 네트워크 부분과 호스트 부분으로 나눠 보여준다 */
	let binary = $derived.by(() => {
		if (!parsed?.ok) return null;
		const { v } = parsed.net;
		const raw = parsed.addr.n.toString(2).padStart(I.bits(v), '0');
		const group = v === 4 ? 8 : 16;
		const sep = v === 4 ? '.' : ':';
		const out: { ch: string; net: boolean }[] = [];
		for (let i = 0; i < raw.length; i++) {
			if (i && i % group === 0) out.push({ ch: sep, net: i <= parsed.net.len });
			out.push({ ch: raw[i], net: i < parsed.net.len });
		}
		return out;
	});

	// 서브넷 나누기
	let splitLen = $state<number | null>(null);
	let splitOptions = $derived.by(() => {
		if (!parsed?.ok) return [];
		const max = I.bits(parsed.net.v);
		const opts: number[] = [];
		for (let l = parsed.net.len + 1; l <= Math.min(max, parsed.net.len + 16); l++) opts.push(l);
		return opts;
	});
	let effectiveSplit = $derived(splitLen !== null && splitOptions.includes(splitLen) ? splitLen : (splitOptions[Math.min(2, splitOptions.length - 1)] ?? null));
	const SPLIT_SHOW = 256;
	let split = $derived.by(() => {
		if (!parsed?.ok || effectiveSplit === null) return null;
		return I.subnets(parsed.net, effectiveSplit, SPLIT_SHOW);
	});
	let splitText = $derived(split ? split.list.map(I.formatNet).join('\n') : '');

	// 빼기
	let excludeInput = $state('');
	let excluded = $derived.by(() => {
		if (!parsed?.ok || !excludeInput.trim()) return null;
		try {
			const inner = I.parseNet(excludeInput).net;
			return { ok: true as const, list: I.exclude(parsed.net, inner) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});

	// ── 포함 확인 ──
	let allowText = $state('10.0.0.0/8\n172.16.0.0/12\n192.168.0.0/16\n203.0.113.0/24  # 사무실\n2001:db8::/32');
	let probeText = $state('192.168.1.20\n203.0.113.77\n8.8.8.8\n2001:db8::42\n172.32.0.1');
	let allow = $derived(I.parseList(allowText));
	let probes = $derived.by(() =>
		probeText
			.split(/[\n,\s]+/)
			.map((t) => t.trim())
			.filter(Boolean)
			.map((t) => {
				try {
					const a = I.parseAddr(t);
					const hits = allow.filter((e) => e.nets.some((x) => x.v === a.v && I.contains(x, a.n))).map((e) => (e.comment ? `${e.text} (${e.comment})` : e.text));
					return { text: t, hits, error: null as string | null };
				} catch (e) {
					return { text: t, hits: [] as string[], error: (e as Error).message };
				}
			})
	);

	// ── 병합·변환 ──
	let mergeText = $state('192.168.0.0/24\n192.168.1.0/24\n192.168.2.0/23\n10.0.0.1-10.0.0.30\n10.0.0.31\n2001:db8::/33\n2001:db8:8000::/33');
	type Fmt = 'cidr' | 'range' | 'mask';
	let fmt = $state<Fmt>('cidr');
	let mergeEntries = $derived(I.parseList(mergeText));
	let merged = $derived(I.collapse(mergeEntries.flatMap((e) => e.nets)));
	let mergeInputCount = $derived(mergeEntries.reduce((n, e) => n + e.nets.length, 0));
	function fmtNet(x: I.Net) {
		if (fmt === 'range') return `${I.formatAddr(x.v, I.first(x))} - ${I.formatAddr(x.v, I.last(x))}`;
		if (fmt === 'mask' && x.v === 4) return `${I.formatV4(x.n)} ${I.formatV4(I.maskOf(4, x.len))}`;
		return I.formatNet(x);
	}
	let mergedText = $derived(merged.map(fmtNet).join('\n'));
	let mergedTotal = $derived(merged.reduce((s, x) => s + (x.v === 4 ? I.size(x) : 0n), 0n));

	onMount(() => {
		const q = new URLSearchParams(location.search).get('q');
		if (q) input = q;
	});

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('ip', (h) => {
		if (h.target === 'mac') { tab = 'mac'; macText = h.text.trim(); return; }
		if (h.text.trim().includes('\n')) { tab = 'merge'; mergeText = h.text.trim(); } else { tab = 'calc'; input = h.text.trim(); }
	});
</script>

<h1 class="page-title">IP · CIDR 계산기</h1>
<p class="page-lead">IPv4·IPv6 대역의 범위·넷마스크·주소 수를 계산하고, 서브넷을 나누고, 허용 목록에 IP가 들어가는지 확인합니다. MAC 주소 표기 바꾸기·제조사 찾기도 합니다.</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" aria-selected={tab === 'calc'} class={['tab', { 'tab-active': tab === 'calc' }]} onclick={() => (tab = 'calc')}>CIDR 계산</button>
	<button role="tab" aria-selected={tab === 'contains'} class={['tab', { 'tab-active': tab === 'contains' }]} onclick={() => (tab = 'contains')}>포함 확인</button>
	<button role="tab" aria-selected={tab === 'merge'} class={['tab', { 'tab-active': tab === 'merge' }]} onclick={() => (tab = 'merge')}>병합 · 범위 변환</button>
	<button role="tab" aria-selected={tab === 'mac'} class={['tab', { 'tab-active': tab === 'mac' }]} onclick={() => (tab = 'mac')}>MAC</button>
</div>

{#if tab === 'calc'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<label class="fieldset-legend" for="ip-input">주소 또는 대역</label>
			<input
				id="ip-input"
				class="input input-lg w-full font-mono {parsed && !parsed.ok ? 'input-error' : ''}"
				bind:value={input}
				spellcheck="false"
				autocomplete="off"
				placeholder="192.168.0.0/24 · 10.0.0.5/255.255.0.0 · 2001:db8::/48"
			/>
			<div class="flex flex-wrap gap-1.5">
				{#each EXAMPLES as ex (ex)}
					<button class="btn btn-xs btn-ghost border-base-300 font-mono font-normal" onclick={() => (input = ex)}>{ex}</button>
				{/each}
			</div>
			{#if parsed && !parsed.ok}
				<p class="text-error text-sm" id="ip-error" role="alert">{parsed.error}</p>
			{/if}
		</div>
	</section>

	{#if parsed?.ok}
		{const inf = $derived(parsed.info)}
		{#if parsed.hostBits}
			<div role="status" class="alert alert-soft alert-info mb-4 text-sm" id="host-bits">
				<span>
					입력한 주소에 호스트 비트가 있습니다. 이 대역의 네트워크 주소는 <code class="font-semibold">{I.formatNet(parsed.net)}</code>입니다.
					{#if parsed.net.v === 4}(방화벽·클라우드 보안 그룹은 이런 입력을 거부하거나 조용히 바꾸기도 합니다){/if}
				</span>
			</div>
		{/if}

		<section class="panel">
			<div class="card-body">
				<div class="flex flex-wrap items-center gap-3">
					<h2 class="font-mono text-xl font-semibold" id="net-cidr">{I.formatNet(parsed.net)}</h2>
					<span class="badge badge-soft {inf.kind.global === true ? 'badge-success' : inf.kind.global === false ? 'badge-warning' : 'badge-neutral'}" id="net-kind">
						{inf.kind.name}
					</span>
					{#if inf.kind.rfc}<span class="text-base-content/70 text-xs">{inf.kind.rfc}{inf.kind.net ? ` · ${inf.kind.net}` : ''}</span>{/if}
					<div class="join ml-auto">
						<button class="btn btn-sm join-item" aria-label="접두사 줄이기 (대역 넓히기)" onclick={() => setLen(parsed.net.len - 1)} disabled={parsed.net.len === 0}>−</button>
						<span class="join-item border-base-300 flex items-center border px-3 font-mono text-sm">/{parsed.net.len}</span>
						<button class="btn btn-sm join-item" aria-label="접두사 늘리기 (대역 좁히기)" onclick={() => setLen(parsed.net.len + 1)} disabled={parsed.net.len === I.bits(parsed.net.v)}>+</button>
					</div>
				</div>

				<table class="table table-sm mt-2" id="net-info">
					<tbody>
						<tr><th class="w-40">네트워크 주소</th><td class="font-mono" data-k="network">{inf.network}</td><td class="w-0"><CopyButton text={inf.network} /></td></tr>
						{#if inf.broadcast}
							<tr><th>브로드캐스트</th><td class="font-mono" data-k="broadcast">{inf.broadcast}</td><td><CopyButton text={inf.broadcast} /></td></tr>
						{/if}
						<tr>
							<th>{parsed.net.v === 4 ? '호스트 범위' : '주소 범위'}</th>
							<td class="font-mono" data-k="hosts">{inf.firstHost} – {inf.lastHost}</td>
							<td><CopyButton text="{inf.firstHost}-{inf.lastHost}" /></td>
						</tr>
						<tr>
							<th>주소 수</th>
							<td data-k="count">
								<span class="font-mono">{I.fmtCount(inf.total)}</span>
								{#if parsed.net.v === 4 && inf.usable !== inf.total}<span class="text-base-content/70 text-sm"> (호스트에 쓸 수 있는 주소 {I.fmtCount(inf.usable)}개)</span>{/if}
							</td>
							<td></td>
						</tr>
						<tr><th>넷마스크</th><td class="font-mono" data-k="netmask">{inf.netmask}</td><td><CopyButton text={inf.netmask} /></td></tr>
						<tr>
							<th>와일드카드 마스크</th>
							<td class="font-mono" data-k="wildcard">{inf.wildcard} <span class="text-base-content/70 font-sans text-xs">Cisco ACL·OSPF 표기</span></td>
							<td><CopyButton text={inf.wildcard} /></td>
						</tr>
						<tr>
							<th>역방향 DNS</th>
							<td class="font-mono text-sm break-all" data-k="ptr">{I.reverseDns(parsed.addr)}</td>
							<td><CopyButton text={I.reverseDns(parsed.addr)} /></td>
						</tr>
						{#if parsed.net.v === 6}
							<tr><th>전체 표기</th><td class="font-mono text-sm" data-k="full">{I.formatV6(parsed.addr.n, { full: true })}</td><td><CopyButton text={I.formatV6(parsed.addr.n, { full: true })} /></td></tr>
						{/if}
					</tbody>
				</table>
				{#if inf.note}<p class="text-base-content/70 text-sm">{inf.note}</p>{/if}

				{#if binary}
					<div class="mt-2">
						<p class="text-base-content/70 mb-1 text-xs">
							비트 — <span class="text-primary font-semibold">네트워크 {parsed.net.len}비트</span> · 호스트 {I.bits(parsed.net.v) - parsed.net.len}비트
						</p>
						<p class="output text-xs leading-relaxed" id="binary">{#each binary as b, i (i)}<span class={b.net ? 'text-primary font-semibold' : ''}>{b.ch}</span>{/each}</p>
					</div>
				{/if}
			</div>
		</section>

		{#if split}
			<section class="panel">
				<div class="card-body">
					<div class="flex flex-wrap items-center gap-2">
						<h2 class="card-title text-base">서브넷 나누기</h2>
						<select class="select select-sm w-auto font-mono" aria-label="새 접두사 길이" bind:value={() => effectiveSplit, (v) => (splitLen = v)} id="split-len">
							{#each splitOptions as l (l)}
								<option value={l}>/{l} · {I.fmtCount(1n << BigInt(l - parsed.net.len))}개</option>
							{/each}
						</select>
						<span class="text-base-content/70 text-sm">각 {I.fmtCount(I.size({ v: parsed.net.v, n: 0n, len: effectiveSplit! }))}개 주소</span>
						<span class="ml-auto"><CopyButton text={splitText} label="목록 복사" /></span>
					</div>
					<div class="max-h-96 overflow-auto">
						<table class="table table-sm table-pin-rows" id="split-table">
							<thead><tr><th>#</th><th>대역</th><th>범위</th></tr></thead>
							<tbody>
								{#each split.list as x, i (i)}
									<tr>
										<td class="text-base-content/70 w-12">{i + 1}</td>
										<td class="font-mono">{I.formatNet(x)}</td>
										<td class="font-mono text-sm">{I.formatAddr(x.v, I.first(x))} – {I.formatAddr(x.v, I.last(x))}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
					{#if split.count > BigInt(SPLIT_SHOW)}
						<p class="text-base-content/70 text-sm">전체 {I.fmtCount(split.count)}개 중 앞 {SPLIT_SHOW}개만 보여 줍니다.</p>
					{/if}
				</div>
			</section>
		{/if}

		<section class="panel">
			<div class="card-body">
				<h2 class="card-title text-base">대역에서 일부 빼기</h2>
				<p class="text-base-content/70 text-sm">예: 10.0.0.0/16에서 10.0.5.0/24만 빼고 나머지를 허용할 때 필요한 CIDR 목록</p>
				<input
					id="exclude-input"
					class="input w-full max-w-md font-mono {excluded && !excluded.ok ? 'input-error' : ''}"
					aria-label="뺄 대역"
					bind:value={excludeInput}
					placeholder="뺄 대역 — 예: {parsed.net.v === 4 ? I.formatNet({ ...parsed.net, len: Math.min(32, parsed.net.len + 2) }) : I.formatNet({ ...parsed.net, len: Math.min(128, parsed.net.len + 4) })}"
					spellcheck="false"
				/>
				{#if excluded && !excluded.ok}
					<p class="text-error text-sm">{excluded.error}</p>
				{:else if excluded?.ok}
					<div class="flex items-start gap-2">
						<pre class="output flex-1" id="exclude-out">{excluded.list.map(I.formatNet).join('\n')}</pre>
						<CopyButton text={excluded.list.map(I.formatNet).join('\n')} />
					</div>
				{/if}
			</div>
		</section>
	{/if}
{:else if tab === 'contains'}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<div class="grid gap-4 lg:grid-cols-2">
				<fieldset class="fieldset">
					<legend class="fieldset-legend">허용 목록 (대역)</legend>
					<textarea id="allow-input" aria-label="허용 목록" class="textarea h-48 w-full font-mono" bind:value={allowText} spellcheck="false"></textarea>
					<p class="label whitespace-normal">한 줄에 하나 — CIDR, 단일 주소, 범위(10.0.0.1-10.0.0.50), # 뒤는 주석</p>
				</fieldset>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">확인할 IP</legend>
					<textarea id="probe-input" aria-label="확인할 IP" class="textarea h-48 w-full font-mono" bind:value={probeText} spellcheck="false"></textarea>
					<p class="label whitespace-normal">줄바꿈·쉼표·공백으로 구분. 로그에서 뽑은 IP를 그대로 붙여넣어도 됩니다.</p>
				</fieldset>
			</div>
			{#if allow.some((e) => e.error || e.hostBits)}
				<ul class="text-sm">
					{#each allow.filter((e) => e.error || e.hostBits) as e (e.text)}
						<li class={e.error ? 'text-error' : 'text-warning'}>
							<code>{e.text}</code> — {e.error ?? `호스트 비트가 있어 ${e.nets.map(I.formatNet).join(', ')}로 계산합니다`}
						</li>
					{/each}
				</ul>
			{/if}
			<table class="table table-sm" id="probe-table">
				<thead><tr><th>IP</th><th>결과</th><th>일치한 항목</th></tr></thead>
				<tbody>
					{#each probes as p, i (i)}
						<tr data-probe={p.text}>
							<td class="font-mono">{p.text}</td>
							<td>
								{#if p.error}<span class="text-error text-sm">잘못된 주소</span>
								{:else if p.hits.length}<span class="badge badge-soft badge-success">포함</span>
								{:else}<span class="badge badge-soft badge-error">없음</span>{/if}
							</td>
							<td class="font-mono text-sm">{p.error ?? p.hits.join(', ')}</td>
						</tr>
					{/each}
				</tbody>
			</table>
			<p class="text-base-content/70 text-sm">
				{probes.filter((p) => p.hits.length).length} / {probes.length}개 포함
			</p>
		</div>
	</section>
{:else if tab === 'mac'}
	{#await MacPanel() then m}<m.default initial={macText} />{/await}
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body">
			<div class="grid gap-4 lg:grid-cols-2">
				<fieldset class="fieldset">
					<legend class="fieldset-legend">대역 목록</legend>
					<textarea id="merge-input" aria-label="대역 목록" class="textarea h-56 w-full font-mono" bind:value={mergeText} spellcheck="false"></textarea>
					<p class="label whitespace-normal">CIDR, 단일 주소, 범위(시작-끝 또는 192.168.0.10-20)를 섞어 써도 됩니다</p>
				</fieldset>
				<fieldset class="fieldset">
					<legend class="fieldset-legend flex w-full items-center gap-2">
						<span class="flex-1">합친 결과 · {merged.length}개</span>
						<CopyButton text={mergedText} />
					</legend>
					<pre class="output h-56 overflow-auto" id="merge-out">{mergedText}</pre>
					<div class="join">
						{#each [['cidr', 'CIDR'], ['range', '시작 - 끝'], ['mask', '주소 + 넷마스크']] as [k, l] (k)}
							<button class="btn btn-xs join-item {fmt === k ? 'btn-primary' : ''}" aria-pressed={fmt === k} onclick={() => (fmt = k as Fmt)}>{l}</button>
						{/each}
					</div>
				</fieldset>
			</div>
			{#each mergeEntries.filter((e) => e.error) as e (e.text)}
				<p class="text-error text-sm"><code>{e.text}</code> — {e.error}</p>
			{/each}
			<p class="text-base-content/70 text-sm" id="merge-summary">
				입력 {mergeInputCount}개 블록 → 겹치거나 이어진 대역을 합쳐 {merged.length}개{#if mergedTotal > 0n}{' '}· IPv4 주소 {I.fmtCount(mergedTotal)}개{/if}
			</p>
		</div>
	</section>
{/if}
