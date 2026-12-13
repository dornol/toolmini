<script lang="ts">
	import { onMount } from 'svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import { KINDS, redact, defaultKinds, type Kind } from '#lib/redact.js';

	const SAMPLE = `2026-03-05 09:30:15.123 ERROR 4242 --- [nio-8080-exec-3] c.e.shop.OrderService : 결제 실패 user=minjun.kim@corp-mail.co.kr phone=010-1234-5678 card=4111-1111-1111-1111
2026-03-05 09:30:15.130  WARN 4242 --- [nio-8080-exec-3] c.e.shop.Client : POST https://pay.shop-internal.kr/v1/charge from 10.20.30.40 -> 172.16.8.21
Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJtaW5qdW4ifQ.c2lnbmF0dXJl
Cookie: SESSION=Zm9vYmFyYmF6; theme=dark
spring.datasource.url=jdbc:postgresql://app:Db-Pa55@db.shop-internal.kr:5432/shop
spring.datasource.password=Db-Pa55
aws.accessKeyId=AKIAIOSFODNN7EXAMPLE
고객 주민번호 900101-1234567, 다시 요청한 사람도 minjun.kim@corp-mail.co.kr (10.20.30.40)
at /home/minjun/app/lib/shop.jar`;

	let text = $state('');
	let kinds = $state(defaultKinds());
	let style = $state<'fake' | 'tag'>('fake');
	let customText = $state('');
	let keepText = $state('');
	let showMap = $state(false);

	const split = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
	const result = $derived(redact(text, { kinds, style, custom: split(customText), keepDomains: split(keepText) }));
	/** 켜지 않은 종류도 몇 개 있는지 보여 주려고 모두 켠 채로 한 번 더 센다 */
	const allCounts = $derived.by(() => {
		const c = new Map<Kind, number>();
		for (const h of redact(text, { kinds: new Set(KINDS.map((k) => k.kind)), style, custom: split(customText), keepDomains: split(keepText) }).hits) c.set(h.kind, (c.get(h.kind) ?? 0) + 1);
		return c;
	});
	/** 결과를 [글, 바뀐 종류?] 조각으로 (가린 곳 표시용) */
	const pieces = $derived.by(() => {
		const out: [string, Kind | null][] = [];
		let pos = 0;
		for (const h of result.hits) {
			if (h.start > pos) out.push([text.slice(pos, h.start), null]);
			out.push([h.replacement, h.kind]);
			pos = h.end;
		}
		out.push([text.slice(pos), null]);
		return out;
	});
	const label = (k: Kind) => KINDS.find((x) => x.kind === k)!.label;

	function toggle(k: Kind) {
		const n = new Set(kinds);
		if (n.has(k)) n.delete(k);
		else n.add(k);
		kinds = n;
	}

	// 고른 종류·표시 방식만 기억한다 (직접 넣은 말은 민감할 수 있어 저장하지 않음)
	const PREF = 'toolmini-mask';
	onMount(() => {
		try {
			const p = JSON.parse(localStorage.getItem(PREF) ?? 'null');
			if (p?.kinds) kinds = new Set(p.kinds.filter((k: string) => KINDS.some((x) => x.kind === k)));
			if (p?.style === 'tag' || p?.style === 'fake') style = p.style;
		} catch {
			/* 없음 */
		}
	});
	$effect(() => {
		try {
			localStorage.setItem(PREF, JSON.stringify({ kinds: [...kinds], style }));
		} catch {
			/* 저장 못 함 */
		}
	});
	onHandoff('mask', (h) => (text = h.text));

	function download() {
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([result.text], { type: 'text/plain;charset=utf-8' }));
		a.download = 'masked.txt';
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	}
	async function onfile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (f) text = await f.text();
	}
</script>

<h1 class="page-title">민감정보 가리기</h1>
<p class="page-lead">
	로그·설정 파일·문서를 이슈나 메신저, AI 에 붙이기 전에 이메일·전화·주민번호·카드번호·IP·토큰·비밀번호 값을 가립니다. 같은 값은 같은 가짜 값으로 바꿔서 "어느 줄이 같은 사용자·서버인지"는 남습니다. 글은 브라우저 밖으로 나가지 않습니다.
</p>

<div class="grid gap-4 lg:grid-cols-2">
	<section class="panel" aria-labelledby="in-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="in-h" class="font-semibold">원문</h2>
				<label class="btn btn-xs btn-ghost border-base-300 ml-auto">파일 열기<input type="file" class="hidden" onchange={onfile} /></label>
				<button class="btn btn-xs btn-soft" onclick={() => (text = SAMPLE)}>예시</button>
			</div>
			<textarea class="textarea h-80 w-full font-mono text-xs" wrap="off" bind:value={text} spellcheck="false" aria-label="원문" placeholder="로그·설정·문서를 붙여 넣으세요"></textarea>
		</div>
	</section>

	<section class="panel" aria-labelledby="out-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="out-h" class="font-semibold">가린 결과</h2>
				<span class="text-base-content/60 text-xs">{result.hits.length}곳 · 서로 다른 값 {result.map.size}개</span>
				<span class="ml-auto flex gap-1.5">
					<CopyButton text={result.text} />
					<button class="btn btn-xs btn-ghost border-base-300" onclick={download} disabled={!text}>파일로 저장</button>
				</span>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 결과 상자는 키보드로 스크롤할 수 있어야 한다 -->
			<pre class="output h-80 overflow-auto break-normal! whitespace-pre!" id="mask-out" tabindex="0">{#each pieces as [s, k], i (i)}{#if k}<mark class="bg-warning/30 rounded-sm text-inherit" title={label(k)}>{s}</mark>{:else}{s}{/if}{/each}</pre>
		</div>
	</section>
</div>

<section class="panel mt-4" aria-labelledby="opt-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-3">
			<h2 id="opt-h" class="font-semibold">가릴 것</h2>
			<div role="radiogroup" aria-label="바꾸는 방식" class="join">
				<button role="radio" aria-checked={style === 'fake'} class="btn btn-xs join-item" class:btn-active={style === 'fake'} onclick={() => (style = 'fake')} title="user1@example.com, 192.0.2.1, 010-0000-0001 처럼 형식은 그대로">가짜 값</button>
				<button role="radio" aria-checked={style === 'tag'} class="btn btn-xs join-item" class:btn-active={style === 'tag'} onclick={() => (style = 'tag')} title="[이메일1], [IP1] 처럼 이름표로">이름표</button>
			</div>
			<button class="btn btn-xs btn-ghost ml-auto" onclick={() => (kinds = defaultKinds())}>기본값</button>
		</div>
		<div class="grid gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-4" id="mask-kinds">
			{#each KINDS as k (k.kind)}
				<label class="flex items-center gap-2 text-sm" title={k.hint}>
					<input type="checkbox" class="checkbox checkbox-xs" checked={kinds.has(k.kind)} onchange={() => toggle(k.kind)} />
					<span>{k.label}</span>
					{#if allCounts.get(k.kind)}<span class="badge badge-xs {kinds.has(k.kind) ? 'badge-warning badge-soft' : 'badge-ghost'}">{allCounts.get(k.kind)}</span>{/if}
				</label>
			{/each}
		</div>
		<div class="grid gap-3 md:grid-cols-2">
			<label class="text-sm">
				<span class="mb-1 block">직접 가릴 말 <span class="text-base-content/60 text-xs">(회사·서버·사람 이름, 줄이나 쉼표로 나눔)</span></span>
				<textarea class="textarea h-16 w-full font-mono text-xs" bind:value={customText} placeholder="acme, prod-db-01, 홍길동"></textarea>
			</label>
			<label class="text-sm">
				<span class="mb-1 block">그대로 둘 도메인 <span class="text-base-content/60 text-xs">(도메인을 켰을 때, 하위 도메인 포함)</span></span>
				<textarea class="textarea h-16 w-full font-mono text-xs" bind:value={keepText} placeholder="mycompany.com"></textarea>
			</label>
		</div>
		<p class="text-base-content/60 text-xs">
			정해진 모양을 찾는 방식이라 모든 민감정보를 잡는다고 장담할 수 없습니다. 보내기 전에 노란 표시와 남은 글을 한 번 훑어보세요. 카드번호는 카드사 앞자리와 Luhn 검사를, 주민번호는 생년월일 자리를 확인해서 아무 숫자나 가리지 않습니다.
		</p>
	</div>
</section>

{#if result.map.size}
	<section class="panel mt-4" aria-labelledby="map-h">
		<div class="card-body gap-2">
			<div class="flex items-center gap-2">
				<h2 id="map-h" class="font-semibold">바꾼 값 목록</h2>
				<button class="btn btn-xs btn-ghost" onclick={() => (showMap = !showMap)}>{showMap ? '접기' : '원래 값과 함께 보기'}</button>
			</div>
			{#if showMap}
				<p class="text-base-content/60 text-xs">원래 값이 들어 있으니 이 표는 남에게 보내지 마세요. 답장에 나온 가짜 값을 원래 값으로 되짚을 때 씁니다.</p>
				<div class="max-h-72 overflow-auto">
					<table class="table-xs table">
						<thead><tr><th>종류</th><th>원래 값</th><th>바꾼 값</th><th class="text-right">횟수</th></tr></thead>
						<tbody>
							{#each [...result.map] as [orig, e] (orig + e.kind)}
								<tr><td>{label(e.kind)}</td><td class="max-w-xs truncate font-mono">{orig}</td><td class="font-mono">{e.replacement}</td><td class="text-right">{e.count}</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>
	</section>
{/if}
