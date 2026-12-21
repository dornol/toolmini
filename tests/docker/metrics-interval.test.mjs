import { it } from "vitest";
// tests/fixtures/metrics/interval/make.sh 로 Spring Boot 앱에 다시 부하를 주고, 새 스냅숏도 curl 상태 코드와 같은 수·판정이 나오는지 본다.
// Gradle 9 가 필요하다: GRADLE=경로, PATH 의 gradle, 또는 ~/.gradle/wrapper/dists 의 gradle-9.* 를 쓴다.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkInterval } from "../fixtures/metrics/interval/check.mjs";

function gradle() {
  if (process.env.GRADLE) return process.env.GRADLE;
  try {
    return execFileSync("sh", ["-c", "command -v gradle"], {
      encoding: "utf8",
    }).trim();
  } catch {
    const d = path.join(os.homedir(), ".gradle/wrapper/dists");
    const v = fs.existsSync(d)
      ? fs
          .readdirSync(d)
          .filter((x) => /^gradle-9\.[\d.]+-bin$/.test(x))
          .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
          .pop()
      : undefined;
    if (!v) throw new Error("Gradle 9 를 찾지 못했습니다 (GRADLE=경로)");
    const hash = fs.readdirSync(path.join(d, v))[0];
    return path.join(d, v, hash, v.replace(/-bin$/, ""), "bin/gradle");
  }
}

it("다시 부하를 줘도 요청 수·풀 시간 초과·재시작 판정이 맞는다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-metrics-")) + "/";
  execFileSync(
    "sh",
    [
      new URL("../fixtures/metrics/interval/make.sh", import.meta.url).pathname,
      out,
    ],
    { stdio: "ignore", env: { ...process.env, GRADLE: gradle() } },
  );
  checkInterval(out);
  fs.rmSync(out, { recursive: true, force: true });
}, 900000);
