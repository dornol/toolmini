import { it } from "vitest";
// tests/fixtures/vuln/locks/make.sh 를 다시 돌려 Poetry·uv·Pipenv·Composer·Bundler·.NET 이 지금 만드는 lock 파일을 도구가 읽는지 본다 (인터넷 필요)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkLocksDir } from "../fixtures/vuln/locks/check.mjs";

it("실제 도구가 지금 만드는 lock 파일", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-vuln-locks-"));
  try {
    execFileSync(
      "sh",
      [
        new URL("../fixtures/vuln/locks/make.sh", import.meta.url).pathname,
        out,
      ],
      { stdio: ["ignore", "ignore", "inherit"] },
    );
    checkLocksDir(out);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 900000);
