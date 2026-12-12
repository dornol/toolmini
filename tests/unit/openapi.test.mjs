import { it } from 'vitest';
// openapi.ts 단위 테스트. 실제 springdoc(Spring Boot 3.5) 이 만든 /v3/api-docs(../fixtures/openapi/springdoc-boot3.json, spring/make.sh 가 받음)와
// 직접 쓴 OpenAPI 3.0 YAML·Swagger 2.0 문서
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as B from '../../src/lib/reqbook.ts';
import * as O from '../../src/lib/openapi.ts';
const D = new URL('../fixtures/openapi/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(D + f, 'utf8');
const reqs = (col) => [...B.walkRequests(col.items)].map((x) => ({ ...x.req, folder: x.path.at(-1)?.name }));
const byName = (col, n) => reqs(col).find((r) => r.name === n);
const v = (col, k) => col.vars.find((x) => x.key === k);
const t = (name, fn) => it(name, fn);

t('springdoc 문서: 태그 폴더·경로 변수·쿼리·JSON 본문 예시', () => {
	const r = B.importAny(read('springdoc-boot3.json'));
	assert.equal(r.kind, 'OpenAPI 3.1.0');
	const col = r.collections[0];
	assert.equal(col.name, 'OpenAPI definition v0');
	assert.equal(v(col, 'baseUrl').value, 'http://localhost:8080');
	assert.equal(r.envs.length, 0);
	const all = reqs(col);
	assert.ok(all.length >= 6);
	assert.ok(all.every((x) => x.folder === 'item-controller'), all.map((x) => x.folder).join());
	const list = byName(col, 'list');
	assert.equal(list.method, 'GET');
	assert.equal(list.url, '{{baseUrl}}/api/items');
	assert.deepEqual(list.query.map((q) => [q.key, q.value, q.on]), [['page', '0', false], ['q', '', false]]);
	const get = byName(col, 'get');
	assert.equal(get.url, '{{baseUrl}}/api/items/{{id}}');
	assert.ok(v(col, 'id'));
	const create = byName(col, 'create');
	assert.equal(create.body.mode, 'raw');
	assert.equal(create.body.lang, 'json');
	assert.deepEqual(Object.keys(JSON.parse(create.body.text)).sort(), ['name', 'price']);
	// 코드 생성까지
	const ws = { v: 1, collections: [col], envs: [], open: [] };
	const built = B.buildReq(ws, create.id);
	assert.equal(built.req.url, 'http://localhost:8080/api/items');
	assert.ok(built.req.headers.some(([k, x]) => k === 'Content-Type' && x === 'application/json'));
});

t('OpenAPI 3.0 YAML: 서버 변수·환경·보안·폼·파일·쿠키·allOf/oneOf·readOnly·순환 참조', () => {
	const r = B.importAny(read('shop-3.0.yaml'));
	assert.equal(r.kind, 'OpenAPI 3.0.3');
	const col = r.collections[0];
	assert.equal(col.name, 'Shop API 1.4.0');
	assert.equal(v(col, 'baseUrl').value, 'https://prod.api.example.test/v1');
	assert.deepEqual(r.envs.map((e) => e.vars[0].value), ['https://prod.api.example.test/v1', 'http://localhost:8080/v1']);
	assert.deepEqual(col.auth, { type: 'bearer', token: '{{token}}' });
	assert.ok(v(col, 'token').secret);
	assert.deepEqual(col.items.filter((i) => i.kind === 'folder').map((f) => f.name), ['products', 'orders']);
	const list = byName(col, '상품 목록');
	assert.deepEqual(list.query.map((q) => [q.key, q.value, q.on]), [['page', '0', false], ['category', 'book', false]]);
	assert.deepEqual(list.headers.find((h) => h.key === 'X-Request-Id'), { key: 'X-Request-Id', value: '3fa85f64-5717-4562-b3fc-2c963f66afa6', on: true });
	assert.equal(list.headers.find((h) => h.key === 'Accept').value, 'application/json');
	assert.equal(list.auth.type, 'inherit');
	const create = byName(col, '상품 만들기');
	assert.deepEqual(JSON.parse(create.body.text), { name: '책', price: 15000, category: 'book' });
	assert.match(create.desc, /application\/xml/);
	const one = byName(col, '상품 하나');
	assert.equal(one.url, '{{baseUrl}}/products/{{productId}}');
	assert.equal(v(col, 'productId').value, '42');
	assert.deepEqual(one.auth, { type: 'none' });
	assert.ok(byName(col, '상품 고치기 (deprecated)'));
	assert.equal(byName(col, '상품 고치기 (deprecated)').body.lang, 'json');
	const img = byName(col, '상품 사진 올리기');
	assert.equal(img.body.mode, 'formdata');
	assert.deepEqual(img.body.fields.map((f) => [f.key, f.value, !!f.file, f.on]), [['file', '', true, true], ['caption', '앞면', false, false]]);
	const order = byName(col, '주문하기');
	assert.deepEqual(order.auth, { type: 'apikey', key: 'X-API-Key', value: '{{apiKey}}', in: 'header' });
	assert.equal(order.headers.find((h) => h.key === 'Cookie').value, 'session=abc123');
	const body = JSON.parse(order.body.text);
	assert.ok(!('id' in body), 'readOnly 는 요청 본문에서 뺌');
	assert.deepEqual(body.items, [{ productId: 0, quantity: 1 }]);
	assert.deepEqual(body.payment, { type: 'card', last4: '4242' });
	assert.equal(body.memo, 'string');
	const token = byName(col, '토큰 받기');
	assert.equal(token.folder, undefined, '태그 없는 요청은 모음 바로 아래');
	assert.deepEqual(token.body, { mode: 'urlencoded', fields: [{ key: 'grant_type', value: 'client_credentials', on: true }, { key: 'scope', value: 'string', on: false }] });
	assert.deepEqual(byName(col, '보고서').auth, { type: 'bearer', token: '{{accessToken}}' });
	assert.ok(r.warnings.some((w) => /OAuth 2\.0/.test(w)));
});

t('Swagger 2.0: host·basePath·schemes, body·formData, basic·쿼리 API 키', () => {
	const r = B.importAny(read('petstore-swagger2.json'));
	assert.equal(r.kind, 'Swagger 2.0');
	const col = r.collections[0];
	assert.equal(v(col, 'baseUrl').value, 'https://pets.example.test/api');
	assert.equal(r.envs.length, 2);
	assert.deepEqual(col.auth, { type: 'basic', user: '{{username}}', pass: '{{password}}' });
	const list = byName(col, '목록');
	assert.deepEqual(list.query.map((q) => [q.key, q.value, q.on]), [['limit', '20', false], ['status', 'available,sold', true]]);
	const add = byName(col, '추가');
	assert.deepEqual(JSON.parse(add.body.text), { name: 'doggie', tags: ['string'], status: 'available' });
	const photo = byName(col, '사진');
	assert.equal(photo.body.mode, 'formdata');
	assert.ok(photo.body.fields.find((f) => f.key === 'file').file);
	assert.deepEqual(photo.auth, { type: 'apikey', key: 'api_key', value: '{{apiKey}}', in: 'query' });
	const login = byName(col, '로그인');
	assert.equal(login.body.mode, 'urlencoded');
	assert.deepEqual(login.auth, { type: 'none' });
});

t('알아보기·오류', () => {
	assert.ok(O.looksLikeOpenApi(read('shop-3.0.yaml')));
	assert.ok(O.looksLikeOpenApi(read('springdoc-boot3.json')));
	assert.ok(!O.looksLikeOpenApi('{"info":{},"item":[]}'));
	assert.throws(() => B.importAny('openapi: 3.0.0\ninfo: {title: x}\npaths: {}\n'), /요청이 없습니다/);
	const ext = B.importAny('{"openapi":"3.0.0","info":{"title":"x"},"paths":{"/a":{"post":{"requestBody":{"content":{"application/json":{"schema":{"$ref":"other.yaml#/X"}}}}}}}}');
	assert.ok(ext.warnings.some((w) => /외부 참조/.test(w)));
	assert.ok(ext.warnings.some((w) => /servers/.test(w)));
});
