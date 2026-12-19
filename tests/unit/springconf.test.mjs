import { it } from 'vitest';
// springconf: DataSource 설정 만들기·URL 읽기·다중 DataSource (src/lib/springconf.ts)
// 만든 키·클래스 위치는 boot-meta.ts(실제 Spring Boot jar 메타데이터)와 맞춰 본다.
import assert from 'node:assert/strict';
import * as S from '../../src/lib/springconf.ts';
import { CLASSES } from '../../src/lib/boot-meta.ts';
import { entryProblems } from './bootkeys.mjs';

function fullForm(db) {
	const f = S.defaultForm(db);
	for (const o of S.dbOf(db).opts) f.opts[o.key] = o.type === 'bool' ? true : (o.values?.[1] ?? 'x');
	f.hikari = { on: true, poolName: 'p', maxPool: '20', minIdle: '5', connTimeout: '3000', maxLifetime: '1700000', leak: '2000' };
	f.jpa = { on: true, ddlAuto: 'validate', openInView: false, showSql: true, batch: '100' };
	return f;
}

it('모든 DBMS·Boot 세대에서 만든 키가 그 버전 메타데이터에 있고 deprecated 가 아니다', () => {
	const bad = [];
	for (const db of S.DBS.map((d) => d.id)) for (const boot of ['2.7', '3', '4']) bad.push(...entryProblems(db, boot, S.buildEntries(fullForm(db), boot).entries));
	assert.deepEqual([...new Set(bad)], []);
});

it('DBMS 별 URL 모양', () => {
	const u = (db, patch = {}) => S.buildUrl({ ...S.defaultForm(db), ...patch, opts: { ...S.defaultOpts(db), ...(patch.opts ?? {}) } });
	assert.equal(u('postgresql', { opts: { currentSchema: 'app', reWriteBatchedInserts: true } }), 'jdbc:postgresql://localhost:5432/app?currentSchema=app&reWriteBatchedInserts=true');
	assert.equal(u('mysql'), 'jdbc:mysql://localhost:3306/app?serverTimezone=Asia/Seoul&characterEncoding=UTF-8');
	assert.equal(u('mariadb', { host: 'db' }), 'jdbc:mariadb://db:3306/app');
	assert.equal(u('sqlserver', { opts: { trustServerCertificate: true } }), 'jdbc:sqlserver://localhost:1433;databaseName=app;encrypt=true;trustServerCertificate=true');
	assert.equal(u('oracle'), 'jdbc:oracle:thin:@//localhost:1521/ORCLPDB1');
	assert.equal(u('oracle', { oracleMode: 'sid', database: 'XE' }), 'jdbc:oracle:thin:@localhost:1521:XE');
	assert.equal(u('oracle', { oracleMode: 'tns', host: 'db1' }), 'jdbc:oracle:thin:@(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=db1)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=ORCLPDB1)))');
	assert.equal(u('h2'), 'jdbc:h2:mem:testdb;DB_CLOSE_DELAY=-1');
	assert.equal(u('h2', { opts: { MODE: 'MySQL' } }), 'jdbc:h2:mem:testdb;MODE=MySQL;DB_CLOSE_DELAY=-1;DATABASE_TO_LOWER=TRUE');
	assert.equal(u('h2', { h2Mode: 'file', database: 'app', opts: { AUTO_SERVER: true } }), 'jdbc:h2:file:./data/app;AUTO_SERVER=TRUE');
	assert.equal(u('h2', { h2Mode: 'tcp', database: '~/test' }), 'jdbc:h2:tcp://localhost:9092/~/test');
	assert.equal(u('tibero'), 'jdbc:tibero:thin:@localhost:8629:tibero');
	assert.equal(u('postgresql', { extra: 'connectTimeout=5&ssl=true' }), 'jdbc:postgresql://localhost:5432/app?connectTimeout=5&ssl=true');
});

it('Boot 세대에 따라 바인딩 로거·방언·드라이버가 바뀐다', () => {
	const keys = (db, boot) => S.buildEntries(fullForm(db), boot).entries.map((e) => `${e.key}=${e.value}`);
	assert.ok(keys('postgresql', '2.7').includes('logging.level.org.hibernate.type.descriptor.sql.BasicBinder=trace'));
	assert.ok(keys('postgresql', '3').includes('logging.level.org.hibernate.orm.jdbc.bind=trace'));
	assert.ok(keys('tibero', '2.7').includes('spring.jpa.database-platform=org.hibernate.dialect.Oracle12cDialect'));
	assert.ok(keys('tibero', '4').includes('spring.jpa.database-platform=org.hibernate.dialect.OracleDialect'));
	assert.ok(!keys('postgresql', '3').some((k) => k.startsWith('spring.jpa.database-platform')));
	// Tibero 는 driver-class-name 을 끄더라도 적는다 (Boot 가 URL 로 추정하지 못함)
	const t = { ...S.defaultForm('tibero'), driverClass: false };
	assert.ok(S.buildEntries(t, '3').entries.some((e) => e.key === 'spring.datasource.driver-class-name'));
	assert.match(S.buildDeps('oracle', '2.7', true).gradle, /ojdbc8/);
	assert.match(S.buildDeps('oracle', '3', true).gradle, /runtimeOnly\("com\.oracle\.database\.jdbc:ojdbc11"\)/);
	assert.match(S.buildDeps('mysql', '3', false).gradle, /spring-boot-starter-jdbc[\s\S]*com\.mysql:mysql-connector-j/);
	assert.match(S.buildDeps('tibero', '3', true).gradle, /files\("libs\/tibero7-jdbc\.jar"\)/);
});

it('출력 형식: properties·YAML·환경변수, 맵 키는 환경변수에서 뺀다', () => {
	const { entries } = S.buildEntries(fullForm('mysql'), '3');
	const props = S.render(entries, 'properties').text;
	assert.match(props, /^spring\.datasource\.url=jdbc:mysql:\/\/localhost:3306\/app\?/m);
	const yml = S.render(entries, 'yaml').text;
	assert.match(yml, /^spring:\n {2}datasource:\n {4}url: /);
	assert.match(yml, /maximum-pool-size: 20/);
	const env = S.render(entries, 'env');
	assert.match(env.text, /^SPRING_DATASOURCE_URL=/m);
	assert.match(env.text, /^SPRING_DATASOURCE_HIKARI_MAXIMUMPOOLSIZE=20$/m);
	// 밑줄(batch_size)·대문자(org.hibernate.SQL)가 든 맵 키만 뺀다
	assert.ok(!/BATCH_SIZE|ORDER_INSERTS|FORMAT_SQL|LOGGING_LEVEL_ORG_HIBERNATE_SQL=/.test(env.text));
	assert.match(env.text, /^LOGGING_LEVEL_ORG_HIBERNATE_ORM_JDBC_BIND=trace$/m);
	assert.match(env.text, /^SPRING_JPA_HIBERNATE_DDLAUTO=validate$/m);
	assert.ok(env.skipped.includes('spring.jpa.properties.hibernate.jdbc.batch_size'));
	const compose = S.render(entries, 'compose').text;
	assert.match(compose, /^services:\n {2}app:\n {4}environment:\n {6}SPRING_DATASOURCE_URL: "jdbc:mysql:\/\/localhost:3306\/app\?serverTimezone=Asia\/Seoul&/);
	assert.match(compose, /SPRING_JPA_OPENINVIEW: "false"/);
	assert.match(S.render(entries, 'k8s').text, /- name: "SPRING_DATASOURCE_USERNAME"\n {4}value: "app"/);
});

it('URL 읽기: 조각·옵션 칸·흔한 실수', () => {
	const p = (u) => S.parseJdbcUrl(u);
	const has = (r, re) => r.findings.some((f) => re.test(f.text));

	const pg = p('jdbc:postgresql://db.internal:5432/shop?currentSchema=sales&sslmode=require&connectTimeout=5');
	assert.equal(pg.db, 'postgresql');
	assert.deepEqual([pg.form.host, pg.form.port, pg.form.database], ['db.internal', '5432', 'shop']);
	assert.equal(pg.form.opts.currentSchema, 'sales');
	assert.equal(pg.form.opts.sslmode, 'require');
	assert.equal(pg.form.extra, 'connectTimeout=5');
	assert.ok(has(pg, /verify-full/));
	// 다시 만들면 같은 URL
	assert.equal(S.buildUrl({ ...S.defaultForm('postgresql'), ...pg.form }), 'jdbc:postgresql://db.internal:5432/shop?currentSchema=sales&sslmode=require&connectTimeout=5');

	const heroku = p('postgres://alice:s%40cret@db.example.com:5432/app');
	assert.equal(heroku.converted, 'jdbc:postgresql://db.example.com:5432/app');
	assert.deepEqual([heroku.form.username, heroku.form.password], ['alice', 's@cret']);
	assert.ok(heroku.findings.some((f) => f.level === 'error'));

	assert.ok(has(p('jdbc:postgres://localhost/app'), /jdbc:postgresql/));
	assert.ok(has(p('jdbc:mysql://localhost:3306/app?useSSL=false'), /Public Key Retrieval/));
	assert.ok(has(p('jdbc:mysql://localhost:3306/app?a=1?b=2'), /\? 가 두 번/));
	assert.ok(has(p('jdbc:mysql://localhost/app'), /localhost 는 컨테이너 자신/));
	assert.ok(has(p('jdbc:mariadb://h:3306/app?rewriteBatchedStatements=true'), /rewriteBatchedStatements 가 없습니다/));

	const ms = p('jdbc:sqlserver://sql01\\SQLEXPRESS;databaseName=erp');
	assert.deepEqual([ms.form.host, ms.form.database, ms.form.opts.instanceName], ['sql01', 'erp', 'SQLEXPRESS']);
	assert.ok(has(ms, /PKIX/));
	assert.ok(has(p('jdbc:sqlserver://h:1433?databaseName=erp'), /; 로/));

	const sid = p('jdbc:oracle:thin:@ora01:1521:ORCLPDB1');
	assert.equal(sid.form.oracleMode, 'sid');
	assert.ok(sid.findings.some((f) => f.level === 'warning' && /ORA-12505/.test(f.text)));
	const svc = p('jdbc:oracle:thin:@//ora01:1521/ORCLPDB1');
	assert.deepEqual([svc.form.oracleMode, svc.form.host, svc.form.database], ['service', 'ora01', 'ORCLPDB1']);
	const tns = p('jdbc:oracle:thin:@(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=ora01)(PORT=1522))(CONNECT_DATA=(SERVICE_NAME=svc)))');
	assert.deepEqual([tns.form.oracleMode, tns.form.host, tns.form.port, tns.form.database], ['tns', 'ora01', '1522', 'svc']);

	const h2 = p('jdbc:h2:mem:testdb;MODE=MySQL;DB_CLOSE_DELAY=-1;DATABASE_TO_LOWER=TRUE');
	assert.deepEqual([h2.form.h2Mode, h2.form.database, h2.form.opts.MODE, h2.form.opts.DB_CLOSE_DELAY, h2.form.extra], ['mem', 'testdb', 'MySQL', true, '']);
	assert.ok(has(p('jdbc:h2:data/app'), /\.\/data\/app/));
	assert.ok(has(p('jdbc:h2:mem:x;MODE=mysql'), /없는 모드/));

	assert.ok(p('jdbc:sqlite:app.db').findings.some((f) => f.level === 'error'));
	assert.ok(has(p('jdbc:mysql://localhost:3306/app ?x=1'), /공백/));
});

it('붙여 넣은 설정 글에서 url·username·password 찾기', () => {
	assert.deepEqual(S.readDatasourceText('spring.datasource.url=jdbc:mysql://db:3306/app\nspring.datasource.username=app\nspring.datasource.password=${DB_PW}'), { url: 'jdbc:mysql://db:3306/app', username: 'app', password: '${DB_PW}' });
	assert.deepEqual(S.readDatasourceText('spring:\n  datasource:\n    url: "jdbc:postgresql://db/app"\n    username: app\n'), { url: 'jdbc:postgresql://db/app', username: 'app', password: undefined });
	assert.equal(S.readDatasourceText('SPRING_DATASOURCE_URL=jdbc:h2:mem:x').url, 'jdbc:h2:mem:x');
	assert.equal(S.readDatasourceText('jdbc:oracle:thin:@//h:1521/svc').url, 'jdbc:oracle:thin:@//h:1521/svc');
});

it('DB 를 바꾸면 기본값 그대로인 칸만 새 DB 기본값으로', () => {
	const f = { ...S.defaultForm('postgresql'), host: 'db', database: 'shop' };
	const m = S.switchDb(f, 'mysql');
	assert.deepEqual([m.host, m.port, m.database, m.username], ['db', '3306', 'shop', 'app']);
	const h = S.switchDb(S.defaultForm('postgresql'), 'h2');
	assert.deepEqual([h.username, h.password], ['sa', '']);
});

const multiList = [
	{ name: 'order', url: 'jdbc:postgresql://db1:5432/order', username: 'app', password: '${ORDER_DB_PASSWORD}', maxPool: '20', pkg: 'com.example.order' },
	{ name: 'log-db', url: 'jdbc:mysql://db2:3306/log', username: 'log', password: '${LOG_DB_PASSWORD}', maxPool: '', pkg: 'com.example.log' }
];

it('다중 DataSource: app.datasource.<이름> 키와 설정 클래스', () => {
	const r = S.buildMulti(multiList, { boot: '3', lang: 'java', jpa: true, configPkg: 'com.example.config' });
	assert.deepEqual(r.errors, []);
	const keys = r.entries.map((e) => `${e.key}=${e.value}`);
	assert.ok(keys.includes('app.datasource.order.driver-class-name=org.postgresql.Driver'));
	assert.ok(keys.includes('app.datasource.log-db.driver-class-name=com.mysql.cj.jdbc.Driver'));
	// @ConfigurationProperties 접두사는 소문자 kebab-case 여야 한다 (logDb 면 InvalidConfigurationPropertyNameException) — 빈 이름은 camelCase
	for (const lang of ['java', 'kotlin']) {
		const code = S.buildMulti(multiList, { boot: '4', lang, jpa: true, configPkg: 'x' }).files.map((f) => f.code).join('\n');
		const prefixes = [...code.matchAll(/@ConfigurationProperties\("([^"]+)"\)/g)].map((m) => m[1]);
		assert.deepEqual(prefixes, ['app.datasource.order', 'app.datasource.order.configuration', 'app.datasource.log-db', 'app.datasource.log-db.configuration'], lang);
		for (const pfx of prefixes) assert.match(pfx, /^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)*$/);
		assert.match(code, /logDbDataSource/);
	}
	for (const pfx of new Set(r.entries.map((e) => e.key.split('.').slice(0, 3).join('.')))) assert.match(pfx, /^app\.datasource\.[a-z0-9-]+$/);
	assert.ok(keys.includes('app.datasource.order.configuration.maximum-pool-size=20'));
	assert.deepEqual(r.files.map((f) => f.name), ['DataSourceConfig.java', 'OrderJpaConfig.java', 'LogDbJpaConfig.java']);
	const dsc = r.files[0].code;
	assert.match(dsc, /^package com\.example\.config;/);
	assert.match(dsc, /@Primary\n\t@ConfigurationProperties\("app\.datasource\.order"\)/);
	assert.ok(!/@Primary\n\t@ConfigurationProperties\("app\.datasource\.logDb/.test(dsc));
	assert.match(r.files[2].code, /basePackages = "com\.example\.log"/);
	assert.match(r.files[1].code, /import jakarta\.persistence\.EntityManagerFactory;/);
	// 괄호·중괄호 짝
	for (const f of r.files) for (const [a, b] of [['{', '}'], ['(', ')']]) assert.equal(f.code.split(a).length, f.code.split(b).length, `${f.name} ${a}${b}`);
});

it('다중 DataSource: Boot 세대별 import 가 boot-meta 의 옮겨 간 클래스와 맞다', () => {
	const moved = CLASSES['4.0'].map((l) => l.split('|')).map(([from, to, cls]) => ({ from, to: to.split(','), cls: cls.split(',') }));
	for (const boot of ['2.7', '3', '4'])
		for (const lang of ['java', 'kotlin']) {
			const r = S.buildMulti(multiList, { boot, lang, jpa: true, configPkg: 'x' });
			const imports = r.files.flatMap((f) => [...f.code.matchAll(/^import ([\w.]+);?$/gm)].map((m) => m[1]));
			for (const imp of imports) {
				const i = imp.lastIndexOf('.');
				const pkg = imp.slice(0, i);
				const cls = imp.slice(i + 1);
				const mv = moved.find((m) => m.cls.includes(cls) && (m.from === pkg || m.to.includes(pkg)));
				if (!mv) continue;
				if (boot === '4') assert.ok(mv.to.includes(pkg), `${boot}/${lang}: ${imp} → ${mv.to}`);
				else assert.equal(pkg, mv.from, `${boot}/${lang}: ${imp}`);
			}
			const jpaImports = imports.filter((x) => /EntityManagerFactory$/.test(x));
			assert.ok(jpaImports.every((x) => x.startsWith(boot === '2.7' ? 'javax.' : 'jakarta.') || x.includes('springframework')), jpaImports.join());
		}
	// Boot 4 에서 옮겨 간 네 클래스를 실제로 쓴다
	const b4 = S.bootImports('4');
	for (const c of ['DataSourceProperties', 'EntityManagerFactoryBuilder', 'JpaProperties', 'HibernateProperties']) assert.ok(CLASSES['4.0'].some((l) => l.split('|')[1].split(',').includes(b4[c].replace(/\.\w+$/, '')) && l.split('|')[2].split(',').includes(c)), c);
});

it('다중 DataSource: Kotlin·JDBC 만 쓰기·입력 오류', () => {
	const k = S.buildMulti(multiList, { boot: '4', lang: 'kotlin', jpa: false, configPkg: 'com.example.config' });
	assert.deepEqual(k.files.map((f) => f.name), ['DataSourceConfig.kt']);
	const code = k.files[0].code;
	assert.match(code, /^package com\.example\.config\n/);
	assert.match(code, /fun orderJdbcTemplate\(@Qualifier\("orderDataSource"\) dataSource: DataSource\) = JdbcTemplate\(dataSource\)/);
	// 직접 만든 JdbcTemplate·트랜잭션 매니저는 모두 만들고 첫째에 @Primary
	assert.equal(code.match(/^\t@Primary$/gm).length, 4);
	const bad = S.buildMulti([{ ...multiList[0], pkg: 'com.example' }, { ...multiList[1], pkg: 'com.example.log', url: 'mysql://x' }], { boot: '3', lang: 'java', jpa: true, configPkg: '' });
	assert.ok(bad.errors.some((e) => /jdbc:/.test(e)));
	assert.ok(bad.errors.some((e) => /com\.example\.log 가 com\.example 안에/.test(e)));
	assert.ok(S.buildMulti([multiList[0], { ...multiList[1], name: 'order' }], { boot: '3', lang: 'java', jpa: false, configPkg: '' }).errors.some((e) => /겹칩니다/.test(e)));
});
