// /xml 을 libxml2(lxml)·Python xmltodict 와 맞춰 볼 자료: 시험 문서와 우리 출력 → cases.json
// node_modules/.bin/jiti gen.mjs > cases.json  (문서는 모두 직접 쓴 가상 자료)
import * as X from "../../../src/lib/xmldoc.ts";

export const DOCS = {
  pom: `<?xml version="1.0" encoding="UTF-8"?>
<!-- 가상 프로젝트 -->
<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
<modelVersion>4.0.0</modelVersion><groupId>com.example</groupId>
    <artifactId>shop-api</artifactId>
  <dependencies>
      <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>
      <dependency><groupId>org.postgresql</groupId><artifactId>postgresql</artifactId><scope>runtime</scope></dependency>
  </dependencies>
</project>`,
  soap: `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="urn:example:orders"><soap:Header/><soap:Body><m:GetOrderResponse><m:Order id="A-100" status="PAID"><m:Item sku="X1" qty="2">펜</m:Item><m:Item sku="X2" qty="1">공책</m:Item></m:Order></m:GetOrderResponse></soap:Body></soap:Envelope>`,
  logback: `<configuration scan="true">
  <appender name="FILE" class="ch.qos.logback.core.rolling.RollingFileAppender">
    <file>logs/app.log</file>
    <encoder><pattern><![CDATA[%d{HH:mm:ss} [%thread] %-5level %logger{36} - %msg%n]]></pattern></encoder>
  </appender>
  <root level="INFO"><appender-ref ref="FILE"/></root>
</configuration>`,
  mixed: `<p>Hello <b>world</b>, again <i>x</i>!</p>`,
  entities: `<a t="x &amp; &quot;y&quot; &#10;z" u='it&apos;s'>&lt;tag&gt; &#xAC00; &#65; &gt; done</a>`,
  repeat: `<orders><order id="1"/><order id="2"><note/></order><order id="3"><note>급함</note><note>포장</note></order><empty></empty></orders>`,
  doctype: `<?xml version="1.0"?>
<!DOCTYPE r [
  <!ENTITY co "Example Company">
  <!ELEMENT r (#PCDATA)>
]>
<r>&co; &amp; friends</r>`,
  pi: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<?xml-stylesheet type="text/xsl" href="style.xsl"?>
<!-- before -->
<root><?app keep this?><child>1</child><!-- inside --></root>
<!-- after -->`,
  korean: `<주문 번호="2026-001"><품목 수량="3">사과</품목><품목 수량="1">배</품목><배송지>서울시 가상구 예시로 1</배송지></주문>`,
  pre: `<doc><pre>  first line
  second line  </pre><code>a  b</code></doc>`,
  crlf: "<a>\r\n  <b>x</b>\r\n  <c>y\r\nz</c>\r\n</a>\r\n",
  attrws: `<a x="one
two	three" y="  spaced  "/>`,
  deep: `<l1><l2><l3><l4><l5><l6>bottom</l6></l5></l4></l3></l2></l1>`,
  selfclose: `<r><a/><b></b><c>  </c><d attr="v"></d></r>`,
  cdata: `<script><![CDATA[if (a < b && c > d) { x = "]]]]><![CDATA[>"; }]]></script>`,
  bom: "﻿<?xml version=\"1.0\" encoding=\"UTF-8\"?><x>bom</x>",
  textattr: `<price currency="KRW">12000</price>`,
  emptydoc: `<only/>`,
};

// XPath 1.0 식: 브라우저(document.evaluate)와 lxml(libxml2) 결과를 맞춘다. 접두사는 페이지처럼 namespacesOf 로 (기본 네임스페이스는 d:)
export const XPATHS = [
  ["soap", "//m:Item[@qty > 1]"],
  ["soap", "//m:Item/@sku"],
  ["soap", "count(//m:Item)"],
  ["soap", "sum(//m:Item/@qty)"],
  ["soap", "//m:Order/@status = 'PAID'"],
  ["soap", "string(//m:Item[2])"],
  ["soap", "//soap:Body/*/m:Order/m:Item[last()]/text()"],
  ["pom", "//d:dependency/d:artifactId"],
  ["pom", "//d:dependency[d:scope='runtime']/d:groupId/text()"],
  ["pom", "count(//d:dependency)"],
  ["pom", "//@xsi:schemaLocation"],
  ["pom", "//comment()"],
  ["korean", "//품목[@수량 >= 2]"],
  ["korean", "concat(//배송지, ' / ', count(//품목))"],
  ["repeat", "//order[not(*)]/@id"],
  ["repeat", "//note[contains(., '포')]"],
  ["logback", "//appender/@class"],
  ["logback", "normalize-space(//pattern)"],
  ["entities", "string(/a/@t)"],
  ["pi", "//processing-instruction()"],
  ["mixed", "//p/text()"],
  ["deep", "name(//*[not(*)])"],
  ["deep", "count(//*)"],
];

export const BAD = {
  mismatch: `<a><b></a></b>`,
  unclosed: `<a>\n  <b>text\n</a>`,
  tworoots: `<a/><b/>`,
  textafter: `<a/>tail`,
  textbefore: `lead<a/>`,
  unquoted: `<a x=1/>`,
  dupattr: `<a x="1" x="2"/>`,
  bareamp: `<a>fish & chips</a>`,
  ltinattr: `<a x="a<b"/>`,
  undefent: `<a>&nbsp;</a>`,
  dashcomment: `<a><!-- a -- b --></a>`,
  declnotfirst: `\n<?xml version="1.0"?><a/>`,
  noroot: `<!-- nothing -->`,
  empty: ``,
  ctrlchar: "<a>\u0001</a>",
  cdataend: `<a>x ]]> y</a>`,
  attrnospace: `<a b="1"c="2"/>`,
  badname: `<1a/>`,
  unclosedcomment: `<a><!-- oops</a>`,
  badcharref: `<a>&#0;</a>`,
};

export const JSONS = {
  order: { order: { "@id": "1", item: [{ name: "a", qty: 2 }, { name: "b", qty: 1 }], note: null, paid: true } },
  textattr: { a: { "@x": "1", "#text": "hi" } },
  textkids: { a: { b: { c: "deep" }, "#text": "t" } },
  special: { a: { "@q": "<&>", "#text": "<&> \"quoted\"" } },
  emptystr: { a: "" },
  emptyarr: { a: { b: [], c: "x" } },
  number: { a: { n: 1.5, m: -3, z: 0 } },
  korean: { 주문: { "@번호": "7", 품목: ["사과", "배"] } },
  nested: { root: { list: { item: [{ "@k": "1" }, { "@k": "2", "#text": "two" }] } } },
};
export const BAD_JSONS = {
  tworoots: { a: 1, b: 2 },
  array: [1, 2],
  rootarray: { a: [1, 2] },
  badname: { "1x": "v" },
  objattr: { a: { "@x": { y: 1 } } },
};

const run = (f) => {
  try {
    return f();
  } catch (e) {
    return { error: e.message, ...(e.line ? { line: e.line, col: e.col } : {}) };
  }
};

export function cases() {
  return {
    docs: Object.fromEntries(
      Object.entries(DOCS).map(([k, src]) => [
        k,
        {
          src,
          pretty: run(() => X.formatXml(src)),
          minified: run(() => X.minifyXml(src)),
          json: run(() => X.xmlToJson(src)),
        },
      ]),
    ),
    xpaths: XPATHS.map(([doc, expr]) => ({ doc, expr, ns: X.namespacesOf(X.parseXml(DOCS[doc])) })),
    bad: Object.fromEntries(Object.entries(BAD).map(([k, src]) => [k, { src, ...run(() => (X.parseXml(src), { ok: true })) }])),
    jsons: Object.fromEntries(
      Object.entries(JSONS).map(([k, v]) => [k, { value: v, pretty: X.jsonToXml(v, "  "), flat: X.jsonToXml(v, "") }]),
    ),
    badJsons: Object.fromEntries(Object.entries(BAD_JSONS).map(([k, v]) => [k, run(() => X.jsonToXml(v))])),
  };
}

if (process.argv[1]?.endsWith("gen.mjs")) process.stdout.write(JSON.stringify(cases(), null, 1) + "\n");
