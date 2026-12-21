// 힙 히스토그램(jmap -histo, jcmd GC.class_histogram) 읽기·비교.
// 하나면 많이 차지하는 클래스와 흔한 모양(캐시·큐·Hibernate·클래스 로더)을, 여럿이면 시간 순으로 계속 늘어난 클래스와
// 같은 수만큼 함께 늘어난 묶음(누가 누구를 붙잡고 있는지 단서)을 보여 준다.

export type Row = { rank: number; count: number; bytes: number; cls: string; module?: string };
export type Snapshot = { rows: Row[]; total: { count: number; bytes: number }; label: string; cmd?: string; live?: boolean; jdk9?: boolean; pid?: string };

const ROW = /^\s*(\d+):\s+(\d+)\s+(\d+)\s+(\S+)(?:\s+\(([^)]*)\))?\s*$/;
const TOTAL = /^\s*Total\s+(\d+)\s+(\d+)\s*$/;

/** 붙여 넣은 글 하나에 히스토그램이 여럿일 수 있다 ($ 명령 줄·머리 줄·Total 로 나눔) */
export function parseHistos(text: string, labelBase = ''): Snapshot[] {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const out: Snapshot[] = [];
	let cur: Snapshot | null = null;
	let pendingCmd: string | undefined;
	let pendingPid: string | undefined;
	const close = () => {
		if (cur && cur.rows.length) {
			if (!cur.total.count) cur.total = { count: cur.rows.reduce((a, r) => a + r.count, 0), bytes: cur.rows.reduce((a, r) => a + r.bytes, 0) };
			out.push(cur);
		}
		cur = null;
	};
	for (const l of lines) {
		const cmd = /^\s*\$?\s*((?:sudo\s+)?(?:jmap|jcmd)\b.*)$/.exec(l);
		if (cmd && /histo|class_histogram/.test(l)) {
			close();
			pendingCmd = cmd[1].trim();
			pendingPid = /\s(\d+)(?:\s|$)/.exec(cmd[1])?.[1];
			continue;
		}
		if (/^\s*\d+:\s*$/.test(l)) {
			pendingPid = l.trim().slice(0, -1);
			continue;
		}
		if (/^\s*num\s+#instances\s+#bytes\s+class name/.test(l)) {
			close();
			cur = { rows: [], total: { count: 0, bytes: 0 }, label: '', cmd: pendingCmd, pid: pendingPid, jdk9: /\(module\)/.test(l) };
			pendingCmd = undefined;
			pendingPid = undefined;
			continue;
		}
		const m = ROW.exec(l);
		if (m) {
			if (!cur) cur = { rows: [], total: { count: 0, bytes: 0 }, label: '', cmd: pendingCmd, pid: pendingPid };
			if (cur.rows.length && +m[1] <= cur.rows[cur.rows.length - 1].rank && +m[1] === 1) {
				// 머리 줄 없이 이어 붙인 두 번째 히스토그램
				close();
				cur = { rows: [], total: { count: 0, bytes: 0 }, label: '' };
			}
			cur.rows.push({ rank: +m[1], count: +m[2], bytes: +m[3], cls: m[4], module: m[5] });
			if (m[5]) cur.jdk9 = true;
			continue;
		}
		const t = TOTAL.exec(l);
		if (t && cur) {
			cur.total = { count: +t[1], bytes: +t[2] };
			close();
		}
	}
	close();
	out.forEach((s, i) => {
		s.live = s.cmd ? /histo:live|-histo:live|class_histogram(?!.*-all)/.test(s.cmd) : undefined;
		s.label = out.length > 1 ? `${labelBase ? `${labelBase} ` : ''}#${i + 1}` : labelBase || '#1';
	});
	return out;
}

const PRIM: Record<string, string> = { B: 'byte', C: 'char', D: 'double', F: 'float', I: 'int', J: 'long', S: 'short', Z: 'boolean' };
/** [B → byte[], [Ljava.lang.String; → java.lang.String[] */
export function prettyClass(c: string): string {
	const m = /^(\[+)(?:([BCDFIJSZ])|L(.+);)$/.exec(c);
	if (!m) return c;
	return (m[2] ? PRIM[m[2]] : m[3]) + '[]'.repeat(m[1].length);
}

export type Kind = 'jdk' | 'lib' | 'app' | 'array';
const JDK = /^(java|javax|jdk|sun|com\.sun|org\.w3c|org\.xml|org\.ietf)\./;
const LIB = /^(org\.springframework|org\.hibernate|com\.fasterxml|io\.netty|org\.apache|ch\.qos|com\.zaxxer|org\.h2|kotlin|kotlinx|scala|io\.micrometer|reactor|org\.aspectj|net\.bytebuddy|com\.google|org\.slf4j|org\.postgresql|com\.mysql|org\.mariadb|oracle\.|org\.jboss|org\.yaml|org\.thymeleaf|jakarta|org\.glassfish|io\.undertow|org\.eclipse|io\.lettuce|redis\.clients|org\.mongodb|com\.mongodb|io\.grpc|software\.amazon|com\.amazonaws|org\.junit|org\.mockito|org\.bouncycastle|io\.opentelemetry|org\.jooq|com\.querydsl|org\.mybatis|org\.flywaydb|liquibase|io\.swagger|org\.springdoc|com\.github\.benmanes|org\.ehcache|io\.projectreactor|okhttp3|okio|retrofit2|feign|io\.github\.resilience4j|org\.quartz|org\.objectweb|org\.antlr|org\.jctools|it\.unimi|org\.json|com\.jayway|freemarker|org\.attoparser|org\.unbescape|io\.jsonwebtoken|com\.nimbusds|org\.keycloak|org\.elasticsearch|co\.elastic|org\.opensearch|org\.apache\.kafka|com\.rabbitmq|org\.reactivestreams)\b/;
export function kindOf(cls: string): Kind {
	const p = prettyClass(cls);
	const base = p.replace(/(\[\])+$/, '');
	if (/^\[/.test(cls) && !/\./.test(base)) return 'array';
	if (JDK.test(base)) return 'jdk';
	if (LIB.test(base) || /\$\$(SpringCGLIB|EnhancerBySpringCGLIB|FastClassBySpringCGLIB|HibernateProxy|ByteBuddy)/.test(base)) return 'lib';
	if (/^[\w$<>[\]]+$/.test(base) && !base.includes('.')) return /^</.test(base) ? 'jdk' : 'app';
	return 'app';
}

export type Finding = { level: 'error' | 'warning' | 'info' | 'success'; title: string; facts: string[]; causes: string[]; checks: { label: string; cmd: string }[] };

export const fmtBytes = (b: number) => {
	const a = Math.abs(b);
	const s = a >= 1 << 30 ? `${(a / (1 << 30)).toFixed(2)}GB` : a >= 1 << 20 ? `${(a / (1 << 20)).toFixed(1)}MB` : a >= 1024 ? `${(a / 1024).toFixed(1)}KB` : `${a}B`;
	return b < 0 ? '-' + s : s;
};
const fmtN = (n: number) => n.toLocaleString('en-US');
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '-');

const DUMP_CHECKS = (pid = '<PID>') => [
	{ label: '힙 덤프 뜨기 (살아 있는 객체만, 잠깐 멈춤)', cmd: `jcmd ${pid} GC.heap_dump /tmp/heap.hprof` },
	{ label: '덤프를 Eclipse MAT 로 열어 Leak Suspects·Dominator Tree 보기', cmd: 'https://eclipse.dev/mat/' },
	{ label: '다음 히스토그램 (몇 분 뒤에 다시 떠서 비교)', cmd: `jcmd ${pid} GC.class_histogram > histo-$(date +%H%M).txt` }
];

/** 히스토그램 하나 살펴보기 */
export function inspect(s: Snapshot): Finding[] {
	const out: Finding[] = [];
	const T = s.total.bytes || 1;
	const by = new Map(s.rows.map((r) => [r.cls, r]));
	const get = (c: string) => by.get(c);
	const top = [...s.rows].sort((a, b) => b.bytes - a.bytes).slice(0, 5);
	out.push({
		level: 'info',
		title: `객체 ${fmtN(s.total.count)}개, ${fmtBytes(s.total.bytes)}`,
		facts: [
			`가장 큰 것: ${top.map((r) => `${prettyClass(r.cls)} ${fmtBytes(r.bytes)} (${pct(r.bytes, T)})`).join(', ')}`,
			...(s.live === false ? ['-histo (live 아님): 이미 쓰레기인 객체도 들어 있습니다. 누수를 보려면 :live 로 뜨세요 (Full GC 를 한 번 일으킵니다).'] : [])
		],
		causes: [],
		checks: []
	});
	const apps = s.rows.filter((r) => kindOf(r.cls) === 'app').sort((a, b) => b.bytes - a.bytes);
	if (apps.length) {
		const appBytes = apps.reduce((a, r) => a + r.bytes, 0);
		out.push({ level: 'info', title: `애플리케이션 클래스 ${apps.length}개 (얕은 크기 ${fmtBytes(appBytes)})`, facts: apps.slice(0, 5).map((r) => `${r.cls}: ${fmtN(r.count)}개, ${fmtBytes(r.bytes)}`), causes: ['히스토그램의 크기는 객체 자신만의 크기(얕은 크기)입니다. 그 객체가 붙잡은 byte[]·String 은 따로 잡히므로, 같은 수로 함께 많은 것들을 같이 보세요.'], checks: [] });
	}
	const bArr = get('[B'), str = get('java.lang.String'), cArr = get('[C');
	if (bArr && bArr.bytes / T >= 0.4) out.push({ level: 'warning', title: `byte[] 가 힙의 ${pct(bArr.bytes, T)}`, facts: [`byte[] ${fmtN(bArr.count)}개 ${fmtBytes(bArr.bytes)} (평균 ${fmtBytes(Math.round(bArr.bytes / bArr.count))})`, ...(str ? [`String ${fmtN(str.count)}개`] : [])], causes: [str && Math.abs(str.count - bArr.count) / bArr.count < 0.3 && bArr.bytes / bArr.count < 256 ? 'String 수와 byte[] 수가 비슷하고 평균이 작습니다: 문자열이 대부분입니다 (JDK 9+ 의 String 내용은 byte[]).' : '평균이 크면 버퍼·파일·이미지·직렬화된 값입니다 (캐시에 넣은 응답 본문, 큰 업로드, 압축 해제 버퍼).', '누가 붙잡는지는 힙 덤프의 Dominator Tree 로 봐야 합니다.'], checks: [] });
	if (cArr && str && cArr.bytes / T >= 0.25) out.push({ level: 'info', title: `char[] 가 힙의 ${pct(cArr.bytes, T)} (JDK 8 의 문자열)`, facts: [`char[] ${fmtN(cArr.count)}개, String ${fmtN(str.count)}개`], causes: ['JDK 8 은 String 내용을 char[] 로 둡니다 (글자당 2바이트). JDK 9+ 로 올리면 Compact Strings 로 영문 문자열이 절반이 됩니다.'], checks: [] });
	const node = get('java.util.HashMap$Node'), chmNode = get('java.util.concurrent.ConcurrentHashMap$Node');
	const mapNodes = (node?.count ?? 0) + (chmNode?.count ?? 0);
	const bigApp = apps.filter((r) => r.count >= 10000);
	if (mapNodes >= 100000 && bigApp.some((a) => Math.abs(a.count - (node?.count ?? 0)) / a.count < 0.1 || Math.abs(a.count - (chmNode?.count ?? 0)) / a.count < 0.1)) {
		const a = bigApp.find((x) => Math.abs(x.count - (node?.count ?? 0)) / x.count < 0.1 || Math.abs(x.count - (chmNode?.count ?? 0)) / x.count < 0.1)!;
		out.push({ level: 'warning', title: `${a.cls} 수와 Map 항목 수가 거의 같음: Map 에 쌓인 캐시일 가능성`, facts: [`${a.cls} ${fmtN(a.count)}개`, `HashMap$Node ${fmtN(node?.count ?? 0)}개, ConcurrentHashMap$Node ${fmtN(chmNode?.count ?? 0)}개`], causes: ['static Map·싱글턴 빈의 필드에 넣고 지우지 않는 캐시', '크기 제한·만료가 있는 캐시(Caffeine maximumSize·expireAfterWrite)로 바꾸세요'], checks: [] });
	}
	for (const q of ['java.util.concurrent.ConcurrentLinkedQueue$Node', 'java.util.concurrent.LinkedBlockingQueue$Node', 'java.util.LinkedList$Node', 'java.util.concurrent.LinkedBlockingDeque$Node', 'java.util.concurrent.ArrayBlockingQueue']) {
		const r = get(q);
		if (r && r.count >= 50000) out.push({ level: 'warning', title: `${q.replace(/^java\.util\.(concurrent\.)?/, '')} ${fmtN(r.count)}개: 큐에 처리 안 된 항목이 쌓임`, facts: [`${q} ${fmtN(r.count)}개`], causes: ['넣는 쪽이 꺼내는 쪽보다 빠릅니다 (소비자 스레드가 막힘·느림·죽음)', 'ThreadPoolExecutor 의 무한 LinkedBlockingQueue 면 작업이 끝없이 쌓입니다: 크기 있는 큐와 거절 정책을 쓰세요'], checks: [{ label: '소비자 스레드가 무엇을 하는지', cmd: 'jcmd <PID> Thread.print' }] });
	}
	const ee = s.rows.find((r) => /^org\.hibernate\.engine\.spi\.EntityEntry|^org\.hibernate\.engine\.internal\.(MutableEntityEntry|ImmutableEntityEntry)$/.test(r.cls));
	if (ee && ee.count >= 10000) out.push({ level: 'warning', title: `Hibernate 영속성 컨텍스트에 엔티티 ${fmtN(ee.count)}개`, facts: [`${ee.cls} ${fmtN(ee.count)}개`], causes: ['한 트랜잭션·세션에서 너무 많은 엔티티를 읽었습니다 (findAll·큰 목록·배치)', '배치는 일정 개수마다 flush()·clear(), 조회는 페이지 나누기·DTO 프로젝션·@Transactional(readOnly = true)', 'open-in-view 로 요청 내내 세션이 열려 있는지 확인'], checks: [] });
	const cls = get('java.lang.Class'), loaders = s.rows.filter((r) => /ClassLoader$/.test(r.cls) && r.count >= 1).reduce((a, r) => a + r.count, 0);
	const proxies = s.rows.filter((r) => /\$\$(SpringCGLIB|EnhancerBySpringCGLIB|ByteBuddy)|\$Proxy\d+$|^jdk\.proxy\d+\.\$Proxy|\$\$Lambda/.test(r.cls)).length;
	if ((cls && cls.count >= 30000) || loaders >= 500) out.push({ level: 'warning', title: `Class ${fmtN(cls?.count ?? 0)}개, ClassLoader ${fmtN(loaders)}개`, facts: [`프록시·람다 클래스 종류 ${fmtN(proxies)}개`], causes: ['클래스를 계속 만들고 있습니다: 요청마다 새 프록시(동적 프록시·CGLIB)·스크립트 엔진·Groovy·JAXBContext·ObjectMapper 를 만드는 코드', '재배포(Tomcat 의 war 다시 올리기) 뒤 옛 ClassLoader 가 남은 경우: Metaspace OutOfMemoryError 로 이어집니다'], checks: [{ label: '클래스 로더별 통계', cmd: 'jcmd <PID> VM.classloader_stats' }, { label: 'Metaspace 사용량', cmd: 'jcmd <PID> VM.metaspace' }] });
	const fin = get('java.lang.ref.Finalizer');
	if (fin && fin.count >= 10000) out.push({ level: 'warning', title: `Finalizer ${fmtN(fin.count)}개 대기`, facts: [], causes: ['finalize() 가 있는 객체(옛 FileInputStream·Inflater·소켓 등)를 닫지 않고 버렸습니다. try-with-resources 로 닫으세요', 'Finalizer 스레드가 느리면 메모리가 늦게 풀립니다'], checks: [] });
	const tl = get('java.lang.ThreadLocal$ThreadLocalMap$Entry');
	if (tl && tl.count >= 50000) out.push({ level: 'info', title: `ThreadLocal 항목 ${fmtN(tl.count)}개`, facts: [], causes: ['스레드 풀에서 ThreadLocal.remove() 를 하지 않아 항목이 남습니다'], checks: [] });
	return out;
}

// ── 비교 ──

export type Delta = {
	cls: string;
	kind: Kind;
	counts: number[];
	bytes: number[];
	dCount: number;
	dBytes: number;
	/** 매번 늘었나 */
	steady: boolean;
	first: number;
	last: number;
};
export type Cluster = { dCount: number; members: Delta[] };
export type Comparison = { snaps: Snapshot[]; deltas: Delta[]; totalBytes: number[]; totalCount: number[]; clusters: Cluster[]; findings: Finding[] };

/** 하나씩 넣는 컬렉션의 노드 (같은 수로 늘면 그 컬렉션이 붙잡고 있음) */
const HOLDER = /HashMap\$Node|ConcurrentHashMap\$Node|LinkedHashMap\$Entry|TreeMap\$Entry|ConcurrentLinkedQueue\$Node|LinkedBlockingQueue\$Node|LinkedList\$Node|ArrayDeque|WeakHashMap\$Entry|ConcurrentSkipListMap\$Node/;

export function compare(snaps: Snapshot[]): Comparison {
	const names = new Set<string>();
	for (const s of snaps) for (const r of s.rows) names.add(r.cls);
	const maps = snaps.map((s) => new Map(s.rows.map((r) => [r.cls, r])));
	const deltas: Delta[] = [...names].map((cls) => {
		const counts = maps.map((m) => m.get(cls)?.count ?? 0);
		const bytes = maps.map((m) => m.get(cls)?.bytes ?? 0);
		const steady = counts.length >= 2 && counts.every((c, i) => i === 0 || c > counts[i - 1]);
		return { cls, kind: kindOf(cls), counts, bytes, dCount: counts[counts.length - 1] - counts[0], dBytes: bytes[bytes.length - 1] - bytes[0], steady, first: bytes[0], last: bytes[bytes.length - 1] };
	});
	deltas.sort((a, b) => b.dBytes - a.dBytes);
	const totalBytes = snaps.map((s) => s.total.bytes);
	const totalCount = snaps.map((s) => s.total.count);

	// 같은 수만큼 늘어난 묶음 (±1% 또는 ±3개)
	const grown = deltas.filter((d) => d.dCount >= 1000).sort((a, b) => b.dCount - a.dCount);
	const clusters: Cluster[] = [];
	for (const d of grown) {
		const c = clusters.find((x) => Math.abs(x.dCount - d.dCount) <= Math.max(3, x.dCount * 0.01));
		if (c) c.members.push(d);
		else clusters.push({ dCount: d.dCount, members: [d] });
	}
	// 앱·라이브러리 클래스가 있거나, 매번 늘어난 컬렉션 노드가 있는 묶음 (Map<String, byte[]> 처럼 JDK 타입만 쌓이는 누수도)
	const useful = clusters.filter((c) => c.members.length >= 2 && c.members.some((m) => m.kind === 'app' || m.kind === 'lib' || (m.steady && HOLDER.test(m.cls))));
	for (const c of useful) c.members.sort((a, b) => (a.kind === 'app' ? -1 : 0) - (b.kind === 'app' ? -1 : 0) || b.dBytes - a.dBytes);

	const findings: Finding[] = [];
	const n = snaps.length;
	const dTotal = totalBytes[n - 1] - totalBytes[0];
	// 매번 늘었나: 구간마다 평균 증가의 1/4 이상 (캐시를 한 번 채우고 멈춘 뒤의 조금씩 흔들림은 늘었다고 보지 않음)
	const step = dTotal / Math.max(1, n - 1);
	const allUp = n >= 2 && totalBytes.every((b, i) => i === 0 || b - totalBytes[i - 1] > step / 4);
	const nonLive = snaps.some((s) => s.live === false);
	findings.push({
		level: dTotal > 0 && allUp && dTotal / (totalBytes[0] || 1) > 0.2 ? 'warning' : 'info',
		title: `전체 ${fmtBytes(totalBytes[0])} → ${fmtBytes(totalBytes[n - 1])} (${dTotal >= 0 ? '+' : ''}${fmtBytes(dTotal)}${totalBytes[0] ? `, ${dTotal >= 0 ? '+' : ''}${((dTotal / totalBytes[0]) * 100).toFixed(0)}%` : ''})`,
		facts: [`히스토그램 ${n}개: ${totalBytes.map(fmtBytes).join(' → ')}`, ...(nonLive ? ['live 가 아닌 히스토그램이 섞여 있어 쓰레기(아직 수거 안 된 객체)까지 셉니다. 늘어난 양이 GC 시점에 따라 흔들릴 수 있습니다.'] : [])],
		causes: allUp && dTotal > 0 ? ['살아 있는 객체가 매번 늘었습니다. 부하가 같을 때도 계속 늘면 누수입니다 (시작 직후 캐시 채우기·지연 로딩은 언젠가 멈춥니다).'] : [],
		checks: []
	});
	const sus = deltas.filter((d) => d.steady && d.dBytes > 0 && (d.kind === 'app' || d.kind === 'lib')).slice(0, 6);
	if (sus.length) {
		findings.push({
			level: 'warning',
			title: `매번 늘어난 애플리케이션·라이브러리 클래스 ${sus.length}개`,
			facts: sus.map((d) => `${d.cls}: ${d.counts.map(fmtN).join(' → ')}개 (+${fmtBytes(d.dBytes)})`),
			causes: ['이 객체들을 붙잡는 쪽이 누수 지점입니다: static 컬렉션·캐시·리스너 등록·ThreadLocal·세션 속성', '아래 "함께 늘어난 묶음"에서 같은 수로 늘어난 Map·List 노드가 있으면 그 컬렉션이 붙잡고 있습니다'],
			checks: DUMP_CHECKS(snaps[n - 1].pid)
		});
	}
	for (const c of useful.slice(0, 3)) {
		const head = c.members[0];
		const holders = c.members.filter((m) => HOLDER.test(m.cls));
		// 묶음 전체가 매번 늘었나, 첫 구간에만 늘었나 (그 뒤로는 그대로)
		const steady = c.members.every((m) => m.steady);
		const once = !steady && n >= 3 && c.members.every((m) => m.counts.slice(1).every((x) => Math.abs(x - m.counts[1]) <= Math.max(3, m.dCount * 0.02)));
		const jdkOnly = !c.members.some((m) => m.kind === 'app' || m.kind === 'lib');
		const names = holders.map((h) => prettyClass(h.cls).replace(/^java\.util\.(concurrent\.)?/, '')).join('·');
		findings.push({
			level: steady && (jdkOnly || !sus.length) ? 'warning' : 'info',
			title: `약 ${fmtN(c.dCount)}개씩 함께 늘어난 묶음: ${head.cls}${c.members.length > 1 ? ` 외 ${c.members.length - 1}개` : ''}${once ? ' (첫 구간에만)' : ''}`,
			facts: c.members.slice(0, 8).map((m) => `${prettyClass(m.cls)} ${m.counts.map(fmtN).join(' → ')}개 (+${fmtBytes(m.dBytes)})`),
			causes: [
				...(steady && holders.length ? [`${names} 가 매번 같은 수로 늘었습니다: 그 컬렉션에 하나씩 넣고 빼지 않는 코드가 있습니다.${jdkOnly ? ' 앱 클래스 없이 JDK 타입(String·byte[] 등)만 쌓이는 누수라 Map<String, …> 캐시·static 컬렉션을 찾아보세요.' : ''}`] : []),
				...(once ? ['처음 구간에만 늘고 그 뒤로는 그대로입니다: 시작할 때 캐시를 채우거나 지연 로딩한 것이면 누수가 아닙니다. 부하를 준 채로 더 긴 간격으로 비교해 보세요.'] : []),
				...(!steady && !once && nonLive ? ['수가 오르내립니다. live 가 아닌 히스토그램이라 아직 수거 안 된 쓰레기일 수 있습니다: jmap -histo:live 나 jcmd GC.class_histogram 으로 다시 뜨세요.'] : []),
				'같은 수로 함께 늘어난 클래스는 대개 한 객체가 다른 것들을 하나씩 가진 관계입니다 (예: Session 하나가 ArrayList 하나·byte[] 하나).'
			],
			checks: steady && jdkOnly ? DUMP_CHECKS(snaps[n - 1].pid) : []
		});
	}
	if (!sus.length && dTotal <= 0) findings.push({ level: 'success', title: '계속 늘어난 클래스가 없습니다', facts: [], causes: ['이 구간에서는 누수 모양이 보이지 않습니다. 부하가 있을 때, 더 긴 간격으로 다시 비교해 보세요.'], checks: [] });
	return { snaps, deltas, totalBytes, totalCount, clusters: useful, findings };
}
