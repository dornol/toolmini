import { it } from "vitest";
// tests/fixtures/explain/scen/make.sh 로 PostgreSQL 17·MySQL 8.4·MariaDB 11.8 에서 시나리오를 다시 실행해 같은 판정(경고·오류 제목)이 나오는지 본다 (시간·행 수는 실행마다 조금 다름)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as E from "../../src/lib/explain.ts";

const OUT = new URL("../fixtures/explain/scen/out/", import.meta.url).pathname;
// 숫자는 실행마다 달라지므로 지운다
const verdict = (dir, f) =>
  E.hints(E.parseExplain(fs.readFileSync(path.join(dir, f), "utf8")))
    .filter((h) => h.level !== "info")
    .map((h) => `${h.level} ${h.title.replace(/[\d,.]+/g, "#")}`)
    .sort();

it("다시 실행해도 같은 판정", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-explain-"));
  execFileSync(
    "sh",
    [
      new URL("../fixtures/explain/scen/make.sh", import.meta.url).pathname,
      out,
    ],
    { stdio: "ignore" },
  );
  const files = fs.readdirSync(OUT).filter((f) => f !== "versions.txt");
  assert.deepEqual(
    fs
      .readdirSync(out)
      .filter((f) => f !== "versions.txt")
      .sort(),
    files.sort(),
  );
  for (const f of files) assert.deepEqual(verdict(out, f), verdict(OUT, f), f);
  fs.rmSync(out, { recursive: true, force: true });
}, 1200000);
