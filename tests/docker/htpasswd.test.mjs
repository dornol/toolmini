import { it } from "vitest";
// .htpasswd: make.sh 로 nginx(Debian·Alpine)·Apache httpd 에 다시 넣어 로그인 결과가 저장본과 같은지, Apache htpasswd 가 지금 만든 줄을 우리가 검증하는지
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseHtpasswd, checkLogin } from "../../src/lib/htpasswd.ts";

const FX = new URL("../fixtures/htpasswd/", import.meta.url).pathname;

it("로그인 결과·htpasswd -v 가 저장본과 같고, 지금 만든 Apache 줄을 검증", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-ht-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    for (const f of ["results.tsv", "verify.tsv"]) assert.equal(fs.readFileSync(path.join(out, f), "utf8"), fs.readFileSync(FX + f, "utf8"), f);
    const text = fs.readFileSync(path.join(out, "theirs.htpasswd"), "utf8");
    const e = parseHtpasswd(text);
    assert.equal(e.length, 5);
    for (const x of e) assert.equal((await checkLogin(text, x.user, "pw-real")).ok, true, x.user);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 600000);
