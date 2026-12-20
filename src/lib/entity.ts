/**
 * 테이블 모델(ddl.ts) → JPA 엔티티 (Kotlin · Java).
 *
 * - 이름: 테이블 → 단수형 PascalCase(tb_ 같은 접두어 뺌), 컬럼 → camelCase. Spring 기본 이름 규칙으로
 *   다시 같은 컬럼 이름이 나오지 않을 때만 @Column(name) 을 단다 (옵션으로 항상).
 * - 자동 증가·IDENTITY·serial·nextval → @GeneratedValue(IDENTITY), UUID 기본값 함수 → GenerationType.UUID.
 * - FK 는 @ManyToOne(LAZY) (UNIQUE 면 @OneToOne), 기본값 CURRENT_TIMESTAMP 는 @CreationTimestamp,
 *   ON UPDATE 나 updated_at 이름이면 @UpdateTimestamp, ENUM('a','b') 은 enum + @Enumerated(STRING).
 * - Hibernate 가 schema validate 에서 통과하도록 text 류는 columnDefinition, clob·blob 은 @Lob, json 은 @JdbcTypeCode(JSON).
 */
import type { Column, ForeignKey, Table } from './ddl';
import { camel, entityName, JAVA_KEYWORDS, javaIdent, KOTLIN_KEYWORDS, kotlinIdent, pascal } from './naming';

export type EntityLang = 'kotlin' | 'java';
export type EntityOptions = {
	lang: EntityLang;
	/** jakarta.persistence (Spring Boot 3+), 아니면 javax.persistence */
	jakarta: boolean;
	/** FK 컬럼을 연관관계(@ManyToOne)로 */
	relations: boolean;
	/** Java: Lombok @Getter·@NoArgsConstructor */
	lombok: boolean;
	/** @Column(name) 을 항상 */
	columnNames: boolean;
	packageName: string;
};
export const DEFAULT_ENTITY: EntityOptions = { lang: 'kotlin', jakarta: true, relations: true, lombok: true, columnNames: false, packageName: '' };

export type GenFile = { name: string; code: string };
export type EntityResult = { files: GenFile[]; notes: string[]; /** 이 엔티티를 쓰려면 함께 넣을 Spring Boot 설정 */ springProperties: string[] };

/**
 * Spring Boot 기본 이름 규칙(CamelCaseToUnderscoresNamingStrategy, Hibernate 7 에서는 PhysicalNamingStrategySnakeCaseImpl): @Table·@Column 에
 * 적은 이름까지 앞뒤가 소문자인 대문자 앞에 _ 를 넣고 소문자로. Hibernate 7(Spring Boot 4)은 숫자도 소문자처럼 본다
 * (address1Line: 6 → address1line, 7 → address1_line). 마지막 글자 앞에는 넣지 않는다 (userIdX → user_idx)
 */
export function bootPhysicalName(name: string, hibernate: 6 | 7 = 7): string {
	const b = name.replace(/\./g, '_').split('');
	const lower = (c: string) => (c !== c.toUpperCase() && c === c.toLowerCase()) || (hibernate === 7 && /\p{Nd}/u.test(c));
	const upper = (c: string) => c !== c.toLowerCase() && c === c.toUpperCase();
	for (let i = 1; i < b.length - 1; i++) if (lower(b[i - 1]) && upper(b[i]) && lower(b[i + 1])) b.splice(i++, 0, '_');
	return b.join('').toLowerCase();
}
/** Spring Boot 3(Hibernate 6)·4(Hibernate 7) 어느 쪽 기본 이름 규칙으로든 DB 이름(대소문자 무시)과 달라지는지 */
const bootRenames = (name: string, db: string) => bootPhysicalName(name, 6) !== db.toLowerCase() || bootPhysicalName(name, 7) !== db.toLowerCase();
export const STANDARD_NAMING = 'spring.jpa.hibernate.naming.physical-strategy=org.hibernate.boot.model.naming.PhysicalNamingStrategyStandardImpl';
/** 기본 이름 규칙을 거치면 DB 이름과 달라지는 이름 (InvoiceId → invoice_id). 대소문자만 다른 것은 DB 가 맞춰 준다 */
const renamedByBoot = (n: string) => bootRenames(n, n);

type Mapped = {
	kt: string;
	java: string;
	/** Java 기본형 (NOT NULL 일 때) */
	prim?: string;
	imp?: string;
	length?: number;
	precision?: number;
	scale?: number;
	lob?: boolean;
	def?: string;
	json?: boolean;
	note?: string;
	/** @JdbcTypeCode(SqlTypes.…) 로 지정할 JDBC 타입 */
	jdbc?: 'CHAR';
	/** PostgreSQL 배열 → List + @JdbcTypeCode(SqlTypes.ARRAY) */
	array?: boolean;
	/** 숫자 기본값을 쓰는 방식 */
	num?: 'int' | 'long' | 'short' | 'byte' | 'double' | 'float' | 'decimal' | 'bigint';
	bool?: boolean;
	str?: boolean;
	temporal?: boolean;
};

const T = {
	bool: { kt: 'Boolean', java: 'Boolean', prim: 'boolean', bool: true },
	byte: { kt: 'Byte', java: 'Byte', prim: 'byte', num: 'byte' },
	short: { kt: 'Short', java: 'Short', prim: 'short', num: 'short' },
	int: { kt: 'Int', java: 'Integer', prim: 'int', num: 'int' },
	long: { kt: 'Long', java: 'Long', prim: 'long', num: 'long' },
	float: { kt: 'Float', java: 'Float', prim: 'float', num: 'float' },
	double: { kt: 'Double', java: 'Double', prim: 'double', num: 'double' },
	decimal: { kt: 'BigDecimal', java: 'BigDecimal', imp: 'java.math.BigDecimal', num: 'decimal' },
	bigint: { kt: 'BigInteger', java: 'BigInteger', imp: 'java.math.BigInteger', num: 'bigint' },
	str: { kt: 'String', java: 'String', str: true },
	bytes: { kt: 'ByteArray', java: 'byte[]' },
	date: { kt: 'LocalDate', java: 'LocalDate', imp: 'java.time.LocalDate', temporal: true },
	time: { kt: 'LocalTime', java: 'LocalTime', imp: 'java.time.LocalTime', temporal: true },
	timetz: { kt: 'OffsetTime', java: 'OffsetTime', imp: 'java.time.OffsetTime', temporal: true },
	datetime: { kt: 'LocalDateTime', java: 'LocalDateTime', imp: 'java.time.LocalDateTime', temporal: true },
	datetimetz: { kt: 'OffsetDateTime', java: 'OffsetDateTime', imp: 'java.time.OffsetDateTime', temporal: true },
	uuid: { kt: 'UUID', java: 'UUID', imp: 'java.util.UUID' }
} satisfies Record<string, Mapped>;

export function mapType(c: Column): Mapped {
	const t = c.type;
	const [a0, a1] = c.args;
	if (c.array) {
		const el = mapType({ ...c, array: false });
		const box = el.java === 'byte[]' ? 'ByteArray' : el.kt;
		return { kt: `List<${box}>`, java: `List<${el.java === 'byte[]' ? 'byte[]' : el.java}>`, imp: el.imp, array: true };
	}
	if (/^bool(ean)?$/.test(t) || (t === 'bit' && (a0 ?? 1) === 1) || (t === 'tinyint' && a0 === 1)) return T.bool;
	// unsigned 는 한 단계 큰 자바 타입으로 받고, Hibernate schema validate 가 통과하게 원래 타입을 columnDefinition 으로
	const wide = (m: Mapped): Mapped => ({ ...m, def: c.type + ' unsigned' });
	if (t === 'tinyint') return c.unsigned ? wide(T.short) : T.byte;
	if (/^(smallint|int2|smallserial|serial2)$/.test(t)) return c.unsigned ? wide(T.int) : T.short;
	if (t === 'mediumint') return c.unsigned ? wide(T.int) : T.int;
	if (/^(int|integer|int4|serial|serial4)$/.test(t)) return c.unsigned ? wide(T.long) : T.int;
	if (/^(bigint|int8|bigserial|serial8)$/.test(t)) return T.long;
	if (t === 'number') {
		if (a0 === undefined) return T.decimal;
		const s = a1 ?? 0;
		// Hibernate 의 Oracle 기본 대응: Integer ↔ number(10,0), Long ↔ number(19,0)
		if (s === 0) return a0 <= 10 ? T.int : a0 <= 19 ? T.long : { ...T.bigint, precision: a0 };
		return { ...T.decimal, precision: a0, scale: s };
	}
	if (/^(numeric|decimal|dec)$/.test(t)) return a0 === undefined ? T.decimal : { ...T.decimal, precision: a0, scale: a1 ?? 0 };
	if (/^(money|smallmoney)$/.test(t)) return T.decimal;
	if (/^(real|float4|binary_float)$/.test(t) || (t === 'float' && (a0 === undefined || a0 <= 24))) return T.float;
	if (/^(double|double precision|float8|float|binary_double)$/.test(t)) return T.double;
	// 고정 길이 char(n): String 의 기본은 varchar 라 validate 가 맞지 않는다 → @JdbcTypeCode(SqlTypes.CHAR)
	if (/^(char|character|nchar|bpchar|national char)$/.test(t)) return { ...T.str, length: a0 && a0 > 0 ? a0 : 1, jdbc: 'CHAR' };
	if (/^(varchar|character varying|varchar2|nvarchar|nvarchar2|national varchar|string)$/.test(t)) return { ...T.str, length: a0 && a0 > 0 ? a0 : undefined };
	if (/^(tinytext|text|mediumtext|longtext|ntext|citext)$/.test(t)) return { ...T.str, def: t };
	if (/^n?clob$/.test(t)) return { ...T.str, lob: true };
	// MySQL 의 blob 은 크기별로 타입이 달라 @Lob 만으로는 validate 가 longblob 을 기대한다
	if (/^(tiny|medium|long)?blob$/.test(t)) return { ...T.bytes, lob: true, def: t === 'blob' ? undefined : t };
	// 고정 길이 binary(n) 은 varbinary 로 보지 않게 원래 타입으로
	if (t === 'binary') return { ...T.bytes, def: c.raw };
	if (/^(bytea|varbinary|raw|image|long raw|bit varying|varbit)$/.test(t)) return { ...T.bytes, length: a0 && a0 > 0 ? a0 : undefined };
	if (t === 'date') return T.date;
	if (/^(time|time without time zone)$/.test(t)) return T.time;
	if (/^(timetz|time with time zone)$/.test(t)) return T.timetz;
	if (/^(datetime|datetime2|smalldatetime|timestamp|timestamp without time zone)$/.test(t)) return T.datetime;
	if (/^(timestamptz|timestamp with time zone|timestamp with local time zone|datetimeoffset)$/.test(t)) return T.datetimetz;
	if (t === 'year') return T.short;
	if (/^(uuid|uniqueidentifier)$/.test(t)) return T.uuid;
	if (/^jsonb?$/.test(t)) return { ...T.str, json: true };
	if (t === 'set') return { ...T.str, def: c.raw, note: `${c.name}: SET(${(c.enumValues ?? []).join(', ')}) 은 쉼표로 이은 String 으로 두었습니다` };
	return { ...T.str, note: `${c.name}: 알 수 없는 타입 ${c.raw} 은 String 으로 두었습니다` };
}

const NOW = /^(current_timestamp|now|getdate|sysdate|systimestamp|localtimestamp|sysdatetime|current_date|curdate|utc_timestamp)\b/i;
const UPDATED_NAME = /^(updated|modified|last_modified|last_updated|changed)_?(at|date|time|on|dt|datetime)$/i;
const UUID_FN = /^(gen_random_uuid|uuid_generate_v[14]|newid|newsequentialid|uuid|sys_guid)\s*\(/i;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** MySQL·PostgreSQL·Oracle 에서 예약어라 따옴표 없이 쓰면 Hibernate 가 만든 SQL 이 깨지는 이름 */
const SQL_RESERVED = new Set('add all alter and any as asc between both by case cast check column comment condition constraint create cross current current_date current_time current_timestamp current_user database date default delete desc describe distinct div drop else end except exists false fetch file for foreign from full grant group having in index inner insert intersect interval into is join key keys leading left level like limit lock match minus mode natural not null number of offset on option or order outer partition primary range rank read references release rename repeat replace require resource return revoke right row rows schema select session set share show size start table then to trailing trigger true union unique update usage use user using values when where window with'.split(' '));

/** 예약어이거나 영문·숫자·_ 밖의 글자가 있으면 `이름` 으로 (Hibernate 가 DB 에 맞는 따옴표로 바꾼다) */
const sqlName = (n: string) => (SQL_RESERVED.has(n.toLowerCase()) || !IDENT.test(n) ? '`' + n + '`' : n);

type Prop = {
	field: string;
	col: Column;
	type: { kt: string; java: string };
	ann: string[];
	doc?: string;
	init?: { kt: string; java: string };
	/** Kotlin: 생성자 대신 본문에 (DB 가 채우는 값) */
	body: boolean;
	nullable: boolean;
};

type EnumDef = { name: string; values: string[] };

type Ctx = {
	o: EntityOptions;
	notes: string[];
	imports: Set<string>;
	pkg: string;
};

const jp = (o: EntityOptions, n: string) => `${o.jakarta ? 'jakarta' : 'javax'}.persistence.${n}`;

/** 같은 이름이 나오지 않게 테이블마다 엔티티 이름을 정한다 */
function entityNames(tables: Table[]): Map<string, string> {
	const out = new Map<string, string>();
	const used = new Set<string>();
	for (const t of tables) {
		let n = entityName(t.name);
		const base = n;
		for (let i = 2; used.has(n); i++) n = base + i;
		used.add(n);
		out.set(t.name.toLowerCase(), n);
	}
	return out;
}

export function generateEntities(tables: Table[], o: EntityOptions = DEFAULT_ENTITY): EntityResult {
	const names = entityNames(tables);
	const files: GenFile[] = [];
	const notes: string[] = [];
	const springProperties: string[] = [];
	// DB 이름이 PascalCase 등이라 Spring Boot 기본 이름 규칙이 바꿔 버리면: 모든 이름을 적고 이름을 그대로 쓰는 규칙으로 (실제 SQL Server 에서 validate 실패로 확인)
	const renamed = tables.flatMap((t) => [t.name, ...t.columns.map((c) => c.name)]).filter(renamedByBoot);
	if (renamed.length) {
		o = { ...o, columnNames: true };
		springProperties.push(STANDARD_NAMING);
		const ex = [...new Set(renamed)].slice(0, 3).map((n) => `${n} → ${bootPhysicalName(n) !== n.toLowerCase() ? bootPhysicalName(n) : bootPhysicalName(n, 6)}`);
		notes.push(`DB 이름(${ex.join(', ')})은 Spring Boot 기본 이름 규칙이 @Table·@Column 에 적은 이름까지 바꿔 맞지 않습니다. 모든 이름을 적었으니 application.properties 에 ${STANDARD_NAMING} 를 넣으세요`);
	}
	for (const t of tables) files.push(...entityFiles(t, tables, names, o, notes));
	if (o.lang === 'kotlin' && tables.length) notes.push('Kotlin 엔티티는 build.gradle.kts 에 kotlin("plugin.jpa")(기본 생성자)와 allOpen(Entity·MappedSuperclass·Embeddable, 지연 로딩용) 설정이 필요합니다');
	if (o.relations && tables.some((t) => t.fks.length)) notes.push('FK 는 @ManyToOne(fetch = LAZY) 단방향으로 만들었습니다. 반대쪽 @OneToMany 는 필요할 때 추가하세요');
	return { files, notes: [...new Set(notes)], springProperties };
}

function entityFiles(t: Table, all: Table[], names: Map<string, string>, o: EntityOptions, notes: string[]): GenFile[] {
	const name = names.get(t.name.toLowerCase())!;
	const ctx: Ctx = { o, notes, imports: new Set([jp(o, 'Entity'), jp(o, 'Table')]), pkg: o.packageName.trim() };
	const composite = t.pk.length > 1;
	const enums: EnumDef[] = [];
	if (!t.pk.length) notes.push(`${t.name}: 기본 키가 없습니다. JPA 엔티티에는 @Id 가 필요합니다`);
	const fkOf = new Map<string, ForeignKey>();
	for (const fk of t.fks) if (fk.cols.length === 1) fkOf.set(fk.cols[0].toLowerCase(), fk);
	for (const fk of t.fks) if (fk.cols.length > 1) notes.push(`${t.name}: 여러 컬럼 FK (${fk.cols.join(', ')} → ${fk.table}) 는 컬럼 그대로 두었습니다`);

	const usedFields = new Set<string>();
	const props: Prop[] = [];
	for (const c of t.columns) {
		if (o.relations && composite && c.pk && fkOf.has(c.name.toLowerCase())) notes.push(`${t.name}.${c.name}: 복합 키에 속한 FK 라 연관관계 대신 값(@Id)으로 두었습니다. 필요하면 @MapsId 로 바꾸세요`);
		const fk = o.relations && !(composite && c.pk) ? fkOf.get(c.name.toLowerCase()) : undefined;
		const prop = fk ? relationProp(c, fk, t, all, names, ctx) : columnProp(c, t, name, enums, ctx);
		let f = prop.field;
		for (let i = 2; usedFields.has(f); i++) f = prop.field + i;
		prop.field = f;
		usedFields.add(f);
		props.push(prop);
	}

	// @Table
	const tableArgs = [`name = ${q(sqlName(t.name))}`];
	if (t.schema && !/^(public|dbo)$/i.test(t.schema)) tableArgs.push(`schema = ${q(t.schema)}`);
	const multiUnique = t.uniques.filter((u) => u.length > 1);
	const plainIdx = t.indexes.filter((i) => !i.unique);
	const arr = (items: string[]) => (o.lang === 'kotlin' ? `[${items.join(', ')}]` : items.length === 1 ? items[0] : `{${items.join(', ')}}`);
	if (multiUnique.length) {
		ctx.imports.add(jp(o, 'UniqueConstraint'));
		tableArgs.push(`uniqueConstraints = ${arr(multiUnique.map((u) => `${o.lang === 'java' ? '@' : ''}UniqueConstraint(columnNames = ${arr(u.map(q))})`))}`);
	}
	if (plainIdx.length) {
		ctx.imports.add(jp(o, 'Index'));
		tableArgs.push(`indexes = ${arr(plainIdx.map((i) => `${o.lang === 'java' ? '@' : ''}Index(${i.name ? `name = ${q(i.name)}, ` : ''}columnList = ${q(i.cols.join(', '))})`))}`);
	}
	const classAnn = ['@Entity', tableArgs.length > 1 && tableArgs.join(', ').length > 70 ? `@Table(\n${tableArgs.map((a) => '    ' + a).join(',\n')},\n)` : `@Table(${tableArgs.join(', ')})`];
	if (o.lang === 'java') classAnn[1] = classAnn[1].replace(/,\n\)$/, '\n)');

	const files: GenFile[] = [];
	let idClass: string | undefined;
	if (composite) {
		idClass = name + 'Id';
		ctx.imports.add(jp(o, 'IdClass'));
		classAnn.push(o.lang === 'kotlin' ? `@IdClass(${idClass}::class)` : `@IdClass(${idClass}.class)`);
	}

	if (o.lang === 'kotlin') {
		let code = kotlinEntity(name, t, props, classAnn, ctx);
		if (idClass) ctx.imports.add('java.io.Serializable');
		for (const e of enums) code += `\nenum class ${e.name} {\n    ${e.values.join(',\n    ')},\n}\n`;
		if (idClass) {
			const pks = props.filter((p) => p.col.pk);
			code += `\ndata class ${idClass}(\n${pks.map((p) => `    var ${kotlinIdent(p.field)}: ${p.type.kt.replace(/\?$/, '')}? = null,`).join('\n')}\n) : Serializable\n`;
		}
		files.push({ name: `${name}.kt`, code: header(ctx, false) + code });
	} else {
		// 본문을 먼저 만들어야 Lombok 등 import 가 모인다
		const body = javaEntity(name, t, props, classAnn, ctx);
		files.push({ name: `${name}.java`, code: header(ctx, true) + body });
		for (const e of enums) files.push({ name: `${e.name}.java`, code: (ctx.pkg ? `package ${ctx.pkg};\n\n` : '') + `public enum ${e.name} {\n    ${e.values.join(',\n    ')}\n}\n` });
		if (idClass) files.push({ name: `${idClass}.java`, code: javaIdClass(idClass, props.filter((p) => p.col.pk), ctx) });
	}
	return files;
}

const q = (s: string) => JSON.stringify(s);

function relationProp(c: Column, fk: ForeignKey, t: Table, all: Table[], names: Map<string, string>, ctx: Ctx): Prop {
	const { o } = ctx;
	const ref = all.find((x) => x.name.toLowerCase() === fk.table.toLowerCase());
	const target = names.get(fk.table.toLowerCase()) ?? entityName(fk.table);
	if (!ref) ctx.notes.push(`${t.name}.${c.name}: 참조하는 ${fk.table} 테이블이 입력에 없어 ${target} 엔티티가 따로 있다고 보고 만들었습니다`);
	const base = c.name.replace(/_?(id|no|seq|key|code)$/i, '');
	const field = camel(base || c.name);
	const one = c.unique;
	ctx.imports.add(jp(o, one ? 'OneToOne' : 'ManyToOne'));
	ctx.imports.add(jp(o, 'FetchType'));
	ctx.imports.add(jp(o, 'JoinColumn'));
	const refCol = fk.refCols[0];
	const refPk = ref && ref.pk.length === 1 ? ref.pk[0] : 'id';
	const join = [`name = ${q(sqlName(c.name))}`];
	if (c.notNull) join.push('nullable = false');
	if (refCol && refCol.toLowerCase() !== refPk.toLowerCase()) join.push(`referencedColumnName = ${q(refCol)}`);
	return {
		field,
		col: c,
		type: { kt: target + (c.notNull ? '' : '?'), java: target },
		ann: [`@${one ? 'OneToOne' : 'ManyToOne'}(fetch = FetchType.LAZY${c.notNull ? ', optional = false' : ''})`, `@JoinColumn(${join.join(', ')})`],
		doc: c.comment,
		init: c.notNull ? undefined : { kt: 'null', java: '' },
		body: false,
		nullable: !c.notNull
	};
}

function columnProp(c: Column, t: Table, entity: string, enums: EnumDef[], ctx: Ctx): Prop {
	const { o } = ctx;
	let m = mapType(c);
	const field = camel(c.name);
	const ann: string[] = [];
	const colArgs: string[] = [];
	let body = false;
	let init: Prop['init'];

	if (c.enumValues && c.type === 'enum') {
		if (c.enumValues.length && c.enumValues.every((v) => IDENT.test(v) && !JAVA_KEYWORDS.has(v) && !KOTLIN_KEYWORDS.has(v))) {
			const en = entity + pascal(c.name);
			enums.push({ name: en, values: c.enumValues });
			ctx.imports.add(jp(o, 'Enumerated'));
			ctx.imports.add(jp(o, 'EnumType'));
			ann.push('@Enumerated(EnumType.STRING)');
			m = { kt: en, java: en };
			const d = c.default?.replace(/^'(.*)'$/, '$1');
			if (d && c.enumValues.includes(d)) init = { kt: `${en}.${d}`, java: `${en}.${d}` };
		} else {
			m = { ...T.str, def: c.raw };
			ctx.notes.push(`${t.name}.${c.name}: ENUM 값(${c.enumValues.join(', ')})이 자바 이름으로 쓸 수 없어 String 으로 두었습니다`);
		}
	}
	if (m.note) ctx.notes.push(`${t.name}.${m.note}`);
	if (m.imp) ctx.imports.add(m.imp);

	const pkSingle = c.pk && t.pk.length === 1;
	if (c.pk) {
		ctx.imports.add(jp(o, 'Id'));
		ann.unshift('@Id');
		if (pkSingle && c.autoInc) {
			ctx.imports.add(jp(o, 'GeneratedValue'));
			ctx.imports.add(jp(o, 'GenerationType'));
			ann.push('@GeneratedValue(strategy = GenerationType.IDENTITY)');
			body = true;
		} else if (pkSingle && m.kt === 'UUID' && c.default && UUID_FN.test(c.default)) {
			ctx.imports.add(jp(o, 'GeneratedValue'));
			ctx.imports.add(jp(o, 'GenerationType'));
			ann.push('@GeneratedValue(strategy = GenerationType.UUID)');
			body = true;
		}
	}

	// DB 가 채우는 시각
	const dbNow = (c.default && NOW.test(c.default)) || (c.onUpdate && NOW.test(c.onUpdate));
	if (m.temporal && dbNow && !c.pk) {
		const updated = (c.onUpdate && NOW.test(c.onUpdate)) || UPDATED_NAME.test(c.name);
		const a = updated ? 'UpdateTimestamp' : 'CreationTimestamp';
		ctx.imports.add(`org.hibernate.annotations.${a}`);
		ann.push(`@${a}`);
		if (!updated) colArgs.push('updatable = false');
		body = true;
	}
	if (/^version$/i.test(c.name) && (m.num === 'int' || m.num === 'long')) {
		ctx.imports.add(jp(o, 'Version'));
		ann.push('@Version');
		body = true;
	}

	// 필드 이름을 Spring Boot 3·4 의 기본 규칙으로 바꾼 것이 컬럼 이름과 다르면 이름을 적는다 (userIdX → user_idx 라 user_id_x 와 다르다)
	if (o.columnNames || bootRenames(field, c.name) || sqlName(c.name) !== c.name) colArgs.unshift(`name = ${q(sqlName(c.name))}`);
	if (c.notNull && !c.pk) colArgs.push('nullable = false');
	if (c.unique && !c.pk) colArgs.push('unique = true');
	if (m.length) colArgs.push(`length = ${m.length}`);
	if (m.precision) colArgs.push(`precision = ${m.precision}`);
	if (m.scale) colArgs.push(`scale = ${m.scale}`);
	if (m.def) colArgs.push(`columnDefinition = ${q(m.def)}`);
	if (m.lob) {
		ctx.imports.add(jp(o, 'Lob'));
		ann.push('@Lob');
	}
	if (m.json || m.array || m.jdbc) {
		ctx.imports.add('org.hibernate.annotations.JdbcTypeCode');
		ctx.imports.add('org.hibernate.type.SqlTypes');
		ann.push(`@JdbcTypeCode(SqlTypes.${m.json ? 'JSON' : m.array ? 'ARRAY' : m.jdbc})`);
		if (m.array && o.lang === 'java') ctx.imports.add('java.util.List');
	}
	if (colArgs.length) {
		ctx.imports.add(jp(o, 'Column'));
		ann.push(`@Column(${colArgs.join(', ')})`);
	}

	if (!init && c.default && !body) init = literal(c.default, m);
	const nullable = body || !c.notNull;
	if (nullable && !init) init = { kt: 'null', java: '' };
	const javaType = !nullable && m.prim && !c.pk ? m.prim : m.java;
	return { field, col: c, type: { kt: m.kt + (nullable ? '?' : ''), java: javaType }, ann, doc: c.comment, init, body, nullable };
}

/** DEFAULT 값 → 필드 초기값. 모르는 식이면 없음 */
function literal(d: string, m: Mapped): Prop['init'] {
	const v = d.replace(/^\((.*)\)$/, '$1').trim();
	if (m.bool) {
		if (/^(true|1|b'1'|'1'|'t'|'true'|'y')$/i.test(v)) return { kt: 'true', java: 'true' };
		if (/^(false|0|b'0'|'0'|'f'|'false'|'n')$/i.test(v)) return { kt: 'false', java: 'false' };
		return undefined;
	}
	if (m.num) {
		const n = v.replace(/^'(.*)'$/, '$1');
		if (!/^-?\d+(\.\d+)?$/.test(n)) return undefined;
		const isInt = !n.includes('.');
		switch (m.num) {
			case 'int':
				return isInt ? { kt: n, java: n } : undefined;
			case 'long':
				return isInt ? { kt: n + 'L', java: n + 'L' } : undefined;
			case 'short':
			case 'byte':
				return isInt ? { kt: n, java: `(${m.num}) ${n}` } : undefined;
			case 'double': {
				const x = isInt ? n + '.0' : n;
				return { kt: x, java: x };
			}
			case 'float':
				return { kt: n + 'f', java: n + 'f' };
			case 'decimal':
				return { kt: `BigDecimal(${q(n)})`, java: `new BigDecimal(${q(n)})` };
			case 'bigint':
				return isInt ? { kt: `BigInteger(${q(n)})`, java: `new BigInteger(${q(n)})` } : undefined;
		}
	}
	if (m.str && !m.json) {
		const s = /^'([^]*)'$/.exec(v);
		if (!s) return undefined;
		return { kt: q(s[1]).replace(/\$/g, '\\$'), java: q(s[1]) };
	}
	return undefined;
}

function header(ctx: Ctx, java: boolean): string {
	const imps = [...ctx.imports].sort((a, b) => {
		// java.* · javax.* 는 뒤로 (IntelliJ 기본 순서와 비슷하게)
		const g = (s: string) => (/^java\./.test(s) ? 2 : /^javax\./.test(s) ? 1 : 0);
		return g(a) - g(b) || a.localeCompare(b);
	});
	const semi = java ? ';' : '';
	return (ctx.pkg ? `package ${ctx.pkg}${semi}\n\n` : '') + (imps.length ? imps.map((i) => `import ${i}${semi}`).join('\n') + '\n\n' : '');
}

const docLines = (doc: string | undefined, indent: string) => (doc ? `${indent}/** ${doc.replace(/\*\//g, '* /').replace(/\s*\n\s*/g, ' ')} */\n` : '');

function kotlinEntity(name: string, t: Table, props: Prop[], classAnn: string[], ctx: Ctx): string {
	const line = (p: Prop, ctor: boolean) => {
		const init = p.init ? ` = ${p.init.kt}` : '';
		return docLines(p.doc, '    ') + p.ann.map((a) => `    ${a}\n`).join('') + `    var ${kotlinIdent(p.field)}: ${p.type.kt}${init}${ctor ? ',' : ''}`;
	};
	const ctor = props.filter((p) => !p.body);
	const body = props.filter((p) => p.body);
	let s = docLines(t.comment, '') + classAnn.join('\n') + `\nclass ${name}`;
	if (ctor.length) s += `(\n${ctor.map((p) => line(p, true)).join('\n\n')}\n)`;
	if (body.length) s += ` {\n${body.map((p) => line(p, false)).join('\n\n')}\n}`;
	return s + '\n';
}

function javaEntity(name: string, t: Table, props: Prop[], classAnn: string[], ctx: Ctx): string {
	const { o } = ctx;
	const ann = [...classAnn];
	if (o.lombok) {
		ctx.imports.add('lombok.AccessLevel');
		ctx.imports.add('lombok.Getter');
		ctx.imports.add('lombok.NoArgsConstructor');
		ann.push('@Getter', '@NoArgsConstructor(access = AccessLevel.PROTECTED)');
	}
	const fields = props.map((p) => {
		const init = p.init && p.init.java ? ` = ${p.init.java}` : '';
		return docLines(p.doc, '    ') + p.ann.map((a) => `    ${a}\n`).join('') + `    private ${p.type.java} ${javaIdent(p.field)}${init};`;
	});
	let s = docLines(t.comment, '') + ann.join('\n') + `\npublic class ${name} {\n\n${fields.join('\n\n')}\n`;
	if (!o.lombok) {
		s += `\n    protected ${name}() {\n    }\n`;
		for (const p of props) {
			const f = javaIdent(p.field);
			// Lombok·JavaBeans 와 같게: boolean isAdmin → isAdmin(), boolean active → isActive()
			const cap = p.field.charAt(0).toUpperCase() + p.field.slice(1);
			const getter = p.type.java === 'boolean' ? (/^is[A-Z]/.test(p.field) ? p.field : 'is' + cap) : 'get' + cap;
			s += `\n    public ${p.type.java} ${getter}() {\n        return ${f};\n    }\n`;
		}
	}
	return s + '}\n';
}

function javaIdClass(name: string, pks: Prop[], ctx: Ctx): string {
	const imps = new Set(['java.io.Serializable', 'java.util.Objects']);
	for (const p of pks) if (/^(BigDecimal|BigInteger)$/.test(p.type.java)) imps.add('java.math.' + p.type.java);
	for (const p of pks) if (/^(LocalDate|LocalDateTime|OffsetDateTime|LocalTime)$/.test(p.type.java)) imps.add('java.time.' + p.type.java);
	for (const p of pks) if (p.type.java === 'UUID') imps.add('java.util.UUID');
	const boxed = (j: string) => ({ int: 'Integer', long: 'Long', short: 'Short', byte: 'Byte', boolean: 'Boolean', double: 'Double', float: 'Float' })[j] ?? j;
	const fs = pks.map((p) => ({ f: javaIdent(p.field), t: boxed(p.type.java) }));
	return (
		(ctx.pkg ? `package ${ctx.pkg};\n\n` : '') +
		[...imps].sort().map((i) => `import ${i};`).join('\n') +
		`\n\npublic class ${name} implements Serializable {\n\n` +
		fs.map((x) => `    private ${x.t} ${x.f};`).join('\n') +
		`\n\n    public ${name}() {\n    }\n\n    public ${name}(${fs.map((x) => `${x.t} ${x.f}`).join(', ')}) {\n${fs.map((x) => `        this.${x.f} = ${x.f};`).join('\n')}\n    }\n\n` +
		`    @Override\n    public boolean equals(Object o) {\n        if (this == o) return true;\n        if (!(o instanceof ${name} other)) return false;\n        return ${fs.map((x) => `Objects.equals(${x.f}, other.${x.f})`).join('\n                && ')};\n    }\n\n` +
		`    @Override\n    public int hashCode() {\n        return Objects.hash(${fs.map((x) => x.f).join(', ')});\n    }\n}\n`
	);
}
