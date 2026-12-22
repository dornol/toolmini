// /json 의 스키마 탭: 예시 JSON 으로 만든 스키마와 검사 결과 → cases.json (make.sh 가 Python jsonschema 로 같은지 본다)
// node_modules/.bin/jiti gen.mjs > cases.json
import * as S from "../../../src/lib/jsonschema.ts";

const order = { id: 1001, status: "PAID", createdAt: "2026-01-02T03:04:05Z", buyer: { email: "buyer@example.com", name: "홍길동", tags: ["vip"] }, items: [{ sku: "A-1", qty: 2, price: 12.5 }, { sku: "B-2", qty: 1, price: 3, note: null }], coupon: null };
const user = [{ id: "3f2b8c1e-8d4f-4a6b-9c2e-1a2b3c4d5e6f", age: 31, active: true, site: "https://example.com/u/1", ip: "10.0.0.1", birthday: "1995-04-03" }, { id: "0b6e4f8a-2c3d-4e5f-8a9b-0c1d2e3f4a5b", age: 27.5, active: false }];

// 만든 스키마로 검사할 값: 맞는 것과 하나씩 망가뜨린 것
export const SAMPLES = {
  order: { sample: order, opts: S.DEFAULT_INFER, tries: [order, { ...order, id: "1001" }, { ...order, buyer: { ...order.buyer, extra: 1 } }, { ...order, items: [{ sku: "A-1", qty: 2 }] }, { ...order, coupon: "X" }, { ...order, items: [] }, { ...order, createdAt: "어제" }] },
  orderLoose: { sample: order, opts: { ...S.DEFAULT_INFER, required: false, additional: true }, tries: [{}, { id: 1.5 }, { buyer: { tags: [1] } }] },
  user: { sample: user, opts: { ...S.DEFAULT_INFER, draft: "07" }, tries: [user, [{ id: "x", age: 1, active: true }], [{ age: "31", active: true, id: "0b6e4f8a-2c3d-4e5f-8a9b-0c1d2e3f4a5b" }], [{ id: "0b6e4f8a-2c3d-4e5f-8a9b-0c1d2e3f4a5b", active: true }], []] },
  scalar: { sample: [1, 2.5, null, "a"], opts: S.DEFAULT_INFER, tries: [[1, "b", null], [true], [{}]] },
};

// 손으로 쓴 스키마: 여러 키워드가 함께 걸릴 때의 오류 위치
export const HAND = [
  {
    schema: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", required: ["name", "port"], properties: { name: { type: "string", minLength: 2, pattern: "^[a-z][a-z0-9-]*$" }, port: { type: "integer", minimum: 1, maximum: 65535 }, env: { enum: ["dev", "stg", "prod"] }, replicas: { type: "integer", multipleOf: 2 }, labels: { type: "object", additionalProperties: { type: "string" }, propertyNames: { pattern: "^[a-z.]+$" } } }, additionalProperties: false, dependentRequired: { tls: ["cert"] } },
    tries: [{ name: "api", port: 8080 }, { name: "A", port: 0, env: "qa", replicas: 3, labels: { "App.Name": "x", tier: 1 }, tls: true, extra: 1 }, { port: 70000.5 }, { name: "api-2", port: 443, tls: true, cert: "c" }],
  },
  {
    schema: { $defs: { pos: { type: "number", exclusiveMinimum: 0 } }, type: "array", prefixItems: [{ const: "point" }, { $ref: "#/$defs/pos" }, { $ref: "#/$defs/pos" }], items: false, minItems: 3 },
    tries: [["point", 1, 2], ["point", 0, -1], ["pt", 1], ["point", 1, 2, 3]],
  },
  {
    schema: { oneOf: [{ type: "string", format: "email" }, { type: "object", required: ["id"] }], not: { const: "" }, if: { type: "object" }, then: { properties: { id: { type: "integer" } } } },
    tries: ["a@b.co", "", { id: 1 }, { id: "x" }, 3],
  },
  {
    schema: { type: "object", properties: { tags: { type: "array", items: { type: "string" }, uniqueItems: true, contains: { const: "core" }, maxContains: 1 } } },
    tries: [{ tags: ["core", "x"] }, { tags: ["x", "x"] }, { tags: ["core", "core"] }, { tags: [] }],
  },
];

const res = (r) => ({ valid: r.valid, paths: [...new Set(r.errors.map((e) => e.path))].sort() });

export function cases() {
  const inferred = {};
  for (const [k, v] of Object.entries(SAMPLES)) {
    const schema = S.inferSchema(v.sample, v.opts);
    inferred[k] = { schema, results: v.tries.map((x) => ({ data: x, ...res(S.validate(schema, x)) })) };
  }
  const hand = HAND.map((h) => ({ schema: h.schema, results: h.tries.map((x) => ({ data: x, ...res(S.validate(h.schema, x)) })) }));
  return { inferred, hand };
}

if (process.argv[1]?.endsWith("gen.mjs")) process.stdout.write(JSON.stringify(cases(), null, 1) + "\n");
