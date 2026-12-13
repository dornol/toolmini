import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	parseOctal, toOctal, parseSymbolic, toSymbolic, applySymbolic, explainMode, umaskResult,
	buildGitignore, parseGitignore, checkIgnore, GITIGNORE_TEMPLATES,
	buildUnit, SPRING_UNIT, buildLogrotate, DEFAULT_LOGROTATE
} from '../../src/lib/servertools.ts';

const FX = new URL('../fixtures/server/', import.meta.url);

describe('chmod', () => {
	it('8진수 ↔ 기호', () => {
		expect(toSymbolic(0o755)).toBe('rwxr-xr-x');
		expect(toSymbolic(0o4755)).toBe('rwsr-xr-x');
		expect(toSymbolic(0o2770)).toBe('rwxrws---');
		expect(toSymbolic(0o1777)).toBe('rwxrwxrwt');
		expect(toSymbolic(0o1666)).toBe('rw-rw-rwT');
		expect(toOctal(0o644)).toBe('644');
		expect(toOctal(0o2775)).toBe('2775');
		expect(parseOctal('0755')).toBe(0o755);
		expect(parseOctal('0o600')).toBe(0o600);
		expect(parseOctal('8')).toBeUndefined();
	});
	it('ls -l 출력도 읽는다', () => {
		expect(parseSymbolic('-rw-r--r--')).toEqual({ mode: 0o644, type: '-' });
		expect(parseSymbolic('drwxrwsr-x.')).toEqual({ mode: 0o2775, type: 'd' });
		expect(parseSymbolic('drwxrwxrwt')).toEqual({ mode: 0o1777, type: 'd' });
		expect(parseSymbolic('rwSr--r--')?.mode).toBe(0o4644); // 대문자 S: setuid 인데 x 없음
		expect(parseSymbolic('rwxr-xr')).toBeUndefined();
	});
	// GNU coreutils chmod (debian:12, umask 022) 로 504 경우를 돌려 맞춘 규칙 가운데 대표만
	it('기호 식은 GNU chmod 와 같다', () => {
		const ap = (m, e, isDir = false) => toOctal(applySymbolic(m, e, { isDir, umask: 0o022 }));
		expect(ap(0o644, 'u+x')).toBe('744');
		expect(ap(0o755, 'go-w')).toBe('755');
		expect(ap(0o644, 'u=rwx,g=rx,o=')).toBe('750');
		expect(ap(0o644, '+x')).toBe('755');
		expect(ap(0o666, '-w')).toBe('466'); // GNU 도 466: umask(022)에 든 g·o 의 w 는 그대로
		expect(ap(0o2775, '-w')).toBe('2575'); // who 없음: umask 의 그룹·기타 w 는 안 건드림
		expect(ap(0o1777, '=r')).toBe('444');
		expect(ap(0o644, 'a+X')).toBe('644');
		expect(ap(0o644, 'a+X', true)).toBe('755');
		expect(ap(0o744, 'a+X')).toBe('755');
		expect(ap(0o640, 'g=u')).toBe('660');
		expect(ap(0o4755, 'a=r')).toBe('444');
		expect(ap(0o4755, 'a=r', true)).toBe('4444'); // 디렉터리는 = 로 setuid·setgid 가 안 지워짐
		expect(ap(0o2775, 'go=', true)).toBe('2700');
		expect(ap(0o755, 'u+s,o+t')).toBe('5755');
		expect(ap(0o644, '600')).toBe('600');
		expect(() => applySymbolic(0o644, 'z+x')).toThrow(/이해할 수 없는/);
	});
	it('설명과 경고', () => {
		const { lines, notes } = explainMode(0o750, true);
		expect(lines[0]).toContain('파일 만들기');
		expect(lines[2]).toContain('권한 없음');
		expect(notes).toEqual([]);
		expect(explainMode(0o777).notes.some((n) => n.level === 'error')).toBe(true);
		expect(explainMode(0o1777, true).notes.map((n) => n.msg).join()).toMatch(/sticky/);
		expect(explainMode(0o644).notes.map((n) => n.msg).join()).toMatch(/600/);
	});
	it('umask', () => {
		expect(umaskResult(0o022)).toEqual({ file: 0o644, dir: 0o755 });
		expect(umaskResult(0o027)).toEqual({ file: 0o640, dir: 0o750 });
	});
});

describe('.gitignore', () => {
	it('git check-ignore 와 같은 결과 (fixture)', () => {
		const rules = parseGitignore(readFileSync(new URL('gitignore-cases/.gitignore', FX), 'utf8'));
		const rows = readFileSync(new URL('gitignore-cases/expected.tsv', FX), 'utf8').trim().split('\n').map((l) => l.split('\t'));
		expect(rows.length).toBeGreaterThan(40);
		const got = rows.map(([p]) => [p, checkIgnore(rules, p).ignored ? 'ignored' : 'kept']);
		expect(got).toEqual(rows);
	});
	it('어느 규칙 때문인지, 부모 디렉터리 때문인지 알려 준다', () => {
		const rules = parseGitignore('*.log\n!keep.log\nbuild/\n!build/keep.txt\n');
		expect(checkIgnore(rules, 'a/x.log')).toMatchObject({ ignored: true, rule: { line: 1, text: '*.log' } });
		expect(checkIgnore(rules, 'keep.log')).toMatchObject({ ignored: false, rule: { line: 2 } });
		// 부모가 무시되면 ! 로 되살릴 수 없다
		expect(checkIgnore(rules, 'build/keep.txt')).toMatchObject({ ignored: true, via: 'build/' });
		expect(checkIgnore(rules, 'README.md')).toEqual({ path: 'README.md', ignored: false, rule: undefined });
	});
	it('템플릿을 합치면 중복 줄을 뺀다', () => {
		const t = buildGitignore(['java', 'gradle', 'intellij', 'nope']);
		expect(t).toMatch(/^### Java ###/);
		expect(t.match(/!gradle\/wrapper\/gradle-wrapper\.jar/g)).toHaveLength(1);
		const rules = parseGitignore(t);
		expect(checkIgnore(rules, 'build/libs/app.jar').ignored).toBe(true);
		expect(checkIgnore(rules, 'gradle/wrapper/gradle-wrapper.jar').ignored).toBe(false);
		expect(checkIgnore(rules, '.idea/').ignored).toBe(true);
		expect(Object.keys(GITIGNORE_TEMPLATES).length).toBeGreaterThan(10);
	});
});

describe('systemd', () => {
	it('Spring Boot 기본 유닛 (systemd-analyze verify 통과한 모양)', () => {
		const { unit, commands, notes } = buildUnit(SPRING_UNIT);
		expect(unit).toContain('[Unit]\nDescription=My Spring Boot app\nAfter=network-online.target\nWants=network-online.target');
		expect(unit).toContain('EnvironmentFile=-/etc/myapp/myapp.env');
		expect(unit).toContain('SuccessExitStatus=143');
		expect(unit).toContain('ProtectSystem=full');
		expect(unit).toMatch(/\[Install\]\nWantedBy=multi-user.target\n$/);
		expect(commands).toContain('systemctl enable --now myapp');
		expect(notes.join()).not.toMatch(/MemoryMax/);
	});
	it('메모리 한도가 힙과 가까우면, 상대 경로면 알려 준다', () => {
		const n = buildUnit({ ...SPRING_UNIT, memoryMax: '600M', execStart: 'java -Xmx512m -jar app.jar' }).notes.join('\n');
		expect(n).toMatch(/MemoryMax\(600M\)/);
		expect(n).toMatch(/절대 경로/);
		const u = buildUnit({ ...SPRING_UNIT, env: [['GREETING', 'say "hi"']], restart: 'no' }).unit;
		expect(u).toContain('Environment="GREETING=say \\"hi\\""');
		expect(u).not.toContain('RestartSec');
	});
});

describe('logrotate', () => {
	it('copytruncate 기본', () => {
		const { conf, notes } = buildLogrotate(DEFAULT_LOGROTATE);
		expect(conf.split('\n')[0]).toBe('/var/log/myapp/*.log {');
		expect(conf).toContain('    copytruncate\n');
		expect(conf).toContain('    su app app\n');
		expect(conf).toContain('dateformat -%Y%m%d-%s');
		expect(notes.join()).toMatch(/logback/);
	});
	it('create + postrotate', () => {
		const { conf } = buildLogrotate({ ...DEFAULT_LOGROTATE, method: 'create', postrotate: 'kill -USR1 $(cat /run/nginx.pid)', compress: false });
		expect(conf).toContain('    create 0640 app app\n    sharedscripts\n    postrotate\n        kill -USR1 $(cat /run/nginx.pid)\n    endscript\n}');
		expect(conf).not.toContain('delaycompress');
		expect(buildLogrotate({ ...DEFAULT_LOGROTATE, method: 'create' }).notes.join()).toMatch(/postrotate/);
	});
});
