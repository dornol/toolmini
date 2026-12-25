<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import * as V from '#lib/curlv.js';
	import type { Analysis, Exchange, Finding, Conn } from '#lib/curlv.js';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import Plug from '@lucide/svelte/icons/plug';
	import Repeat from '@lucide/svelte/icons/repeat';
	import Lock from '@lucide/svelte/icons/lock';
	import LockOpen from '@lucide/svelte/icons/lock-open';
	import Waypoints from '@lucide/svelte/icons/waypoints';
	import CircleX from '@lucide/svelte/icons/circle-x';

	let { text = $bindable('') }: { text?: string } = $props();
	let mask = $state(false);
	let runIdx = $state(0);
	let logFilter = $state<'key' | 'short' | 'all'>('short');
	let selLine = $state<number | null>(null);

	const SAMPLE_BUTTONS: [string, string][] = [
		['REDIRECT', 'http → https 이동'],
		['COOKIE', '쿠키 고리'],
		['AUTH', 'Authorization 빠짐'],
		['POST', 'POST→GET'],
		['502', '502'],
		['TIMEOUT', '응답 없음'],
		['PROXY', '프록시 거부'],
		['TLS', '인증서 오류']
	];
	async function loadSample(id: string) {
		const { SAMPLES } = await import('#lib/curlv-samples.js');
		text = SAMPLES.find((s) => s.id === id)!.text;
		runIdx = 0;
		selLine = null;
	}

	const runs = $derived(text.trim() ? V.splitRuns(text) : []);
	const run = $derived(runs[Math.min(runIdx, runs.length - 1)] ?? '');
	const a = $derived.by((): Analysis | null => (run && V.isCurlVerbose(run) ? V.analyze(run) : null));
	const mk = $derived(mask && text ? V.makeMasker(text) : (s: string) => s);

	const LEVEL: Record<Finding['level'], string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info', success: 'alert-success' };
	const LEVEL_LABEL: Record<Finding['level'], string> = { error: '문제', warning: '주의', info: '참고', success: '정상' };
	const statusCls = (s?: number) => (!s ? 'badge-ghost' : s < 300 ? 'badge-success' : s < 400 ? 'badge-info' : s < 500 ? 'badge-warning' : 'badge-error');
	const EX_COLORS = ['border-l-primary', 'border-l-secondary', 'border-l-accent', 'border-l-info', 'border-l-success', 'border-l-warning'];
	const exColor = (i?: number) => (i === undefined ? 'border-l-transparent' : EX_COLORS[i % EX_COLORS.length]);

	function headline(r: Analysis): { cls: string; text: string } {
		const last = r.exchanges[r.exchanges.length - 1];
		const hops = r.exchanges.length > 1 ? ` (요청 ${r.exchanges.length}번)` : '';
		const err = r.curlError;
		if (r.outcome === 'success') return { cls: 'alert-success', text: `HTTP ${last.status} ${V.statusText(last.status!, last.reason)}${hops}` };
		if (r.outcome === 'http-error' && last?.status) return { cls: last.status >= 500 ? 'alert-error' : 'alert-warning', text: `HTTP ${last.status} ${V.statusText(last.status, last.reason)}${hops}` };
		if (r.outcome === 'redirect') return err?.code === 47 ? { cls: 'alert-error', text: `리다이렉트 ${r.maxRedirsHit ?? ''}번에서 멈춤${hops}` } : { cls: 'alert-warning', text: `${last.status} 리다이렉트에서 멈춤 (-L 없음)` };
		if (err) {
			const p = r.pending?.conn?.proxy?.status;
			if (p && p !== 200) return { cls: 'alert-error', text: `프록시가 거부함 (${p})` };
			return { cls: 'alert-error', text: r.findings.find((f) => f.level === 'error')?.title ?? `curl 오류 ${err.code}` };
		}
		return { cls: 'alert-warning', text: '응답 전에 로그가 끝남' };
	}

	function connLabel(c: Conn | undefined): { icon: 'new' | 'reused' | 'proxy'; text: string } | null {
		if (!c) return null;
		if (c.kind === 'reused') return { icon: 'reused', text: `연결 재사용${c.no !== undefined ? ` #${c.no}` : ''}` };
		const target = `${c.host ?? '?'}${c.port ? ':' + c.port : ''}`;
		if (c.proxy) return { icon: 'proxy', text: `프록시 ${c.proxy.host}${c.proxy.port ? ':' + c.proxy.port : ''}${c.proxy.env ? ` (${c.proxy.env.split('=')[0]})` : ''} → ${target}${c.proxy.status ? ` · CONNECT ${c.proxy.status}` : ''}` };
		return { icon: 'new', text: `새 연결 ${target}${c.ip && c.ip !== c.host ? ` (${c.ip})` : ''}${c.no !== undefined ? ` #${c.no}` : ''}` };
	}
	const hdr = (h: [string, string][], n: string) => h.filter(([k]) => k.toLowerCase() === n).map(([, v]) => v);

	/** 다음 요청으로 넘어갈 때 바뀐 것 */
	function hop(e: Exchange, n: Exchange): string[] {
		const out: string[] = [];
		if (e.scheme !== n.scheme) out.push(`${e.scheme} → ${n.scheme}`);
		if (e.host !== n.host) out.push(`호스트 ${e.host} → ${n.host}`);
		else if (e.port !== n.port) out.push(`포트 ${e.port} → ${n.port}`);
		if (e.method !== n.method) out.push(`${e.method} → ${n.method}`);
		if (hdr(e.reqHeaders, 'authorization').length && !hdr(n.reqHeaders, 'authorization').length) out.push('Authorization 빠짐');
		if (hdr(e.respHeaders, 'set-cookie').length && !hdr(n.reqHeaders, 'cookie').length && e.host === n.host) out.push('받은 쿠키 안 보냄');
		return out;
	}
	const badHop = (s: string) => /빠짐|안 보냄|https → http|POST → GET/.test(s);

	function goLine(n: number) {
		selLine = n;
		const l = a?.lines[n - 1];
		if (logFilter !== 'all' && l && (l.kind === 'tls' || l.kind === 'progress' || (logFilter === 'key' && !l.key))) logFilter = 'all';
		requestAnimationFrame(() => document.getElementById(`cv-${n}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
	}
	const shownLines = $derived.by(() => {
		if (!a) return [];
		if (logFilter === 'all') return a.lines;
		if (logFilter === 'key') return a.lines.filter((l) => l.key || l.kind === 'command' || l.kind === 'error');
		return a.lines.filter((l) => l.kind !== 'progress' && !(l.kind === 'tls' && !l.key) && !/^\* \[HTTP\/2\] \[\d+\] \[(?!authorization|cookie)/i.test(l.text) && !/^\* (?:IPv[46]:|Found bundle|Connection state changed|Using Stream ID|Copying HTTP\/2|TCP_NODELAY|Request completely sent|We are completely uploaded|abort upload|setting size|old SSL session)/.test(l.text));
	});
</script>

<section class="panel rounded-tl-none" aria-labelledby="cv-in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="cv-in-h" class="font-semibold">curl -v 출력</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				{#each SAMPLE_BUTTONS as [id, label] (id)}
					<button class="btn btn-xs btn-soft" onclick={() => loadSample(id)}>예시: {label}</button>
				{/each}
			</div>
		</div>
		<textarea wrap="off" class="textarea h-48 w-full font-mono text-xs" bind:value={text} oninput={() => { runIdx = 0; selLine = null; }} spellcheck="false" aria-label="curl -v 출력" placeholder={'$ curl -vL https://example.com/old\n*   Trying 93.184.216.34:443...\n* Connected to example.com ...\n> GET /old HTTP/2\n< HTTP/2 301\n< location: https://example.com/new\n...'}></textarea>
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<label class="flex cursor-pointer items-center gap-2 text-sm">
				<input type="checkbox" class="toggle toggle-sm" bind:checked={mask} />
				호스트·IP·토큰·쿠키 값 가리기
			</label>
			{#if mask && text}<CopyButton text={mk(text)} label="가린 로그 복사" />{/if}
		</div>
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">출력 얻는 법</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p><code>curl -v https://host/path 2&gt;&amp;1</code> — 리다이렉트까지 보려면 <code>-vL</code>. 첫 줄에 실행한 명령이 있으면 옵션(-L, -b, -H, -x …)까지 따져 봅니다.</p>
				<p>curl 7.68 ~ 8.x(리눅스 OpenSSL·macOS)의 출력을 읽습니다. <code>--trace</code>·<code>-w</code> 출력, 브라우저 HAR 은 지원하지 않습니다.</p>
			</div>
		</details>
	</div>
</section>

{#if text.trim() && !a}
	<div role="alert" class="alert alert-warning alert-soft mb-4 text-sm">curl -v 출력으로 보이지 않습니다. (명령만 붙여 넣었다면 "명령 변환" 탭으로)</div>
{:else if a}
	{const hl = $derived(headline(a))}
	{#if runs.length > 1}
		<div class="mb-3 flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="실행 선택">
			<span class="text-base-content/70">실행 {runs.length}번이 들어 있습니다:</span>
			{#each runs as _, i (i)}
				<button class="btn btn-xs {i === runIdx ? 'btn-primary' : 'btn-ghost border-base-300'}" onclick={() => { runIdx = i; selLine = null; }}>{i + 1}번째</button>
			{/each}
		</div>
	{/if}

	<section class="panel" aria-labelledby="cv-flow-h">
		<div class="card-body gap-3">
			<h2 id="cv-flow-h" class="sr-only">요청 흐름</h2>
			<div role="status" class="alert {hl.cls} alert-soft text-base font-semibold">{mk(hl.text)}</div>
			{#if a.command}
				<div class="flex flex-wrap gap-2 text-xs">
					<span class="badge badge-ghost badge-sm max-w-full truncate font-mono" title={mk(a.command.raw)}>{mk(a.command.raw)}</span>
					{#if a.command.follow}<span class="badge badge-sm badge-soft">-L 따라감{a.command.trusted ? ' (trusted)' : ''}</span>{:else}<span class="badge badge-sm badge-ghost">-L 없음</span>{/if}
					{#if a.command.cookieEngine}<span class="badge badge-sm badge-soft">쿠키 엔진</span>{/if}
					{#if a.command.proxy}<span class="badge badge-sm badge-soft">프록시 -x</span>{/if}
					{#if a.command.insecure}<span class="badge badge-sm badge-warning badge-soft">-k</span>{/if}
				</div>
			{/if}

			<ol class="flex flex-col" aria-label="요청 흐름">
				{#each a.exchanges as e, i (e.idx)}
					{const cl = $derived(connLabel(e.conn))}
					{const tls = $derived(e.conn?.tls)}
					{const n = $derived(a.exchanges[i + 1])}
					<li>
						<div class="rounded-box border-base-300 border border-l-4 {exColor(e.idx)} p-3">
							<div class="flex flex-wrap items-center gap-2">
								<span class="badge badge-sm badge-neutral tabular-nums">{e.idx + 1}</span>
								<span class="font-mono text-sm font-semibold">{e.method}</span>
								<button class="link link-hover min-w-0 font-mono text-sm break-all" onclick={() => e.reqLine && goLine(e.reqLine)}>{mk(V.exUrl(e))}</button>
								<span class="ml-auto flex items-center gap-1">
									{#if e.status}
										<button class="badge {statusCls(e.status)} font-mono" onclick={() => e.respLine && goLine(e.respLine)}>{e.status} {V.statusText(e.status, e.reason)}</button>
									{:else}
										<span class="badge badge-ghost">응답 없음</span>
									{/if}
								</span>
							</div>
							<div class="text-base-content/70 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
								{#if cl}
									<span class="flex items-center gap-1">
										{#if cl.icon === 'reused'}<Repeat size={12} />{:else if cl.icon === 'proxy'}<Waypoints size={12} />{:else}<Plug size={12} />{/if}
										{mk(cl.text)}
									</span>
								{/if}
								{#if tls?.protocol}
									<span class="flex items-center gap-1"><Lock size={12} />{tls.protocol}{tls.alpn ? ` · ${tls.alpn}` : ''}{tls.verify === 'skipped' ? ' · 검증 안 함(-k)' : ''}</span>
								{:else if e.scheme === 'http'}
									<span class="text-warning flex items-center gap-1"><LockOpen size={12} />평문 HTTP</span>
								{/if}
								{#if e.httpVersion}<span>HTTP/{e.httpVersion}</span>{/if}
								{#if hdr(e.reqHeaders, 'authorization').length}<span class="badge badge-xs badge-soft">Authorization 보냄</span>{/if}
								{#if hdr(e.reqHeaders, 'cookie').length}<span class="badge badge-xs badge-soft">Cookie 보냄</span>{/if}
								{#if hdr(e.reqHeaders, 'content-length').length}<span class="badge badge-xs badge-ghost">본문 {hdr(e.reqHeaders, 'content-length')[0]}바이트</span>{/if}
								{#each hdr(e.respHeaders, 'set-cookie') as c, ci (ci)}<span class="badge badge-xs badge-soft">Set-Cookie {mk(c.split(';')[0].split('=')[0])}</span>{/each}
								{#if hdr(e.respHeaders, 'www-authenticate').length}<span class="badge badge-xs badge-warning badge-soft">WWW-Authenticate {hdr(e.respHeaders, 'www-authenticate')[0].split(' ')[0]}</span>{/if}
							</div>
							{#if e.location}<div class="mt-1 font-mono text-xs break-all"><span class="text-base-content/60">Location:</span> {mk(e.location)}</div>{/if}
							<details class="mt-2 text-xs">
								<summary class="text-base-content/70 cursor-pointer">헤더{e.body.length ? '·본문' : ''}</summary>
								<div class="mt-1 grid gap-2 md:grid-cols-2">
									<div class="bg-base-200 rounded-box overflow-auto p-2 font-mono">
										<div class="text-base-content/60 mb-1">요청</div>
										<div class="break-all">{e.method} {mk(e.path)} HTTP/{e.httpVersion}</div>
										{#each e.reqHeaders as [k, v], hi (hi)}<div class="break-all"><span class="text-base-content/60">{k}:</span> {mk(`${k}: ${v}`).slice(k.length + 2)}</div>{/each}
									</div>
									<div class="bg-base-200 rounded-box overflow-auto p-2 font-mono">
										<div class="text-base-content/60 mb-1">응답</div>
										{#if e.status}<div>{e.status} {V.statusText(e.status, e.reason)}</div>{/if}
										{#each e.respHeaders as [k, v], hi (hi)}<div class="break-all"><span class="text-base-content/60">{k}:</span> {mk(`${k}: ${v}`).slice(k.length + 2)}</div>{/each}
										{#if e.body.length}<pre class="border-base-300 mt-1 max-h-40 overflow-auto border-t pt-1 whitespace-pre-wrap">{mk(e.body.join('\n'))}</pre>{/if}
									</div>
								</div>
							</details>
						</div>
						{#if n}
							{const h = $derived(hop(e, n))}
							<div class="flex items-center gap-2 py-1 pl-4 text-xs">
								<ArrowDown size={16} class="text-base-content/60 shrink-0" />
								<span class="text-base-content/60">{e.status && e.status >= 300 && e.status < 400 ? `${e.status} 따라감` : '다음 요청'}</span>
								{#each h as x (x)}<span class="badge badge-xs {badHop(x) ? 'badge-warning' : 'badge-ghost'}">{mk(x)}</span>{/each}
							</div>
						{/if}
					</li>
				{/each}
				{#if a.curlError && (a.pending || !a.exchanges.length || !a.exchanges[a.exchanges.length - 1].status)}
					{const pc = $derived(connLabel(a.pending?.conn))}
					{#if a.exchanges.length}<div class="flex items-center gap-2 py-1 pl-4 text-xs"><ArrowDown size={16} class="text-base-content/60" /><span class="text-base-content/60">{a.pending ? '다음 요청' : ''}</span></div>{/if}
					<li class="rounded-box border-error border border-l-4 border-l-error p-3">
						<div class="flex flex-wrap items-center gap-2">
							<CircleX size={16} class="text-error" />
							{#if a.pending?.url && a.pending.conn}<span class="font-mono text-sm break-all">{mk(a.pending.url)}</span>{/if}
							<button class="text-error font-mono text-sm break-all" onclick={() => goLine(a.curlError!.line)}>curl: ({a.curlError.code}) {mk(a.curlError.msg)}</button>
						</div>
						{#if pc}<div class="text-base-content/70 mt-1 text-xs">{mk(pc.text)}{a.pending?.conn?.tls?.protocol ? ` · ${a.pending.conn.tls.protocol}` : ''}</div>{/if}
					</li>
				{/if}
			</ol>
		</div>
	</section>

	<!-- 진단 -->
	<section class="panel" aria-labelledby="cv-dx-h">
		<div class="card-body gap-3">
			<h2 id="cv-dx-h" class="font-semibold">진단</h2>
			{#each a.findings as f, i (i)}
				<div class="rounded-box border-base-300 border">
					<div role="note" class="alert {LEVEL[f.level]} alert-soft rounded-b-none text-sm">
						<div class="flex w-full flex-wrap items-baseline gap-2">
							<span class="badge badge-sm">{LEVEL_LABEL[f.level]}</span>
							<strong>{mk(f.title)}</strong>
							{#if f.ex !== undefined && a.exchanges[f.ex]}<span class="text-base-content/70 text-xs">{f.ex + 1}번 요청</span>{/if}
						</div>
					</div>
					{#if f.facts.length || f.causes.length || f.checks.length}
						<div class="grid gap-3 p-3 text-sm md:grid-cols-2">
							{#if f.facts.length}
								<div>
									<h3 class="mb-1 text-xs font-semibold">로그에서 확인됨</h3>
									<ul class="list-disc space-y-0.5 pl-5">
										{#each f.facts as x, j (j)}<li class="break-words">{mk(x)}</li>{/each}
									</ul>
									{#if f.lines.length}
										<div class="mt-1 flex flex-wrap gap-1">
											{#each [...new Set(f.lines)] as n (n)}<button class="link link-hover text-xs" onclick={() => goLine(n)}>{n}번 줄</button>{/each}
										</div>
									{/if}
								</div>
							{/if}
							{#if f.causes.length}
								<div>
									<h3 class="mb-1 text-xs font-semibold">가능한 원인 <span class="text-base-content/60 font-normal">(추정, 가능성 높은 순)</span></h3>
									<ul class="list-disc space-y-0.5 pl-5">
										{#each f.causes as x, j (j)}<li>{mk(x)}</li>{/each}
									</ul>
								</div>
							{/if}
							{#if f.checks.length}
								<div class="md:col-span-2">
									<h3 class="mb-1 text-xs font-semibold">확인해 볼 것</h3>
									<ul class="space-y-1.5">
										{#each f.checks as c, j (j)}
											<li>
												<div class="text-base-content/70 text-xs">{c.label}</div>
												<div class="flex items-start gap-2">
													<code class="bg-base-200 rounded-box min-w-0 flex-1 px-2 py-1 text-xs break-all">{mk(c.cmd)}</code>
													<CopyButton text={mk(c.cmd)} />
												</div>
											</li>
										{/each}
									</ul>
								</div>
							{/if}
						</div>
					{/if}
				</div>
			{:else}
				<p class="text-base-content/70 text-sm">짚을 것이 없습니다.</p>
			{/each}
		</div>
	</section>

	<!-- 전체 로그 -->
	<section class="panel" aria-labelledby="cv-log-h">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="cv-log-h" class="font-semibold">전체 로그</h2>
				<div class="join ml-auto" role="group" aria-label="줄 거르기">
					<button class="btn btn-xs join-item {logFilter === 'key' ? 'btn-active' : ''}" onclick={() => (logFilter = 'key')}>판정에 쓴 줄</button>
					<button class="btn btn-xs join-item {logFilter === 'short' ? 'btn-active' : ''}" onclick={() => (logFilter = 'short')}>TLS·진행 표시 접기</button>
					<button class="btn btn-xs join-item {logFilter === 'all' ? 'btn-active' : ''}" onclick={() => (logFilter = 'all')}>모두 ({a.lines.length})</button>
				</div>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 로그는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
			<div class="bg-base-200 rounded-box max-h-[32rem] overflow-auto p-2 font-mono text-xs" tabindex="0" role="region" aria-label="전체 로그">
				{#each shownLines as l (l.n)}
					<div id="cv-{l.n}" class="flex gap-2 border-l-4 pl-1 {exColor(l.ex)} {selLine === l.n ? 'bg-warning/25' : ''} {l.key ? 'font-semibold' : ''} {l.kind === 'error' ? 'text-error' : l.kind === 'body' ? 'text-base-content/60' : ''}">
						<span class="text-base-content/70 w-10 shrink-0 text-right tabular-nums select-none">{l.n}</span>
						<span class="text-base-content/70 w-8 shrink-0 tabular-nums select-none">{l.ex !== undefined ? `#${l.ex + 1}` : ''}</span>
						<span class="min-w-0 break-all whitespace-pre-wrap">{mk(l.text)}</span>
					</div>
				{/each}
			</div>
		</div>
	</section>
{/if}
