/**
 * 검색엔진·AI 검색용 정보: 페이지별 설명·canonical·JSON-LD, sitemap.xml, robots.txt, llms.txt.
 * 모두 tools.ts 의 도구 목록에서 만든다 (도구를 추가하면 따로 챙길 것이 없다).
 *
 * 배포 주소를 바꾸면 SITE_URL 만 고친다 (README 「배포」). 하위 경로(BASE_PATH)로 배포하면
 * robots.txt 는 도메인 루트에 있어야 의미가 있으므로 그 경우엔 효과가 없다.
 */

export const SITE_URL = 'https://tools.dornol.dev';
export const SITE_NAME = 'toolmini';
/** 공개 소스 저장소 (사이드바 맨 아래 링크) */
export const SOURCE_URL = 'https://github.com/dornol/toolmini';
export const SITE_DESC = '서버 없이 브라우저에서 동작하는 개발자 도구 모음. JSON·JWT·인증서·로그 분석·이미지 편집 등, 붙여 넣은 내용은 이 브라우저 밖으로 나가지 않습니다.';
/** 링크 공유 미리보기 이미지 (static/og.png, 1200×630) */
export const OG_IMAGE = '/og.png';

export type PageTool = { slug: string; name: string; desc: string; category: string; keywords?: string };

/** base 를 포함한 경로("/json/")를 절대 주소로 */
export const abs = (path: string) => SITE_URL + path;

export type PageMeta = { title: string; description: string; canonical: string; image: string; jsonLd: string };

/**
 * 페이지 메타 정보. tool 이 없으면 홈.
 * @param home base 를 포함한 홈 경로 ("/" 또는 "/repo/")
 */
export function pageMeta(home: string, tool?: PageTool): PageMeta {
	const image = abs(home.replace(/\/$/, '') + OG_IMAGE);
	if (!tool) {
		const canonical = abs(home);
		return {
			title: `${SITE_NAME} · 브라우저 개발 도구`,
			description: SITE_DESC,
			canonical,
			image,
			jsonLd: ldJson({ '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME, url: canonical, description: SITE_DESC, inLanguage: 'ko' })
		};
	}
	const canonical = abs(`${home}${tool.slug}/`);
	const description = `${tool.desc} — 서버 없이 브라우저에서 처리합니다.`;
	return {
		title: `${tool.name} · ${SITE_NAME}`,
		description,
		canonical,
		image,
		jsonLd: ldJson({
			'@context': 'https://schema.org',
			'@type': 'WebApplication',
			name: tool.name,
			description: tool.desc,
			url: canonical,
			applicationCategory: 'DeveloperApplication',
			operatingSystem: 'Any (웹 브라우저)',
			browserRequirements: 'JavaScript 필요',
			isAccessibleForFree: true,
			offers: { '@type': 'Offer', price: '0', priceCurrency: 'KRW' },
			inLanguage: 'ko',
			...(tool.keywords ? { keywords: tool.keywords } : {}),
			isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: abs(home) }
		})
	};
}

/** <script type="application/ld+json"> 안에 넣어도 태그가 끊기지 않게 */
export function ldJson(data: unknown): string {
	return JSON.stringify(data).replace(/</g, '\\u003c');
}

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function sitemapXml(home: string, tools: PageTool[]): string {
	const urls = [abs(home), ...tools.map((t) => abs(`${home}${t.slug}/`))];
	return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `\t<url><loc>${xmlEscape(u)}</loc></url>`).join('\n')}\n</urlset>\n`;
}

export function robotsTxt(home: string): string {
	return `# 모든 크롤러(검색엔진·AI 검색 포함) 허용\nUser-agent: *\nAllow: /\n\nSitemap: ${abs(home)}sitemap.xml\n`;
}

/** llms.txt (https://llmstxt.org 제안 형식): AI 가 읽기 쉬운 사이트 요약 */
export function llmsTxt(home: string, tools: PageTool[]): string {
	const cats = [...new Set(tools.map((t) => t.category))];
	const parts = [
		`# ${SITE_NAME}`,
		'',
		`> ${SITE_DESC}`,
		'',
		'모든 도구는 정적 페이지이며 처리는 사용자 브라우저 안에서 합니다. 로그인·설치·업로드가 없습니다. 화면 언어는 한국어입니다.',
		'홈 화면에 로그·명령·JSON·토큰·인증서 등을 붙여 넣으면 맞는 도구를 추천합니다.'
	];
	for (const c of cats) {
		parts.push('', `## ${c}`, '');
		for (const t of tools.filter((x) => x.category === c)) parts.push(`- [${t.name}](${abs(`${home}${t.slug}/`)}): ${t.desc}`);
	}
	return parts.join('\n') + '\n';
}
