// 빌드할 때 정적 파일로 만든다 (src/lib/site.ts)
import { resolve } from '$app/paths';
import { tools } from '#lib/tools.js';
import { sitemapXml } from '#lib/site.js';

export const prerender = true;
export const trailingSlash = 'never';

export function GET() {
	const home = resolve('/');
	return new Response(sitemapXml(home, tools), { headers: { 'content-type': 'application/xml; charset=utf-8' } });
}
