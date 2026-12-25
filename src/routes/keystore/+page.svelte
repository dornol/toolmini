<script lang="ts">
	import { WRONG_KEY_PW } from '#lib/key-messages.js';
	import { onHandoff, onFileHandoff } from '#lib/handoff.js';
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import * as K from '#lib/keystore.js';
	import type { Entry, KeyEntry, SecretEntry, SaveFormat } from '#lib/keystore.js';
	import { parseCertificate, nameToString, sanNames, type Certificate } from '#lib/x509.js';
	import Download from '@lucide/svelte/icons/download';
	import X from '@lucide/svelte/icons/x';
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import { saveFile as download } from '#lib/download.js';
	import { parseKeytoolText, keytoolNotices, type KtCert } from '#lib/keytooltext.js';

	const MAX_FILE = 10 * 1024 * 1024;

	// ── 상태 ──
	let entries = $state<Entry[]>([]);
	let source = $state<{ name: string; format: string; integrity: K.Keystore['integrity']; details: string[]; notes: string[] } | null>(null);
	let fileBytes = $state<Uint8Array | null>(null);
	let fileName = $state('');
	let openPassword = $state('');
	let showOpenPw = $state(false);
	let merge = $state(false);
	let openError = $state('');
	let busy = $state(false);

	// 인증서 해석은 비싸니 바이트 배열마다 한 번만
	const certCache = new WeakMap<Uint8Array, Certificate | Error>();
	function cert(der: Uint8Array): Certificate | Error {
		let c = certCache.get(der);
		if (!c) {
			try {
				c = parseCertificate(der);
			} catch (e) {
				c = e as Error;
			}
			certCache.set(der, c);
		}
		return c;
	}
	const cn = (c: Certificate) => c.subject.find((r) => r.name === 'CN')?.value ?? nameToString(c.subject);
	const daysLeft = (c: Certificate) => Math.floor((c.notAfter.getTime() - Date.now()) / 86400000);
	const fmtDate = (d: Date) => d.toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' });

	const FORMAT_LABEL: Record<string, string> = { jks: 'JKS', jceks: 'JCEKS', pkcs12: 'PKCS12' };

	onFileHandoff('keystore', (h) => onFiles([h.file]));
	async function onFiles(files: File[]) {
		const f = files[0];
		openError = '';
		if (f.size > MAX_FILE) {
			openError = '10MB 보다 큰 파일은 키스토어가 아닐 가능성이 큽니다';
			return;
		}
		fileBytes = new Uint8Array(await f.arrayBuffer());
		fileName = f.name;
		if (K.detectFormat(fileBytes) === 'pem') {
			pemText = new TextDecoder().decode(fileBytes);
			addTab = 'pem';
			fileBytes = null;
			openError = 'PEM 파일이라 아래 "PEM 에서 추가" 칸에 넣었습니다.';
			return;
		}
		openFile();
	}

	function openFile() {
		if (!fileBytes) return;
		openError = '';
		busy = true;
		// 반복 횟수가 큰 PKCS12 는 잠깐 걸린다: 화면을 먼저 그리고 연다
		setTimeout(() => {
			try {
				const ks = K.load(fileBytes!, openPassword);
				const add = ks.entries;
				if (merge && entries.length) {
					const taken = new Set(entries.map((e) => e.alias.toLowerCase()));
					for (const e of add) {
						let a = e.alias;
						for (let k = 2; taken.has(a.toLowerCase()); k++) a = `${e.alias}-${k}`;
						e.alias = a;
						taken.add(a.toLowerCase());
					}
					entries.push(...add);
				} else entries = add;
				source = { name: fileName, format: FORMAT_LABEL[ks.format], integrity: ks.integrity, details: ks.details, notes: ks.notes };
				if (!merge) saveFormat = ks.format === 'jks' ? 'jks' : 'pkcs12';
				if (!merge && openPassword && !savePassword) savePassword = openPassword;
				saveName = saveName || fileName.replace(/\.[^.]+$/, '');
			} catch (e) {
				openError = (e as Error).message;
			} finally {
				busy = false;
			}
		}, 10);
	}

	// ── 항목 ──
	let keyPasswords = $state<Record<number, string>>({});
	let unsealError = $state<Record<number, string>>({});
	let revealed = $state<Record<number, boolean>>({});

	function unseal(i: number) {
		const e = entries[i] as KeyEntry | SecretEntry;
		const ok = K.tryUnseal(e, keyPasswords[i] ?? '');
		unsealError[i] = ok ? '' : WRONG_KEY_PW;
		entries[i] = { ...e };
	}
	function remove(i: number) {
		entries.splice(i, 1);
		keyPasswords = {};
		unsealError = {};
		revealed = {};
	}
	const isPbe = (alg: string) => /^PBE/i.test(alg);
	function secretText(e: SecretEntry): string {
		if (!e.key) return '';
		// keytool -importpass 로 넣은 비밀번호는 문자열로
		if (isPbe(e.algorithm)) return new TextDecoder().decode(e.key);
		return [...e.key].map((b) => b.toString(16).padStart(2, '0')).join('');
	}
	const chainPem = (chain: Uint8Array[]) => chain.map((c) => K.pem(c, 'CERTIFICATE')).join('');

	// ── 추가 ──
	type AddTab = 'pem' | 'self';
	let addTab = $state<AddTab>('self');
	let pemText = $state('');
	let pemPassword = $state('');
	let pemAlias = $state('');
	let pemError = $state('');
	let pemOk = $state('');

	async function onPemFiles(files: File[]) {
		const parts: string[] = [];
		for (const f of files) {
			const b = new Uint8Array(await f.arrayBuffer());
			const head = new TextDecoder().decode(b.subarray(0, 200));
			if (head.includes('-----BEGIN')) parts.push(new TextDecoder().decode(b));
			else if (b[0] === 0x30) parts.push(K.pem(b, /\.(key|p8|pk8)$/i.test(f.name) ? 'PRIVATE KEY' : 'CERTIFICATE'));
			else {
				pemError = `${f.name}: PEM·DER 이 아닙니다`;
				return;
			}
		}
		pemText = (pemText.trim() ? pemText.trim() + '\n' : '') + parts.join('\n');
	}

	function addPem() {
		pemError = pemOk = '';
		try {
			const blocks = K.pemBlocks(pemText);
			if (!blocks.length) throw new K.KeystoreError('-----BEGIN ...----- 블록을 찾지 못했습니다');
			const keyBlocks = blocks.filter((b) => b.label.includes('PRIVATE KEY'));
			const certBlocks = blocks.filter((b) => b.label === 'CERTIFICATE' || b.label === 'TRUSTED CERTIFICATE');
			const other = blocks.filter((b) => !keyBlocks.includes(b) && !certBlocks.includes(b));
			if (keyBlocks.length > 1) throw new K.KeystoreError('개인키는 한 번에 하나만 넣으세요');
			const taken = new Set(entries.map((e) => e.alias.toLowerCase()));
			const uniq = (base: string) => {
				let a = base.toLowerCase().replace(/[^\w.@-]+/g, '-').replace(/^-+|-+$/g, '') || 'entry';
				const b = a;
				for (let k = 2; taken.has(a); k++) a = `${b}-${k}`;
				taken.add(a);
				return a;
			};
			if (keyBlocks.length) {
				const key = K.toPkcs8(keyBlocks[0], pemPassword);
				if (!certBlocks.length) throw new K.KeystoreError('개인키에 맞는 인증서도 함께 넣으세요 (키스토어의 개인키 항목은 인증서 사슬이 필요합니다)');
				const chain = K.orderChain(certBlocks.map((b) => b.der), key);
				const leaf = cert(chain[0]);
				if (!(leaf instanceof Error) && K.keyMatchesCert(key, leaf) === false) throw new K.KeystoreError('개인키와 짝이 맞는 인증서가 없습니다');
				const alias = pemAlias.trim() ? uniq(pemAlias) : uniq(leaf instanceof Error ? 'key' : cn(leaf));
				entries.push({ kind: 'key', alias, key, chain });
				pemOk = `개인키 항목 "${alias}" 를 추가했습니다 (인증서 ${chain.length}개)`;
			} else {
				const added: string[] = [];
				for (const b of certBlocks) {
					const c = cert(b.der);
					if (c instanceof Error) throw new K.KeystoreError('인증서를 읽지 못했습니다: ' + c.message);
					const alias = certBlocks.length === 1 && pemAlias.trim() ? uniq(pemAlias) : uniq(cn(c));
					entries.push({ kind: 'cert', alias, cert: b.der });
					added.push(alias);
				}
				pemOk = `신뢰 인증서 ${added.length}개를 추가했습니다: ${added.join(', ')}`;
			}
			if (other.length) pemOk += ` · 건너뜀: ${[...new Set(other.map((b) => b.label))].join(', ')}`;
			pemText = '';
			pemPassword = '';
			pemAlias = '';
		} catch (e) {
			pemError = (e as Error).message;
		}
	}

	let ss = $state({ cn: 'localhost', san: 'localhost, 127.0.0.1, ::1', org: '', unit: '', country: '', days: 365, alg: 'RSA-2048' as K.SelfSignedOptions['alg'], alias: 'server' });
	// RSA 키 생성은 WebCrypto 가 있어야 한다 (http 에서는 없음)
	let rsaOk = $state(true);
	onMount(() => {
		rsaOk = typeof crypto !== 'undefined' && !!crypto.subtle;
		if (!rsaOk) ss.alg = 'EC-P256';
	});
	let ssError = $state('');
	let ssOk = $state('');
	async function addSelfSigned() {
		ssError = ssOk = '';
		try {
			const alias = ss.alias.trim();
			if (!alias) throw new K.KeystoreError('별칭을 넣으세요');
			if (entries.some((e) => e.alias.toLowerCase() === alias.toLowerCase())) throw new K.KeystoreError(`별칭 "${alias}" 가 이미 있습니다`);
			const bad = ss.san.split(/[\s,]+/).filter((s) => s && !K.ipBytes(s) && !/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(s));
			if (bad.length) throw new K.KeystoreError(`SAN 에 넣을 수 없는 값: ${bad.join(', ')}`);
			busy = true;
			const { key, cert: c } = await K.selfSigned({ cn: ss.cn, org: ss.org, unit: ss.unit, country: ss.country, san: ss.san.split(/[\s,]+/), days: Number(ss.days), alg: ss.alg });
			entries.push({ kind: 'key', alias, key, chain: [c], date: new Date() });
			ssOk = `자체 서명 인증서 "${alias}" 를 만들었습니다`;
		} catch (e) {
			ssError = (e as Error).message;
		} finally {
			busy = false;
		}
	}

	// ── 저장 ──
	let saveFormat = $state<SaveFormat>('pkcs12');
	let savePassword = $state('');
	let showSavePw = $state(false);
	let saveName = $state('');
	let saveError = $state('');
	const ext = $derived(saveFormat === 'jks' ? 'jks' : 'p12');
	const fileOut = $derived(`${(saveName.trim() || 'keystore').replace(/[\\/:*?"<>|]+/g, '_')}.${ext}`);
	const hasKeys = $derived(entries.some((e) => e.kind === 'key'));
	const sealedCount = $derived(entries.filter((e) => e.kind !== 'cert' && !e.key).length);

	function saveFile() {
		saveError = '';
		busy = true;
		setTimeout(() => {
			try {
				const bytes = K.save($state.snapshot(entries) as Entry[], { format: saveFormat, password: saveFormat === 'pkcs12-nopass' ? '' : savePassword });
				download(bytes as BlobPart, fileOut, saveFormat === 'jks' ? 'application/x-java-keystore' : 'application/x-pkcs12');
			} catch (e) {
				saveError = (e as Error).message;
			} finally {
				busy = false;
			}
		}, 10);
	}

	const storeType = $derived(saveFormat === 'jks' ? 'JKS' : 'PKCS12');
	const firstKeyAlias = $derived(entries.find((e) => e.kind === 'key')?.alias.toLowerCase() ?? 'server');
	const springSnippet = $derived(
		hasKeys
			? `server:
  port: 8443
  ssl:
    enabled: true
    key-store: classpath:${fileOut}
    key-store-password: \${KEYSTORE_PASSWORD}
    key-store-type: ${storeType}
    key-alias: ${firstKeyAlias}`
			: `# JVM 옵션 (기본 truststore 대신 이 파일을 신뢰)
-Djavax.net.ssl.trustStore=/path/to/${fileOut}
-Djavax.net.ssl.trustStoreType=${storeType}${saveFormat === 'pkcs12-nopass' ? '' : '\n-Djavax.net.ssl.trustStorePassword=$TRUSTSTORE_PASSWORD'}`
	);
	const keytoolCmd = $derived(`keytool -list -v -keystore ${fileOut} -storetype ${storeType}`);
	const allPem = $derived(
		entries
			.map((e) => (e.kind === 'key' ? chainPem(e.chain) : e.kind === 'cert' ? K.pem(e.cert, 'CERTIFICATE') : ''))
			.filter(Boolean)
			.join('')
	);

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('keystore', (h) => {
		if (h.target === 'keytool') {
			ktText = h.text;
			requestAnimationFrame(() => document.getElementById('keytool-h')?.scrollIntoView({ block: 'start' }));
			return;
		}
		addTab = 'pem';
		pemText = h.text;
		requestAnimationFrame(() => document.getElementById('add-h')?.scrollIntoView({ block: 'start' }));
	});

	// ── keytool 출력 읽기 (파일 없이 keytool -list [-v] · -printcert 출력만) ──
	let ktText = $state('');
	const kt = $derived(ktText.trim() ? parseKeytoolText(ktText) : null);
	const ktNotices = $derived(kt ? keytoolNotices(kt) : []);
	const ktDays = (c: KtCert) => (c.notAfter ? Math.floor((c.notAfter.getTime() - Date.now()) / 86400000) : null);
	/** 가장 먼저 끝나는 인증서 (체인 속 중간 CA 까지) */
	const ktSoonest = (chain: KtCert[]) => chain.reduce<KtCert | null>((a, c) => (c.notAfter && (!a?.notAfter || c.notAfter < a.notAfter) ? c : a), null);
	function ktBadge(c: KtCert | null) {
		const d = c && ktDays(c);
		if (d === null || d === undefined) return null;
		if (c!.notBefore && c!.notBefore.getTime() > Date.now()) return { cls: 'badge-warning', text: '아직 유효하지 않음' };
		if (d < 0) return { cls: 'badge-error', text: `만료됨 (${-d}일 지남)` };
		return { cls: d < 30 ? 'badge-warning' : 'badge-success', text: `${d}일 남음` };
	}
</script>

<h1 class="page-title">키스토어 (JKS · PKCS12)</h1>
<p class="page-lead">
	Java 키스토어(.jks · .p12 · .pfx · .jceks)를 열어 항목·인증서 만료일을 보고, 별칭을 바꾸거나 항목을 지우고 PEM 인증서·개인키를 더해 PKCS12·JKS 로 다시 저장합니다. keytool 없이 자체 서명 인증서도 만듭니다. 파일과 비밀번호는 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="open-h">
	<div class="card-body gap-3">
		<h2 id="open-h" class="font-semibold">열기</h2>
		<div class="flex flex-wrap items-end gap-3">
			<label class="flex flex-col gap-1">
				<span class="text-sm">저장소 비밀번호</span>
				<div class="join">
					<input class="input input-sm join-item w-56" type={showOpenPw ? 'text' : 'password'} bind:value={openPassword} autocomplete="off" onkeydown={(e) => e.key === 'Enter' && openFile()} />
					<button class="btn btn-sm join-item" onclick={() => (showOpenPw = !showOpenPw)} aria-label={showOpenPw ? '비밀번호 숨기기' : '비밀번호 보기'} aria-pressed={showOpenPw}>
						{#if showOpenPw}<EyeOff size={16} />{:else}<Eye size={16} />{/if}
					</button>
				</div>
			</label>
			{#if fileBytes}<button class="btn btn-sm btn-primary" onclick={openFile} disabled={busy}>다시 열기</button>{/if}
			<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={merge} /> 지금 목록에 합치기</label>
		</div>
		<DropZone onfiles={onFiles} accept=".jks,.p12,.pfx,.jceks,.keystore,.ks,.truststore,.pem,.crt" label="키스토어 파일을 끌어다 놓거나 클릭해서 선택 (.jks .p12 .pfx .jceks)" />
		<p class="text-base-content/70 text-xs">비밀번호 없이 열면 인증서만 보입니다 (JKS 는 무결성 확인 없이, PKCS12 는 암호화되지 않은 부분만). 흔한 기본값은 <code>changeit</code>.</p>
		{#if openError}<div role="alert" class="alert alert-error alert-soft text-sm">{openError}</div>{/if}
		{#if source}
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<span class="font-mono">{source.name}</span>
				<span class="badge badge-neutral badge-sm">{source.format}</span>
				{#if source.integrity === 'ok'}<span class="badge badge-success badge-soft badge-sm">무결성 확인됨</span>
				{:else if source.integrity === 'unchecked'}<span class="badge badge-warning badge-soft badge-sm">비밀번호 없이 열어 무결성 확인 안 함</span>
				{:else}<span class="badge badge-ghost badge-sm">무결성 정보 없음</span>{/if}
			</div>
			<ul class="text-base-content/70 text-xs">
				{#each source.details.slice(1) as d (d)}<li>{d}</li>{/each}
			</ul>
			{#each source.notes as n (n)}<div role="note" class="alert alert-warning alert-soft py-2 text-sm">{n}</div>{/each}
		{/if}
	</div>
</section>

<section class="panel" aria-labelledby="entries-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="entries-h" class="font-semibold">항목 <span class="text-base-content/60 text-sm font-normal">{entries.length}개</span></h2>
			{#if allPem}
				<div class="ml-auto flex gap-2">
					<CopyButton text={allPem} label="인증서 PEM 모두 복사" />
				</div>
			{/if}
		</div>
		{#if !entries.length}
			<p class="text-base-content/70 text-sm">키스토어를 열거나, 아래에서 PEM 을 넣거나 자체 서명 인증서를 만드세요.</p>
		{/if}
		<ul class="flex flex-col gap-3">
			{#each entries as e, i (e)}
				<li class="border-base-300 rounded-box border p-3">
					<div class="flex flex-wrap items-center gap-2">
						<input class="input input-sm w-48 font-mono" bind:value={e.alias} aria-label="{i + 1}번째 항목 별칭" spellcheck="false" />
						{#if e.kind === 'key'}<span class="badge badge-primary badge-soft badge-sm">개인키 + 인증서</span>
						{:else if e.kind === 'cert'}<span class="badge badge-info badge-soft badge-sm">신뢰 인증서</span>
						{:else}<span class="badge badge-secondary badge-soft badge-sm">비밀 키</span>{/if}
						{#if e.kind === 'key' && e.key}
							{const ki = $derived(K.keyInfo(e.key))}
							<span class="text-sm">{ki.algorithm}{ki.curve ? ` ${ki.curve}` : ki.bits ? ` ${ki.bits}` : ''}</span>
							{const leaf = $derived(e.chain[0] ? cert(e.chain[0]) : null)}
							{#if leaf && !(leaf instanceof Error)}
								{const m = $derived(K.keyMatchesCert(e.key, leaf))}
								{#if m === false}<span class="badge badge-error badge-soft badge-sm">키와 인증서 짝 안 맞음</span>{:else if m}<span class="text-success text-xs">키·인증서 짝 맞음</span>{/if}
							{/if}
						{/if}
						{#if e.date}<span class="text-base-content/60 text-xs">{fmtDate(e.date)}</span>{/if}
						<button class="btn btn-sm btn-ghost btn-square ml-auto" onclick={() => remove(i)} aria-label="{e.alias} 지우기"><X size={16} /></button>
					</div>

					{#if e.kind !== 'cert' && !e.key}
						<div class="mt-2 flex flex-wrap items-center gap-2">
							<span class="text-warning text-sm">{source?.integrity === 'unchecked' ? '저장소 비밀번호를 넣고 다시 열거나,' : '키 비밀번호가 저장소 비밀번호와 다릅니다.'}</span>
							<input class="input input-sm w-44" type="password" placeholder="키 비밀번호" bind:value={keyPasswords[i]} aria-label="{e.alias} 키 비밀번호" onkeydown={(ev) => ev.key === 'Enter' && unseal(i)} />
							<button class="btn btn-sm" onclick={() => unseal(i)}>풀기</button>
							{#if unsealError[i]}<span class="text-error text-sm" role="alert">{unsealError[i]}</span>{/if}
						</div>
					{/if}

					{#if e.kind === 'secret'}
						<div class="mt-2 flex flex-wrap items-center gap-2 text-sm">
							<span>{e.algorithm}</span>
							{#if e.key}
								<span class="text-base-content/60">{isPbe(e.algorithm) ? `${e.key.length}자 (저장된 비밀번호)` : `${e.key.length * 8}비트`}</span>
								<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (revealed[i] = !revealed[i])} aria-pressed={!!revealed[i]}>{revealed[i] ? '숨기기' : '값 보기'}</button>
								{#if revealed[i]}
									<code class="bg-base-200 rounded px-2 py-1 font-mono text-xs break-all">{secretText(e)}</code>
									<CopyButton text={secretText(e)} />
								{/if}
							{/if}
						</div>
					{/if}

					{#if e.kind === 'key' || e.kind === 'cert'}
						{const chain = $derived(e.kind === 'key' ? e.chain : [e.cert])}
						<ol class="mt-2 flex flex-col gap-1">
							{#each chain as der, ci (ci)}
								{const c = $derived(cert(der))}
								<li class="text-sm">
									{#if c instanceof Error}
										<span class="text-error">인증서를 읽지 못했습니다: {c.message}</span>
									{:else}
										{const d = $derived(daysLeft(c))}
										<details>
											<summary class="cursor-pointer">
												{#if chain.length > 1}<span class="text-base-content/60 text-xs">{ci === 0 ? '본인' : ci === chain.length - 1 && c.subjectRaw.length && nameToString(c.subject) === nameToString(c.issuer) ? '루트' : '중간'}</span>{/if}
												<span class="font-medium">{cn(c)}</span>
												<span class="text-base-content/60 text-xs">발급: {c.issuer.find((r) => r.name === 'CN')?.value ?? nameToString(c.issuer)}</span>
												<span class="text-xs">~ {fmtDate(c.notAfter)}</span>
												{#if d < 0}<span class="badge badge-error badge-soft badge-xs">만료 {-d}일 지남</span>
												{:else if d <= 30}<span class="badge badge-warning badge-soft badge-xs">{d}일 남음</span>
												{:else}<span class="text-base-content/60 text-xs">{d}일 남음</span>{/if}
											</summary>
											<dl class="bg-base-200/60 rounded-box mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 p-2 text-xs">
												<dt class="text-base-content/70">주체</dt><dd class="break-all">{nameToString(c.subject)}</dd>
												<dt class="text-base-content/70">발급자</dt><dd class="break-all">{nameToString(c.issuer)}</dd>
												<dt class="text-base-content/70">기간</dt><dd>{c.notBefore.toISOString().slice(0, 19).replace('T', ' ')} ~ {c.notAfter.toISOString().slice(0, 19).replace('T', ' ')} UTC</dd>
												{#if sanNames(c).length}<dt class="text-base-content/70">SAN</dt><dd class="break-all">{sanNames(c).map((n) => n.value).join(', ')}</dd>{/if}
												<dt class="text-base-content/70">공개키</dt><dd>{c.publicKey.algorithm}{c.publicKey.curve ? ` ${c.publicKey.curve}` : c.publicKey.bits ? ` ${c.publicKey.bits}` : ''} · {c.sigAlg.name}</dd>
												<dt class="text-base-content/70">일련번호</dt><dd class="font-mono break-all">{c.serial}</dd>
												<dt class="text-base-content/70">SHA-256</dt><dd class="font-mono break-all">{c.fingerprints.sha256}</dd>
												<dt class="text-base-content/70">SHA-1</dt><dd class="font-mono break-all">{c.fingerprints.sha1}</dd>
											</dl>
										</details>
									{/if}
								</li>
							{/each}
						</ol>
						<div class="mt-2 flex flex-wrap gap-2">
							<CopyButton text={chainPem(chain)} label={chain.length > 1 ? '인증서 사슬 PEM 복사' : '인증서 PEM 복사'} />
							<button class="btn btn-xs btn-ghost border-base-300" onclick={() => download(chainPem(chain), `${e.alias}.crt`, 'application/x-pem-file')}><Download size={14} /> .crt</button>
							{#if e.kind === 'key' && e.key}
								{const key = $derived(e.key)}
								<button class="btn btn-xs btn-ghost border-base-300" onclick={() => download(K.pem(key, 'PRIVATE KEY'), `${e.alias}.key`, 'application/x-pem-file')} title="암호화되지 않은 PKCS#8 PEM. 다루기에 주의하세요">
									<Download size={14} /> 개인키 .key (암호화 안 됨)
								</button>
							{/if}
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	</div>
</section>

<section class="panel" aria-labelledby="keytool-h">
	<div class="card-body gap-3">
		<h2 id="keytool-h" class="font-semibold">keytool 출력 읽기</h2>
		<p class="text-base-content/70 text-sm">
			키스토어 파일 대신 <code>keytool -list -v</code>·<code>keytool -list</code>·<code>keytool -printcert</code> 출력(영어·한국어)을 붙여 넣으면 항목·체인·만료일을 정리합니다. 개인 키는 출력에 없어 넣지 않습니다.
		</p>
		<textarea id="keytool-text" class="textarea h-32 w-full font-mono text-xs" bind:value={ktText} spellcheck="false" placeholder={'Keystore type: PKCS12\n...\nAlias name: server\nEntry type: PrivateKeyEntry\n...'}></textarea>
		{#each ktNotices as n (n)}<div role="alert" class="alert alert-warning alert-soft text-sm keytool-notice">{n}</div>{/each}
		{#if kt && (kt.entries.length || kt.certs.length)}
			<p class="text-sm keytool-summary">
				{kt.storeType ? `${kt.storeType} · ` : ''}항목 {kt.entries.length}개{kt.certs.length ? ` · 인증서 ${kt.certs.length}개` : ''}{kt.verbose || kt.certs.length ? '' : ' (-v 없이 찍어 만료일은 없음: keytool -list -v 로 찍으면 보입니다)'}
			</p>
			<div class="overflow-x-auto">
				<table class="table-sm table" id="keytool-table">
					<thead><tr><th>별칭</th><th>종류</th><th>주체 (체인)</th><th>가장 먼저 만료</th><th>SHA-256</th></tr></thead>
					<tbody>
						{#each [...kt.entries.map((e) => ({ alias: e.alias, type: e.type, chain: e.chain, fp: e.fingerprint })), ...kt.certs.map((c, i) => ({ alias: `#${i + 1}`, type: '인증서', chain: [c], fp: null }))] as e, i (i)}
							{const soon = $derived(ktSoonest(e.chain))}
							{const badge = $derived(ktBadge(soon))}
							<tr>
								<td class="font-mono">{e.alias}</td>
								<td>{e.type}{e.chain.length > 1 ? ` · 체인 ${e.chain.length}` : ''}</td>
								<td class="font-mono text-xs break-all">{e.chain.map((c) => c.owner).join(' ← ')}</td>
								<td>{#if badge}<span class="badge badge-sm {badge.cls}">{badge.text}</span>{#if soon?.notAfter}{' '}<span class="text-xs">{fmtDate(soon.notAfter)}</span>{/if}{:else if soon?.validText}<span class="text-xs">{soon.validText}</span>{:else}—{/if}</td>
								<td class="font-mono text-xs break-all">{e.chain[0]?.sha256 ?? e.fp ?? '—'}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else if kt}
			<p class="text-base-content/70 text-sm">keytool 출력에서 항목을 찾지 못했습니다.</p>
		{/if}
	</div>
</section>

<section class="panel" aria-labelledby="add-h">
	<div class="card-body gap-3">
		<h2 id="add-h" class="font-semibold">항목 추가</h2>
		<div role="tablist" class="tabs tabs-box tabs-sm w-fit">
			<button role="tab" aria-selected={addTab === 'self'} class={['tab', { 'tab-active': addTab === 'self' }]} onclick={() => (addTab = 'self')}>자체 서명 인증서 만들기</button>
			<button role="tab" aria-selected={addTab === 'pem'} class={['tab', { 'tab-active': addTab === 'pem' }]} onclick={() => (addTab = 'pem')}>PEM 에서 추가</button>
		</div>

		{#if addTab === 'self'}
			<p class="text-base-content/70 text-sm">로컬·사내 개발용 HTTPS 인증서. <code>keytool -genkeypair</code> 와 같은 결과에 SAN(도메인·IP)까지 넣습니다. 브라우저는 신뢰하지 않으므로 운영에는 공인 인증서를 쓰세요.</p>
			<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
				<label class="flex flex-col gap-1"><span class="text-sm">CN (이름)</span><input class="input input-sm w-full" bind:value={ss.cn} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 sm:col-span-2"><span class="text-sm">SAN (도메인·IP, 쉼표로)</span><input class="input input-sm w-full font-mono" bind:value={ss.san} spellcheck="false" /></label>
				<label class="flex flex-col gap-1"><span class="text-sm">조직 O (선택)</span><input class="input input-sm w-full" bind:value={ss.org} /></label>
				<label class="flex flex-col gap-1"><span class="text-sm">부서 OU (선택)</span><input class="input input-sm w-full" bind:value={ss.unit} /></label>
				<label class="flex flex-col gap-1"><span class="text-sm">국가 C (선택, 두 글자)</span><input class="input input-sm w-full" bind:value={ss.country} maxlength="2" placeholder="KR" /></label>
				<label class="flex flex-col gap-1">
					<span class="text-sm">키</span>
					<select class="select select-sm w-full" bind:value={ss.alg}>
						<option value="RSA-2048" disabled={!rsaOk}>RSA 2048</option>
						<option value="RSA-3072" disabled={!rsaOk}>RSA 3072</option>
						<option value="RSA-4096" disabled={!rsaOk}>RSA 4096</option>
						<option value="EC-P256">EC P-256</option>
						<option value="EC-P384">EC P-384</option>
					</select>
				</label>
				<label class="flex flex-col gap-1"><span class="text-sm">유효 기간 (일)</span><input class="input input-sm w-full" type="number" min="1" max="36500" bind:value={ss.days} /></label>
				<label class="flex flex-col gap-1"><span class="text-sm">별칭</span><input class="input input-sm w-full font-mono" bind:value={ss.alias} spellcheck="false" /></label>
			</div>
			{#if !rsaOk}<p class="text-base-content/70 text-xs">RSA 키는 https 또는 localhost 에서만 만들 수 있습니다 (http 에서는 브라우저가 WebCrypto 를 막음). EC 는 어디서나 됩니다.</p>{/if}
			<div><button class="btn btn-sm btn-primary" onclick={addSelfSigned} disabled={busy}>만들어서 추가</button></div>
			{#if ssError}<div role="alert" class="alert alert-error alert-soft text-sm">{ssError}</div>{/if}
			{#if ssOk}<div role="status" class="alert alert-success alert-soft text-sm">{ssOk}</div>{/if}
		{:else}
			<p class="text-base-content/70 text-sm">
				개인키(PKCS#8 · RSA · EC · 암호화된 키)와 인증서 사슬을 함께 넣으면 개인키 항목, 인증서만 넣으면 신뢰 인증서 항목이 됩니다. 사슬 순서는 알아서 맞춥니다. 인증서 내용을 자세히 보려면 <a class="link" href={resolve('/x509')}>X.509 디코더</a>.
			</p>
			<label class="flex flex-col gap-1">
				<span class="text-sm">PEM</span>
				<textarea class="textarea h-40 w-full font-mono text-xs" bind:value={pemText} spellcheck="false" placeholder={'-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n-----BEGIN CERTIFICATE-----\n...'}></textarea>
			</label>
			<DropZone onfiles={onPemFiles} multiple accept=".pem,.crt,.cer,.der,.key,.txt" label="또는 .pem .crt .key 파일들을 끌어다 놓기" />
			<div class="flex flex-wrap items-end gap-3">
				<label class="flex flex-col gap-1"><span class="text-sm">별칭 (비우면 CN)</span><input class="input input-sm w-48 font-mono" bind:value={pemAlias} spellcheck="false" /></label>
				<label class="flex flex-col gap-1"><span class="text-sm">키 비밀번호 (암호화된 키만)</span><input class="input input-sm w-48" type="password" bind:value={pemPassword} autocomplete="off" /></label>
				<button class="btn btn-sm btn-primary" onclick={addPem} disabled={!pemText.trim()}>추가</button>
			</div>
			{#if pemError}<div role="alert" class="alert alert-error alert-soft text-sm">{pemError}</div>{/if}
			{#if pemOk}<div role="status" class="alert alert-success alert-soft text-sm">{pemOk}</div>{/if}
		{/if}
	</div>
</section>

<section class="panel" aria-labelledby="save-h">
	<div class="card-body gap-3">
		<h2 id="save-h" class="font-semibold">저장</h2>
		<fieldset class="flex flex-col gap-2">
			<legend class="sr-only">형식</legend>
			{#each K.SAVE_FORMATS as f (f.id)}
				<label class="flex cursor-pointer items-start gap-2">
					<input type="radio" class="radio radio-sm mt-0.5" name="save-format" value={f.id} bind:group={saveFormat} />
					<span><span class="text-sm font-medium">{f.label}</span> <span class="text-base-content/70 block text-xs">{f.desc}</span></span>
				</label>
			{/each}
		</fieldset>
		<div class="flex flex-wrap items-end gap-3">
			{#if saveFormat !== 'pkcs12-nopass'}
				<label class="flex flex-col gap-1">
					<span class="text-sm">저장소 비밀번호 (6자 이상{saveFormat === 'jks' ? ', 키 비밀번호도 같게' : ''})</span>
					<div class="join">
						<input class="input input-sm join-item w-56" type={showSavePw ? 'text' : 'password'} bind:value={savePassword} autocomplete="new-password" />
						<button class="btn btn-sm join-item" onclick={() => (showSavePw = !showSavePw)} aria-label={showSavePw ? '저장 비밀번호 숨기기' : '저장 비밀번호 보기'} aria-pressed={showSavePw}>
							{#if showSavePw}<EyeOff size={16} />{:else}<Eye size={16} />{/if}
						</button>
					</div>
				</label>
			{/if}
			<label class="flex flex-col gap-1">
				<span class="text-sm">파일 이름</span>
				<div class="join">
					<input class="input input-sm join-item w-44 font-mono" bind:value={saveName} placeholder="keystore" spellcheck="false" />
					<span class="btn btn-sm join-item pointer-events-none font-mono">.{ext}</span>
				</div>
			</label>
			<button class="btn btn-sm btn-primary" onclick={saveFile} disabled={!entries.length || busy}><Download size={16} /> {fileOut} 내려받기</button>
		</div>
		{#if sealedCount}<p class="text-warning text-sm">풀지 못한 키가 {sealedCount}개 있습니다. 키 비밀번호로 풀거나 지워야 저장할 수 있습니다.</p>{/if}
		{#if saveError}<div role="alert" class="alert alert-error alert-soft text-sm">{saveError}</div>{/if}

		{#if entries.length}
			<div class="grid gap-3 lg:grid-cols-2">
				<div class="min-w-0">
					<div class="mb-1 flex items-center gap-2">
						<h3 class="text-sm font-medium">{hasKeys ? 'Spring Boot application.yml' : 'Java 에서 truststore 로 쓰기'}</h3>
						<CopyButton text={springSnippet} />
					</div>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre class="bg-base-200 rounded-box overflow-x-auto p-3 font-mono text-xs" tabindex="0" aria-label="설정 예시">{springSnippet}</pre>
				</div>
				<div class="min-w-0">
					<div class="mb-1 flex items-center gap-2">
						<h3 class="text-sm font-medium">내려받은 파일 확인</h3>
						<CopyButton text={keytoolCmd} />
					</div>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre class="bg-base-200 rounded-box overflow-x-auto p-3 font-mono text-xs" tabindex="0" aria-label="keytool 명령">{keytoolCmd}</pre>
				</div>
			</div>
		{/if}
	</div>
</section>
