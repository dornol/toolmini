import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseConf, buildModel, simulate, lint, normalizeUri, escapeUri, findLocation, locationOrder, looksLikeNginx } from '../../src/lib/nginxconf.ts';

// tests/fixtures/nginx/make.sh: 같은 설정을 nginx 1.31 에 올리고 curl 로 받은 정답표
const F = (f) => readFileSync(new URL(`../fixtures/nginx/${f}`, import.meta.url), 'utf8');
const FILES = { '/srv/www/index.html': 'INDEX', '/srv/www/a.html': 'A-HTML', '/srv/data/f.txt': 'DATA-F' };

/** 시뮬레이션 결과를 nginx 응답 모양(상태·Location·본문)으로 */
function response(o) {
	if (o.upstream) return ['200', '', 'UP:' + o.upstream.url.replace(/^\w+:\/\/[^/]+/, '')];
	if (o.status) return [String(o.status), o.location ?? '', o.body ?? '(html)'];
	const cands = o.file ? [o.file] : (o.tryFiles ?? []);
	const hit = cands.find((f) => FILES[f]) ?? (o.fallback && FILES['/srv/www' + o.fallback] ? '/srv/www' + o.fallback : undefined);
	return hit ? ['200', '', FILES[hit]] : [o.file ? '404' : '403', '', '(html)'];
}

describe('실제 nginx 와 같은 결과', () => {
	for (const [conf, exp] of [['site.conf', 'expected.tsv'], ['site2.conf', 'expected2.tsv']]) {
		it(conf, () => {
			const m = buildModel(parseConf(F(conf)));
			const rows = F(exp).split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'));
			expect(rows.length).toBeGreaterThan(20);
			const want = rows.map(([host, p, st, loc, , body]) => `${host}${p} → ${st} ${loc} ${body}`);
			const got = rows.map(([host, p, , , , body]) => {
				const [st, loc, b] = response(simulate(m, `http://${host}:8080${p}`).outcome);
				return `${host}${p} → ${st} ${loc} ${body === '(html)' ? '(html)' : b}`;
			});
			expect(got).toEqual(want);
		});
	}
});

describe('설명', () => {
	const m = buildModel(parseConf(F('site.conf')));
	it('어느 server·location 인지와 이유', () => {
		const r = simulate(m, 'http://example.test:8080/docsx.pdf');
		expect(r.location.path).toBe('\\.pdf$');
		expect(r.steps.find((s) => s.kind === 'location').text).toMatch(/가장 긴 접두사 location \/docs → 그 안의/);
		const s = simulate(m, 'http://shop.example.test:8080/');
		expect(s.serverWhy).toMatch(/와일드카드 server_name \*\.example\.test/);
		expect(simulate(m, 'http://unknown.test:8080/').serverWhy).toMatch(/default_server/);
		const p = simulate(m, 'http://example.test:8080/api/users');
		expect(p.outcome.upstream).toMatchObject({ target: 'http://backend/', servers: ['127.0.0.1:9000'] });
		expect(p.steps.find((s) => s.kind === 'proxy').text).toMatch(/접두사 \/api\/ 를 떼고/);
	});
	it('location 만 붙여 넣어도', () => {
		const mm = buildModel(parseConf('location /api/ { proxy_pass http://app:8080/; }\nlocation / { root /var/www; }'));
		expect(simulate(mm, '/api/x?y=1').outcome.upstream.url).toBe('http://app:8080/x?y=1');
		expect(simulate(mm, '/img/a.png').outcome.file).toBe('/var/www/img/a.png');
	});
	it('매칭 순서 표', () => {
		const g = locationOrder(m.servers[0]);
		expect(g.map((x) => x.group[0])).toEqual(['1', '2', '3']);
		expect(g[1].locs[0].path).toBe('/api/v2/');
	});
});

describe('URI', () => {
	it('정리와 다시 이스케이프', () => {
		expect(normalizeUri('//a//b/./c/../d')).toBe('/a/b/d');
		expect(normalizeUri('/a/%2e%2e/b')).toBe('/b');
		expect(normalizeUri('/../x')).toBeUndefined();
		expect(normalizeUri('/a/b/..')).toBe('/a/');
		expect(escapeUri('/a b/한')).toBe('/a%20b/%ED%95%9C');
	});
	it('= 와 접두사가 같을 때, 자동 301', () => {
		const ls = buildModel(parseConf('location = /x/ { } location /x/ { proxy_pass http://b; } location /y/ { proxy_pass http://b; } location /y { }')).servers[0].locations;
		expect(findLocation(ls, '/x/').loc.mod).toBe('=');
		expect(findLocation(ls, '/x').redirect).toBe('/x/');
		// 같은 이름의 접두사 location 이 있으면 301 없음
		expect(findLocation(ls, '/y').redirect).toBeUndefined();
	});
});

describe('점검 (nginx -t 와 같은 판정)', () => {
	const L = (c) => lint(buildModel(parseConf(c))).map((x) => `${x.level} ${x.msg}`).join('\n');
	it('nginx -t 가 거부하는 것', () => {
		expect(L('server { listen 80; location ~ ^/a { proxy_pass http://127.0.0.1:9000/x/; } }')).toMatch(/^error .*cannot have URI part/);
		expect(L('server { listen 80; location /a { } location /a { } }')).toMatch(/duplicate location/);
		expect(L('server { listen 80 default_server; } server { listen 80 default_server; }')).toMatch(/duplicate default server/);
		expect(L('server { listen 443 ssl; server_name s.test; }')).toMatch(/ssl_certificate 가 없습니다/);
		expect(L('server { listen 80; server_name a.test; } server { listen 80; server_name a.test; }')).toMatch(/^warning .*conflicting server name/);
		expect(L('server { listen 80; location /a { ')).toMatch(/닫히지 않은/);
	});
	it('흔한 실수', () => {
		expect(L('server { location /api { proxy_pass http://b/; } }')).toMatch(/\/\/ 가 생기고/);
		expect(L('server { location /api/ { proxy_pass http://b/v1; } }')).toMatch(/\/ 가 빠집니다/);
		expect(L('server { location /img { alias /data/img/; } }')).toMatch(/alias 밖의 파일/);
		expect(L('server { add_header X-Frame-Options DENY; location / { add_header X-A 1; } }')).toMatch(/X-Frame-Options.*빠집니다/);
		expect(L(F('site.conf'))).toBe('');
	});
	it('판별', () => {
		expect(looksLikeNginx(F('site.conf'))).toBe(true);
		expect(looksLikeNginx('{"a":1}')).toBe(false);
	});
});
