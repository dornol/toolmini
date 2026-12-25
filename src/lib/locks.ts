// DB 데드락·락 대기 분석.
// - MySQL·MariaDB: SHOW ENGINE INNODB STATUS 의 LATEST DETECTED DEADLOCK, performance_schema.data_locks·data_lock_waits·sys.innodb_lock_waits (\G 또는 표)
// - PostgreSQL: 서버 로그의 deadlock detected·still waiting, PSQLException 메시지, pg_stat_activity·pg_locks 조회 결과(psql 표)
// - 앱 예외 메시지: Deadlock found when trying to get lock, Lock wait timeout exceeded
// 거래(트랜잭션)마다 잡은 락·기다린 락을 풀고, 흔한 모양(반대 순서 갱신, 갭 락 + INSERT, 보조 인덱스 ↔ PK, 공유 락 승격)을 짚는다.

export type Engine = 'MySQL' | 'MariaDB' | 'PostgreSQL';
export type Lock = {
	kind: 'record' | 'table' | 'transaction' | 'tuple' | 'relation' | 'other';
	table?: string;
	index?: string;
	mode: string;
	desc: string;
	key?: string;
	waiting?: boolean;
	raw: string;
};
export type Tx = { id: string; trx?: string; thread?: string; state?: string; active?: string; rows?: number; undo?: number; sql?: string; context?: string; holds: Lock[]; waits: Lock[] };
export type Pattern = { id: 'order' | 'gap-insert' | 'index-path' | 'share-upgrade' | 'fk' | 'unknown'; title: string; explain: string; fixes: string[] };
export type Deadlock = { engine: Engine; time?: string; txs: Tx[]; victim?: string; pattern: Pattern };
export type Wait = { waiting: { id: string; sql?: string; age?: string; state?: string }; blocking: { id: string; sql?: string; state?: string; idle?: boolean; age?: string; kill?: string }; lock?: Lock; table?: string };
export type Level = 'error' | 'warning' | 'info';
export type Finding = { level: Level; msg: string };
export type LockReport = { kinds: string[]; engine?: Engine; deadlocks: Deadlock[]; waits: Wait[]; heldLocks: { owner: string; lock: Lock }[]; findings: Finding[] };

// ── InnoDB 락 모드 풀이 ──

export function innodbMode(line: string): { mode: string; desc: string } {
	const m = /lock[_ ]mode (\w+)/.exec(line);
	const base = m?.[1] ?? '?';
	const s = base === 'S' ? '공유(S)' : base === 'X' ? '배타(X)' : base === 'IX' ? '의도 배타(IX)' : base === 'IS' ? '의도 공유(IS)' : base === 'AUTO-INC' ? 'AUTO-INC' : base;
	if (/insert intention/.test(line)) return { mode: `${base},INSERT_INTENTION`, desc: `삽입 의도 락: 이 틈(gap)에 새 행을 넣으려고 함` };
	if (/locks gap before rec/.test(line)) return { mode: `${base},GAP`, desc: `${s} 갭 락: 이 레코드 앞의 빈 틈 (그 사이에 INSERT 못 함)` };
	if (/locks rec but not gap/.test(line)) return { mode: `${base},REC_NOT_GAP`, desc: `${s} 레코드 락: 이 행만` };
	if (/^TABLE LOCK/.test(line)) return { mode: base, desc: `테이블 ${s} 락` };
	return { mode: base, desc: `${s} next-key 락: 이 레코드와 그 앞의 틈` };
}

/** data_locks 의 LOCK_MODE (X,REC_NOT_GAP · X,GAP · X,GAP,INSERT_INTENTION · X · IX) */
export function dataLockMode(mode: string, type = 'RECORD'): string {
	const [b, ...f] = mode.split(',');
	const s = b === 'S' ? '공유(S)' : b === 'X' ? '배타(X)' : b === 'IX' ? '의도 배타(IX)' : b === 'IS' ? '의도 공유(IS)' : b;
	if (type === 'TABLE') return `테이블 ${s} 락`;
	if (f.includes('INSERT_INTENTION')) return '삽입 의도 락';
	if (f.includes('GAP')) return `${s} 갭 락`;
	if (f.includes('REC_NOT_GAP')) return `${s} 레코드 락`;
	return `${s} next-key 락`;
}

/** 레코드 필드(hex) → 값: 부호 비트를 뒤집어 저장한 정수, 읽을 수 있는 문자열 */
function fieldValue(len: number, hex: string, asc: string): string {
	if (hex === '73757072656d756d') return 'supremum';
	if (hex === '696e66696d756d00') return 'infimum';
	if ((len === 1 || len === 2 || len === 3 || len === 4 || len === 8) && /^[0-9a-f]+$/.test(hex) && hex.length === len * 2) {
		const n = BigInt('0x' + hex) ^ (1n << BigInt(len * 8 - 1));
		const signed = n >= 1n << BigInt(len * 8 - 1) ? n - (1n << BigInt(len * 8)) : n;
		// 첫 바이트가 80 이나 7f 근처면 정수로 본다
		if (/^(80|7f|ff|00)/.test(hex) || len <= 2) return signed.toString();
	}
	if (/^[\x20-\x7e]+$/.test(asc) && asc.trim().length === asc.length && asc.length === len) return `'${asc}'`;
	return `0x${hex}`;
}

function recordKey(lines: string[], index: string): string | undefined {
	const fields: { len: number; hex: string; asc: string }[] = [];
	for (const l of lines) {
		const m = /^\s*\d+: (?:len (\d+); hex ([0-9a-f]+); asc (.*?);;|SQL NULL;)/.exec(l);
		if (m) fields.push(m[1] ? { len: +m[1], hex: m[2], asc: m[3] } : { len: 0, hex: '', asc: 'NULL' });
	}
	if (!fields.length) return;
	if (fields[0].hex === '73757072656d756d') return 'supremum (인덱스 끝, 마지막 레코드 뒤의 틈)';
	if (index === 'PRIMARY' || index === 'GEN_CLUST_INDEX') {
		// PK 칸 뒤에 trx id(6바이트)·roll ptr(7바이트)가 온다
		let n = fields.findIndex((f, i) => f.len === 6 && fields[i + 1]?.len === 7);
		if (n <= 0) n = 1;
		return fields.slice(0, n).map((f) => fieldValue(f.len, f.hex, f.asc)).join(', ');
	}
	return fields.map((f) => (f.hex ? fieldValue(f.len, f.hex, f.asc) : 'NULL')).join(', ');
}

function parseInnodbLock(lines: string[], i: number): { lock: Lock; trx?: string; next: number } {
	const head = lines[i];
	const tbl = /table `([^`]+)`\.`([^`]+)`/.exec(head);
	const idx = /index (\S+) of table/.exec(head);
	const trx = /trx id (\d+)/.exec(head)?.[1];
	const { mode, desc } = innodbMode(head);
	let j = i + 1;
	const rec: string[] = [];
	let key: string | undefined;
	while (j < lines.length && !/^\*\*\*|^(RECORD|TABLE) LOCK/.test(lines[j])) {
		if (/^Record lock, heap no/.test(lines[j])) {
			if (rec.length && key === undefined) key = recordKey(rec, idx?.[1] ?? '');
			rec.length = 0;
		} else rec.push(lines[j]);
		if (/^-{4,}$/.test(lines[j].trim())) break;
		j++;
	}
	if (key === undefined && rec.length) key = recordKey(rec, idx?.[1] ?? '');
	const lock: Lock = {
		kind: /^TABLE LOCK/.test(head) ? 'table' : 'record',
		table: tbl ? `${tbl[1]}.${tbl[2]}` : undefined,
		index: idx?.[1],
		mode,
		desc,
		key,
		waiting: / waiting\s*$/.test(head),
		raw: head.trim()
	};
	return { lock, trx, next: j };
}

/** SHOW ENGINE INNODB STATUS 의 LATEST DETECTED DEADLOCK */
export function parseInnodbDeadlock(text: string): Deadlock | undefined {
	const start = text.indexOf('LATEST DETECTED DEADLOCK');
	if (start < 0) return;
	const endM = /\n-{6,}\n(TRANSACTIONS|FILE I\/O|LOG|BUFFER POOL)/.exec(text.slice(start));
	const body = text.slice(start, endM ? start + endM.index : undefined);
	const lines = body.split(/\r?\n/);
	const engine: Engine = /MariaDB thread id/.test(body) ? 'MariaDB' : 'MySQL';
	const time = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/m.exec(body)?.[1];
	const txs: Tx[] = [];
	const byTrx = new Map<string, Tx>();
	let tx: Tx | undefined;
	let section: 'holds' | 'waits' | 'conflict' | undefined;
	const pendingConflicts: (Lock & { owner?: string })[] = [];
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		let m: RegExpExecArray | null;
		if ((m = /^\*\*\* \((\d+)\) TRANSACTION:/.exec(l))) {
			tx = { id: `(${m[1]})`, holds: [], waits: [] };
			txs.push(tx);
			section = undefined;
			continue;
		}
		if (!tx) continue;
		if ((m = /^TRANSACTION (\d+), ACTIVE (\d+ sec)\s*(.*)$/.exec(l))) {
			tx.trx = m[1];
			tx.active = m[2];
			tx.state = m[3] || undefined;
			byTrx.set(m[1], tx);
			continue;
		}
		if ((m = /(\d+) row lock\(s\)(?:, undo log entries (\d+))?/.exec(l)) && !section) {
			tx.rows = +m[1];
			if (m[2]) tx.undo = +m[2];
			continue;
		}
		if ((m = /^(?:MySQL|MariaDB) thread id (\d+)/.exec(l))) {
			tx.thread = m[1];
			// 다음 줄부터 빈 줄·*** 전까지가 SQL
			const sql: string[] = [];
			let j = i + 1;
			while (j < lines.length && lines[j].trim() && !/^\*\*\*/.test(lines[j])) sql.push(lines[j++]);
			tx.sql = sql.join('\n').trim() || undefined;
			i = j - 1;
			continue;
		}
		if (/^\*\*\* (\(\d+\) )?HOLDS THE LOCK/.test(l)) section = 'holds';
		else if (/^\*\*\* (\(\d+\) )?WAITING FOR THIS LOCK/.test(l)) section = 'waits';
		else if (/^\*\*\* CONFLICTING WITH/.test(l)) section = 'conflict';
		else if (/^(RECORD|TABLE) LOCKS? /.test(l) && section) {
			const { lock, trx, next } = parseInnodbLock(lines, i);
			if (section === 'holds') tx.holds.push(lock);
			else if (section === 'waits') tx.waits.push(lock);
			else {
				// MariaDB: 상대가 잡은 락. trx id 로 주인을 찾는다 (아직 안 나왔으면 나중에)
				pendingConflicts.push({ ...lock, owner: trx });
			}
			i = next - 1;
		}
	}
	for (const c of pendingConflicts) {
		const owner = c.owner ? byTrx.get(c.owner) : undefined;
		const { owner: _o, ...lock } = c;
		if (owner && !owner.holds.some((h) => h.raw === lock.raw)) owner.holds.push({ ...lock, waiting: false });
	}
	const victim = /WE ROLL BACK TRANSACTION \((\d+)\)/.exec(body)?.[1];
	if (!txs.length) return;
	return { engine, time, txs, victim: victim ? `(${victim})` : undefined, pattern: classify(txs, engine) };
}

/** PostgreSQL 로그·예외의 deadlock detected */
export function parsePgDeadlocks(text: string): Deadlock[] {
	const out: Deadlock[] = [];
	const lines = text.split(/\r?\n/);
	// pid → 대기 중 CONTEXT (still waiting·detected deadlock 줄 다음)
	const ctx = new Map<string, string>();
	const stmt = new Map<string, string>();
	const prefixPid = (l: string) => /\[(\d+)\]/.exec(l)?.[1];
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		const w = /process (\d+) (still waiting|detected deadlock while waiting) for (\w+) on (.+?) after/.exec(l);
		if (w) {
			for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
				const c = /(?:CONTEXT|Where):\s+(.*)$/.exec(lines[j]);
				if (c) ctx.set(w[1], c[1]);
				const s = /STATEMENT:\s+(.*)$/.exec(lines[j]);
				if (s) stmt.set(w[1], s[1]);
			}
		}
	}
	for (let i = 0; i < lines.length; i++) {
		if (!/(ERROR|오류):\s+deadlock detected|교착 상태/.test(lines[i])) continue;
		// 서버 로그면 줄 머리의 [pid], 앱 예외(PSQLException)면 Detail 의 첫 Process 가 오류를 받은 쪽
		let reporter = prefixPid(lines[i]);
		if (!reporter) reporter = /Process (\d+) waits for/.exec(lines.slice(i + 1, i + 6).join('\n'))?.[1];
		const time = /^(\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d+)?(?: \w+)?)/.exec(lines[i])?.[1];
		const txs = new Map<string, Tx>();
		const get = (pid: string) => {
			let t = txs.get(pid);
			if (!t) txs.set(pid, (t = { id: `process ${pid}`, holds: [], waits: [] }));
			return t;
		};
		let context: string | undefined;
		for (let j = i + 1; j < Math.min(lines.length, i + 40); j++) {
			const l = lines[j];
			if (/(ERROR|FATAL|LOG):\s/.test(l) && !/(DETAIL|HINT|CONTEXT|STATEMENT|Detail|Hint|Where):/.test(l)) break;
			let m: RegExpExecArray | null;
			if ((m = /Process (\d+) waits for (\w+) on (.+?); blocked by process (\d+)\./.exec(l))) {
				const on = m[3];
				const t = get(m[1]);
				const what = /^transaction (\d+)$/.exec(on);
				const rel = /^relation (\d+) of database (\d+)$/.exec(on);
				t.waits.push({ kind: what ? 'transaction' : rel ? 'relation' : /^tuple/.test(on) ? 'tuple' : 'other', mode: m[2], desc: pgModeDesc(m[2], on), key: on, waiting: true, raw: l.trim() });
				// 막고 있는 쪽은 그 트랜잭션의 주인
				if (what) get(m[4]).holds.push({ kind: 'transaction', mode: 'ExclusiveLock', desc: `트랜잭션 ${what[1]} (이 프로세스가 고친 행들은 커밋·롤백 전까지 잠김)`, key: on, raw: '' });
				else get(m[4]);
			} else if ((m = /Process (\d+): (.*)$/.exec(l))) get(m[1]).sql = m[2].trim();
			else if ((m = /(?:CONTEXT|Where):\s+(.*)$/.exec(l))) context = m[1];
			else if ((m = /STATEMENT:\s+(.*)$/.exec(l)) && reporter && !get(reporter).sql) get(reporter).sql = m[1];
		}
		if (reporter && context) ctx.set(reporter, context);
		for (const [pid, t] of txs) {
			t.context = ctx.get(pid);
			if (!t.sql && stmt.has(pid)) t.sql = stmt.get(pid);
			const tup = /tuple \((\d+,\d+)\) in relation "([^"]+)"/.exec(t.context ?? '');
			if (tup) for (const w of t.waits) {
				w.table = tup[2];
				w.desc += ` — ${tup[2]} 의 행 ctid (${tup[1]}) 를 ${/updating|locking|deleting/.exec(t.context!)?.[0] === 'deleting' ? '지우려다' : '고치려다'} 기다림`;
			}
		}
		const list = [...txs.values()];
		if (list.length) out.push({ engine: 'PostgreSQL', time, txs: list, victim: reporter ? `process ${reporter}` : undefined, pattern: classify(list, 'PostgreSQL') });
	}
	return out;
}

function pgModeDesc(mode: string, on: string): string {
	if (/^transaction/.test(on) && mode === 'ShareLock') return '다른 트랜잭션이 끝나기를 기다림 (그 트랜잭션이 고친 행을 고치려 함)';
	if (/^tuple/.test(on)) return '같은 행을 먼저 기다리는 줄에 섬';
	const d: Record<string, string> = {
		AccessShareLock: 'SELECT 가 잡는 가장 약한 테이블 락',
		RowShareLock: 'SELECT … FOR UPDATE/SHARE 의 테이블 락',
		RowExclusiveLock: 'INSERT·UPDATE·DELETE 의 테이블 락',
		ShareUpdateExclusiveLock: 'VACUUM·ANALYZE·CREATE INDEX CONCURRENTLY',
		ShareLock: 'CREATE INDEX (CONCURRENTLY 아님)',
		ShareRowExclusiveLock: '트리거·일부 ALTER',
		ExclusiveLock: 'REFRESH MATERIALIZED VIEW CONCURRENTLY 등',
		AccessExclusiveLock: 'ALTER TABLE·DROP·TRUNCATE·LOCK TABLE: 모든 접근을 막음'
	};
	return d[mode] ?? mode;
}

function classify(txs: Tx[], engine: Engine): Pattern {
	const all = txs.flatMap((t) => [...t.holds, ...t.waits]);
	const waits = txs.flatMap((t) => t.waits);
	const holds = txs.flatMap((t) => t.holds);
	const same = 'A 가 1 → 2 순서로, B 가 2 → 1 순서로 잠그면 서로 상대가 가진 것을 기다립니다.';
	if (waits.some((w) => /INSERT_INTENTION/.test(w.mode)) && holds.some((h) => /GAP|^X$|^S$/.test(h.mode) && !/REC_NOT_GAP/.test(h.mode)))
		return {
			id: 'gap-insert',
			title: '갭 락 + INSERT',
			explain: '두 트랜잭션이 같은 빈 범위를 갭 락(또는 next-key 락)으로 잡은 뒤 둘 다 그 틈에 INSERT 하려 합니다. 갭 락끼리는 서로 막지 않지만 삽입 의도 락은 남의 갭 락에 막혀 서로 기다립니다. "없으면 만들기"(SELECT … FOR UPDATE 로 확인 후 INSERT)에서 흔합니다.',
			fixes: ['유니크 키를 두고 바로 INSERT 한 뒤 중복 키 오류를 잡아 처리 (또는 INSERT … ON DUPLICATE KEY UPDATE)', '없는 키를 SELECT … FOR UPDATE 로 잠그지 않기', '격리 수준 READ COMMITTED 에서는 이런 갭 락이 대부분 없어짐 (유니크 검사·FK 는 남음)', '데드락은 트랜잭션 재시도로 받아 주기 (Spring @Retryable, 짧은 재시도)']
		};
	const idx = new Set(all.filter((l) => l.kind === 'record').map((l) => l.index));
	if (idx.size >= 2 && idx.has('PRIMARY') && txs.some((t) => t.holds.some((h) => h.index && h.index !== 'PRIMARY') || t.waits.some((w) => w.index && w.index !== 'PRIMARY')))
		return {
			id: 'index-path',
			title: '보조 인덱스 ↔ PK 순서',
			explain: `한쪽은 보조 인덱스(${[...idx].filter((i) => i !== 'PRIMARY').join(', ')})로 찾아 갱신해 인덱스 → PK 순서로 잠그고, 다른 쪽은 PK 로 바로 갱신해 PK 를 먼저 잠근 뒤 인덱스 레코드를 기다립니다. 같은 행들인데 잠그는 길이 달라서 순서가 엇갈립니다.`,
			fixes: ['조건으로 대상 PK 를 먼저 읽고(락 없이) PK 오름차순으로 갱신', '한 트랜잭션에서 여러 행을 고칠 때 모든 코드 경로에서 같은 순서 지키기', '보조 인덱스 범위 갱신(WHERE user_id = ?)은 next-key 락으로 넓게 잠그므로 범위를 줄이기']
		};
	if (holds.some((h) => /^S/.test(h.mode) || h.mode === 'ShareLock') && waits.some((w) => /^X/.test(w.mode)) && engine !== 'PostgreSQL')
		return {
			id: 'share-upgrade',
			title: '공유 락 → 배타 락 승격',
			explain: '두 트랜잭션이 같은 행에 공유(S) 락을 잡은 뒤 둘 다 배타(X) 로 바꾸려 합니다. 상대의 S 락 때문에 둘 다 못 바꿉니다. SELECT … LOCK IN SHARE MODE(FOR SHARE) 뒤 UPDATE, FK 가 있는 자식 INSERT(부모 행 S 락) 뒤 부모 UPDATE, 중복 키 검사에서 생깁니다.',
			fixes: ['고칠 행이면 처음부터 SELECT … FOR UPDATE 로 배타 락', '자식 INSERT 와 부모 UPDATE 순서를 바꾸거나 부모를 먼저 FOR UPDATE']
		};
	const rows = waits.filter((w) => w.kind === 'record' || w.kind === 'transaction');
	if (rows.length >= 2)
		return {
			id: 'order',
			title: '같은 행들을 반대 순서로 갱신',
			explain: `${same} ${txs.map((t) => `${t.id} 는 ${t.holds.map(lockLabel).join(', ') || '?'} 를 잡고 ${t.waits.map(lockLabel).join(', ') || '?'} 를 기다림`).join('; ')}.`,
			fixes: ['여러 행을 고칠 때 항상 같은 순서(예: PK 오름차순)로', '이체처럼 두 행을 고치면 작은 id 부터 SELECT … FOR UPDATE 로 먼저 잠그기', '트랜잭션을 짧게: 락을 잡은 채 외부 호출·sleep 하지 않기', '데드락은 정상 동작의 일부로 보고 재시도 (MySQL 오류 1213, PostgreSQL 40P01)']
		};
	return { id: 'unknown', title: '모양을 정하지 못함', explain: '각 트랜잭션이 잡은 락과 기다린 락을 아래에서 확인하세요.', fixes: ['락 순서를 맞추고 트랜잭션을 짧게', '데드락은 재시도로 받아 주기'] };
}

export function lockLabel(l: Lock): string {
	if (l.kind === 'transaction') return l.key ?? '트랜잭션';
	const where = [l.table, l.index && l.index !== 'PRIMARY' ? `인덱스 ${l.index}` : l.index === 'PRIMARY' ? 'PK' : ''].filter(Boolean).join(' ');
	return `${where}${l.key ? ` (${l.key})` : ''}`;
}

// ── \G 세로 출력·psql/mysql 표 ──

export function parseVertical(text: string): Record<string, string>[][] {
	// 결과 묶음마다 1. row 부터 다시 시작
	const sets: Record<string, string>[][] = [];
	let cur: Record<string, string> | undefined;
	for (const l of text.split(/\r?\n/)) {
		const h = /^\*+ (\d+)\. row \*+$/.exec(l.trim());
		if (h) {
			// 1. row 를 빼고 붙여도 (중간 행부터) 묶음 하나로 받는다
			if (h[1] === '1' || !sets.length) sets.push([]);
			sets[sets.length - 1].push((cur = {}));
			continue;
		}
		const m = /^\s*([A-Za-z_]\w*):\s?(.*)$/.exec(l);
		if (cur && m) cur[m[1].toLowerCase()] = m[2];
	}
	return sets;
}

export function parseTables(text: string): Record<string, string>[][] {
	const out: Record<string, string>[][] = [];
	const lines = text.split(/\r?\n/);
	for (let i = 0; i < lines.length - 1; i++) {
		const sep = lines[i + 1];
		// psql: " a | b \n---+---"  mysql: "+---+---+\n| a | b |\n+---+"
		const psql = /^-+(\+-+)+$/.test(sep.trim()) || /^-{3,}$/.test(sep.trim());
		const my = /^\+(-+\+)+$/.test(lines[i].trim()) && /^\|/.test(lines[i + 1].trim());
		if (!psql && !my) continue;
		const headLine = my ? lines[i + 1] : lines[i];
		// mysql 표만 양끝에 | 가 있다 (psql 은 끝 칸이 비면 줄이 '| ' 로 끝남)
		const cells = (l: string) => (my ? l.trim().replace(/^\|/, '').replace(/\|$/, '') : l).split('|').map((c) => c.trim());
		const head = cells(headLine).map((h) => h.toLowerCase());
		if (head.length < 2) continue;
		const rows: Record<string, string>[] = [];
		let j = my ? i + 3 : i + 2;
		for (; j < lines.length; j++) {
			const l = lines[j];
			if (!l.trim() || /^\(\d+ rows?\)/.test(l.trim()) || /^\d+ rows? in set/.test(l.trim())) break;
			if (/^\+(-+\+)+$/.test(l.trim())) continue;
			const c = cells(l);
			if (c.length !== head.length) continue;
			rows.push(Object.fromEntries(head.map((h, k) => [h, c[k]])));
		}
		if (rows.length) out.push(rows);
		i = j;
	}
	return out;
}

const NULLISH = (v?: string) => v === undefined || v === 'NULL' || v === '' || v === '{}';

function fromRows(sets: Record<string, string>[][], r: LockReport) {
	for (const rows of sets) {
		const cols = Object.keys(rows[0] ?? {});
		// sys.innodb_lock_waits
		if (cols.includes('waiting_pid') && cols.includes('blocking_pid')) {
			r.kinds.push('sys.innodb_lock_waits');
			r.engine ??= 'MySQL';
			for (const w of rows)
				r.waits.push({
					waiting: { id: `연결 ${w.waiting_pid} (trx ${w.waiting_trx_id})`, sql: w.waiting_query, age: w.wait_age },
					blocking: { id: `연결 ${w.blocking_pid} (trx ${w.blocking_trx_id})`, sql: NULLISH(w.blocking_query) ? undefined : w.blocking_query, idle: NULLISH(w.blocking_query), age: w.blocking_trx_age, kill: w.sql_kill_blocking_connection },
					table: w.locked_table,
					lock: { kind: 'record', table: w.locked_table?.replace(/`/g, ''), index: w.locked_index, mode: w.waiting_lock_mode, desc: dataLockMode(w.waiting_lock_mode ?? '', w.locked_type), raw: '' }
				});
			continue;
		}
		// performance_schema.data_locks
		if (cols.includes('lock_mode') && cols.includes('lock_status') && cols.includes('engine_transaction_id')) {
			r.kinds.push('performance_schema.data_locks');
			r.engine ??= 'MySQL';
			for (const l of rows) {
				const lock: Lock = { kind: l.lock_type === 'TABLE' ? 'table' : 'record', table: `${l.object_schema}.${l.object_name}`, index: NULLISH(l.index_name) ? undefined : l.index_name, mode: l.lock_mode, desc: dataLockMode(l.lock_mode ?? '', l.lock_type), key: NULLISH(l.lock_data) ? undefined : l.lock_data, waiting: l.lock_status === 'WAITING', raw: '' };
				r.heldLocks.push({ owner: `trx ${l.engine_transaction_id} (thread ${l.thread_id})`, lock });
			}
			continue;
		}
		// pg_stat_activity + pg_blocking_pids
		if (cols.includes('pid') && (cols.includes('blocked_by') || cols.includes('pg_blocking_pids'))) {
			r.kinds.push('pg_stat_activity');
			r.engine ??= 'PostgreSQL';
			const byPid = new Map(rows.map((x) => [x.pid, x]));
			for (const x of rows) {
				const bl = (x.blocked_by ?? x.pg_blocking_pids ?? '').replace(/[{}]/g, '').split(',').filter(Boolean);
				for (const b of bl) {
					const y = byPid.get(b);
					r.waits.push({
						waiting: { id: `pid ${x.pid}`, sql: x.query, age: x.xact_age ?? x.wait_age ?? x.duration, state: [x.state, x.wait_event_type, x.wait_event].filter(Boolean).join(' · ') },
						blocking: { id: `pid ${b}`, sql: y?.query, state: y ? [y.state, y.wait_event_type, y.wait_event].filter(Boolean).join(' · ') : undefined, idle: !!y && /idle in transaction/.test(y.state ?? ''), age: y?.xact_age, kill: `SELECT pg_terminate_backend(${b});` }
					});
				}
			}
			continue;
		}
		// pg_locks
		if (cols.includes('locktype') && cols.includes('granted') && cols.includes('pid')) {
			r.kinds.push('pg_locks');
			r.engine ??= 'PostgreSQL';
			for (const l of rows) {
				const on = l.locktype === 'transactionid' ? `transaction ${l.transactionid}` : l.locktype === 'relation' ? l.relation : l.locktype === 'tuple' ? `tuple of ${l.relation}` : l.locktype === 'virtualxid' ? `virtualxid ${l.virtualxid}` : l.locktype;
				r.heldLocks.push({ owner: `pid ${l.pid}`, lock: { kind: l.locktype === 'relation' ? 'relation' : l.locktype === 'transactionid' ? 'transaction' : l.locktype === 'tuple' ? 'tuple' : 'other', table: l.relation || undefined, mode: l.mode, desc: pgModeDesc(l.mode, on ?? ''), key: on, waiting: l.granted === 'f' || l.granted === 'false', raw: '' } });
			}
		}
	}
}

// ── 전체 ──

export function analyze(text: string): LockReport {
	const r: LockReport = { kinds: [], deadlocks: [], waits: [], heldLocks: [], findings: [] };
	const dl = parseInnodbDeadlock(text);
	if (dl) {
		r.kinds.push('INNODB STATUS');
		r.engine = dl.engine;
		r.deadlocks.push(dl);
	} else if (/LATEST DETECTED DEADLOCK/.test(text) === false && /^-{3,}\nTRANSACTIONS\n-{3,}/m.test(text)) {
		r.kinds.push('INNODB STATUS');
		r.findings.push({ level: 'info', msg: 'INNODB STATUS 에 LATEST DETECTED DEADLOCK 이 없습니다: 서버가 켜진 뒤 데드락이 없었습니다 (innodb_print_all_deadlocks=ON 이면 모든 데드락이 에러 로그에 남습니다).' });
	}
	const pg = parsePgDeadlocks(text);
	if (pg.length) {
		r.kinds.push('PostgreSQL 로그');
		r.engine = 'PostgreSQL';
		r.deadlocks.push(...pg);
	}
	fromRows(parseVertical(text), r);
	fromRows(parseTables(text), r);
	// PostgreSQL still waiting 만 있는 경우
	if (!pg.length) {
		for (const m of text.matchAll(/process (\d+) still waiting for (\w+) on (.+?) after ([\d.]+ ms)[^\n]*\n[^\n]*Process holding the lock: ([\d, ]+)\./g)) {
			r.engine ??= 'PostgreSQL';
			if (!r.kinds.includes('PostgreSQL 로그')) r.kinds.push('PostgreSQL 로그');
			r.waits.push({ waiting: { id: `process ${m[1]}`, age: m[4] }, blocking: { id: `process ${m[5].trim()}` }, lock: { kind: 'transaction', mode: m[2], desc: pgModeDesc(m[2], m[3]), key: m[3], raw: '' } });
		}
	}

	// 앱 예외 메시지
	if (/Deadlock found when trying to get lock/i.test(text)) {
		if (!r.deadlocks.length) r.findings.push({ level: 'error', msg: 'MySQL 데드락(오류 1213, SQLState 40001): DB 가 트랜잭션 하나를 롤백했습니다. 어떤 락이 엇갈렸는지는 앱 로그에 없으니 DB 에서 SHOW ENGINE INNODB STATUS 를 바로 실행해 LATEST DETECTED DEADLOCK 을 붙여 넣으세요.' });
		r.kinds.push('앱 예외');
	}
	if (/Lock wait timeout exceeded/i.test(text)) {
		r.kinds.push('앱 예외');
		r.findings.push({ level: 'error', msg: 'MySQL 락 대기 시간 초과(오류 1205): 데드락이 아니라 누군가 락을 오래(innodb_lock_wait_timeout, 기본 50초) 잡고 있었습니다. 기본 설정에서는 이 문장만 롤백되고 트랜잭션은 남습니다. 대기 중에 sys.innodb_lock_waits 를 조회하면 누가 막는지 보입니다.' });
	}
	if (/canceling statement due to lock timeout/i.test(text)) {
		r.kinds.push('앱 예외');
		r.findings.push({ level: 'error', msg: 'PostgreSQL lock_timeout 초과: 락을 기다리다 문장이 취소됐습니다. 대기 중에 pg_stat_activity 와 pg_blocking_pids() 로 막는 쪽을 찾으세요.' });
	}
	if (/DeadlockLoserDataAccessException|CannotAcquireLockException|PessimisticLockingFailureException/.test(text)) {
		r.kinds.push('앱 예외');
		if (!r.deadlocks.length && !r.findings.length) r.findings.push({ level: 'error', msg: 'Spring 이 DB 락 충돌을 예외로 바꾼 것입니다 (CannotAcquireLockException: 데드락·락 대기 시간 초과). 원인 메시지(Caused by)와 DB 쪽 기록을 함께 보세요.' });
	}
	if (/40P01|deadlock detected/i.test(text) && !pg.length && !r.kinds.includes('PostgreSQL 로그')) {
		r.kinds.push('앱 예외');
		r.findings.push({ level: 'error', msg: 'PostgreSQL 데드락(40P01). 자세한 내용은 서버 로그의 "deadlock detected" 다음 DETAIL 줄에 있습니다 (어느 프로세스가 어떤 트랜잭션을 기다렸는지).' });
	}

	for (const d of r.deadlocks) {
		r.findings.push({ level: 'error', msg: `${d.engine} 데드락${d.time ? ` (${d.time})` : ''}: 트랜잭션 ${d.txs.length}개 — ${d.pattern.title}. ${d.victim ? `${d.victim} 이 롤백됨.` : ''}` });
		const long = d.txs.filter((t) => t.active && parseInt(t.active) >= 10);
		if (long.length) r.findings.push({ level: 'warning', msg: `${long.map((t) => `${t.id} 은 ${t.active}`).join(', ')} 동안 열려 있던 트랜잭션입니다. 트랜잭션이 길수록 락을 오래 잡아 충돌이 늘어납니다.` });
	}
	for (const w of r.waits) {
		if (w.blocking.idle) r.findings.push({ level: 'warning', msg: `${w.blocking.id} 이 트랜잭션을 연 채 아무것도 하지 않으면서 ${w.waiting.id} 을 막고 있습니다 (커밋·롤백 안 한 트랜잭션). 앱의 긴 트랜잭션·커밋 누락·콘솔에서 열어 둔 세션을 찾으세요.${w.blocking.kill ? ` 급하면: ${w.blocking.kill}` : ''}` });
	}
	if (r.waits.length && !r.findings.some((f) => /막고 있습니다/.test(f.msg))) r.findings.push({ level: 'info', msg: `락 대기 ${r.waits.length}건: ${r.waits.map((w) => `${w.waiting.id} ← ${w.blocking.id}`).join(', ')}` });
	r.kinds = [...new Set(r.kinds)];
	return r;
}

export function looksLikeLocks(text: string): boolean {
	const s = text.slice(0, 200000);
	return /LATEST DETECTED DEADLOCK|deadlock detected|Deadlock found when trying to get lock|Lock wait timeout exceeded|ENGINE_TRANSACTION_ID:|waiting_trx_id|still waiting for \w+Lock/.test(s);
}
