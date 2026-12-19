/**
 * Spring 설정 도우미: DBMS 별 JDBC URL·드라이버·의존성 만들기와 읽기(함정 짚기), 다중 DataSource 설정 클래스.
 * 키는 Boot 버전(2.7 / 3.x / 4.x)에 맞춘다 — tests/unit/springconf.test.mjs 가 boot-meta.ts(실제 Boot jar 메타데이터)로 검사한다.
 * 출력 형식(properties·YAML·환경변수)은 config.ts 의 변환기를 그대로 쓴다.
 */
import { toProperties, toYaml, toEnv, toK8sEnv, propertyToEnv, type Entry } from './config.js';

export type BootGen = '2.7' | '3' | '4';
export const BOOT_GENS: [BootGen, string][] = [
	['2.7', 'Boot 2.7'],
	['3', 'Boot 3.x'],
	['4', 'Boot 4.x']
];

export type OutFormat = 'properties' | 'yaml' | 'env' | 'compose' | 'k8s';
export const OUT_FORMATS: [OutFormat, string][] = [
	['yaml', 'application.yml'],
	['properties', 'application.properties'],
	['env', '환경변수 (.env)'],
	['compose', 'compose environment'],
	['k8s', 'K8s env']
];

// ── DBMS 정의 ──────────────────────────────

export type DbId = 'postgresql' | 'mysql' | 'mariadb' | 'oracle' | 'sqlserver' | 'h2' | 'tibero';

type OptDef = {
	key: string;
	label: string;
	desc: string;
	/** bool: 켜면 key=on 값, select·text: 값이 있으면 key=값 */
	type: 'bool' | 'select' | 'text';
	on?: string;
	values?: string[];
	def?: string | boolean;
	placeholder?: string;
};

export type DbDef = {
	id: DbId;
	name: string;
	driver: string;
	port: string;
	/** database 칸 이름 (DB 이름·서비스 이름·경로) */
	dbLabel: string;
	dbDefault: string;
	userDefault: string;
	/** URL 파라미터 구분: ? & 또는 ; */
	sep: 'query' | 'semicolon';
	dep?: (g: BootGen) => { group: string; artifact: string };
	/** Maven Central 에 없는 드라이버 */
	localJar?: string;
	opts: OptDef[];
	notes: string[];
};

export const DBS: DbDef[] = [
	{
		id: 'postgresql',
		name: 'PostgreSQL',
		driver: 'org.postgresql.Driver',
		port: '5432',
		dbLabel: 'DB 이름',
		dbDefault: 'app',
		userDefault: 'app',
		sep: 'query',
		dep: () => ({ group: 'org.postgresql', artifact: 'postgresql' }),
		opts: [
			{ key: 'currentSchema', label: 'currentSchema', desc: 'public 이 아닌 스키마를 기본으로 (search_path)', type: 'text', placeholder: 'app' },
			{ key: 'sslmode', label: 'sslmode', desc: 'require 는 암호화만, verify-full 은 인증서·호스트 이름까지 확인 (RDS·Cloud SQL 운영)', type: 'select', values: ['', 'disable', 'prefer', 'require', 'verify-ca', 'verify-full'] },
			{ key: 'reWriteBatchedInserts', label: 'reWriteBatchedInserts', desc: 'INSERT 배치를 multi-row 한 문장으로 (JPA batch_size 와 같이)', type: 'bool', on: 'true' },
			{ key: 'stringtype', label: 'stringtype=unspecified', desc: '문자열 파라미터를 enum·json·uuid 컬럼에 넣을 때 "column is of type … but expression is of type character varying" 피하기', type: 'bool', on: 'unspecified' },
			{ key: 'ApplicationName', label: 'ApplicationName', desc: 'pg_stat_activity 에 보일 앱 이름', type: 'text', placeholder: 'my-app' }
		],
		notes: []
	},
	{
		id: 'mysql',
		name: 'MySQL',
		driver: 'com.mysql.cj.jdbc.Driver',
		port: '3306',
		dbLabel: 'DB 이름',
		dbDefault: 'app',
		userDefault: 'app',
		sep: 'query',
		dep: () => ({ group: 'com.mysql', artifact: 'mysql-connector-j' }),
		opts: [
			{ key: 'serverTimezone', label: 'serverTimezone', desc: 'DB 세션 시간대 (DATETIME·TIMESTAMP 가 9시간 어긋날 때)', type: 'select', values: ['', 'Asia/Seoul', 'UTC'], def: 'Asia/Seoul' },
			{ key: 'characterEncoding', label: 'characterEncoding=UTF-8', desc: '한글 깨짐 방지 (서버 기본 문자셋이 latin1 인 옛 서버)', type: 'bool', on: 'UTF-8', def: true },
			{ key: 'sslMode', label: 'sslMode', desc: 'DISABLED 로 끄면 MySQL 8 계정(caching_sha2_password)은 allowPublicKeyRetrieval 도 필요', type: 'select', values: ['', 'DISABLED', 'PREFERRED', 'REQUIRED', 'VERIFY_IDENTITY'] },
			{ key: 'allowPublicKeyRetrieval', label: 'allowPublicKeyRetrieval', desc: '"Public Key Retrieval is not allowed" 오류: SSL 없이 MySQL 8 계정으로 접속할 때 (개발용)', type: 'bool', on: 'true' },
			{ key: 'rewriteBatchedStatements', label: 'rewriteBatchedStatements', desc: '배치 INSERT 를 한 문장으로 (JPA·JdbcTemplate batchUpdate 가 빨라짐)', type: 'bool', on: 'true' },
			{ key: 'zeroDateTimeBehavior', label: 'zeroDateTimeBehavior=CONVERT_TO_NULL', desc: "옛 데이터의 '0000-00-00' 날짜를 null 로", type: 'bool', on: 'CONVERT_TO_NULL' }
		],
		notes: ['MariaDB 서버에도 MySQL 드라이버로 붙을 수 있지만, MariaDB 전용 기능(sequence 등)을 쓰면 MariaDB 드라이버를 쓰세요.']
	},
	{
		id: 'mariadb',
		name: 'MariaDB',
		driver: 'org.mariadb.jdbc.Driver',
		port: '3306',
		dbLabel: 'DB 이름',
		dbDefault: 'app',
		userDefault: 'app',
		sep: 'query',
		dep: () => ({ group: 'org.mariadb.jdbc', artifact: 'mariadb-java-client' }),
		opts: [
			{ key: 'sslMode', label: 'sslMode', desc: 'trust 는 암호화만, verify-full 은 인증서·호스트 이름까지 확인', type: 'select', values: ['', 'disable', 'trust', 'verify-ca', 'verify-full'] },
			{ key: 'useBulkStmts', label: 'useBulkStmts', desc: '배치를 서버 bulk 프로토콜로 (Connector/J 3 에는 rewriteBatchedStatements 가 없음)', type: 'bool', on: 'true' }
		],
		notes: ['MariaDB Connector/J 3 에서 rewriteBatchedStatements 가 없어졌습니다. 2.x 설정을 옮길 때 빼세요.']
	},
	{
		id: 'oracle',
		name: 'Oracle',
		driver: 'oracle.jdbc.OracleDriver',
		port: '1521',
		dbLabel: '서비스 이름',
		dbDefault: 'ORCLPDB1',
		userDefault: 'app',
		sep: 'query',
		dep: (g) => ({ group: 'com.oracle.database.jdbc', artifact: g === '2.7' ? 'ojdbc8' : 'ojdbc11' }),
		opts: [],
		notes: [
			'"Non supported character set (add orai18n.jar …)": DB 문자셋이 KO16MSWIN949·KO16KSC5601 이고 그 문자셋으로 된 값을 다루면 com.oracle.database.nls:orai18n 도 넣으세요.',
			'12c 이후 PDB(플러거블 DB)는 SID 로는 못 붙고 서비스 이름으로만 붙습니다 (ORA-12505 · ORA-12514).'
		]
	},
	{
		id: 'sqlserver',
		name: 'SQL Server',
		driver: 'com.microsoft.sqlserver.jdbc.SQLServerDriver',
		port: '1433',
		dbLabel: 'databaseName',
		dbDefault: 'app',
		userDefault: 'sa',
		sep: 'semicolon',
		dep: () => ({ group: 'com.microsoft.sqlserver', artifact: 'mssql-jdbc' }),
		opts: [
			{ key: 'encrypt', label: 'encrypt', desc: '드라이버 10.2 부터 기본 true: 인증서를 못 믿으면 "PKIX path building failed"', type: 'select', values: ['', 'true', 'false', 'strict'], def: 'true' },
			{ key: 'trustServerCertificate', label: 'trustServerCertificate', desc: '서버 인증서를 검증하지 않음 (개발·사설 인증서용, 운영은 인증서를 truststore 에)', type: 'bool', on: 'true' },
			{ key: 'instanceName', label: 'instanceName', desc: '이름 있는 인스턴스 (SQLEXPRESS 등). 포트도 적으면 포트가 우선', type: 'text', placeholder: 'SQLEXPRESS' },
			{ key: 'sendStringParametersAsUnicode', label: 'sendStringParametersAsUnicode=false', desc: 'varchar 컬럼 인덱스를 타게 (기본은 nvarchar 로 보내 형 변환으로 인덱스를 못 탐)', type: 'bool', on: 'false' },
			{ key: 'applicationName', label: 'applicationName', desc: 'sys.dm_exec_sessions 에 보일 앱 이름', type: 'text', placeholder: 'my-app' }
		],
		notes: ['SQL Server URL 은 옵션을 ? & 가 아니라 ; 로 잇습니다.']
	},
	{
		id: 'h2',
		name: 'H2',
		driver: 'org.h2.Driver',
		port: '9092',
		dbLabel: '이름·경로',
		dbDefault: 'testdb',
		userDefault: 'sa',
		sep: 'semicolon',
		dep: () => ({ group: 'com.h2database', artifact: 'h2' }),
		opts: [
			{ key: 'MODE', label: 'MODE (호환 모드)', desc: '운영 DB 문법 흉내 (완전하지 않음)', type: 'select', values: ['', 'MySQL', 'MariaDB', 'PostgreSQL', 'Oracle', 'MSSQLServer'] },
			{ key: 'DB_CLOSE_DELAY', label: 'DB_CLOSE_DELAY=-1', desc: '메모리 DB 가 마지막 연결이 닫혀도 사라지지 않게', type: 'bool', on: '-1', def: true },
			{ key: 'AUTO_SERVER', label: 'AUTO_SERVER=TRUE', desc: '파일 DB 를 다른 프로세스(DB 도구)와 같이 열기', type: 'bool', on: 'TRUE' }
		],
		notes: []
	},
	{
		id: 'tibero',
		name: 'Tibero',
		driver: 'com.tmax.tibero.jdbc.TbDriver',
		port: '8629',
		dbLabel: 'DB 이름',
		dbDefault: 'tibero',
		userDefault: 'app',
		sep: 'query',
		localJar: '$TB_HOME/client/lib/jar/tibero7-jdbc.jar',
		opts: [],
		notes: [
			'Tibero 드라이버는 Maven Central 에 없습니다: 설치본의 jar 를 libs/ 에 두고 의존성으로 넣거나 사내 저장소에 올리세요.',
			'Spring Boot 는 Tibero 를 모릅니다: driver-class-name 을 꼭 적고, JPA 는 Oracle 방언을 씁니다.'
		]
	}
];

export const dbOf = (id: DbId) => DBS.find((d) => d.id === id)!;

// ── 폼 → URL·설정 ──────────────────────────────

export type OracleMode = 'service' | 'sid' | 'tns';
export type H2Mode = 'mem' | 'file' | 'tcp';
export type DdlAuto = 'none' | 'validate' | 'update' | 'create' | 'create-drop';

export type DsForm = {
	db: DbId;
	host: string;
	port: string;
	database: string;
	oracleMode: OracleMode;
	h2Mode: H2Mode;
	username: string;
	password: string;
	opts: Record<string, string | boolean>;
	/** 그 밖의 URL 파라미터 (a=1&b=2 또는 a=1;b=2) */
	extra: string;
	driverClass: boolean;
	hikari: { on: boolean; poolName: string; maxPool: string; minIdle: string; connTimeout: string; maxLifetime: string; leak: string };
	jpa: { on: boolean; ddlAuto: DdlAuto; openInView: boolean; showSql: boolean; batch: string };
};

export function defaultOpts(db: DbId): Record<string, string | boolean> {
	const o: Record<string, string | boolean> = {};
	for (const x of dbOf(db).opts) o[x.key] = x.def ?? (x.type === 'bool' ? false : '');
	return o;
}

export function defaultForm(db: DbId = 'postgresql'): DsForm {
	const d = dbOf(db);
	return {
		db,
		host: 'localhost',
		port: d.port,
		database: db === 'h2' ? 'testdb' : d.dbDefault,
		oracleMode: 'service',
		h2Mode: 'mem',
		username: d.userDefault,
		password: db === 'h2' ? '' : '${DB_PASSWORD}',
		opts: defaultOpts(db),
		extra: '',
		driverClass: true,
		hikari: { on: false, poolName: '', maxPool: '10', minIdle: '', connTimeout: '30000', maxLifetime: '1800000', leak: '' },
		jpa: { on: false, ddlAuto: 'validate', openInView: false, showSql: false, batch: '' }
	};
}

/** DB 를 바꿀 때: 칸 값 중 그 DB 기본값 그대로인 것만 새 DB 기본값으로 */
export function switchDb(f: DsForm, db: DbId): DsForm {
	const from = dbOf(f.db);
	const to = dbOf(db);
	const keep = (v: string, old: string, nu: string) => (v === old || v === '' ? nu : v);
	return {
		...f,
		db,
		port: keep(f.port, from.port, to.port),
		database: keep(f.database, from.dbDefault, to.dbDefault),
		username: keep(f.username, from.userDefault, to.userDefault),
		password: db === 'h2' && f.password === '${DB_PASSWORD}' ? '' : f.db === 'h2' && f.password === '' ? '${DB_PASSWORD}' : f.password,
		opts: defaultOpts(db),
		extra: ''
	};
}

function params(f: DsForm): [string, string][] {
	const d = dbOf(f.db);
	const out: [string, string][] = [];
	for (const o of d.opts) {
		const v = f.opts[o.key];
		if (o.type === 'bool') {
			if (v === true) out.push([o.key, o.on ?? 'true']);
		} else if (typeof v === 'string' && v.trim()) out.push([o.key, v.trim()]);
	}
	// H2 MODE=MySQL·PostgreSQL 은 H2 문서대로 DATABASE_TO_LOWER 도
	if (f.db === 'h2' && /^(MySQL|MariaDB|PostgreSQL)$/.test(String(f.opts.MODE))) out.push(['DATABASE_TO_LOWER', 'TRUE']);
	if (f.db === 'h2' && f.opts.MODE === 'PostgreSQL') out.push(['DEFAULT_NULL_ORDERING', 'HIGH']);
	for (const p of f.extra.split(/[&;]/)) {
		const m = /^\s*([^=\s]+)\s*=\s*(.*?)\s*$/.exec(p);
		if (m && !out.some(([k]) => k === m[1])) out.push([m[1], m[2]]);
	}
	return out;
}

export function buildUrl(f: DsForm): string {
	const d = dbOf(f.db);
	const host = f.host.trim() || 'localhost';
	const port = f.port.trim();
	const hp = port ? `${host}:${port}` : host;
	const db = f.database.trim();
	const ps = params(f).filter(([k]) => !(f.db === 'h2' && f.h2Mode !== 'mem' && k === 'DB_CLOSE_DELAY') && !(f.db === 'h2' && f.h2Mode !== 'file' && k === 'AUTO_SERVER'));
	const q = d.sep === 'semicolon' ? ps.map(([k, v]) => `;${k}=${v}`).join('') : ps.length ? '?' + ps.map(([k, v]) => `${k}=${v}`).join('&') : '';
	switch (f.db) {
		case 'postgresql':
		case 'mysql':
		case 'mariadb':
			return `jdbc:${f.db}://${hp}/${db}${q}`;
		case 'sqlserver':
			return `jdbc:sqlserver://${hp}${db ? `;databaseName=${db}` : ''}${q}`;
		case 'oracle':
			if (f.oracleMode === 'sid') return `jdbc:oracle:thin:@${hp}:${db}${q}`;
			if (f.oracleMode === 'tns') return `jdbc:oracle:thin:@(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${host})(PORT=${port || d.port}))(CONNECT_DATA=(SERVICE_NAME=${db})))${q}`;
			return `jdbc:oracle:thin:@//${hp}/${db}${q}`;
		case 'tibero':
			return `jdbc:tibero:thin:@${hp}:${db}${q}`;
		case 'h2': {
			const path = f.h2Mode === 'mem' ? db || 'testdb' : db.includes('/') || db.startsWith('~') ? db : `./data/${db || 'app'}`;
			if (f.h2Mode === 'mem') return `jdbc:h2:mem:${path}${q}`;
			if (f.h2Mode === 'file') return `jdbc:h2:file:${path}${q}`;
			return `jdbc:h2:tcp://${hp}/${path}${q}`;
		}
	}
}

export type Built = { url: string; entries: Entry[]; notes: string[] };

/** 맵(Map<String, …>)으로 묶이는 설정: 환경변수에서는 _ 가 . 로, 대문자가 소문자로 바뀌어 맵 키가 달라질 수 있다 */
const MAP_PREFIXES = ['spring.jpa.properties.', 'logging.level.', 'spring.kafka.properties.', 'spring.kafka.consumer.properties.', 'spring.kafka.producer.properties.', 'spring.kafka.admin.properties.', 'spring.mail.properties.', 'spring.datasource.hikari.data-source-properties.'];
/** 환경변수로 옮기면 맵 키가 바뀌는 키 (hibernate.jdbc.batch_size → batch.size, org.hibernate.SQL → org.hibernate.sql) */
export const isMapKey = (k: string) => {
	const p = MAP_PREFIXES.find((x) => k.startsWith(x));
	return !!p && /[A-Z_-]/.test(k.slice(p.length));
};

export function buildEntries(f: DsForm, boot: BootGen): Built {
	const d = dbOf(f.db);
	const url = buildUrl(f);
	const e: Entry[] = [];
	const notes: string[] = [];
	const add = (key: string, value: string) => e.push({ key, value });
	add('spring.datasource.url', url);
	add('spring.datasource.username', f.username);
	add('spring.datasource.password', f.password);
	if (f.driverClass || f.db === 'tibero') add('spring.datasource.driver-class-name', d.driver);
	const h = f.hikari;
	if (h.on) {
		if (h.poolName.trim()) add('spring.datasource.hikari.pool-name', h.poolName.trim());
		if (h.maxPool.trim()) add('spring.datasource.hikari.maximum-pool-size', h.maxPool.trim());
		if (h.minIdle.trim()) add('spring.datasource.hikari.minimum-idle', h.minIdle.trim());
		if (h.connTimeout.trim()) add('spring.datasource.hikari.connection-timeout', h.connTimeout.trim());
		if (h.maxLifetime.trim()) add('spring.datasource.hikari.max-lifetime', h.maxLifetime.trim());
		if (h.leak.trim() && h.leak.trim() !== '0') add('spring.datasource.hikari.leak-detection-threshold', h.leak.trim());
		notes.push('max-lifetime 은 DB·방화벽·L4 가 유휴 연결을 끊는 시간보다 몇 초 짧게 두세요 ("Possibly consider using a shorter maxLifetime value" 경고).');
	}
	const j = f.jpa;
	if (j.on) {
		add('spring.jpa.hibernate.ddl-auto', j.ddlAuto);
		add('spring.jpa.open-in-view', String(j.openInView));
		if (f.db === 'tibero') add('spring.jpa.database-platform', boot === '2.7' ? 'org.hibernate.dialect.Oracle12cDialect' : 'org.hibernate.dialect.OracleDialect');
		if (j.batch.trim()) {
			add('spring.jpa.properties.hibernate.jdbc.batch_size', j.batch.trim());
			add('spring.jpa.properties.hibernate.order_inserts', 'true');
			add('spring.jpa.properties.hibernate.order_updates', 'true');
			notes.push('@GeneratedValue(strategy = IDENTITY) 엔티티는 INSERT 배치가 되지 않습니다 (id 를 받으려고 한 줄씩 보냄): SEQUENCE 를 쓰거나 JdbcTemplate.batchUpdate 로.');
			if (f.db === 'mysql' && f.opts.rewriteBatchedStatements !== true) notes.push('MySQL 은 rewriteBatchedStatements=true 도 켜야 배치가 한 문장으로 갑니다.');
			if (f.db === 'postgresql' && f.opts.reWriteBatchedInserts !== true) notes.push('PostgreSQL 은 reWriteBatchedInserts=true 를 켜면 INSERT 배치가 더 빨라집니다.');
		}
		if (j.showSql) {
			add('spring.jpa.properties.hibernate.format_sql', 'true');
			add('logging.level.org.hibernate.SQL', 'debug');
			// 바인딩 값 로거: Hibernate 5 (Boot 2.7) 와 6·7 (Boot 3·4) 이 다르다
			add(boot === '2.7' ? 'logging.level.org.hibernate.type.descriptor.sql.BasicBinder' : 'logging.level.org.hibernate.orm.jdbc.bind', 'trace');
		}
		if (j.ddlAuto === 'update' || j.ddlAuto === 'create' || j.ddlAuto === 'create-drop') notes.push(`ddl-auto=${j.ddlAuto} 는 운영 DB 에 쓰지 마세요: 컬럼 삭제·타입 변경은 반영되지 않거나(update) 데이터를 지웁니다(create). 운영은 validate 또는 none + Flyway·Liquibase.`);
	}
	if (f.db === 'h2' && f.h2Mode === 'mem' && f.opts.DB_CLOSE_DELAY !== true) notes.push('메모리 DB 는 마지막 연결이 닫히면 사라집니다: DB_CLOSE_DELAY=-1 을 켜 두세요.');
	if (f.db === 'mysql' && f.opts.sslMode === 'DISABLED' && f.opts.allowPublicKeyRetrieval !== true) notes.push('sslMode=DISABLED 이고 MySQL 8 기본 인증(caching_sha2_password) 계정이면 "Public Key Retrieval is not allowed" 오류가 납니다: allowPublicKeyRetrieval=true 를 켜세요.');
	if (f.db === 'sqlserver' && f.opts.encrypt !== 'false' && f.opts.trustServerCertificate !== true) notes.push('encrypt=true 인데 서버 인증서를 JVM 이 믿지 못하면 "PKIX path building failed" 가 납니다: 운영은 인증서를 truststore 에 넣고, 개발은 trustServerCertificate=true.');
	if (!f.password.startsWith('${') && f.password && f.db !== 'h2') notes.push('비밀번호를 설정 파일에 그대로 두지 마세요: ${DB_PASSWORD} 처럼 환경변수로 빼거나 Jasypt ENC(...) 로 감싸세요.');
	return { url, entries: e, notes: [...notes, ...d.notes] };
}

export type Rendered = { text: string; skipped: string[] };

export function render(entries: Entry[], fmt: OutFormat): Rendered {
	const docs = [{ entries }];
	if (fmt === 'properties') return { text: toProperties(docs, false) + '\n', skipped: [] };
	if (fmt === 'yaml') return { text: toYaml(docs).text, skipped: [] };
	// 맵 키(spring.jpa.properties.*·logging.level.*)는 환경변수로 옮기면 hibernate.jdbc.batch_size → batch.size 처럼 바뀐다
	const flat = entries.filter((x) => !isMapKey(x.key));
	const skipped = entries.filter((x) => isMapKey(x.key)).map((x) => x.key);
	const fd = [{ entries: flat }];
	if (fmt === 'env') return { text: toEnv(fd).text + '\n', skipped };
	if (fmt === 'k8s') return { text: toK8sEnv(fd), skipped };
	const lines = flat.flatMap((x) => {
		const n = propertyToEnv(x.key);
		return n ? [`      ${n}: ${/^[\w./:@-]*$/.test(x.value) && !/^(true|false|yes|no|on|off|null|~|\d[\d.]*)$/i.test(x.value) ? x.value : JSON.stringify(x.value)}`] : [];
	});
	return { text: `services:\n  app:\n    environment:\n${lines.join('\n')}\n`, skipped };
}

// ── 의존성 ──────────────────────────────

export type Deps = { gradle: string; maven: string; notes: string[] };

export function buildDeps(db: DbId, boot: BootGen, jpa: boolean): Deps {
	const d = dbOf(db);
	const starter = jpa ? 'spring-boot-starter-data-jpa' : 'spring-boot-starter-jdbc';
	const notes: string[] = [];
	const g: string[] = [`implementation("org.springframework.boot:${starter}")`];
	const m: string[] = [dep('org.springframework.boot', starter)];
	if (d.dep) {
		const { group, artifact } = d.dep(boot);
		g.push(`runtimeOnly("${group}:${artifact}")`);
		m.push(dep(group, artifact, 'runtime'));
		notes.push('드라이버 버전은 Spring Boot 가 관리하므로 적지 않습니다.');
	} else if (d.localJar) {
		const file = d.localJar.split('/').pop()!;
		g.push(`runtimeOnly(files("libs/${file}"))`);
		m.push(`<!-- ${file} 를 사내 저장소에 올리거나 로컬에 설치:\n     mvn install:install-file -Dfile=${d.localJar} -DgroupId=com.tmaxsoft -DartifactId=tibero-jdbc -Dversion=7 -Dpackaging=jar -->\n` + dep('com.tmaxsoft', 'tibero-jdbc', 'runtime', '7'));
		notes.push(`드라이버 jar 위치: ${d.localJar}`);
	}
	if (db === 'oracle' && boot === '2.7') notes.push('Boot 2.7 은 Java 8 에서도 돌도록 ojdbc8 을 씁니다. Java 11 이상이면 ojdbc11 도 됩니다.');
	return { gradle: `dependencies {\n${g.map((x) => '\t' + x).join('\n')}\n}`, maven: m.join('\n'), notes };
}

/** 의존성 목록 → build.gradle.kts·pom.xml (버전 없는 것은 Boot 가 관리) */
export type Dep = { group: string; artifact: string; version?: string; runtime?: boolean };
export function depsOf(list: Dep[], notes: string[] = []): Deps {
	const g = list.map((d) => `${d.runtime ? 'runtimeOnly' : 'implementation'}("${d.group}:${d.artifact}${d.version ? ':' + d.version : ''}")`);
	const m = list.map((d) => dep(d.group, d.artifact, d.runtime ? 'runtime' : undefined, d.version));
	return { gradle: `dependencies {\n${g.map((x) => '\t' + x).join('\n')}\n}`, maven: m.join('\n'), notes };
}

function dep(group: string, artifact: string, scope?: string, version?: string) {
	return `<dependency>\n\t<groupId>${group}</groupId>\n\t<artifactId>${artifact}</artifactId>${version ? `\n\t<version>${version}</version>` : ''}${scope ? `\n\t<scope>${scope}</scope>` : ''}\n</dependency>`;
}

// ── URL 읽기 ──────────────────────────────

export type Level = 'error' | 'warning' | 'info';
export type Finding = { level: Level; text: string };
export type ParsedUrl = {
	db?: DbId;
	/** 폼에 채울 값 (모르는 것은 비움) */
	form: Partial<DsForm>;
	/** jdbc: 아닌 URL(postgres://user:pw@…)을 바꾼 것 */
	converted?: string;
	params: [string, string][];
	findings: Finding[];
};

const PREFIX: [RegExp, DbId][] = [
	[/^jdbc:postgresql:/i, 'postgresql'],
	[/^jdbc:mysql:/i, 'mysql'],
	[/^jdbc:mariadb:/i, 'mariadb'],
	[/^jdbc:oracle:/i, 'oracle'],
	[/^jdbc:sqlserver:/i, 'sqlserver'],
	[/^jdbc:h2:/i, 'h2'],
	[/^jdbc:tibero:/i, 'tibero']
];

const LOCAL = /^(localhost|127\.0\.0\.1|\[?::1\]?)$/i;

function splitParams(s: string, sep: RegExp): [string, string][] {
	return s
		.split(sep)
		.filter((x) => x.trim())
		.map((x) => {
			const i = x.indexOf('=');
			return i < 0 ? [x.trim(), ''] : [x.slice(0, i).trim(), x.slice(i + 1).trim()];
		});
}

/** 붙여 넣은 JDBC URL(또는 postgres://·mysql:// URL)을 조각내고 흔한 실수를 짚는다 */
export function parseJdbcUrl(input: string): ParsedUrl {
	const findings: Finding[] = [];
	const raw = input.trim().replace(/^["']|["']$/g, '');
	if (/\s/.test(raw)) findings.push({ level: 'error', text: 'URL 안에 공백이 있습니다 (줄바꿈·복사하다 끼어든 공백).' });
	let url = raw.replace(/\s+/g, '');
	const form: Partial<DsForm> = {};
	let converted: string | undefined;

	// postgres://user:pw@host:5432/db (Heroku·Render·Supabase 의 DATABASE_URL), mysql://…
	const plain = /^(postgres(?:ql)?|mysql|mariadb):\/\/(?:([^:@/]*)(?::([^@/]*))?@)?([^/?:]+)(?::(\d+))?\/([^?]*)(?:\?(.*))?$/i.exec(url);
	if (plain) {
		const db: DbId = /^postgres/i.test(plain[1]) ? 'postgresql' : (plain[1].toLowerCase() as DbId);
		converted = `jdbc:${db}://${plain[4]}${plain[5] ? ':' + plain[5] : ''}/${plain[6]}${plain[7] ? '?' + plain[7] : ''}`;
		findings.push({ level: 'error', text: `jdbc: 로 시작하지 않는 URL 입니다 (${plain[1]}://). Spring 에는 ${converted} 처럼 jdbc: 를 붙이고, 사용자·비밀번호는 URL 에서 빼서 username·password 에 적으세요.` });
		if (plain[2]) form.username = decodeURIComponent(plain[2]);
		if (plain[3]) form.password = decodeURIComponent(plain[3]);
		url = converted;
	}
	if (/^jdbc:postgres:\/\//i.test(url)) findings.push({ level: 'error', text: 'jdbc:postgres:// 가 아니라 jdbc:postgresql:// 입니다 ("No suitable driver").' });
	if (/^jdbc:mssql:|^jdbc:microsoft:sqlserver:/i.test(url)) findings.push({ level: 'error', text: '지금의 Microsoft 드라이버는 jdbc:sqlserver:// 를 씁니다.' });
	if (/^jdbc:jtds:/i.test(url)) findings.push({ level: 'warning', text: 'jTDS 드라이버는 오래전에 멈췄습니다: Microsoft mssql-jdbc 와 jdbc:sqlserver:// 로 옮기세요.' });

	const db = PREFIX.find(([re]) => re.test(url))?.[1];
	if (!db) {
		if (!findings.length) findings.push({ level: 'error', text: '알아본 JDBC URL 형식이 아닙니다 (jdbc:postgresql·mysql·mariadb·oracle·sqlserver·h2·tibero).' });
		return { form, params: [], findings, converted };
	}
	form.db = db;
	let params: [string, string][] = [];
	const lp = (h: string) => {
		if (LOCAL.test(h)) findings.push({ level: 'info', text: `호스트가 ${h} 입니다: 앱을 컨테이너로 띄우면 localhost 는 컨테이너 자신입니다. 다른 컨테이너의 DB 는 compose 서비스 이름, 호스트의 DB 는 host.docker.internal.` });
	};

	if (db === 'postgresql' || db === 'mysql' || db === 'mariadb') {
		const m = /^jdbc:\w+:\/\/(?:([^:@/]*)(?::([^@/]*))?@)?([^/?]*)(?:\/([^?]*))?(?:\?(.*))?$/i.exec(url);
		if (!m) {
			findings.push({ level: 'error', text: `jdbc:${db}://호스트:포트/DB이름 형식이 아닙니다.` });
			return { db, form, params, findings, converted };
		}
		if (m[1]) {
			form.username = decodeURIComponent(m[1]);
			if (m[2]) form.password = decodeURIComponent(m[2]);
			findings.push({ level: 'warning', text: 'URL 에 사용자·비밀번호가 들어 있습니다: username·password 키로 빼세요 (로그·에러 메시지에 URL 이 찍힙니다).' });
		}
		const hosts = m[3].split(',');
		if (hosts.length > 1) findings.push({ level: 'info', text: `호스트 ${hosts.length}개 (장애 조치·읽기 분산). 첫 호스트만 폼에 옮깁니다.` });
		const [host, port] = hosts[0].split(':');
		form.host = host;
		form.port = port ?? '';
		if (!port) findings.push({ level: 'info', text: `포트를 적지 않아 기본값 ${dbOf(db).port} 를 씁니다.` });
		form.database = m[4] ?? '';
		if (!m[4]) findings.push({ level: 'warning', text: 'DB 이름이 없습니다: 쿼리마다 스키마를 붙여야 하거나 "No database selected" 가 납니다.' });
		params = m[5] ? splitParams(m[5], /&/) : [];
		if (m[5]?.includes(';')) findings.push({ level: 'error', text: `${dbOf(db).name} URL 은 옵션을 & 로 잇습니다 (; 는 SQL Server·H2 방식).` });
		if ((url.match(/\?/g)?.length ?? 0) > 1) findings.push({ level: 'error', text: '? 가 두 번 있습니다: 두 번째 옵션부터는 & 로 잇습니다.' });
		lp(host);
	} else if (db === 'sqlserver') {
		const m = /^jdbc:sqlserver:\/\/([^;]*)(.*)$/i.exec(url);
		if (!m) {
			findings.push({ level: 'error', text: 'jdbc:sqlserver://호스트:포트;databaseName=… 형식이 아닙니다.' });
			return { db, form, params, findings, converted };
		}
		let hp = m[1];
		if (hp.includes('?') || m[2].includes('?')) findings.push({ level: 'error', text: 'SQL Server URL 은 ? & 가 아니라 ; 로 옵션을 잇습니다 (jdbc:sqlserver://host:1433;databaseName=app;encrypt=true).' });
		hp = hp.replace(/[/?].*$/, '');
		const [hi, port] = hp.split(':');
		const [host, inst] = hi.split('\\');
		form.host = host;
		form.port = port ?? '';
		params = splitParams(m[2], /;/);
		const pmap = new Map(params.map(([k, v]) => [k.toLowerCase(), v]));
		form.database = pmap.get('databasename') ?? pmap.get('database') ?? '';
		if (inst) params.push(['instanceName', inst]);
		if (inst && port) findings.push({ level: 'info', text: `인스턴스 이름(${inst})과 포트를 함께 적으면 포트로 붙습니다.` });
		if (!form.database) findings.push({ level: 'warning', text: 'databaseName 이 없습니다: 로그인 계정의 기본 DB(보통 master)에 붙습니다.' });
		if (!pmap.has('encrypt')) findings.push({ level: 'warning', text: 'encrypt 를 적지 않았습니다: 드라이버 10.2 부터 기본이 true 라 인증서를 못 믿으면 "PKIX path building failed" 가 납니다. 개발 DB 면 trustServerCertificate=true 를 붙이세요.' });
		if (pmap.get('integratedsecurity') === 'true') findings.push({ level: 'warning', text: 'integratedSecurity=true (Windows 인증)는 mssql-jdbc_auth DLL 이 java.library.path 에 있어야 하고 Linux 컨테이너에서는 Kerberos 설정이 필요합니다.' });
		lp(host);
	} else if (db === 'oracle') {
		const body = url.replace(/^jdbc:oracle:(thin|oci):@?/i, '');
		if (!/^jdbc:oracle:thin:@/i.test(url)) findings.push({ level: /^jdbc:oracle:oci/i.test(url) ? 'warning' : 'error', text: /^jdbc:oracle:oci/i.test(url) ? 'oci 드라이버는 Oracle 클라이언트(네이티브 라이브러리)가 필요합니다. 보통은 thin 을 씁니다.' : 'jdbc:oracle:thin:@ 로 시작해야 합니다.' });
		const [main, q] = body.split('?');
		params = q ? splitParams(q, /&/) : [];
		let m: RegExpExecArray | null;
		if (/^\(DESCRIPTION/i.test(main)) {
			form.oracleMode = 'tns';
			form.host = /\(HOST\s*=\s*([^)]+)\)/i.exec(main)?.[1] ?? '';
			form.port = /\(PORT\s*=\s*(\d+)\)/i.exec(main)?.[1] ?? '';
			const svc = /\(SERVICE_NAME\s*=\s*([^)]+)\)/i.exec(main)?.[1];
			const sid = /\(SID\s*=\s*([^)]+)\)/i.exec(main)?.[1];
			form.database = svc ?? sid ?? '';
			if (sid && !svc) findings.push({ level: 'info', text: 'CONNECT_DATA 에 SID 를 썼습니다. PDB 는 SERVICE_NAME 으로만 붙습니다.' });
			if ((main.match(/\(/g)?.length ?? 0) !== (main.match(/\)/g)?.length ?? 0)) findings.push({ level: 'error', text: 'TNS 디스크립터의 괄호 수가 맞지 않습니다.' });
			lp(form.host);
		} else if ((m = /^\/\/([^:/]+)(?::(\d+))?\/(.+)$/.exec(main)) || (m = /^([^:/]+)(?::(\d+))?\/(.+)$/.exec(main))) {
			form.oracleMode = 'service';
			form.host = m[1];
			form.port = m[2] ?? '';
			form.database = m[3].replace(/:\w+$/, '');
			lp(m[1]);
		} else if ((m = /^([^:/]+):(\d+):(\w+)$/.exec(main))) {
			form.oracleMode = 'sid';
			form.host = m[1];
			form.port = m[2];
			form.database = m[3];
			findings.push({ level: /pdb/i.test(m[3]) ? 'warning' : 'info', text: /pdb/i.test(m[3]) ? `${m[3]} 는 PDB 이름 같은데 SID 형식(:${m[3]})으로 적었습니다. PDB 는 서비스 이름으로만 붙습니다: jdbc:oracle:thin:@//${m[1]}:${m[2]}/${m[3]} (ORA-12505).` : `SID 형식(:${m[3]})입니다. 12c 이후 PDB 라면 서비스 이름 형식(/${m[3]})으로 바꾸세요.` });
			lp(m[1]);
		} else if (/^\w+$/.test(main)) {
			findings.push({ level: 'info', text: `TNS 별칭(${main})입니다: tnsnames.ora 가 있는 폴더를 -Doracle.net.tns_admin=… 또는 URL 의 ?TNS_ADMIN=… 로 알려 줘야 합니다 (클라우드 지갑 포함).` });
		} else findings.push({ level: 'error', text: 'Oracle URL 형식을 알아보지 못했습니다: @//host:1521/서비스, @host:1521:SID, @(DESCRIPTION=…) 중 하나입니다.' });
	} else if (db === 'h2') {
		const body = url.replace(/^jdbc:h2:/i, '');
		const [main, ...rest] = body.split(';');
		params = splitParams(rest.join(';'), /;/);
		const pmap = new Map(params.map(([k, v]) => [k.toUpperCase(), v]));
		if (/^mem:/i.test(main)) {
			form.h2Mode = 'mem';
			form.database = main.slice(4);
			if (!main.slice(4)) findings.push({ level: 'warning', text: '이름 없는 메모리 DB(jdbc:h2:mem:)는 연결마다 따로 생깁니다: 이름을 붙이세요.' });
			if (pmap.get('DB_CLOSE_DELAY') !== '-1') findings.push({ level: 'info', text: '메모리 DB 는 마지막 연결이 닫히면 사라집니다: DB_CLOSE_DELAY=-1.' });
		} else if (/^tcp:\/\//i.test(main)) {
			form.h2Mode = 'tcp';
			const m = /^tcp:\/\/([^:/]+)(?::(\d+))?\/(.*)$/i.exec(main);
			form.host = m?.[1] ?? '';
			form.port = m?.[2] ?? '';
			form.database = m?.[3] ?? '';
		} else {
			form.h2Mode = 'file';
			const path = main.replace(/^file:/i, '');
			form.database = path;
			if (!/^(~|\.{1,2}\/|\/|[A-Za-z]:[\\/])/.test(path)) findings.push({ level: 'error', text: `H2 2.x 는 현재 폴더 기준 상대 경로를 그대로 쓰지 못합니다 ("implicitly relative … is not allowed"): ./${path} 처럼 ./ 를 붙이세요.` });
		}
		if (pmap.has('MODE') && !/^(MySQL|MariaDB|PostgreSQL|Oracle|MSSQLServer|DB2|Derby|HSQLDB|Legacy|Strict|Regular)$/.test(pmap.get('MODE')!)) findings.push({ level: 'error', text: `H2 MODE=${pmap.get('MODE')} 은 없는 모드입니다 (대소문자: MySQL·PostgreSQL·Oracle·MSSQLServer).` });
	} else if (db === 'tibero') {
		const m = /^jdbc:tibero:thin:@([^:/]+):(\d+):(\w+)/i.exec(url);
		if (!m) findings.push({ level: 'error', text: 'jdbc:tibero:thin:@호스트:포트:DB이름 형식이 아닙니다.' });
		else {
			form.host = m[1];
			form.port = m[2];
			form.database = m[3];
			lp(m[1]);
		}
	}

	// 파라미터 → 옵션 칸 (DB 정의에 있는 것), 나머지는 extra
	const d = dbOf(db);
	// URL 에 없는 옵션은 끈 채로 (만들기 기본값을 켜지 않는다)
	const opts: Record<string, string | boolean> = Object.fromEntries(d.opts.map((o) => [o.key, o.type === 'bool' ? false : '']));
	const extra: string[] = [];
	for (const [k, v] of params) {
		const o = d.opts.find((x) => x.key.toLowerCase() === k.toLowerCase());
		if (db === 'sqlserver' && /^database(name)?$/i.test(k)) continue;
		if (db === 'h2' && /^(DATABASE_TO_LOWER|DEFAULT_NULL_ORDERING)$/i.test(k)) continue;
		if (o && o.type === 'bool') opts[o.key] = v.toLowerCase() === String(o.on).toLowerCase() || (o.on === 'true' && v === '');
		else if (o) opts[o.key] = v;
		else extra.push(`${k}=${v}`);
	}
	form.opts = opts;
	form.extra = extra.join(d.sep === 'semicolon' ? ';' : '&');

	// DBMS 별 함정
	const pm = new Map(params.map(([k, v]) => [k, v]));
	if (db === 'mysql') {
		if ((pm.get('useSSL') === 'false' || pm.get('sslMode') === 'DISABLED') && pm.get('allowPublicKeyRetrieval') !== 'true') findings.push({ level: 'warning', text: 'SSL 을 껐는데 allowPublicKeyRetrieval=true 가 없습니다: MySQL 8 기본 인증 계정이면 "Public Key Retrieval is not allowed".' });
		if (pm.has('useSSL')) findings.push({ level: 'info', text: 'useSSL 은 Connector/J 8.0.13 부터 sslMode 로 바뀌었습니다 (useSSL=false → sslMode=DISABLED).' });
		if (/^jdbc:mysql:\/\/[^?]*\?.*\buseUnicode=/.test(url)) findings.push({ level: 'info', text: 'useUnicode 는 Connector/J 8 에서 기본이라 빼도 됩니다.' });
	}
	if (db === 'mariadb' && pm.has('rewriteBatchedStatements')) findings.push({ level: 'warning', text: 'MariaDB Connector/J 3 에는 rewriteBatchedStatements 가 없습니다 (무시됨). useBulkStmts 를 보세요.' });
	if (db === 'postgresql' && pm.has('currentschema')) findings.push({ level: 'error', text: 'currentschema 가 아니라 currentSchema 입니다 (대소문자 구분).' });
	if (db === 'postgresql' && pm.get('sslmode') === 'require') findings.push({ level: 'info', text: 'sslmode=require 는 암호화만 하고 서버 인증서는 확인하지 않습니다. 확인까지 하려면 verify-full.' });

	return { db, form, params, findings, converted };
}

/** 붙여 넣은 글(URL 한 줄, properties·YAML·환경변수)에서 url·username·password 를 찾는다 */
export function readDatasourceText(text: string): { url?: string; username?: string; password?: string } {
	const pick = (re: RegExp) => re.exec(text)?.[1]?.trim().replace(/^["']|["']$/g, '');
	const url =
		pick(/(?:^|\n)\s*(?:spring\.datasource\.(?:hikari\.jdbc-)?url|SPRING_DATASOURCE_URL)\s*[=:]\s*(\S+)/i) ??
		pick(/(?:^|\n)\s*url\s*:\s*(["']?jdbc:\S+)/) ??
		pick(/((?:jdbc:[a-z0-9]+:|(?:postgres(?:ql)?|mysql|mariadb):\/\/)\S+)/i);
	const username = pick(/(?:^|\n)\s*(?:spring\.datasource\.username|SPRING_DATASOURCE_USERNAME)\s*[=:]\s*(\S+)/i) ?? pick(/(?:^|\n)\s+username\s*:\s*(\S+)/);
	const password = pick(/(?:^|\n)\s*(?:spring\.datasource\.password|SPRING_DATASOURCE_PASSWORD)\s*[=:]\s*(\S+)/i) ?? pick(/(?:^|\n)\s+password\s*:\s*(\S+)/);
	return { url, username, password };
}

export function driverOf(url: string): string | undefined {
	const db = PREFIX.find(([re]) => re.test(url.trim()))?.[1];
	return db ? dbOf(db).driver : undefined;
}

// ── 다중 DataSource ──────────────────────────────

export type MultiDs = { name: string; url: string; username: string; password: string; maxPool: string; pkg: string };
export type MultiOptions = { boot: BootGen; lang: 'java' | 'kotlin'; jpa: boolean; configPkg: string };
export type CodeFile = { name: string; code: string };
export type MultiBuilt = { entries: Entry[]; files: CodeFile[]; notes: string[]; errors: string[] };

const ident = (s: string) => s.trim().replace(/[^A-Za-z0-9]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : '')).replace(/^[^A-Za-z]+/, '');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Boot 4 에서 모듈이 나뉘며 옮겨 간 클래스 (boot-meta.ts 의 CLASSES["4.0"] 과 같음) */
export function bootImports(boot: BootGen) {
	const b4 = boot === '4';
	return {
		DataSourceProperties: b4 ? 'org.springframework.boot.jdbc.autoconfigure.DataSourceProperties' : 'org.springframework.boot.autoconfigure.jdbc.DataSourceProperties',
		EntityManagerFactoryBuilder: b4 ? 'org.springframework.boot.jpa.EntityManagerFactoryBuilder' : 'org.springframework.boot.orm.jpa.EntityManagerFactoryBuilder',
		JpaProperties: b4 ? 'org.springframework.boot.jpa.autoconfigure.JpaProperties' : 'org.springframework.boot.autoconfigure.orm.jpa.JpaProperties',
		HibernateProperties: b4 ? 'org.springframework.boot.hibernate.autoconfigure.HibernateProperties' : 'org.springframework.boot.autoconfigure.orm.jpa.HibernateProperties',
		HibernateSettings: b4 ? 'org.springframework.boot.hibernate.autoconfigure.HibernateSettings' : 'org.springframework.boot.autoconfigure.orm.jpa.HibernateSettings',
		EntityManagerFactory: boot === '2.7' ? 'javax.persistence.EntityManagerFactory' : 'jakarta.persistence.EntityManagerFactory'
	};
}

export function buildMulti(list: MultiDs[], o: MultiOptions): MultiBuilt {
	const errors: string[] = [];
	const notes: string[] = [];
	const entries: Entry[] = [];
	// id 는 빈 이름용 camelCase(logDb), key 는 설정 접두사용 kebab-case(log-db): @ConfigurationProperties 접두사는 소문자 kebab-case 만 받는다
	const ds = list.map((x, i) => {
		const id = ident(x.name) || `ds${i + 1}`;
		return { ...x, id, key: id.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase(), primary: i === 0 };
	});
	const seen = new Set<string>();
	for (const d of ds) {
		if (seen.has(d.id)) errors.push(`이름 ${d.id} 가 겹칩니다.`);
		seen.add(d.id);
		if (!d.url.trim()) errors.push(`${d.id}: URL 이 비었습니다.`);
		else if (!/^jdbc:/i.test(d.url.trim())) errors.push(`${d.id}: jdbc: 로 시작하는 URL 이 아닙니다.`);
		if (o.jpa && !/^[a-z_][\w]*(\.[a-z_][\w]*)*$/i.test(d.pkg.trim())) errors.push(`${d.id}: JPA 엔티티·리포지토리 패키지를 적으세요 (예: com.example.${d.id.toLowerCase()}).`);
	}
	if (o.jpa) {
		const pk = ds.map((d) => d.pkg.trim());
		for (let i = 0; i < pk.length; i++) for (let j = 0; j < pk.length; j++) if (i !== j && pk[i] && (pk[j] === pk[i] || pk[j].startsWith(pk[i] + '.'))) errors.push(`패키지 ${pk[j]} 가 ${pk[i]} 안에 있습니다: 리포지토리가 두 EntityManagerFactory 에 같이 잡힙니다.`);
	}
	for (const d of ds) {
		const p = `app.datasource.${d.key}`;
		entries.push({ key: `${p}.url`, value: d.url.trim() });
		entries.push({ key: `${p}.username`, value: d.username });
		entries.push({ key: `${p}.password`, value: d.password });
		const drv = driverOf(d.url);
		if (drv) entries.push({ key: `${p}.driver-class-name`, value: drv });
		entries.push({ key: `${p}.configuration.pool-name`, value: `${d.key}-pool` });
		if (d.maxPool.trim()) entries.push({ key: `${p}.configuration.maximum-pool-size`, value: d.maxPool.trim() });
	}
	const im = bootImports(o.boot);
	const pkg = o.configPkg.trim() || 'com.example.config';
	const files: CodeFile[] = [];
	const k = o.lang === 'kotlin';
	const ext = k ? 'kt' : 'java';
	const imp = (xs: string[]) => [...new Set(xs)].sort().map((x) => (k ? `import ${x}` : `import ${x};`)).join('\n');

	// DataSource (+ JPA 아니면 JdbcTemplate·트랜잭션 매니저)
	{
		const imports = ['com.zaxxer.hikari.HikariDataSource', 'org.springframework.beans.factory.annotation.Qualifier', im.DataSourceProperties, 'org.springframework.boot.context.properties.ConfigurationProperties', 'org.springframework.context.annotation.Bean', 'org.springframework.context.annotation.Configuration', 'org.springframework.context.annotation.Primary'];
		if (!o.jpa) imports.push('javax.sql.DataSource', 'org.springframework.jdbc.core.JdbcTemplate', 'org.springframework.jdbc.support.JdbcTransactionManager');
		const body = ds
			.map((d) => {
				const P = d.primary ? (k ? '\t@Primary\n' : '\t@Primary\n') : '';
				const head = `\t// ── ${d.id}${d.primary ? ' (@Primary: 이름 없이 주입하면 이것)' : ` (@Qualifier("${d.id}DataSource") 로 주입)`} ──\n`;
				const props = k
					? `\t@Bean\n${P}\t@ConfigurationProperties("app.datasource.${d.key}")\n\tfun ${d.id}DataSourceProperties() = DataSourceProperties()\n`
					: `\t@Bean\n${P}\t@ConfigurationProperties("app.datasource.${d.key}")\n\tpublic DataSourceProperties ${d.id}DataSourceProperties() {\n\t\treturn new DataSourceProperties();\n\t}\n`;
				const dsb = k
					? `\t@Bean\n${P}\t@ConfigurationProperties("app.datasource.${d.key}.configuration")\n\tfun ${d.id}DataSource(@Qualifier("${d.id}DataSourceProperties") properties: DataSourceProperties): HikariDataSource =\n\t\tproperties.initializeDataSourceBuilder().type(HikariDataSource::class.java).build()\n`
					: `\t@Bean\n${P}\t@ConfigurationProperties("app.datasource.${d.key}.configuration")\n\tpublic HikariDataSource ${d.id}DataSource(@Qualifier("${d.id}DataSourceProperties") DataSourceProperties properties) {\n\t\treturn properties.initializeDataSourceBuilder().type(HikariDataSource.class).build();\n\t}\n`;
				let jdbc = '';
				if (!o.jpa)
					jdbc = k
						? `\n\t@Bean\n${P}\tfun ${d.id}JdbcTemplate(@Qualifier("${d.id}DataSource") dataSource: DataSource) = JdbcTemplate(dataSource)\n\n\t@Bean\n${P}\tfun ${d.id}TransactionManager(@Qualifier("${d.id}DataSource") dataSource: DataSource) = JdbcTransactionManager(dataSource)\n`
						: `\n\t@Bean\n${P}\tpublic JdbcTemplate ${d.id}JdbcTemplate(@Qualifier("${d.id}DataSource") DataSource dataSource) {\n\t\treturn new JdbcTemplate(dataSource);\n\t}\n\n\t@Bean\n${P}\tpublic JdbcTransactionManager ${d.id}TransactionManager(@Qualifier("${d.id}DataSource") DataSource dataSource) {\n\t\treturn new JdbcTransactionManager(dataSource);\n\t}\n`;
				return head + props + '\n' + dsb + jdbc;
			})
			.join('\n');
		const cls = k ? `@Configuration(proxyBeanMethods = false)\nclass DataSourceConfig {\n\n${body}}\n` : `@Configuration(proxyBeanMethods = false)\npublic class DataSourceConfig {\n\n${body}}\n`;
		files.push({ name: `DataSourceConfig.${ext}`, code: `package ${pkg}${k ? '' : ';'}\n\n${imp(imports)}\n\n${cls}` });
	}
	if (o.jpa) {
		for (const d of ds) {
			const imports = ['javax.sql.DataSource', 'org.springframework.beans.factory.annotation.Qualifier', im.EntityManagerFactoryBuilder, im.JpaProperties, im.HibernateProperties, im.HibernateSettings, im.EntityManagerFactory, 'org.springframework.context.annotation.Bean', 'org.springframework.context.annotation.Configuration', 'org.springframework.data.jpa.repository.config.EnableJpaRepositories', 'org.springframework.orm.jpa.JpaTransactionManager', 'org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean', 'org.springframework.transaction.PlatformTransactionManager'];
			if (d.primary) imports.push('org.springframework.context.annotation.Primary');
			if (!k) imports.push('java.util.Map');
			const P = d.primary ? '\t@Primary\n' : '';
			const pk = d.pkg.trim();
			const ann = `@Configuration(proxyBeanMethods = false)\n@EnableJpaRepositories(\n\tbasePackages = ${k ? `["${pk}"]` : `"${pk}"`},\n\tentityManagerFactoryRef = "${d.id}EntityManagerFactory",\n\ttransactionManagerRef = "${d.id}TransactionManager"\n)`;
			const cls = k
				? `${ann}\nclass ${cap(d.id)}JpaConfig {\n\n\t// spring.jpa.* (ddl-auto·이름 규칙 CamelCaseToUnderscores 등)를 이 EntityManagerFactory 에도 적용\n\t@Bean\n${P}\tfun ${d.id}EntityManagerFactory(\n\t\t@Qualifier("${d.id}DataSource") dataSource: DataSource,\n\t\tbuilder: EntityManagerFactoryBuilder,\n\t\tjpaProperties: JpaProperties,\n\t\thibernateProperties: HibernateProperties\n\t): LocalContainerEntityManagerFactoryBean {\n\t\tval properties = hibernateProperties.determineHibernateProperties(jpaProperties.properties, HibernateSettings())\n\t\treturn builder.dataSource(dataSource).packages("${pk}").persistenceUnit("${d.id}").properties(properties).build()\n\t}\n\n\t@Bean\n${P}\tfun ${d.id}TransactionManager(@Qualifier("${d.id}EntityManagerFactory") entityManagerFactory: EntityManagerFactory): PlatformTransactionManager =\n\t\tJpaTransactionManager(entityManagerFactory)\n}\n`
				: `${ann}\npublic class ${cap(d.id)}JpaConfig {\n\n\t// spring.jpa.* (ddl-auto·이름 규칙 CamelCaseToUnderscores 등)를 이 EntityManagerFactory 에도 적용\n\t@Bean\n${P}\tpublic LocalContainerEntityManagerFactoryBean ${d.id}EntityManagerFactory(\n\t\t\t@Qualifier("${d.id}DataSource") DataSource dataSource,\n\t\t\tEntityManagerFactoryBuilder builder,\n\t\t\tJpaProperties jpaProperties,\n\t\t\tHibernateProperties hibernateProperties) {\n\t\tMap<String, Object> properties = hibernateProperties.determineHibernateProperties(jpaProperties.getProperties(), new HibernateSettings());\n\t\treturn builder.dataSource(dataSource).packages("${pk}").persistenceUnit("${d.id}").properties(properties).build();\n\t}\n\n\t@Bean\n${P}\tpublic PlatformTransactionManager ${d.id}TransactionManager(@Qualifier("${d.id}EntityManagerFactory") EntityManagerFactory entityManagerFactory) {\n\t\treturn new JpaTransactionManager(entityManagerFactory);\n\t}\n}\n`;
			files.push({ name: `${cap(d.id)}JpaConfig.${ext}`, code: `package ${pkg}${k ? '' : ';'}\n\n${imp(imports)}\n\n${cls}` });
		}
	}

	const first = ds[0]?.id ?? 'primary';
	notes.push('DataSource 빈을 직접 만들면 Boot 의 자동 DataSource 는 물러나 spring.datasource.* 를 읽지 않습니다. 그래서 app.datasource.<이름> 아래에 둡니다.');
	notes.push('풀 설정은 app.datasource.<이름>.configuration.* 에 둡니다 (HikariDataSource 에 바로 묶임: maximum-pool-size·connection-timeout·max-lifetime 등).');
	notes.push('"jdbcUrl is required with driverClassName" 오류: HikariDataSource 에 url 을 바로 묶으면 Hikari 는 jdbc-url 을 찾습니다. 위처럼 DataSourceProperties 를 거치면 url 그대로 됩니다.');
	if (o.jpa) {
		notes.push('@EnableJpaRepositories 를 직접 쓰면 Boot 의 리포지토리 자동 스캔은 꺼집니다: 모든 리포지토리가 위 패키지 중 하나에 있어야 합니다.');
		notes.push(`@Transactional 은 @Primary(${first}TransactionManager)를 씁니다. 다른 DB 는 @Transactional("${ds[1]?.id ?? 'other'}TransactionManager") 처럼 이름을 적으세요. 두 DB 를 한 트랜잭션으로 묶지는 못합니다 (JTA 가 필요).`);
	} else {
		notes.push('JdbcTemplate·트랜잭션 매니저를 하나라도 직접 만들면 Boot 의 자동 빈이 물러나므로 DataSource 마다 만들고 하나에 @Primary 를 붙입니다.');
		notes.push(`@Transactional 은 @Primary(${first}TransactionManager)를 씁니다. 다른 DB 는 @Transactional("${ds[1]?.id ?? 'other'}TransactionManager").`);
	}
	return { entries, files, notes, errors };
}
