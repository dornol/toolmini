<script lang="ts">
	import { WRONG_KEY_PW } from '#lib/key-messages.js';
	// /ssh 의 "키" 탭: 개인키·공개키·authorized_keys·known_hosts 를 붙여 넣으면 종류를 알아서 읽는다
	import CopyButton from '#lib/CopyButton.svelte';
	import * as K from '#lib/sshkey.js';
	import { saveFile } from '#lib/download.js';
	import { asyncResult } from '#lib/async-result.svelte.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { sendTo } from '#lib/handoff.js';

	let { text = $bindable('') }: { text?: string } = $props();
	let lookHost = $state('');
	let lookPort = $state(22);

	async function loadSample(id: string) {
		const m = await import('#lib/sshkey-samples.js');
		text = m.KEYS.find((k) => k.id === id)!.text;
	}
	async function onFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (f) text = await f.text();
	}
	const SAMPLES: [string, string][] = [
		['ed25519', 'OpenSSH 개인키'],
		['ed25519-enc', '암호 걸린 키'],
		['ppk', 'PuTTY .ppk'],
		['pem', 'PEM (PKCS#1)'],
		['crlf', 'CRLF·끝 줄바꿈 없음'],
		['pair', '짝 안 맞는 .pub'],
		['pub', '공개키'],
		['rfc4716', 'SSH2 공개키 (PuTTY)'],
		['authorized_keys', 'authorized_keys'],
		['known_hosts', 'known_hosts (해시)']
	];

	const kind = $derived(text.trim() ? K.sniff(text) : 'unknown');
	const raw = $derived(kind === 'private' ? K.analyzePrivate(text) : null);
	// 암호 걸린 키(PKCS#8 · OpenSSH bcrypt · PuTTY .ppk): 비밀번호로 풀어 맞는지, 주석·.pub 짝까지 평문 키처럼 보인다.
	// 암호 없는 .ppk 는 비밀번호 없이 Private-MAC 을 바로 확인한다.
	// 푸는 모듈은 이때만 불러오고, bcrypt·Argon2 가 한 번에 0.2~1.5초 걸리므로 입력이 멈춘 뒤(0.3초) 푼다
	let keyPw = $state('');
	const lockable = $derived(!!raw?.encrypted && (raw.format === 'pkcs8-encrypted' || raw.format === 'openssh' || raw.format === 'putty'));
	const autoCheck = $derived(raw?.format === 'putty' && !raw.encrypted);
	const unlockReq = $derived(raw && (autoCheck || (lockable && keyPw)) ? { src: text, pw: keyPw, orig: raw } : null);
	// openssh: .ppk 를 풀었을 때 바꾼 OpenSSH 개인키 (암호 없음, 내려받기용)
	const unlocked = asyncResult(
		() => unlockReq,
		async ({ src, pw, orig }): Promise<{ report: K.PrivReport; openssh?: string }> => {
			if (orig.format === 'putty') {
				const D = await import('#lib/ppk-decrypt.js');
				const c = D.checkPpk(src, pw);
				if (!c.macOk && c.encrypted) throw new Error(`${WRONG_KEY_PW} (또는 파일이 바뀌었습니다)`);
				return { report: K.ppkChecked(orig, c.macOk), openssh: c.priv ? D.ppkToOpenSsh(src, c.priv) : undefined };
			}
			const d =
				orig.format === 'openssh'
					? await import('#lib/ssh-decrypt.js').then((D) => ({ pem: D.decryptOpenSsh(src, pw).pem, scheme: undefined }))
					: await import('#lib/pkcs8-decrypt.js').then((D) => D.decryptPrivateKey(src, pw));
			return { report: K.analyzeUnlocked(src, d.pem, orig, d.scheme) };
		},
		({ orig }) => (orig.format === 'putty' && !orig.encrypted ? 0 : 300)
	);
	const unlock = $derived.by(() => {
		const c = unlocked.current;
		return c ? (c.error !== undefined ? { error: c.error, report: undefined, openssh: undefined } : { error: undefined, ...c.value }) : null;
	});
	const priv = $derived(unlock?.report ?? raw);
	/** /jwt 서명 탭이 쓰는 키 (Ed25519·ECDSA P-256/384/521·RSA 개인키: OpenSSH·.ppk·PEM). 키 비밀번호는 넘기지 않는다 */
	const jwtSignable = $derived(!!priv?.pub && priv.format !== 'public' && /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521))$/.test(priv.pub.type));
	function signJwt() {
		if (sendTo('jwt', text, 'sign')) goto(resolve('/jwt'));
	}
	const pubs = $derived(kind === 'public' || kind === 'authorized_keys' ? K.parsePublicKeys(text) : []);
	const auth = $derived(kind === 'authorized_keys' && !/---- BEGIN SSH2/.test(text) ? K.parseAuthorizedKeys(text) : []);
	const known = $derived(kind === 'known_hosts' ? K.parseKnownHosts(text) : []);
	const lookup = $derived(known.length && lookHost.trim() ? K.lookupKnownHost(known, lookHost.trim(), lookPort || 22) : null);
	const KIND_KO: Record<string, string> = { private: '개인키', public: '공개키', authorized_keys: 'authorized_keys', known_hosts: 'known_hosts', config: 'ssh config (config 탭에서 보세요)', unknown: '알 수 없음' };
	const LV: Record<string, string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info' };
</script>

<section class="panel rounded-tl-none" aria-labelledby="key-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="key-h" class="font-semibold">키 · authorized_keys · known_hosts</h2>
			<div class="ml-auto flex flex-wrap gap-1.5">
				{#each SAMPLES as [id, label] (id)}<button class="btn btn-xs btn-soft" onclick={() => loadSample(id)}>예시: {label}</button>{/each}
			</div>
		</div>
		<textarea wrap="off" class="textarea h-44 w-full font-mono text-xs" bind:value={text} spellcheck="false" aria-label="SSH 키" placeholder={'-----BEGIN OPENSSH PRIVATE KEY-----\n…\n-----END OPENSSH PRIVATE KEY-----\n\n또는 ssh-ed25519 AAAA… 공개키, authorized_keys, known_hosts, PuTTY .ppk'}></textarea>
		<div class="flex flex-wrap items-center gap-2 text-xs">
			{#if text.trim()}<span class="badge badge-sm badge-neutral">읽은 것: {KIND_KO[kind]}</span>{/if}
			<span class="text-base-content/70">개인키는 이 브라우저 안에서만 읽습니다. 운영 키라면 암호 걸린 상태로, 또는 공개키(.pub)만 넣어도 지문은 알 수 있습니다.</span>
			<label class="btn btn-xs btn-ghost border-base-300 ml-auto">파일 열기<input type="file" class="hidden" onchange={onFile} /></label>
		</div>
	</div>
</section>

{#if priv}
	<section class="panel" aria-labelledby="priv-h">
		<div class="card-body gap-3">
			<h2 id="priv-h" class="font-semibold">개인키</h2>
			{#if lockable}
				<label class="flex max-w-md items-center gap-2 text-sm">
					<span class="whitespace-nowrap">키 비밀번호</span>
					<input type="password" class="input input-sm min-w-0 flex-1" bind:value={keyPw} id="ssh-key-pw" autocomplete="off" placeholder={raw?.format === 'openssh' ? '맞는 암호인지 확인하고 주석을 보여 줍니다' : raw?.format === 'putty' ? '맞는 암호인지와 Private-MAC 을 확인합니다' : '풀면 공개키·지문을 보여 줍니다'} />
				</label>
				{#if unlock?.error}<p class="text-error text-sm" role="alert" id="ssh-key-pw-error">{unlock.error}</p>
				{:else if unlock?.report}<p class="text-success text-sm" role="status" id="ssh-key-pw-ok">키 비밀번호가 맞습니다 (이 브라우저 안에서만 풀었습니다)</p>{/if}
			{/if}
			{#if unlock?.openssh}
				<div class="flex flex-wrap items-center gap-2 text-sm" id="ssh-ppk-convert">
					<button class="btn btn-sm" onclick={() => saveFile(unlock.openssh!, `id_${/ed25519/.test(priv.pub?.type ?? '') ? 'ed25519' : /ecdsa/.test(priv.pub?.type ?? '') ? 'ecdsa' : 'rsa'}`)}>OpenSSH 형식으로 내려받기</button>
					<span class="text-base-content/70 text-xs">puttygen key.ppk -O private-openssh-new 와 같은 내용, <strong>암호 없는 키</strong>입니다. 받은 뒤 <code>chmod 600</code> 하고, 암호를 다시 걸려면 <code>ssh-keygen -p -f id_…</code></span>
				</div>
			{/if}
			<div class="overflow-x-auto">
				<table class="table-sm table w-auto">
					<tbody>
						<tr><th>형식</th><td>{priv.formatLabel}</td></tr>
						{#if priv.pub}<tr><th>키</th><td>{priv.pub.label}</td></tr>{/if}
						<tr><th>암호</th><td>{priv.encrypted ? `걸림 (${[priv.cipher, priv.kdf, priv.rounds ? `${priv.rounds}회` : ''].filter((x) => x && x !== 'none').join(' · ')})` : '없음'}</td></tr>
						{#if priv.comment}<tr><th>주석</th><td class="font-mono">{priv.comment}</td></tr>{/if}
						{#if priv.pub}
							<tr><th>지문</th><td class="font-mono text-xs break-all">{priv.pub.sha256}<br />{priv.pub.md5}</td></tr>
						{/if}
						{#if priv.pair}
							<tr><th>함께 넣은 .pub</th><td class={priv.pair.match ? 'text-success' : 'text-error'}>{priv.pair.match ? '짝이 맞음' : `짝이 안 맞음 (${priv.pair.pub.sha256})`}</td></tr>
						{/if}
					</tbody>
				</table>
			</div>
			{#if priv.pub && priv.format !== 'public'}
				<div>
					<div class="text-base-content/70 mb-1 text-xs">이 개인키의 공개키 (authorized_keys 에 넣을 줄, <code>ssh-keygen -y -f 키</code> 와 같음)</div>
					<div class="flex items-start gap-2">
						<code class="bg-base-200 rounded-box min-w-0 flex-1 px-2 py-1 text-xs break-all">{K.toOpenSshLine(priv.pub)}</code>
						<CopyButton text={K.toOpenSshLine(priv.pub)} />
					</div>
				</div>
				{#if jwtSignable}
					<div class="flex flex-wrap items-center gap-2 text-sm">
						<button class="btn btn-sm" id="ssh-key-to-jwt" onclick={signJwt}>이 키로 JWT 서명</button>
						<span class="text-base-content/70 text-xs">JWT 서명 탭에 키를 넣어 엽니다 ({priv.encrypted ? '키 비밀번호는 그 화면에서 다시 넣습니다' : '키에 맞는 알고리즘으로'}). 브라우저 밖으로 나가지 않습니다.</span>
					</div>
				{/if}
			{/if}
			{#each priv.problems as p, i (i)}
				<div role="note" class="alert {LV[p.level]} alert-soft flex-col items-start gap-1 text-sm">
					<strong>{p.title}</strong>
					{#if p.detail}<span>{p.detail}</span>{/if}
					{#if p.fix}<div class="flex w-full items-start gap-2"><code class="bg-base-100 rounded-box min-w-0 flex-1 px-2 py-1 text-xs break-all">{p.fix}</code><CopyButton text={p.fix} /></div>{/if}
				</div>
			{:else}
				<div role="note" class="alert alert-success alert-soft text-sm">형식에 문제가 없습니다.</div>
			{/each}
		</div>
	</section>
{/if}

{#if pubs.length}
	<section class="panel" aria-labelledby="pub-h">
		<div class="card-body gap-2">
			<h2 id="pub-h" class="font-semibold">공개키 {pubs.length}개</h2>
			<div class="overflow-x-auto">
				<table class="table-sm table">
					<thead><tr><th>줄</th><th>종류</th>{#if auth.length}<th>옵션</th>{/if}<th>지문 (SHA256)</th><th>주석</th><th>점검</th></tr></thead>
					<tbody>
						{#each pubs as p, i (i)}
							{const al = $derived(auth.find((x) => x.n === p.n))}
							<tr class={p.error || p.key?.weak?.level === 'error' ? 'bg-error/10' : p.key?.weak || al?.dupOf ? 'bg-warning/10' : ''}>
								<td class="tabular-nums">{p.n}</td>
								<td class="whitespace-nowrap">{p.key?.label ?? '—'}</td>
								{#if auth.length}
									<td class="text-xs">
										{#each al?.options ?? [] as o (o.name)}
											<div><span class="font-mono {o.level === 'warning' ? 'text-warning' : ''}">{o.name}{o.value ? `="${o.value}"` : ''}</span> <span class="text-base-content/70">{o.note}</span></div>
										{/each}
									</td>
								{/if}
								<td class="font-mono text-xs break-all">{p.key?.sha256 ?? ''}</td>
								<td class="font-mono text-xs break-all">{p.key?.comment ?? ''}</td>
								<td class="text-xs">
									{#if p.error}<span class="text-error">{p.error}</span>{/if}
									{#if p.key?.weak}<span class={p.key.weak.level === 'error' ? 'text-error' : 'text-warning'}>{p.key.weak.why}</span>{/if}
									{#if al?.dupOf}<span class="text-warning">{al.dupOf}번 줄과 같은 키</span>{/if}
									{#if p.key?.cert}<span>인증서 · ID {p.key.cert.keyId} · {p.key.cert.principals.join(', ')} · {p.key.cert.validBefore} 까지</span>{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if pubs.some((p) => p.source === 'rfc4716' && p.key)}
				<div class="text-base-content/70 text-xs">OpenSSH 한 줄 형식 (authorized_keys 에 넣을 수 있음)</div>
				{#each pubs.filter((p) => p.key) as p, i (i)}
					<div class="flex items-start gap-2"><code class="bg-base-200 rounded-box min-w-0 flex-1 px-2 py-1 text-xs break-all">{K.toOpenSshLine(p.key!)}</code><CopyButton text={K.toOpenSshLine(p.key!)} /></div>
				{/each}
			{/if}
			{#if auth.length}<p class="text-base-content/70 text-xs">서버에서 접속이 안 되면 권한도 보세요: <code>chmod 700 ~/.ssh; chmod 600 ~/.ssh/authorized_keys</code> (그룹·다른 사용자가 쓸 수 있으면 sshd 가 파일을 무시합니다).</p>{/if}
		</div>
	</section>
{/if}

{#if known.length}
	<section class="panel" aria-labelledby="kh-h">
		<div class="card-body gap-2">
			<h2 id="kh-h" class="font-semibold">known_hosts {known.length}줄</h2>
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<span>이 호스트의 줄 찾기 (<code>ssh-keygen -F</code>)</span>
				<input class="input input-sm w-56" placeholder="git.example.test" bind:value={lookHost} aria-label="호스트" />
				<label class="input input-sm w-28"><span class="text-base-content/60">포트</span><input type="number" bind:value={lookPort} aria-label="포트" /></label>
				{#if lookup}<span class={lookup.length ? 'text-success' : 'text-warning'}>{lookup.length ? `${lookup.map((k) => k.n).join(', ')}번 줄` : '없음 — 처음 접속하면 호스트 키를 묻습니다'}</span>{/if}
			</div>
			<div class="overflow-x-auto">
				<table class="table-sm table">
					<thead><tr><th>줄</th><th>호스트</th><th>종류</th><th>지문</th></tr></thead>
					<tbody>
						{#each known as k (k.n)}
							<tr class={lookup?.some((x) => x.n === k.n) ? 'bg-success/15' : k.error ? 'bg-error/10' : ''}>
								<td class="tabular-nums">{k.n}</td>
								<td class="font-mono text-xs break-all">
									{#if k.marker}<span class="badge badge-xs {k.marker === '@revoked' ? 'badge-error' : 'badge-info'} mr-1">{k.marker}</span>{/if}
									{k.hashed ? '(해시됨: 이름을 넣어 찾아보세요)' : k.hosts.join(', ')}
								</td>
								<td class="whitespace-nowrap">{k.key?.label ?? ''}</td>
								<td class="font-mono text-xs break-all">{k.key?.sha256 ?? k.error}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="text-base-content/70 text-xs">서버를 다시 설치해 키가 바뀐 거라면 <code>ssh-keygen -R 호스트</code> 로 옛 줄을 지우고 다시 접속하세요. 포트가 22 가 아니면 <code>[호스트]:포트</code> 로 저장됩니다.</p>
		</div>
	</section>
{/if}
