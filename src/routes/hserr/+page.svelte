<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import DropZone from '#lib/DropZone.svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import FindingList from '#lib/FindingList.svelte';
	import * as H from '#lib/hserr.js';

	const MAX_FILE = 50 * 1024 * 1024;
	let text = $state('');
	let fileName = $state('');
	let loadError = $state('');
	let mask = $state(true);
	let javaOnly = $state(false);

	async function onFiles(files: File[]) {
		const f = files[0];
		loadError = '';
		if (f.size > MAX_FILE) {
			loadError = '50MB 보다 큰 파일은 hs_err 로그가 아닐 가능성이 큽니다.';
			return;
		}
		try {
			text = await f.text();
			fileName = f.name;
		} catch (e) {
			loadError = '파일을 읽지 못했습니다: ' + (e as Error).message;
		}
	}
	async function loadSample(which: 'NATIVE' | 'OOM' | 'JIT' | 'JDK8_WINDOWS') {
		const S = await import('#lib/hserr-samples.js');
		fileName = '';
		text = S[which];
	}

	type Parsed = { h: H.HsErr; r: H.Report } | { error: string };
	const parsed = $derived.by((): Parsed | null => {
		if (!text.trim()) return null;
		try {
			const h = H.parseHsErr(text);
			return { h, r: H.analyzeHsErr(h) };
		} catch (e) {
			return { error: (e as Error).message };
		}
	});
	const ok = $derived(parsed && 'h' in parsed ? parsed : null);
	const parseError = $derived(parsed && 'error' in parsed ? parsed.error : '');
	const mk = $derived((s: string) => (mask ? H.maskText(s) : s));
	const summary = $derived(ok ? H.summaryText(ok.h, ok.r, mask) : '');
	const frames = $derived(ok ? (javaOnly || !ok.h.nativeFrames.length ? ok.h.javaFrames : ok.h.nativeFrames) : []);

	const KIND_BADGE: Record<H.FrameKind, string> = { C: 'badge-warning badge-outline', J: 'badge-primary badge-outline', A: 'badge-primary badge-outline', j: 'badge-primary badge-soft', V: 'badge-error badge-outline', v: 'badge-ghost' };
	const LIB_LABEL: Record<H.LibKind, string> = { jdk: 'JDK', system: '시스템', third: '외부' };
	const KIND_TEXT: Record<H.HsErr['kind'], string> = { signal: '신호 (크래시)', oom: '네이티브 메모리 부족', internal: 'JVM 내부 오류', unknown: '알 수 없음' };
	const fmtMB = (k: number) => (k >= 1048576 ? `${(k / 1048576).toFixed(1)}GB` : `${Math.round(k / 1024)}MB`);

	onHandoff('hserr', (h) => {
		fileName = '';
		text = h.text;
	});
</script>

<h1 class="page-title">JVM 크래시 로그 (hs_err) 분석</h1>
<p class="page-lead">
	JVM 이 죽을 때 남기는 <code>hs_err_pid&lt;pid&gt;.log</code> 를 읽어 어디서(네이티브 라이브러리·JVM·JIT 코드) 어떤 오류(SIGSEGV·네이티브 메모리 부족·내부 오류)로 죽었는지와 가능한 원인을 짚습니다. JDK 8 ~ 25, Linux·Windows·macOS. 로그는 브라우저 밖으로 나가지
	않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">hs_err 로그</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('NATIVE')}>예시: 네이티브 라이브러리</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('OOM')}>예시: 컨테이너 메모리 부족</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('JIT')}>예시: JIT 코드</button>
				<button class="btn btn-xs btn-soft" onclick={() => loadSample('JDK8_WINDOWS')}>예시: JDK 8 Windows GC</button>
			</div>
		</div>
		<BigText class="textarea h-40 w-full font-mono text-xs" bind:value={text} spellcheck="false" aria-label="hs_err 로그" placeholder={'#\n# A fatal error has been detected by the Java Runtime Environment:\n#\n#  SIGSEGV (0xb) at pc=0x00007f…, pid=1, tid=87\n…'} />
		<DropZone onfiles={onFiles} accept=".log,.txt" label="또는 hs_err_pid*.log 파일을 끌어다 놓기" />
		{#if fileName}<p class="text-base-content/70 text-xs">파일: <span class="font-mono">{fileName}</span></p>{/if}
		{#if loadError}<div role="alert" class="alert alert-error alert-soft text-sm">{loadError}</div>{/if}
		<details class="text-base-content/70 text-xs">
			<summary class="cursor-pointer">hs_err 파일은 어디에 있나</summary>
			<div class="mt-2 flex flex-col gap-1">
				<p>기본은 JVM 의 작업 폴더(현재 디렉터리)의 <code>hs_err_pid&lt;pid&gt;.log</code>. 쓸 수 없으면 <code>/tmp</code>(Windows 는 <code>%TEMP%</code>).</p>
				<p>위치 지정: <code>-XX:ErrorFile=/var/log/app/hs_err_pid%p.log</code> — 컨테이너는 재시작하면 지워지므로 볼륨에 남기세요.</p>
				<p>쿠버네티스 파드가 종료 코드 134(SIGABRT)·139(SIGSEGV)로 재시작됐다면 이 파일이 남았을 가능성이 큽니다.</p>
			</div>
		</details>
	</div>
</section>

{#if parseError}
	<div role="alert" class="alert alert-error alert-soft mb-4 text-sm">{parseError}</div>
{:else if ok}
	{const { h, r } = $derived(ok)}
	<div role="status" class="alert {r.findings[0]?.level === 'error' ? 'alert-error' : 'alert-warning'} alert-soft mb-4 text-base font-semibold break-all">{mk(r.headline)}</div>

	<section class="panel" aria-labelledby="sum-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="sum-h" class="font-semibold">요약</h2>
				<label class="ml-auto flex cursor-pointer items-center gap-2 text-sm" title="경로의 사용자 이름, -D…password= 같은 값"><input type="checkbox" class="toggle toggle-sm" bind:checked={mask} />사용자 이름·비밀번호 값 가리기</label>
			</div>
			<dl class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
				<div class="stat-tile"><dt>종류</dt><dd>{KIND_TEXT[h.kind]}{h.signal ? ` · ${h.signal}` : ''}</dd></div>
				{#if h.jreVersion}<div class="stat-tile"><dt>JDK</dt><dd class="break-all">{h.jreVersion}</dd></div>{/if}
				{#if h.gc}<div class="stat-tile"><dt>GC</dt><dd>{h.gc}</dd></div>{/if}
				{#if h.elapsedS !== undefined}<div class="stat-tile"><dt>가동 시간</dt><dd>{H.uptimeText(h.elapsedS)}</dd></div>{/if}
				{#if h.heapMaxMB}<div class="stat-tile"><dt>최대 힙</dt><dd>{h.heapMaxMB.toLocaleString()}MB</dd></div>{/if}
				{#if h.heap}<div class="stat-tile"><dt>힙 사용 / 확보</dt><dd>{fmtMB(h.heap.usedK)} / {fmtMB(h.heap.totalK)}</dd></div>{/if}
				{#if h.threads !== undefined}<div class="stat-tile"><dt>Java 스레드</dt><dd class={{ 'text-warning': h.threads >= 500 }}>{h.threads.toLocaleString()}개</dd></div>{/if}
				{#if h.container?.limitK !== undefined}<div class="stat-tile"><dt>컨테이너 메모리 한도</dt><dd>{fmtMB(h.container.limitK)}{h.container.usageK !== undefined ? ` (사용 ${Math.round((h.container.usageK / h.container.limitK) * 100)}%)` : ''}</dd></div>{/if}
			</dl>
			<p class="text-base-content/70 text-sm break-all">
				{[h.platform, h.os ? mk(h.os) : '', h.host ? mk(h.host) : ''].filter(Boolean).join(' · ')}{h.pid !== undefined ? ` · PID ${h.pid}` : ''}{h.time ? ` · ${h.time}` : ''}
			</p>
		</div>
	</section>

	<section class="panel" aria-labelledby="dx-h">
		<div class="card-body gap-3">
			<h2 id="dx-h" class="font-semibold">진단</h2>
			<FindingList findings={r.findings} {mk} factsLabel="로그에서 확인됨" />
		</div>
	</section>

	{#if h.nativeFrames.length || h.javaFrames.length}
		<section class="panel" aria-labelledby="st-h">
			<div class="card-body gap-2">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="st-h" class="font-semibold">스택</h2>
					{#if h.thread}<span class="text-base-content/70 text-sm break-all">{h.thread.type}{h.thread.name ? ` "${mk(h.thread.name)}"` : ''}{h.thread.state ? ` · ${h.thread.state}` : ''}{h.thread.daemon ? ' · daemon' : ''}</span>{/if}
					{#if h.nativeFrames.length && h.javaFrames.length}
						<label class="ml-auto flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={javaOnly} />Java 프레임만</label>
					{/if}
				</div>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 표는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<div class="max-h-[28rem] overflow-auto" tabindex="0" role="region" aria-label="스택 표">
					<table class="table-sm table">
						<thead><tr><th class="w-8">#</th><th class="w-24">종류</th><th>위치</th></tr></thead>
						<tbody>
							{#each frames as f, i (i)}
								{const lk = $derived(f.kind === 'C' && f.lib ? H.libKind(f.lib, h.libs.find((p) => p.endsWith(f.lib!))) : undefined)}
								<tr class={f.text === h.problematic?.text ? 'bg-error/10' : ''}>
									<td class="tabular-nums">{i}</td>
									<td class="whitespace-nowrap"><span class="badge badge-xs {KIND_BADGE[f.kind]}" title={f.kind}>{H.KIND_LABEL[f.kind]}</span>{#if lk}<span class="badge badge-xs ml-1 {lk === 'third' ? 'badge-warning' : 'badge-ghost'}">{LIB_LABEL[lk]}</span>{/if}</td>
									<td class="font-mono text-xs break-all">{mk(f.text)}{#if f.text === h.problematic?.text}<span class="badge badge-xs badge-error ml-2">문제 프레임</span>{/if}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<p class="text-base-content/60 text-xs">
					네이티브(C)는 OS·JNI 라이브러리, JVM(V)은 libjvm·jvm.dll 안, JIT 코드(J)는 컴파일된 Java 메서드, 인터프리터(j)는 아직 컴파일되지 않은 Java 메서드, JVM 스텁(v)은 JVM 이 만든 작은 코드 조각입니다. 같은 스택을 Java 로만 보려면 위 토글을 켜세요.
				</p>
			</div>
		</section>
	{/if}

	{#if h.commandLine || h.jvmArgs}
		<section class="panel" aria-labelledby="arg-h">
			<div class="card-body gap-2">
				<h2 id="arg-h" class="font-semibold">실행 인자</h2>
				<p class="font-mono text-xs break-all">{mk(h.commandLine ?? [h.jvmArgs, h.javaCommand].filter(Boolean).join(' '))}</p>
				{#if H.hasSecrets(h) && !mask}<div role="alert" class="alert alert-warning alert-soft text-sm">실행 인자에 비밀번호·토큰 같은 값이 있습니다. 공유하기 전에 가리기를 켜세요.</div>{/if}
			</div>
		</section>
	{/if}

	<section class="panel" aria-labelledby="sh-h">
		<div class="card-body gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="sh-h" class="font-semibold">공유용 요약</h2>
				<span class="text-base-content/60 text-xs">{mask ? '사용자 이름·비밀번호 값을 가렸습니다' : '가리지 않았습니다'}</span>
				<div class="ml-auto"><CopyButton text={summary} /></div>
			</div>
			<textarea class="textarea h-48 w-full font-mono text-xs" readonly value={summary} aria-label="공유용 요약"></textarea>
			<p class="text-base-content/60 text-xs">
				hs_err 파일 원본에는 환경 변수{h.env ? '(이 파일에도 있음)' : ''}·레지스터·메모리 내용이 담깁니다. 다른 사람에게는 원본보다 이 요약을 먼저 보내세요(환경 변수·레지스터는 넣지 않았습니다).
			</p>
		</div>
	</section>
{/if}

<style>
	.stat-tile {
		border: 1px solid color-mix(in oklab, var(--color-base-content) 12%, transparent);
		border-radius: var(--radius-box);
		padding: 0.5rem 0.75rem;
	}
	.stat-tile dt {
		font-size: 0.75rem;
		color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
	}
	.stat-tile dd {
		font-size: 1.05rem;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
</style>
