// springconf.ts(설정)와 ddl.ts·entity.ts(엔티티)로 run.sh 가 띄울 사례를 만든다. vitest 안에서 부른다
import fs from 'node:fs';
import path from 'node:path';
import * as S from '../../../src/lib/springconf.ts';
import { parseDdl } from '../../../src/lib/ddl.ts';
import { generateEntities } from '../../../src/lib/entity.ts';

const HOST = { postgresql: 'pg', mysql: 'mysql', mariadb: 'mariadb', sqlserver: 'mssql', oracle: 'oracle', h2: 'localhost' };
const base = (db, patch = {}) => {
	const f = S.defaultForm(db);
	f.host = HOST[db];
	if (db !== 'h2') f.username = 'app';
	f.database = { postgresql: 'app', mysql: 'app', mariadb: 'app', sqlserver: 'app', oracle: 'FREEPDB1', h2: f.database }[db];
	return { ...f, ...patch, opts: { ...f.opts, ...(patch.opts ?? {}) }, hikari: { ...f.hikari, ...(patch.hikari ?? {}) }, jpa: { ...f.jpa, ...(patch.jpa ?? {}) } };
};

/** 연결만 보는 사례 (엔티티 없음). expect: 'OK' 또는 실패 메시지에 들어 있어야 할 글 */
export const URL_CASES = [
	['pg-default', base('postgresql')],
	['pg-opts', base('postgresql', { opts: { sslmode: 'disable', reWriteBatchedInserts: true, stringtype: true, ApplicationName: 'toolmini', currentSchema: 'public' }, hikari: { on: true, poolName: 'tm-pool', minIdle: '2', leak: '60000' } })],
	['mysql-default', base('mysql')],
	['mysql-nossl', base('mysql', { opts: { sslMode: 'DISABLED', allowPublicKeyRetrieval: true } })],
	['mysql-opts', base('mysql', { opts: { sslMode: 'REQUIRED', rewriteBatchedStatements: true, zeroDateTimeBehavior: true, serverTimezone: 'UTC' } })],
	['mariadb-default', base('mariadb')],
	['mariadb-opts', base('mariadb', { opts: { sslMode: 'trust', useBulkStmts: true } })],
	// 드라이버 기본 encrypt=true 인데 서버 인증서가 자체 서명이라 실패: springconf 의 안내(PKIX)와 같은지
	['mssql-default', base('sqlserver'), 'PKIX path building failed'],
	['mssql-trust', base('sqlserver', { opts: { trustServerCertificate: true, applicationName: 'toolmini', sendStringParametersAsUnicode: true } })],
	['mssql-noenc', base('sqlserver', { opts: { encrypt: 'false' } })],
	['oracle-service', base('oracle')],
	['oracle-tns', base('oracle', { oracleMode: 'tns' })],
	['h2-mem', base('h2')],
	...['MySQL', 'MariaDB', 'PostgreSQL', 'Oracle', 'MSSQLServer'].map((m) => [`h2-mode-${m}`, base('h2', { opts: { MODE: m } })]),
	['h2-file', base('h2', { h2Mode: 'file', database: 'app', opts: { AUTO_SERVER: true } })]
];

/** DDL 을 넣은 DB 에 엔티티를 ddl-auto=validate 로 띄우는 사례 */
export const ENTITY_CASES = [
	['ent-pg', 'postgres.sql', base('postgresql', { jpa: { on: true, ddlAuto: 'validate', showSql: true, batch: '50' } }), { lombok: true, relations: true, columnNames: false }],
	['ent-pg-plain', 'postgres.sql', base('postgresql', { jpa: { on: true, ddlAuto: 'validate' } }), { lombok: false, relations: false, columnNames: true }],
	['ent-mysql', 'mysql.sql', base('mysql', { jpa: { on: true, ddlAuto: 'validate' } }), { lombok: true, relations: true, columnNames: false }],
	['ent-mssql', 'sqlserver.sql', base('sqlserver', { opts: { trustServerCertificate: true }, jpa: { on: true, ddlAuto: 'validate' } }), { lombok: false, relations: true, columnNames: false }],
	['ent-oracle', 'oracle.sql', base('oracle', { jpa: { on: true, ddlAuto: 'validate' } }), { lombok: false, relations: true, columnNames: false }]
];

const app = (pkg) => `package ${pkg};

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.CommandLineRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.transaction.annotation.Transactional;

@SpringBootApplication
public class App implements CommandLineRunner {
    @Autowired DataSource ds;
    @PersistenceContext EntityManager em;

    public static void main(String[] args) {
        System.exit(SpringApplication.exit(SpringApplication.run(App.class, args)));
    }

    @Override
    @Transactional(readOnly = true)
    public void run(String... args) throws Exception {
        try (var c = ds.getConnection()) {
            var m = c.getMetaData();
            System.out.println("CHECK-OK " + m.getDatabaseProductName() + " | " + m.getDriverName() + " " + m.getDriverVersion());
        }
        for (var e : em.getMetamodel().getEntities())
            System.out.println("ENTITY " + e.getName() + " rows=" + em.createQuery("select count(x) from " + e.getName() + " x").getSingleResult());
    }
}
`;

const props = (f, boot = '3') => S.render(S.buildEntries(f, boot).entries, 'properties').text + '\nspring.main.banner-mode=off\nlogging.level.root=WARN\n';

/** dir/java, dir/cases/*.properties, dir/cases.txt 를 쓰고 사례 목록(이름·기대)을 돌려준다 */
export function writeGen(dir) {
	const w = (p, text) => {
		fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
		fs.writeFileSync(path.join(dir, p), text);
	};
	const lines = [];
	const out = [];
	w('java/com/ex/url/App.java', app('com.ex.url'));
	for (const [name, f, expect] of URL_CASES) {
		w(`cases/${name}.properties`, props(f));
		lines.push(`${name}\tcom.ex.url.App`);
		out.push({ name, url: S.buildUrl(f), expect: expect ?? 'OK' });
	}
	for (const [name, ddl, f, eo] of ENTITY_CASES) {
		const pkg = 'com.ex.' + name.replace(/-/g, '');
		const tables = parseDdl(fs.readFileSync(new URL(`../ddl/${ddl}`, import.meta.url), 'utf8')).tables;
		const g = generateEntities(tables, { lang: 'java', jakarta: true, packageName: pkg, ...eo });
		for (const file of g.files) w(`java/${pkg.replace(/\./g, '/')}/${file.name}`, file.code);
		w(`java/${pkg.replace(/\./g, '/')}/App.java`, app(pkg));
		// 엔티티 생성기가 함께 넣으라고 한 설정 (예: 이름을 그대로 쓰는 physical-strategy)
		w(`cases/${name}.properties`, props(f) + g.springProperties.map((x) => x + '\n').join(''));
		lines.push(`${name}\t${pkg}.App`);
		out.push({ name, url: S.buildUrl(f), expect: 'OK', entities: g.files.filter((x) => /^@Entity$/m.test(x.code)).map((x) => x.name.replace(/\.java$/, '')), springProperties: g.springProperties });
	}
	w('cases.txt', lines.join('\n') + '\n');
	return out;
}
