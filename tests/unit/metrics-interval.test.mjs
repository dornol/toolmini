// /metrics 두 스냅숏 비교: tests/fixtures/metrics/interval/make.sh 가 Spring Boot 3.5 앱에 단계마다 정해 둔 요청을 보내고 찍은 스냅숏.
// curl 이 받은 상태 코드(sent-<단계>.txt)가 정답: 그 사이 요청 수·상태·5xx 가 analyze(지금, 이전) 와 맞아야 한다.
import { it } from "vitest";
import { checkInterval } from "../fixtures/metrics/interval/check.mjs";

const DIR = new URL("../fixtures/metrics/interval/", import.meta.url).pathname;

it("단계마다 보낸 요청 수·상태 코드, 풀 시간 초과, 재시작이 두 스냅숏 비교와 맞는다", () =>
  checkInterval(DIR));
