<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { onHandoff } from '#lib/handoff.js';
	import { onMount } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import {
		query,
		normalizeDomain,
		ptrName,
		isIPv4,
		expandIPv6,
		parseSpf,
		parseDmarc,
		dkimKeyBits,
		RESOLVERS,
		RCODE,
		SPF_ALL,
		DMARC_POLICY,
		COMMON_DKIM_SELECTORS,
		type Resolver,
		type DnsResult,
		type RR
	} from '#lib/dns.js';

	let tab = $state<'records' | 'email'>('records');

	urlTab(['records', 'email'], () => tab, (t) => (tab = t));
	let input = $state('');
	let mode = $state<Resolver | 'both'>('cloudflare');
	const DEFAULT_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT', 'SOA', 'CAA', 'HTTPS'];
	const EXTRA_TYPES = ['SRV', 'DS', 'DNSKEY', 'PTR'];
	let types = $state<string[]>([...DEFAULT_TYPES]);

	type Row = { type: string; results: Partial<Record<Resolver, DnsResult | { error: string }>> };
	let rows = $state.raw<Row[]>([]);
	let queried = $state(''); // 실제 질의한 이름
	let queriedLabel = $state('');
	let loading = $state(false);
	let error = $state('');
	let ctrl: AbortController | null = null;

	const resolvers = $derived<Resolver[]>(mode === 'both' ? ['cloudflare', 'google'] : [mode]);

	function toggleType(t: string) {
		types = types.includes(t) ? types.filter((x) => x !== t) : [...types, t];
	}

	async function lookup(name?: string) {
		if (name !== undefined) input = name;
		error = '';
		const nd = normalizeDomain(input);
		if (!nd.ok) {
			error = nd.error;
			return;
		}
		ctrl?.abort();
		ctrl = new AbortController();
		const signal = ctrl.signal;
		// IP를 넣으면 역방향(PTR) 조회
		const ip = isIPv4(nd.name) || expandIPv6(nd.name);
		const qname = ip ? ptrName(nd.name)! : nd.name;
		const qtypes = ip ? ['PTR'] : types.length ? types : DEFAULT_TYPES;
		queried = qname;
		queriedLabel = ip ? `${nd.name} (역방향)` : nd.unicode !== nd.name ? `${nd.unicode} → ${nd.name}` : nd.name;
		loading = true;
		const rs = resolvers;
		const next: Row[] = qtypes.map((type) => ({ type, results: {} }));
		rows = next;
		await Promise.all(
			next.flatMap((row, i) =>
				rs.map(async (r) => {
					let res: DnsResult | { error: string };
					try {
						res = await queryWithFallback(r, qname, row.type, signal);
					} catch (e) {
						if ((e as Error).name === 'AbortError') return;
						res = { error: e instanceof Error ? e.message : String(e) };
					}
					if (signal.aborted) return;
					next[i] = { ...next[i], results: { ...next[i].results, [r]: res } };
					rows = [...next];
				})
			)
		);
		if (!signal.aborted) loading = false;
	}

	/** 단일 리졸버 모드에서 요청이 실패하면(차단·장애) 다른 리졸버로 한 번 더 시도한다 */
	async function queryWithFallback(r: Resolver, name: string, type: string, signal: AbortSignal): Promise<DnsResult> {
		try {
			return await query(r, name, type, true, signal);
		} catch (e) {
			if ((e as Error).name === 'AbortError' || mode === 'both') throw e;
			const other: Resolver = r === 'cloudflare' ? 'google' : 'cloudflare';
			const res = await query(other, name, type, true, signal);
			return { ...res, comment: `${RESOLVERS[r].label} 실패 → ${RESOLVERS[other].label}로 조회함${res.comment ? ' · ' + res.comment : ''}` };
		}
	}

	const isErr = (r: unknown): r is { error: string } => !!r && typeof r === 'object' && 'error' in r;

	function ttl(s: number) {
		if (s < 60) return `${s}초`;
		if (s < 3600) return `${Math.round(s / 60)}분`;
		if (s < 86400) return `${+(s / 3600).toFixed(1)}시간`;
		return `${+(s / 86400).toFixed(1)}일`;
	}

	/** 질의한 타입의 답만 (CNAME 체인은 따로 표시) */
	function answersOf(r: DnsResult, type: string) {
		const own = r.answers.filter((a) => a.type === type);
		const chain = r.answers.filter((a) => a.type === 'CNAME' && type !== 'CNAME');
		// 리졸버마다 순서가 달라 비교가 어려우므로 정렬해서 보여준다 (MX는 우선순위 → 이름)
		own.sort((a, b) => (type === 'MX' ? parseInt(a.data) - parseInt(b.data) : 0) || a.data.localeCompare(b.data, undefined, { numeric: true }));
		return { own, chain };
	}

	/** 두 리졸버의 답이 다른지 (TTL은 캐시마다 다르므로 제외) */
	function differs(row: Row) {
		if (mode !== 'both') return false;
		const sets = resolvers.map((r) => {
			const x = row.results[r];
			if (!x || isErr(x)) return null;
			return x.status + '|' + answersOf(x, row.type).own.map((a) => a.data.toLowerCase()).sort().join(',');
		});
		return sets.every((s) => s !== null) && sets[0] !== sets[1];
	}

	function hostOf(rr: RR): string | null {
		if (['CNAME', 'NS', 'PTR'].includes(rr.type)) return rr.data;
		if (rr.type === 'MX') return rr.data.split(/\s+/)[1] ?? null;
		if (rr.type === 'SRV') return rr.data.split(/\s+/)[3]?.replace(/\.$/, '') ?? null;
		return null;
	}

	let visibleRows = $derived(
		rows.filter((row) => {
			// 전체 조회에서 아무 답도 없는 타입은 접어 둔다
			const rs = resolvers.map((r) => row.results[r]);
			if (rs.some((x) => !x || isErr(x))) return true;
			return rs.some((x) => x && !isErr(x) && (answersOf(x, row.type).own.length || x.status !== 0));
		})
	);
	let emptyTypes = $derived(rows.filter((r) => !visibleRows.includes(r)).map((r) => r.type));

	// ── 이메일 점검 ──
	let selectors = $state('');
	type EmailReport = {
		domain: string;
		mx: RR[];
		spf: ReturnType<typeof parseSpf>;
		spfRaw: string[];
		dmarc: ReturnType<typeof parseDmarc>;
		dkim: { selector: string; record: string; info: ReturnType<typeof dkimKeyBits> }[];
		triedSelectors: string[];
		errors: string[];
	};
	let report = $state.raw<EmailReport | null>(null);

	async function checkEmail() {
		error = '';
		const nd = normalizeDomain(input);
		if (!nd.ok || isIPv4(nd.name) || expandIPv6(nd.name)) {
			error = nd.ok ? 'IP가 아니라 도메인을 입력하세요' : nd.error;
			return;
		}
		ctrl?.abort();
		ctrl = new AbortController();
		const signal = ctrl.signal;
		loading = true;
		report = null;
		const r: Resolver = mode === 'both' ? 'cloudflare' : mode;
		const d = nd.name;
		const errors: string[] = [];
		const q = (name: string, type: string) =>
			queryWithFallback(r, name, type, signal).catch((e) => {
				if ((e as Error).name !== 'AbortError') errors.push(`${name} ${type}: ${(e as Error).message}`);
				return null;
			});
		const custom = selectors.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
		const tried = custom.length ? custom : COMMON_DKIM_SELECTORS;
		const [mx, txt, dmarc, ...dk] = await Promise.all([q(d, 'MX'), q(d, 'TXT'), q(`_dmarc.${d}`, 'TXT'), ...tried.map((s) => q(`${s}._domainkey.${d}`, 'TXT'))]);
		if (signal.aborted) return;
		const txts = (x: DnsResult | null) => x?.answers.filter((a) => a.type === 'TXT').map((a) => a.data) ?? [];
		report = {
			domain: d,
			mx: (mx?.answers.filter((a) => a.type === 'MX') ?? []).sort((a, b) => parseInt(a.data) - parseInt(b.data)),
			spfRaw: txts(txt).filter((t) => /^v=spf1/i.test(t)),
			spf: parseSpf(txts(txt)),
			dmarc: parseDmarc(txts(dmarc)),
			dkim: dk.flatMap((x, i) => {
				const rec = txts(x).find((t) => /(^|;)\s*(v=DKIM1|p=|k=)/i.test(t));
				return rec ? [{ selector: tried[i], record: rec, info: dkimKeyBits(rec) }] : [];
			}),
			triedSelectors: tried,
			errors
		};
		loading = false;
	}

	function submit() {
		if (tab === 'records') lookup();
		else checkEmail();
	}

	onMount(() => {
		const q = new URLSearchParams(location.search).get('q');
		if (q) {
			input = q;
			lookup();
		}
	});

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('dns', (h) => {
		tab = 'records'; input = h.text.trim();
	});
</script>

<h1 class="page-title">DNS 조회</h1>
<p class="page-lead">공개 도메인의 DNS 레코드와 이메일 인증(SPF·DMARC·DKIM) 설정을 확인합니다.</p>

<div role="alert" class="alert alert-info alert-soft mb-4 text-sm">
	<span>브라우저는 DNS 서버에 직접 질의할 수 없어 <strong>DNS-over-HTTPS</strong>를 씁니다. 조회한 도메인 이름은 선택한 서비스(Cloudflare 또는 Google)로 전송되며, 사내·사설 DNS는 조회할 수 없습니다.</span>
</div>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" aria-selected={tab === 'records'} class={['tab', { 'tab-active': tab === 'records' }]} onclick={() => (tab = 'records')}>레코드 조회</button>
	<button role="tab" aria-selected={tab === 'email'} class={['tab', { 'tab-active': tab === 'email' }]} onclick={() => ((tab = 'email'), mode === 'both' && (mode = 'cloudflare'))}>이메일 설정 점검</button>
</div>

<section class="panel rounded-tl-none">
	<div class="card-body gap-3">
		<form class="join w-full" onsubmit={(e) => (e.preventDefault(), submit())}>
			<input id="dns-input" class="input join-item flex-1 font-mono" bind:value={input} placeholder={tab === 'records' ? 'example.com · https://… · 8.8.8.8 (역방향)' : 'example.com'} spellcheck="false" autocomplete="off" />
			<select id="resolver" aria-label="DNS 서버" class="select join-item w-auto" bind:value={mode}>
				<option value="cloudflare">Cloudflare</option>
				<option value="google">Google</option>
				{#if tab === 'records'}<option value="both">둘 다 비교</option>{/if}
			</select>
			<button class="btn btn-primary join-item" disabled={loading}>
				{#if loading}<span class="loading loading-spinner loading-sm"></span>{/if}{tab === 'records' ? '조회' : '점검'}
			</button>
		</form>
		{#if tab === 'records'}
			<div class="flex flex-wrap items-center gap-1">
				{#each [...DEFAULT_TYPES, ...EXTRA_TYPES] as t (t)}
					<button class="btn btn-xs font-mono {types.includes(t) ? 'btn-neutral' : 'btn-ghost border-base-300'}" onclick={() => toggleType(t)}>{t}</button>
				{/each}
				<button class="btn btn-xs btn-ghost" onclick={() => (types = [...DEFAULT_TYPES])}>기본값</button>
			</div>
		{:else}
			<label class="input input-sm w-full max-w-xl">
				<span class="label">DKIM 셀렉터</span>
				<input bind:value={selectors} placeholder="비우면 흔한 셀렉터를 자동 탐색 (google, selector1, default …)" />
			</label>
		{/if}
		{#if error}<div role="alert" class="alert alert-error alert-soft text-sm" id="dns-error">{error}</div>{/if}
	</div>
</section>

{#if tab === 'records' && rows.length}
	<div class="mb-2 flex flex-wrap items-center gap-2 text-sm">
		<span class="text-base-content/70">질의:</span><code class="queried">{queriedLabel}</code>
		{#if queried !== queriedLabel}<code class="text-base-content/70 text-xs">{queried}</code>{/if}
	</div>
	<div class="space-y-3">
		{#each visibleRows as row (row.type)}
			<section class="panel dns-row mb-0" data-type={row.type}>
				<div class="card-body gap-2 p-4">
					<div class="flex flex-wrap items-center gap-2">
						<span class="badge badge-neutral font-mono">{row.type}</span>
						{#if differs(row)}<span class="badge badge-warning badge-soft badge-sm diff-badge">리졸버 응답 다름</span>{/if}
					</div>
					<div class="grid gap-3 {mode === 'both' ? 'lg:grid-cols-2' : ''}">
						{#each resolvers as r (r)}
							{const res = $derived(row.results[r])}
							<div class="min-w-0" data-resolver={r}>
								{#if mode === 'both'}<p class="text-base-content/70 mb-1 text-xs">{RESOLVERS[r].label}</p>{/if}
								{#if !res}
									<span class="loading loading-dots loading-sm"></span>
								{:else if isErr(res)}
									<p class="text-error text-sm">{res.error}</p>
								{:else}
									{const a = $derived(answersOf(res, row.type))}
									<div class="mb-1 flex flex-wrap items-center gap-2 text-xs">
										<span class="badge badge-sm {res.status === 0 ? 'badge-ghost' : 'badge-error badge-soft'} rcode" title={RCODE[res.status]?.desc}>{RCODE[res.status]?.name ?? res.status}</span>
										{#if res.ad}<span class="badge badge-success badge-soft badge-sm dnssec" title="리졸버가 DNSSEC 서명을 검증했습니다">🔒 DNSSEC</span>{/if}
										<span class="text-base-content/70">{res.ms.toFixed(0)}ms</span>
										{#if res.status !== 0}<span class="text-base-content/70">{RCODE[res.status]?.desc}</span>{/if}
										{#if res.comment}<span class="{res.comment.includes('실패 →') ? 'text-warning' : 'text-base-content/70'} truncate fallback-note" title={res.comment}>{res.comment}</span>{/if}
									</div>
									{#if a.chain.length}
										<p class="text-base-content/70 mb-1 text-xs">CNAME 경유: {a.chain.map((c) => c.data).join(' → ')}</p>
									{/if}
									{#if a.own.length}
										<table class="table table-xs">
											<tbody>
												{#each a.own as rr, i (i)}
													{const host = $derived(hostOf(rr))}
													<tr>
														<td class="rr-data font-mono text-sm break-all">
															{#if host && rr.type !== 'PTR'}
																{rr.data.slice(0, rr.data.lastIndexOf(host))}<button class="link link-primary" onclick={() => lookup(host)}>{host}</button>
															{:else}{rr.data}{/if}
															{#if rr.type === 'A' || rr.type === 'AAAA'}
																<button class="link text-base-content/70 ml-2 text-xs" onclick={() => lookup(rr.data)}>역방향</button>
															{/if}
														</td>
														<td class="text-base-content/70 w-16 text-right text-xs whitespace-nowrap" title="TTL {rr.ttl}초">{ttl(rr.ttl)}</td>
														<td class="w-px"><CopyButton text={rr.data} /></td>
													</tr>
												{/each}
											</tbody>
										</table>
									{:else if res.status === 0}
										<p class="text-base-content/70 text-sm">레코드 없음</p>
									{/if}
								{/if}
							</div>
						{/each}
					</div>
				</div>
			</section>
		{/each}
		{#if emptyTypes.length && !loading}
			<p class="text-base-content/70 empty-types text-xs">레코드 없음: {emptyTypes.join(', ')}</p>
		{/if}
	</div>
{/if}

{#if tab === 'email' && report}
	{const r = $derived(report)}
	<div class="grid gap-3 lg:grid-cols-2" id="email-report">
		<section class="panel mb-0" data-check="mx">
			<div class="card-body gap-2 p-4">
				<h2 class="flex items-center gap-2 font-semibold">{r.mx.length ? '✅' : '❌'} MX <span class="text-base-content/70 text-xs font-normal">메일을 받을 서버</span></h2>
				{#if r.mx.length}
					<ul class="font-mono text-sm">{#each r.mx as m, i (i)}<li>{m.data}</li>{/each}</ul>
				{:else}<p class="text-sm">MX 레코드가 없어 이 도메인으로 메일을 받을 수 없습니다.</p>{/if}
			</div>
		</section>

		<section class="panel mb-0" data-check="spf">
			<div class="card-body gap-2 p-4">
				<h2 class="flex items-center gap-2 font-semibold">{!r.spf ? '❌' : r.spf.warnings.length ? '⚠️' : '✅'} SPF <span class="text-base-content/70 text-xs font-normal">보낼 수 있는 서버 목록</span></h2>
				{#if r.spf}
					<code class="bg-base-200 rounded p-2 text-xs break-all">{r.spf.record}</code>
					<p class="text-sm">
						{#if r.spf.all}끝 규칙 <code>{r.spf.all}</code> — {SPF_ALL[r.spf.all.toLowerCase()] ?? ''}
						{:else if r.spf.redirect}<code>{r.spf.redirect}</code>의 SPF를 따름 (<button class="link link-primary" onclick={() => ((input = r.spf!.redirect!), (tab = 'records'), lookup())}>TXT 보기</button>)
						{:else}끝 규칙 없음{/if}
						· DNS 조회 {r.spf.lookups}/10
					</p>
					{#each r.spf.warnings as w (w)}<p class="text-warning text-sm">⚠ {w}</p>{/each}
				{:else}<p class="text-sm">SPF 레코드(v=spf1)가 없습니다. 다른 사람이 이 도메인을 사칭해 메일을 보내기 쉽습니다.</p>{/if}
			</div>
		</section>

		<section class="panel mb-0" data-check="dmarc">
			<div class="card-body gap-2 p-4">
				<h2 class="flex items-center gap-2 font-semibold">{!r.dmarc ? '❌' : r.dmarc.warnings.length ? '⚠️' : '✅'} DMARC <span class="text-base-content/70 text-xs font-normal">SPF·DKIM 실패 시 처리 정책</span></h2>
				{#if r.dmarc}
					<code class="bg-base-200 rounded p-2 text-xs break-all">{r.dmarc.record}</code>
					{#if r.dmarc.tags.p}<p class="text-sm">정책 <code>p={r.dmarc.tags.p}</code> — {DMARC_POLICY[r.dmarc.tags.p] ?? ''}{r.dmarc.tags.sp ? ` · 하위 도메인 sp=${r.dmarc.tags.sp}` : ''}</p>{/if}
					{#each r.dmarc.warnings as w (w)}<p class="text-warning text-sm">⚠ {w}</p>{/each}
				{:else}<p class="text-sm"><code>_dmarc.{r.domain}</code>에 DMARC 레코드가 없습니다.</p>{/if}
			</div>
		</section>

		<section class="panel mb-0" data-check="dkim">
			<div class="card-body gap-2 p-4">
				<h2 class="flex items-center gap-2 font-semibold">{r.dkim.length ? (r.dkim.some((k) => (k.info.bits ?? 2048) < 2048 && k.info.alg === 'rsa') ? '⚠️' : '✅') : '❔'} DKIM <span class="text-base-content/70 text-xs font-normal">메일 서명 공개키</span></h2>
				{#if r.dkim.length}
					{#each r.dkim as k (k.selector)}
						<div class="text-sm">
							<code>{k.selector}._domainkey</code>
							{#if k.info.revoked}<span class="badge badge-ghost badge-sm">폐기된 키 (p= 비어 있음)</span>
							{:else}<span class="badge badge-sm {k.info.alg === 'rsa' && (k.info.bits ?? 0) < 2048 ? 'badge-warning' : 'badge-success'} badge-soft dkim-bits">{k.info.alg.toUpperCase()} {k.info.bits ?? '?'}bit</span>{/if}
							{#if k.info.alg === 'rsa' && k.info.bits && k.info.bits < 2048}<span class="text-warning text-xs"> 1024bit는 약합니다 — 2048bit 권장</span>{/if}
						</div>
					{/each}
				{:else}
					<p class="text-sm">시도한 셀렉터({r.triedSelectors.join(', ')})에서 찾지 못했습니다. DKIM은 셀렉터 이름을 알아야 조회할 수 있어요 — 받은 메일 헤더의 <code>DKIM-Signature: s=…</code> 값을 입력해 보세요.</p>
				{/if}
			</div>
		</section>
	</div>
	{#if r.errors.length}<p class="text-error mt-2 text-xs">{r.errors.join(' · ')}</p>{/if}
{/if}
