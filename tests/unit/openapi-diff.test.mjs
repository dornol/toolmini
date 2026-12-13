import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { diffDocs, toMarkdown } from '../../src/lib/openapi-diff.ts';

const fx = (f) => readFileSync(new URL('../fixtures/openapi/' + f, import.meta.url), 'utf8');
const pick = (r, sev) => r.changes.filter((c) => c.sev === sev).map((c) => `${c.op ?? ''} | ${c.where} | ${c.msg}`);

describe('shop v1 (3.0) → v2 (3.1)', () => {
	const r = diffDocs(fx('diff/shop-v1.yaml'), fx('diff/shop-v2.yaml'));

	test('깨지는 변경', () => {
		expect(pick(r, 'breaking')).toEqual([
			'GET /orders | query 파라미터 status | enum 값이 빠짐: "CANCELLED"',
			'GET /orders | query 파라미터 storeId | 필수 파라미터가 생김',
			'GET /orders | 응답 200[].total | 타입이 바뀜: number → string',
			'POST /orders | 요청 본문 couponCode | 최대 길이 20 → 10',
			'POST /orders | 요청 본문 channel | 필수 속성이 생김',
			'POST /orders | 응답 201 | 성공 상태 코드가 바뀜: 201 → 200',
			'POST /orders | 응답 201→200 total | 타입이 바뀜: number → string',
			'GET /orders/{id} | 응답 200 total | 타입이 바뀜: number → string',
			'DELETE /orders/{orderId} | 작업 | 없어짐',
			'GET /users/{id} | 보안 | 인증 요구가 바뀜: 없음 → bearer'
		]);
	});

	test('방향에 따라 다른 판정', () => {
		const w = pick(r, 'warning');
		// 응답: enum 이 늘거나 null 이 오거나 정수 폭이 커지면 클라이언트 확인
		expect(w).toContain('GET /orders/{id} | 응답 200 status | enum 값이 늘어남: "REFUNDED" (모르는 값에 실패하는 클라이언트는 확인. Jackson 기본값은 실패)');
		expect(w).toContain('GET /orders/{id} | 응답 200 createdAt | null 이 올 수 있게 됨 (non-null 타입으로 만든 클라이언트는 확인)');
		expect(w).toContain('GET /orders/{id} | 응답 200 items[].qty | format 이 바뀜: int32 → int64 (int 로 받던 클라이언트가 넘칠 수 있음)');
		expect(w).toContain('GET /users/{id} | 응답 200 email | 필수가 아니게 됨 (빠져서 올 수 있음)');
		expect(w).toContain('POST /orders | 요청 본문 memo | 속성이 없어짐 (보내면 무시되거나, 모르는 속성을 막는 서버면 400)');
		expect(w).toContain('GET /legacy/report | 작업 | 없어짐 (deprecated 로 예고했던 것)');
		// 요청: 같은 int32 → int64 는 넓어진 것이라 참고
		const i = pick(r, 'info');
		expect(i).toContain('GET /orders | query 파라미터 page | format 이 바뀜: int32 → int64');
		expect(i).toContain('GET /orders | query 파라미터 size | 파라미터가 생김');
		expect(i).toContain('GET /orders/{id} | 경로 | 경로 변수 이름: /orders/{orderId} → /orders/{id}');
		expect(i).toContain('POST /orders/{id}/cancel | 작업 | 새로 생김');
		expect(i).toContain('GET /orders/{id} | 응답 200 discount | 속성이 생김');
	});

	test('개수·문서 정보·Markdown', () => {
		expect(r.counts).toEqual({ breaking: 10, warning: 15, info: 9 });
		expect(r.before).toMatchObject({ kind: 'OpenAPI 3.0.3', version: '1.4.0', ops: 6 });
		expect(r.after).toMatchObject({ kind: 'OpenAPI 3.1.0', version: '2.0.0', ops: 5 });
		const md = toMarkdown(r);
		expect(md).toMatch(/^## API 변경: Shop API 1\.4\.0 → Shop API 2\.0\.0/);
		expect(md).toContain('- `DELETE /orders/{orderId}` 없어짐');
	});

	test('거꾸로 비교하면 방향이 뒤집힌다', () => {
		const back = diffDocs(fx('diff/shop-v2.yaml'), fx('diff/shop-v1.yaml'));
		const b = pick(back, 'breaking');
		expect(b).toContain('POST /orders/{id}/cancel | 작업 | 없어짐');
		// v1 로 돌아가면 status enum 이 다시 넓어지고(요청: 참고), 응답에선 REFUNDED 가 빠짐(참고)
		expect(pick(back, 'info')).toContain('GET /orders | query 파라미터 status | enum 값이 늘어남: "CANCELLED"');
		expect(pick(back, 'warning')).toContain('GET /orders | query 파라미터 page | format 이 바뀜: int64 → int32');
	});
});

test.each(['petstore-swagger2.json', 'shop-3.0.yaml', 'springdoc-boot3.json', 'diff/shop-v1.yaml'])('%s: 자기 자신과 비교하면 변경 없음', (f) => {
	expect(diffDocs(fx(f), fx(f)).changes).toEqual([]);
});

describe('Swagger 2 ↔ OpenAPI 3 (합성)', () => {
	const v2 = JSON.stringify({
		swagger: '2.0',
		info: { title: 'T', version: '1' },
		consumes: ['application/json'],
		produces: ['application/json'],
		paths: {
			'/files': {
				post: {
					consumes: ['multipart/form-data'],
					parameters: [
						{ name: 'file', in: 'formData', type: 'file', required: true },
						{ name: 'tag', in: 'query', type: 'string', enum: ['a', 'b'] }
					],
					responses: { 200: { description: 'ok', schema: { $ref: '#/definitions/File' } } }
				}
			}
		},
		definitions: { File: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, size: { type: 'integer', 'x-nullable': true } } } }
	});
	const v3 = JSON.stringify({
		openapi: '3.0.3',
		info: { title: 'T', version: '2' },
		paths: {
			'/files': {
				post: {
					parameters: [{ name: 'tag', in: 'query', schema: { type: 'string', enum: ['a', 'b'] } }],
					requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['file'], properties: { file: { type: 'file' } } } } } },
					responses: { 200: { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/File' } } } } }
				}
			}
		},
		components: { schemas: { File: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, size: { type: 'integer', nullable: true } } } } }
	});
	test('2.0 → 3.0 이전에서 바뀐 것 없음 (formData → requestBody, definitions → components, x-nullable → nullable)', () => {
		expect(diffDocs(v2, v3).changes).toEqual([]);
	});
});

test('순환 참조 스키마', () => {
	const doc = (extra) =>
		JSON.stringify({
			openapi: '3.0.0',
			info: { title: 'T', version: '1' },
			paths: { '/n': { get: { responses: { 200: { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Node' } } } } } } } },
			components: { schemas: { Node: { type: 'object', properties: { name: { type: 'string' }, children: { type: 'array', items: { $ref: '#/components/schemas/Node' } }, ...extra } } } }
		});
	const r = diffDocs(doc({}), doc({ color: { type: 'string' } }));
	expect(r.changes.map((c) => c.where)).toEqual(['응답 200 color']);
});

test('잘못된 문서', () => {
	expect(() => diffDocs('{"info":{}}', '{"openapi":"3.0.0"}')).toThrow('openapi·swagger 버전 필드가 없습니다');
});
