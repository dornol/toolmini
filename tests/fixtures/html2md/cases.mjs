// HTML → Markdown 확인 자료: GFM 명세 예제의 cmark-gfm HTML(../gfmspec/spec-examples.json) + 붙여 넣는 웹 페이지 꼴의 합성 HTML.
// make.sh 가 htmlToMarkdown 결과(md/)를 cmark-gfm 으로 다시 그려 rendered.json 에 담고, 단위 테스트가 원래 HTML 과 비교한다
import fs from "node:fs";

const spec = JSON.parse(fs.readFileSync(new URL("../gfmspec/spec-examples.json", import.meta.url), "utf8"));

/** 붙여 넣는 페이지 꼴 (위키·메일·문서 편집기에서 복사한 HTML 과 비슷하게, 내용은 합성) */
export const PAGES = {
  wiki: `<html><head><title>t</title><style>p{}</style></head><body>
<div class="content"><h1 id="x">배포 절차 <a href="#x" class="anchor">#</a></h1>
<p>운영 서버는 <strong>순서대로</strong> 내립니다. 자세한 건 <a href="https://example.com/docs/deploy?a=1&amp;b=2" title="문서">배포 문서</a>를 보세요.</p>
<ol start="3"><li>트래픽을 뺀다</li><li>새 버전을 올린다<ul><li>헬스 체크 <code>/actuator/health</code></li><li>로그 확인</li></ul></li><li>트래픽을 넣는다</li></ol>
<blockquote><p>주의: 금요일 배포 금지</p></blockquote>
<pre><code class="language-bash">kubectl rollout restart deploy/api
kubectl rollout status deploy/api
</code></pre>
<table><thead><tr><th align="left">환경</th><th style="text-align: center">노드</th><th align="right">메모리</th></tr></thead>
<tbody><tr><td>dev</td><td>1</td><td>2Gi</td></tr><tr><td>prod | main</td><td>3</td><td>8Gi</td></tr></tbody></table>
<ul class="task-list"><li><input type="checkbox" checked disabled> 백업</li><li><input type="checkbox" disabled> 공지</li></ul>
<p>줄바꿈<br>둘째 줄 · <em>기울임</em> · <del>취소</del> · <img src="https://example.com/a b.png" alt="그림 [1]"></p>
<hr><script>alert(1)</script></div></body></html>`,
  mail: `<div dir="ltr">안녕하세요,<div><br></div><div>요청하신 내용 정리했습니다:</div><div><ul><li><b>1차</b>: 12/24</li><li><i>2차</i>: 12/31</li></ul></div><div>감사합니다.<br>-- <br>개발팀</div></div>`,
  escape: `<p>* 별표로 시작, 1. 번호처럼, # 샵, a_b_c 와 _강조_ 아님, [대괄호] 와 \`백틱\` 과 &lt;태그&gt;, 2*3*4</p><p>+ 더하기</p><p>---</p><h2>제목 #</h2>`,
  code: "<p>코드 <code>a `b` c</code> 와 <code>`x</code></p><pre><code>```\n안의 펜스\n```\n</code></pre><pre>그냥 pre\n  들여쓰기</pre>",
  nested: `<ul><li><p>문단 항목</p><p>둘째 문단</p></li><li><p>다음</p><pre><code>코드</code></pre></li></ul><ol><li>하나<ol><li>안쪽</li></ol></li></ol><blockquote><blockquote><p>두 겹</p></blockquote><ul><li>인용 속 목록</li></ul></blockquote>`,
  keep: `<p>H<sub>2</sub>O, x<sup>2</sup>, <kbd>Ctrl</kbd>+<kbd>C</kbd>, <u>밑줄</u>, <mark>표시</mark></p><details><summary>펼치기</summary><p>숨은 내용</p></details>`,
  links: `<p><a href="https://example.com">https://example.com</a> <a href="mailto:a@example.com">a@example.com</a> <a href="/path with space">공백 주소</a> <a href="https://example.com/a_(b)">괄호</a> <a>주소 없음</a> <a href="https://e.com"><img src="x.png" alt="로고"></a></p>`,
  // 문서 편집기에서 복사한 꼴: 전체를 감싼 <b style="font-weight:normal">, 스타일로만 굵게·기울임
  docs: `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-0"><h2 dir="ltr"><span style="font-size:16pt;font-weight:400">회의록</span></h2><p dir="ltr"><span style="font-weight:700">결정</span><span>: 배포는 </span><span style="font-style:italic">목요일</span><span>, </span><span style="text-decoration:line-through">금요일</span></p><ul><li dir="ltr"><p dir="ltr"><span>담당 A</span></p></li><li dir="ltr"><p dir="ltr"><span>담당 B</span></p></li></ul><br></b>`,
  loose: `p 없이 글<p>문단</p>글 또 <span>span</span><div>div 안 <b> 굵게 </b>끝</div>`
};

/** [이름, HTML] — 명세 예제는 HTML 이 GFM 으로 다시 그릴 수 있는 것만 의미가 있지만, 모두 넣고 다른 것은 이유를 적는다 */
export function cases() {
  const out = spec.map((e) => [`spec-${e.n}`, e.cmark, e]);
  for (const [k, v] of Object.entries(PAGES)) out.push([`page-${k}`, v, null]);
  return out;
}

// CLI: node cases.mjs OUT — htmlToMarkdown 결과를 OUT/<이름>.md 로 (jiti 로 TS 를 불러온다)
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  const { htmlToMarkdown } = await import("../../../src/lib/html2md.ts");
  const dir = process.argv[2];
  fs.mkdirSync(dir, { recursive: true });
  for (const [k, html] of cases()) fs.writeFileSync(`${dir}/${k}.md`, htmlToMarkdown(html));
}
