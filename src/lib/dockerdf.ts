// docker system df [-v] 읽기: 무엇이 디스크를 차지하는지, 정리 명령마다 무엇이 지워지고 얼마나 돌아오는지
// 받는 형식 (Docker 29 의 빈 daemon(docker:dind) 안에서 만든 가상 이미지·볼륨으로 확인, tests/fixtures/dockerdf):
//   docker system df               TYPE TOTAL ACTIVE SIZE RECLAIMABLE
//   docker system df --format json {"Type":"Images","Reclaimable":"3.839kB (0%)", ...} 한 줄에 하나
//   docker system df -v            Images space usage: / Containers space usage: / Local Volumes space usage: / Build cache usage:
// 크기는 십진 단위(kB·MB·GB)다. 정리 명령을 실제로 돌려 본 것:
//   container prune  멈춘 컨테이너의 쓰기 층 (요약의 Containers RECLAIMABLE 과 같음)
//   image prune      태그 없는(<none>) 이미지 중 컨테이너가 쓰지 않는 것. image prune -a 는 컨테이너가 쓰지 않는 모든 이미지
//                    containerd 이미지 저장소(Docker 29 기본)에서는 Images 크기가 UNIQUE SIZE 만큼 줄지만 명령이 알리는 양은 그 절반쯤이고,
//                    나머지 층은 빌드 캐시가 붙잡아 Build Cache RECLAIMABLE 로 넘어간다 → builder prune 을 이어서 해야 돌아온다
//   volume prune     이름 없는(익명) 볼륨만. 이름 붙은 볼륨까지는 -a (요약의 Local Volumes RECLAIMABLE 은 둘 다 센다)
//   builder prune    요약의 Build Cache RECLAIMABLE 만큼
import { parseSize } from './dockerstats.js';

export type Kind = 'Images' | 'Containers' | 'Local Volumes' | 'Build Cache';
export type Summary = { type: Kind; total: number; active: number; size: number; reclaimable: number | null };
export type Image = { repo: string; tag: string; id: string; size: number; shared: number; unique: number; containers: number; line: number };
export type Container = { id: string; image: string; volumes: number; size: number; status: string; name: string; running: boolean; line: number };
export type Volume = { name: string; links: number; size: number; anonymous: boolean; line: number };
export type Cache = { id: string; type: string; size: number; usage: number; shared: boolean; line: number };
export type Df = {
	summary: Summary[];
	images: Image[] | null;
	containers: Container[] | null;
	volumes: Volume[] | null;
	cache: Cache[] | null;
	/** -v 의 "Build cache usage: 192MB" */
	cacheTotal: number | null;
	skipped: { line: number; text: string }[];
};

const TYPES: Kind[] = ['Images', 'Containers', 'Local Volumes', 'Build Cache'];
const size = (s: string) => parseSize(s.replace(/\s*\(\d+%\)$/, '')) ?? 0;

export function parseDf(text: string): Df {
	const df: Df = { summary: [], images: null, containers: null, volumes: null, cache: null, cacheTotal: null, skipped: [] };
	let sec: 'summary' | 'images' | 'containers' | 'volumes' | 'cache' | null = null;
	text
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.forEach((raw, i) => {
			const line = i + 1;
			const t = raw.trim();
			if (!t || /^(\$|#|>)?\s*(sudo\s+)?docker\s+system\s+df\b/.test(t)) return;
			if (t.startsWith('{')) {
				try {
					const o = JSON.parse(t) as Record<string, string>;
					if (TYPES.includes(o.Type as Kind)) {
						df.summary.push({ type: o.Type as Kind, total: Number(o.TotalCount), active: Number(o.Active), size: size(o.Size), reclaimable: size(o.Reclaimable) });
						return;
					}
				} catch {
					// 아래에서 건너뜀
				}
				df.skipped.push({ line, text: t });
				return;
			}
			if (/^TYPE\s+TOTAL\s+ACTIVE\s+SIZE\s+RECLAIMABLE$/.test(t)) return void (sec = 'summary');
			if (/^Images space usage:$/.test(t)) return void (sec = 'images');
			if (/^Containers space usage:$/.test(t)) return void (sec = 'containers');
			if (/^Local Volumes space usage:$/.test(t)) return void (sec = 'volumes');
			const bc = /^Build cache usage:\s*(\S+)$/.exec(t);
			if (bc) {
				df.cacheTotal = size(bc[1]);
				df.cache = [];
				return void (sec = 'cache');
			}
			// 표 머리줄
			if (/^(REPOSITORY\s+TAG|CONTAINER ID\s+IMAGE|VOLUME NAME\s+LINKS|CACHE ID\s+CACHE TYPE)\b/.test(t)) {
				if (sec === 'images') df.images ??= [];
				if (sec === 'containers') df.containers ??= [];
				if (sec === 'volumes') df.volumes ??= [];
				return;
			}
			let m: RegExpExecArray | null;
			if (sec === 'summary' && (m = /^(Images|Containers|Local Volumes|Build Cache)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)(?:\s+\(\d+%\))?$/.exec(t))) {
				df.summary.push({ type: m[1] as Kind, total: +m[2], active: +m[3], size: size(m[4]), reclaimable: size(m[5]) });
				return;
			}
			// REPOSITORY TAG IMAGE ID CREATED(여러 낱말) SIZE SHARED SIZE UNIQUE SIZE CONTAINERS
			if (sec === 'images' && (m = /^(\S+)\s+(\S+)\s+([0-9a-f]{12,64})\s+(.+?)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\d+)$/.exec(t))) {
				(df.images ??= []).push({ repo: m[1], tag: m[2], id: m[3], size: size(m[5]), shared: size(m[6]), unique: size(m[7]), containers: +m[8], line });
				return;
			}
			// CONTAINER ID IMAGE COMMAND("…" 안에 공백) LOCAL VOLUMES SIZE CREATED(… ago) STATUS NAMES
			if (sec === 'containers' && (m = /^([0-9a-f]{12,64})\s+(\S+)\s+(".*?"|\S+)\s+(\d+)\s+(\S+)\s+(.+?\bago)\s+(.+?)\s+(\S+)$/.exec(t))) {
				(df.containers ??= []).push({ id: m[1], image: m[2], volumes: +m[4], size: size(m[5]), status: m[7], name: m[8], running: /^(Up|Restarting|Paused)\b/.test(m[7]), line });
				return;
			}
			if (sec === 'volumes' && (m = /^(\S+)\s+(\d+|N\/A)\s+(\S+)$/.exec(t))) {
				(df.volumes ??= []).push({ name: m[1], links: m[2] === 'N/A' ? 0 : +m[2], size: size(m[3]), anonymous: /^[0-9a-f]{64}$/.test(m[1]), line });
				return;
			}
			// CACHE ID CACHE TYPE SIZE CREATED LAST USED USAGE SHARED
			if (sec === 'cache' && (m = /^(\S+)\s+([\w.]+)\s+(\S+)\s+(.+?)\s+(\d+)\s+(true|false)$/.exec(t))) {
				df.cache!.push({ id: m[1], type: m[2], size: size(m[3]), usage: +m[5], shared: m[6] === 'true', line });
				return;
			}
			df.skipped.push({ line, text: t });
		});
	return df;
}

export type Command = {
	cmd: string;
	/** 돌아올 것으로 보는 양 (모르면 null) */
	bytes: number | null;
	/** 무엇이 지워지나 */
	what: string;
	items: string[];
	/** 데이터가 사라지는 것 */
	danger?: boolean;
	note?: string;
};
export type Analysis = { totals: Summary[]; commands: Command[]; notes: string[]; top: { kind: string; name: string; size: number }[] };

const sumOf = (xs: { size?: number; unique?: number }[], k: 'size' | 'unique' = 'size') => xs.reduce((a, x) => a + (x[k] ?? 0), 0);
const nameOf = (i: Image) => (i.repo === '<none>' ? `<none> (${i.id})` : `${i.repo}:${i.tag}`);

export function fmtDec(b: number): string {
	if (b >= 1e9) return `${+(b / 1e9).toFixed(2)} GB`;
	if (b >= 1e6) return `${+(b / 1e6).toFixed(1)} MB`;
	if (b >= 1e3) return `${+(b / 1e3).toFixed(1)} kB`;
	return `${Math.round(b)} B`;
}

export function analyzeDf(df: Df): Analysis {
	const sum = (k: Kind) => df.summary.find((s) => s.type === k);
	const notes: string[] = [];
	const commands: Command[] = [];
	// 요약이 없으면 -v 로 만든다
	const totals: Summary[] = TYPES.map((type) => {
		const s = sum(type);
		if (s) return s;
		if (type === 'Images' && df.images)
			return {
				type,
				total: df.images.length,
				active: df.images.filter((i) => i.containers > 0).length,
				size: sumOf(df.images, 'unique') + Math.max(0, ...df.images.map((i) => i.shared)),
				reclaimable: sumOf(
					df.images.filter((i) => !i.containers),
					'unique'
				)
			};
		if (type === 'Containers' && df.containers)
			return { type, total: df.containers.length, active: df.containers.filter((c) => c.running).length, size: sumOf(df.containers), reclaimable: sumOf(df.containers.filter((c) => !c.running)) };
		if (type === 'Local Volumes' && df.volumes)
			return { type, total: df.volumes.length, active: df.volumes.filter((v) => v.links > 0).length, size: sumOf(df.volumes), reclaimable: sumOf(df.volumes.filter((v) => !v.links)) };
		if (type === 'Build Cache' && df.cache) return { type, total: df.cache.length, active: 0, size: df.cacheTotal ?? sumOf(df.cache), reclaimable: null };
		return null;
	}).filter((x): x is Summary => !!x);

	const stopped = df.containers?.filter((c) => !c.running) ?? null;
	const cs = sum('Containers');
	if (stopped || cs)
		commands.push({
			cmd: 'docker container prune',
			bytes: cs ? cs.reclaimable : sumOf(stopped!),
			what: `멈춘 컨테이너 ${stopped ? stopped.length : cs!.total - cs!.active}개 (쓰기 층과 로그)`,
			items: (stopped ?? []).map((c) => `${c.name} (${c.image}, ${c.status}) ${fmtDec(c.size)}`)
		});
	if (df.images) {
		// 멈춘 컨테이너만 쓰는 이미지도 container prune 뒤에는 지울 수 있다
		const dangling = df.images.filter((i) => i.repo === '<none>' && i.tag === '<none>' && !i.containers);
		const unused = df.images.filter((i) => !i.containers);
		const byStopped = new Set((stopped ?? []).map((c) => c.image));
		const later = df.images.filter((i) => i.containers && byStopped.has(`${i.repo}:${i.tag}`) && !df.containers!.some((c) => c.running && c.image === `${i.repo}:${i.tag}`));
		commands.push({
			cmd: 'docker image prune',
			bytes: sumOf(dangling, 'unique'),
			what: `태그 없는(<none>) 이미지 ${dangling.length}개`,
			items: dangling.map((i) => `${nameOf(i)} ${fmtDec(i.unique)}`)
		});
		commands.push({
			cmd: 'docker image prune -a',
			bytes: sum('Images')?.reclaimable ?? sumOf(unused, 'unique'),
			what: `컨테이너가 쓰지 않는 이미지 ${unused.length}개 (다시 쓰려면 받거나 빌드해야 함)`,
			items: unused.map((i) => `${nameOf(i)} ${fmtDec(i.unique)}`),
			note: later.length ? `멈춘 컨테이너만 쓰는 이미지 ${later.length}개(${later.map(nameOf).join(', ')})는 container prune 뒤에 지울 수 있습니다` : undefined
		});
	} else if (sum('Images')) commands.push({ cmd: 'docker image prune -a', bytes: sum('Images')!.reclaimable, what: '컨테이너가 쓰지 않는 이미지', items: [] });
	if (df.images || sum('Images'))
		notes.push(
			'containerd 이미지 저장소(Docker 29 기본)에서는 이미지를 지워도 그 층을 빌드 캐시가 붙잡아, 명령이 알리는 양은 절반쯤이고 나머지는 Build Cache RECLAIMABLE 로 넘어갑니다. 이미지를 지운 뒤 docker builder prune 까지 해야 디스크가 돌아옵니다.'
		);
	if (df.volumes) {
		const anon = df.volumes.filter((v) => v.anonymous && !v.links);
		const named = df.volumes.filter((v) => !v.anonymous && !v.links);
		commands.push({
			cmd: 'docker volume prune',
			bytes: sumOf(anon),
			what: `이름 없는(익명) 볼륨 ${anon.length}개 (Docker 23 부터는 이름 붙은 볼륨은 지우지 않음)`,
			items: anon.map((v) => `${v.name.slice(0, 12)}… ${fmtDec(v.size)}`),
			danger: anon.length > 0
		});
		commands.push({
			cmd: 'docker volume prune -a',
			bytes: sumOf(anon) + sumOf(named),
			what: `쓰지 않는 볼륨 모두 ${anon.length + named.length}개: 이름 붙은 볼륨 ${named.length}개 포함`,
			items: named.map((v) => `${v.name} ${fmtDec(v.size)}`),
			danger: named.length > 0,
			note: named.length ? '볼륨 안의 데이터(DB 파일 등)가 지워지고 되돌릴 수 없습니다. 지금 멈춰 둔 서비스의 볼륨일 수 있으니 이름을 확인하세요' : undefined
		});
	} else if (sum('Local Volumes')?.reclaimable)
		notes.push(
			`쓰지 않는 볼륨 ${fmtDec(sum('Local Volumes')!.reclaimable!)} 는 이름 붙은 것과 익명을 함께 센 값입니다. docker volume prune 은 익명만, -a 를 붙여야 이름 붙은 것까지 지웁니다. 어느 것인지 보려면 docker system df -v 를 넣으세요`
		);
	const bc = sum('Build Cache');
	if (bc || df.cache)
		commands.push({
			cmd: 'docker builder prune',
			bytes: bc ? bc.reclaimable : null,
			what: '쓰지 않는 빌드 캐시 (다음 빌드가 처음부터 다시 함)',
			items: [],
			note: bc ? undefined : '돌아올 양은 요약(docker system df)의 Build Cache RECLAIMABLE 에 있습니다. 모두 지우려면 docker builder prune -a'
		});
	commands.sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1));

	const top = [
		...(df.images ?? []).map((i) => ({ kind: '이미지', name: nameOf(i), size: i.size })),
		...(df.volumes ?? []).map((v) => ({ kind: v.links ? '볼륨(사용 중)' : '볼륨', name: v.anonymous ? `${v.name.slice(0, 12)}…` : v.name, size: v.size })),
		...(df.containers ?? []).map((c) => ({ kind: c.running ? '컨테이너' : '컨테이너(멈춤)', name: c.name, size: c.size }))
	]
		.sort((a, b) => b.size - a.size)
		.slice(0, 10);
	if (!df.images && !df.volumes && df.summary.length) notes.push('어느 이미지·볼륨이 큰지, 정리 명령마다 무엇이 지워지는지 보려면 docker system df -v 출력을 넣으세요.');
	return { totals, commands, notes, top };
}
