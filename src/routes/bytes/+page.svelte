<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import { resolve } from '$app/paths';
	import {
		CHARSETS,
		INT_TYPES,
		encodeText,
		decodeText,
		encodeInt,
		decodeInt,
		encodeFloat,
		decodeFloat,
		formatFloat,
		parseBigInt,
		parseBytes,
		detectByteFormat,
		toHex,
		toBinary,
		toJavaArray,
		toCArray,
		toBase64,
		toUnsigned,
		toPythonBytes,
		type Charset,
		type IntType,
		type Endian,
		type ByteFormat
	} from '#lib/bytes.js';
	import { KST, parseInstant, formatZoned } from '#lib/time.js';
	import * as RX from '#lib/radix.js';

	type Kind = 'text' | 'int' | 'float' | 'time' | 'bytes';
	type TimeEnc = 'ms64' | 's32' | 's64' | 'us64' | 'ns64';
	const TIME_ENCODINGS: { id: TimeEnc; label: string; div: bigint; type: IntType }[] = [
		{ id: 'ms64', label: 'epoch 밀리초 · int64 (Java long, System.currentTimeMillis)', div: 1_000_000n, type: 'int64' },
		{ id: 's32', label: 'epoch 초 · int32 (C time_t 32bit, 2038년 한계)', div: 1_000_000_000n, type: 'int32' },
		{ id: 's64', label: 'epoch 초 · int64 (Instant.getEpochSecond)', div: 1_000_000_000n, type: 'int64' },
		{ id: 'us64', label: 'epoch 마이크로초 · int64 (PostgreSQL, Protobuf 일부)', div: 1_000n, type: 'int64' },
		{ id: 'ns64', label: 'epoch 나노초 · int64 (Go UnixNano)', div: 1n, type: 'int64' }
	];

	let kind = $state<Kind>('text');

	urlTab(['text', 'int', 'float', 'time', 'bytes'], () => kind, (t) => (kind = t));
	let endian = $state<Endian>('BE');

	let text = $state('안녕 Hello');
	let charset = $state<Charset>('utf-8');
	let intValue = $state('-1234567890');
	let intType = $state<IntType>('int32');
	let floatValue = $state('3.14');
	let floatBits = $state<32 | 64>(32);
	let timeValue = $state('2026-12-09 15:30:00');
	let timeEnc = $state<TimeEnc>('ms64');
	let bytesValue = $state('new byte[] {-20, -107, -120, -21, -123, -107}');
	let bytesFmt = $state<ByteFormat | 'auto'>('auto');

	// ── 진법 변환 ──
	let rxIn = $state('0xCAFEBABE');
	let rxBase = $state<'auto' | number>('auto');
	let rxCustom = $state(36);
	const rx = $derived.by(() => {
		if (!rxIn.trim()) return null;
		try {
			const p = RX.parseRadix(rxIn, rxBase === 'auto' ? undefined : rxBase);
			return { ok: true as const, ...p };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});
	const RX_ROWS: [number, string, number][] = [
		[2, '2진', 4],
		[8, '8진', 3],
		[10, '10진', 3],
		[16, '16진', 4]
	];

	function floorDiv(a: bigint, b: bigint) {
		const q = a / b;
		return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
	}

	let detectedFmt = $derived(bytesFmt === 'auto' ? detectByteFormat(bytesValue) : bytesFmt);

	let result = $derived.by((): { ok: true; bytes: Uint8Array; note?: string } | { ok: false; error: string } => {
		try {
			switch (kind) {
				case 'text':
					return { ok: true, bytes: encodeText(text, charset), note: `${[...text].length}글자 (UTF-16 code unit ${text.length}개)` };
				case 'int':
					return { ok: true, bytes: encodeInt(parseBigInt(intValue), intType, endian) };
				case 'float': {
					const v = Number(floatValue.trim().replace(/[fFdD]$/, ''));
					if (floatValue.trim() === '' || Number.isNaN(v) && !/^nan$/i.test(floatValue.trim())) throw new Error('실수가 아닙니다');
					const b = encodeFloat(v, floatBits, endian);
					const stored = decodeFloat(b, endian);
					return { ok: true, bytes: b, note: `저장된 값: ${formatFloat(stored, floatBits)}${stored !== v && !Number.isNaN(v) ? ' (정밀도 손실)' : ''}` };
				}
				case 'time': {
					const inst = parseInstant(timeValue, 'auto', KST);
					const enc = TIME_ENCODINGS.find((e) => e.id === timeEnc)!;
					const n = floorDiv(inst.ns, enc.div);
					const lost = inst.ns % enc.div !== 0n;
					return {
						ok: true,
						bytes: encodeInt(n, enc.type, endian),
						note: `${inst.detected} → ${n}${lost ? ' (단위 아래 버림)' : ''}`
					};
				}
				case 'bytes':
					return { ok: true, bytes: parseBytes(bytesValue, detectedFmt) };
			}
		} catch (e) {
			return { ok: false, error: e instanceof Error ? e.message : String(e) };
		}
	});

	let bytes = $derived(result.ok ? result.bytes : new Uint8Array());

	let outputs = $derived([
		{ id: 'hex', label: 'Hex', value: toHex(bytes) },
		{ id: 'hex-compact', label: 'Hex (붙여서)', value: toHex(bytes, '') },
		{ id: 'base64', label: 'Base64', value: toBase64(bytes) },
		{ id: 'binary', label: 'Binary', value: toBinary(bytes) },
		{ id: 'unsigned', label: 'Unsigned (0~255)', value: toUnsigned(bytes) },
		{ id: 'java', label: 'Java byte[]', value: toJavaArray(bytes) },
		{ id: 'c', label: 'C / JS 배열', value: toCArray(bytes) },
		{ id: 'python', label: 'Python bytes', value: toPythonBytes(bytes) }
	]);

	// ── 역해석 ──
	const ENCODINGS = [
		{ label: 'UTF-8', id: 'utf-8' },
		{ label: 'UTF-16BE', id: 'utf-16be' },
		{ label: 'UTF-16LE', id: 'utf-16le' },
		{ label: 'EUC-KR / CP949', id: 'euc-kr' },
		{ label: 'ISO-8859-1', id: 'iso-8859-1' }
	];
	let textViews = $derived(
		ENCODINGS.map((e) => {
			if (!bytes.length) return { ...e, value: '' };
			// TextDecoder의 'iso-8859-1'은 실제로는 windows-1252라서 직접 디코딩
			if (e.id === 'iso-8859-1') return { ...e, value: String.fromCharCode(...bytes) };
			if (e.id.startsWith('utf-16') && bytes.length % 2) return { ...e, value: null };
			return { ...e, value: decodeText(bytes, e.id) };
		})
	);

	type NumRow = { label: string; be: string; le: string };
	let numViews = $derived.by((): NumRow[] => {
		const n = bytes.length;
		if (![1, 2, 4, 8].includes(n)) return [];
		const rows: NumRow[] = [];
		const intName = { 1: 'byte', 2: 'short', 4: 'int', 8: 'long' }[n];
		rows.push({ label: `int${n * 8} (Java ${intName})`, be: decodeInt(bytes, true, 'BE').toString(), le: decodeInt(bytes, true, 'LE').toString() });
		rows.push({ label: `uint${n * 8}`, be: decodeInt(bytes, false, 'BE').toString(), le: decodeInt(bytes, false, 'LE').toString() });
		if (n === 4 || n === 8) {
			const bits = (n * 8) as 32 | 64;
			rows.push({ label: n === 4 ? 'float32 (Java float)' : 'float64 (Java double)', be: formatFloat(decodeFloat(bytes, 'BE'), bits), le: formatFloat(decodeFloat(bytes, 'LE'), bits) });
		}
		/** v: unitNs 단위의 epoch 값 → KST 날짜 */
		const asTime = (v: bigint, unitNs: bigint) => {
			const ms = Number(floorDiv(v * unitNs, 1_000_000n));
			if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return '범위 밖';
			const z = formatZoned(ms, KST);
			return `${z.date} ${z.time} KST`;
		};
		if (n === 4) {
			rows.push({ label: 'epoch 초 (int32)', be: asTime(decodeInt(bytes, true, 'BE'), 1_000_000_000n), le: asTime(decodeInt(bytes, true, 'LE'), 1_000_000_000n) });
		}
		if (n === 8) {
			rows.push({ label: 'epoch 밀리초 (Java long)', be: asTime(decodeInt(bytes, true, 'BE'), 1_000_000n), le: asTime(decodeInt(bytes, true, 'LE'), 1_000_000n) });
			rows.push({ label: 'epoch 초 (int64)', be: asTime(decodeInt(bytes, true, 'BE'), 1_000_000_000n), le: asTime(decodeInt(bytes, true, 'LE'), 1_000_000_000n) });
		}
		return rows;
	});

	// hexdump (offset | hex | ascii)
	let dump = $derived.by(() => {
		const lines: { off: string; hex: string; ascii: string }[] = [];
		for (let i = 0; i < Math.min(bytes.length, 4096); i += 16) {
			const chunk = bytes.subarray(i, i + 16);
			const hex = toHex(chunk).padEnd(47, ' ');
			lines.push({
				off: i.toString(16).padStart(8, '0'),
				hex: hex.slice(0, 24) + ' ' + hex.slice(24),
				ascii: [...chunk].map((c) => (c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '.')).join('')
			});
		}
		return lines;
	});

	function useAsInput() {
		bytesValue = toHex(bytes);
		bytesFmt = 'hex';
		kind = 'bytes';
	}

	const KINDS: { id: Kind; label: string }[] = [
		{ id: 'text', label: '문자열' },
		{ id: 'int', label: '정수' },
		{ id: 'float', label: '실수' },
		{ id: 'time', label: '타임스탬프' },
		{ id: 'bytes', label: '바이트 → 해석' }
	];
	let showEndian = $derived(kind === 'int' || kind === 'float' || kind === 'time');

	// 홈 화면에서 넘긴 byte[]·\x..·16진수 → 바이트 해석
	onHandoff('bytes', (h) => {
		if (h.target === 'radix') {
			rxIn = h.text.trim();
			rxBase = 'auto';
			requestAnimationFrame(() => document.getElementById('rx-in')?.scrollIntoView({ block: 'center' }));
			return;
		}
		kind = 'bytes';
		bytesFmt = 'auto';
		bytesValue = h.text.trim();
	});
</script>

<h1 class="page-title">바이트 변환</h1>
<p class="page-lead">문자열·정수·실수·타임스탬프를 바이트로 바꾸고, 반대로 바이트(hex · Base64 · Java byte[])를 여러 방식으로 해석합니다.</p>

<div role="tablist" class="tabs tabs-lift">
	{#each KINDS as k (k.id)}
		<button role="tab" aria-selected={kind === k.id} class={['tab', { 'tab-active': kind === k.id }]} onclick={() => (kind = k.id)}>{k.label}</button>
	{/each}
</div>

<section class="panel rounded-tl-none">
	<div class="card-body">
		{#if kind === 'text'}
			<div class="grid gap-3 md:grid-cols-[1fr_16rem]">
				<fieldset class="fieldset">
					<legend class="fieldset-legend">문자열</legend>
					<textarea id="in-text" aria-label="문자열" class="textarea h-24 w-full" bind:value={text}></textarea>
				</fieldset>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">인코딩</legend>
					<select id="charset" aria-label="인코딩" class="select w-full" bind:value={charset}>
						{#each CHARSETS as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
					</select>
					<p class="label whitespace-normal">Java <code>getBytes(StandardCharsets.{charset.replace(/-/g, '_').toUpperCase()})</code></p>
				</fieldset>
			</div>
		{:else if kind === 'int'}
			<div class="grid gap-3 md:grid-cols-[1fr_16rem]">
				<fieldset class="fieldset">
					<legend class="fieldset-legend">정수 <span class="text-base-content/70 font-normal">10진 · 0x16진 · 0b2진, 음수 가능</span></legend>
					<input id="in-int" type="text" class="input w-full font-mono" bind:value={intValue} />
				</fieldset>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">타입</legend>
					<select id="int-type" class="select w-full" bind:value={intType}>
						{#each INT_TYPES as t (t.id)}<option value={t.id}>{t.id}{t.java ? ` (Java ${t.java})` : ''}</option>{/each}
					</select>
				</fieldset>
			</div>
		{:else if kind === 'float'}
			<div class="grid gap-3 md:grid-cols-[1fr_16rem]">
				<fieldset class="fieldset">
					<legend class="fieldset-legend">실수 <span class="text-base-content/70 font-normal">1.5e-3, NaN, Infinity 가능</span></legend>
					<input id="in-float" type="text" class="input w-full font-mono" bind:value={floatValue} />
				</fieldset>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">타입</legend>
					<select id="float-bits" class="select w-full" bind:value={floatBits}>
						<option value={32}>float32 (Java float)</option>
						<option value={64}>float64 (Java double)</option>
					</select>
				</fieldset>
			</div>
		{:else if kind === 'time'}
			<div class="grid gap-3 md:grid-cols-[1fr_24rem]">
				<fieldset class="fieldset">
					<legend class="fieldset-legend">시각 <span class="text-base-content/70 font-normal">epoch 숫자 또는 날짜 (오프셋 없으면 KST)</span></legend>
					<input id="in-time" type="text" class="input w-full font-mono" bind:value={timeValue} />
					<a class="link link-hover text-xs" href="{resolve('/')}timestamp/?q={encodeURIComponent(timeValue)}">타임스탬프 변환에서 자세히 보기 →</a>
				</fieldset>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">저장 형식</legend>
					<select id="time-enc" class="select w-full" bind:value={timeEnc}>
						{#each TIME_ENCODINGS as e (e.id)}<option value={e.id}>{e.label}</option>{/each}
					</select>
				</fieldset>
			</div>
		{:else}
			<div class="grid gap-3 md:grid-cols-[1fr_16rem]">
				<fieldset class="fieldset">
					<legend class="fieldset-legend">바이트</legend>
					<textarea id="in-bytes" class="textarea h-24 w-full font-mono" bind:value={bytesValue} placeholder="48 65 6c 6c 6f  ·  SGVsbG8=  ·  new byte[] {'{'}72, 101{'}'}"></textarea>
				</fieldset>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">입력 형식</legend>
					<select id="bytes-fmt" aria-label="입력 형식" class="select w-full" bind:value={bytesFmt}>
						<option value="auto">자동 감지</option>
						<option value="hex">Hex</option>
						<option value="base64">Base64</option>
						<option value="array">배열 (Java byte[] / C / Python)</option>
					</select>
					{#if bytesFmt === 'auto'}<p class="label">감지됨: <span class="detected-fmt badge badge-sm badge-ghost">{detectedFmt}</span></p>{/if}
				</fieldset>
			</div>
		{/if}

		{#if showEndian}
			<div class="flex items-center gap-3">
				<span class="text-sm">바이트 순서</span>
				<div class="join">
					<button class="btn btn-sm join-item {endian === 'BE' ? 'btn-primary' : ''}" onclick={() => (endian = 'BE')}>Big-endian</button>
					<button class="btn btn-sm join-item {endian === 'LE' ? 'btn-primary' : ''}" onclick={() => (endian = 'LE')}>Little-endian</button>
				</div>
				<span class="text-base-content/70 text-xs">{endian === 'BE' ? 'Java ByteBuffer 기본, 네트워크 순서' : 'x86 메모리, C#/BinaryWriter'}</span>
			</div>
		{/if}

		{#if !result.ok}
			<div role="alert" class="alert alert-error alert-soft text-sm" id="error">{result.error}</div>
		{:else if result.note}
			<p class="text-base-content/70 text-sm" id="note">{result.note}</p>
		{/if}
	</div>
</section>

{#if result.ok}
	<section class="panel">
		<div class="card-body">
			<div class="flex items-center gap-2">
				<h2 class="card-title">바이트</h2>
				<span class="badge badge-primary badge-soft byte-len">{bytes.length} bytes</span>
				<span class="flex-1"></span>
				{#if kind !== 'bytes'}<button class="btn btn-sm btn-ghost" onclick={useAsInput}>이 바이트를 해석하기 →</button>{/if}
			</div>
			<table class="table table-sm">
				<tbody>
					{#each outputs as o (o.id)}
						<tr>
							<th class="w-32 whitespace-nowrap">{o.label}</th>
							<td class="out-{o.id} font-mono text-sm break-all">{o.value}</td>
							<td class="w-px"><CopyButton text={o.value} /></td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>

	<section class="panel">
		<div class="card-body">
			<h2 class="card-title">해석</h2>
			<table class="table table-sm">
				<thead><tr><th class="w-44">문자열로</th><th>결과</th></tr></thead>
				<tbody>
					{#each textViews as t (t.id)}
						<tr>
							<th class="whitespace-nowrap">{t.label}</th>
							<td class="text-{t.id} font-mono text-sm break-all whitespace-pre-wrap">
								{#if t.value === null}<span class="text-base-content/70 italic">유효하지 않은 바이트열</span>{:else}{t.value}{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
			{#if numViews.length}
				<table class="table table-sm">
					<thead><tr><th class="w-44">숫자로</th><th>Big-endian</th><th>Little-endian</th></tr></thead>
					<tbody>
						{#each numViews as r (r.label)}
							<tr>
								<th class="whitespace-nowrap">{r.label}</th>
								<td class="num-be font-mono text-sm break-all">{r.be}</td>
								<td class="num-le font-mono text-sm break-all">{r.le}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{:else if bytes.length}
				<p class="text-base-content/70 text-sm">길이가 1·2·4·8바이트일 때 정수·실수·타임스탬프 해석을 보여줍니다.</p>
			{/if}
			{#if bytes.length}
				<details class="collapse collapse-arrow bg-base-200" open={bytes.length > 16}>
					<summary class="collapse-title text-sm font-medium">Hex dump</summary>
					<div class="collapse-content">
						<pre class="hexdump overflow-x-auto font-mono text-xs leading-5">{#each dump as l (l.off)}<span class="text-base-content/70">{l.off}</span>  {l.hex}  <span class="text-base-content/70">|{l.ascii}|</span>
{/each}{#if bytes.length > 4096}<span class="text-base-content/70">… (처음 4 KiB만 표시)</span>{/if}</pre>
					</div>
				</details>
			{/if}
		</div>
	</section>
{/if}

<section class="panel" aria-labelledby="rx-h">
	<div class="card-body gap-3">
		<h2 class="card-title" id="rx-h">진법 변환</h2>
		<div class="flex flex-wrap items-end gap-3">
			<label class="flex min-w-64 flex-1 flex-col gap-1 text-sm"><span>수 <span class="text-base-content/60">(0x·0o·0b 접두어, 밑줄 _, 음수, 크기 제한 없음)</span></span><input id="rx-in" class="input w-full font-mono" bind:value={rxIn} spellcheck="false" /></label>
			<label class="flex flex-col gap-1 text-sm"><span>읽을 진법</span>
				<select class="select w-36" bind:value={rxBase} id="rx-base">
					<option value="auto">자동 (접두어)</option>
					{#each [2, 8, 10, 16, 36] as b (b)}<option value={b}>{b}진</option>{/each}
				</select>
			</label>
		</div>
		{#if rx && !rx.ok}
			<p class="text-error text-sm" role="alert" id="rx-error">{rx.error}</p>
		{:else if rx?.ok}
			{#each rx.notes as n (n)}<p class="text-warning text-sm">{n}</p>{/each}
			<table class="table-sm table" id="rx-table">
				<tbody>
					{#each RX_ROWS as [b, label, g] (b)}
						{const v = $derived(RX.toRadix(rx.value, b))}
						<tr><th class="w-24">{label}</th><td class="font-mono break-all">{b === 10 ? RX.group(v, 3, ',') : RX.group(v, g)}</td><td class="w-10"><CopyButton text={v} /></td></tr>
					{/each}
					<tr>
						<th><select class="select select-xs w-20" bind:value={rxCustom} aria-label="다른 진법">{#each Array.from({ length: 35 }, (_, i) => i + 2) as b (b)}<option value={b}>{b}진</option>{/each}</select></th>
						<td class="font-mono break-all" id="rx-custom">{RX.toRadix(rx.value, rxCustom)}</td>
						<td><CopyButton text={RX.toRadix(rx.value, rxCustom)} /></td>
					</tr>
				</tbody>
			</table>
			<div class="overflow-x-auto">
				<table class="table-xs table" id="rx-twos">
					<thead><tr><th>비트</th><th>부호 없는 값</th><th>부호 있는 값 (2의 보수)</th><th>16진</th></tr></thead>
					<tbody>
						{#each [8, 16, 32, 64] as n (n)}
							{const t = $derived(RX.twosComplement(rx.value, n))}
							<tr class={t.fits ? '' : 'text-base-content/70 italic'}>
								<td>{n}{t.fits ? '' : ' (넘침, 아래 비트만)'}</td>
								<td class="font-mono">{t.unsigned}</td>
								<td class="font-mono">{t.signed}</td>
								<td class="font-mono">{RX.group(t.unsigned.toString(16).padStart(n / 4, '0'), 4)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="text-base-content/70 text-xs">
				{#each RX.literals(rx.value) as l, i (l.lang)}{i ? ' · ' : ''}{l.lang} <code>{l.code}</code>{/each}
			</p>
		{/if}
		<p class="text-base-content/70 text-xs">Python <code>format()</code>·<code>int(s, base)</code> 와 Java <code>BigInteger.toString(radix)</code>·<code>Long.toHexString</code> 이 낸 값으로 맞춰 봤습니다.</p>
	</div>
</section>
