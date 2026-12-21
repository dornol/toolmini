// links.ts 기본 목록의 주소가 살아 있는지, endoflife.date 제품 이름이 실제로 있고 우리 해석기가 읽는지 → results.json
// jiti check.mjs <출력 json>
import fs from 'node:fs';
import * as L from '../../../src/lib/links.ts';

const all = L.GROUPS.flatMap((g) => g.items);
const urls = [...new Set(all.flatMap((l) => [l.url, ...(l.more ?? []).map((m) => m.url)]))].sort();
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

async function get(url) {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const r = await fetch(url, { redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html,application/json;q=0.9,*/*;q=0.8' }, signal: AbortSignal.timeout(25000) });
			await r.body?.cancel();
			return { status: r.status, final: r.url };
		} catch (e) {
			if (attempt) return { status: 0, error: String(e.cause?.code ?? e.name) };
		}
	}
}

const out = { urls: {}, eol: {} };
const queue = [...urls];
await Promise.all(
	Array.from({ length: 8 }, async () => {
		for (let u; (u = queue.shift()); ) {
			const r = await get(u);
			// 다른 사이트로 옮겨 갔으면 기록 (같은 사이트 안의 이동·끝 / 는 무시)
			const host = (x) => new URL(x).hostname.replace(/^www\./, '');
			out.urls[u] = { status: r.status, ...(r.error ? { error: r.error } : {}), ...(r.final && host(r.final) !== host(u) ? { movedTo: host(r.final) } : {}) };
		}
	})
);
for (const l of all.filter((x) => x.eol)) {
	try {
		const res = await fetch(`https://endoflife.date/api/v1/products/${encodeURIComponent(l.eol)}`, { signal: AbortSignal.timeout(25000) });
		if (!res.ok) {
			out.eol[l.id] = { product: l.eol, status: res.status };
			continue;
		}
		const info = L.parseEol(l.eol, await res.json());
		const s = L.summarize(info);
		out.eol[l.id] = { product: l.eol, status: 200, releases: info.releases.length, page: info.page, pick: s.pick?.label ?? null };
	} catch (e) {
		out.eol[l.id] = { product: l.eol, error: String(e.message) };
	}
}
out.urls = Object.fromEntries(Object.entries(out.urls).sort());
out.checked = new Date().toISOString().slice(0, 10);
fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1) + '\n');
