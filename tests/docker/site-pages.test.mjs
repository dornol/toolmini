// tests/fixtures/site/make.sh 로 사이트를 다시 빌드해 모든 페이지를 Chromium·Firefox·WebKit 에서 다시 열어 본다 (check.mjs 판정, 5분쯤)
import { it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkSite, routesOf } from "../fixtures/site/check.mjs";

it("모든 페이지를 세 브라우저에서 다시", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-site-"));
  execFileSync(
    "sh",
    [new URL("../fixtures/site/make.sh", import.meta.url).pathname, out],
    // 실패 원인(make.sh 가 표준 오류로 내는 빌드·브라우저 로그 끝)이 CI 로그에 보이게
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  checkSite(out, routesOf(new URL("../../", import.meta.url).pathname));
  fs.rmSync(out, { recursive: true, force: true });
}, 3000000);
