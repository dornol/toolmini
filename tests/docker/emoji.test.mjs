import { it } from "vitest";
// 이모지·글자 정보: make.sh 로 Java 21·Python 3.13·MySQL 8.4 기준을 다시 만들어 저장본과 같은지
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const FX = new URL("../fixtures/emoji/", import.meta.url).pathname;

it("Java·Python·MySQL 의 길이·리터럴·utf8mb3 결과가 저장본과 같다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-emoji-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    for (const f of ["ref-java.tsv", "ref-python.tsv", "ref-mysql.tsv", "literals.json"]) assert.equal(fs.readFileSync(path.join(out, f), "utf8"), fs.readFileSync(FX + f, "utf8"), f);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 900000);
