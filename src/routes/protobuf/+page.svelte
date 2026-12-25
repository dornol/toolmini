<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as P from '#lib/protobuf.js';
	import type { Field } from '#lib/protobuf.js';

	// 예시: protoc --encode 로 만든 실제 메시지 (정수·zigzag·고정 길이·실수·문자열·바이트·packed·중첩·map·enum·oneof)
	const SAMPLE_HEX =
		'08cb89ec8ff723120deab980ebafbceca480204b696d19295c8fc2d51cc840250000803d28013009389593d89fee474500286bee49ffffffffffffffff55d6ffffff5900e68ee7fdffffff620a000102fffe68656c6c6f6a110102ac02f0a204ffffffffffffffffff01720161720262627206ed959ceab8807a0b0a06ec849cec9ab810b9608201080a06ebb680ec82b082010210018a01050a017810018a010e0a017910feffffffffffffffff019001ffffffffffffffffff019801ffffffffffffffffff01a00102aa010d61406578616d706c652e636f6dba01080000c03f000010c0c2010c0102ffffffffffffffffff01d201050a03616263f8ffffff0f07';
	const SAMPLE_GRPC =
		'AAAAAQIIy4nsj/cjEg3quYDrr7zspIAgS2ltGSlcj8LVHMhAJQAAgD0oATAJOJWT2J/uR0UAKGvuSf//////////Vdb///9ZAOaO5/3///9iCgABAv/+aGVsbG9qEQECrALwogT///////////8BcgFhcgJiYnIG7ZWc6riAegsKBuyEnOyauBC5YIIBCAoG67aA7IKwggECEAGKAQUKAXgQAYoBDgoBeRD+//////////8BkAH///////////8BmAH///////////8BoAECqgENYUBleGFtcGxlLmNvbboBCAAAwD8AABDAwgEMAQL///////////8B0gEFCgNhYmP4////Dwc=';

	let input = $state('');
	let stripFrames = $state(true);
	/** 고른 필드와 그 필드가 든 바이트 (프레임마다 따로) */
	let selected = $state<{ f: Field; src: Uint8Array } | null>(null);

	type Part = { frame: P.Frame | null; bytes: Uint8Array; fields: Field[]; error: string; offset?: number };
	type Parsed = { bytes: Uint8Array; format: 'hex' | 'base64'; framesFound: boolean; frameCount: number; results: Part[] } | { error: string };
	const parsed = $derived.by((): Parsed | null => {
		if (!input.trim()) return null;
		try {
			const { bytes, format } = P.parseInput(input);
			const frames = P.splitGrpcFrames(bytes);
			const useFrames = !!frames && stripFrames;
			const parts = useFrames ? frames!.map((f) => ({ frame: f, bytes: f.data })) : [{ frame: null as P.Frame | null, bytes }];
			const results = parts.map((x): Part => {
				try {
					return { ...x, fields: P.parseFields(x.bytes).fields, error: '' };
				} catch (e) {
					return { ...x, fields: [] as Field[], error: (e as Error).message, offset: e instanceof P.ProtoError ? e.offset : undefined };
				}
			});
			return { bytes, format, framesFound: !!frames, frameCount: frames?.length ?? 0, results };
		} catch (e) {
			return { error: (e as Error).message };
		}
	});
	const ok = $derived(parsed && 'results' in parsed ? parsed : null);
	const inputError = $derived(parsed && 'error' in parsed ? parsed.error : '');
	const rawText = $derived(ok ? ok.results.map((r) => (r.error ? 'Failed to parse input.\n' : P.toDecodeRaw(r.fields))).join('\n') : '');

	const fmtNum = (v: bigint) => v.toLocaleString('en-US');
	const fmtFloat = (n: number) => (Number.isInteger(n) && Math.abs(n) < 1e15 ? n.toFixed(1) : String(n));
	/** varint 를 여러 형으로 */
	function varintViews(v: bigint): [string, string][] {
		const out: [string, string][] = [['uint64', fmtNum(v)]];
		const s = P.asInt64(v);
		if (s < 0n) out.push(['int64', fmtNum(s)]);
		if (v <= 0xffffffffn && v > 0x7fffffffn) out.push(['int32', String(BigInt.asIntN(32, v))]);
		const z = P.zigzag(v);
		if (v !== 0n) out.push(['sint (zigzag)', fmtNum(z)]);
		if (v === 0n || v === 1n) out.push(['bool', v === 1n ? 'true' : 'false']);
		return out;
	}
	/** 첫 항목이 대표값: 짧은 소수로 읽히면 float·double, 아니면 정수 */
	function fixedViews(f: Field): [string, string][] {
		const b = f.bytes!;
		if (f.wire === 5) {
			const u = P.u32(b), fl = P.f32(b);
			const ints: [string, string][] = [['fixed32', String(u)], ...(u > 0x7fffffff ? [['sfixed32', String(u | 0)] as [string, string]] : [])];
			const flt: [string, string] = ['float', fmtFloat(parseFloat(fl.toPrecision(7)))];
			return P.niceFloat(fl, true) && u !== 0 ? [flt, ...ints] : [...ints, flt];
		}
		const u = P.u64(b), d = P.f64(b);
		const ints: [string, string][] = [['fixed64', fmtNum(u)], ...(u > 0x7fffffffffffffffn ? [['sfixed64', fmtNum(BigInt.asIntN(64, u))] as [string, string]] : [])];
		const dbl: [string, string] = ['double', fmtFloat(d)];
		return P.niceFloat(d, false) && u !== 0n ? [dbl, ...ints] : [...ints, dbl];
	}
	function floatsOf(b: Uint8Array, size: 4 | 8): string | null {
		if (!b.length || b.length % size) return null;
		const vals = Array.from({ length: b.length / size }, (_, i) => (size === 4 ? P.f32(b.subarray(i * 4, i * 4 + 4)) : P.f64(b.subarray(i * 8, i * 8 + 8))));
		if (!vals.every((v) => P.niceFloat(v, size === 4))) return null;
		return `[${vals.map((v) => fmtFloat(size === 4 ? parseFloat(v.toPrecision(7)) : v)).join(', ')}]`;
	}
	const KIND_LABEL: Record<P.Kind, string> = { message: '메시지', string: '문자열', packed: 'packed 숫자', bytes: '바이트' };

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('protobuf', (h) => {
		input = h.text.trim();
	});
</script>

<h1 class="page-title">Protobuf 디코더</h1>
<p class="page-lead">
	.proto 파일 없이 Protobuf 바이트(16진수·Base64)를 필드 번호·와이어 타입·값으로 풀어 봅니다. 숫자는 int·sint(zigzag)·fixed·float 로, 길이 있는 값은 문자열·중첩 메시지·packed 배열로 해석해 보여 주고, <code>protoc --decode_raw</code> 와 같은 출력도 만듭니다. gRPC·gRPC-Web 프레임은 벗겨서 읽습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">바이트</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				<button class="btn btn-xs btn-soft" onclick={() => (input = SAMPLE_HEX)}>예시: 주문 메시지 (16진수)</button>
				<button class="btn btn-xs btn-soft" onclick={() => (input = SAMPLE_GRPC)}>예시: gRPC 프레임 (Base64)</button>
				<button class="btn btn-xs btn-soft" onclick={() => (input = '08 96 01 13 1a 03 67 72 70 14')}>예시: 그룹</button>
			</div>
		</div>
		<textarea id="pb-input" class="textarea h-28 w-full font-mono text-xs" bind:value={input} spellcheck="false" aria-label="Protobuf 바이트" placeholder="08 96 01 12 05 68 65 6c 6c 6f   또는 CJYBEgVoZWxsbw=="></textarea>
		{#if inputError}<div role="alert" class="alert alert-error alert-soft text-sm">{inputError}</div>{/if}
		{#if ok}
			<div class="flex flex-wrap items-center gap-3 text-sm">
				<span class="badge badge-neutral badge-sm">{ok.format === 'hex' ? '16진수' : 'Base64'} · {ok.bytes.length.toLocaleString()}바이트</span>
				{#if ok.framesFound}
					<label class="label text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={stripFrames} /> gRPC 프레임 {ok.frameCount}개 벗기기</label>
				{/if}
			</div>
		{/if}
	</div>
</section>

{#if ok}
	<div class="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
		<section class="panel" aria-labelledby="tree-h">
			<div class="card-body gap-3">
				<h2 id="tree-h" class="font-semibold">필드</h2>
				{#each ok.results as r, i (i)}
					{#if r.frame}
						<p class="text-base-content/70 text-sm">
							프레임 {i + 1}: {r.frame.trailer ? '트레일러' : '메시지'} · {r.bytes.length}바이트{r.frame.compressed ? ' · 압축됨 (gzip 등, 풀어야 읽힘)' : ''}
						</p>
					{/if}
					{#if r.frame?.trailer}
						<pre class="bg-base-200 rounded-box p-2 font-mono text-xs whitespace-pre-wrap">{new TextDecoder().decode(r.bytes)}</pre>
					{:else if r.error}
						<div role="alert" class="alert alert-error alert-soft text-sm">
							Protobuf 메시지로 읽히지 않습니다: {r.error}{r.offset !== undefined ? ` (바이트 ${r.offset})` : ''}. {ok.framesFound && !stripFrames ? 'gRPC 프레임을 벗겨 보세요.' : '앞에 다른 머리(길이 접두 등)가 붙었거나 잘린 데이터일 수 있습니다.'}
						</div>
					{:else if !r.fields.length}
						<p class="text-sm">빈 메시지 (모든 필드가 기본값)</p>
					{:else}
						<ul class="pb-tree" role="tree" aria-label="필드 트리">
							{#each r.fields as f (f.offset)}
								{@render fieldView(f, r.bytes)}
							{/each}
						</ul>
					{/if}
				{/each}
			</div>
		</section>

		<div class="flex min-w-0 flex-col gap-4">
			{#if selected}
				<section class="panel" aria-labelledby="sel-h">
					<div class="card-body gap-2">
						<h2 id="sel-h" class="font-semibold">필드 {selected.f.no} 의 바이트</h2>
						<p class="text-base-content/70 text-xs">위치 {selected.f.offset} ~ {selected.f.end - 1} · 와이어 타입 {selected.f.wire} ({P.WIRE_NAME[selected.f.wire]})</p>
						<code id="sel-bytes" class="bg-base-200 rounded-box p-2 font-mono text-xs break-all">{P.toHex(selected.src.subarray(selected.f.offset, selected.f.end))}</code>
					</div>
				</section>
			{/if}
			<section class="panel" aria-labelledby="raw-h">
				<div class="card-body gap-2">
					<div class="flex items-center gap-2">
						<h2 id="raw-h" class="font-semibold">protoc --decode_raw 형식</h2>
						<CopyButton text={rawText} />
					</div>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 결과 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
					<pre class="bg-base-200 rounded-box max-h-[36rem] overflow-auto p-3 font-mono text-xs" tabindex="0" aria-label="decode_raw 결과">{rawText}</pre>
				</div>
			</section>
		</div>
	</div>
{/if}

{#snippet fieldView(f: Field, src: Uint8Array)}
	{const kind = $derived(f.wire === 2 ? P.lenKind(f) : null)}
	<li role="treeitem" aria-selected={selected?.f === f} class="pb-node">
		<button class="pb-row w-full rounded px-2 py-1 text-left {selected?.f === f ? 'bg-primary/10' : 'hover:bg-base-200'}" onclick={() => (selected = { f, src })}>
			<span class="font-mono font-semibold">{f.no}</span>
			<span class="badge badge-ghost badge-xs ml-1">{P.WIRE_NAME[f.wire]}{kind ? ` · ${KIND_LABEL[kind]}` : ''}</span>
			{#if f.wire === 0}
				<span class="ml-2 font-mono text-sm">{fmtNum(f.varint!)}</span>
				<span class="text-base-content/60 ml-2 text-xs">{varintViews(f.varint!).slice(1).map(([k, v]) => `${k} ${v}`).join(' · ')}</span>
			{:else if f.wire === 1 || f.wire === 5}
				{const views = $derived(fixedViews(f))}
				<span class="ml-2 font-mono text-sm">{views[0][1]}</span>
				<span class="text-base-content/60 ml-2 text-xs">{views.map(([k, v], i) => (i === 0 ? k : `${k} ${v}`)).join(' · ')}</span>
			{:else if kind === 'string'}
				<span class="ml-2 text-sm break-all">"{P.asText(f.bytes!) ?? ''}"</span>
				{#if f.message}<span class="text-base-content/60 ml-2 text-xs">(메시지로도 읽힘)</span>{/if}
			{:else if kind === 'packed'}
				{const vs = $derived(P.asPackedVarints(f.bytes!)!)}
				<span class="ml-2 font-mono text-sm">[{vs.map((v) => String(P.asInt64(v))).join(', ')}]</span>
				<span class="text-base-content/60 ml-2 text-xs">sint 로: [{vs.map((v) => String(P.zigzag(v))).join(', ')}]</span>
			{:else if kind === 'bytes'}
				{const fl = $derived(floatsOf(f.bytes!, 4))}
				{const db = $derived(floatsOf(f.bytes!, 8))}
				<span class="ml-2 font-mono text-xs break-all">{P.toHex(f.bytes!.subarray(0, 64))}{f.bytes!.length > 64 ? ' …' : ''}</span>
				<span class="text-base-content/60 ml-2 text-xs">{f.bytes!.length}바이트{fl ? ` · packed float 로: ${fl}` : ''}{db ? ` · packed double 로: ${db}` : ''}</span>
			{:else if kind === 'message'}
				<span class="text-base-content/60 ml-2 text-xs">{f.bytes!.length}바이트{P.asText(f.bytes!) !== null ? ` · 문자열로도: "${P.asText(f.bytes!)}"` : ''}</span>
			{:else if f.wire === 3}
				<span class="text-base-content/60 ml-2 text-xs">그룹 (proto2)</span>
			{/if}
		</button>
		{#if (kind === 'message' && f.message) || f.group}
			<ul role="group" class="pb-children">
				{#each f.message ?? f.group ?? [] as c (c.offset)}
					{@render fieldView(c, src)}
				{/each}
			</ul>
		{/if}
	</li>
{/snippet}

<style>
	.pb-tree,
	.pb-children {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.pb-children {
		margin-left: 0.8rem;
		padding-left: 0.8rem;
		border-left: 2px solid color-mix(in oklab, var(--color-base-content) 12%, transparent);
	}
</style>
