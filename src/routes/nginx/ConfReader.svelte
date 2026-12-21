<script lang="ts">
	// nginx 설정 읽기 · 요청 따라가기 (nginxconf.ts)
	import * as X from '#lib/nginxconf.js';

	let { text = $bindable('') }: { text?: string } = $props();
	let reqs = $state('/\n/api/users?id=1\n/static/app.js');
	let selected = $state(0);

	const SAMPLE = `upstream app {
    server 127.0.0.1:8080;
}

server {
    listen 80 default_server;
    server_name example.com www.example.com;
    root /var/www/front;

    location / {
        try_files $uri $uri/ /index.html;
    }
    location /api/ {
        proxy_pass http://app/;
        proxy_set_header Host $host;
    }
    location /api/v2 {
        proxy_pass http://127.0.0.1:9090/;
    }
    location ^~ /static/ {
        expires 30d;
    }
    location ~* \\.(png|jpe?g|svg)$ {
        expires 7d;
    }
    location /files/ {
        alias /data/files;
    }
    location /old/ {
        rewrite ^/old/(.*)$ /new/$1 permanent;
    }
}

server {
    listen 80;
    server_name *.example.com;
    return 301 https://example.com$request_uri;
}`;
	const SAMPLE_REQS = '/\n/api/users?id=1\n/api\n/api/v2/orders\n/static/logo.png\n/img/logo.png\n/files/report.pdf\n/old/page?x=1\n/about/team\nhttp://shop.example.com/x\n//api//users\n/../etc/passwd';

	const conf = $derived(text.trim() ? X.parseConf(text) : null);
	const model = $derived(conf ? X.buildModel(conf) : null);
	const lints = $derived(model ? X.lint(model) : []);
	const lines = $derived(reqs.split('\n').map((l) => l.trim()).filter(Boolean));
	const results = $derived(model ? lines.map((l) => ({ req: l, r: X.simulate(model, l) })) : []);
	const cur = $derived(results[Math.min(selected, results.length - 1)]);
	const srcLines = $derived(text.split('\n'));
	const hiLines = $derived(new Set((cur?.r.steps ?? []).map((s) => s.line).filter((x): x is number => !!x)));

	function short(o: X.Outcome): string {
		if (o.upstream) return `→ ${o.upstream.url}`;
		if (o.status && o.location) return `${o.status} → ${o.location}`;
		if (o.status) return `${o.status}${o.body !== undefined ? ` "${o.body}"` : ''}`;
		if (o.other) return o.other;
		if (o.tryFiles) return `파일 ${o.tryFiles.join(' · ')}${o.fallback ? ` · 없으면 ${o.fallback}` : ''}`;
		return `파일 ${o.file}`;
	}
	const STEP: Record<X.Step['kind'], string> = { server: 'badge-neutral', location: 'badge-primary', rewrite: 'badge-secondary', return: 'badge-accent', proxy: 'badge-info', static: 'badge-ghost', note: 'badge-ghost', error: 'badge-error' };
	const STEP_LABEL: Record<X.Step['kind'], string> = { server: 'server', location: 'location', rewrite: 'rewrite', return: 'return', proxy: 'proxy', static: '파일', note: '참고', error: '오류' };
</script>

<div class="grid items-start gap-4 xl:grid-cols-2">
	<section class="panel" aria-labelledby="r-in-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="r-in-h" class="font-semibold">nginx 설정</h2>
				<button class="btn btn-xs ml-auto" onclick={() => ((text = SAMPLE), (reqs = SAMPLE_REQS), (selected = 0))}>예시</button>
			</div>
			<textarea id="r-conf" class="textarea h-80 w-full font-mono text-xs" bind:value={text} spellcheck="false" aria-label="nginx 설정" placeholder="sudo nginx -T 결과나 server {'{'} … {'}'} 블록, location 만 붙여 넣어도 됩니다"></textarea>
			<p class="text-base-content/60 text-xs"><code>sudo nginx -T</code> 는 include 된 파일까지 모두 펼쳐 보여 줍니다. include 는 따라가지 않으니 펼친 결과를 넣으세요.</p>
			{#if model}
				<p class="text-sm">server {model.servers.length}개 · upstream {model.upstreams.size}개</p>
				{#each lints as l, i (i)}
					<div role="alert" class="alert alert-soft py-2 text-sm {l.level === 'error' ? 'alert-error' : l.level === 'warning' ? 'alert-warning' : 'alert-info'}"><span class="font-mono text-xs">{l.line}행</span> {l.msg}</div>
				{/each}
			{/if}
		</div>
	</section>

	<section class="panel" aria-labelledby="r-req-h">
		<div class="card-body gap-3">
			<h2 id="r-req-h" class="font-semibold">요청 (한 줄에 하나)</h2>
			<p class="text-base-content/60 -mt-2 text-xs">경로만 쓰면 본 사이트(ssl server 가 있으면 그것, 없으면 location 이 가장 많은 server)의 첫 이름·포트로 보냅니다. 다른 server 는 <code>http://호스트:포트/경로</code> 로 쓰세요.</p>
			<textarea id="r-reqs" class="textarea h-28 w-full font-mono text-xs" bind:value={reqs} spellcheck="false" aria-label="요청 목록"></textarea>
		</div>
	</section>
</div>

{#if results.length}
	<section class="panel mt-4" aria-label="요청별 결과">
		<div class="card-body gap-2">
			{#if results.length}
				<div class="overflow-x-auto">
					<table class="table-sm table" id="r-results">
						<tbody>
							{#each results as x, i (i)}
								<tr class="hover:bg-base-200 cursor-pointer {i === selected ? 'bg-primary/10' : ''}" onclick={() => (selected = i)}>
									<td class="font-mono text-xs">{x.req}</td>
									<td class="font-mono text-xs whitespace-nowrap">{x.r.location ? X.locationLabel(x.r.location) : ''}</td>
									<td class="font-mono text-xs break-words {x.r.outcome.status && x.r.outcome.status >= 400 ? 'text-error' : ''}">{short(x.r.outcome)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>
	</section>
{/if}

{#if cur && model}
	<section class="panel mt-4" aria-labelledby="r-trace-h">
		<div class="card-body gap-3">
			<h2 id="r-trace-h" class="font-semibold">따라가기: <span class="font-mono">{cur.req}</span></h2>
			<ol class="flex flex-col gap-1" id="r-steps">
				{#each cur.r.steps as s, i (i)}
					<li class="flex items-baseline gap-2 text-sm"><span class="badge badge-sm {STEP[s.kind]} shrink-0">{STEP_LABEL[s.kind]}</span><span>{s.text}{#if s.line}<span class="text-base-content/60 font-mono text-xs"> · {s.line}행</span>{/if}</span></li>
				{/each}
			</ol>
			{#if cur.r.outcome.upstream}
				<div class="alert alert-info alert-soft text-sm"><div>백엔드가 받는 요청: <code class="font-semibold">{cur.r.outcome.upstream.url}</code>{#if cur.r.outcome.upstream.servers}<div class="text-xs">upstream 서버: {cur.r.outcome.upstream.servers.join(', ')}</div>{/if}</div></div>
			{/if}
			<div class="grid gap-4 lg:grid-cols-2">
				<div>
					<h3 class="mb-1 text-sm font-semibold">설정에서 지나간 줄</h3>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 설정 상자 -->
					<pre class="bg-base-200 rounded-box max-h-96 overflow-auto p-2 font-mono text-xs leading-relaxed" tabindex="0">{#each srcLines as l, i (i)}<span class="block {hiLines.has(i + 1) ? 'bg-warning/30' : ''}"><span class="text-base-content/70 inline-block w-8 select-none">{i + 1}</span>{l}</span>{/each}</pre>
				</div>
				<div>
					<h3 class="mb-1 text-sm font-semibold">location 을 보는 순서 (server #{(cur.r.server?.index ?? 0) + 1})</h3>
					{#if cur.r.server}
						{#each X.locationOrder(cur.r.server) as g (g.group)}
							<div class="mb-2">
								<div class="text-base-content/70 text-xs">{g.group}</div>
								<div class="flex flex-wrap gap-1">
									{#each g.locs as l (l.node.line)}<span class="badge badge-sm font-mono {cur.r.location === l ? 'badge-primary' : 'badge-ghost'}">{X.locationLabel(l)}</span>{/each}
								</div>
							</div>
						{/each}
						<p class="text-base-content/60 text-xs">접두사 중 가장 긴 것을 기억해 두고, ^~ 가 아니면 정규식을 위에서부터 봅니다. 정규식이 하나라도 맞으면 그것이 이기고, 없으면 기억한 접두사를 씁니다. 접두사 안에 중첩된 location 은 바깥 정규식보다 먼저 봅니다.</p>
					{/if}
				</div>
			</div>
		</div>
	</section>
{/if}
