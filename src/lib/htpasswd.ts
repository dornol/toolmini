// .htpasswd 파일: 사용자마다 「이름:해시」 줄 만들기·읽기·검증, nginx·Apache 설정 조각.
// 어느 서버가 어느 해시를 받는지는 Docker 의 nginx(Debian·Alpine)·Apache httpd 2.4 에 실제로 넣어 잰 것 (tests/fixtures/htpasswd)
import { hashPassword, verifyPassword, detect, DEFAULT_PARAMS, type Algo } from './crypt.js';

export type HtAlgo = 'bcrypt' | 'apr1' | 'sha512crypt' | 'sha256crypt' | 'sha1' | 'plain';
export const HT_ALGOS: { id: HtAlgo; label: string; cmd: string; note: string }[] = [
	{ id: 'bcrypt', label: 'bcrypt ($2y$)', cmd: 'htpasswd -B', note: '권장. 비용(cost)이 높을수록 느려 무차별 대입에 강함' },
	{ id: 'sha512crypt', label: 'SHA-512-crypt ($6$)', cmd: 'htpasswd -5', note: 'glibc crypt(). bcrypt 를 못 쓰는 곳에서' },
	{ id: 'sha256crypt', label: 'SHA-256-crypt ($5$)', cmd: 'htpasswd -2', note: 'glibc crypt()' },
	{ id: 'apr1', label: 'APR1 MD5 ($apr1$)', cmd: 'htpasswd -m', note: '어디서나 되지만 MD5 라 약함 (htpasswd 의 옛 기본값)' },
	{ id: 'sha1', label: 'SHA-1 ({SHA})', cmd: 'htpasswd -s', note: 'salt 없음 — 같은 비밀번호면 같은 줄. 쓰지 말 것' },
	{ id: 'plain', label: '평문 ({PLAIN})', cmd: '', note: 'nginx 만, 시험용' }
];

/** 서버별로 받는지 (tests/fixtures/htpasswd/make.sh 로 잰 값: 맞는 비밀번호 200·틀린 비밀번호 401 이면 true) */
export const SUPPORT: Record<string, Record<HtAlgo, boolean>> = {
	'nginx (Debian)': { bcrypt: true, sha512crypt: true, sha256crypt: true, apr1: true, sha1: true, plain: true },
	'nginx (Alpine)': { bcrypt: true, sha512crypt: true, sha256crypt: true, apr1: true, sha1: true, plain: true },
	'Apache httpd 2.4': { bcrypt: true, sha512crypt: true, sha256crypt: true, apr1: true, sha1: true, plain: false }
};

const ALGO_OF: Record<Exclude<HtAlgo, 'plain'>, Algo> = { bcrypt: 'bcrypt', apr1: 'apr1', sha512crypt: 'sha512crypt', sha256crypt: 'sha256crypt', sha1: 'sha1-htpasswd' };

export function userError(user: string): string | null {
	if (!user) return '이름이 비었습니다';
	if (user.includes(':')) return '이름에 : 를 쓸 수 없습니다 (이름과 해시를 가르는 글자)';
	if (/[\r\n]/.test(user)) return '이름에 줄바꿈을 쓸 수 없습니다';
	if (/^\s|\s$/.test(user)) return '이름 앞뒤에 공백이 있습니다';
	if (new TextEncoder().encode(user).length > 255) return '이름이 255바이트를 넘습니다 (htpasswd 한도)';
	return null;
}

export async function hashFor(algo: HtAlgo, password: string, cost = 10, salt = ''): Promise<string> {
	if (algo === 'plain') return '{PLAIN}' + password;
	const h = await hashPassword(ALGO_OF[algo], password, { ...DEFAULT_PARAMS, cost }, salt);
	// Apache htpasswd -B 는 $2y$ 를 쓴다 (같은 알고리즘; 오래된 crypt() 가 $2b$ 를 모르는 일이 있어 맞춘다)
	return algo === 'bcrypt' ? h.replace(/^\$2b\$/, '$2y$') : h;
}

export async function makeLine(user: string, password: string, algo: HtAlgo, cost = 10, salt = ''): Promise<string> {
	const e = userError(user);
	if (e) throw new Error(`${user || '(빈 이름)'}: ${e}`);
	return `${user}:${await hashFor(algo, password, cost, salt)}`;
}

export type HtEntry = { line: number; user: string; hash: string; algo: string; issues: string[] };

const algoName = (h: string): string => {
	if (h.startsWith('{PLAIN}')) return '평문';
	if (/^\{SSHA\}/.test(h)) return 'SSHA';
	const d = detect(h.replace(/^\$2y\$/, '$2b$'));
	if (d) return d.algo === 'sha1-htpasswd' ? 'SHA-1' : d.algo === 'bcrypt' ? `bcrypt (cost ${d.info.cost ?? '?'})` : d.algo;
	if (/^[./0-9A-Za-z]{13}$/.test(h)) return 'DES crypt';
	return '알 수 없음';
};

/** 파일 읽기: 주석·빈 줄은 건너뛰고, 겹친 이름·약한 해시·형식 오류 */
export function parseHtpasswd(text: string): HtEntry[] {
	const out: HtEntry[] = [];
	const seen = new Map<string, number>();
	for (const [i, raw] of text.split(/\r?\n/).entries()) {
		const l = raw.replace(/\r$/, '');
		if (!l.trim() || l.trimStart().startsWith('#')) continue;
		const c = l.indexOf(':');
		const issues: string[] = [];
		if (c < 0) {
			out.push({ line: i + 1, user: l, hash: '', algo: '형식 오류', issues: ['「이름:해시」 꼴이 아님 (: 없음)'] });
			continue;
		}
		const user = l.slice(0, c);
		let hash = l.slice(c + 1);
		if (/\s$/.test(hash)) {
			issues.push('줄 끝에 공백 — 해시의 일부로 읽혀 로그인이 안 됨');
		}
		hash = hash.replace(/\s+$/, '');
		const algo = algoName(hash);
		if (seen.has(user)) issues.push(`${seen.get(user)}번째 줄과 이름이 같음 — 서버는 앞의 줄만 봄`);
		else seen.set(user, i + 1);
		if (algo === 'SHA-1' || algo === 'DES crypt' || algo === 'md5crypt') issues.push(`${algo} — 약함, bcrypt 로 바꾸기`);
		if (algo === 'apr1') issues.push('APR1(MD5) — 약함, bcrypt 로 바꾸기');
		if (algo === '평문') issues.push('평문 비밀번호 — nginx 만 받고 Apache 는 거부');
		if (algo === '알 수 없음') issues.push('해시 형식을 알 수 없음');
		if (/^bcrypt \(cost (\d+)\)/.test(algo) && +/cost (\d+)/.exec(algo)![1] < 10) issues.push('bcrypt cost 가 10 보다 낮음');
		out.push({ line: i + 1, user, hash, algo, issues });
	}
	return out;
}

/** 이 이름·비밀번호로 로그인되는지 (서버처럼 첫 줄만) */
export async function checkLogin(text: string, user: string, password: string): Promise<{ found: boolean; ok: boolean; line?: number }> {
	const e = parseHtpasswd(text).find((x) => x.user === user && x.hash);
	if (!e) return { found: false, ok: false };
	let ok: boolean;
	if (e.hash.startsWith('{PLAIN}')) ok = e.hash.slice(7) === password;
	else ok = await verifyPassword(password, e.hash).catch(() => false);
	return { found: true, ok, line: e.line };
}

export function nginxSnippet(path: string, realm: string): string {
	return `# nginx: 이 location 아래는 비밀번호
location /admin/ {
    auth_basic           "${realm.replace(/"/g, '\\"')}";
    auth_basic_user_file ${path};
}
# 파일 권한: nginx 작업 프로세스(user 지시어, 보통 nginx·www-data)가 읽을 수 있게
#   chown root:nginx ${path} && chmod 640 ${path}
# 헬스 체크처럼 열어 둘 곳은 그 location 에서 auth_basic off;
# 주의: 같은 location 의 return 은 auth_basic 보다 먼저 돌아 비밀번호 없이 열린다 (rewrite 단계 → access 단계)
#   location = /x { auth_basic "…"; return 200; }  ← 아무나 200. try_files·proxy_pass 로 두거나 return 을 다른 곳으로`;
}

export function apacheSnippet(path: string, realm: string): string {
	return `<Location "/admin/">
    AuthType Basic
    AuthName "${realm.replace(/"/g, '\\"')}"
    AuthBasicProvider file
    AuthUserFile "${path}"
    Require valid-user
</Location>`;
}

export function cliHint(algo: HtAlgo, user: string, path: string): string {
	const a = HT_ALGOS.find((x) => x.id === algo)!;
	if (!a.cmd) return `printf '%s:{PLAIN}%s\\n' '${user}' '비밀번호' >> ${path}`;
	return `# 서버에서 직접 (apache2-utils·httpd-tools): -c 는 새 파일, 있으면 빼기
${a.cmd}${algo === 'bcrypt' ? ' -C 10' : ''} -c ${path} ${user}
# 비밀번호를 명령 줄에 쓰지 않으려면 위처럼 물어보게 두고, 스크립트라면 -i 로 표준 입력에서
# 확인: htpasswd -v ${path} ${user}`;
}
