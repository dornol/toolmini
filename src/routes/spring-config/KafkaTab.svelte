<script lang="ts">
	import Output from './Output.svelte';
	import * as V from '#lib/springsvc.js';
	import type { BootGen, OutFormat } from '#lib/springconf.js';

	let { boot, fmt, f = $bindable() }: { boot: BootGen; fmt: OutFormat; f: V.KafkaForm } = $props();
	const b = $derived(V.buildKafka(f, boot));
	const sasl = $derived(f.security === 'sasl-plain' || f.security === 'scram');
</script>

<div class="grid gap-6 lg:grid-cols-2">
	<div class="flex min-w-0 flex-col gap-4">
		<label class="flex flex-col gap-1 text-sm"><span>bootstrap-servers (host:port, 쉼표)</span><input id="k-servers" class="input input-sm w-full font-mono" bind:value={f.servers} spellcheck="false" /></label>
		<label class="flex flex-col gap-1 text-sm"><span>보안</span>
			<select class="select select-sm w-full" bind:value={f.security}>
				{#each V.KAFKA_SECURITY as [k, l] (k)}<option value={k}>{l}</option>{/each}
			</select>
		</label>
		{#if sasl}
			<div class="grid gap-3 sm:grid-cols-2">
				<label class="flex flex-col gap-1 text-sm"><span>username {f.security === 'sasl-plain' ? '(API key)' : ''}</span><input class="input input-sm font-mono" bind:value={f.saslUser} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>password {f.security === 'sasl-plain' ? '(API secret)' : ''}</span><input class="input input-sm font-mono" bind:value={f.saslPassword} spellcheck="false" /></label>
			</div>
		{:else if f.security === 'mtls'}
			<div class="grid gap-3 sm:grid-cols-2">
				<label class="flex flex-col gap-1 text-sm"><span>키스토어 (클라이언트 인증서 .p12)</span><input class="input input-sm font-mono" bind:value={f.keyStore} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>키스토어 비밀번호</span><input class="input input-sm font-mono" bind:value={f.keyStorePassword} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>트러스트스토어 (브로커 CA)</span><input class="input input-sm font-mono" bind:value={f.trustStore} spellcheck="false" /></label>
				<label class="flex flex-col gap-1 text-sm"><span>트러스트스토어 비밀번호</span><input class="input input-sm font-mono" bind:value={f.trustStorePassword} spellcheck="false" /></label>
			</div>
		{/if}

		<div class="flex flex-wrap items-center gap-4 text-sm">
			<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={f.producer} />보내기 (producer)</label>
			<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={f.consumer} />받기 (consumer)</label>
			<label class="flex items-center gap-2">값 형식
				<select class="select select-sm w-28" bind:value={f.valueFormat}><option value="json">JSON</option><option value="string">문자열</option><option value="bytes">byte[]</option></select>
			</label>
			<label class="flex items-center gap-2">client-id<input class="input input-sm w-32 font-mono" bind:value={f.clientId} placeholder="my-app" /></label>
		</div>

		{#if f.producer}
			<fieldset class="border-base-300 rounded-box flex flex-wrap items-center gap-4 border p-3 text-sm">
				<legend class="px-1 font-medium">producer</legend>
				<label class="flex items-center gap-2">acks<select class="select select-sm w-24" bind:value={f.acks}><option value="">(기본)</option><option>all</option><option>1</option><option>0</option></select></label>
				<label class="flex items-center gap-2">압축<select class="select select-sm w-28" bind:value={f.compression}><option value="">없음</option><option>lz4</option><option>zstd</option><option>snappy</option><option>gzip</option></select></label>
			</fieldset>
		{/if}
		{#if f.consumer}
			<fieldset class="border-base-300 rounded-box grid gap-3 border p-3 text-sm sm:grid-cols-2">
				<legend class="px-1 font-medium">consumer</legend>
				<label class="flex flex-col gap-1"><span>group-id</span><input class="input input-sm font-mono" bind:value={f.groupId} spellcheck="false" /></label>
				<label class="flex flex-col gap-1"><span>auto-offset-reset</span><select class="select select-sm" bind:value={f.offsetReset}><option value="">(기본 latest)</option><option>earliest</option><option>latest</option></select></label>
				{#if f.valueFormat === 'json'}<label class="flex flex-col gap-1 sm:col-span-2"><span>trusted.packages (이벤트 클래스 패키지, 쉼표)</span><input class="input input-sm font-mono" bind:value={f.trusted} spellcheck="false" /></label>{/if}
				<label class="flex cursor-pointer items-center gap-2 sm:col-span-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={f.errorHandling} />ErrorHandlingDeserializer 로 감싸기 (형식이 틀린 메시지에서 멈추지 않게)</label>
				<label class="flex flex-col gap-1"><span>max-poll-records</span><input class="input input-sm font-mono" bind:value={f.maxPoll} placeholder="500" /></label>
				<label class="flex flex-col gap-1"><span>listener.concurrency</span><input class="input input-sm font-mono" bind:value={f.concurrency} placeholder="1" /></label>
				<label class="flex flex-col gap-1 sm:col-span-2"><span>listener.ack-mode</span><select class="select select-sm" bind:value={f.ackMode}><option value="">(기본 batch)</option><option>record</option><option>batch</option><option>manual</option><option>manual_immediate</option></select></label>
			</fieldset>
		{/if}
	</div>
	<div class="flex min-w-0 flex-col gap-3">
		<Output id="k-out" entries={b.entries} {fmt} notes={b.notes} warnings={b.warnings} deps={b.deps} />
	</div>
</div>
