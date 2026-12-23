import { it } from "vitest";
// MAC: make.sh 로 netaddr·Linux 커널 기준을 다시 만들어 저장본과 같은지, 지금 Docker 가 준 컨테이너 MAC 이 로컬 관리 유니캐스트인지 (제조사는 IEEE CSV 가 날마다 바뀌어 빼고)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { inspect, parseMac, eui64 } from "../../src/lib/mac.ts";

const FX = new URL("../fixtures/mac/", import.meta.url).pathname;

it("netaddr·커널 기준이 저장본과 같고, Docker 컨테이너 MAC 은 로컬 관리", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-mac-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, "ref-netaddr.json"), "utf8")), JSON.parse(fs.readFileSync(FX + "ref-netaddr.json", "utf8")));
    const rows = (f) => f.trim().split("\n").filter((l) => !l.startsWith("#"));
    const k = rows(fs.readFileSync(path.join(out, "ref-kernel.tsv"), "utf8"));
    assert.deepEqual(k, rows(fs.readFileSync(FX + "ref-kernel.tsv", "utf8")));
    for (const l of k) assert.equal(eui64(parseMac(l.split("\t")[0])).linkLocal, l.split("\t")[1]);
    for (const l of rows(fs.readFileSync(path.join(out, "ref-docker.tsv"), "utf8"))) {
      const i = inspect(parseMac(l.split("\t")[1]));
      assert.equal(i.multicast, false, l);
      assert.equal(i.local, true, l);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 600000);
