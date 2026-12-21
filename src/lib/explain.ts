/**
 * 실행 계획(EXPLAIN) 읽기: 여러 형식을 하나의 트리로.
 * - PostgreSQL: FORMAT JSON (psql 표 출력의 + 이어짐 포함)·TEXT, ANALYZE·BUFFERS
 * - MySQL: FORMAT=TREE·EXPLAIN ANALYZE (mysql 표 테두리 포함), FORMAT=JSON (v1 query_block·v2 operation/inputs), 표 형식·\G
 * - MariaDB: FORMAT=JSON·ANALYZE FORMAT=JSON, 표 형식
 * - 머리줄 없이 데이터 행만 복사한 표 (IDE 결과 복사, 탭 또는 공백 4칸)
 * 실제 PostgreSQL 16·MySQL 8.4·MariaDB 11.8 출력으로 만든 규칙이다.
 */

export type Dialect = "postgresql" | "mysql" | "mariadb";
export type Format =
  | "pg-json"
  | "pg-text"
  | "mysql-tree"
  | "mysql-json"
  | "mysql-json2"
  | "mariadb-json"
  | "table";

export type PlanNode = {
  op: string;
  /** 테이블·인덱스 등 한 줄 설명 */
  target?: string;
  relation?: string;
  index?: string;
  estRows?: number;
  actRows?: number;
  loops?: number;
  cost?: number;
  /** 한 번 실행에 걸린 시간 ms (마지막 행까지) */
  time?: number;
  /** 이 노드와 자식 전체 ms = time × loops */
  totalMs?: number;
  /** 자식 시간을 뺀 이 노드만의 ms */
  selfMs?: number;
  props: [string, string][];
  children: PlanNode[];
  /** 0 부터, 트리 안 번호 */
  id: number;
  warnings: string[];
  /** 위에 LIMIT 가 있어 일찍 멈출 수 있음 (실제 행이 추정보다 적은 게 정상) */
  limited?: boolean;
};

export type Plan = {
  dialect: Dialect;
  format: Format;
  roots: PlanNode[];
  analyzed: boolean;
  planningMs?: number;
  executionMs?: number;
  totalCost?: number;
  /** 표 형식 EXPLAIN 그대로 */
  table?: { columns: string[]; rows: Record<string, string>[] };
  notes: string[];
};

export class ExplainError extends Error {}

const num = (s: string | number | undefined) => {
  if (s === undefined || s === null || s === "") return undefined;
  const n = typeof s === "number" ? s : parseFloat(String(s).replace(/,/g, ""));
  return Number.isFinite(n) ? n : undefined;
};
const node = (op: string, extra: Partial<PlanNode> = {}): PlanNode => ({
  op,
  props: [],
  children: [],
  id: 0,
  warnings: [],
  ...extra,
});

// ── 입력 정리 ──

/** psql 표 출력("QUERY PLAN", 구분선, 줄 끝 +, (n rows))과 mysql 표 테두리를 벗긴다 */
export function unwrapClientOutput(text: string): string {
  let lines = text.replace(/\r/g, "").split("\n");
  // psql: 머리줄·구분선·(n rows)
  if (lines.some((l) => /^\s*QUERY PLAN\s*$/.test(l))) {
    lines = lines.filter(
      (l) =>
        !/^\s*QUERY PLAN\s*$/.test(l) &&
        !/^-{5,}\+?-*$/.test(l.trim()) &&
        !/^\(\d+ rows?\)$/.test(l.trim()),
    );
    // 앞 공백 한 칸(psql 이 붙임)과 줄 끝 + (이어짐)
    lines = lines.map((l) => l.replace(/^ /, "").replace(/\s*\+$/, ""));
  }
  // mysql 표: | EXPLAIN | 머리, +---+ 테두리, | -> ... |
  if (
    lines.some(
      (l) =>
        /^\|\s*(EXPLAIN|QUERY PLAN)\s*\|?\s*$/.test(l.trimEnd()) ||
        /^\|\s*->/.test(l),
    )
  ) {
    lines = lines
      .filter(
        (l) =>
          !/^\+-+\+?$/.test(l.trim()) && !/^\|\s*EXPLAIN\s*\|?$/.test(l.trim()),
      )
      .map((l) => l.replace(/^\|\s?/, "").replace(/\s*\|\s*$/, ""));
  }
  // mysql \G: "EXPLAIN: -> ..."
  lines = lines.map((l) => l.replace(/^\s*EXPLAIN: (?=->|\{)/, ""));
  return lines
    .join("\n")
    .replace(/^\*+ 1\. row \*+\n(?=\s*(?:->|\{))/, "")
    .trim();
}

// ── PostgreSQL JSON ──

type PgJson = Record<string, unknown> & { Plans?: PgJson[] };

function fromPgJson(p: PgJson): PlanNode {
  const op = String(p["Node Type"]);
  const n = node(op);
  const rel = p["Relation Name"] as string | undefined;
  const alias = p["Alias"] as string | undefined;
  n.relation = rel;
  n.index = p["Index Name"] as string | undefined;
  const join =
    p["Join Type"] && p["Join Type"] !== "Inner" ? `${p["Join Type"]} ` : "";
  const parallel = p["Parallel Aware"] ? "Parallel " : "";
  n.op = `${parallel}${join && /Join|Nested Loop/.test(op) ? join : ""}${op}`;
  if (p["Strategy"] && op === "Aggregate")
    n.op =
      `${p["Strategy"] === "Hashed" ? "Hash" : p["Strategy"] === "Sorted" ? "Group" : ""}${p["Strategy"] === "Plain" ? "" : ""}Aggregate`.replace(
        /^Aggregate$/,
        "Aggregate",
      );
  if (p["Strategy"] === "Hashed" && op === "Aggregate") n.op = "HashAggregate";
  if (p["Strategy"] === "Sorted" && op === "Aggregate") n.op = "GroupAggregate";
  n.target =
    [
      rel ? `on ${rel}${alias && alias !== rel ? ` ${alias}` : ""}` : "",
      n.index ? `using ${n.index}` : "",
      p["CTE Name"] ? `CTE ${p["CTE Name"]}` : "",
      p["Function Name"] ? `${p["Function Name"]}()` : "",
      p["Subplan Name"] ? String(p["Subplan Name"]) : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  n.estRows = num(p["Plan Rows"] as number);
  n.cost = num(p["Total Cost"] as number);
  if (p["Actual Total Time"] !== undefined) {
    n.time = num(p["Actual Total Time"] as number);
    n.actRows = num(p["Actual Rows"] as number);
    n.loops = num(p["Actual Loops"] as number) ?? 1;
  }
  const skip = new Set([
    "Node Type",
    "Plans",
    "Relation Name",
    "Alias",
    "Index Name",
    "Plan Rows",
    "Total Cost",
    "Actual Total Time",
    "Actual Rows",
    "Actual Loops",
    "Parallel Aware",
    "Async Capable",
    "Parent Relationship",
    "Join Type",
    "Plan Width",
    "Startup Cost",
    "Actual Startup Time",
    "Schema",
    "Inner Unique",
    "Strategy",
    "Partial Mode",
    "Scan Direction",
  ]);
  for (const [k, v] of Object.entries(p)) {
    if (
      skip.has(k) ||
      v === null ||
      v === undefined ||
      v === 0 ||
      v === false ||
      (Array.isArray(v) && !v.length)
    )
      continue;
    if (k === "Workers" && Array.isArray(v)) continue;
    n.props.push([
      k,
      Array.isArray(v)
        ? v.join(", ")
        : typeof v === "object"
          ? JSON.stringify(v)
          : String(v),
    ]);
  }
  if (
    p["Parent Relationship"] &&
    ["InitPlan", "SubPlan"].includes(String(p["Parent Relationship"]))
  )
    n.props.unshift(["관계", String(p["Parent Relationship"])]);
  n.children = (p.Plans ?? []).map(fromPgJson);
  return n;
}

function parsePgJson(text: string): Plan {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new ExplainError("JSON 을 읽지 못했습니다: " + (e as Error).message);
  }
  const arr = (Array.isArray(data) ? data : [data]) as Record<
    string,
    unknown
  >[];
  const first = arr[0];
  if (!first || !first.Plan)
    throw new ExplainError('PostgreSQL EXPLAIN JSON 이 아닙니다 ("Plan" 없음)');
  const roots = arr.map((x) => fromPgJson(x.Plan as PgJson));
  return {
    dialect: "postgresql",
    format: "pg-json",
    roots,
    analyzed: roots[0].time !== undefined,
    planningMs: num(first["Planning Time"] as number),
    executionMs: num(first["Execution Time"] as number),
    totalCost: roots[0].cost,
    notes: [],
  };
}

// ── PostgreSQL TEXT ──

const PG_LINE =
  /^(\s*)(?:->\s+)?(.+?)\s+\(cost=([\d.]+)\.\.([\d.]+) rows=(\d+) width=\d+\)(?:\s+\(actual time=([\d.]+)\.\.([\d.]+) rows=([\d.]+) loops=(\d+)\)|\s+\(actual rows=([\d.]+) loops=(\d+)\)|\s+\(never executed\))?\s*$/;
const PG_LINE_NOCOST =
  /^(\s*)(?:->\s+)?(.+?)\s+\(actual time=([\d.]+)\.\.([\d.]+) rows=([\d.]+) loops=(\d+)\)\s*$/;

function parsePgText(text: string): Plan {
  const lines = text.split("\n").filter((l) => l.trim());
  const plan: Plan = {
    dialect: "postgresql",
    format: "pg-text",
    roots: [],
    analyzed: false,
    notes: [],
  };
  const stack: { indent: number; n: PlanNode }[] = [];
  let inPlanning = false;
  let pendingRel: string | undefined;
  for (const raw of lines) {
    let m: RegExpExecArray | null;
    if ((m = /^\s*Planning Time: ([\d.]+) ms/.exec(raw))) {
      plan.planningMs = parseFloat(m[1]);
      continue;
    }
    if ((m = /^\s*Execution Time: ([\d.]+) ms/.exec(raw))) {
      plan.executionMs = parseFloat(m[1]);
      continue;
    }
    if (/^\s*Planning:\s*$/.test(raw)) {
      inPlanning = true;
      continue;
    }
    if (
      /^\s*(JIT|Settings|Query Identifier|Triggers?):/.test(raw) &&
      !/->/.test(raw)
    ) {
      plan.notes.push(raw.trim());
      continue;
    }
    const nm = PG_LINE.exec(raw) ?? PG_LINE_NOCOST.exec(raw);
    if (nm) {
      inPlanning = false;
      const indent =
        raw.search(/\S/) + (raw.trimStart().startsWith("->") ? 0 : 0);
      const label = nm[2].trim();
      const n = node(label);
      // "Seq Scan on orders o", "Index Scan using idx on orders o"
      const tm = /^(.*?)(?: using (\S+))?(?: on (\S+)(?: (\S+))?)?$/.exec(
        label,
      );
      if (tm && (tm[2] || tm[3])) {
        n.op = tm[1];
        n.index = tm[2];
        n.relation = tm[3];
        n.target = [
          tm[3] ? `on ${tm[3]}${tm[4] ? ` ${tm[4]}` : ""}` : "",
          tm[2] ? `using ${tm[2]}` : "",
        ]
          .filter(Boolean)
          .join(" ");
      }
      if (PG_LINE.test(raw)) {
        n.cost = parseFloat(nm[4]);
        n.estRows = parseInt(nm[5]);
        if (nm[7] !== undefined) {
          n.time = parseFloat(nm[7]);
          n.actRows = parseFloat(nm[8]);
          n.loops = parseInt(nm[9]);
          plan.analyzed = true;
        } else if (nm[10] !== undefined) {
          n.actRows = parseFloat(nm[10]);
          n.loops = parseInt(nm[11]);
          plan.analyzed = true;
        } else if (/never executed/.test(raw)) {
          n.actRows = 0;
          n.loops = 0;
          n.time = 0;
          plan.analyzed = true;
        }
      } else {
        n.time = parseFloat(nm[4]);
        n.actRows = parseFloat(nm[5]);
        n.loops = parseInt(nm[6]);
        plan.analyzed = true;
      }
      if (pendingRel) {
        n.props.unshift(["관계", pendingRel]);
        pendingRel = undefined;
      }
      while (stack.length && stack[stack.length - 1].indent >= indent)
        stack.pop();
      if (stack.length) stack[stack.length - 1].n.children.push(n);
      else plan.roots.push(n);
      stack.push({ indent, n });
      continue;
    }
    // 속성 줄: "Filter: (...)", "Rows Removed by Filter: 75000", "Buffers: shared hit=..."
    const pm = /^\s*([A-Z][\w ]*?(?: \d+)?):\s+(.*)$/.exec(raw);
    if (pm && stack.length && !inPlanning) {
      stack[stack.length - 1].n.props.push([pm[1], pm[2].trim()]);
      continue;
    }
    if (/^\s*(SubPlan|InitPlan|CTE) /.test(raw) && stack.length) {
      stack[stack.length - 1].n.props.push(["하위 계획", raw.trim()]);
      pendingRel = /^\s*(SubPlan|InitPlan)/.exec(raw)?.[1];
      continue;
    }
    if (!inPlanning) plan.notes.push(raw.trim());
  }
  if (!plan.roots.length)
    throw new ExplainError(
      "PostgreSQL 실행 계획 줄(cost=... rows=...)을 찾지 못했습니다",
    );
  plan.totalCost = plan.roots[0].cost;
  return plan;
}

// ── MySQL TREE · EXPLAIN ANALYZE ──

const MY_TIME = String.raw`([\d.e+-]+)\.\.([\d.e+-]+)`;
function parseMysqlTree(text: string): Plan {
  const plan: Plan = {
    dialect: "mysql",
    format: "mysql-tree",
    roots: [],
    analyzed: false,
    notes: [],
  };
  const stack: { indent: number; n: PlanNode }[] = [];
  let cur: PlanNode | undefined;
  for (const raw0 of text.split("\n")) {
    const raw = raw0.replace(/\t/g, "    ");
    if (!raw.trim()) continue;
    const m = /^(\s*)-> (.*)$/.exec(raw);
    if (!m) {
      // 긴 조건이 다음 줄로 이어지는 경우
      if (cur) cur.op += " " + raw.trim();
      continue;
    }
    const indent = m[1].length;
    let body = m[2];
    const n = node("");
    const actual = new RegExp(
      String.raw`\s*\(actual time=${MY_TIME} rows=([\d.e+-]+) loops=(\d+)\)`,
    ).exec(body);
    if (actual) {
      n.time = parseFloat(actual[2]);
      n.actRows = parseFloat(actual[3]);
      n.loops = parseInt(actual[4]);
      plan.analyzed = true;
      body = body.replace(actual[0], "");
    } else if (/\(never executed\)/.test(body)) {
      n.time = 0;
      n.actRows = 0;
      n.loops = 0;
      plan.analyzed = true;
      body = body.replace(/\s*\(never executed\)/, "");
    }
    const est =
      /\s*\(cost=([\d.e+-]+)(?:\.\.([\d.e+-]+))? rows=([\d.e+-]+)\)/.exec(body);
    if (est) {
      n.cost = parseFloat(est[2] ?? est[1]);
      n.estRows = parseFloat(est[3]);
      body = body.replace(est[0], "");
    }
    n.op = body.trim();
    const t =
      /^(Table scan|Index scan|Index range scan|Index lookup|Single-row index lookup|Covering index lookup|Covering index scan|Index range scan \(Multi-Range Read\)|Full-text index search|Constant row from|Index skip scan|Covering index range scan) on (\S+)(?: using (\S+))?/.exec(
        n.op,
      );
    if (t) {
      n.relation = t[2];
      n.index = t[3];
    }
    while (stack.length && stack[stack.length - 1].indent >= indent)
      stack.pop();
    if (stack.length) stack[stack.length - 1].n.children.push(n);
    else plan.roots.push(n);
    stack.push({ indent, n });
    cur = n;
  }
  if (!plan.roots.length)
    throw new ExplainError("MySQL 실행 계획(-> ...) 줄을 찾지 못했습니다");
  plan.totalCost = plan.roots[0].cost;
  if (plan.analyzed) plan.executionMs = plan.roots[0].time;
  return plan;
}

// ── MySQL JSON v1 · MariaDB JSON ──

type J = Record<string, unknown>;
const WRAPPERS: [string, string][] = [
  ["ordering_operation", "정렬 (ORDER BY)"],
  ["grouping_operation", "그룹 (GROUP BY)"],
  ["duplicates_removal", "중복 제거 (DISTINCT)"],
  ["windowing", "윈도 함수"],
  ["filesort", "filesort (정렬)"],
  ["temporary_table", "임시 테이블"],
  ["read_sorted_file", "정렬된 파일 읽기"],
  ["buffer_result", "결과 버퍼"],
  ["union_result", "UNION 결과"],
  // MariaDB: 인덱스 없이 버퍼로 조인 (BNL·BNLH). BKA 는 인덱스를 쓰는 배치 조회
  ["block-nl-join", "버퍼 조인"],
];
const ACCESS: Record<string, string> = {
  ALL: "전체 테이블 스캔",
  index: "전체 인덱스 스캔",
  range: "인덱스 범위 스캔",
  ref: "인덱스 조회 (ref)",
  eq_ref: "고유 인덱스 조회 (eq_ref)",
  const: "상수 (const)",
  system: "한 행 (system)",
  ref_or_null: "인덱스 조회 (ref_or_null)",
  index_merge: "인덱스 병합",
  fulltext: "전문 검색",
  unique_subquery: "고유 서브쿼리",
  index_subquery: "인덱스 서브쿼리",
  hash: "해시 조인 (hash)",
};

function fromMyJson(o: J, maria: boolean): PlanNode[] {
  const out: PlanNode[] = [];
  if (o.table) out.push(myTable(o.table as J, maria));
  if (Array.isArray(o.nested_loop)) {
    const tables = (o.nested_loop as J[]).flatMap((x) => fromMyJson(x, maria));
    out.push(
      tables.length === 1
        ? tables[0]
        : node("Nested loop join", { children: tables }),
    );
  }
  for (const [k, label] of WRAPPERS) {
    if (!o[k]) continue;
    const w = o[k] as J;
    const n = node(label);
    for (const f of [
      "using_filesort",
      "using_temporary_table",
      "sort_key",
      "r_used_priority_queue",
      "r_limit",
      "r_sort_mode",
      "r_output_rows",
      "join_type",
      "buffer_type",
      "attached_condition",
    ])
      if (w[f] !== undefined) n.props.push([f, String(w[f])]);
    if (w.r_total_time_ms !== undefined) {
      // MariaDB 의 filesort·임시 테이블 시간은 그 단계 자신의 시간
      n.selfMs = num(w.r_total_time_ms as number);
    }
    if (w.r_loops !== undefined) n.loops = num(w.r_loops as number);
    n.children = fromMyJson(w, maria);
    if (k === "block-nl-join") n.relation = n.children[0]?.relation;
    out.push(n);
  }
  if (o.query_block) {
    const qb = o.query_block as J;
    const inner = fromMyJson(qb, maria);
    if (qb.r_total_time_ms !== undefined && inner.length) {
      const g = node(`SELECT #${qb.select_id ?? ""}`, {
        time: num(qb.r_total_time_ms as number),
        loops: 1,
        children: inner,
      });
      g.totalMs = g.time;
      out.push(g);
    } else out.push(...inner);
  }
  if (Array.isArray(o.query_specifications))
    out.push(
      node("UNION", {
        children: (o.query_specifications as J[]).flatMap((x) =>
          fromMyJson(x, maria),
        ),
      }),
    );
  if (o.union_result) {
    /* WRAPPERS 에서 */
  }
  for (const k of [
    "attached_subqueries",
    "select_list_subqueries",
    "optimized_away_subqueries",
    "subqueries",
  ]) {
    if (!Array.isArray(o[k])) continue;
    for (const s0 of o[k] as J[]) {
      const cache = (s0.subquery_cache ?? s0.expression_cache) as J | undefined;
      const s = cache ?? s0;
      const sub = node(
        `서브쿼리${s0.dependent || cache ? " (상관, 바깥 행마다)" : ""}${s0.cacheable === false ? " · 캐시 안 됨" : ""}`,
      );
      // 캐시가 꺼지면(state: disabled) 캐시의 r_loops 는 꺼지기 전까지만 센다: 실제 실행 수는 안쪽 query_block 의 r_loops
      const runs = ((s.query_block as J | undefined)?.r_loops ??
        cache?.r_loops) as number | undefined;
      if (runs !== undefined) sub.loops = num(runs);
      if (cache?.r_loops !== undefined) {
        sub.props.push(["캐시 적중률", `${cache.r_hit_ratio ?? 0}%`]);
      }
      sub.children = fromMyJson(s, maria);
      out.push(sub);
    }
  }
  return out;
}

function myTable(t: J, maria: boolean): PlanNode {
  const access = String(t.access_type ?? "");
  const n = node(ACCESS[access] ?? access);
  n.relation = t.table_name as string;
  n.index = t.key as string | undefined;
  n.target = `${n.relation}${n.index ? ` · ${n.index}` : ""}`;
  n.props.push(["access_type", access]);
  const rows = maria ? t.rows : t.rows_examined_per_scan;
  n.estRows = num(rows as number);
  if (maria && t.r_rows !== undefined) {
    n.actRows = num(t.r_rows as number);
    n.loops = num(t.r_loops as number);
    const tt =
      (num(t.r_table_time_ms as number) ?? 0) +
      (num(t.r_other_time_ms as number) ?? 0);
    // MariaDB 는 테이블 시간이 모든 반복의 합
    n.totalMs = tt;
    n.selfMs = tt;
  }
  const ci = t.cost_info as J | undefined;
  n.cost = num((ci?.prefix_cost ?? t.cost) as number);
  for (const k of [
    "possible_keys",
    "used_key_parts",
    "key_length",
    "ref",
    "filtered",
    "r_filtered",
    "rows_produced_per_join",
    "attached_condition",
    "index_condition",
    "using_index",
    "using_join_buffer",
    "using_MRR",
    "r_engine_stats",
    "materialized_from_subquery",
  ])
    if (t[k] !== undefined && k !== "materialized_from_subquery")
      n.props.push([
        k,
        Array.isArray(t[k])
          ? (t[k] as unknown[]).join(", ")
          : typeof t[k] === "object"
            ? JSON.stringify(t[k])
            : String(t[k]),
      ]);
  if (t.materialized_from_subquery) {
    const d = node("파생 테이블 (서브쿼리)");
    d.children = fromMyJson(t.materialized_from_subquery as J, maria);
    n.children.push(d);
  }
  return n;
}

function parseMysqlJson(text: string): Plan {
  let data: J;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new ExplainError("JSON 을 읽지 못했습니다: " + (e as Error).message);
  }
  if (data.operation || data.inputs) return parseMysqlJson2(data);
  const qb = data.query_block as J | undefined;
  if (!qb)
    throw new ExplainError(
      'MySQL·MariaDB EXPLAIN JSON 이 아닙니다 ("query_block" 없음)',
    );
  const maria =
    "r_loops" in qb ||
    "cost" in qb ||
    (!("cost_info" in qb) && JSON.stringify(qb).includes('"rows":'));
  const root = node("쿼리");
  root.children = fromMyJson(qb, maria);
  const ci = qb.cost_info as J | undefined;
  root.cost = num((ci?.query_cost ?? qb.cost) as number);
  const analyzed = maria && qb.r_total_time_ms !== undefined;
  if (analyzed) {
    root.time = num(qb.r_total_time_ms as number);
    root.loops = 1;
  }
  return {
    dialect: maria ? "mariadb" : "mysql",
    format: maria ? "mariadb-json" : "mysql-json",
    roots: [root],
    analyzed,
    executionMs: analyzed ? root.time : undefined,
    totalCost: root.cost,
    notes: [],
  };
}

/** explain_json_format_version=2: 트리 형식과 같은 노드 + inputs */
function parseMysqlJson2(data: J): Plan {
  const conv = (o: J): PlanNode => {
    const n = node(String(o.operation ?? o.access_type ?? "?"));
    n.relation = (o.table_name ?? o.alias) as string | undefined;
    n.index = o.index_name as string | undefined;
    n.estRows = num(o.estimated_rows as number);
    n.cost = num(o.estimated_total_cost as number);
    if (o.actual_last_row_ms !== undefined) {
      n.time = num(o.actual_last_row_ms as number);
      n.actRows = num(o.actual_rows as number);
      n.loops = num(o.actual_loops as number);
    }
    for (const k of [
      "access_type",
      "condition",
      "ranges",
      "lookup_condition",
      "join_algorithm",
      "sort_fields",
      "covering",
      "per_chunk_limit",
      "limit",
    ])
      if (o[k] !== undefined)
        n.props.push([
          k,
          Array.isArray(o[k]) ? (o[k] as unknown[]).join(", ") : String(o[k]),
        ]);
    n.children = ((o.inputs as J[]) ?? []).map(conv);
    // 서브쿼리: inputs_from_select_list·inputs_from_where 등
    for (const [k, v] of Object.entries(o))
      if (k.startsWith("inputs_from") && Array.isArray(v))
        for (const sq of v as J[]) {
          const wrap = node(
            `서브쿼리 #${sq.select_id ?? ""} (${String(sq.subquery_location ?? k.replace("inputs_from_", ""))}${sq.dependent ? ", 상관, 바깥 행마다" : ""})`,
          );
          wrap.children = [conv(sq)];
          n.children.push(wrap);
        }
    return n;
  };
  const root = conv(data);
  return {
    dialect: "mysql",
    format: "mysql-json2",
    roots: [root],
    analyzed: root.time !== undefined,
    executionMs: root.time,
    totalCost: root.cost,
    notes: data.query ? [] : [],
  };
}

// ── 표 형식 EXPLAIN (MySQL·MariaDB) ──

const TABLE_COLS = [
  "id",
  "select_type",
  "table",
  "partitions",
  "type",
  "possible_keys",
  "key",
  "key_len",
  "ref",
  "rows",
  "r_rows",
  "filtered",
  "r_filtered",
  "Extra",
];

const SELECT_TYPE =
  /^(SIMPLE|PRIMARY|UNION RESULT|(DEPENDENT |UNCACHEABLE )?(SUBQUERY|UNION)|(LATERAL )?DERIVED|MATERIALIZED)$/i;
const accessBase = (t: string | undefined) => (t ?? "").split("|")[0];

/** 머리줄 없이 데이터 행만 복사한 표(IDE 결과 복사): 탭 또는 탭이 바뀐 공백 4칸으로 나눈다 */
function headerlessRows(
  text: string,
): { columns: string[]; cells: string[][] } | undefined {
  const lines = text.split("\n").filter((l) => l.trim());
  if (!lines.length || /select_type/.test(lines[0])) return undefined;
  const tab = /\t/.test(text);
  const cells = lines.map((l) => {
    if (tab) return l.split("\t").map((c) => c.trim());
    const s = l.replace(/^\s+/, "");
    const by4 = s.split(/ {4}/).map((c) => c.trim());
    return by4.length >= 9 ? by4 : s.split(/\s{2,}/).map((c) => c.trim());
  });
  if (
    !cells.every(
      (c) =>
        c.length >= 9 && /^(\d+|NULL)$/i.test(c[0]) && SELECT_TYPE.test(c[1]),
    )
  )
    return undefined;
  const partitions =
    cells.every((c) => Object.hasOwn(ACCESS, accessBase(c[4]))) &&
    !cells.every((c) => Object.hasOwn(ACCESS, accessBase(c[3])));
  if (
    !partitions &&
    !cells.every((c) => Object.hasOwn(ACCESS, accessBase(c[3])))
  )
    return undefined;
  const width = Math.max(...cells.map((c) => c.length));
  const base = [
    "id",
    "select_type",
    "table",
    ...(partitions ? ["partitions"] : []),
    "type",
    "possible_keys",
    "key",
    "key_len",
    "ref",
    "rows",
  ];
  const tail: Record<number, string[]> = partitions
    ? { 12: ["filtered", "Extra"], 11: ["Extra"] }
    : {
        10: ["Extra"],
        11: ["filtered", "Extra"],
        13: ["r_rows", "filtered", "r_filtered", "Extra"],
      };
  const rest = tail[width];
  if (!rest) return undefined;
  const columns = [...base, ...rest];
  return {
    columns,
    cells: cells.map((c) => columns.map((_, i) => c[i] ?? "")),
  };
}

function parseTable(text: string): Plan {
  const lines = text
    .split("\n")
    .filter((l) => l.trim() && !/^\+[-+]+\+$/.test(l.trim()));
  let rows: Record<string, string>[] = [];
  let columns: string[] = [];
  const bare = headerlessRows(text);
  if (bare) {
    columns = bare.columns;
    rows = bare.cells.map((c) =>
      Object.fromEntries(c.map((v, i) => [columns[i], v])),
    );
  } else if (/^\*+ \d+\. row \*+/m.test(text)) {
    // \G 세로
    let cur: Record<string, string> | null = null;
    for (const l of text.split("\n")) {
      if (/^\*+ \d+\. row/.test(l)) {
        cur = {};
        rows.push(cur);
        continue;
      }
      const m = /^\s*(\w+): ?(.*)$/.exec(l);
      if (m && cur) cur[m[1]] = m[2].trim();
    }
    columns = Object.keys(rows[0] ?? {});
  } else {
    const split = (l: string) =>
      (l.trim().startsWith("|")
        ? l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|")
        : l.split(/\t/)
      ).map((c) => c.trim());
    columns = split(lines[0]);
    rows = lines
      .slice(1)
      .map((l) => Object.fromEntries(split(l).map((v, i) => [columns[i], v])));
  }
  if (!columns.includes("select_type") || !columns.includes("type"))
    throw new ExplainError(
      "EXPLAIN 표의 머리줄(id, select_type, table, type ...)을 찾지 못했습니다",
    );
  const maria =
    !columns.includes("partitions") && !columns.includes("filtered");
  const roots = rows.map((r) => {
    // MariaDB rowid filter: type "ref|filter", key "idx|filter_idx", rows "1 (0%)"
    const op =
      ACCESS[r.type] ??
      (r.type?.includes("|") && ACCESS[accessBase(r.type)]
        ? `${ACCESS[accessBase(r.type)]} + rowid filter`
        : r.type);
    const n = node(op, {
      relation: r.table,
      index: r.key && r.key !== "NULL" ? r.key : undefined,
      estRows: num(r.rows),
      actRows: r.r_rows ? num(r.r_rows) : undefined,
    });
    n.target = `${r.table}${n.index ? ` · ${n.index}` : ""}`;
    for (const c of columns)
      if (!["table", "rows", "r_rows"].includes(c) && r[c] && r[c] !== "NULL")
        n.props.push([c, r[c]]);
    const sel = /\(([\d.]+)%\)/.exec(r.rows ?? "")?.[1];
    if (sel) n.props.push(["rowid filter 선택도", `${sel}%`]);
    return n;
  });
  return {
    dialect: maria ? "mariadb" : "mysql",
    format: "table",
    roots,
    analyzed: false,
    table: {
      columns: columns.filter((c) => TABLE_COLS.includes(c) || true),
      rows,
    },
    notes: [],
  };
}

// ── 진입점 ──

export function parseExplain(input: string): Plan {
  const text = unwrapClientOutput(input);
  if (!text) throw new ExplainError("실행 계획을 붙여 넣으세요");
  let plan: Plan;
  if (/^[[{]/.test(text)) {
    if (/"Plan"\s*:/.test(text)) plan = parsePgJson(text);
    else plan = parseMysqlJson(text);
  } else if (
    /^\s*->/m.test(text) &&
    !/\(cost=[\d.]+\.\.[\d.]+ rows=\d+ width=/.test(text)
  )
    plan = parseMysqlTree(text);
  else if (
    /\(cost=[\d.]+\.\.[\d.]+ rows=\d+ width=\d+\)|\(actual time=[\d.]+\.\.[\d.]+ rows=[\d.]+ loops=\d+\)/.test(
      text,
    )
  )
    plan = parsePgText(text);
  else if (/select_type/.test(text) || headerlessRows(text))
    plan = parseTable(text);
  else
    throw new ExplainError(
      "형식을 알아보지 못했습니다. PostgreSQL EXPLAIN (텍스트·JSON), MySQL EXPLAIN (FORMAT=TREE·JSON·표, EXPLAIN ANALYZE), MariaDB (FORMAT=JSON·ANALYZE) 를 넣으세요.",
    );
  finish(plan);
  return plan;
}

/** 번호·총 시간·자기 시간을 채운다 */
function finish(plan: Plan) {
  let id = 0;
  // PostgreSQL 병렬: Gather 아래 노드의 loops 는 작업자 수 → 벽시계 시간은 time 그대로
  const walk = (n: PlanNode, workers: number, limited: boolean) => {
    n.id = id++;
    n.limited = limited || /limit input/i.test(n.op);
    const childLimited = n.limited || /^Limit/.test(n.op);
    const launched = num(prop(n, "Workers Launched"));
    const w =
      /^Gather/.test(n.op) && launched !== undefined ? launched + 1 : workers;
    n.children.forEach((c) => walk(c, w, childLimited));
    if (n.totalMs === undefined && n.time !== undefined)
      n.totalMs =
        n.time *
        Math.max(
          1,
          (n.loops ?? 1) /
            (workers > 1 && (n.loops ?? 1) >= workers ? workers : 1),
        );
    // 서브쿼리(SubPlan·InitPlan) 시간도 부르는 노드의 시간에 들어 있다
    const kids = n.children;
    const childMs = kids.reduce((a, c) => a + (c.totalMs ?? 0), 0);
    if (n.totalMs === undefined && n.selfMs !== undefined)
      n.totalMs = n.selfMs + childMs;
    else if (
      n.totalMs === undefined &&
      kids.some((c) => c.totalMs !== undefined)
    ) {
      n.totalMs = childMs;
      n.selfMs = 0;
    }
    if (n.selfMs === undefined && n.totalMs !== undefined)
      n.selfMs = Math.max(0, n.totalMs - childMs);
  };
  plan.roots.forEach((r) => walk(r, 1, false));
}

export function allNodes(plan: Plan): PlanNode[] {
  const out: PlanNode[] = [];
  const walk = (n: PlanNode) => {
    out.push(n);
    n.children.forEach(walk);
  };
  plan.roots.forEach(walk);
  return out;
}

export const prop = (n: PlanNode, k: string) =>
  n.props.find((p) => p[0] === k)?.[1];

// ── 짚을 점 ──

export type Hint = {
  level: "error" | "warning" | "info";
  node?: number;
  title: string;
  body: string;
};

const fmt = (n: number, d = 0) =>
  n.toLocaleString("ko-KR", { maximumFractionDigits: d });

export function hints(plan: Plan): Hint[] {
  const out: Hint[] = [];
  const nodes = allNodes(plan);
  const total =
    plan.executionMs ?? Math.max(0, ...nodes.map((n) => n.totalMs ?? 0));
  const pg = plan.dialect === "postgresql";
  const parent = new Map<PlanNode, PlanNode>();
  for (const n of nodes) for (const c of n.children) parent.set(c, n);
  const underLimit = (n: PlanNode) => !!n.limited || /^Limit/.test(n.op);
  const accessSemantics =
    plan.format === "table" ||
    plan.format === "mysql-json" ||
    plan.format === "mariadb-json";
  const isFull = (n: PlanNode) =>
    /^(Parallel )?Seq Scan$/.test(n.op) ||
    /^Table scan/.test(n.op) ||
    prop(n, "access_type") === "ALL" ||
    prop(n, "type") === "ALL";
  const anyFull = (n: PlanNode): boolean =>
    isFull(n) || n.children.some(anyFull);
  for (const n of nodes) {
    const rows = (n.actRows ?? n.estRows ?? 0) * (n.loops || 1);
    const removed = num(prop(n, "Rows Removed by Filter")) ?? 0;
    const par = parent.get(n);
    // MySQL TREE 는 조건이 부모 "Filter:" 노드에 있다
    const myFilter = par && /^Filter: /.test(par.op) ? par : undefined;
    const filter =
      prop(n, "Filter") ??
      prop(n, "attached_condition") ??
      myFilter?.op.replace(/^Filter: /, "") ??
      (/Using where/.test(prop(n, "Extra") ?? "") ? "WHERE" : undefined);
    const name = `${n.op}${n.relation ? ` (${n.relation})` : ""}`;
    const share = total && n.selfMs ? n.selfMs / total : 0;
    // 전체 스캔
    const full = isFull(n);
    if (full && rows + removed * (n.loops || 1) >= 10000) {
      const scanned = pg
        ? (n.actRows ?? n.estRows ?? 0) * (n.loops || 1) +
          removed * (n.loops || 1)
        : (n.actRows ?? n.estRows ?? 0) * (n.loops || 1);
      // MariaDB ANALYZE 는 실제로 남은 비율(r_filtered), 아니면 추정(filtered)
      const rFiltered = num(prop(n, "r_filtered"));
      const filteredPct = rFiltered ?? num(prop(n, "filtered"));
      const kept = myFilter
        ? (myFilter.actRows ?? myFilter.estRows ?? 0) * (myFilter.loops || 1)
        : filteredPct !== undefined
          ? (scanned * filteredPct) / 100
          : rows;
      const sel = scanned ? kept / scanned : 1;
      // MySQL 은 통계(인덱스·히스토그램)가 없는 열이면 = 10%, BETWEEN 11.11%, 범위 33.33% 로 정해 둔다: 실제 비율이 아니다
      const guessed =
        rFiltered === undefined &&
        !myFilter &&
        !plan.analyzed &&
        filteredPct !== undefined &&
        [10, 11.11, 33.33].includes(filteredPct);
      if (filter && guessed)
        out.push({
          level: "info",
          node: n.id,
          title: `${name}: 전체 ${fmt(n.estRows ?? 0)}행을 읽으며 조건으로 거름 (남는 비율 ${filteredPct}% 는 통계 없이 정한 기본값)`,
          body: `조건 열에 인덱스·히스토그램이 없어 MySQL 이 남는 비율을 ${filteredPct}% 로 가정했습니다. 실제로 몇 행이 남는지는 EXPLAIN ANALYZE 로 확인하세요. 적다면 조건 열에 인덱스를 만드세요.`,
        });
      else if (filter && sel <= 0.1001)
        out.push({
          level: "warning",
          node: n.id,
          title: `${name}: 전체를 읽고 ${fmt((1 - sel) * 100)}% 를 버림`,
          body: `조건 ${filter} 에 맞는 행이 적은데 테이블 전체(${fmt(scanned)}행)를 읽었습니다. 조건 열에 인덱스를 만들면 필요한 행만 읽습니다.`,
        });
      else if (
        (n.loops ?? 1) > 1 &&
        /Nested|loop/i.test(nodes.find((p) => p.children.includes(n))?.op ?? "")
      )
        out.push({
          level: "error",
          node: n.id,
          title: `${name}: 바깥 행마다 전체 스캔 (${fmt(n.loops ?? 0)}번)`,
          body: "중첩 루프 안쪽에서 테이블을 매번 처음부터 읽습니다. 조인 열에 인덱스가 없을 가능성이 큽니다.",
        });
      else if (
        filter &&
        sel === 1 &&
        !pg &&
        !plan.analyzed &&
        (n.estRows ?? 0) >= 10000
      )
        out.push({
          level: "info",
          node: n.id,
          title: `${name}: 전체 ${fmt(n.estRows ?? 0)}행을 읽으며 조건으로 거름`,
          body: "테이블 전체를 읽고 WHERE 로 걸러냅니다. 조건에 맞는 행이 적다면 조건 열에 인덱스를 만드세요. 실제로 몇 행이 남는지는 ANALYZE 로 확인할 수 있습니다.",
        });
      else if (!filter && share > 0.3 && rows > 100000)
        out.push({
          level: "info",
          node: n.id,
          title: `${name}: 전체 ${fmt(rows)}행을 읽음`,
          body: "조건 없이 전체를 읽는 계획입니다. 정말 모든 행이 필요한지(페이징·LIMIT·집계 테이블) 확인하세요.",
        });
    }
    // 행 수 추정 오차
    if (
      n.actRows !== undefined &&
      n.estRows !== undefined &&
      (n.loops ?? 1) > 0 &&
      !(n.actRows < n.estRows && underLimit(n))
    ) {
      const a = Math.max(n.actRows, 1),
        e = Math.max(n.estRows, 1);
      const ratio = a > e ? a / e : e / a;
      if (ratio >= 10 && Math.max(n.actRows, n.estRows) >= 1000)
        out.push({
          level: ratio >= 100 ? "warning" : "info",
          node: n.id,
          title: `${name}: 행 수 추정이 ${fmt(ratio)}배 ${a > e ? "적음" : "많음"} (추정 ${fmt(n.estRows)} → 실제 ${fmt(n.actRows)})`,
          body: pg
            ? "통계가 오래되었거나 열 사이 상관관계를 모릅니다. ANALYZE 테이블명; 을 실행하고, 그래도 다르면 CREATE STATISTICS 나 default_statistics_target 을 늘리세요. 추정이 틀리면 조인 방식·순서를 잘못 고릅니다."
            : "ANALYZE TABLE 테이블명; 으로 통계를 갱신하고, 치우친 열이면 히스토그램(ANALYZE TABLE ... UPDATE HISTOGRAM ON 열)을 만드세요.",
        });
    }
    // 정렬이 디스크로
    const sm = prop(n, "Sort Method") ?? "";
    if (/external|Disk/i.test(sm) || prop(n, "Sort Space Type") === "Disk")
      out.push({
        level: "warning",
        node: n.id,
        title: `${name}: 정렬이 메모리에 안 들어가 디스크를 씀 (${sm || "디스크"})`,
        body: "work_mem 이 작습니다. 세션에서 SET work_mem = '64MB'; 로 늘려 보거나, ORDER BY 열에 인덱스를 두어 정렬 자체를 없애세요.",
      });
    const batches =
      /Batches: (\d+)/.exec(prop(n, "Buckets") ?? "")?.[1] ??
      prop(n, "Hash Batches");
    if (batches && Number(batches) > 1)
      out.push({
        level: "warning",
        node: n.id,
        title: `${name}: 해시가 메모리를 넘어 ${batches}번에 나눠 처리`,
        body: "work_mem(또는 hash_mem_multiplier)이 작아 해시 테이블을 임시 파일로 나눴습니다. work_mem 을 늘리면 빨라집니다.",
      });
    // MySQL Extra
    const extra = prop(n, "Extra") ?? "";
    const usingFs =
      /Using filesort/.test(extra) || prop(n, "using_filesort") === "true";
    const usingTmp =
      /Using temporary/.test(extra) ||
      prop(n, "using_temporary_table") === "true";
    if ((usingFs || usingTmp) && !pg)
      out.push({
        level: "info",
        node: n.id,
        title: `${name}: ${[usingTmp && "임시 테이블", usingFs && "filesort"].filter(Boolean).join(" + ")}`,
        body: "GROUP BY·ORDER BY 를 인덱스 순서로 처리하지 못해 따로 모아 정렬합니다. 행이 많으면 느립니다. (WHERE 열, ORDER BY 열) 순서의 복합 인덱스를 고려하세요.",
      });
    // MySQL 8.0.18+ 의 hash join 은 쓸 인덱스가 없을 때만 고르는 BNL 의 대체, MariaDB 는 block-nl-join (BNL·BNLH)
    if (
      /Using join buffer/.test(extra) ||
      prop(n, "using_join_buffer") ||
      /^BNL/.test(prop(n, "join_type") ?? "") ||
      (plan.format === "mysql-tree" &&
        /^(Inner|Left|Semi|Anti)?\s*hash join/i.test(n.op))
    )
      out.push({
        level: "warning",
        node: n.id,
        title: `${name}: 조인에 인덱스를 못 씀 (${/hash join/i.test(n.op) ? "hash join" : "join buffer"})`,
        body: "조인 열에 쓸 인덱스가 없어 버퍼(해시 조인·BNL)로 조인합니다. 조인 열에 인덱스를 만드세요.",
      });
    if (
      accessSemantics &&
      (prop(n, "type") === "index" || prop(n, "access_type") === "index")
    )
      out.push({
        level: "info",
        node: n.id,
        title: `${name}: 인덱스 전체 스캔`,
        body: "인덱스를 처음부터 끝까지 읽습니다. 테이블 전체 스캔보다는 낫지만 범위 조건으로 줄일 수 있는지 보세요.",
      });
    const filtered = num(prop(n, "filtered"));
    if (
      filtered !== undefined &&
      filtered <= 10 &&
      (n.estRows ?? 0) >= 10000 &&
      !full
    )
      out.push({
        level: "info",
        node: n.id,
        title: `${name}: 읽은 행의 ${filtered}% 만 남김`,
        body: "인덱스로 찾은 뒤 조건으로 대부분 버립니다. 조건 열까지 포함한 복합 인덱스가 도움이 됩니다.",
      });
    // 인덱스 온리 스캔인데 힙을 많이 봄
    const heap = num(prop(n, "Heap Fetches"));
    if (
      /Index Only Scan/.test(n.op) &&
      heap &&
      heap > (n.actRows ?? 0) * 0.5 &&
      heap > 1000
    )
      out.push({
        level: "info",
        node: n.id,
        title: `${name}: Heap Fetches ${fmt(heap)}`,
        body: "visibility map 이 오래되어 인덱스만으로 끝내지 못하고 테이블도 읽었습니다. VACUUM 테이블명; 을 실행하세요.",
      });
    // 병렬 작업자 부족
    const planned = num(prop(n, "Workers Planned")),
      launched = num(prop(n, "Workers Launched"));
    if (planned !== undefined && launched !== undefined && launched < planned)
      out.push({
        level: "info",
        node: n.id,
        title: `${name}: 병렬 작업자 ${planned}개 계획, ${launched}개만 시작`,
        body: "max_parallel_workers·max_worker_processes 가 모자랐습니다.",
      });
    // 상관 서브쿼리
    if (
      /서브쿼리.*상관|subquery in [^)]*dependent/.test(n.op) ||
      /DEPENDENT/.test(prop(n, "select_type") ?? "") ||
      (/SubPlan/.test(prop(n, "관계") ?? "") && (n.loops ?? 0) >= 10)
    ) {
      // 안쪽이 인덱스로만 찾으면 한 번은 싸다: 전체 스캔이 있을 때만 경고 (표 형식은 서브쿼리 행 자신의 type 으로)
      const scans = plan.format === "table" ? isFull(n) : anyFull(n);
      const times = n.loops ? ` (${fmt(n.loops)}번)` : "";
      if (scans)
        out.push({
          level: "warning",
          node: n.id,
          title: `상관 서브쿼리가 바깥 행마다 실행${times}`,
          body: "바깥 쿼리의 행마다 서브쿼리를 다시 실행하고, 그 안에서 테이블 전체를 읽습니다. 서브쿼리가 쓰는 열에 인덱스를 두거나 JOIN + GROUP BY 로 바꾸세요.",
        });
      else
        out.push({
          level: "info",
          node: n.id,
          title: `상관 서브쿼리가 바깥 행마다 실행${times}, 안쪽은 인덱스로 찾음`,
          body: "한 번 실행은 인덱스 조회라 빠릅니다. 바깥 행이 아주 많아 느리면 JOIN + GROUP BY 로 한 번에 모아 보세요.",
        });
    }
    // 오래 걸린 노드
    if (share >= 0.5 && total >= 10 && n.op !== "쿼리")
      out.push({
        level: "info",
        node: n.id,
        title: `${name}: 실행 시간의 ${fmt(share * 100)}% (${fmt(n.selfMs!, 1)}ms)`,
        body: "이 단계가 가장 오래 걸렸습니다. 여기부터 줄이세요.",
      });
  }
  // 디스크 읽기 많음 (BUFFERS)
  const root = plan.roots[0];
  const buf = root && /read=(\d+)/.exec(prop(root, "Buffers") ?? "");
  if (buf && Number(buf[1]) > 10000)
    out.push({
      level: "info",
      title: `디스크에서 ${fmt((Number(buf[1]) * 8) / 1024)}MB 읽음 (shared read=${fmt(Number(buf[1]))})`,
      body: "캐시(shared_buffers)에 없던 페이지를 읽었습니다. 한 번 더 실행해 빨라지면 캐시 영향입니다.",
    });
  if (!plan.analyzed && plan.format !== "table")
    out.push({
      level: "info",
      title: "실제 실행 정보가 없음",
      body: pg
        ? "EXPLAIN (ANALYZE, BUFFERS) 로 실행하면 실제 시간·행 수를 보고 추정이 맞는지 알 수 있습니다 (쿼리가 실제로 실행됩니다)."
        : plan.dialect === "mariadb"
          ? "ANALYZE FORMAT=JSON 쿼리 로 실행하면 실제 행 수·시간이 나옵니다."
          : "EXPLAIN ANALYZE 쿼리 로 실행하면 실제 행 수·시간이 나옵니다 (MySQL 8.0.18+).",
    });
  // 같은 노드에 대한 중복 제목 정리
  const seen = new Set<string>();
  return out
    .filter((h) => !seen.has(h.title) && seen.add(h.title))
    .sort(
      (a, b) =>
        ["error", "warning", "info"].indexOf(a.level) -
        ["error", "warning", "info"].indexOf(b.level),
    );
}
