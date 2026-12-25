<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import DropZone from '#lib/DropZone.svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import FindingList from '#lib/FindingList.svelte';
	import { parsePdb } from '#lib/pdb.js';
	import { onHandoff, onFileHandoff } from '#lib/handoff.js';
	import { formatBytes } from '#lib/utils.js';
	import * as D from '#lib/dmp.js';
	import type { Dump, Report, KernelDump, Finding, Module } from '#lib/dmp.js';

	type Tab = 'file' | 'text';
	let tab = $state<Tab>('file');
	urlTab(['file', 'text'], () => tab, (t) => (tab = t));
	let fileName = $state('');
	let busy = $state(false);
	let error = $state('');
	let dump = $state<Dump | null>(null);
	let report = $state<Report | null>(null);
	let kernel = $state<{ k: KernelDump; headline: string; findings: Finding[] } | null>(null);
	let text = $state('');
	let mask = $state(true);
	let maskBuild = $state(false);
	let modFilter = $state<'interesting' | 'all'>('interesting');
	let modQuery = $state('');
	let threadSort = $state<'order' | 'cpu'>('order');
	let source: D.Source | null = null;
	let maps = $state<D.SymMap[]>([]);
	let mapError = $state('');
	let threadStack = $state<{ id: number; frames: D.Frame[] } | null>(null);
	let allScans = $state(false);

	let symLoading = $state('');
	async function addMaps(files: File[]) {
		mapError = '';
		const bad: string[] = [];
		for (const f of files) {
			let m: D.SymMap | undefined;
			const head = new TextDecoder('latin1').decode(new Uint8Array(await f.slice(0, 32).arrayBuffer()));
			if (/\.pdb$/i.test(f.name) || head.startsWith('Microsoft C/C++') || head.startsWith('BSJB')) {
				symLoading = f.name;
				try {
					m = await parsePdb(D.blobSource(f), f.name);
				} catch (e) {
					bad.push(`${f.name}: ${(e as Error).message}`);
				} finally {
					symLoading = '';
				}
			} else {
				m = D.parseMap(await f.text());
				if (!m) bad.push(`${f.name}: MSVC 링커 .map 형식이 아닙니다`);
			}
			if (m) maps = [...maps.filter((x) => !(x.kind === m.kind && x.name === m.name && x.guid === m.guid)), m];
		}
		if (bad.length) mapError = bad.join('\n');
	}
	async function showStack(t: D.Thread) {
		if (!dump || !source) return;
		if (threadStack?.id === t.id) {
			threadStack = null;
			return;
		}
		threadStack = { id: t.id, frames: await D.walkStack(source, dump, t, t.id === dump.exception?.threadId ? dump.exception.ctx : undefined) };
	}

	onFileHandoff('dmp', (h) => open(h.file));
	async function open(f: File) {
		error = '';
		dump = null;
		threadStack = null;
		report = null;
		kernel = null;
		fileName = f.name;
		busy = true;
		try {
			const src = D.blobSource(f);
			source = src;
			const head = await src.read(0, 8);
			if (D.isMinidump(head)) {
				dump = await D.parseMinidump(src);
				report = D.analyzeDump(dump);
			} else if (D.isKernelDump(head)) {
				const k = await D.parseKernelDump(src);
				kernel = { k, ...D.analyzeKernel(k) };
			} else if (f.size < 2 * 1024 * 1024) {
				const b = new Uint8Array(await f.arrayBuffer());
				const s = b[0] === 0xff && b[1] === 0xfe ? new TextDecoder('utf-16le').decode(b) : new TextDecoder().decode(b);
				if (D.parseCrashText(s)) {
					text = s;
					tab = 'text';
				} else error = '.dmp(minidump·커널 덤프)나 Report.wer 파일이 아닙니다';
			} else error = '.dmp(minidump·커널 덤프) 파일이 아닙니다';
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
	}

	async function loadSample(id: string) {
		const m = await import('#lib/dmp-samples.js');
		text = m.SAMPLES.find((s) => s.id === id)!.text;
	}

	onHandoff('dmp', (h) => {
		tab = 'text';
		text = h.text;
	});

	const mk = $derived.by(() => {
		const bm = maskBuild && dump ? D.buildPathMasker(dump) : (s: string) => s;
		return (s: string) => bm(mask ? D.maskPath(s) : s);
	});
	const textCrash = $derived(text.trim() ? D.parseCrashText(text) : undefined);
	const textResult = $derived(textCrash ? D.analyzeText(textCrash) : null);
	const main = $derived(dump?.modules.find((m) => m.kind === 'main'));
	const regs = $derived(dump?.exception?.ctx ?? report?.crashThread?.ctx);
	const modules = $derived.by(() => {
		if (!dump) return [];
		const q = modQuery.trim().toLowerCase();
		return dump.modules.filter((m) => (modFilter === 'all' || m.kind !== 'system' || m === report?.faultModule) && (!q || m.path.toLowerCase().includes(q) || (m.role ?? '').toLowerCase().includes(q)));
	});
	const threads = $derived.by(() => {
		if (!dump) return [];
		const ts = [...dump.threads];
		if (threadSort === 'cpu') ts.sort((a, b) => (b.userSec ?? 0) + (b.kernelSec ?? 0) - (a.userSec ?? 0) - (a.kernelSec ?? 0));
		return ts;
	});
	const hasCpu = $derived(!!dump?.threads.some((t) => t.userSec !== undefined));
	const summary = $derived(dump && report ? D.summaryText(dump, report, mask, maps, maskBuild) : '');
	const maskedNote = $derived(mask && maskBuild ? '경로의 사용자 이름과 PDB 빌드 경로를 가렸습니다' : mask ? '경로의 사용자 이름을 가렸습니다' : maskBuild ? 'PDB 빌드 경로를 가렸습니다' : '경로를 그대로 담았습니다');
	const sym = (d: Dump, a: bigint) => D.symbolize(d, maps, a) ?? D.where(d, a);
	const HOW_BADGE: Record<D.FrameHow, string> = { ip: 'badge-error', ebp: 'badge-success badge-outline', lr: 'badge-success badge-outline', scan: 'badge-ghost' };
	const KIND_BADGE: Record<Module['kind'], string> = { main: 'badge-primary', app: 'badge-primary badge-outline', shared: 'badge-info badge-outline', system: 'badge-ghost', other: 'badge-warning badge-outline' };
	const ALERT: Record<string, string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info', success: 'alert-success' };
	const when = (sec: number) => new Date(sec * 1000).toLocaleString();
	const dur = (s: number) => (s >= 3600 ? `${(s / 3600).toFixed(1)}시간` : s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`);
	const sec = (s?: number) => (s === undefined ? '' : s.toFixed(s < 10 ? 2 : 1));
	const AV: Record<number, string> = { 0: '읽기', 1: '쓰기', 8: '실행' };
</script>

<h1 class="page-title">Windows 덤프 (.dmp) 분석</h1>
<p class="page-lead">
	프로그램이 죽을 때 남은 <strong>.dmp</strong> 파일(WER·작업 관리자·procdump·Crashpad 미니덤프, 전체 덤프)을 넣으면 예외 코드를 풀이하고, 어느 모듈의 어디(모듈+오프셋)에서 죽었는지와 그 모듈이 앱·Windows·외부 DLL(보안 프로그램·오버레이·그래픽 드라이버) 중 무엇인지 짚습니다. C++ 예외는 메모리가 담긴 덤프면 예외 타입과 <code>what()</code> 메시지까지 읽고, 블루스크린 덤프는 버그체크 코드를 풀이합니다. 덤프가 없으면 이벤트 뷰어의 Application Error·.NET Runtime 기록이나 Report.wer 글을 붙여 넣어도 됩니다. 수 GB 덤프도 필요한 부분만 읽으며, 파일은 브라우저 밖으로 나가지 않습니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" aria-selected={tab === 'file'} class={['tab', { 'tab-active': tab === 'file' }]} onclick={() => (tab = 'file')}>.dmp 파일</button>
	<button role="tab" aria-selected={tab === 'text'} class={['tab', { 'tab-active': tab === 'text' }]} onclick={() => (tab = 'text')}>크래시 기록 (이벤트 뷰어 · WER)</button>
</div>

{#if tab === 'file'}
	<section class="panel" aria-labelledby="in-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="in-h" class="font-semibold">덤프 파일</h2>
				<div class="ml-auto flex flex-wrap items-center gap-4">
					<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={mask} />경로의 사용자 이름 가리기</label>
					<label class="flex cursor-pointer items-center gap-2 text-sm" title="PDB 경로의 드라이브·폴더(빌드 서버 구조)를 지우고 파일 이름만 남김"><input type="checkbox" class="toggle toggle-sm" bind:checked={maskBuild} />PDB 빌드 경로 가리기</label>
				</div>
			</div>
			<DropZone onfiles={(f) => open(f[0])} accept=".dmp,.mdmp,.hdmp,.wer,.txt" label=".dmp 파일을 끌어다 놓거나 클릭해서 선택 (Report.wer 도 됨)" />
			{#if busy}<div class="flex items-center gap-2 text-sm"><span class="loading loading-spinner loading-sm"></span>{fileName} 읽는 중</div>{/if}
			{#if error}<div role="alert" class="alert alert-error alert-soft text-sm">{error}</div>{/if}
			<details class="text-sm">
				<summary class="cursor-pointer">덤프는 어디에 있나 · 어떻게 받나</summary>
				<ul class="mt-2 list-disc space-y-1 pl-5">
					<li>WER 이 남긴 것: <code>%LOCALAPPDATA%\CrashDumps</code>, <code>C:\ProgramData\Microsoft\Windows\WER\ReportArchive</code> · <code>ReportQueue</code> (폴더 안 .dmp·.mdmp·Report.wer)</li>
					<li>블루스크린: <code>C:\Windows\Minidump\*.dmp</code>, <code>C:\Windows\MEMORY.DMP</code></li>
					<li>응답 없음·CPU 100%: 작업 관리자 → 세부 정보 → 프로세스 오른쪽 클릭 → <strong>덤프 파일 만들기</strong> (32비트 앱은 <code>C:\Windows\SysWOW64\taskmgr.exe</code> 로)</li>
					<li>다음 크래시를 전체 덤프로: <code>procdump -ma -e -x C:\dumps 앱이름.exe</code> (Sysinternals) 또는 레지스트리 <code>HKLM\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps\앱이름.exe</code> 에 <code>DumpType=2</code></li>
				</ul>
				<p class="text-base-content/70 mt-2 text-xs">PDB 는 읽지 않습니다: 호출 스택은 심볼 없이 추정하고(32비트는 EBP 체인, 그 밖은 스택 스캔), 함수 이름은 같은 빌드의 링커 .map 파일을 넣을 때만 붙습니다. 정확한 스택·소스 줄은 진단마다 붙은 WinDbg 명령으로 이어 가세요.</p>
			</details>
		</div>
	</section>

	{#if kernel}
		<section class="panel" aria-labelledby="k-h">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-baseline gap-2">
					<h2 id="k-h" class="font-semibold break-all">{fileName}</h2>
					<span class="badge badge-neutral badge-sm">커널 덤프 (블루스크린)</span>
				</div>
				<div role="status" class="alert alert-error alert-soft text-base font-semibold">{kernel.headline}</div>
				<FindingList findings={kernel.findings} factsLabel="덤프에서 확인됨" />
			</div>
		</section>
	{/if}

	{#if dump && report}
		{const d = $derived(dump)}
		{const r = $derived(report)}
		{#snippet stackTable(list: D.Frame[])}
			{const v = $derived(D.visibleFrames(list, allScans))}
			<table class="table-xs table">
				<thead><tr><th>#</th><th>위치</th><th>근거</th><th>스택 주소</th></tr></thead>
				<tbody>
					{#each v.shown as { f, i } (i)}
						{const m = $derived(D.moduleAt(d, f.addr))}
						<tr class={f.how === 'scan' ? 'text-base-content/60' : ''}>
							<td class="tabular-nums">{i}</td>
							<td class="font-mono break-all">{sym(d, f.addr)}{#if m && m.kind !== 'system' && !m.role}<span class="badge badge-xs badge-primary badge-outline ml-1">{D.KIND_LABEL[m.kind]}</span>{/if}</td>
							<td class="whitespace-nowrap"><span class="badge badge-xs whitespace-nowrap {HOW_BADGE[f.how]}">{D.HOW_LABEL[f.how]}</span></td>
							<td class="font-mono">{f.sp !== undefined ? D.hex(f.sp, d.ptr * 2) : ''}</td>
						</tr>
					{/each}
				</tbody>
			</table>
			{#if v.hidden}<p class="text-base-content/60 mt-1 text-xs">스캔 후보 {v.hidden}개를 숨겼습니다 (체인 프레임 사이의 후보, 같은 주소 되풀이). 위의 <strong>스캔 후보 모두 보기</strong>로 펼칠 수 있습니다.</p>{/if}
		{/snippet}
		<section class="panel" aria-labelledby="sum-h">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-baseline gap-2">
					<h2 id="sum-h" class="font-semibold break-all">{fileName}</h2>
					<span class="badge badge-neutral badge-sm">{r.kind}</span>
					{#if d.crashpad}<span class="badge badge-ghost badge-sm">Crashpad</span>{/if}
					{#if d.breakpad}<span class="badge badge-ghost badge-sm">Breakpad</span>{/if}
					<span class="text-base-content/70 text-xs">{formatBytes(d.fileSize)} · 메모리 {formatBytes(d.memoryBytes)} · 스트림 {d.streams.length}개</span>
				</div>
				<div role="status" class="alert {ALERT[r.level]} alert-soft text-base font-semibold break-all">{mk(r.headline)}</div>
				<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
					<dt class="text-base-content/70">덤프 시각</dt><dd>{when(d.time)}</dd>
					{#if main}<dt class="text-base-content/70">프로세스</dt><dd class="break-all"><span class="font-mono">{main.name}</span>{main.version ? ` ${main.version}` : ''}{d.pid ? ` · PID ${d.pid}` : ''}{r.uptimeSec !== undefined ? ` · 시작 뒤 ${dur(r.uptimeSec)}` : ''}{d.userSec !== undefined ? ` · CPU 사용자 ${d.userSec}초·커널 ${d.kernelSec}초` : ''}</dd>{/if}
					{#if main}<dt class="text-base-content/70">경로</dt><dd class="font-mono text-xs break-all">{mk(main.path)}</dd>{/if}
					{#if d.sys}<dt class="text-base-content/70">OS</dt><dd>{d.sys.os} ({d.sys.major}.{d.sys.minor}.{d.sys.build}{d.sys.csd ? ` ${d.sys.csd}` : ''}) · {d.sys.arch}{d.wow64 ? ' (32비트 프로세스를 64비트 도구로 덤프)' : d.wow64Process ? ' (64비트 Windows 위 32비트 프로세스)' : ''} · CPU {d.sys.cpus}개</dd>{/if}
					<dt class="text-base-content/70">스레드·모듈</dt><dd>스레드 {d.threads.length}개 · 모듈 {d.modules.length}개{d.unloaded.length ? ` · 언로드된 모듈 ${d.unloaded.length}개` : ''}{d.handles ? ` · 핸들 ${d.handles.total.toLocaleString()}개` : ''}</dd>
					{#if d.comments.length}<dt class="text-base-content/70">주석</dt><dd class="break-all whitespace-pre-wrap">{mk(d.comments.join('\n'))}</dd>{/if}
				</dl>
				<details class="text-xs">
					<summary class="cursor-pointer text-base-content/70 hover:text-base-content">덤프 플래그 · 스트림 (펼치기)</summary>
					<p class="mt-1 font-mono break-all">{D.hex(d.flags)} {d.flagNames.join(' | ') || '(MiniDumpNormal)'}</p>
					<p class="mt-1 font-mono break-all">{d.streams.map((s) => `${s.name}(${formatBytes(s.size)})`).join(', ')}</p>
				</details>
			</div>
		</section>

		<section class="panel" aria-labelledby="dx-h">
			<div class="card-body gap-3">
				<h2 id="dx-h" class="font-semibold">진단</h2>
				<FindingList findings={r.findings} {mk} factsLabel="덤프에서 확인됨" />
			</div>
		</section>

		{#if d.exception}
			{const e = $derived(d.exception)}
			<section class="panel" aria-labelledby="ex-h">
				<div class="card-body gap-3">
					<h2 id="ex-h" class="font-semibold">예외</h2>
					<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
						<dt class="text-base-content/70">코드</dt><dd><span class="font-mono">{D.hex(e.code, 8)}</span> {D.excName(e.code)}</dd>
						<dt class="text-base-content/70">주소</dt><dd class="font-mono break-all">{D.hex(e.address, d.ptr * 2)} = {D.where(d, e.address)}</dd>
						<dt class="text-base-content/70">스레드</dt><dd class="font-mono">{e.threadId} ({D.hex(e.threadId)}){r.crashThread?.name ? ` "${r.crashThread.name}"` : ''}</dd>
						<dt class="text-base-content/70">플래그</dt><dd class="font-mono">{D.hex(e.flags)}{e.flags & 1 ? ' (이어갈 수 없음)' : ''}</dd>
						{#if e.params.length}
							<dt class="text-base-content/70">인자</dt>
							<dd class="font-mono text-xs break-all">
								{#each e.params as p, i (i)}<div>[{i}] {D.hex(p, d.ptr * 2)}{#if e.code === 0xc0000005 && i === 0} ({AV[Number(p)] ?? '?'}){:else if e.code === 0xc0000005 && i === 1} (대상 주소{D.moduleAt(d, p) ? ` = ${D.where(d, p)}` : ''}){:else if e.code === 0xc0000409 && i === 0} ({D.FAST_FAIL[Number(p)]?.[0] ?? 'fail-fast 코드'}){/if}</div>{/each}
							</dd>
						{/if}
						{#if d.cpp?.types.length}<dt class="text-base-content/70">C++ 타입</dt><dd class="font-mono break-all">{d.cpp.types.join(' → ')}</dd>{/if}
						{#if d.cpp?.message !== undefined}<dt class="text-base-content/70">what()</dt><dd class="font-mono break-all">{d.cpp.message}</dd>{/if}
					</dl>
					{#if regs}
						<div>
							<h3 class="mb-1 text-xs font-semibold">레지스터 (예외 순간)</h3>
							<div class="grid gap-x-4 gap-y-0.5 font-mono text-xs sm:grid-cols-2 lg:grid-cols-4">
								{#each regs.list as [k, v] (k)}<div><span class="text-base-content/70 inline-block w-8">{k}</span> {D.hex(v, d.ptr * 2)}</div>{/each}
							</div>
						</div>
					{/if}
				</div>
			</section>
		{/if}

		<section class="panel" aria-labelledby="st-h">
			<div class="card-body gap-2">
				<div class="flex flex-wrap items-baseline gap-2">
					<h2 id="st-h" class="font-semibold">호출 스택 (추정)</h2>
					{#if d.crashStackThread !== undefined}<span class="text-base-content/70 text-xs">스레드 {d.crashStackThread}{d.exception ? ' · 예외 순간' : ' · 첫 스레드'}</span>{/if}
					<label class="ml-auto flex cursor-pointer items-center gap-2 text-xs"><input type="checkbox" class="toggle toggle-xs" bind:checked={allScans} />스캔 후보 모두 보기</label>
				</div>
				{#if d.crashStack.length > 1}
					<div class="max-h-[28rem] overflow-auto">{@render stackTable(d.crashStack)}</div>
				{:else}
					<p class="text-base-content/70 text-sm">덤프에 이 스레드의 스택 메모리가 없어 추정하지 못했습니다.</p>
				{/if}
				<p class="text-base-content/60 text-xs">심볼 없이 찾은 후보입니다. <strong>EBP 체인</strong>(32비트)은 프레임 포인터를 따라간 것이라 꽤 믿을 만하고, <strong>스캔</strong>은 스택에서 코드 주소처럼 보이는 값을 모은 것이라 지난 호출의 찌꺼기·함수 포인터가 섞입니다. 정확한 스택은 PDB 를 지정한 WinDbg 의 <code>.ecxr; kP</code> 로 확인하세요.</p>
				{#if D.scanOnly64(d)}
					<p class="text-base-content/60 text-xs">이 덤프는 64비트 미니덤프인데 모듈 코드(전체 메모리·WithCodeSegs)가 없어, 함수마다의 스택 풀기 정보(.pdata)를 읽을 수 없습니다. 그래서 스캔 후보만 보여 줍니다. 어느 모듈들이 관여했는지까지는 참고할 만하지만 순서·호출 관계는 보장되지 않습니다. 정확한 스택은 WinDbg 에서 심볼 서버(<code>.symfix; .reload</code>)를 켜고 <code>.ecxr; kP</code> 로 보세요. 심볼 서버가 바이너리와 PDB 를 받아 풀어 줍니다.</p>
				{/if}
				<div class="border-base-300 mt-1 border-t pt-2">
					<h3 class="mb-1 text-xs font-semibold">함수 이름 붙이기: PDB·링커 .map 파일 (선택)</h3>
					<DropZone onfiles={addMaps} multiple accept=".pdb,.map,.txt" label="같은 빌드의 .pdb 나 .map 파일을 끌어다 놓기 (여러 개 가능, 브라우저 안에서만 읽음)" />
					{#if symLoading}<p class="text-base-content/70 mt-2 text-xs" role="status"><span class="loading loading-spinner loading-xs"></span> {symLoading} 읽는 중…</p>{/if}
					{#if mapError}<div role="alert" class="alert alert-warning alert-soft mt-2 text-sm whitespace-pre-line">{mapError}</div>{/if}
					{#if maps.length}
						<ul class="mt-2 space-y-0.5 text-xs">
							{#each maps as m (`${m.kind}:${m.name}:${m.guid ?? ''}`)}
								{const mod = $derived(D.mapModule(d, m))}
								<li class="flex flex-wrap items-center gap-2">
									<span class="font-mono">{m.name}.{m.kind === 'pdb' ? 'pdb' : 'map'}</span><span class="text-base-content/60">함수 {m.syms.length.toLocaleString()}개</span>
									{#if !mod}<span class="badge badge-xs badge-warning">이 덤프에 없는 모듈</span>
									{:else if m.kind === 'pdb'}
										{const pm = $derived(D.pdbMatch(mod, m))}
										{#if pm === 'ok'}<span class="badge badge-xs badge-success">{mod.name} 와 맞음 (GUID+Age)</span>
										{:else if pm === 'age'}<span class="badge badge-xs badge-warning">{mod.name} 와 GUID 는 같고 Age 가 다름 ({m.age} ≠ 모듈 {mod.pdb?.age}): 다시 링크한 PDB, 이름이 틀릴 수 있음</span>
										{:else if pm === 'guid'}<span class="badge badge-xs badge-error">다른 빌드: GUID {m.guid} ≠ 모듈 {mod.pdb?.guid}, 이름을 붙이지 않음</span>
										{:else}<span class="badge badge-xs badge-error">{mod.name} 에 PDB 정보가 없어 같은 빌드인지 모름, 이름을 붙이지 않음</span>{/if}
									{:else if m.timestamp !== undefined && m.timestamp !== mod.timestamp}<span class="badge badge-xs badge-error">다른 빌드: 타임스탬프 {D.hex(m.timestamp, 8)} ≠ 모듈 {D.hex(mod.timestamp, 8)}, 이름이 틀릴 수 있음</span>
									{:else}<span class="badge badge-xs badge-success">{mod.name} 와 맞음</span>{/if}
									<button class="btn btn-ghost btn-xs" onclick={() => (maps = maps.filter((x) => x !== m))}>빼기</button>
								</li>
							{/each}
						</ul>
					{/if}
					<p class="text-base-content/60 mt-1 text-xs"><strong>PDB</strong>: 모듈 표의 GUID+Age 가 같은 빌드의 것을 넣으세요. 직접 빌드한 앱은 빌드 출력 폴더에, Windows·Office 모듈은 Windows 에서 <code>symchk /id 덤프파일.dmp /s SRV*C:\Symbols*https://msdl.microsoft.com/download/symbols</code> 로 받은 <code>C:\Symbols</code> 아래에 있습니다(공개 PDB 라 함수 이름까지). 함수 이름만 읽고 소스 줄 번호는 읽지 않습니다. <strong>.map</strong>: Visual Studio 프로젝트 속성 → 링커 → 디버깅 → <strong>맵 파일 생성</strong>(<code>/MAP</code>).</p>
				</div>
			</div>
		</section>

		{#if d.threads.length}
			<section class="panel" aria-labelledby="th-h">
				<div class="card-body gap-2">
					<div class="flex flex-wrap items-center gap-2">
						<h2 id="th-h" class="font-semibold">스레드 {d.threads.length}개</h2>
						{#if hasCpu}
							<div class="join ml-auto" role="group" aria-label="정렬">
								<button class="btn btn-xs join-item {threadSort === 'order' ? 'btn-active' : ''}" onclick={() => (threadSort = 'order')}>순서</button>
								<button class="btn btn-xs join-item {threadSort === 'cpu' ? 'btn-active' : ''}" onclick={() => (threadSort = 'cpu')}>CPU 시간</button>
							</div>
						{/if}
					</div>
					<div class="max-h-[28rem] overflow-auto">
						<table class="table-xs table">
							<thead><tr><th>ID</th><th>이름</th><th>지금 위치 (IP)</th>{#if hasCpu}<th>시작 위치</th><th class="text-right">사용자 초</th><th class="text-right">커널 초</th>{/if}<th class="text-right">일시 정지</th><th>첫 앱 코드</th><th></th></tr></thead>
							<tbody>
								{#each threads as t (t.id)}
									<tr class={t.id === d.exception?.threadId ? 'bg-error/10' : ''}>
										<td class="font-mono">{t.id} <span class="text-base-content/60">{D.hex(t.id)}</span>{#if t.id === d.exception?.threadId}<span class="badge badge-error badge-xs ml-1">예외</span>{/if}</td>
										<td class="break-all">{t.name ?? ''}</td>
										<td class="font-mono break-all">{t.ctx ? sym(d, t.ctx.ip) : ''}</td>
										{#if hasCpu}<td class="font-mono break-all">{t.start ? D.where(d, t.start) : ''}</td><td class="text-right tabular-nums">{sec(t.userSec)}</td><td class="text-right tabular-nums">{sec(t.kernelSec)}</td>{/if}
										<td class="text-right tabular-nums">{t.suspend || ''}</td>
										<td class="font-mono break-all">{#if t.firstOwn}{sym(d, t.firstOwn.addr)}{#if t.firstOwn.how === 'scan'}<span class="badge badge-ghost badge-xs ml-1 font-sans">추정</span>{/if}{/if}</td>
										<td><button class="btn btn-ghost btn-xs" onclick={() => showStack(t)} disabled={!t.stackSize}>{threadStack?.id === t.id ? '접기' : '스택'}</button></td>
									</tr>
									{#if threadStack?.id === t.id}
										<tr><td colspan="9" class="bg-base-200/50">{#if threadStack.frames.length > 1}{@render stackTable(threadStack.frames)}{:else}<span class="text-base-content/70">스택 메모리가 없어 추정하지 못했습니다.</span>{/if}</td></tr>
									{/if}
								{/each}
							</tbody>
						</table>
					</div>
					<p class="text-base-content/60 text-xs">예외 스레드의 "지금 위치"는 덤프를 쓰던 순간(예외 처리 중)이라 예외 주소와 다를 수 있습니다. 예외 순간은 위 레지스터를 보세요.</p>
				</div>
			</section>
		{/if}

		<section class="panel" aria-labelledby="mod-h">
			<div class="card-body gap-2">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="mod-h" class="font-semibold">모듈 {d.modules.length}개</h2>
					<div class="join" role="group" aria-label="모듈 거르기">
						<button class="btn btn-xs join-item {modFilter === 'interesting' ? 'btn-active' : ''}" onclick={() => (modFilter = 'interesting')}>앱·외부만</button>
						<button class="btn btn-xs join-item {modFilter === 'all' ? 'btn-active' : ''}" onclick={() => (modFilter = 'all')}>전체</button>
					</div>
					<input class="input input-xs ml-auto w-56 font-mono" placeholder="이름·경로·역할 찾기" bind:value={modQuery} aria-label="모듈 찾기" />
				</div>
				<div class="max-h-[32rem] overflow-auto">
					<table class="table-xs table">
						<thead><tr><th>이름</th><th>구분</th><th>버전</th><th>기준 주소</th><th class="text-right">크기</th><th>PDB (GUID+Age)</th><th>경로</th></tr></thead>
						<tbody>
							{#each modules as m (m.base)}
								<tr class={m === r.faultModule ? 'bg-error/10' : ''}>
									<td class="font-mono break-all">{m.name}{#if m === r.faultModule}<span class="badge badge-error badge-xs ml-1">예외</span>{/if}{#if m.role}<div class="text-base-content/60 font-sans text-[11px]">{m.role}</div>{/if}</td>
									<td class="whitespace-nowrap"><span class="badge badge-xs whitespace-nowrap {KIND_BADGE[m.kind]}">{D.KIND_LABEL[m.kind]}</span></td>
									<td class="font-mono">{m.version ?? ''}</td>
									<td class="font-mono">{D.hex(m.base, d.ptr * 2)}</td>
									<td class="text-right tabular-nums">{formatBytes(m.size)}</td>
									<td class="font-mono text-[11px] break-all">{#if m.pdb}{mk(m.pdb.file)}<div class="text-base-content/60">{m.pdb.key}</div>{/if}</td>
									<td class="font-mono text-[11px] break-all">{mk(m.path)}</td>
								</tr>
							{:else}<tr><td colspan="7" class="text-base-content/70">없습니다.</td></tr>{/each}
						</tbody>
					</table>
				</div>
				{#if d.unloaded.length}
					<details class="text-sm">
						<summary class="cursor-pointer">언로드된 모듈 {d.unloaded.length}개</summary>
						<table class="table-xs mt-1 table">
							<tbody>{#each d.unloaded as u, i (i)}<tr><td class="font-mono">{u.name}</td><td class="font-mono">{D.hex(u.base, d.ptr * 2)}</td><td class="text-right tabular-nums">{formatBytes(u.size)}</td><td class="font-mono text-[11px] break-all">{mk(u.path)}</td></tr>{/each}</tbody>
						</table>
					</details>
				{/if}
				<p class="text-base-content/60 text-xs">PDB 의 GUID+Age 는 심볼 서버에서 그 빌드의 PDB 를 찾는 열쇠입니다 (<code>symchk</code>·빌드 보관소에서 같은 값인지 확인).</p>
			</div>
		</section>

		{#if d.handles}
			<section class="panel" aria-labelledby="h-h">
				<div class="card-body gap-2">
					<h2 id="h-h" class="font-semibold">핸들 {d.handles.total.toLocaleString()}개</h2>
					<table class="table-xs table w-auto">
						<tbody>{#each d.handles.byType.slice(0, 20) as [k, n] (k)}<tr><td>{k}</td><td class="text-right tabular-nums">{n.toLocaleString()}</td></tr>{/each}</tbody>
					</table>
				</div>
			</section>
		{/if}

		<section class="panel" aria-labelledby="sh-h">
			<div class="card-body gap-2">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="sh-h" class="font-semibold">공유용 요약</h2>
					<span class="text-base-content/60 text-xs">{maskedNote}</span>
					<div class="ml-auto"><CopyButton text={summary} /></div>
				</div>
				<textarea class="textarea h-48 w-full font-mono text-xs" readonly value={summary} aria-label="공유용 요약"></textarea>
				<p class="text-base-content/60 text-xs">덤프 파일 자체에는 프로세스 메모리(입력한 글·토큰·경로)가 담길 수 있습니다. 다른 사람에게는 파일보다 이 요약을 먼저 보내세요.</p>
			</div>
		</section>
	{/if}
{:else}
	<section class="panel" aria-labelledby="tx-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="tx-h" class="font-semibold">크래시 기록</h2>
				<div class="ml-auto flex flex-wrap gap-1.5">
					{#each [['heap', '이벤트 1000: 힙 손상'], ['av-ko', '이벤트 1000 (한국어)'], ['net', '이벤트 1026: .NET'], ['wer', 'Report.wer']] as [id, label] (id)}
						<button class="btn btn-xs btn-soft" onclick={() => loadSample(id)}>예시: {label}</button>
					{/each}
				</div>
			</div>
			<textarea class="textarea h-48 w-full font-mono text-xs" bind:value={text} spellcheck="false" aria-label="크래시 기록" placeholder={'이벤트 뷰어 → Windows 로그 → 응용 프로그램에서 Application Error(1000)·.NET Runtime(1026) 이벤트의 "일반" 탭 글, 또는 Report.wer 내용을 붙여 넣으세요.\n\nFaulting application name: app.exe, version: 1.0.0.0, time stamp: 0x...\nFaulting module name: ntdll.dll, ...\nException code: 0xc0000374'}></textarea>
			<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={mask} />경로의 사용자 이름 가리기</label>
			{#if textResult}
				<div role="status" class="alert {textResult.findings[0]?.level === 'error' ? 'alert-error' : textResult.findings[0]?.level === 'info' ? 'alert-info' : 'alert-warning'} alert-soft text-base font-semibold break-all">{mk(textResult.headline)}</div>
				<FindingList findings={textResult.findings} {mk} factsLabel="기록에서 확인됨" />
				{#if textCrash?.dotnet?.stack.length}
					<details class="text-xs">
						<summary class="text-base-content/70 hover:text-base-content cursor-pointer">.NET 스택 {textCrash.dotnet.stack.length}줄 (펼치기)</summary>
						<ol class="mt-1 list-decimal space-y-0.5 pl-6 font-mono break-all">
							{#each textCrash.dotnet.stack as line, i (i)}<li class={/^(System|Microsoft|MS|Windows|Mono|DynamicClass|Internal)\./.test(line) ? 'text-base-content/60' : 'font-semibold'}>{line}</li>{/each}
						</ol>
					</details>
				{/if}
			{:else if text.trim()}
				<p class="text-base-content/70 text-sm">Application Error(1000)·Windows Error Reporting(1001)·.NET Runtime(1026) 이벤트나 Report.wer 형식을 찾지 못했습니다.</p>
			{/if}
		</div>
	</section>
{/if}
