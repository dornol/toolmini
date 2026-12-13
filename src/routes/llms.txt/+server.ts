// 빌드할 때 정적 파일로 만든다 (src/lib/site.ts)
import { resolve } from '$app/paths';
import { tools } from '#lib/tools.js';
import { llmsTxt } from '#lib/site.js';

export const prerender = true;
export const trailingSlash = 'never';

export function GET() {
	const home = resolve('/');
	return new Response(llmsTxt(home, tools), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
