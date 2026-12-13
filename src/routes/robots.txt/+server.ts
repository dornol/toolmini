// 빌드할 때 정적 파일로 만든다 (src/lib/site.ts)
import { resolve } from '$app/paths';
import { robotsTxt } from '#lib/site.js';

export const prerender = true;
export const trailingSlash = 'never';

export function GET() {
	const home = resolve('/');
	return new Response(robotsTxt(home), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
