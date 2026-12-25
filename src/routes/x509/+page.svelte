<script lang="ts">
	import { onHandoff, onFileHandoff } from '#lib/handoff.js';
	import { onMount } from 'svelte';
	import { asyncResult } from '#lib/async-result.svelte.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import Asn1Tree from '#lib/Asn1Tree.svelte';
	import { parseAll } from '#lib/asn1.js';
	import {
		parseInputText,
		parseInputFile,
		analyzeChain,
		verifySignature,
		matchHost,
		nameToString,
		nameAttr,
		sanNames,
		isCA,
		isSelfIssued,
		toPem,
		type Certificate,
		type Csr,
		type Extension,
		type Input,
		type ChainLink
	} from '#lib/x509.js';
	import { saveFile } from '#lib/download.js';
	import { keyName, type TextDump } from '#lib/x509text.js';

	let text = $state('');
	let fileInput = $state.raw<Input | null>(null);
	let fileName = $state('');
	let host = $state('');
	let now = $state(Date.now());

	let input = $derived<Input>(fileInput ?? parseInputText(text));
	let certs = $derived(input.items.flatMap((i) => (i.kind === 'certificate' ? [i.cert] : [])));
	let csrs = $derived(input.items.flatMap((i) => (i.kind === 'csr' ? [i.csr] : [])));
	let errors = $derived(input.items.flatMap((i) => (i.kind === 'error' ? [i.error] : [])));
	let chain = $derived(certs.length ? analyzeChain(certs) : null);
	let leaf = $derived(chain ? certs[chain.order[0]] : null);
	let hostResult = $derived(leaf && host.trim() ? matchHost(leaf, host) : null);
	// 함께 넣은 개인 키: 어느 인증서와 짝인지 (keymatch.ts → keystore.ts, 키가 있을 때만 불러온다). 암호 걸린 키는 비밀번호 입력이 멈춘 뒤
	let keyPw = $state('');
	const keyReq = $derived(input.keys?.length ? { keys: input.keys, certs, csrs, pw: keyPw } : null);
	const keyMatch = asyncResult(
		() => keyReq,
		async (r) => (await import('#lib/keymatch.js')).matchKeys(r.keys, r.certs, r.pw, r.csrs),
		(r) => (r.pw ? 300 : 0)
	);
	const keyResults = $derived(keyMatch.current?.value ?? null);
	const keyNeedsPw = $derived(!!input.keys?.some((k) => k.label === 'ENCRYPTED PRIVATE KEY'));
	const certName = (c: Certificate | Csr) => nameAttr(c.subject, 'CN')[0] ?? nameToString(c.subject);

	onFileHandoff('x509', (h) => onFiles([h.file]));
	async function onFiles(files: File[]) {
		const f = files[0];
		if (!f) return;
		fileName = f.name;
		fileInput = parseInputFile(new Uint8Array(await f.arrayBuffer()), f.name);
		text = '';
	}
	$effect(() => {
		// 텍스트를 고치면 파일 입력은 버린다
		if (text) {
			fileInput = null;
			fileName = '';
		}
	});

	const DAY = 86_400_000;
	const fmtDate = (d: Date) => d.toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short' });

	function status(c: Certificate) {
		const left = (c.notAfter.getTime() - now) / DAY;
		if (now < c.notBefore.getTime()) return { cls: 'badge-warning', text: `아직 유효하지 않음 (${Math.ceil((c.notBefore.getTime() - now) / DAY)}일 후 시작)` };
		if (left < 0) return { cls: 'badge-error', text: `만료됨 (${Math.floor(-left)}일 지남)` };
		if (left < 30) return { cls: 'badge-warning', text: `${Math.floor(left)}일 남음` };
		return { cls: 'badge-success', text: `${Math.floor(left)}일 남음` };
	}

	function role(c: Certificate, link?: ChainLink) {
		if (link?.selfSigned || (isSelfIssued(c) && isCA(c))) return { text: '루트 CA', cls: 'badge-neutral' };
		if (isCA(c)) return { text: '중간 CA', cls: 'badge-info' };
		if (isSelfIssued(c)) return { text: '자체 서명', cls: 'badge-warning' };
		return { text: '말단 (서버·사용자)', cls: 'badge-primary' };
	}

	/** 약한 설정 경고 */
	function warnings(c: Certificate | Csr): string[] {
		const w: string[] = [];
		const pk = c.publicKey;
		if (/RSA/.test(pk.algorithm) && pk.bits && pk.bits < 2048) w.push(`RSA ${pk.bits}비트 키는 약합니다 — 2048비트 이상을 쓰세요`);
		if (/^(sha1|md5)|SHA1$/i.test(c.sigAlg.name)) w.push(`${c.sigAlg.name} 서명은 더 이상 안전하지 않아 브라우저가 거부합니다`);
		if (c.kind === 'certificate') {
			const days = (c.notAfter.getTime() - c.notBefore.getTime()) / DAY;
			const tlsLeaf = !isCA(c) && sanNames(c).some((n) => n.type === 'DNS');
			if (tlsLeaf && days > 398 && c.notBefore.getTime() > Date.UTC(2020, 8, 1)) w.push(`유효기간이 ${Math.round(days)}일입니다 — 공개 TLS 인증서는 398일을 넘으면 브라우저가 거부합니다`);
			if (tlsLeaf && !sanNames(c).length) w.push('SAN이 없습니다 — 브라우저는 CN만으로는 도메인을 인정하지 않습니다');
		}
		return w;
	}

	/** 텍스트 출력의 기간·약한 설정 (status·warnings 와 같은 기준, 글에 있는 것만) */
	function textStatus(d: TextDump) {
		if (!d.notBefore || !d.notAfter) return null;
		return status({ notBefore: d.notBefore, notAfter: d.notAfter } as Certificate);
	}
	function textWarnings(d: TextDump): string[] {
		const w: string[] = [];
		if (d.keyAlg === 'rsaEncryption' && d.keyBits && d.keyBits < 2048) w.push(`RSA ${d.keyBits}비트 키는 약합니다 — 2048비트 이상을 쓰세요`);
		if (d.sigAlg && /^(sha1|md5)/i.test(d.sigAlg)) w.push(`${d.sigAlg} 서명은 더 이상 안전하지 않아 브라우저가 거부합니다`);
		if (d.kind === 'certificate' && d.notBefore && d.notAfter && d.ca !== true && d.sans.some((n) => n.type === 'DNS')) {
			const days = (d.notAfter.getTime() - d.notBefore.getTime()) / DAY;
			if (days > 398 && d.notBefore.getTime() > Date.UTC(2020, 8, 1)) w.push(`유효기간이 ${Math.round(days)}일입니다 — 공개 TLS 인증서는 398일을 넘으면 브라우저가 거부합니다`);
		}
		return w;
	}

	const fileBase = (c: Certificate | Csr) => (nameAttr(c.subject, 'CN')[0] ?? 'certificate').replace(/[^\w.-]+/g, '_').replace(/^\*/, 'wildcard');

	let asn1Open = $state<Record<number, boolean>>({});
	let expanded = $state<Record<number, boolean>>({});
	const isOpen = (i: number) => expanded[i] ?? i === (chain?.order[0] ?? 0);
	// 다른 인증서를 넣으면 펼침 상태를 처음으로
	$effect(() => {
		void input;
		expanded = {};
		asn1Open = {};
	});

	const SHOWCERTS = 'openssl s_client -connect example.com:443 -servername example.com -showcerts </dev/null';

	onMount(() => {
		const id = setInterval(() => (now = Date.now()), 60_000);
		return () => clearInterval(id);
	});

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('x509', (h) => {
		text = h.text;
	});
</script>

{#snippet extValue(e: Extension)}
	{const v = $derived(e.parsed)}
	{#if v.kind === 'san'}
		<div class="flex flex-wrap gap-1">{#each v.names as n, i (i)}<span class="badge badge-ghost badge-sm h-auto font-mono break-all"><span class="text-base-content/70 mr-1">{n.type}</span>{n.value}</span>{/each}</div>
	{:else if v.kind === 'keyUsage'}
		{v.usages.join(', ') || '없음'}
	{:else if v.kind === 'eku'}
		{v.usages.map((u) => u.name).join(', ')}
	{:else if v.kind === 'basic'}
		{v.ca ? 'CA (인증서 발급 가능)' : 'CA 아님'}{v.pathLen !== null ? ` · 하위 CA 단계 최대 ${v.pathLen}` : ''}
	{:else if v.kind === 'keyId'}
		<span class="font-mono break-all">{v.id}</span>{#if v.serial}<span class="text-base-content/70"> · 발급자 일련번호 {v.serial}</span>{/if}
	{:else if v.kind === 'uris'}
		{#each v.items as u, i (i)}<div><span class="text-base-content/70">{u.label}</span> <span class="font-mono break-all">{u.uri}</span></div>{/each}
	{:else if v.kind === 'policies'}
		{#each v.items as p, i (i)}<div><span class="font-mono">{p.oid}</span>{#if p.name} <span class="badge badge-ghost badge-sm">{p.name}</span>{/if}{#each p.cps as c (c)}{' '}<span class="text-base-content/70 break-all">{c}</span>{/each}{#each p.notices as t, j (j)}<div class="text-base-content/70 text-sm break-all">안내문: {t}</div>{/each}</div>{/each}
	{:else if v.kind === 'sct'}
		{v.scts.length}개 CT 로그에 기록됨
		<div class="text-base-content/70 text-xs">{v.scts.map((s) => fmtDate(s.time)).join(' · ')}</div>
	{:else if v.kind === 'nameConstraints'}
		{#if v.permitted.length}<div>허용: {v.permitted.map((n) => `${n.type}:${n.value}`).join(', ')}</div>{/if}
		{#if v.excluded.length}<div>제외: {v.excluded.map((n) => `${n.type}:${n.value}`).join(', ')}</div>{/if}
	{:else if v.kind === 'flag'}
		{v.text}
	{:else}
		<span class="text-base-content/70 font-mono text-xs break-all">{[...e.value.subarray(0, 48)].map((x) => x.toString(16).padStart(2, '0')).join('')}{e.value.length > 48 ? '…' : ''}</span>
	{/if}
{/snippet}

{#snippet keyRow(c: Certificate | Csr)}
	{const pk = $derived(c.publicKey)}
	<span class="font-medium">{pk.algorithm}</span>{pk.bits ? ` ${pk.bits}비트` : ''}{pk.curve && pk.algorithm === 'EC' ? ` (${pk.curve})` : ''}{pk.exponent ? ` · e=${pk.exponent}` : ''}
{/snippet}

<h1 class="page-title">X.509 인증서 디코더</h1>
<p class="page-lead">PEM·DER 인증서, 체인, CSR, PKCS#7(.p7b)을 풀어 봅니다. 서명·체인 순서·도메인 일치를 브라우저 안에서 검사하고, 인증서는 외부로 보내지 않습니다.</p>

<section class="panel">
	<div class="card-body gap-3">
		<textarea id="x509-input" class="textarea h-40 w-full font-mono text-xs" bind:value={text} placeholder={'-----BEGIN CERTIFICATE-----\nMIIF...\n-----END CERTIFICATE-----\n\n여러 개(체인)를 한꺼번에 붙여넣어도 됩니다. openssl x509 -text 출력도 읽습니다'} spellcheck="false"></textarea>
		<DropZone onfiles={onFiles} accept=".pem,.crt,.cer,.der,.p7b,.p7c,.csr,.req,.txt,.key,.p12,.pfx" label="또는 파일을 끌어다 놓기 (.pem .crt .cer .der .p7b .csr)" />
		{#if fileName}<p class="text-base-content/70 text-xs">파일: {fileName}</p>{/if}
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">사이트 인증서를 가져오려면</summary>
			<p class="mt-1">브라우저는 다른 사이트의 TLS 인증서를 직접 읽을 수 없습니다. 터미널에서 아래 명령의 출력을 통째로 붙여넣으세요 (PEM만 골라 읽습니다).</p>
			<div class="mt-1 flex items-center gap-2"><code class="bg-base-200 rounded px-2 py-1 break-all">{SHOWCERTS}</code><CopyButton text={SHOWCERTS} /></div>
		</details>
		{#each input.notices as n (n)}<div role="alert" class="alert alert-warning alert-soft text-sm notice">{n}</div>{/each}
		{#each errors as e (e)}<div role="alert" class="alert alert-error alert-soft text-sm parse-error">{e}</div>{/each}
		{#if input.keys?.length}
			<div class="bg-base-200 rounded-box flex flex-col gap-2 p-3 text-sm" id="x509-keymatch">
				<div class="font-semibold">개인 키와 인증서 짝 <span class="text-base-content/70 font-normal">(키 내용은 보이지 않고 공개 부분만 비교, 이 브라우저 안에서만)</span></div>
				{#if keyNeedsPw}
					<label class="flex max-w-md items-center gap-2">
						<span class="whitespace-nowrap">키 비밀번호</span>
						<input type="password" class="input input-sm min-w-0 flex-1" bind:value={keyPw} id="x509-key-pw" autocomplete="off" />
					</label>
				{/if}
				{#each keyResults ?? [] as k, i (i)}
					{#if k.error}
						<p class={k.needPassword && !keyPw ? 'text-base-content/70' : 'text-error'} role={k.needPassword && !keyPw ? undefined : 'alert'}>{k.label}: {k.error}</p>
					{:else if k.matches.length || k.csrMatches.length}
						{#if k.matches.length}<p class="text-success keymatch-ok">✓ {k.label} 는 {k.matches.map((n) => `#${n + 1} ${certName(certs[n])}`).join(', ')} 인증서와 짝이 맞습니다</p>{/if}
						{#if k.csrMatches.length}<p class="text-success keymatch-csr">✓ {k.label} 로 만든 CSR: {k.csrMatches.map((n) => certName(csrs[n])).join(', ')}</p>{/if}
						{#if certs.length && !k.matches.length}<p class="text-error keymatch-bad" role="alert">✗ {k.label} 는 넣은 인증서와 짝이 맞지 않습니다 (CSR 과는 맞음): 이 CSR 로 받은 인증서가 아닙니다.</p>{/if}
					{:else if certs.length || csrs.length}
						<p class="text-error keymatch-bad" role="alert">
							✗ {k.label} 는 넣은 {certs.length ? '인증서' : 'CSR'} 어느 것과도 짝이 맞지 않습니다{k.unknown.length ? ` (판단 못 한 인증서 ${k.unknown.length}개)` : ''}. nginx 는 <code>key values mismatch</code>, Tomcat·Spring Boot 는 시작하지 못합니다: 다른 CSR 로 받은 인증서이거나 키를 다시 만든 경우입니다.
						</p>
					{:else}
						<p class="text-base-content/70">{k.label}: 짝을 볼 인증서가 없습니다. 인증서(-----BEGIN CERTIFICATE-----)나 CSR 도 함께 넣으세요.</p>
					{/if}
				{/each}
			</div>
		{/if}
	</div>
</section>

{#each input.textDumps ?? [] as d, i (i)}
	{const st = $derived(textStatus(d))}
	<section class="panel text-dump">
		<div class="card-body gap-2 p-4 text-sm">
			<div class="flex flex-wrap items-center gap-2">
				<h2 class="font-semibold">{d.kind === 'csr' ? 'CSR' : '인증서'} (텍스트 출력{(input.textDumps?.length ?? 0) > 1 ? ` #${i + 1}` : ''})</h2>
				{#if st}<span class="badge badge-sm {st.cls} text-status">{st.text}</span>{/if}
				{#if d.ca === true}<span class="badge badge-sm badge-info">CA{d.pathLen !== null ? ` (pathlen ${d.pathLen})` : ''}</span>{/if}
			</div>
			<dl class="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
				<dt class="text-base-content/70">주체</dt><dd class="font-mono break-all text-subject">{d.subject || '(없음)'}</dd>
				{#if d.issuer !== null}<dt class="text-base-content/70">발급자</dt><dd class="font-mono break-all">{d.issuer}{d.issuer === d.subject ? ' (자체 발급)' : ''}</dd>{/if}
				{#if d.notBefore}<dt class="text-base-content/70">유효 기간</dt><dd>{fmtDate(d.notBefore)} ~ {d.notAfter ? fmtDate(d.notAfter) : '?'}</dd>{/if}
				{#if d.serial}<dt class="text-base-content/70">일련번호</dt><dd class="font-mono break-all">{d.serial}</dd>{/if}
				<dt class="text-base-content/70">공개 키</dt><dd>{keyName(d.keyAlg) ?? '?'}{d.keyBits ? ` ${d.keyBits}비트` : ''}{d.curve ? ` (${d.curve})` : ''}</dd>
				{#if d.sigAlg}<dt class="text-base-content/70">서명 알고리즘</dt><dd class="font-mono">{d.sigAlg}</dd>{/if}
				{#if d.sans.length}<dt class="text-base-content/70">SAN</dt><dd class="font-mono break-all text-sans">{d.sans.map((n) => `${n.type}:${n.value}`).join(', ')}</dd>{/if}
				{#if d.keyUsage.length}<dt class="text-base-content/70">키 용도</dt><dd>{d.keyUsage.join(', ')}</dd>{/if}
				{#if d.extKeyUsage.length}<dt class="text-base-content/70">확장 키 용도</dt><dd>{d.extKeyUsage.join(', ')}</dd>{/if}
			</dl>
			{#each textWarnings(d) as w (w)}<p class="text-warning">⚠ {w}</p>{/each}
			{#if d.extensions.length}
				<details>
					<summary class="text-base-content/70 cursor-pointer text-xs">확장 {d.extensions.length}개 (글 그대로)</summary>
					<ul class="mt-1 space-y-1 text-xs">
						{#each d.extensions as e, k (k)}<li><span class="font-semibold">{e.name}</span>{#if e.critical} <span class="badge badge-xs badge-warning">critical</span>{/if}<pre class="font-mono break-all whitespace-pre-wrap">{e.value}</pre></li>{/each}
					</ul>
				</details>
			{/if}
		</div>
	</section>
{/each}

{#if chain && certs.length}
	<section class="panel" id="chain">
		<div class="card-body gap-3 p-4">
			<div class="flex flex-wrap items-center gap-3">
				<h2 class="text-sm font-semibold">{certs.length > 1 ? `인증서 체인 (${certs.length}개)` : '인증서'}</h2>
				<label class="input input-sm ml-auto w-72">
					<span class="label">도메인 확인</span>
					<input id="host" bind:value={host} placeholder="www.example.com" spellcheck="false" />
				</label>
			</div>
			{#if hostResult}
				<p class="text-sm {hostResult.ok ? 'text-success' : 'text-error'}" id="host-result">
					{hostResult.ok ? `✓ ${host.trim()}은(는) 이 인증서로 보호됩니다 (${hostResult.by})` : `✗ ${host.trim()}은(는) 이 인증서의 SAN에 없습니다 — 브라우저가 경고를 띄웁니다`}
				</p>
			{/if}
			{#if certs.length > 1 && !chain.ordered}
				<p class="text-warning text-sm" id="order-warning">⚠ 입력 순서가 말단 → 중간 → 루트가 아닙니다. 서버에 설정할 때는 아래 순서로 넣으세요.</p>
			{/if}
			<ol class="space-y-1" id="chain-list">
				{#each chain.order as idx, pos (idx)}
					{const c = $derived(certs[idx])}
					{const link = $derived(chain.links[idx])}
					{const r = $derived(role(c, link))}
					{const st = $derived(status(c))}
					<li class="flex flex-wrap items-center gap-2 text-sm" style="padding-left: {pos * 16}px" data-chain-pos={pos}>
						{#if pos > 0}<span class="text-base-content/60" aria-hidden="true">└</span>{/if}
						<span class="badge badge-sm {r.cls}">{r.text}</span>
						<button class="link font-medium" onclick={() => (expanded[idx] = true)}>{nameAttr(c.subject, 'CN')[0] ?? nameToString(c.subject)}</button>
						<span class="badge badge-sm badge-soft {st.cls}">{st.text}</span>
						{#if link.issuerIndex === null}
							<span class="text-base-content/70 text-xs chain-sig">{isSelfIssued(c) ? '' : '발급자 인증서가 입력에 없음'}{!isSelfIssued(c) && isCA(c) ? ' (루트는 보통 서버가 보내지 않습니다)' : ''}</span>
						{:else if link.verify?.ok === true}
							<span class="text-success text-xs chain-sig">✓ {link.issuerIndex === idx ? '자체 서명 확인' : `서명 확인 (발급: #${link.issuerIndex + 1})`}</span>
						{:else if link.verify?.ok === false}
							<span class="text-error text-xs chain-sig">✗ 서명이 맞지 않습니다{link.verify.reason ? ` (${link.verify.reason})` : ''}</span>
						{:else}
							<span class="text-base-content/70 text-xs chain-sig">서명 검증 생략: {link.verify?.reason}</span>
						{/if}
					</li>
				{/each}
			</ol>
		</div>
	</section>

	{#each chain.order as idx (idx)}
		{const c = $derived(certs[idx])}
		{const link = $derived(chain.links[idx])}
		{const r = $derived(role(c, link))}
		{const st = $derived(status(c))}
		{const ws = $derived(warnings(c))}
		<section class="panel cert-card" data-index={idx}>
			<div class="card-body gap-3 p-4">
				<button class="flex flex-wrap items-center gap-2 text-left" onclick={() => (expanded[idx] = !isOpen(idx))}>
					<span class="text-base-content/60" aria-hidden="true">{isOpen(idx) ? '▾' : '▸'}</span>
					<span class="badge badge-ghost badge-sm">#{idx + 1}</span>
					<span class="badge badge-sm {r.cls}">{r.text}</span>
					<span class="font-semibold break-all">{nameAttr(c.subject, 'CN')[0] ?? nameToString(c.subject)}</span>
					<span class="badge badge-sm badge-soft {st.cls}">{st.text}</span>
				</button>
				{#if isOpen(idx)}
					{#each ws as w (w)}<p class="text-warning text-sm cert-warning">⚠ {w}</p>{/each}
					<div class="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-1.5 text-sm">
						<span class="text-base-content/70">주체</span><span class="break-all" data-k="subject">{nameToString(c.subject)}</span>
						<span class="text-base-content/70">발급자</span><span class="break-all" data-k="issuer">{nameToString(c.issuer)}</span>
						<span class="text-base-content/70">유효기간</span>
						<span>{fmtDate(c.notBefore)} ~ {fmtDate(c.notAfter)} <span class="text-base-content/70">({Math.round((c.notAfter.getTime() - c.notBefore.getTime()) / DAY)}일)</span></span>
						<span class="text-base-content/70">공개 키</span><span data-k="key">{@render keyRow(c)}</span>
						<span class="text-base-content/70">서명 알고리즘</span><span data-k="sigalg">{c.sigAlg.name}</span>
						<span class="text-base-content/70">일련번호</span>
						<span class="font-mono text-xs break-all">{c.serial} <span class="text-base-content/70">(10진수 {c.serialDec})</span></span>
						<span class="text-base-content/70">버전</span><span>v{c.version}</span>
						<span class="text-base-content/70">SHA-256 지문</span>
						<span class="flex items-start gap-2"><span class="font-mono text-xs break-all" data-k="sha256">{c.fingerprints.sha256}</span><CopyButton text={c.fingerprints.sha256} /></span>
						<span class="text-base-content/70">SHA-1 지문</span>
						<span class="flex items-start gap-2"><span class="font-mono text-xs break-all">{c.fingerprints.sha1}</span><CopyButton text={c.fingerprints.sha1} /></span>
						<span class="text-base-content/70">공개 키 핀</span>
						<span class="flex items-start gap-2"><span class="font-mono text-xs break-all" data-k="pin">sha256/{c.spkiSha256}</span><CopyButton text={'sha256/' + c.spkiSha256} /><span class="text-base-content/70 text-xs">OkHttp CertificatePinner · Android 네트워크 보안 설정</span></span>
					</div>
					{#if c.extensions.length}
						<div>
							<h3 class="text-base-content/70 mb-1 text-xs font-semibold">확장 ({c.extensions.length})</h3>
							<table class="table table-xs">
								<tbody>
									{#each c.extensions as e, i (i)}
										<tr data-ext={e.oid}>
											<td class="w-48 align-top">{e.name}{#if e.critical}<span class="badge badge-warning badge-xs ml-1">critical</span>{/if}</td>
											<td class="text-sm">{@render extValue(e)}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{/if}
					<div class="flex flex-wrap gap-2">
						<CopyButton text={toPem(c.der)} label="PEM 복사" />
						<button class="btn btn-xs btn-ghost border-base-300" onclick={() => saveFile(toPem(c.der), fileBase(c) + '.crt', 'application/x-pem-file')}>PEM 저장 (.crt)</button>
						<button class="btn btn-xs btn-ghost border-base-300" onclick={() => saveFile(c.der.slice(), fileBase(c) + '.der', 'application/pkix-cert')}>DER 저장</button>
						<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (asn1Open[idx] = !asn1Open[idx])}>ASN.1 구조 {asn1Open[idx] ? '닫기' : '보기'}</button>
					</div>
					{#if asn1Open[idx]}
						<div class="bg-base-200/50 rounded-box max-h-[32rem] overflow-auto p-2 asn1-tree"><Asn1Tree node={parseAll(c.der)} /></div>
					{/if}
				{/if}
			</div>
		</section>
	{/each}

	{#if certs.length > 1}
		<section class="panel">
			<div class="card-body flex-row flex-wrap items-center gap-2 p-4">
				<span class="text-sm">체인 전체</span>
				<CopyButton text={chain.order.map((i) => toPem(certs[i].der)).join('')} label="순서대로 PEM 복사" />
				<button class="btn btn-xs btn-ghost border-base-300" onclick={() => saveFile(chain!.order.map((i) => toPem(certs[i].der)).join(''), 'fullchain.pem', 'application/x-pem-file')}>fullchain.pem 저장</button>
				<span class="text-base-content/70 text-xs">말단 → 중간 → 루트 순서. nginx ssl_certificate, Apache SSLCertificateFile에 그대로 쓸 수 있습니다.</span>
			</div>
		</section>
	{/if}
{/if}

{#each csrs as c, i (i)}
	{const v = $derived(verifySignature(c, c.publicKey))}
	{const ws = $derived(warnings(c))}
	<section class="panel csr-card">
		<div class="card-body gap-3 p-4">
			<div class="flex flex-wrap items-center gap-2">
				<span class="badge badge-secondary badge-sm">CSR (인증서 서명 요청)</span>
				<span class="font-semibold">{nameAttr(c.subject, 'CN')[0] ?? nameToString(c.subject)}</span>
				{#if v.ok === true}<span class="text-success text-xs csr-sig">✓ 자체 서명 확인 (요청자가 개인 키를 가지고 있음)</span>
				{:else if v.ok === false}<span class="text-error text-xs csr-sig">✗ 서명이 맞지 않습니다</span>
				{:else}<span class="text-base-content/70 text-xs csr-sig">{v.reason}</span>{/if}
			</div>
			{#each ws as w (w)}<p class="text-warning text-sm">⚠ {w}</p>{/each}
			<div class="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-1.5 text-sm">
				<span class="text-base-content/70">주체</span><span class="break-all">{nameToString(c.subject)}</span>
				<span class="text-base-content/70">공개 키</span><span>{@render keyRow(c)}</span>
				<span class="text-base-content/70">서명 알고리즘</span><span>{c.sigAlg.name}</span>
				<span class="text-base-content/70">공개 키 핀</span><span class="font-mono text-xs break-all">sha256/{c.spkiSha256}</span>
				{#each c.attributes as a (a.oid)}<span class="text-base-content/70">{a.name}</span><span class="break-all">{a.name === 'challengePassword' ? '(설정됨)' : a.value}</span>{/each}
			</div>
			{#if c.extensions.length}
				<table class="table table-xs">
					<tbody>
						{#each c.extensions as e, j (j)}<tr><td class="w-48 align-top">{e.name}{#if e.critical}<span class="badge badge-warning badge-xs ml-1">critical</span>{/if}</td><td class="text-sm">{@render extValue(e)}</td></tr>{/each}
					</tbody>
				</table>
			{:else}
				<p class="text-base-content/70 text-sm">요청한 확장이 없습니다 (SAN이 없으면 대부분의 CA가 CN을 SAN으로 넣어 줍니다).</p>
			{/if}
		</div>
	</section>
{/each}
