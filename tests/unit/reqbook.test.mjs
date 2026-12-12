import { it } from 'vitest';
// reqbook.ts 단위 테스트. 가져오기 자료(../fixtures/requests):
//  chromium.har      — make-har.mjs 가 Chromium 으로 실제 녹화 (Playwright)
//  postman-v21.json  — Postman Collection v2.1 형식으로 손으로 작성 (공식 JSON 스키마로 검증함)
//  postman-v20.json  — v2.0 형식 (auth 가 객체, header 가 문자열)
//  postman-env.json · insomnia-v4.json · chrome-devtools.har — 각 도구의 내보내기 구조대로 손으로 작성
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as B from '../../src/lib/reqbook.ts';
import * as C from '../../src/lib/curl.ts';
const D = new URL('../fixtures/requests/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(D + f, 'utf8');
const reqs = (items) => [...B.walkRequests(items)].map((x) => x.req);
const byName = (col, name) => reqs(col.items).find((r) => r.name === name);
const t = (name, fn) => it(name, fn);
/** 모음 하나 + 환경 하나로 작업 공간 */
function wsOf(col, env) {
	const ws = B.emptyWorkspace();
	ws.collections.push(col);
	if (env) { ws.envs.push(env); ws.activeEnv = env.id; }
	return ws;
}

t('주소·쿼리 나누기와 합치기: 인코딩·{{변수}} 를 건드리지 않음', () => {
	const s = B.splitUrl('{{baseUrl}}/v1/search?q=%ED%82%A4&tag=a+b&flag&x={{v}}#frag');
	assert.equal(s.url, '{{baseUrl}}/v1/search');
	assert.deepEqual(s.query.map((q) => [q.key, q.value]), [['q', '%ED%82%A4'], ['tag', 'a+b'], ['flag', ''], ['x', '{{v}}']]);
	s.query[1].on = false;
	assert.equal(B.joinUrl(s.url, s.query), '{{baseUrl}}/v1/search?q=%ED%82%A4&flag&x={{v}}');
});

t('Postman Collection v2.1: 폴더·인증 상속·꺼 둔 항목·본문 방식·경로 변수·스크립트 경고', () => {
	const r = B.importAny(read('postman-v21.json'));
	assert.equal(r.kind, 'Postman Collection v2.1');
	const col = r.collections[0];
	assert.equal(col.name, 'Shop API');
	assert.deepEqual(col.auth, { type: 'bearer', token: '{{token}}' });
	assert.deepEqual(col.vars.map((v) => v.key), ['baseUrl', 'apiKey']);
	assert.deepEqual(col.items.map((i) => `${i.kind}:${i.name}`), ['folder:Orders', 'folder:Auth', 'request:Upload', 'request:Raw file', 'request:GraphQL']);
	const list = byName(col, 'List orders');
	assert.equal(list.url, '{{baseUrl}}/v1/orders');
	assert.deepEqual(list.query.map((q) => `${q.key}=${q.value}${q.on ? '' : '(off)'}`), ['status=paid', 'page=1', 'sort=createdAt,desc(off)']);
	assert.deepEqual(list.headers.map((h) => h.on), [true, false]);
	assert.equal(byName(col, 'Get order').url, '{{baseUrl}}/v1/orders/42'); // :orderId → 42
	assert.deepEqual(byName(col, 'Create order').body, { mode: 'raw', lang: 'json', text: '{\n  "item": "키보드",\n  "qty": 2\n}' });
	assert.deepEqual(byName(col, 'Login (form)').body.fields.map((f) => f.on), [true, true, false]);
	assert.equal(col.items[1].auth.type, 'none'); // Auth 폴더: noauth
	assert.deepEqual(byName(col, 'Basic').auth, { type: 'basic', user: 'admin', pass: 's3cret' });
	assert.deepEqual(byName(col, 'OAuth2 token').auth, { type: 'bearer', token: 'at-xyz' });
	const up = byName(col, 'Upload');
	assert.deepEqual(up.auth, { type: 'apikey', key: 'X-API-Key', value: '{{apiKey}}', in: 'header' });
	assert.deepEqual(up.body.fields.map((f) => [f.key, f.value, !!f.file]), [['file', '/tmp/report.pdf', true], ['note', '월간 보고서', false]]);
	assert.deepEqual([up.follow, up.insecure], [false, true]);
	assert.deepEqual(byName(col, 'Raw file').body, { mode: 'file', path: './data.bin' });
	assert.deepEqual(JSON.parse(byName(col, 'GraphQL').body.text), { query: 'query { me { id } }', variables: { a: 1 } });
	assert.equal(r.warnings.length, 3);
	assert.match(r.warnings.join('\n'), /OAuth 2\.0[\s\S]*GraphQL[\s\S]*스크립트\(pre-request·test\) 2개/);
});

t('Postman v2.0(인증 객체·헤더 문자열)·Postman 환경·Insomnia v4', () => {
	const v20 = B.importAny(read('postman-v20.json')).collections[0];
	const ping = byName(v20, 'Ping');
	assert.deepEqual(ping.auth, { type: 'bearer', token: 'v20-token' });
	assert.deepEqual(ping.headers.map((h) => `${h.key}: ${h.value}`), ['Accept: text/plain', 'X-Trace: abc']);
	assert.deepEqual(ping.query.map((q) => q.key), ['x']);
	assert.deepEqual(byName(v20, 'Basic v2.0').auth, { type: 'basic', user: 'u', pass: 'p' });

	const env = B.importAny(read('postman-env.json'));
	assert.equal(env.kind, 'Postman 환경');
	assert.deepEqual(env.envs[0].vars.map((v) => `${v.key}${v.secret ? '*' : ''}${v.on ? '' : '(off)'}`), ['baseUrl', 'token*', 'unused(off)']);

	const ins = B.importAny(read('insomnia-v4.json'));
	assert.equal(ins.kind, 'Insomnia v4');
	const ic = ins.collections[0];
	assert.deepEqual(ic.vars.map((v) => `${v.key}=${v.value}`), ['baseUrl=https://api.example.test']);
	assert.deepEqual(ins.envs.map((e) => e.name), ['Dev']);
	assert.deepEqual(ic.items[0].items.map((r) => r.name), ['Create item', 'List items']); // metaSortKey 순
	const li = byName(ic, 'List items');
	assert.equal(li.url, '{{baseUrl}}/items'); // {{ _.baseUrl }} → {{baseUrl}}
	assert.deepEqual(li.auth, { type: 'bearer', token: '{{token}}' });
	assert.deepEqual(li.query.map((q) => q.on), [true, false]);
	assert.deepEqual(byName(ic, 'Create item').headers, []); // Content-Type 은 본문 형식으로
	assert.equal(byName(ic, 'Login').body.mode, 'urlencoded');
	assert.match(ins.warnings[0], /템플릿 태그/);
});

t('HAR: 실제 Chromium 녹화(본문 원문만 있는 form)·DevTools 형식(_resourceType·multipart)', () => {
	const r = B.importAny(read('chromium.har'));
	const col = r.collections[0];
	assert.equal(col.name, 'HAR: Order Admin');
	const list = reqs(col.items);
	assert.deepEqual(list.map((x) => `${x.method} ${x.url.replace('http://127.0.0.1:8080', '')}`), ['GET /', 'GET /api/items', 'POST /api/items', 'POST /api/login', 'POST /api/files', 'PUT /api/items/7', 'DELETE /api/items/7']);
	assert.deepEqual(list[1].query.map((q) => `${q.key}=${q.value}`), ['page=1', 'q=%ED%82%A4%EB%B3%B4%EB%93%9C']);
	assert.deepEqual(list[2].body, { mode: 'raw', lang: 'json', text: '{"name":"키보드","qty":2}' });
	assert.deepEqual(list[3].body.fields.map((f) => `${f.key}=${f.value}`), ['username=demo', 'password=p@ss word']);
	assert.equal(list[4].body.mode, 'none'); // Playwright 는 multipart 본문을 담지 않음
	for (const x of list) assert.ok(!x.headers.some((h) => /^(sec-|host$|content-length$|connection$|accept-encoding$)/i.test(h.key)), x.name);
	assert.match(r.warnings.join('\n'), /정적 파일.*2개[\s\S]*똑같은 요청 1개[\s\S]*multipart 본문이 HAR 에 없는 요청 1개[\s\S]*쿠키·토큰/);
	assert.equal(reqs(B.importAny(read('chromium.har'), { harAll: true }).collections[0].items).length, 9);

	const d = B.importAny(read('chrome-devtools.har')).collections[0];
	assert.deepEqual(d.items.map((f) => f.name), ['app.example.test', 'api.example.test']); // 호스트별 폴더
	const [orders, files, login] = d.items[1].items;
	assert.deepEqual(orders.headers.map((h) => h.key), ['accept', 'authorization']); // :path 같은 가짜 헤더·sec-ch-* 뺌
	assert.deepEqual(files.body.fields.map((f) => [f.key, f.value, !!f.file]), [['note', '월간 보고서', false], ['file', 'report.txt', true]]);
	assert.deepEqual(files.headers, []);
	assert.deepEqual(login.body.fields.map((f) => `${f.key}=${f.value}`), ['username=demo', 'password=p@ss']);
});

t('코드로: 환경 > 모음 변수, 인증 물려받기, API 키 쿼리, form 인코딩, 없는 변수, 변수 그대로', () => {
	const col = B.importAny(read('postman-v21.json')).collections[0];
	const env = B.importAny(read('postman-env.json')).envs[0];
	const ws = wsOf(col, env);
	const b = (name, resolve = true) => B.buildReq(ws, byName(col, name).id, resolve);
	const list = b('List orders');
	assert.equal(list.req.url, 'https://stg.example.test/v1/orders?status=paid&page=1'); // 환경의 baseUrl 이 이김
	assert.deepEqual(list.req.headers, [['Accept', 'application/json'], ['Authorization', 'Bearer stg-token']]);
	assert.equal(list.authFrom, 'Shop API');
	assert.deepEqual(list.secrets, ['stg-token']);
	const login = b('Login (form)');
	assert.equal(login.req.body.text, 'username=demo&password={{password}}');
	assert.deepEqual(login.missing, ['password']);
	assert.ok(!login.req.headers.some(([k]) => k === 'Authorization')); // 폴더가 noauth
	assert.match(login.req.warnings.at(-1), /값이 없는 변수: \{\{password\}\}/);
	assert.deepEqual(b('Basic').req.user, ['admin', 's3cret']);
	assert.equal(C.toCurl(b('Upload').req), "curl https://stg.example.test/v1/files \\\n  -H 'X-API-Key: k-123' \\\n  -F file=@/tmp/report.pdf \\\n  --form-string 'note=월간 보고서' \\\n  -k");
	const keep = b('Create order', false);
	assert.equal(keep.req.url, '{{baseUrl}}/v1/orders');
	assert.deepEqual(keep.req.headers.at(-1), ['Authorization', 'Bearer {{token}}']);
	// API 키를 쿼리로, 동적 변수
	const r = B.newRequest('k', { url: 'api.example.test/x', query: [B.kv('id', '{{$randomInt}}')], auth: { type: 'apikey', key: 'api_key', value: 'abc', in: 'query' }, body: { mode: 'urlencoded', fields: [B.kv('q', 'a b&c=d')] }, method: 'POST' });
	col.items.push(r);
	const k = B.buildReq(ws, r.id);
	assert.match(k.req.url, /^https:\/\/api\.example\.test\/x\?id=\d+&api_key=abc$/); // 스킴이 없으면 https
	assert.equal(k.req.body.text, 'q=a+b%26c%3Dd');
	assert.deepEqual(k.req.headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
	// 비밀 값 가리기 (Basic 은 base64 로 바뀐 것까지)
	assert.equal(B.maskSecrets(C.toCurl(list.req), list.secrets).includes('stg-token'), false);
	assert.match(B.maskSecrets(C.generate(b('Basic').req, 'fetch', { jsonObject: true }), []), /Basic •••/);
});

t('Postman v2.1 로 내보내고 다시 가져오면 같음 (환경 포함, 비밀 값은 기본으로 비움)', () => {
	const src = B.importAny(read('postman-v21.json')).collections[0];
	const sig = (col) => reqs(col.items).map((r) => JSON.stringify([r.name, r.method, r.url, r.query, r.headers, r.body, r.auth, r.follow, r.insecure]));
	const out = JSON.parse(B.exportPostman(src));
	assert.equal(out.info.schema, 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json');
	assert.deepEqual(out.item[0].item[0].request.url.host, ['{{baseUrl}}']);
	assert.deepEqual(out.item[0].item[0].request.url.path, ['v1', 'orders']);
	const back = B.importAny(JSON.stringify(out)).collections[0];
	assert.deepEqual(sig(back), sig(src));
	assert.deepEqual(back.items[1].auth, { type: 'none' });

	const env = B.importAny(read('postman-env.json')).envs[0];
	const e1 = JSON.parse(B.exportPostmanEnv(env));
	assert.deepEqual(e1.values.map((v) => [v.key, v.value, v.type]), [['baseUrl', 'https://stg.example.test', 'default'], ['token', '', 'secret'], ['unused', 'x', 'default']]);
	assert.equal(JSON.parse(B.exportPostmanEnv(env, { secrets: true })).values[1].value, 'stg-token');
});

t('이 도구 형식 백업·복원, curl 명령 가져오기, 트리 편집', () => {
	const ws = B.sampleWorkspace();
	const json = B.exportBook(ws);
	assert.ok(!json.includes('local-dev-token') && !json.includes('demo1234')); // 비밀 값은 비움
	assert.ok(B.exportBook(ws, { secrets: true }).includes('local-dev-token'));
	const back = B.importAny(json);
	assert.equal(back.kind, '이 도구의 내보내기');
	assert.equal(B.countRequests(back.collections[0].items), 5);
	assert.notEqual(back.collections[0].id, ws.collections[0].id); // 새 id
	assert.deepEqual(back.envs.map((e) => e.name), ['로컬', '운영']);

	const cu = B.importAny(`curl 'https://api.example.test/v1/login' -H 'Authorization: Bearer abc' --data-urlencode 'user=홍 길동' -d 'x=1'\n\n$ curl -X PUT https://api.example.test/v1/items/1 -H 'Content-Type: application/json' -d '{"a":1}' -u u:p -L`);
	const [a, b] = cu.collections[0].items;
	assert.deepEqual([a.method, a.url, a.auth.type, a.body.mode], ['POST', 'https://api.example.test/v1/login', 'bearer', 'urlencoded']);
	assert.deepEqual(a.body.fields.map((f) => `${f.key}=${f.value}`), ['user=홍 길동', 'x=1']);
	assert.deepEqual([b.name, b.method, b.body.mode, b.body.lang, b.headers.length, b.auth.type, b.follow], ['PUT /v1/items/1', 'PUT', 'raw', 'json', 0, 'basic', true]);

	const col = ws.collections[0];
	const folder = col.items[0];
	const del = folder.items[2];
	assert.deepEqual(B.findPath(ws, del.id).map((n) => n.name), ['예시 API', '사용자', '사용자 지우기']);
	assert.ok(B.moveNode(ws, del.id, -1));
	assert.deepEqual(folder.items.map((r) => r.name), ['사용자 목록', '사용자 지우기', '사용자 만들기']);
	assert.equal(B.moveNode(ws, folder.items[0].id, -1), false);
	const copy = B.cloneNode(folder);
	assert.notEqual(copy.items[0].id, folder.items[0].id);
	assert.equal(B.removeNode(ws, del.id).name, '사용자 지우기');
	assert.equal(B.findPath(ws, del.id), undefined);
});

t('읽지 못하는 형식은 알기 쉬운 오류', () => {
	assert.throws(() => B.importAny('{"requests":[],"order":[]}'), /Postman v1/);
	assert.throws(() => B.importAny('{"openapi":"3.0.0"}'), /요청이 없습니다/);
	assert.throws(() => B.importAny('hello'), /JSON 이 아니고 curl 명령도 아닙니다/);
	assert.throws(() => B.importAny('{"a":1}'), /알 수 있는 형식이 아닙니다/);
	assert.equal(B.parseMultipart('--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--\r\n', 'x')[0].value, '1');
});
