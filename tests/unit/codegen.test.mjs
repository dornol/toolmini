// JSON → 코드(codegen.ts), 이름 바꾸기(naming.ts).
// 생성 결과는 javac·kotlinc·tsc·go 로 컴파일하고, Jackson(모르는 필드면 실패)·Go(DisallowUnknownFields)로
// tests/fixtures/codegen/order.json 을 실제로 역직렬화해 확인했다. 여기서는 그 결과를 고정한다.
import { it } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as N from '../../src/lib/naming.ts';
import * as G from '../../src/lib/codegen.ts';

const order = fs.readFileSync(new URL('../fixtures/codegen/order.json', import.meta.url), 'utf8');
const gen = (lang, extra = {}) => G.generate(order, { ...G.DEFAULT_OPTIONS, lang, root: 'Order', ...extra });

it('이름: 낱말 나누기·PascalCase·camelCase·Go 약어', () => {
	assert.deepEqual(N.words('user_id'), ['user', 'id']);
	assert.deepEqual(N.words('HTTPServerURL'), ['http', 'server', 'url']);
	assert.deepEqual(N.words('phone-number 2'), ['phone', 'number', '2']);
	assert.equal(N.pascal('order_items'), 'OrderItems');
	assert.equal(N.camel('User-Name'), 'userName');
	assert.equal(N.camel('2fa'), '_2fa');
	assert.equal(N.goName('user_id'), 'UserID');
	assert.equal(N.goName('api_url'), 'APIURL');
	assert.equal(N.goName('2fa'), 'X2fa');
	assert.equal(N.snake('createdAt'), 'created_at');
	assert.equal(N.snake('userUUID'), 'user_uuid');
});

it('단수형·엔티티 이름', () => {
	const pairs = { users: 'user', categories: 'category', addresses: 'address', boxes: 'box', statuses: 'status', movies: 'movie', people: 'person', news: 'news', data: 'data', responses: 'response', buses: 'bus', item: 'item', analyses: 'analysis' };
	for (const [p, s] of Object.entries(pairs)) assert.equal(N.singular(p), s, p);
	assert.equal(N.entityName('tb_team'), 'Team');
	assert.equal(N.entityName('user_roles'), 'UserRole');
	assert.equal(N.entityName('ORDERS'), 'Order');
	assert.equal(N.entityName('t_order_items'), 'OrderItem');
	assert.equal(N.kotlinIdent('class'), '`class`');
	assert.equal(N.javaIdent('class'), 'class_');
});

it('Kotlin: 타입 추론·이름 어노테이션·null·같은 모양 합치기', () => {
	const r = gen('kotlin');
	const c = r.code;
	assert.equal(r.classes, 6);
	assert.match(c, /^import com\.fasterxml\.jackson\.annotation\.JsonProperty\nimport java\.time\.LocalDate\nimport java\.time\.OffsetDateTime\nimport java\.util\.UUID\n\ndata class Order\(/);
	for (const line of [
		'    val orderId: Long,', // 2^53 넘는 정수
		'    @JsonProperty("order_no")\n    val orderNo: String,',
		'    val createdAt: OffsetDateTime,',
		'    val deliveryDate: LocalDate,',
		'    val trackingId: UUID,',
		'    val totalAmount: Double,',
		'    val itemCount: Int,',
		'    val memo: Any? = null,',
		'    val items: List<Item>,',
		'    val billing: Shipping,', // shipping 과 모양이 같아 같은 클래스
		'    val `class`: String,',
		'    @JsonProperty("2fa")\n    val _2fa: Boolean,',
		'    val discount: Discount? = null,', // 한 항목에만 있음
		'    val price: Double,', // 39000 과 6900.5 가 섞임
		'    val id: Long,', // id 는 작아도 Long
		'    @JsonProperty("phone-number")\n    val phoneNumber: String,',
		'    val line2: Any? = null,'
	])
		assert.ok(c.includes(line), line);
	assert.ok(!/data class Billing/.test(c));
	assert.ok(r.notes.some((n) => n.includes('「extra」') && n.includes('섞여')));
	assert.ok(r.notes.some((n) => n.includes('「tags」') && n.includes('알 수 없')));
});

it('Kotlin kotlinx.serialization: @Serializable·@SerialName, 날짜는 String, 섞인 값은 JsonElement', () => {
	const c = gen('kotlin', { annotations: 'kotlinx' }).code;
	assert.match(c, /@Serializable\ndata class Order\(/);
	assert.ok(c.includes('    @SerialName("order_no")\n    val orderNo: String,'));
	assert.ok(c.includes('    val createdAt: String,'));
	assert.ok(c.includes('    val extra: List<JsonElement>,'));
	assert.ok(!c.includes('JsonProperty'));
});

it('Java record: 기본형/박싱, 안쪽 record, 예약어', () => {
	const c = gen('java').code;
	assert.match(c, /^import com\.fasterxml\.jackson\.annotation\.JsonProperty;\n(import [\w.]+;\n)+\npublic record Order\(\n/);
	for (const line of ['        long orderId,', '        @JsonProperty("order_no") String orderNo,', '        int itemCount,', '        boolean gift,', '        @JsonProperty("class") String class_,', '        List<Item> items,', '    public record Item(', '            Discount discount) {', '            @JsonProperty("phone-number") String phoneNumber) {'])
		assert.ok(c.includes(line), line);
	assert.ok(c.trimEnd().endsWith('}\n}') || c.trimEnd().endsWith('}'));
});

it('TypeScript: 원래 키, 없을 수 있음은 ?, 큰 정수 안내', () => {
	const r = gen('typescript');
	for (const line of ['export interface Order {', '  order_no: string;', '  "2fa": boolean;', '  "phone-number": string;', '  discount?: Discount;', '  memo: unknown;', '  line2: unknown;', '  tags: unknown[];']) assert.ok(r.code.includes(line), line);
	assert.ok(r.notes.some((n) => n.includes('「orderId」') && n.includes('2^53')));
});

it('Go: 약어, 포인터, omitempty, time.Time, 정렬', () => {
	const c = gen('go').code;
	assert.match(c, /^import "time"\n\ntype Order struct \{\n/);
	for (const line of ['\tOrderID      int64     `json:"orderId"`', '\tCreatedAt    time.Time `json:"createdAt"`', '\tX2fa         bool      `json:"2fa"`', '\tMemo         any       `json:"memo,omitempty"`', '\tDiscount *Discount `json:"discount,omitempty"`', '\tPhoneNumber string `json:"phone-number"`'])
		assert.ok(c.includes(line), line);
});

it('최상위 배열·옵션·잘못된 입력', () => {
	const r = G.generate('[{"a":1},{"a":2,"b":"x"}]', { ...G.DEFAULT_OPTIONS, root: 'row' });
	assert.match(r.code, /data class Row\(\n    val a: Int,\n    val b: String\? = null,\n\)/);
	assert.match(r.notes[0], /List<Row>/);
	assert.match(G.generate('{"when":"2026-01-01T00:00:00Z"}', { ...G.DEFAULT_OPTIONS, richTypes: false }).code, /val `when`: String/);
	assert.match(G.generate('{"a_b":1}', { ...G.DEFAULT_OPTIONS, annotations: 'none' }).code, /^data class Root\(\n    val aB: Int,/);
	assert.match(G.generate('{"n": 99999999999999999999}').code, /import java\.math\.BigInteger[\s\S]*val n: BigInteger/);
	assert.throws(() => G.generate('"just a string"'), /객체/);
	assert.throws(() => G.generate('{"a": }'));
	// 주석·끝 쉼표 허용 (relaxed)
	assert.match(G.generate('{ // 설명\n "a": 1, }').code, /val a: Int/);
});
