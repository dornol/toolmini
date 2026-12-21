import { it } from "vitest";
// explain.ts 단위 테스트. 실제 PostgreSQL 16·MySQL 8.4·MariaDB 11.8 출력(../ex)과, PostgreSQL 17·MySQL 8.4·MariaDB 11.8 시나리오(scen)로
import assert from "node:assert/strict";
import fs from "node:fs";
import * as E from "../../src/lib/explain.ts";
import { SAMPLES } from "../../src/lib/explain-samples.ts";
const D = new URL("../fixtures/explain/", import.meta.url).pathname;
const read = (f) => fs.readFileSync(D + f, "utf8");
const P = (f) => E.parseExplain(read(f));
const titles = (p) => E.hints(p).map((h) => h.title);
const ops = (p) => E.allNodes(p).map((n) => n.op);
const t = (name, fn) => it(name, fn);

t("모든 출력 파일을 읽음 (PostgreSQL 14개·MySQL 36개·MariaDB 15개)", () => {
  let n = 0;
  for (const dir of ["pg", "my", "ma"])
    for (const f of fs.readdirSync(D + dir)) {
      const p = P(`${dir}/${f}`);
      assert.ok(E.allNodes(p).length >= 1, f);
      assert.equal(
        p.dialect,
        dir === "pg" ? "postgresql" : dir === "my" ? "mysql" : "mariadb",
        f,
      );
      n++;
    }
  assert.ok(n >= 60, String(n));
});

t("PostgreSQL: 텍스트와 JSON 이 같은 트리, psql 표 출력(+ 이어짐)도", () => {
  for (const q of ["q1", "q2", "q3", "q4", "q5", "q6", "q7"]) {
    const a = P(`pg/${q}.txt`),
      b = P(`pg/${q}.json`);
    assert.deepEqual(
      E.allNodes(a).map((n) => [n.relation ?? "", n.estRows]),
      E.allNodes(b).map((n) => [n.relation ?? "", n.estRows]),
      q,
    );
    assert.equal(a.analyzed, q !== "q7");
  }
  assert.match(read("pg/q1.json"), /QUERY PLAN[\s\S]*\+$/m);
  const p = P("pg/q3.txt");
  assert.deepEqual(ops(p), [
    "Limit",
    "Gather Merge",
    "Sort",
    "Hash Join",
    "Parallel Hash Join",
    "Parallel Seq Scan",
    "Parallel Hash",
    "Parallel Seq Scan",
    "Hash",
    "Seq Scan",
  ]);
  assert.equal(p.executionMs, 62.14);
  assert.equal(p.planningMs, 0.103);
  assert.equal(
    E.prop(E.allNodes(p)[6], "Buckets"),
    "4096  Batches: 32  Memory Usage: 128kB",
  );
});

t(
  "PostgreSQL 힌트: 전체 스캔 낭비·추정 오차·디스크 정렬·해시 배치·상관 서브쿼리, LIMIT 아래 추정 오차는 무시",
  () => {
    assert.ok(
      titles(P("pg/q1.json")).some((x) =>
        /Seq Scan \(orders\): 전체를 읽고/.test(x),
      ),
    );
    assert.ok(
      titles(P("pg/q5.json")).some((x) =>
        /추정이 [\d,]+배 적음 \(추정 1 → 실제 30,000\)/.test(x),
      ),
    );
    assert.ok(titles(P("pg/q4.txt")).some((x) => /디스크를 씀/.test(x)));
    assert.ok(titles(P("pg/q3.json")).some((x) => /32번에 나눠/.test(x)));
    assert.ok(
      !titles(P("pg/q3.json")).some((x) => /추정이/.test(x)),
      "LIMIT 로 일찍 멈춘 건 추정 오차 아님",
    );
    for (const f of ["pg/q6.json", "pg/q6.txt"])
      assert.ok(
        titles(P(f)).some((x) => /상관 서브쿼리/.test(x)),
        f,
      );
    assert.ok(
      titles(P("pg/q7.json")).some((x) => /실제 실행 정보가 없음/.test(x)),
    );
  },
);

t(
  "시간: 자기 시간 합 ≈ 실행 시간, 병렬 노드는 작업자 수로 나눔, 비율 100% 이하",
  () => {
    for (const f of [
      "pg/q2.json",
      "pg/q3.json",
      "pg/q3.txt",
      "pg/q6.json",
      "my/q3.analyze",
      "ma/q3.analyze-json",
    ]) {
      const p = P(f);
      const nodes = E.allNodes(p);
      const total = p.executionMs ?? nodes[0].totalMs;
      const sum = nodes.reduce((a, n) => a + (n.selfMs ?? 0), 0);
      assert.ok(
        nodes.every((n) => (n.selfMs ?? 0) <= total * 1.01),
        f,
      );
      assert.ok(
        sum <= total * 1.15 && sum >= total * 0.5,
        `${f}: 합 ${sum} / 실행 ${total}`,
      );
    }
    const g = E.allNodes(P("pg/q3.json")).find(
      (n) => n.op === "Parallel Hash Join",
    );
    assert.ok(g.totalMs < 60 && g.loops === 2, String(g.totalMs));
  },
);

t("MySQL: TREE·EXPLAIN ANALYZE(표 테두리 포함)·JSON v2 가 같은 트리", () => {
  for (const q of ["q1", "q2", "q3", "q4", "q5"]) {
    // MySQL 은 EXPLAIN ANALYZE 에서만 일부 식을 `` 로 감싼다 (예: `count(*)`)
    const nb = (a) => a.map((x) => x.replace(/`/g, ""));
    const tree = nb(ops(P(`my/${q}.tree`)));
    assert.deepEqual(nb(ops(P(`my/${q}.analyze`))), tree, q);
    assert.deepEqual(nb(ops(P(`my/${q}.analyze-box`))), tree, q + " box");
    assert.equal(
      ops(P(`my/${q}.json2`)).filter((o) => !o.startsWith("서브쿼리 #")).length,
      tree.filter((o) => !o.startsWith("Select #")).length,
      q + " json2",
    );
  }
  const a = E.allNodes(P("my/q3.analyze"));
  const lookup = a.find((n) => /lookup on p/.test(n.op));
  assert.deepEqual(
    [lookup.loops, lookup.actRows, lookup.relation, lookup.index],
    [300000, 1, "p", "PRIMARY"],
  );
  assert.ok(Math.abs(lookup.time - 299e-6) < 1e-9, "286e-6..299e-6 지수 표기");
  assert.ok(
    titles(P("my/q1.analyze")).some((x) =>
      /Table scan on orders.*전체를 읽고/.test(x),
    ),
    "부모 Filter 로 선택도",
  );
});

t("MySQL·MariaDB 표 형식: 테두리·탭·\\G 모두 같은 행", () => {
  const box = P("my/q3.box"),
    tab = P("my/q3.table"),
    vert = P("my/q3.vertical");
  const sig = (p) =>
    E.allNodes(p).map((n) => `${n.relation}|${E.prop(n, "type")}|${n.estRows}`);
  assert.deepEqual(sig(tab), sig(box));
  assert.deepEqual(sig(vert), sig(box));
  assert.equal(box.table.rows.length, 3);
  assert.ok(titles(box).some((x) => /임시 테이블 \+ filesort/.test(x)));
  // filtered 10% 는 통계 없는 열에 MySQL 이 정해 둔 기본값: 실제 비율로 보지 않는다 (EXPLAIN ANALYZE 로 확인하라고)
  assert.ok(
    E.hints(P("my/q1.box")).some(
      (h) =>
        h.level === "info" &&
        /전체 [\d,]+행을 읽으며 조건으로 거름 \(남는 비율 10% 는 통계 없이 정한 기본값\)/.test(
          h.title,
        ),
    ),
    "filtered 10%",
  );
  assert.ok(
    titles(P("my/q1.analyze")).some((x) => /전체를 읽고 100% 를 버림/.test(x)),
    "EXPLAIN ANALYZE 는 실제 비율",
  );
  assert.equal(P("ma/q3.box").dialect, "mariadb");
});

t(
  "머리줄 없이 데이터 행만 복사한 표 (IDE 결과 복사): 탭·공백 4칸, rowid filter",
  () => {
    const sig = (p) =>
      E.allNodes(p).map(
        (n) => `${n.relation}|${E.prop(n, "type")}|${n.estRows}`,
      );
    assert.deepEqual(sig(P("my/q3.table-noheader")), sig(P("my/q3.table")));
    assert.equal(P("my/q3.table-noheader").dialect, "mysql");
    const sp = P("ma/q6.ide-spaces"),
      tb = P("ma/q6.ide-tabs");
    assert.deepEqual(sig(sp), sig(tb));
    assert.equal(sp.dialect, "mariadb");
    assert.deepEqual(sp.table.columns, [
      "id",
      "select_type",
      "table",
      "type",
      "possible_keys",
      "key",
      "key_len",
      "ref",
      "rows",
      "Extra",
    ]);
    assert.equal(sp.table.rows[3].select_type, "DEPENDENT SUBQUERY");
    assert.equal(sp.table.rows[2].Extra, "");
    const h = E.allNodes(sp)[0];
    assert.equal(h.op, "인덱스 조회 (ref) + rowid filter");
    assert.equal(h.index, "idx_user|idx_returned");
    assert.equal(h.estRows, 1);
    assert.equal(E.prop(h, "rowid filter 선택도"), "0%");
    assert.ok(titles(sp).some((x) => /임시 테이블 \+ filesort/.test(x)));
    assert.throws(() => E.parseExplain("1    hello    world"), E.ExplainError);
  },
);

t(
  "MySQL JSON v1·MariaDB JSON: 래퍼·중첩 루프·서브쿼리, MariaDB ANALYZE 시간",
  () => {
    const j = P("my/q3.json");
    assert.deepEqual(ops(j), [
      "쿼리",
      "정렬 (ORDER BY)",
      "Nested loop join",
      "전체 테이블 스캔",
      "고유 인덱스 조회 (eq_ref)",
      "고유 인덱스 조회 (eq_ref)",
    ]);
    assert.ok(titles(P("my/q4.json")).some((x) => /상관 서브쿼리/.test(x)));
    const m = P("ma/q4.analyze-json");
    assert.ok(m.analyzed && m.executionMs > 0);
    assert.ok(
      titles(m).some((x) =>
        /상관 서브쿼리가 바깥 행마다 실행 \(50번\)/.test(x),
      ),
    );
    const scan = E.allNodes(P("ma/q3.analyze-json")).find(
      (n) => n.relation === "i",
    );
    assert.deepEqual(
      [scan.estRows, scan.actRows, scan.loops],
      [299754, 300000, 1],
    );
    assert.ok(scan.selfMs > 0);
  },
);

t("잘못된 입력", () => {
  assert.throws(() => E.parseExplain("SELECT 1"), /형식을 알아보지 못했습니다/);
  assert.throws(() => E.parseExplain('{"a":1}'), /query_block/);
  assert.throws(() => E.parseExplain('[{"Plan": '), /JSON 을 읽지 못했습니다/);
  assert.throws(() => E.parseExplain("   "), /붙여 넣으세요/);
});

t("예시 5개가 읽히고 문제를 하나 이상 짚음", () => {
  assert.equal(SAMPLES.length, 5);
  for (const s of SAMPLES) {
    const p = E.parseExplain(s.text);
    assert.ok(
      E.hints(p).some(
        (h) => h.level !== "info" || /전체|filesort|추정/.test(h.title),
      ),
      s.id + ": " + titles(p).join(" | "),
    );
  }
});

// tests/fixtures/explain/scen: PostgreSQL 17·MySQL 8.4·MariaDB 11.8 에서 실제로 실행한 문제없는 쿼리·문제 쿼리 (scen/make.sh·Docker 시험 explain-scen)
import { SCENARIOS } from "../fixtures/explain/scen/scenarios.mjs";
const SC = D + "scen/out/";
const scenFiles = (db, id) =>
  fs.readdirSync(SC).filter((f) => f.startsWith(`${db}-${id}.`));
const ANALYZED = /\.(txt|analyze|analyze-json)$|^pg-.*\.json$/;

t(
  "시나리오: 문제없는 쿼리(PK·범위+LIMIT·인덱스 조인·작은 테이블·전체 집계·인덱스 상관 서브쿼리·넓은 조건)는 세 DB 모든 형식에서 경고·오류가 없다",
  () => {
    const bad = [];
    for (const s of SCENARIOS.filter((s) => s.expect === "ok"))
      for (const db of ["pg", "my", "ma"]) {
        const files = scenFiles(db, s.id);
        assert.ok(files.length >= 2, `${db}-${s.id}`);
        for (const f of files)
          for (const h of E.hints(
            E.parseExplain(fs.readFileSync(SC + f, "utf8")),
          ))
            if (h.level === "warning" || h.level === "error")
              bad.push(`${f}: ${h.title}`);
      }
    assert.deepEqual(bad, []);
  },
);

t(
  "시나리오: 문제 쿼리는 실제 실행 정보가 있는 형식에서 그 문제를 짚는다 (인덱스 없음·바깥 행마다 스캔·버퍼/해시 조인·통계 낡음·디스크 정렬·해시 배치·상관 서브쿼리 전체 스캔)",
  () => {
    const miss = [];
    for (const s of SCENARIOS.filter((s) => s.expect !== "ok"))
      for (const db of ["pg", "my", "ma"]) {
        if (!s[db]) continue;
        const re = s.expect instanceof RegExp ? s.expect : s.expect[db];
        for (const f of scenFiles(db, s.id).filter((f) => ANALYZED.test(f))) {
          const hs = E.hints(E.parseExplain(fs.readFileSync(SC + f, "utf8")));
          // 디스크 정렬은 MySQL·MariaDB 가 보여 주지 않아 정보 수준이면 된다
          const ok = hs.some(
            (h) =>
              re.test(h.title) &&
              (h.level !== "info" || (s.id === "bad-disk-sort" && db !== "pg")),
          );
          if (!ok) miss.push(`${f}: ${hs.map((h) => h.title).join(" | ")}`);
        }
      }
    assert.deepEqual(miss, []);
  },
);

t(
  "시나리오: MySQL·MariaDB 의 버퍼 조인·hash join, MariaDB r_filtered(실제 비율)·캐시가 꺼진 서브쿼리 실행 수",
  () => {
    const H = (f) => E.hints(E.parseExplain(fs.readFileSync(SC + f, "utf8")));
    assert.ok(
      H("ma-bad-nested-scan.analyze-json").some(
        (h) => h.title === "버퍼 조인 (i): 조인에 인덱스를 못 씀 (join buffer)",
      ),
    );
    assert.ok(
      H("my-bad-nested-scan.analyze").some((h) =>
        /hash join \(i\.product_id = o\.total\): 조인에 인덱스를 못 씀 \(hash join\)/.test(
          h.title,
        ),
      ),
    );
    assert.ok(
      H("ma-bad-no-index.analyze-json").some(
        (h) =>
          h.level === "warning" && /전체를 읽고 100% 를 버림/.test(h.title),
      ),
    );
    assert.ok(
      H("ma-ok-correlated-index.analyze-json").some(
        (h) =>
          h.title ===
          "상관 서브쿼리가 바깥 행마다 실행 (2,000번), 안쪽은 인덱스로 찾음",
      ),
    );
    assert.match(
      fs.readFileSync(SC + "versions.txt", "utf8"),
      /^17\.\d+.*\n8\.4\.\d+\n11\.8\.\d+-MariaDB/,
    );
  },
);
