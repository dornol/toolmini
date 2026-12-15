// EPUB·MOBI·AZW3·FB2·CBZ 보기 (foliate-js). 이 페이지는 index.html 의 CSP 로 책 속 스크립트를 막는다.
// toolmini 의 /epub 「보기」 탭이 iframe 으로 띄우고, 같은 출처에서 postMessage 로 파일을 넘길 수 있다:
//   { type: 'toolmini-reader-open', file: File }   (준비되면 이 페이지가 { type: 'toolmini-reader-ready' } 를 보낸다)
import './foliate/view.js';

const $ = (s) => document.querySelector(s);
const SETTINGS_KEY = 'toolmini.reader.settings';
const POS_PREFIX = 'toolmini.reader.pos:';
const SIZES = [70, 80, 90, 100, 110, 120, 135, 150, 170, 200];
const THEMES = {
	light: { bg: '#ffffff', fg: '#1f2328', link: '#2563eb' },
	sepia: { bg: '#f4ecd8', fg: '#4b3b2a', link: '#8a4b14' },
	dark: { bg: '#1b1d21', fg: '#d6d8dc', link: '#7aa2ff' }
};

const settings = { size: 100, spacing: '1.7', flow: 'paginated', theme: 'auto' };
try {
	Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}'));
} catch {
	/* 망가진 설정은 무시 */
}
const saveSettings = () => {
	try {
		localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
	} catch {
		/* 저장 못 해도 읽기는 된다 */
	}
};

/** @type {any} */
let view = null;
let bookKey = '';
let saveTimer = 0;

const effectiveTheme = () => (settings.theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : settings.theme);

/** 책 문서에 넣는 CSS: 글자 크기·줄 간격·테마. 책 자체 색을 덮어쓰는 건 세피아·어둡게일 때만 */
function bookCSS() {
	const t = THEMES[effectiveTheme()];
	const forceColor = effectiveTheme() !== 'light';
	return `
@namespace epub "http://www.idpf.org/2007/ops";
html { color-scheme: ${effectiveTheme() === 'dark' ? 'dark' : 'light'}; font-size: ${settings.size}% !important; }
${forceColor ? `html, body { background: ${t.bg} !important; color: ${t.fg} !important; }
body * { color: inherit !important; background-color: transparent !important; border-color: currentColor !important; }
a:link, a:visited { color: ${t.link} !important; }` : ''}
p, li, blockquote, dd { line-height: ${settings.spacing}; widows: 2; orphans: 2; }
pre { white-space: pre-wrap !important; }
img, svg { max-width: 100%; }
aside[epub|type~="footnote"], aside[epub|type~="endnote"], aside[epub|type~="rearnote"] { display: none; }
`;
}

function applySettings() {
	document.body.dataset.theme = settings.theme;
	$('#size').textContent = `${settings.size}%`;
	$('#spacing').value = settings.spacing;
	$('#flow').value = settings.flow;
	$('#theme').value = settings.theme;
	if (!view?.renderer) return;
	view.renderer.setAttribute('flow', settings.flow);
	view.renderer.setStyles?.(bookCSS());
}

function showError(msg) {
	const e = $('#error');
	e.textContent = msg;
	e.hidden = !msg;
}

function label(x) {
	if (!x) return '';
	if (typeof x === 'string') return x;
	return x[Object.keys(x)[0]] ?? '';
}
function authors(a) {
	const list = Array.isArray(a) ? a : a ? [a] : [];
	return list.map((c) => (typeof c === 'string' ? c : label(c?.name))).filter(Boolean).join(', ');
}

function buildToc(items, depth = 0) {
	const ol = document.createElement('ol');
	for (const item of items ?? []) {
		const li = document.createElement('li');
		const a = document.createElement('a');
		a.href = '#';
		a.textContent = item.label?.trim() || '(제목 없음)';
		a.dataset.href = item.href ?? '';
		a.addEventListener('click', (e) => {
			e.preventDefault();
			if (item.href) view?.goTo(item.href).catch((err) => console.error(err));
			closeSide();
		});
		li.append(a);
		if (item.subitems?.length && depth < 4) li.append(buildToc(item.subitems, depth + 1));
		ol.append(li);
	}
	return ol;
}

function openSide() {
	$('#side').hidden = false;
	$('#dim').hidden = false;
	$('#toc-btn').setAttribute('aria-expanded', 'true');
	($('#toc a[aria-current="true"]') ?? $('#toc a'))?.focus();
}
function closeSide() {
	$('#side').hidden = true;
	$('#dim').hidden = true;
	$('#toc-btn').setAttribute('aria-expanded', 'false');
}

function onKey(e) {
	if (!view || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
	const tag = e.target?.tagName;
	if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
	if (e.key === 'ArrowLeft' || e.key === 'PageUp') view.goLeft();
	else if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && settings.flow === 'paginated')) view.goRight();
	else if (e.key === 'Escape') closeSide();
	else return;
	e.preventDefault();
}

function savePosition(cfi) {
	if (!bookKey || !cfi) return;
	clearTimeout(saveTimer);
	saveTimer = setTimeout(() => {
		try {
			localStorage.setItem(POS_PREFIX + bookKey, cfi);
		} catch {
			/* 저장 못 해도 읽기는 된다 */
		}
	}, 400);
}

const percent = new Intl.NumberFormat('ko', { style: 'percent', maximumFractionDigits: 0 });

async function open(file) {
	showError('');
	if (/\.pdf$/i.test(file.name ?? '') || file.type === 'application/pdf') {
		showError('PDF 는 여기서 열지 않습니다. toolmini 의 PDF 도구를 쓰세요.');
		return;
	}
	const next = document.createElement('foliate-view');
	try {
		$('#stage').replaceChildren(next);
		await next.open(file);
	} catch (e) {
		console.error(e);
		$('#stage').replaceChildren();
		// 앞서 열린 책은 무대에서 빠졌으니 닫고 처음 화면으로
		view?.close?.();
		view = null;
		bookKey = '';
		const name = e?.name ?? '';
		showError(
			name === 'UnsupportedTypeError'
				? `열 수 없는 형식입니다: ${file.name ?? ''}\nEPUB·MOBI·AZW3·FB2·CBZ 만 엽니다.`
				: `열지 못했습니다: ${file.name ?? ''}\nDRM 이 걸린 책(서점에서 산 책)이거나 파일이 깨졌을 수 있습니다.\n(${e?.message ?? e})`
		);
		showEmpty();
		return;
	}
	view?.close?.();
	view = next;
	const { book } = view;
	// 책 안의 리소스 하나가 깨져도 나머지는 보이게
	book.transformTarget?.addEventListener('data', ({ detail }) => {
		detail.data = Promise.resolve(detail.data).catch((e) => {
			console.error(new Error(`불러오지 못함: ${detail.name}`, { cause: e }));
			return '';
		});
	});
	view.addEventListener('load', ({ detail: { doc } }) => doc.addEventListener('keydown', onKey));
	view.addEventListener('relocate', ({ detail }) => {
		const { fraction, tocItem, cfi } = detail;
		$('#progress').value = String(fraction ?? 0);
		$('#where').textContent = `${percent.format(fraction ?? 0)}${tocItem?.label ? ` · ${tocItem.label.trim()}` : ''}`;
		for (const a of document.querySelectorAll('#toc a')) a.setAttribute('aria-current', String(!!tocItem?.href && a.dataset.href === tocItem.href));
		savePosition(cfi);
	});
	// 책 밖 링크: 새 탭, 원래 창에 손대지 못하게. http(s)·mailto 만
	view.addEventListener('external-link', (e) => {
		e.preventDefault();
		const href = e.detail.href_ ?? '';
		if (/^(https?:|mailto:)/i.test(href)) window.open(href, '_blank', 'noopener,noreferrer');
	});

	const title = label(book.metadata?.title) || file.name || '제목 없음';
	document.title = `${title} · EPUB 보기`;
	$('#title').textContent = title;
	$('#side-title').textContent = title;
	$('#side-author').textContent = authors(book.metadata?.author);
	const id = label(book.metadata?.identifier);
	bookKey = `${id || title}|${file.size ?? ''}`;
	const cover = $('#cover');
	cover.hidden = true;
	Promise.resolve(book.getCover?.())
		.then((blob) => {
			if (!blob) return;
			cover.src = URL.createObjectURL(blob);
			cover.hidden = false;
		})
		.catch(() => {});
	$('#toc').replaceChildren(buildToc(book.toc));
	$('#progress').dir = book.dir ?? 'ltr';

	$('#empty').hidden = true;
	$('#bar').hidden = false;
	$('#nav').hidden = false;
	view.renderer.setAttribute('max-inline-size', '720px');
	view.renderer.setAttribute('margin', '32px');
	view.renderer.setAttribute('gap', '6%');
	applySettings();
	let last = null;
	try {
		last = localStorage.getItem(POS_PREFIX + bookKey);
	} catch {
		/* 없음 */
	}
	await view.init({ lastLocation: last, showTextStart: !last });
	document.dispatchEvent(new CustomEvent('toolmini-reader-opened', { detail: { title } }));
}

function showEmpty() {
	$('#empty').hidden = false;
	if (!view) {
		$('#bar').hidden = true;
		$('#nav').hidden = true;
	}
}

// ── 화면 연결 ──
const pick = () => $('#file').click();
$('#pick').addEventListener('click', pick);
$('#open-other').addEventListener('click', pick);
$('#file').addEventListener('change', (e) => {
	const f = e.currentTarget.files?.[0];
	e.currentTarget.value = '';
	if (f) open(f);
});
const drop = $('#drop');
// 책을 보는 중에도 창 어디에 놓든 연다
document.body.addEventListener('dragover', (e) => {
	e.preventDefault();
	drop.classList.add('over');
});
document.body.addEventListener('dragleave', () => drop.classList.remove('over'));
document.body.addEventListener('drop', (e) => {
	e.preventDefault();
	drop.classList.remove('over');
	const f = [...(e.dataTransfer?.files ?? [])][0];
	if (f) open(f);
});
$('#toc-btn').addEventListener('click', () => ($('#side').hidden ? openSide() : closeSide()));
$('#dim').addEventListener('click', closeSide);
$('#prev').addEventListener('click', () => view?.goLeft());
$('#next').addEventListener('click', () => view?.goRight());
$('#progress').addEventListener('input', (e) => view?.goToFraction(parseFloat(e.currentTarget.value)));
$('#smaller').addEventListener('click', () => {
	settings.size = SIZES[Math.max(0, SIZES.indexOf(settings.size) - 1)] ?? 100;
	saveSettings();
	applySettings();
});
$('#bigger').addEventListener('click', () => {
	const i = SIZES.indexOf(settings.size);
	settings.size = SIZES[i < 0 ? 3 : Math.min(SIZES.length - 1, i + 1)];
	saveSettings();
	applySettings();
});
for (const key of ['spacing', 'flow', 'theme']) {
	$(`#${key}`).addEventListener('change', (e) => {
		settings[key] = e.currentTarget.value;
		saveSettings();
		applySettings();
	});
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => settings.theme === 'auto' && applySettings());
document.addEventListener('keydown', onKey);

// 같은 출처의 toolmini 페이지에서만 파일을 받는다
window.addEventListener('message', (e) => {
	if (e.origin !== location.origin || e.data?.type !== 'toolmini-reader-open') return;
	const f = e.data.file;
	if (f instanceof Blob) open(f instanceof File ? f : new File([f], e.data.name ?? 'book.epub', { type: 'application/epub+zip' }));
});
applySettings();
if (window.parent !== window) window.parent.postMessage({ type: 'toolmini-reader-ready' }, location.origin);
