// 빌드한 사이트를 Chromium 에서 열어 큰 입력을 넣고 결과가 나올 때까지의 시간과 페이지 오류를 잰다 → results.json
// (diff: 2만 줄 뒤집기·4줄마다 바뀜, json: 1000·1001겹 중첩과 16MB, csv: 20만 행, xml: 8MB·붙여 넣기·XPath·1001겹, JSON Schema: uniqueItems 8만·오류 8만·재귀 1000겹, toml: 10만 줄·1001겹)
// node run.mjs <빌드 폴더> <출력 json>
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const [root, outFile] = process.argv.slice(2);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
	let p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
	if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
	if (!fs.existsSync(p) && fs.existsSync(p + '.html')) p += '.html';
	if (!fs.existsSync(p)) return res.writeHead(404).end();
	res.writeHead(200, { 'content-type': TYPES[path.extname(p)] ?? 'application/octet-stream' }).end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const out = { browser: browser.version() };

async function run(name, url, act, done, timeout = 60000) {
	const page = await browser.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 120)));
	await page.goto(base + url);
	await page.waitForLoadState('networkidle');
	const t = Date.now();
	let result;
	try {
		await act(page);
		result = await done(page, timeout);
	} catch (e) {
		result = 'timeout: ' + String(e.message).split('\n')[0].slice(0, 80);
	}
	const ms = Date.now() - t;
	out[name] = { result, seconds: ms < 10000 ? '<10' : '>=10', errors };
	console.log(name, ms, JSON.stringify(out[name]));
	await page.close();
}
// page.fill 은 큰 글을 한 글자씩 넣는 편집 명령이라 빈 textarea 에도 3000줄에 7초쯤 걸린다 (앱과 무관): 값을 바로 넣고 input 이벤트
const put = (page, sel, v) => page.evaluate(([s, v]) => { const e = document.querySelector(s); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, [sel, v]);
const N = 20000;
const base20k = Array.from({ length: N }, (_, i) => `line ${i} text`);
const stat = async (page, timeout) => {
	await page.waitForFunction(() => document.querySelectorAll('.diff-stat').length && !document.querySelector('.diff-stat')?.textContent?.includes('동일'), null, { timeout });
	const r = (await page.locator('.diff-stat').allTextContents()).join(' ');
	// 앞 3000줄만 그리고 더 보기 (누르면 9000줄 더)
	const trs = () => page.evaluate(() => document.querySelectorAll('.diff-view tr').length);
	const first = await trs();
	await page.getByRole('button', { name: /줄 더 보기/ }).click({ timeout });
	await page.waitForFunction((n) => document.querySelectorAll('.diff-view tr').length > n, first, { timeout });
	return `${r}, 처음 그린 줄 ${first}, 더 보기 뒤 ${await trs()}, ${(await page.locator('.diff-view').innerText()).match(/아직 그리지 않은 줄 [\d,]+개/)?.[0] ?? ''}`;
};
await run('diff-reversed', '/diff', async (p) => { await put(p, '#left', base20k.join('\n') + '\n'); await put(p, '#right', [...base20k].reverse().join('\n') + '\n'); }, stat);
await run('diff-every4', '/diff', async (p) => { await put(p, '#left', base20k.join('\n') + '\n'); await put(p, '#right', base20k.map((l, i) => (i % 4 ? l : l + ' x')).join('\n') + '\n'); }, stat);
const deep = (n) => '['.repeat(n) + ']'.repeat(n);
const jsonDone = async (page, timeout) => {
	await page.waitForFunction(() => document.querySelector('#json-error') || document.querySelector('[role=tree], .json-tree, details, button'), null, { timeout });
	await page.waitForTimeout(1500);
	const err = await page.locator('#json-error').count() ? (await page.locator('#json-error').innerText()).split('\n')[0] : null;
	return err ?? 'ok';
};
await run('json-depth-1000', '/json', async (p) => { await put(p, '#json-input', deep(1000)); }, async (page, timeout) => { const r = await jsonDone(page, timeout); await page.getByRole('button', { name: '모두 펼치기' }).click().catch(() => {}); await page.waitForTimeout(1000); return r; });
await run('json-depth-1001', '/json', async (p) => { await put(p, '#json-input', deep(1001)); }, jsonDone);
await run('json-16mb', '/json', async (p) => { await put(p, '#json-input', JSON.stringify(Array.from({ length: 200000 }, (_, i) => ({ id: i, name: `이름${i}`, tags: ['a', 'b'], nested: { x: i, y: [1, 2, 3] } })))); }, async (page, timeout) => { await page.waitForTimeout(3000); return await jsonDone(page, timeout); });
await run('csv-200k', '/csv', async (p) => {
	const rows = ['id,price,name,code,phone'];
	for (let i = 0; i < 200000; i++) rows.push(`${String(i).padStart(9, '0')},${i}.${i % 100},이름${i},${String(i % 1000).padStart(6, '0')},${1012345678 + i}`);
	await p.locator('input[type=file]').first().setInputFiles({ name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\n')) });
}, async (page, timeout) => { await page.getByText(/200000행 ×/).waitFor({ timeout }); return (await page.getByText(/200000행 ×/).innerText()).trim(); });
// 줄이 아주 많은 글은 Chromium 의 textarea 레이아웃이 느리다 (빈 페이지 textarea 하나에 2만 줄 1.4~3.4초, 8만 줄 34~56초, Firefox·WebKit 은 4만 줄 0.1초): 그 기준을 같이 재고,
// 1만 줄이 넘으면 BigText 가 입력칸을 감추고 요약을 보여 큰 글도 금방이다
// XML: 8MB(8만 항목·8만 줄) 정렬, 1001겹 중첩은 오류(호출 스택이 아니라 1000단계 한도), XPath 로 8만 개 고르기
const xml20k = '<?xml version="1.0"?><root>' + Array.from({ length: 20000 }, (_, i) => `<item id="${i}" type="t${i % 7}"><name>이름 ${i} &amp; x</name><tags><t>a</t><t>b</t></tags><v>${i * 1.5}</v></item>`).join('\n') + '</root>';
const xml80k = '<?xml version="1.0"?><root>' + Array.from({ length: 80000 }, (_, i) => `<item id="${i}" type="t${i % 7}"><name>이름 ${i} &amp; x</name><tags><t>a</t><t>b</t></tags><v>${i * 1.5}</v></item>`).join('\n') + '</root>';
const text = async (page, sel, timeout) => { await page.locator(sel).first().waitFor({ timeout }); return (await page.locator(sel).first().innerText()).split('\n')[0].trim(); };
await run('chromium-textarea-20k-lines', '/xml', async (p) => { await p.evaluate((v) => { const e = document.createElement('textarea'); document.body.append(e); e.value = v; e.offsetHeight; }, xml20k); }, async () => '빈 textarea 에 넣고 그리기만');
const big = async (page, id) => `${(await page.locator(`[data-big-for=${id}] p`).first().innerText()).trim()}, 입력칸 ${(await page.locator('#' + id).isVisible()) ? '보임' : '감춤'}`;
await run('xml-8mb', '/xml', async (p) => { await put(p, '#xml-in', xml80k); }, async (page, timeout) => { const st = await text(page, '#xml-stats', timeout); await page.waitForFunction(() => (document.querySelector('#xml-out')?.textContent?.length ?? 0) > 8e6, null, { timeout }); return `${st} / ${await big(page, 'xml-in')}`; });
// 실제 붙여 넣기 (ClipboardEvent): 입력칸에 그리기 전에 받아 요약으로. 비우기 → 빈 입력칸, 1만 1줄은 「입력칸에서 고치기」로 다시 입력칸에
await run('xml-paste-8mb', '/xml', async (p) => {
	// 예시 XML 이 들어 있어 Ctrl+A 로 고른 뒤 붙여 넣는다
	await p.locator('#xml-in').focus();
	await p.keyboard.press('ControlOrMeta+A');
	await p.evaluate((v) => { const dt = new DataTransfer(); dt.setData('text/plain', v); document.querySelector('#xml-in').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, xml80k.replace('<root>', '<root>\n'));
}, async (page, timeout) => {
	const st = await text(page, '#xml-stats', timeout);
	const b = await big(page, 'xml-in');
	await page.locator('[data-big-for=xml-in]').getByRole('button', { name: '비우기' }).click();
	const cleared = `비우기 뒤 입력칸 ${(await page.locator('#xml-in').isVisible()) ? '보임' : '감춤'} 값 ${await page.locator('#xml-in').inputValue().then((v) => v.length)}글자`;
	await put(page, '#xml-in', '<r>' + '<a/>\n'.repeat(10000) + '</r>');
	await page.locator('[data-big-for=xml-in]').getByRole('button', { name: '입력칸에서 고치기 (느릴 수 있음)' }).click();
	const forced = `고치기 뒤 입력칸 ${(await page.locator('#xml-in').isVisible()) ? '보임' : '감춤'}, 요약 ${await page.locator('[data-big-for=xml-in]').count()}개`;
	return `${st} / ${b} / ${cleared} / ${forced}`;
});
await run('xml-xpath-20k', '/xml?tab=xpath', async (p) => { await put(p, '#xml-in', xml20k); await put(p, '#xpath-expr', '//item[@type="t3"]/name'); }, async (page, timeout) => `${await text(page, '#xpath-count', timeout)}, 그린 항목 ${await page.locator('#xpath-items li').count()}`);
await run('xml-depth-1001', '/xml', async (p) => { await put(p, '#xml-in', '<a>'.repeat(1001) + '</a>'.repeat(1001)); }, (page, timeout) => text(page, '#xml-error', timeout));
await run('xml-depth-100k', '/xml', async (p) => { await put(p, '#xml-in', '<a>'.repeat(100000) + '</a>'.repeat(100000)); }, (page, timeout) => text(page, '#xml-error', timeout));
// JSON Schema: 8만 항목 uniqueItems (예전 짝마다 비교로 76초), 항목마다 틀린 8만 개 오류 표, 재귀 스키마로 1000겹
const items80k = Array.from({ length: 80000 }, (_, i) => ({ id: i, name: `n${i}`, tags: ['a', 'b'], o: { y: 1, x: i } }));
const schemaRun = (name, value, schema) => run(name, '/json', async (p) => { await put(p, '#json-input', JSON.stringify(value)); await p.locator('#tab-schema').click(); await p.getByRole('button', { name: '스키마로 검사', exact: true }).click(); await put(p, '#schema-in', JSON.stringify(schema)); }, async (page, timeout) => {
	await page.locator('#schema-valid, #schema-count, #schema-error').first().waitFor({ timeout });
	const r = await text(page, '#schema-valid, #schema-count, #schema-error', timeout);
	return `${r}${await page.locator('#schema-errors tbody tr').count() ? `, 그린 줄 ${await page.locator('#schema-errors tbody tr').count()}` : ''}${await page.locator('#schema-more').count() ? ', 앞 500개만' : ''}`;
});
await schemaRun('schema-unique-80k', [...items80k, { o: { x: 7, y: 1 }, tags: ['a', 'b'], name: 'n7', id: 7 }], { type: 'array', uniqueItems: true, items: { type: 'object', required: ['id'] } });
await schemaRun('schema-80k-errors', items80k, { type: 'array', items: { properties: { id: { type: 'string' } } } });
let nest = 0;
for (let i = 0; i < 1000; i++) nest = [nest];
await schemaRun('schema-ref-depth-1000', nest, { $ref: '#/$defs/n', $defs: { n: { anyOf: [{ type: 'integer' }, { type: 'array', items: { $ref: '#/$defs/n' } }] } } });
// TOML: [[server]] 2만 개(10만 줄 2MB)를 JSON 으로, 1001겹 배열은 오류
const toml20k = Array.from({ length: 20000 }, (_, i) => `[[server]]\nname = "s${i}"\nport = ${8000 + (i % 1000)}\ntags = ["a", "b"]\nmeta = { x = ${i}, y = "z" }\n`).join('\n');
const tomlRun = (name, src, done) => run(name, '/yaml', async (p) => { await p.locator('#in-fmt').selectOption('toml'); await p.getByRole('button', { name: 'JSON', exact: true }).click().catch(() => {}); await put(p, '#cfg-input', src); }, done);
await tomlRun('toml-100k-lines', toml20k, async (page, timeout) => { await page.waitForFunction(() => (document.querySelector('#cfg-output')?.textContent ?? '').includes('s19999'), null, { timeout }); return `출력 ${Math.round((await page.evaluate(() => document.querySelector('#cfg-output').textContent.length)) / 1e5) / 10}MB`; });
await tomlRun('toml-depth-1001', 'a = ' + '['.repeat(1001) + ']'.repeat(1001), (page, timeout) => text(page, '#cfg-error', timeout));
// BigText 를 쓰는 페이지마다: 보이는 입력칸에 2만 줄 → 요약으로 바뀐 칸 수 / 보이는 칸 수, 모두 3초 안인지 (그대로 두면 Chromium textarea 만으로 1.4초 넘음)
const lines20k = Array.from({ length: 20000 }, (_, i) => `2026-12-23 10:${String(i % 60).padStart(2, '0')}:00.123 INFO [main] c.e.App - line ${i} user=u${i % 97} took=${i % 500}ms`).join('\n');
const BIGTEXT_PAGES = ['/text', '/text#길이 · 바이트', '/text#목록 비교 · 정렬', '/json', '/xml', '/yaml', '/diff', '/accesslog', '/applog', '/gclog', '/hserr', '/stacktrace', '/spring-startup', '/build', '/k8s', '/mask', '/csv', '/base64', '/hash', '/regex', '/sql', '/explain', '/heap-histo', '/metrics', '/openapi-diff'];
out.bigtextPages = {};
for (const r of BIGTEXT_PAGES) {
	const page = await browser.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 120)));
	// '/페이지#탭' 이면 그 탭을 눌러 연 뒤 (탭 안에만 있는 칸)
	const [route, tab] = r.split('#');
	await page.goto(base + route);
	await page.waitForLoadState('networkidle');
	if (tab) {
		await page.getByRole('tab', { name: tab, exact: true }).click();
		await page.waitForTimeout(300);
	}
	// id 없는 작은 칸(예: /mask 의 사용자 단어)도 있어 순번 표시를 붙여 고른다
	const ids = await page.evaluate(() => [...document.querySelectorAll('main textarea')].filter((t) => t.checkVisibility() && !t.readOnly).map((t, i) => ((t.dataset.bt = String(i)), t.id)));
	let summaries = 0;
	let slow = 0;
	for (const [i, id] of ids.entries()) {
		const ms = await page.evaluate(async ([i, v]) => {
			// 앞 칸을 채우고 비우는 사이에 페이지가 입력칸을 다시 만들 수 있어 (표시가 사라짐) 칸마다 다시 고른다
			const t = [...document.querySelectorAll('main textarea')].filter((t) => (t.checkVisibility() || t.dataset.bt !== undefined) && !t.readOnly)[i] ?? document.querySelector(`[data-bt="${i}"]`);
			t.dataset.bt = String(i);
			const s = performance.now();
			t.value = v;
			t.dispatchEvent(new Event('input', { bubbles: true }));
			await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
			document.body.offsetHeight;
			return performance.now() - s;
		}, [i, lines20k]);
		if (id && (await page.locator(`[data-big-for="${id}"]`).count())) summaries++;
		// 칸마다 따로 잰다 (앞 칸 2만 줄이 남아 있으면 /mask 처럼 가릴 말 2만 개 × 원문 2만 줄 계산이 섞인다)
		await page.evaluate((i) => {
			const t = document.querySelector(`[data-bt="${i}"]`);
			if (!t) return;
			t.value = '';
			t.dispatchEvent(new Event('input', { bubbles: true }));
		}, i);
		if (ms > 3000) slow++;
	}
	out.bigtextPages[r] = `${summaries}/${ids.length}${slow ? `, 3초 넘음 ${slow}` : ''}${errors.length ? `, 오류 ${errors.join(' | ')}` : ''}`;
	console.log(r, out.bigtextPages[r]);
	await page.close();
}
fs.writeFileSync(outFile, JSON.stringify(out, null, 1) + '\n');
await browser.close();
server.close();
