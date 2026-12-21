// links.ts 기본 목록을 확인한 결과(check.mjs)에서 문제를 골라낸다
import * as L from '../../../src/lib/links.ts';

// 자동 요청을 막는 사이트 (브라우저로는 열림)
export const BOT_BLOCKED = new Set(['mvnrepository.com', 'www.npmjs.com']);

export function problems(r) {
	const all = L.GROUPS.flatMap((g) => g.items);
	const urls = new Set(all.flatMap((l) => [l.url, ...(l.more ?? []).map((m) => m.url)]));
	const out = [];
	for (const u of urls) {
		const x = r.urls[u];
		if (!x) out.push(`${u}: 확인 안 됨`);
		else if (x.movedTo) out.push(`${u}: ${x.movedTo} 로 옮겨 감`);
		else if (x.status !== 200 && !(x.status === 403 && BOT_BLOCKED.has(new URL(u).hostname))) out.push(`${u}: ${x.status || x.error}`);
	}
	for (const l of all.filter((x) => x.eol)) {
		const e = r.eol[l.id];
		if (!e || e.status !== 200 || !e.releases || !e.pick) out.push(`${l.id}: endoflife.date ${l.eol} ${JSON.stringify(e)}`);
	}
	return out;
}
