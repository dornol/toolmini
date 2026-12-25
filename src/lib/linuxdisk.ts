/**
 * df 읽기 (/server-tools 디스크 탭). 정답: tests/fixtures/df/make.sh 가 GNU coreutils (debian·ubuntu·rocky·centos 7) 와 BusyBox (alpine·busybox)
 * 컨테이너에서 찍은 df -h / -hT / -i / -P / -B1 / 옵션 없음과, 같은 마운트의 stat -f (statvfs)
 *  - 열 이름: GNU -h 「Size Used Avail Use%」, -i 「IUsed IFree IUse%」, BusyBox 는 -h·-i 도 「Used Available」, 둘 다 -P 는 「1024-blocks … Capacity」
 *    (GNU 도 -P·-B1·옵션 없음은 Available 이라 머리 줄로 둘을 가를 수 없다)
 *  - Use% 반올림: GNU 는 올림, BusyBox 는 반올림 (같은 디스크가 87% · 86%). 화면은 df 가 찍은 % 를 그대로 쓴다
 *  - Size − Used − Avail = root 만 쓸 수 있게 남겨 둔 블록 (ext4 기본 5%): 이 때문에 Use% 는 Used/Size 보다 크다
 *  - GNU df 는 장치 이름이 길면 이름만 한 줄에 쓰고 숫자를 다음 줄로 넘긴다 (-P 는 안 넘김)
 */
import type { Hint } from './gclog';

export type DfRow = { fs: string; type: string | null; size: number; used: number; avail: number; pct: number | null; mount: string };
export type Df = { kind: 'blocks' | 'inodes'; human: boolean; rows: DfRow[] };
export type DfFlavor = 'gnu' | 'busybox';

const SIZE_COLS = /^(Size|(\d+)([KMG]?B?)-blocks|Inodes)$/;
const SUF: Record<string, number> = { K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4, P: 1024 ** 5, E: 1024 ** 6 };

function header(line: string) {
	const t = line.trim().split(/\s+/);
	if (t[0] !== 'Filesystem' || t.at(-2) !== 'Mounted' || t.at(-1) !== 'on') return null;
	const cols = t.slice(1, -2);
	const typed = cols[0] === 'Type';
	const c = typed ? cols.slice(1) : cols;
	if (c.length !== 4 || !SIZE_COLS.test(c[0]) || !/^I?Used$/.test(c[1]) || !/^(Avail|Available|IFree)$/.test(c[2]) || !/^(I?Use%|Capacity)$/.test(c[3])) return null;
	const m = SIZE_COLS.exec(c[0])!;
	const block = m[2] ? +m[2] * (m[3] ? (SUF[m[3][0]] ?? 1) : 1) : 1;
	return { typed, inodes: c[0] === 'Inodes', human: c[0] === 'Size', block };
}

export function isDf(text: string): boolean {
	const lines = text.split(/\r?\n/, 50);
	const i = lines.findIndex((l) => header(l));
	return i >= 0 && parseDf(lines.slice(i, i + 5).join('\n'))!?.rows.length > 0;
}

export function parseDf(text: string): Df | null {
	const lines = text.split(/\r?\n/);
	const hi = lines.findIndex((l) => header(l));
	if (hi < 0) return null;
	const h = header(lines[hi])!;
	const n = h.typed ? 6 : 5;
	const num = (v: string): number | null => {
		if (v === '-') return null;
		const m = /^(\d+(?:[.,]\d+)?)([KMGTPE])?$/.exec(v);
		if (!m) return null;
		return Math.round(+m[1].replace(',', '.') * (m[2] ? SUF[m[2]] : h.human ? 1 : h.block));
	};
	const rows: DfRow[] = [];
	let pending: string | null = null;
	for (const raw of lines.slice(hi + 1)) {
		if (!raw.trim()) continue;
		let t = raw.trim().split(/\s+/);
		// 긴 장치 이름 뒤에서 넘어온 줄: 이름을 앞에 붙인다
		if (t.length === 1 && !/^\d/.test(t[0])) {
			pending = t[0];
			continue;
		}
		if (pending && /^\s/.test(raw)) t = [pending, ...t];
		pending = null;
		if (t.length < n + 1) continue;
		const [fs, ...rest] = t;
		const type = h.typed ? rest.shift()! : null;
		const [s, u, a, p, ...mnt] = rest;
		const size = num(s),
			used = num(u),
			avail = num(a);
		const pm = /^(\d+)%$|^-$/.exec(p);
		if (size === null || used === null || avail === null || !pm || !mnt.length) continue;
		rows.push({ fs, type, size, used, avail, pct: pm[1] !== undefined ? +pm[1] : null, mount: mnt.join(' ') });
	}
	if (!rows.length) return null;
	return { kind: h.inodes ? 'inodes' : 'blocks', human: h.human, rows };
}

/** df 가 찍는 Use%: used / (used + avail), GNU 는 올림·BusyBox 는 반올림. 비어 있는(0/0) 파일시스템은 null */
export function usePct(used: number, avail: number, flavor: DfFlavor): number | null {
	const t = used + avail;
	if (t === 0) return null;
	return flavor === 'gnu' ? Math.ceil((used * 100) / t) : Math.floor((used * 100 + t / 2) / t);
}

/** 알림에서 뺄 것: /proc·/sys 아래 (Docker 가 /proc/scsi·/sys/firmware 등을 가리려고 씌운 4K tmpfs 는 inode 100% 로 보인다), 크기 0 */
export const pseudo = (r: DfRow) => /^\/(proc|sys)(\/|$)/.test(r.mount) || r.size === 0;

/** 2진 단위로 (1.5 GiB): 알림과 디스크 탭 표가 같이 쓴다 */
export const fmtBytes = (n: number) => {
	const u = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
	let i = 0;
	while (n >= 1024 && i < u.length - 1) (n /= 1024), i++;
	return `${n.toLocaleString('ko-KR', { maximumFractionDigits: 1 })} ${u[i]}`;
};

export function dfHints(d: Df): Hint[] {
	const out: Hint[] = [];
	const seen = new Set<string>();
	for (const r of d.rows) {
		if (pseudo(r) || r.pct === null) continue;
		// 같은 장치가 여러 곳에 묶여 있으면(컨테이너의 /etc/hosts 등) 한 번만
		const key = `${r.fs}|${r.size}|${r.used}`;
		if (seen.has(key)) continue;
		seen.add(key);
		const what = d.kind === 'inodes' ? 'inode' : '디스크';
		const left = d.kind === 'inodes' ? `${r.avail.toLocaleString('ko-KR')}개` : fmtBytes(r.avail);
		if (r.pct >= 95 || (d.kind === 'blocks' && r.avail === 0 && r.size > 0))
			out.push({
				level: 'error',
				title: `${r.mount} ${what} ${r.pct}% (남은 ${left})`,
				body: d.kind === 'inodes' ? '디스크 공간이 남아도 파일을 더 만들 수 없습니다 (No space left on device). 작은 파일이 많은 곳을 찾으세요: find <경로> -xdev -type f | cut -d/ -f2-3 | sort | uniq -c | sort -n | tail' : `곧 쓰기가 실패합니다. 큰 곳 찾기: du -xh --max-depth=1 ${r.mount} | sort -h | tail. 지운 파일을 프로세스가 아직 열고 있으면 공간이 돌아오지 않습니다: lsof +L1`
			});
		else if (r.pct >= 90) out.push({ level: 'warning', title: `${r.mount} ${what} ${r.pct}% (남은 ${left})`, body: d.kind === 'inodes' ? 'inode 가 모자라면 공간이 남아도 파일을 못 만듭니다.' : '로그·임시 파일이 늘고 있는지 보세요 (du -xh --max-depth=1 로 큰 곳 찾기).' });
	}
	if (d.kind === 'blocks') {
		const reserved = d.rows.find((r) => !pseudo(r) && r.size - r.used - r.avail > r.size * 0.01);
		if (reserved) out.push({ level: 'info', title: `${reserved.mount}: Size − Used − Avail = ${fmtBytes(reserved.size - reserved.used - reserved.avail)}`, body: 'root 만 쓸 수 있게 남겨 둔 블록입니다 (ext4 기본 5%, tune2fs -m 으로 조정). 그래서 Use% 는 Used / Size 보다 크고, 100% 여도 root 프로세스는 조금 더 씁니다.' });
	}
	if (d.rows.some((r) => r.mount === '/' && (r.fs === 'overlay' || r.type === 'overlay')))
		out.push({ level: 'info', title: '컨테이너 안에서 찍은 df 입니다 (/ 가 overlay)', body: '/ 는 Docker 노드의 디스크(이미지·컨테이너 층이 있는 곳)를 보입니다. 노드 전체가 얼마나 찼는지는 docker system df 로 보세요 (/docker 디스크 탭).' });
	return out;
}
