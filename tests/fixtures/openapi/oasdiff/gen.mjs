// openapi-diff.ts 를 oasdiff 와 맞추는 시험 자료: 작은 기준 명세(OpenAPI 3.0, 합성)에 바꾸기를 하나씩 해서 쌍을 만든다
import fs from 'node:fs';
import path from 'node:path';

export function base() {
	return {
		openapi: '3.0.3',
		info: { title: 'Shop API', version: '1.0.0' },
		paths: {
			'/items': {
				get: {
					operationId: 'listItems',
					parameters: [
						{ name: 'page', in: 'query', schema: { type: 'integer', format: 'int32', minimum: 0 } },
						{ name: 'sort', in: 'query', schema: { type: 'string', enum: ['name', 'price'] } },
						{ name: 'X-Trace', in: 'header', schema: { type: 'string' } }
					],
					responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Item' } } } } } }
				},
				post: {
					operationId: 'createItem',
					requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/NewItem' } } } },
					responses: { 201: { description: 'Created', content: { 'application/json': { schema: { $ref: '#/components/schemas/Item' } } } }, 400: { description: 'Bad' } }
				}
			},
			'/items/{id}': {
				parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }],
				get: { operationId: 'getItem', responses: { 200: { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/Item' } } } }, 404: { description: 'NF' } } },
				delete: { operationId: 'deleteItem', responses: { 204: { description: 'Gone' } } }
			}
		},
		components: {
			schemas: {
				Item: {
					type: 'object',
					required: ['id', 'name', 'status'],
					properties: {
						id: { type: 'integer', format: 'int64' },
						name: { type: 'string', maxLength: 50 },
						price: { type: 'number' },
						status: { type: 'string', enum: ['ON', 'OFF'] },
						tags: { type: 'array', items: { type: 'string' } },
						memo: { type: 'string' }
					}
				},
				NewItem: {
					type: 'object',
					required: ['name'],
					properties: {
						name: { type: 'string', minLength: 1, maxLength: 50 },
						price: { type: 'number', minimum: 0 },
						kind: { type: 'string', enum: ['A', 'B'] },
						memo: { type: 'string' }
					}
				}
			}
		}
	};
}

const P = (d) => d.paths;
const S = (d) => d.components.schemas;
const listParams = (d) => P(d)['/items'].get.parameters;
const param = (d, n) => listParams(d).find((p) => p.name === n);

/** 이름 → 바꾸기 */
export const MUTATIONS = {
	'op-removed': (d) => delete P(d)['/items/{id}'].delete,
	'op-added': (d) => (P(d)['/items/{id}'].put = { operationId: 'putItem', responses: { 200: { description: 'OK' } } }),
	'path-removed': (d) => delete P(d)['/items/{id}'],
	'op-deprecated-then-removed': (d) => delete P(d)['/items/{id}'].delete,
	'op-deprecated': (d) => (P(d)['/items/{id}'].delete.deprecated = true),
	'path-param-renamed': (d) => {
		const p = P(d)['/items/{id}'];
		delete P(d)['/items/{id}'];
		p.parameters[0].name = 'itemId';
		P(d)['/items/{itemId}'] = p;
	},
	'query-param-added-optional': (d) => listParams(d).push({ name: 'size', in: 'query', schema: { type: 'integer' } }),
	'query-param-added-required': (d) => listParams(d).push({ name: 'storeId', in: 'query', required: true, schema: { type: 'integer' } }),
	'query-param-removed': (d) => listParams(d).splice(0, 1),
	'query-param-became-required': (d) => (param(d, 'page').required = true),
	'query-param-type-changed': (d) => (param(d, 'page').schema = { type: 'string' }),
	'query-param-format-widened': (d) => (param(d, 'page').schema.format = 'int64'),
	'query-param-enum-value-removed': (d) => (param(d, 'sort').schema.enum = ['name']),
	'query-param-enum-value-added': (d) => param(d, 'sort').schema.enum.push('date'),
	'query-param-min-increased': (d) => (param(d, 'page').schema.minimum = 1),
	'header-param-became-required': (d) => (param(d, 'X-Trace').required = true),
	'request-body-became-optional': (d) => (P(d)['/items'].post.requestBody.required = false),
	'request-required-prop-added': (d) => {
		S(d).NewItem.properties.channel = { type: 'string' };
		S(d).NewItem.required.push('channel');
	},
	'request-optional-prop-added': (d) => (S(d).NewItem.properties.color = { type: 'string' }),
	'request-prop-removed': (d) => delete S(d).NewItem.properties.memo,
	'request-prop-became-required': (d) => S(d).NewItem.required.push('price'),
	'request-prop-became-optional': (d) => (S(d).NewItem.required = []),
	'request-prop-type-changed': (d) => (S(d).NewItem.properties.price = { type: 'string' }),
	'request-maxlength-decreased': (d) => (S(d).NewItem.properties.name.maxLength = 20),
	'request-maxlength-increased': (d) => (S(d).NewItem.properties.name.maxLength = 100),
	'request-minimum-increased': (d) => (S(d).NewItem.properties.price.minimum = 1),
	'request-enum-value-removed': (d) => (S(d).NewItem.properties.kind.enum = ['A']),
	'request-enum-value-added': (d) => S(d).NewItem.properties.kind.enum.push('C'),
	'request-media-type-removed': (d) => (P(d)['/items'].post.requestBody.content = { 'application/xml': P(d)['/items'].post.requestBody.content['application/json'] }),
	'response-prop-removed-required': (d) => {
		delete S(d).Item.properties.name;
		S(d).Item.required = ['id', 'status'];
	},
	'response-prop-removed-optional': (d) => delete S(d).Item.properties.memo,
	'response-prop-added': (d) => (S(d).Item.properties.discount = { type: 'number' }),
	'response-prop-became-optional': (d) => (S(d).Item.required = ['id', 'status']),
	'response-prop-type-changed': (d) => (S(d).Item.properties.price = { type: 'string' }),
	'response-prop-format-widened': (d) => (S(d).Item.properties.id.format = undefined),
	'response-enum-value-added': (d) => S(d).Item.properties.status.enum.push('SOLD'),
	'response-enum-value-removed': (d) => (S(d).Item.properties.status.enum = ['ON']),
	'response-became-nullable': (d) => (S(d).Item.properties.price.nullable = true),
	'response-array-items-type-changed': (d) => (S(d).Item.properties.tags.items = { type: 'integer' }),
	'response-success-code-changed': (d) => {
		const post = P(d)['/items'].post;
		post.responses[200] = post.responses[201];
		delete post.responses[201];
	},
	'response-code-added': (d) => (P(d)['/items/{id}'].get.responses[401] = { description: 'Unauthorized' }),
	'response-code-removed': (d) => delete P(d)['/items/{id}'].get.responses[404],
	'response-media-type-removed': (d) => (P(d)['/items/{id}'].get.responses[200].content = { 'application/xml': P(d)['/items/{id}'].get.responses[200].content['application/json'] }),
	'security-added': (d) => {
		d.components.securitySchemes = { bearer: { type: 'http', scheme: 'bearer' } };
		P(d)['/items/{id}'].get.security = [{ bearer: [] }];
	},
	'operation-id-changed': (d) => (P(d)['/items/{id}'].get.operationId = 'fetchItem')
};

// 지운 작업이 deprecated 로 예고됐던 경우: 기준 쪽에 deprecated 를 붙인다
export const BEFORE = { 'op-deprecated-then-removed': (d) => (P(d)['/items/{id}'].delete.deprecated = true) };

const clone = (o) => JSON.parse(JSON.stringify(o));
const walk = (o, f) => {
	if (Array.isArray(o)) o.forEach((x) => walk(x, f));
	else if (o && typeof o === 'object') {
		f(o);
		Object.values(o).forEach((x) => walk(x, f));
	}
};

/** 3.0 → 3.1: nullable 을 type 배열로 */
export function to31(d0) {
	const d = clone(d0);
	d.openapi = '3.1.0';
	walk(d, (o) => {
		if (o.nullable === true && typeof o.type === 'string') {
			o.type = [o.type, 'null'];
			delete o.nullable;
		}
	});
	return d;
}

/** 3.0 → Swagger 2.0: 스키마는 definitions, 본문은 in: body, 미디어 타입은 consumes·produces, nullable 은 x-nullable */
export function to2(d0) {
	const d = clone(d0);
	const fix = (o) => {
		walk(o, (x) => {
			if (typeof x.$ref === 'string') x.$ref = x.$ref.replace('#/components/schemas/', '#/definitions/');
			if (x.nullable === true) {
				x['x-nullable'] = true;
				delete x.nullable;
			}
		});
		return o;
	};
	const out = { swagger: '2.0', info: d.info, paths: {}, definitions: fix(d.components.schemas) };
	if (d.components.securitySchemes) out.securityDefinitions = { bearer: { type: 'apiKey', name: 'Authorization', in: 'header' } };
	const param = (p) => {
		const { schema, ...rest } = fix(p);
		return { ...rest, ...schema };
	};
	for (const [k, item] of Object.entries(d.paths)) {
		const o = {};
		if (item.parameters) o.parameters = item.parameters.map(param);
		for (const [m, op] of Object.entries(item)) {
			if (m === 'parameters') continue;
			const n = { ...op, parameters: (op.parameters ?? []).map(param), responses: {} };
			delete n.requestBody;
			if (op.requestBody) {
				const [type, media] = Object.entries(op.requestBody.content)[0];
				n.consumes = [type];
				n.parameters.push({ name: 'body', in: 'body', required: op.requestBody.required ?? false, schema: fix(media.schema) });
			}
			const produces = new Set();
			for (const [code, r] of Object.entries(op.responses)) {
				const [type, media] = Object.entries(r.content ?? {})[0] ?? [];
				if (type) produces.add(type);
				n.responses[code] = media ? { description: r.description, schema: fix(media.schema) } : { description: r.description };
			}
			if (produces.size) n.produces = [...produces];
			if (!n.parameters.length) delete n.parameters;
			o[m] = n;
		}
		out.paths[k] = o;
	}
	return out;
}

export function pairs(conv = (d) => d) {
	return Object.entries(MUTATIONS).map(([name, m]) => {
		const a = base();
		BEFORE[name]?.(a);
		const b = clone(a);
		m(b);
		return { name, before: JSON.stringify(conv(a), null, 1), after: JSON.stringify(conv(clone(b)), null, 1) };
	});
}

export function writeGen(dir, conv) {
	fs.mkdirSync(dir, { recursive: true });
	for (const p of pairs(conv)) {
		fs.writeFileSync(path.join(dir, `${p.name}.a.json`), p.before);
		fs.writeFileSync(path.join(dir, `${p.name}.b.json`), p.after);
	}
}
