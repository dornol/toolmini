<script lang="ts">
	import Output from './Output.svelte';
	import * as V from '#lib/springsvc.js';
	import type { OutFormat } from '#lib/springconf.js';

	let { fmt, f = $bindable() }: { fmt: OutFormat; f: V.MailForm } = $props();
	const b = $derived(V.buildMail(f));
	function preset(id: string) {
		const p = V.MAIL_PRESETS.find((x) => x.id === id)!;
		f = { ...f, preset: id, host: p.host, port: p.port, security: p.security };
	}
</script>

<div class="grid gap-6 lg:grid-cols-2">
	<div class="flex min-w-0 flex-col gap-4">
		<div class="flex flex-wrap gap-1" role="group" aria-label="메일 서비스">
			{#each V.MAIL_PRESETS as p (p.id)}<button class="btn btn-sm {f.preset === p.id ? 'btn-primary' : ''}" aria-pressed={f.preset === p.id} onclick={() => preset(p.id)}>{p.name}</button>{/each}
		</div>
		<div class="grid gap-3 sm:grid-cols-3">
			<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>SMTP 호스트</span><input id="m-host" class="input input-sm w-full font-mono" bind:value={f.host} spellcheck="false" /></label>
			<label class="flex flex-col gap-1 text-sm"><span>포트</span><input class="input input-sm w-full font-mono" bind:value={f.port} /></label>
			<label class="flex flex-col gap-1 text-sm"><span>username</span><input class="input input-sm w-full font-mono" bind:value={f.username} spellcheck="false" /></label>
			<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>password (앱 비밀번호·SMTP 자격 증명)</span><input class="input input-sm w-full font-mono" bind:value={f.password} spellcheck="false" /></label>
		</div>
		<div class="join" role="group" aria-label="보안 방식">
			{#each [['starttls', 'STARTTLS (587)'], ['ssl', 'SSL (465)'], ['none', '암호화 없음']] as [k, l] (k)}<button class="btn btn-sm join-item {f.security === k ? 'btn-neutral' : ''}" onclick={() => (f.security = k as V.MailSecurity)}>{l}</button>{/each}
		</div>
		<div class="flex flex-col gap-2 text-sm">
			<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={f.auth} />SMTP 인증 (mail.smtp.auth)</label>
			<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={f.timeouts} />연결·읽기·쓰기 타임아웃 5초 (기본은 무한)</label>
			<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={f.testConnection} />앱 시작 때 SMTP 접속 확인 (test-connection)</label>
		</div>
	</div>
	<div class="flex min-w-0 flex-col gap-3">
		<Output id="m-out" entries={b.entries} {fmt} notes={b.notes} warnings={b.warnings} deps={b.deps} />
	</div>
</div>
