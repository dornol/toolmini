<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import * as M from '#lib/mac.js';

	let { initial = '' }: { initial?: string } = $props();
	// svelte-ignore state_referenced_locally
	let text = $state(initial || '3c:22:fb:12:34:56');
	let oui = $state.raw<Awaited<ReturnType<typeof M.loadOui>> | null>(null);
	let ouiErr = $state('');
	// 여러 줄이면 목록(arp -a·ip neigh·show mac address-table), 한 줄이면 자세히
	const many = $derived(M.extractMacs(text));
	const one = $derived(text.trim().includes('\n') ? null : M.parseMac(text));
	const single = $derived(one && !('error' in one) ? one : null);
	const info = $derived(single ? M.inspect(single) : null);
	const e64 = $derived(single ? M.eui64(single) : null);
	// 지금 보이는 MAC 의 조각만 불러온다 (등록부를 29 조각으로 나눠 둠)
	$effect(() => {
		const need = [...(single ? [single.bytes] : []), ...many.map((m) => m.mac.bytes)];
		if (!need.length || need.every(M.ouiReady)) return;
		M.loadOui(need)
			.then((t) => (oui = { ...t }))
			.catch((e) => (ouiErr = String(e)));
	});
	const vendor = (b: Uint8Array) => {
		if (!oui || !M.ouiReady(b)) return '…';
		const v = M.lookup(oui.map, b);
		return v ? `${v.name} (${v.registry} ${v.prefix})` : (b[0] & 2) === 2 ? '— (로컬 관리)' : '등록부에 없음';
	};
	let gen = $state<string[]>([]);
	let genPrefix = $state('');
	function makeRandom() {
		const p = M.parseMac((genPrefix.replace(/[^0-9a-f]/gi, '') + '000000000000').slice(0, 12));
		const pre = genPrefix.trim() && !('error' in p) ? p.bytes.slice(0, Math.min(6, Math.floor(genPrefix.replace(/[^0-9a-f]/gi, '').length / 2))) : new Uint8Array(0);
		gen = Array.from({ length: 10 }, () => M.macString(M.randomMac(pre)));
	}
</script>

<section class="panel rounded-tl-none">
	<div class="card-body gap-3">
		<p class="text-sm">MAC 주소 하나를 넣으면 여러 표기·비트 뜻·IPv6 링크 로컬·제조사를, <code>arp -a</code>·<code>ip neigh</code>·스위치의 <code>show mac address-table</code> 처럼 여러 줄을 넣으면 찾은 주소마다 제조사를 보입니다. 표기·EUI-64 는 Python netaddr, 링크 로컬은 Linux 커널이 만든 주소와 같고, 제조사는 IEEE 등록부(MA-L·MA-M·MA-S)에서 가장 긴 접두사로 찾습니다.</p>
		<textarea id="mac-in" class="textarea h-24 w-full font-mono text-sm" bind:value={text} spellcheck="false" aria-label="MAC 주소"></textarea>
		<div class="flex gap-2"><button class="btn btn-sm" id="mac-sample" onclick={() => (text = M.SAMPLE_ARP)}>예시 (arp -a 와 스위치 표)</button></div>
		{#if ouiErr}<p class="text-error text-sm" role="alert">제조사 자료를 불러오지 못했습니다: {ouiErr}</p>{/if}
		{#if single && info && e64}
			<div class="grid gap-4 md:grid-cols-2" id="mac-one">
				<table class="table-sm table">
					<tbody>
						{#each M.formats(single) as f (f.label)}<tr><td class="text-xs">{f.label}<br /><span class="text-base-content/70">{f.where}</span></td><td class="font-mono">{f.value}</td><td><CopyButton text={f.value} /></td></tr>{/each}
					</tbody>
				</table>
				<div class="flex flex-col gap-2 text-sm">
					<p><b>제조사</b>: <span id="mac-vendor">{vendor(single.bytes)}</span></p>
					<p><b>{info.kind}</b> · {info.local ? '로컬 관리 (U/L 비트 1)' : '전역 고유 (제조사가 받은 OUI)'}</p>
					{#each info.notes as n (n)}<p class="text-base-content/80">{n}</p>{/each}
					{#if !info.multicast}
						<p><b>IPv6 링크 로컬 (EUI-64)</b>: <code id="mac-ll">{e64.linkLocal}</code> <CopyButton text={e64.linkLocal} /></p>
						<p class="text-base-content/70 text-xs">가운데 ff:fe 를 넣고 첫 바이트의 U/L 비트를 뒤집음 ({e64.eui64} → 인터페이스 ID {e64.interfaceId}). 요즘 OS 는 개인 정보 보호로 무작위 주소(RFC 7217·8981)를 더 씀.</p>
					{/if}
				</div>
			</div>
		{:else if many.length}
			<div class="overflow-x-auto"><table class="table-sm table" id="mac-list">
				<thead><tr><th>찾은 것</th><th>표준 표기</th><th>제조사</th><th>종류</th></tr></thead>
				<tbody>
					{#each many as m, i (i)}
						{const inf = $derived(M.inspect(m.mac))}
						<tr><td class="font-mono text-xs">{m.raw}</td><td class="font-mono">{M.macString(m.mac.bytes)}</td><td>{vendor(m.mac.bytes)}</td><td class="text-xs">{inf.kind}{inf.notes[0] ? ` · ${inf.notes[0]}` : ''}</td></tr>
					{/each}
				</tbody>
			</table></div>
		{:else if one && 'error' in one}
			<p class="text-warning text-sm">{one.error}</p>
		{/if}
		{#if oui}<p class="text-base-content/70 text-xs">IEEE 등록부 {oui.count.toLocaleString()}개 ({oui.date} 기준, 필요한 조각만 불러옴: {oui.chunks}/{oui.total})</p>{/if}
	</div>
</section>

<section class="panel">
	<div class="card-body gap-2">
		<h2 class="card-title text-base">로컬 관리 MAC 만들기</h2>
		<p class="text-base-content/70 text-sm">VM·컨테이너·시험용. 앞을 비우면 첫 바이트가 x2·x6·xA·xE 인 로컬 관리 유니캐스트 주소를 만듭니다 (실제 제조사 OUI 와 겹치지 않음).</p>
		<div class="flex flex-wrap items-center gap-2">
			<label class="input input-sm w-56"><span class="label">앞부분</span><input bind:value={genPrefix} placeholder="예: 52:54:00 (QEMU)" aria-label="앞부분" class="font-mono" /></label>
			<button class="btn btn-sm btn-primary" onclick={makeRandom} id="mac-gen">10개 만들기</button>
			{#if gen.length}<CopyButton text={gen.join('\n')} label="전체 복사" />{/if}
		</div>
		{#if gen.length}<pre class="output text-sm" id="mac-gen-out">{gen.join('\n')}</pre>{/if}
	</div>
</section>
