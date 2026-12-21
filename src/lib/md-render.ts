// Markdown → HTML (Markdown → PDF 미리보기·저장). GFM + 코드 하이라이트 + ```mermaid 자리 + ![[그림]] + \pagebreak.
// 결과는 아직 소독하지 않은 HTML 이다: 화면에 넣기 전에 DOMPurify 를 거친다.
import { Marked } from 'marked';
import { markedHighlight } from 'marked-highlight';
import hljs from 'highlight.js/lib/common';
import { wikiImages } from './md-images';

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function createMarked(): Marked {
	const marked = new Marked(
		{ gfm: true, breaks: false },
		markedHighlight({
			emptyLangClass: 'hljs',
			langPrefix: 'hljs language-',
			highlight(code, lang) {
				// mermaid는 아래 렌더러가 원문을 직접 이스케이프하므로 손대지 않는다
				if (lang?.trim().toLowerCase() === 'mermaid') return code;
				const language = hljs.getLanguage(lang) ? lang : 'plaintext';
				return hljs.highlight(code, { language }).value;
			}
		})
	);
	// ```mermaid 블록은 나중에 SVG로 바꾸기 위해 원본만 담아 둔다 (false면 기본 코드 렌더러로)
	marked.use({
		renderer: {
			code(token) {
				if (token.lang?.trim().toLowerCase() !== 'mermaid') return false;
				return `<div class="mermaid-diagram"><pre class="mermaid-src">${escapeHtml(token.text)}</pre></div>\n`;
			}
		}
	});
	marked.use(wikiImages); // ![[그림.png]] (Obsidian)
	marked.use({ extensions: [pagebreak] });
	return marked;
}

/**
 * 한 줄에 \pagebreak 만 있으면 페이지 나눔. 블록 확장이라 코드 블록·인라인 코드 안의 \pagebreak 는 글자 그대로 남고,
 * 문단 중간 줄에 와도 그 자리에서 문단을 끊는다 (start)
 */
const PAGEBREAK = /^ {0,3}\\pagebreak[ \t]*(?:\n+|$)/;
const pagebreak = {
	name: 'pagebreak',
	level: 'block' as const,
	start: (src: string) => /^ {0,3}\\pagebreak[ \t]*$/m.exec(src)?.index,
	tokenizer(src: string) {
		const m = PAGEBREAK.exec(src);
		return m ? { type: 'pagebreak', raw: m[0] } : undefined;
	},
	renderer: () => '<div class="pagebreak"></div>\n'
};

let shared: Marked | null = null;

export function renderMarkdown(source: string): string {
	shared ??= createMarked();
	return shared.parse(source, { async: false });
}
