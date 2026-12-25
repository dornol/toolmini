<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import { saveFile, hiddenNote } from '#lib/download.js';
	import * as H from '#lib/htpasswd.js';

	let { initial = '' }: { initial?: string } = $props();
	// 만들기: 「이름 비밀번호」 줄마다 (비밀번호를 비우면 만들어 줌)
	let users = $state('admin\nviewer');
	let algo = $state<H.HtAlgo>('bcrypt');
	let cost = $state(10);
	let path = $state('/etc/nginx/.htpasswd');
	let realm = $state('Restricted');
	let made = $state<{ line: string; user: string; password: string; generated: boolean }[]>([]);
	let err = $state('');
	let busy = $state(false);
	const randomPw = () => {
		const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
		const b = crypto.getRandomValues(new Uint8Array(16));
		return [...b].map((x) => A[x % A.length]).join('');
	};
	async function make() {
		err = '';
		busy = true;
		try {
			const out: typeof made = [];
			for (const l of users.split('\n').map((x) => x.trim()).filter(Boolean)) {
				const sp = l.search(/\s/);
				const user = sp < 0 ? l : l.slice(0, sp);
				const given = sp < 0 ? '' : l.slice(sp + 1).trim();
				const password = given || randomPw();
				out.push({ line: await H.makeLine(user, password, algo, cost), user, password, generated: !given });
			}
			made = out;
		} catch (e) {
			err = (e as Error).message;
		} finally {
			busy = false;
		}
	}
	const file = $derived(made.map((m) => m.line).join('\n') + (made.length ? '\n' : ''));

	// 확인: 붙여 넣은 파일
	// svelte-ignore state_referenced_locally
	let vText = $state(initial);
	let vUser = $state('');
	let vPw = $state('');
	let vRes = $state<Awaited<ReturnType<typeof H.checkLogin>> | null>(null);
	const entries = $derived(H.parseHtpasswd(vText));
	async function check() {
		vRes = await H.checkLogin(vText, vUser, vPw);
	}
</script>

<section class="panel rounded-tl-none">
	<div class="card-body gap-3">
		<p class="text-sm">nginx·Apache 의 Basic 인증 파일(.htpasswd)을 만듭니다. 줄마다 「이름 비밀번호」, 비밀번호를 비우면 만들어 줍니다. 만든 파일은 nginx 1.31(Debian·Alpine)·Apache httpd 2.4 에 넣어 맞는 비밀번호는 200, 틀린 것은 401 인지 확인했고, Apache <code>htpasswd -v</code> 도 통과합니다.</p>
		<div class="grid gap-3 md:grid-cols-2">
			<textarea id="ht-users" class="textarea h-28 w-full font-mono text-xs" bind:value={users} spellcheck="false" aria-label="이름과 비밀번호"></textarea>
			<div class="flex flex-col gap-2 text-sm">
				<label class="flex items-center gap-2">해시 <select class="select select-sm w-auto" bind:value={algo} id="ht-algo">{#each H.HT_ALGOS as a (a.id)}<option value={a.id}>{a.label}</option>{/each}</select></label>
				{#if algo === 'bcrypt'}<label class="flex items-center gap-2">cost <input type="number" min="4" max="15" class="input input-sm w-20" bind:value={cost} /> <span class="text-base-content/70 text-xs">로그인마다 2^cost 번 — 12 를 넘으면 요청마다 수백 ms</span></label>{/if}
				<p class="text-base-content/70 text-xs">{H.HT_ALGOS.find((a) => a.id === algo)?.note}</p>
				<table class="table-xs table w-auto">
					<tbody>
						{#each Object.entries(H.SUPPORT) as [srv, m] (srv)}<tr><td>{srv}</td><td class={m[algo] ? 'text-success' : 'text-error'}>{m[algo] ? '받음' : '안 받음'}</td></tr>{/each}
					</tbody>
				</table>
				<button class="btn btn-sm btn-primary w-fit" onclick={make} disabled={busy} id="ht-make">{busy ? '만드는 중…' : '파일 만들기'}</button>
			</div>
		</div>
		{#if err}<p class="text-error text-sm" role="alert">{err}</p>{/if}
		{#if made.length}
			<div class="flex items-center gap-2 text-sm"><span class="font-semibold">.htpasswd</span><span class="ml-auto"><CopyButton text={file} /></span><button class="btn btn-sm" onclick={() => saveFile(file, '.htpasswd', 'text/plain')}>받기</button></div>
			{#if hiddenNote('.htpasswd')}<p class="text-base-content/70 text-xs hidden-note">{hiddenNote('.htpasswd')}</p>{/if}
			<pre class="output text-xs break-all whitespace-pre-wrap" id="ht-file">{file}</pre>
			{#if made.some((m) => m.generated)}
				<p class="text-sm">만든 비밀번호 (이 화면을 닫으면 다시 볼 수 없음):</p>
				<ul class="font-mono text-xs" id="ht-generated">{#each made.filter((m) => m.generated) as m (m.user)}<li>{m.user}: {m.password}</li>{/each}</ul>
			{/if}
		{/if}
		<div class="grid gap-3 text-sm md:grid-cols-2">
			<label class="flex items-center gap-2">파일 경로 <input class="input input-sm w-full font-mono" bind:value={path} aria-label="파일 경로" /></label>
			<label class="flex items-center gap-2">영역 이름 <input class="input input-sm w-full" bind:value={realm} aria-label="영역 이름" /></label>
		</div>
		<div class="grid gap-3 md:grid-cols-2">
			<div><div class="flex items-center text-sm font-semibold">nginx<span class="ml-auto"><CopyButton text={H.nginxSnippet(path, realm)} /></span></div><pre class="output text-xs whitespace-pre-wrap" id="ht-nginx">{H.nginxSnippet(path, realm)}</pre></div>
			<div><div class="flex items-center text-sm font-semibold">Apache<span class="ml-auto"><CopyButton text={H.apacheSnippet(path, realm)} /></span></div><pre class="output text-xs whitespace-pre-wrap">{H.apacheSnippet(path, realm)}</pre></div>
		</div>
		<pre class="output text-xs whitespace-pre-wrap">{H.cliHint(algo, made[0]?.user ?? 'admin', path)}</pre>
	</div>
</section>

<section class="panel">
	<div class="card-body gap-3">
		<h2 class="card-title text-base">파일 점검 · 로그인 확인</h2>
		<textarea id="ht-check" class="textarea h-28 w-full font-mono text-xs" bind:value={vText} spellcheck="false" aria-label=".htpasswd 내용" placeholder="admin:$2y$10$…"></textarea>
		{#if entries.length}
			<table class="table-xs table" id="ht-entries">
				<thead><tr><th>줄</th><th>이름</th><th>해시</th><th>점검</th></tr></thead>
				<tbody>
					{#each entries as e (e.line)}<tr><td>{e.line}</td><td class="font-mono">{e.user}</td><td>{e.algo}</td><td class={e.issues.length ? 'text-warning' : 'text-success'}>{e.issues.join(' · ') || '좋음'}</td></tr>{/each}
				</tbody>
			</table>
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<input class="input input-sm w-36" bind:value={vUser} placeholder="이름" aria-label="이름" />
				<input class="input input-sm w-48" type="password" bind:value={vPw} placeholder="비밀번호" aria-label="비밀번호" />
				<button class="btn btn-sm" onclick={check} id="ht-login">로그인 확인</button>
				{#if vRes}<span role="status" class={vRes.ok ? 'text-success' : 'text-error'}>{!vRes.found ? '그 이름이 없음 → 401' : vRes.ok ? `${vRes.line}번째 줄과 맞음 → 통과` : `${vRes.line}번째 줄과 다름 → 401`}</span>{/if}
			</div>
		{/if}
	</div>
</section>
