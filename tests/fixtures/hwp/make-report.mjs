import fs from 'fs';
import * as hc from 'hwp-convert';
const png = fs.readFileSync(process.argv[2]).toString('base64');
const html = `<h1>장애 보고서</h1>
<p>2026-12-10 <b>오전 10시 15분</b>부터 <i>주문 API</i> 가 응답하지 않았습니다.</p>
<p>자세한 내용: <a href="https://example.com/incident/42">사고 기록</a></p>
<table border="1">
<tr><th rowspan="2">구분</th><th colspan="2">건수</th><th rowspan="2">비고</th></tr>
<tr><th>실패</th><th>재시도</th></tr>
<tr><td>결제</td><td>312</td><td>40</td><td>쉼표, "따옴표" 포함</td></tr>
<tr><td>배송</td><td>0</td><td>0</td><td>첫 줄<br>둘째 줄</td></tr>
</table>
<p><img src="data:image/png;base64,${png}" alt="구성도"></p>
<p>조치: 커넥션 풀 크기 조정 · 타임아웃 추가</p>`;
const out = await hc.htmlToHwpx(html, { title: '장애 보고서', creator: 'toolmini-test' });
fs.writeFileSync(process.argv[3], out);
console.log('ok', out.length);
