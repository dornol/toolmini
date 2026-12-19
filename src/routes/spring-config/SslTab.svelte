<script lang="ts">
	import { resolve } from '$app/paths';
	import Output from './Output.svelte';
	import * as V from '#lib/springsvc.js';
	import type { BootGen, OutFormat } from '#lib/springconf.js';

	let { boot, fmt, f = $bindable() }: { boot: BootGen; fmt: OutFormat; f: V.SslForm } = $props();
	const b = $derived(V.buildSsl(f, boot));
	const home = resolve('/');
	const pemish = $derived(f.mode === 'pem' || f.mode === 'bundle');
</script>

<div class="grid gap-6 lg:grid-cols-2">
	<div class="flex min-w-0 flex-col gap-4">
		<div class="flex flex-col gap-1" role="radiogroup" aria-label="HTTPS 방식">
			{#each V.SSL_MODES as [k, l] (k)}<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="radio" class="radio radio-sm" name="ssl-mode" value={k} bind:group={f.mode} />{l}</label>{/each}
		</div>
		{#if f.mode !== 'proxy'}
			<div class="grid gap-3 sm:grid-cols-3">
				<label class="flex flex-col gap-1 text-sm"><span>server.port</span><input class="input input-sm font-mono" bind:value={f.port} /></label>
				{#if f.mode === 'bundle'}<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>bundle 이름</span><input class="input input-sm font-mono" bind:value={f.bundle} spellcheck="false" /></label>{/if}
				{#if pemish}
					<label class="flex flex-col gap-1 text-sm sm:col-span-3"><span>인증서 (중간 인증서까지 든 fullchain.pem)</span><input id="s-cert" class="input input-sm w-full font-mono" bind:value={f.cert} spellcheck="false" /></label>
					<label class="flex flex-col gap-1 text-sm sm:col-span-3"><span>개인키 (privkey.pem)</span><input class="input input-sm w-full font-mono" bind:value={f.key} spellcheck="false" /></label>
				{:else}
					<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>키스토어 (file:/… 또는 classpath:…)</span><input class="input input-sm w-full font-mono" bind:value={f.keyStore} spellcheck="false" /></label>
					<label class="flex flex-col gap-1 text-sm"><span>형식</span><select class="select select-sm" bind:value={f.keyStoreType}><option>PKCS12</option><option>JKS</option></select></label>
					<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>키스토어 비밀번호</span><input class="input input-sm w-full font-mono" bind:value={f.keyStorePassword} spellcheck="false" /></label>
					<label class="flex flex-col gap-1 text-sm"><span>key-alias</span><input class="input input-sm w-full font-mono" bind:value={f.keyAlias} spellcheck="false" /></label>
				{/if}
			</div>
			<div class="flex flex-col gap-2 text-sm">
				<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={f.http2} />HTTP/2</label>
				<label class="flex items-center gap-2">TLS 버전<select class="select select-sm w-48" bind:value={f.protocols}><option value="">(JVM 기본)</option><option value="TLSv1.3,TLSv1.2">TLS 1.3 · 1.2</option><option value="TLSv1.3">TLS 1.3 만</option></select></label>
				<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={f.mtls} />클라이언트 인증서 요구 (mTLS)</label>
			</div>
			{#if f.mtls}
				{#if pemish}
					<label class="flex flex-col gap-1 text-sm"><span>믿을 클라이언트 CA 인증서 (PEM)</span><input class="input input-sm w-full font-mono" bind:value={f.trustCert} spellcheck="false" /></label>
				{:else}
					<div class="grid gap-3 sm:grid-cols-2">
						<label class="flex flex-col gap-1 text-sm"><span>트러스트스토어</span><input class="input input-sm font-mono" bind:value={f.trustStore} spellcheck="false" /></label>
						<label class="flex flex-col gap-1 text-sm"><span>트러스트스토어 비밀번호</span><input class="input input-sm font-mono" bind:value={f.trustStorePassword} spellcheck="false" /></label>
					</div>
				{/if}
			{/if}
		{/if}
		<p class="text-sm">
			<a class="link link-primary" href="{home}keystore/">PEM ↔ PKCS12 키스토어 만들기 →</a>
			<span class="text-base-content/40 mx-2">·</span>
			<a class="link link-primary" href="{home}x509/">인증서·체인 확인 →</a>
		</p>
	</div>
	<div class="flex min-w-0 flex-col gap-3">
		<Output id="s-out" entries={b.entries} {fmt} notes={b.notes} warnings={b.warnings} />
	</div>
</div>
