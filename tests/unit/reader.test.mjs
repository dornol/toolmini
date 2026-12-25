import { it, describe } from 'vitest';
// EPUB 보기 (static/reader, foliate-js). 책 속 스크립트를 막는 것은 index.html 의 CSP 뿐이라
// (foliate-js 가 책 iframe 에 allow-scripts·allow-same-origin 을 준다) 실제 Chrome 으로 확인한다.
// Chrome 이 없으면 브라우저 시험은 건너뛴다 (CHROME_PATH 로 위치 지정 가능)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { writeZip } from '../../src/lib/zip.ts';
import * as E from '../../src/lib/epub.ts';

const root = new URL('../../', import.meta.url).pathname;
const html = fs.readFileSync(root + 'static/reader/index.html', 'utf8');
const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';
const directive = (name) => csp.split(';').map((d) => d.trim().split(/\s+/)).find(([n]) => n === name)?.slice(1) ?? null;

it('CSP: 스크립트는 이 사이트 파일만, 인라인·blob·data·eval 은 안 됨', () => {
	assert.ok(csp, 'CSP meta 가 있어야 한다');
	assert.deepEqual(directive('script-src'), ["'self'"]);
	assert.deepEqual(directive('object-src'), ["'none'"]);
	assert.deepEqual(directive('base-uri'), ["'none'"]);
	assert.deepEqual(directive('form-action'), ["'none'"]);
	assert.deepEqual(directive('worker-src'), ["'none'"]);
	// CSP meta 는 스크립트보다 앞에 있어야 효력이 있다
	assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<script'), 'CSP 가 스크립트보다 먼저');
	assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/, '인라인 스크립트 없음');
});

it('foliate-js 는 커밋을 고정한 사본이고, 쓰는 모듈이 다 있다', () => {
	const dir = root + 'static/reader/foliate/';
	assert.match(fs.readFileSync(dir + 'VENDOR.md', 'utf8'), /78914aef4466eb960965702401634c2cb348e9b1/);
	// view.js 가 정적·동적으로 부르는 모듈 (pdf.js·tts.js 는 일부러 뺐다)
	const view = fs.readFileSync(dir + 'view.js', 'utf8');
	const imported = [...view.matchAll(/(?:from\s*|import\()\s*'\.\/([^']+)'/g)].map((m) => m[1]);
	const missing = imported.filter((f) => !fs.existsSync(dir + f));
	assert.deepEqual(missing.sort(), ['pdf.js', 'tts.js']);
	for (const f of ['LICENSE', 'vendor/LICENSE-zip.js.txt', 'vendor/LICENSE-fflate.txt']) assert.ok(fs.existsSync(dir + f), f);
	const lic = fs.readFileSync(root + 'licenses.ts', 'utf8');
	for (const name of ['foliate-js', 'zip.js', 'fflate']) assert.match(lic, new RegExp(name.replace('.', '\\.')), name);
});

// ── 실제 브라우저 ──
const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

/** 책 속에 심은 스크립트들: 하나라도 돌면 window.top.__pwn 에 이름이 남는다 */
async function evilEpub() {
	const mark = (name) => `(window.top.__pwn = (window.top.__pwn || []).concat('${name}'))`;
	const chapter = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="ko">
<head><title>c1</title><script>${mark('inline')}</script><script src="evil.js"></script></head>
<body>
<p>SAFE-TEXT-42</p>
<img src="missing.png" onerror="${mark('onerror')}" alt=""/>
<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" onload="${mark('svg-onload')}"><script>${mark('svg-script')}</script></svg>
<iframe srcdoc="&lt;script&gt;${mark('srcdoc').replace(/'/g, '&#39;')}&lt;/script&gt;"></iframe>
<object data="data:text/html,&lt;script&gt;parent.parent.__pwn='object'&lt;/script&gt;"></object>
</body>
</html>`;
	const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:evil</dc:identifier><dc:title>evil</dc:title><dc:language>ko</dc:language></metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml" properties="scripted svg"/>
<item id="js" href="evil.js" media-type="text/javascript"/>
</manifest>
<spine><itemref idref="c1"/></spine>
</package>`;
	const nav = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>nav</title></head>
<body><nav epub:type="toc"><ol><li><a href="c1.xhtml">c1</a></li></ol></nav></body></html>`;
	return writeZip([
		{ name: 'mimetype', data: 'application/epub+zip', store: true },
		{ name: 'META-INF/container.xml', data: '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>' },
		{ name: 'OEBPS/content.opf', data: opf },
		{ name: 'OEBPS/nav.xhtml', data: nav },
		{ name: 'OEBPS/c1.xhtml', data: chapter },
		{ name: 'OEBPS/evil.js', data: mark('external-js') }
	]);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain' };
/** static/ 을 그대로 서빙. /reader/nocsp.html 은 대조군: CSP 만 뺀 index.html */
function serve() {
	const server = http.createServer((req, res) => {
		const url = new URL(req.url, 'http://x');
		let p = decodeURIComponent(url.pathname);
		if (p === '/reader/nocsp.html') {
			res.writeHead(200, { 'content-type': TYPES['.html'] });
			return res.end(html.replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*\/>/, ''));
		}
		if (p.endsWith('/')) p += 'index.html';
		const file = path.join(root, 'static', path.normalize(p));
		if (!file.startsWith(path.join(root, 'static')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
			res.writeHead(404);
			return res.end();
		}
		res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
		fs.createReadStream(file).pipe(res);
	});
	return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

/**
 * Chrome 을 띄우고 DevTools 포트를 받는다. 바쁜 CI 러너에서는 첫 실행이 15초를 넘기기도 해서
 * 한 번에 30초까지 기다리고, 못 뜨면 그 프로세스·프로필 폴더를 치우고 한 번 더 띄운다.
 */
const LAUNCH_WAIT = 30000;
async function launch(tries = 2) {
	for (let n = 1; ; n++) {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-chrome-'));
		const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
		let buf = '';
		try {
			const port = await new Promise((resolve, reject) => {
				const t = setTimeout(() => reject(new Error(`Chrome 이 ${LAUNCH_WAIT / 1000}초 안에 뜨지 않음`)), LAUNCH_WAIT);
				proc.stderr.on('data', (d) => {
					buf += d;
					const m = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(buf);
					if (m) clearTimeout(t), resolve(m[1]);
				});
				proc.once('error', (e) => (clearTimeout(t), reject(e)));
				proc.once('exit', (code) => (clearTimeout(t), reject(new Error(`Chrome 이 바로 끝남 (exit ${code})`))));
			});
			return { proc, dir, port };
		} catch (e) {
			if (proc.exitCode === null && proc.signalCode === null) {
				proc.kill('SIGKILL');
				await new Promise((r) => proc.once('exit', r));
			}
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
			if (n >= tries) throw new Error(`${e.message} (${n}번 시도, stderr 끝: ${buf.slice(-300).trim() || '없음'})`);
		}
	}
}

/** Chrome 을 헤드리스로 띄우고 첫 탭에 CDP 로 붙는다 */
async function chrome() {
	const { proc, dir, port } = await launch();
	const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
	const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
	await new Promise((r) => ws.addEventListener('open', r, { once: true }));
	let id = 0;
	const pending = new Map();
	const logs = [];
	ws.addEventListener('message', (e) => {
		const msg = JSON.parse(e.data);
		if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg), pending.delete(msg.id);
		if (msg.method === 'Log.entryAdded') logs.push(msg.params.entry.text);
		if (msg.method === 'Runtime.consoleAPICalled') logs.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
		// 잡히지 않은 예외도 (foliate 의 알려진 첫 그리기 오류 등: static/reader/foliate/VENDOR.md). 실패했을 때 무엇이 있었는지 보려고
		if (msg.method === 'Runtime.exceptionThrown') logs.push(`예외: ${msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text}`);
	});
	const send = (method, params = {}) => new Promise((r) => (pending.set(++id, r), ws.send(JSON.stringify({ id, method, params }))));
	const evaluate = async (expression) => {
		const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
		if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'evaluate 실패');
		return r.result?.result?.value;
	};
	await send('Runtime.enable');
	await send('Log.enable');
	await send('Page.enable');
	return {
		send,
		evaluate,
		logs,
		async close() {
			ws.close();
			proc.kill();
			await new Promise((r) => proc.once('exit', r));
			// Chrome 이 끝난 뒤에도 보조 프로세스(crashpad 등)가 프로필에 잠깐 더 써서 ENOTEMPTY 가 났다 (전체 시험 부하에서 드물게): 다시 시도
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
		}
	};
}

/** 조건이 맞을 때까지 페이지 값을 다시 읽는다 (최대 15초). 마지막 값을 돌려준다 */
async function until(c, expr, ok) {
	let v;
	for (let i = 0; i < 150; i++) {
		v = await c.evaluate(expr);
		if (ok(v)) return v;
		await new Promise((r) => setTimeout(r, 100));
	}
	return v;
}

/** 페이지를 열고 epub 바이트를 postMessage 로 넘긴 뒤, 첫 장 글이 보일 때까지 기다린다 */
async function openBook(c, url, bytes, marker) {
	await c.send('Page.navigate', { url });
	// 새 문서인지도 본다: nocsp.html → 실제 페이지로 갈 때 앞 문서도 #pick·foliate-view 가 있어, 새 문서가 자리 잡기 전에 확인하면
	// 책을 앞 문서에 넘기고 그 글을 읽어 버릴 수 있다 (드물던 실패의 실제 원인은 이것이 아니라 close() 의 ENOTEMPTY 였다)
	const ready = `location.href === ${JSON.stringify(url)} && document.readyState === 'complete' && !!document.querySelector('#pick') && !!customElements.get('foliate-view')`;
	for (let i = 0; i < 150 && !(await c.evaluate(ready).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 100));
	assert.ok(await c.evaluate(ready), `페이지가 준비되지 않음 (${url}): ${await c.evaluate('location.href + " " + document.readyState').catch((e) => e.message)}`);
	const b64 = Buffer.from(bytes).toString('base64');
	await c.evaluate(`(() => {
		const b = Uint8Array.from(atob('${b64}'), (ch) => ch.charCodeAt(0));
		window.postMessage({ type: 'toolmini-reader-open', file: new File([b], 'book.epub', { type: 'application/epub+zip' }) }, location.origin);
	})()`);
	const text = `(() => { const v = document.querySelector('foliate-view'); return (v?.renderer?.getContents?.() ?? []).map((x) => x.doc?.body?.textContent ?? '').join('\\n'); })()`;
	// 15초 (until 과 같게): 전체 시험을 함께 돌리는 부하에서 10초로는 드물게 모자랐다
	for (let i = 0; i < 150; i++) {
		const t = await c.evaluate(text);
		if (t?.includes(marker)) return t;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`책 글이 보이지 않음 (${marker}). 로그: ${c.logs.slice(-5).join(' | ')}`);
}

describe.skipIf(!CHROME)('실제 Chrome', () => {
	it('책 속 스크립트(인라인·외부 파일·on 속성·SVG·srcdoc·object)는 CSP 로 막히고, CSP 를 빼면 실제로 돈다 (대조군)', async () => {
		const server = await serve();
		const base = `http://127.0.0.1:${server.address().port}/reader/`;
		const c = await chrome().catch((e) => {
			server.close();
			throw e;
		});
		try {
			const book = await evilEpub();
			// 대조군: CSP 가 없으면 심은 스크립트가 돈다 → 이 시험이 실제로 잡아낼 수 있음을 확인
			await openBook(c, base + 'nocsp.html', book, 'SAFE-TEXT-42');
			// 고정 대기(0.8초)는 전체 시험을 함께 돌릴 때 모자랐다: 심은 스크립트가 돈 흔적이 생길 때까지 (최대 15초)
			const t0 = Date.now();
			const ran = await until(c, 'window.__pwn ?? null', (v) => Array.isArray(v) && v.length > 0);
			const ranAfter = Date.now() - t0;
			assert.ok(Array.isArray(ran) && ran.length > 0, `CSP 없이는 스크립트가 돌아야 한다: ${JSON.stringify(ran)}. 로그: ${c.logs.slice(-8).join(' | ')}`);

			// 실제 페이지: 글은 보이고 스크립트는 하나도 돌지 않는다
			c.logs.length = 0;
			await openBook(c, base, book, 'SAFE-TEXT-42');
			// 막힌 기록이 콘솔에 남을 때까지 기다린 뒤, 대조군에서 스크립트가 돈 것만큼 더 기다려도 하나도 돌지 않았는지
			for (let i = 0; i < 150 && !c.logs.some((l) => /Content Security Policy/i.test(l)); i++) await new Promise((r) => setTimeout(r, 100));
			assert.ok(c.logs.some((l) => /Content Security Policy/i.test(l)), `막힌 기록이 콘솔에 남는다. 로그: ${c.logs.slice(-8).join(' | ')}`);
			await new Promise((r) => setTimeout(r, Math.max(800, ranAfter * 2)));
			assert.equal(await c.evaluate('window.__pwn ?? null'), null, `로그: ${c.logs.slice(-8).join(' | ')}`);
		} finally {
			await c.close();
			server.close();
		}
	}, 120000);

	it('우리가 만든 epub 을 열면 제목·차례·본문이 보인다', async () => {
		const server = await serve();
		const base = `http://127.0.0.1:${server.address().port}/reader/`;
		const c = await chrome().catch((e) => {
			server.close();
			throw e;
		});
		try {
			const { chapters } = E.split('제1화 시작\n첫 장 본문\n\n제2화 끝\n둘째 장 본문', { mode: 'auto' });
			const book = await E.buildEpub(chapters, { title: '보기 시험', author: '아무개', blank: 'keep', join: false, indent: true });
			const text = await openBook(c, base, book, '첫 장 본문');
			assert.match(text, /제1화 시작/);
			assert.equal(await c.evaluate(`document.querySelector('#title').textContent`), '보기 시험');
			assert.deepEqual(await c.evaluate(`[...document.querySelectorAll('#toc a')].map((a) => a.textContent)`), ['제1화 시작', '제2화 끝']);
			// 차례로 둘째 장 가기
			await c.evaluate(`document.querySelectorAll('#toc a')[1].click()`);
			let t = '';
			for (let i = 0; i < 50 && !t.includes('둘째 장 본문'); i++) {
				await new Promise((r) => setTimeout(r, 100));
				t = await c.evaluate(`(document.querySelector('foliate-view').renderer.getContents() ?? []).map((x) => x.doc.body.textContent).join('')`);
			}
			assert.match(t, /둘째 장 본문/);
		} finally {
			await c.close();
			server.close();
		}
	}, 120000);
});
