<script lang="ts">
	import { takeHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import DropZone from '#lib/DropZone.svelte';
	import * as B from '#lib/reqbook.js';
	import * as C from '#lib/curl.js';
	import type { Workspace, Request, Folder, Collection, Auth, Body, RawLang, Node } from '#lib/reqbook.js';
	import KvTable from './KvTable.svelte';
	import Tree from './Tree.svelte';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import LibraryBig from '@lucide/svelte/icons/library-big';
	import FilePlus from '@lucide/svelte/icons/file-plus';
	import FolderPlus from '@lucide/svelte/icons/folder-plus';
	import Copy from '@lucide/svelte/icons/copy';
	import Trash from '@lucide/svelte/icons/trash';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import Search from '@lucide/svelte/icons/search';
	import Upload from '@lucide/svelte/icons/upload';
	import Download from '@lucide/svelte/icons/download';
	import Settings from '@lucide/svelte/icons/settings';

	let ws = $state<Workspace>(B.emptyWorkspace());
	let loaded = $state(false);
	let saveFailed = $state(false);
	type View = { kind: 'node' } | { kind: 'env'; id: string } | { kind: 'import' } | { kind: 'export' };
	let view = $state<View>({ kind: 'node' });

	let importText = $state('');
	let harAll = $state(false);

	onMount(() => {
		ws = B.loadWorkspace() ?? B.sampleWorkspace();
		const inc = sessionStorage.getItem('requests-incoming');
		if (inc) {
			sessionStorage.removeItem('requests-incoming');
			importText = inc;
			view = { kind: 'import' };
		}
		// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
		const h = takeHandoff('requests');
		if (h) {
			importText = h.text;
			view = { kind: 'import' };
		}
		loaded = true;
	});
	let saveTimer: ReturnType<typeof setTimeout>;
	$effect(() => {
		const snap = JSON.stringify(ws);
		if (!loaded) return;
		clearTimeout(saveTimer);
		saveTimer = setTimeout(() => (saveFailed = !B.saveWorkspace(JSON.parse(snap))), 300);
	});

	// ── 선택 ──
	const path = $derived(ws.selected ? B.findPath(ws, ws.selected) : undefined);
	const node = $derived(path?.[path.length - 1]);
	const col = $derived(path?.[0] as Collection | undefined);
	const scope = $derived(B.varScope(ws, col));
	const known = $derived(new Set(scope.keys()));
	function select(id: string) {
		ws.selected = id;
		view = { kind: 'node' };
		const p = B.findPath(ws, id);
		// 조상 폴더 펼치기
		for (const n of p?.slice(0, -1) ?? []) if (!ws.open.includes(n.id)) ws.open.push(n.id);
	}

	// ── 찾기 ──
	let q = $state('');
	const matchIds = $derived.by(() => {
		const s = q.trim().toLowerCase();
		if (!s) return undefined;
		const ids = new Set<string>();
		for (const c of ws.collections)
			for (const { req, path: p } of B.walkRequests(c.items, [c]))
				if (req.name.toLowerCase().includes(s) || req.url.toLowerCase().includes(s) || req.method.toLowerCase() === s) {
					ids.add(req.id);
					p.forEach((n) => ids.add(n.id));
				}
		return ids;
	});
	const match = $derived(matchIds ? (id: string) => matchIds.has(id) : undefined);

	// ── 트리 편집 ──
	/** 새 항목을 넣을 곳: 선택한 모음·폴더 안, 요청이면 그 부모 */
	function container(): Collection | Folder | undefined {
		if (!path) return ws.collections[0];
		const n = path[path.length - 1];
		if (n.kind !== 'request') return n;
		return path[path.length - 2] as Collection | Folder;
	}
	function addRequest() {
		let c = container();
		if (!c) { c = B.newCollection('내 API'); ws.collections.push(c); }
		const r = B.newRequest();
		const idx = node?.kind === 'request' ? c.items.findIndex((x) => x.id === node.id) + 1 : c.items.length;
		c.items.splice(idx, 0, r);
		select(r.id);
		reqTab = 'query';
	}
	function addFolder() {
		let c = container();
		if (!c) { c = B.newCollection('내 API'); ws.collections.push(c); }
		const f = B.newFolder();
		c.items.push(f);
		if (!ws.open.includes(c.id)) ws.open.push(c.id);
		select(f.id);
	}
	function addCollection() {
		const c = B.newCollection();
		ws.collections.push(c);
		ws.open.push(c.id);
		select(c.id);
	}
	function duplicate() {
		if (!node || !path) return;
		const copy = B.cloneNode($state.snapshot(node) as Node);
		copy.name = `${copy.name} 사본`;
		if (copy.kind === 'collection') ws.collections.splice(ws.collections.findIndex((c) => c.id === node.id) + 1, 0, copy);
		else {
			const parent = path[path.length - 2] as Collection | Folder;
			parent.items.splice(parent.items.findIndex((x) => x.id === node.id) + 1, 0, copy);
		}
		select(copy.id);
	}
	function removeSel() {
		if (!node) return;
		const what = node.kind === 'request' ? `요청 "${node.name}"` : `${node.kind === 'folder' ? '폴더' : '모음'} "${node.name}" 과 안의 요청 ${B.countRequests(node.items)}개`;
		if (!confirm(`${what}을(를) 지울까요? 되돌릴 수 없습니다.`)) return;
		const parent = path && path.length >= 2 ? path[path.length - 2] : undefined;
		B.removeNode(ws, node.id);
		ws.selected = parent?.id ?? ws.collections[0]?.id;
	}
	const move = (dir: -1 | 1) => node && B.moveNode(ws, node.id, dir);

	// ── 요청 편집 ──
	let reqTab = $state<'query' | 'headers' | 'body' | 'auth' | 'settings' | 'desc'>('query');
	const req = $derived(node?.kind === 'request' ? node : undefined);
	const fullUrl = $derived(req ? B.joinUrl(req.url, req.query) : '');
	function onUrl(v: string) {
		if (!req) return;
		const { url, query } = B.splitUrl(v);
		req.url = url;
		const off = req.query.filter((x) => !x.on);
		// 꺼 둔 줄과 설명은 남긴다
		req.query = [...query.map((x) => { const desc = req.query.find((o) => o.on && o.key === x.key)?.desc; return desc ? { ...x, desc } : x; }), ...off];
	}
	/** 본문 방식을 바꿔도 이전 내용을 이번 방문 동안 기억 */
	const bodyStash = new Map<string, Body>();
	function setBodyMode(mode: Body['mode']) {
		if (!req || req.body.mode === mode) return;
		bodyStash.set(`${req.id}:${req.body.mode}`, $state.snapshot(req.body) as Body);
		const prev = bodyStash.get(`${req.id}:${mode}`);
		req.body = prev ?? (mode === 'none' ? { mode } : mode === 'raw' ? { mode, lang: 'json', text: '' } : mode === 'file' ? { mode, path: '' } : { mode, fields: [] });
	}
	let jsonErr = $state('');
	function prettyBody() {
		if (req?.body.mode !== 'raw') return;
		// {{변수}} 는 따옴표 밖에 있을 수 있어 잠시 문자열로 바꿔 정리한다
		const vars: string[] = [];
		const masked = req.body.text.replace(/\{\{[^{}]+\}\}/g, (m, off: number, s: string) => {
			vars.push(m);
			const inStr = (s.slice(0, off).match(/(?<!\\)"/g)?.length ?? 0) % 2 === 1;
			return inStr ? `__V${vars.length - 1}__` : `"__V${vars.length - 1}__RAW"`;
		});
		try {
			const out = JSON.stringify(JSON.parse(masked), null, 2).replace(/"__V(\d+)__RAW"/g, (_m, i) => vars[+i]).replace(/__V(\d+)__/g, (_m, i) => vars[+i]);
			req.body.text = out;
			jsonErr = '';
		} catch (e) {
			jsonErr = (e as Error).message;
		}
	}
	const AUTH_LABEL: Record<Auth['type'], string> = { inherit: '위에서 물려받기', none: '없음', bearer: 'Bearer 토큰', basic: 'Basic (아이디·비밀번호)', apikey: 'API 키' };
	function setAuth(target: { auth: Auth }, type: Auth['type']) {
		const a = target.auth;
		target.auth = type === 'bearer' ? { type, token: a.type === 'bearer' ? a.token : '' } : type === 'basic' ? { type, user: '', pass: '' } : type === 'apikey' ? { type, key: 'X-API-Key', value: '', in: 'header' } : { type };
	}
	const eff = $derived(path ? B.effectiveAuth(path) : undefined);

	// ── 코드 ──
	let target = $state<C.Target>('curl');
	let resolveVars = $state(true);
	let maskOn = $state(false);
	let jsonObject = $state(true);
	const built = $derived(req && loaded ? B.buildReq(ws, req.id, resolveVars) : undefined);
	const code = $derived.by(() => {
		if (!built) return '';
		try {
			const c = C.generate(built.req, target, { jsonObject });
			return maskOn ? B.maskSecrets(c, built.secrets) : c;
		} catch (e) {
			return `// ${(e as Error).message}`;
		}
	});
	const curlV = $derived(built ? C.toCurl(B.buildReq(ws, req!.id, true)!.req).replace(/^curl /, 'curl -v ') : '');
	function openInConvert() {
		if (!built) return;
		sessionStorage.setItem('curl-incoming', C.toCurl(built.req));
		goto(resolve('/curl'));
	}

	// ── 가져오기 ──
	const preview = $derived.by(() => {
		if (!importText.trim()) return null;
		try {
			return { ok: true as const, r: B.importAny(importText, { harAll }) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});
	async function readFile(f: File) {
		importText = await f.text();
	}
	// OpenAPI 문서를 주소에서 받기 (서버가 CORS 를 허용해야 한다)
	let docUrl = $state('');
	let fetching = $state(false);
	let fetchError = $state('');
	async function fetchDoc() {
		fetchError = '';
		const u = docUrl.trim();
		if (!u) return;
		fetching = true;
		try {
			const res = await fetch(u, { headers: { Accept: 'application/json, application/yaml;q=0.9, */*;q=0.5' } });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			importText = await res.text();
		} catch (e) {
			const m = (e as Error).message;
			fetchError = /HTTP \d/.test(m)
				? `서버가 ${m} 로 응답했습니다. 주소(springdoc 기본은 /v3/api-docs)를 확인하세요.`
				: `받지 못했습니다 (${m}). 대개 서버가 이 사이트의 요청을 CORS 로 막은 것입니다. 브라우저에서 그 주소를 열어 나온 내용을 아래에 붙여 넣거나, 파일로 저장해 올리세요. https 페이지에서 http 주소는 localhost 만 받을 수 있습니다.`;
		} finally {
			fetching = false;
		}
	}
	function doImport() {
		if (!preview?.ok) return;
		const r = B.importAny(importText, { harAll });
		ws.collections.push(...r.collections);
		ws.envs.push(...r.envs);
		if (!ws.activeEnv && r.envs[0]) ws.activeEnv = r.envs[0].id;
		const first = r.collections[0];
		if (first) {
			ws.open.push(first.id);
			const fr = [...B.walkRequests(first.items)][0];
			select(fr?.req.id ?? first.id);
		} else if (r.envs[0]) view = { kind: 'env', id: r.envs[0].id };
		importText = '';
	}

	// ── 내보내기 ──
	let withSecrets = $state(false);
	function download(name: string, text: string) {
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
		a.download = name;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	}
	const fileName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'export';
	function resetSample() {
		if (!confirm('지금 저장된 모음과 환경을 모두 지우고 예시로 되돌릴까요?')) return;
		ws = B.sampleWorkspace();
		view = { kind: 'node' };
	}
	function clearAll() {
		if (!confirm('모음과 환경을 모두 지울까요? 되돌릴 수 없습니다. (먼저 내보내기로 백업해 두세요)')) return;
		ws = B.emptyWorkspace();
		view = { kind: 'node' };
	}

	const env = $derived.by(() => { const v = view; return v.kind === 'env' ? ws.envs.find((e) => e.id === v.id) : undefined; });
	function addEnv() {
		const e = { id: B.newId(), name: '새 환경', vars: [B.kv('baseUrl', 'http://localhost:8080')] };
		ws.envs.push(e);
		view = { kind: 'env', id: e.id };
	}
	function removeEnv(id: string) {
		const e = ws.envs.find((x) => x.id === id);
		if (!e || !confirm(`환경 "${e.name}"을(를) 지울까요?`)) return;
		ws.envs = ws.envs.filter((x) => x.id !== id);
		if (ws.activeEnv === id) ws.activeEnv = ws.envs[0]?.id;
		view = { kind: 'node' };
	}

	const METHOD_CLS: Record<string, string> = { GET: 'text-success', POST: 'text-warning', PUT: 'text-info', PATCH: 'text-secondary', DELETE: 'text-error' };
	const crumbs = $derived(path?.slice(0, -1) ?? []);
	const storageKb = $derived(loaded ? Math.round(JSON.stringify(ws).length / 1024) : 0);
</script>

<h1 class="page-title">API 요청 모음</h1>
<p class="page-lead">
	Postman 처럼 요청을 폼으로 편집하고 <code>{'{{변수}}'}</code> 를 환경(로컬·운영 등)별로 바꿔 끼우며 폴더로 모아 둡니다. 보내지는 않고 curl·fetch·Java·Python 코드로 뽑아 줍니다 — 터미널에서 <code>curl -v</code> 로 실행한 결과는
	<a class="link" href="{resolve('/curl')}#verbose">curl -v 분석</a>에 붙여 넣으세요. Postman·Insomnia 내보내기 파일, 브라우저 HAR, OpenAPI(Swagger) 문서를 가져오고, Postman 형식으로 내보냅니다. 모든 내용은 이 브라우저(localStorage)에만 저장됩니다.
</p>

<div class="grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
	<!-- 모음 트리 -->
	<aside class="panel mb-0" aria-label="요청 모음">
		<div class="card-body gap-2 p-3">
			<div class="flex items-center gap-1">
				<label class="text-base-content/70 shrink-0 text-xs" for="env-sel">환경</label>
				<select id="env-sel" class="select select-xs min-w-0 flex-1" bind:value={ws.activeEnv}>
					<option value={undefined}>(없음)</option>
					{#each ws.envs as e (e.id)}<option value={e.id}>{e.name}</option>{/each}
				</select>
				<button class="btn btn-ghost btn-xs btn-square" onclick={() => (ws.activeEnv ? (view = { kind: 'env', id: ws.activeEnv }) : addEnv())} aria-label="환경 편집" title="환경 편집"><Settings size={14} /></button>
			</div>
			<div class="flex flex-wrap gap-1 border-base-300 border-b pb-2" role="toolbar" aria-label="모음 편집">
				<button class="btn btn-ghost btn-xs btn-square" onclick={addRequest} title="요청 추가" aria-label="요청 추가"><FilePlus size={14} /></button>
				<button class="btn btn-ghost btn-xs btn-square" onclick={addFolder} title="폴더 추가" aria-label="폴더 추가"><FolderPlus size={14} /></button>
				<button class="btn btn-ghost btn-xs btn-square" onclick={addCollection} title="모음 추가" aria-label="모음 추가"><LibraryBig size={14} /></button>
				<span class="divider divider-horizontal mx-0"></span>
				<button class="btn btn-ghost btn-xs btn-square" onclick={duplicate} disabled={!node} title="복제" aria-label="복제"><Copy size={14} /></button>
				<button class="btn btn-ghost btn-xs btn-square" onclick={() => move(-1)} disabled={!node} title="위로" aria-label="위로"><ArrowUp size={14} /></button>
				<button class="btn btn-ghost btn-xs btn-square" onclick={() => move(1)} disabled={!node} title="아래로" aria-label="아래로"><ArrowDown size={14} /></button>
				<button class="btn btn-ghost btn-xs btn-square ml-auto" onclick={removeSel} disabled={!node} title="지우기" aria-label="지우기"><Trash size={14} /></button>
			</div>
			<label class="input input-xs w-full">
				<Search size={12} class="opacity-60" />
				<input type="search" bind:value={q} placeholder="이름·주소로 찾기" aria-label="요청 찾기" />
			</label>
			<div class="max-h-[60vh] overflow-auto lg:max-h-[calc(100vh-18rem)]" role="tree" aria-label="모음">
				{#each ws.collections as c (c.id)}
					{#if !match || match(c.id)}
						{@const open = ws.open.includes(c.id) || !!match}
						<div role="treeitem" aria-selected={ws.selected === c.id} aria-expanded={open}>
							<div class="rounded-field flex items-center gap-1 pr-1 {ws.selected === c.id ? 'bg-primary/15' : 'hover:bg-base-200'}">
								<button class="btn btn-ghost btn-xs btn-square" onclick={() => (ws.open = open ? ws.open.filter((x) => x !== c.id) : [...ws.open, c.id])} aria-label={open ? '접기' : '펼치기'}>{#if open}<ChevronDown size={12} />{:else}<ChevronRight size={12} />{/if}</button>
								<button class="flex min-w-0 flex-1 items-center gap-1 py-1 text-left text-sm font-semibold" onclick={() => select(c.id)}>
									<LibraryBig size={14} class="text-base-content/60 shrink-0" /><span class="truncate">{c.name}</span>
									<span class="text-base-content/50 ml-auto text-xs font-normal">{B.countRequests(c.items)}</span>
								</button>
							</div>
							{#if open}<Tree items={c.items} {ws} {match} onselect={select} />{/if}
						</div>
					{/if}
				{:else}
					<p class="text-base-content/60 p-2 text-sm">모음이 없습니다. 요청을 추가하거나 가져오세요.</p>
				{/each}
				{#if match && !matchIds?.size}<p class="text-base-content/60 p-2 text-sm">찾는 요청이 없습니다.</p>{/if}
			</div>
			<div class="border-base-300 flex flex-wrap gap-1 border-t pt-2">
				<button class="btn btn-xs {view.kind === 'import' ? 'btn-primary' : 'btn-soft'}" onclick={() => (view = { kind: 'import' })}><Upload size={12} />가져오기</button>
				<button class="btn btn-xs {view.kind === 'export' ? 'btn-primary' : 'btn-soft'}" onclick={() => (view = { kind: 'export' })}><Download size={12} />내보내기</button>
			</div>
			<p class="text-base-content/60 text-xs">{saveFailed ? '⚠ 저장하지 못했습니다 (저장 공간이 꽉 찼거나 막힘). 내보내기로 백업하세요.' : `이 브라우저에 자동 저장 · ${storageKb}KB`}</p>
		</div>
	</aside>

	<div class="min-w-0">
		{#if !loaded}
			<div class="panel"><div class="card-body"><span class="loading loading-spinner loading-sm"></span></div></div>
		{:else if view.kind === 'import'}
			<section class="panel" aria-labelledby="imp-h">
				<div class="card-body gap-3">
					<h2 id="imp-h" class="font-semibold">가져오기</h2>
					<p class="text-base-content/70 text-sm">Postman Collection v2.0·v2.1, Postman 환경, Insomnia v4 내보내기, 브라우저 HAR(개발자 도구 Network → 모두 HAR 로 저장), OpenAPI 3.x·Swagger 2.0(JSON·YAML), curl 명령(빈 줄로 여러 개), 이 도구의 내보내기 파일을 읽습니다. 파일은 브라우저 밖으로 나가지 않습니다.</p>
					<DropZone onfiles={(f) => readFile(f[0])} accept=".json,.har,.txt,.yaml,.yml,.postman_collection,.postman_environment" label="파일을 끌어다 놓거나 클릭해서 선택 (.json · .har · .yaml)" />
					<div class="flex flex-wrap items-center gap-2">
						<input class="input input-sm min-w-0 flex-1 font-mono" bind:value={docUrl} placeholder="OpenAPI 문서 주소 (예: http://localhost:8080/v3/api-docs)" aria-label="OpenAPI 문서 주소" onkeydown={(e) => e.key === 'Enter' && fetchDoc()} />
						<button class="btn btn-sm" onclick={fetchDoc} disabled={fetching || !docUrl.trim()}>{#if fetching}<span class="loading loading-spinner loading-xs"></span>{/if}주소에서 받기</button>
					</div>
					{#if fetchError}<div role="alert" class="alert alert-warning alert-soft text-sm">{fetchError}</div>{/if}
					<textarea class="textarea h-48 w-full font-mono text-xs" bind:value={importText} spellcheck="false" aria-label="가져올 내용" placeholder={'또는 여기에 붙여 넣기\n\ncurl -H \'Accept: application/json\' https://api.example.com/v1/users'}></textarea>
					{#if preview && !preview.ok}
						<div role="alert" class="alert alert-error alert-soft text-sm">{preview.error}</div>
					{:else if preview?.ok}
						{@const r = preview.r}
						<div class="bg-base-200 rounded-box p-3 text-sm">
							<div class="font-semibold">{r.kind}</div>
							<ul class="mt-1 list-disc pl-5">
								{#each r.collections as c (c.id)}<li>모음 <strong>{c.name}</strong>: 요청 {B.countRequests(c.items)}개{c.vars.length ? `, 변수 ${c.vars.length}개` : ''}</li>{/each}
								{#each r.envs as e (e.id)}<li>환경 <strong>{e.name}</strong>: 변수 {e.vars.length}개</li>{/each}
							</ul>
							{#if r.warnings.length}
								<ul class="text-warning-content mt-2 list-disc space-y-0.5 pl-5 text-xs">
									{#each r.warnings as w, i (i)}<li>{w}</li>{/each}
								</ul>
							{/if}
						</div>
						{#if r.kind === 'HAR'}
							<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={harAll} />정적 파일(이미지·CSS·JS)도 가져오기</label>
						{/if}
						<div><button class="btn btn-primary btn-sm" onclick={doImport}>가져오기</button></div>
					{/if}
				</div>
			</section>
		{:else if view.kind === 'export'}
			<section class="panel" aria-labelledby="exp-h">
				<div class="card-body gap-3">
					<h2 id="exp-h" class="font-semibold">내보내기 · 백업</h2>
					<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={withSecrets} />비밀 값도 넣기 <span class="text-base-content/60 text-xs">(끄면 "비밀"로 표시한 변수의 값을 비워서 내보냄 — 팀과 공유할 때)</span></label>
					<div class="flex flex-col gap-2">
						<div class="flex flex-wrap items-center gap-2">
							<button class="btn btn-sm btn-primary" onclick={() => download(`toolmini-requests-${new Date().toISOString().slice(0, 10)}.json`, B.exportBook($state.snapshot(ws) as Workspace, { secrets: withSecrets }))} disabled={!ws.collections.length && !ws.envs.length}><Download size={14} />전체 백업 (이 도구 형식)</button>
							<span class="text-base-content/60 text-xs">모든 모음과 환경. 다른 브라우저에서 "가져오기"로 그대로 복원합니다.</span>
						</div>
						<h3 class="mt-2 text-sm font-semibold">Postman 으로</h3>
						{#each ws.collections as c (c.id)}
							<div class="flex flex-wrap items-center gap-2 text-sm">
								<button class="btn btn-xs btn-soft" onclick={() => download(`${fileName(c.name)}.postman_collection.json`, B.exportPostman($state.snapshot(c) as Collection, { secrets: withSecrets }))}>Collection v2.1</button>
								<span>{c.name} <span class="text-base-content/60">· 요청 {B.countRequests(c.items)}개</span></span>
							</div>
						{/each}
						{#each ws.envs as e (e.id)}
							<div class="flex flex-wrap items-center gap-2 text-sm">
								<button class="btn btn-xs btn-soft" onclick={() => download(`${fileName(e.name)}.postman_environment.json`, B.exportPostmanEnv($state.snapshot(e), { secrets: withSecrets }))}>환경</button>
								<span>{e.name} <span class="text-base-content/60">· 변수 {e.vars.length}개</span></span>
							</div>
						{/each}
						<h3 class="mt-2 text-sm font-semibold">초기화</h3>
						<div class="flex flex-wrap gap-2">
							<button class="btn btn-xs btn-ghost border-base-300" onclick={resetSample}>예시로 되돌리기</button>
							<button class="btn btn-xs btn-ghost border-error text-error" onclick={clearAll}>모두 지우기</button>
						</div>
					</div>
				</div>
			</section>
		{:else if view.kind === 'env' && env}
			<section class="panel" aria-labelledby="env-h">
				<div class="card-body gap-3">
					<div class="flex flex-wrap items-center gap-2">
						<h2 id="env-h" class="sr-only">환경 편집</h2>
						<span class="text-base-content/60 text-sm">환경</span>
						<input class="input input-sm font-semibold" bind:value={env.name} aria-label="환경 이름" />
						{#if ws.activeEnv === env.id}<span class="badge badge-primary badge-sm">사용 중</span>{:else}<button class="btn btn-xs btn-soft" onclick={() => (ws.activeEnv = env.id)}>이 환경 사용</button>{/if}
						<div class="ml-auto flex gap-1">
							<button class="btn btn-xs btn-ghost border-base-300" onclick={addEnv}>+ 새 환경</button>
							<button class="btn btn-xs btn-ghost border-base-300" onclick={() => { const c = { ...structuredClone($state.snapshot(env)), id: B.newId(), name: env.name + ' 사본' }; ws.envs.push(c); view = { kind: 'env', id: c.id }; }}>복제</button>
							<button class="btn btn-xs btn-ghost text-error" onclick={() => removeEnv(env.id)}>지우기</button>
						</div>
					</div>
					<div class="flex flex-wrap gap-1">
						{#each ws.envs as e (e.id)}<button class="btn btn-xs {e.id === env.id ? 'btn-active' : 'btn-ghost'}" onclick={() => (view = { kind: 'env', id: e.id })}>{e.name}</button>{/each}
					</div>
					<KvTable bind:rows={env.vars} label="변수 — 요청에서 {'{{이름}}'} 으로 씀. 모음 변수보다 먼저 적용" keyPh="이름" valuePh="값" secrets />
				</div>
			</section>
		{:else if node?.kind === 'collection' || node?.kind === 'folder'}
			{@const n = node}
			<section class="panel" aria-labelledby="node-h">
				<div class="card-body gap-3">
					<h2 id="node-h" class="sr-only">{n.kind === 'collection' ? '모음' : '폴더'} 설정</h2>
					{#if crumbs.length}<div class="text-base-content/60 text-xs">{crumbs.map((c) => c.name).join(' / ')}</div>{/if}
					<div class="flex flex-wrap items-center gap-2">
						<span class="badge badge-ghost">{n.kind === 'collection' ? '모음' : '폴더'}</span>
						<input class="input input-sm min-w-0 flex-1 font-semibold" bind:value={n.name} aria-label="이름" />
						<span class="text-base-content/60 text-sm">요청 {B.countRequests(n.items)}개</span>
					</div>
					{#if n.kind === 'collection'}
						<KvTable bind:rows={n.vars} label="모음 변수 — 이 모음의 모든 요청에서 {'{{이름}}'} 으로 씀 (같은 이름의 환경 변수가 있으면 환경 값이 먼저)" secrets />
					{/if}
					<fieldset class="fieldset">
						<legend class="fieldset-legend">인증 <span class="text-base-content/60 font-normal">— 안의 요청이 "위에서 물려받기"일 때 씀</span></legend>
						{@render authEditor(n, n.kind === 'folder')}
					</fieldset>
					<fieldset class="fieldset">
						<legend class="fieldset-legend">설명</legend>
						<textarea class="textarea h-20 w-full text-sm" bind:value={n.desc} aria-label="설명"></textarea>
					</fieldset>
					<div class="flex gap-2">
						<button class="btn btn-sm btn-soft" onclick={addRequest}><FilePlus size={14} />여기에 요청 추가</button>
						<button class="btn btn-sm btn-soft" onclick={addFolder}><FolderPlus size={14} />폴더 추가</button>
					</div>
				</div>
			</section>
		{:else if req}
			{@const r = req}
			<section class="panel" aria-labelledby="req-h">
				<div class="card-body gap-3">
					<h2 id="req-h" class="sr-only">요청 편집</h2>
					<div class="text-base-content/60 flex flex-wrap items-center gap-1 text-xs">
						{#each crumbs as c, i (c.id)}<button class="link link-hover" onclick={() => select(c.id)}>{c.name}</button>{#if i < crumbs.length - 1}<span>/</span>{/if}{/each}
					</div>
					<input class="input input-sm input-ghost -mx-2 text-base font-semibold" bind:value={r.name} aria-label="요청 이름" />
					<div class="join w-full">
						<select class="select select-sm join-item w-28 font-mono font-bold {METHOD_CLS[r.method] ?? ''}" bind:value={r.method} aria-label="메서드">
							{#each B.METHODS as m (m)}<option value={m}>{m}</option>{/each}
							{#if !B.METHODS.includes(r.method)}<option value={r.method}>{r.method}</option>{/if}
						</select>
						<input class="input input-sm join-item min-w-0 flex-1 font-mono" value={fullUrl} oninput={(e) => onUrl(e.currentTarget.value)} placeholder={'{{baseUrl}}/v1/users?page=1'} aria-label="주소" spellcheck="false" />
					</div>
					{#if built}
						<div class="flex flex-wrap items-center gap-2 text-xs">
							<span class="text-base-content/60">→</span>
							<code class="min-w-0 break-all">{maskOn ? B.maskSecrets(B.buildReq(ws, r.id, true)!.req.url, built.secrets) : B.buildReq(ws, r.id, true)!.req.url}</code>
							{#each built.missing as m (m)}<span class="badge badge-warning badge-xs" title="환경·모음 변수에 없음">{'{{'}{m}{'}}'} 없음</span>{/each}
						</div>
					{/if}

					<div role="tablist" class="tabs tabs-border tabs-sm">
						{#each [['query', `쿼리${r.query.filter((x) => x.on).length ? ` ${r.query.filter((x) => x.on).length}` : ''}`], ['headers', `헤더${r.headers.filter((x) => x.on).length ? ` ${r.headers.filter((x) => x.on).length}` : ''}`], ['body', `본문${r.body.mode !== 'none' ? ' ●' : ''}`], ['auth', `인증${r.auth.type !== 'inherit' ? ' ●' : ''}`], ['settings', '설정'], ['desc', '설명']] as [k, l] (k)}
							<button role="tab" class="tab" class:tab-active={reqTab === k} aria-selected={reqTab === k} onclick={() => (reqTab = k as typeof reqTab)}>{l}</button>
						{/each}
					</div>
					{#if reqTab === 'query'}
						<KvTable bind:rows={r.query} label="쿼리 파라미터 — 값은 주소에 그대로 들어가니 필요하면 직접 인코딩 (%20 등)" {known} />
					{:else if reqTab === 'headers'}
						<KvTable bind:rows={r.headers} label="헤더 — Content-Type 이 없으면 본문 방식에 맞춰 붙임, 인증 헤더는 인증 탭에서" keyPh="Header-Name" {known} />
					{:else if reqTab === 'body'}
						<div class="flex flex-wrap gap-3 text-sm" role="radiogroup" aria-label="본문 방식">
							{#each [['none', '없음'], ['raw', 'raw (JSON·텍스트)'], ['urlencoded', 'x-www-form-urlencoded'], ['formdata', 'form-data (파일)'], ['file', '파일 그대로']] as [m, l] (m)}
								<label class="flex cursor-pointer items-center gap-1"><input type="radio" class="radio radio-xs" name="body-mode-{r.id}" checked={r.body.mode === m} onchange={() => setBodyMode(m as Body['mode'])} />{l}</label>
							{/each}
						</div>
						{#if r.body.mode === 'raw'}
							{@const b = r.body}
							<div class="flex items-center gap-2">
								<select class="select select-xs w-32" bind:value={b.lang} aria-label="형식">
									{#each ['json', 'text', 'xml', 'html', 'javascript'] as l (l)}<option value={l}>{l}</option>{/each}
								</select>
								{#if b.lang === 'json'}<button class="btn btn-xs btn-ghost border-base-300" onclick={prettyBody}>JSON 정리</button>{/if}
								{#if jsonErr}<span class="text-error text-xs">{jsonErr}</span>{/if}
							</div>
							<textarea class="textarea h-56 w-full font-mono text-xs" bind:value={b.text} spellcheck="false" aria-label="본문" placeholder={'{\n  "name": "{{userName}}"\n}'}></textarea>
						{:else if r.body.mode === 'urlencoded'}
							<KvTable bind:rows={r.body.fields} label="폼 필드 — 값은 내보낼 때 인코딩" {known} />
						{:else if r.body.mode === 'formdata'}
							<KvTable bind:rows={r.body.fields} label="form-data 필드 — 파일은 이 컴퓨터의 경로 (curl -F name=@경로)" files {known} />
						{:else if r.body.mode === 'file'}
							<label class="flex items-center gap-2 text-sm">파일 경로 <input class="input input-sm flex-1 font-mono" bind:value={r.body.path} placeholder="./data.json" aria-label="파일 경로" /></label>
							<p class="text-base-content/60 text-xs">curl <code>--data-binary @경로</code> 로 내용을 그대로 보냅니다. Content-Type 은 헤더에 직접 넣으세요.</p>
						{/if}
					{:else if reqTab === 'auth'}
						{@render authEditor(r, true)}
					{:else if reqTab === 'settings'}
						<div class="flex flex-col gap-2 text-sm">
							<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={r.follow} />리다이렉트 따라가기 <code class="text-xs">-L</code></label>
							<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={r.insecure} />인증서 검증 끄기 <code class="text-xs">-k</code> <span class="text-warning text-xs">(시험용)</span></label>
							<label class="flex items-center gap-2">제한 시간 <input type="number" min="0" class="input input-xs w-24" value={r.timeout ?? ''} oninput={(e) => (r.timeout = e.currentTarget.value ? Number(e.currentTarget.value) : undefined)} aria-label="제한 시간(초)" />초 <code class="text-xs">-m</code></label>
						</div>
					{:else}
						<textarea class="textarea h-28 w-full text-sm" bind:value={r.desc} aria-label="설명" placeholder="이 요청에 대한 메모"></textarea>
					{/if}
				</div>
			</section>

			<section class="panel" aria-labelledby="code-h">
				<div class="card-body gap-2">
					<div class="flex flex-wrap items-center gap-2">
						<h2 id="code-h" class="sr-only">코드</h2>
						<div class="join flex-wrap" role="group" aria-label="출력 언어">
							{#each C.TARGETS as t (t.key)}
								<button class="btn btn-sm join-item {target === t.key ? 'btn-primary' : ''}" aria-pressed={target === t.key} onclick={() => (target = t.key)}>{t.label}</button>
							{/each}
						</div>
						<span class="ml-auto"><CopyButton text={code} /></span>
					</div>
					<div class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
						<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="toggle toggle-xs" bind:checked={resolveVars} />변수 값 넣기 <span class="text-base-content/60 text-xs">(끄면 {'{{이름}}'} 그대로)</span></label>
						<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="toggle toggle-xs" bind:checked={maskOn} />비밀 값 가리기</label>
						{#if target !== 'curl'}<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="toggle toggle-xs" bind:checked={jsonObject} />JSON 을 객체로</label>{/if}
					</div>
					<pre class="output max-h-[28rem] overflow-auto" aria-label="생성된 코드">{code}</pre>
					{#each built?.req.warnings ?? [] as w (w)}<p class="text-warning text-xs">{w}</p>{/each}
					{#if eff?.from && r.auth.type === 'inherit'}<p class="text-base-content/60 text-xs">인증: "{eff.from}"에서 물려받은 {AUTH_LABEL[eff.auth.type]}</p>{/if}
					<div class="border-base-300 flex flex-wrap items-center gap-2 border-t pt-2 text-xs">
						<span class="text-base-content/70">실행해서 진단:</span>
						<CopyButton text={curlV} label="curl -v 명령 복사" />
						<span class="text-base-content/60">→ 터미널에서 실행하고 출력을</span>
						<a class="link" href="{resolve('/curl')}#verbose">curl -v 분석</a>
						<span class="text-base-content/60">에 붙여 넣기 ·</span>
						<button class="link" onclick={openInConvert}>변환 도구에서 열기</button>
					</div>
				</div>
			</section>
		{:else}
			<div class="panel"><div class="card-body text-base-content/70 text-sm">왼쪽에서 요청을 고르거나 <button class="link" onclick={addRequest}>새 요청</button>을 만드세요.</div></div>
		{/if}
	</div>
</div>

{#snippet authEditor(t: { auth: Auth }, allowInherit: boolean)}
	<div class="flex flex-col gap-2 text-sm">
		<select class="select select-sm w-64" value={t.auth.type} onchange={(e) => setAuth(t, e.currentTarget.value as Auth['type'])} aria-label="인증 방식">
			{#each Object.entries(AUTH_LABEL) as [k, l] (k)}{#if k !== 'inherit' || allowInherit}<option value={k}>{l}</option>{/if}{/each}
		</select>
		{#if t.auth.type === 'inherit'}
			<p class="text-base-content/60 text-xs">{eff && path && path[path.length - 1] === t ? (eff.from ? `"${eff.from}"의 ${AUTH_LABEL[eff.auth.type]} 을(를) 씁니다.` : '위에 인증 설정이 없어 인증 없이 보냅니다.') : '부모 폴더·모음의 인증을 씁니다.'}</p>
		{:else if t.auth.type === 'bearer'}
			{@const a = t.auth}
			<label class="flex items-center gap-2">토큰 <input class="input input-sm flex-1 font-mono" type={maskOn ? 'password' : 'text'} bind:value={a.token} placeholder={'{{token}}'} aria-label="토큰" autocomplete="off" spellcheck="false" /></label>
			<p class="text-base-content/60 text-xs"><code>Authorization: Bearer 토큰</code> 헤더로 보냅니다. 토큰은 환경 변수(비밀)로 두고 <code>{'{{token}}'}</code> 로 쓰는 것을 권합니다.</p>
		{:else if t.auth.type === 'basic'}
			{@const a = t.auth}
			<label class="flex items-center gap-2">아이디 <input class="input input-sm flex-1 font-mono" bind:value={a.user} aria-label="아이디" autocomplete="off" /></label>
			<label class="flex items-center gap-2">비밀번호 <input class="input input-sm flex-1 font-mono" type="password" bind:value={a.pass} aria-label="비밀번호" autocomplete="off" /></label>
		{:else if t.auth.type === 'apikey'}
			{@const a = t.auth}
			<label class="flex items-center gap-2">이름 <input class="input input-sm flex-1 font-mono" bind:value={a.key} aria-label="키 이름" /></label>
			<label class="flex items-center gap-2">값 <input class="input input-sm flex-1 font-mono" type={maskOn ? 'password' : 'text'} bind:value={a.value} placeholder={'{{apiKey}}'} aria-label="키 값" autocomplete="off" /></label>
			<label class="flex items-center gap-2">넣을 곳 <select class="select select-sm w-32" bind:value={a.in} aria-label="넣을 곳"><option value="header">헤더</option><option value="query">쿼리</option></select></label>
		{/if}
	</div>
{/snippet}
