import { it, expect } from "vitest";
// tests/fixtures/gc/ref/make.sh (Python 계산·GCViewer 1.36) 와 rotate/make.sh (JDK 21·8 회전 로그) 를 다시 돌린다
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkJ21, checkJ8 } from "../fixtures/gc/rotate/check.mjs";

const F = (p) => new URL("../fixtures/gc/" + p, import.meta.url).pathname;

it("Python 계산·GCViewer 결과가 저장한 정답표와 같다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-gcref-"));
  execFileSync("sh", [F("ref/make.sh"), out], { stdio: "ignore" });
  for (const f of ["stats.json", "gcviewer.json"])
    expect(JSON.parse(fs.readFileSync(path.join(out, f), "utf8")), f).toEqual(
      JSON.parse(fs.readFileSync(F("ref/" + f), "utf8")),
    );
  fs.rmSync(out, { recursive: true, force: true });
}, 900000);

it("JDK 21·8 로 새로 만든 회전 로그도 같은 검사를 통과한다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-gcrot-")) + "/";
  execFileSync("sh", [F("rotate/make.sh"), out], { stdio: "ignore" });
  checkJ21(out);
  checkJ8(out);
  fs.rmSync(out, { recursive: true, force: true });
}, 900000);
