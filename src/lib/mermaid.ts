// mermaid 를 한 번만 불러와 같은 설정으로 쓴다 (Markdown → PDF 미리보기와 Mermaid 편집기 탭이 함께 쓴다).
// 테마는 전역 설정을 바꾸지 않고 다이어그램마다 init 지시문으로 넣는다.
type Mermaid = typeof import('mermaid').default;
let lib: Promise<Mermaid> | null = null;

export const FONT = "-apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";

export function loadMermaid(): Promise<Mermaid> {
	lib ??= import('mermaid').then(({ default: m }) => {
		m.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default', fontFamily: FONT });
		return m;
	});
	return lib;
}

let seq = 0;
/** SVG 문자열이나 오류. 오류가 나면 mermaid 가 측정용 임시 요소를 body 에 남기므로 지운다 */
export async function renderMermaid(code: string): Promise<{ svg: string } | { error: string }> {
	const m = await loadMermaid();
	const id = `mmd-${++seq}-${Math.random().toString(36).slice(2, 8)}`;
	try {
		const { svg } = await m.render(id, code);
		return { svg: labelSvg(svg) };
	} catch (e) {
		return { error: e instanceof Error ? e.message : String(e) };
	} finally {
		document.getElementById('d' + id)?.remove();
		document.getElementById(id)?.remove();
	}
}

/**
 * mermaid 13 은 SVG 에 role="img" 를 붙이지만, accTitle 을 쓰지 않으면 이름(<title>·aria-label)이 없다 (axe svg-img-alt).
 * 그럴 때만 aria-label 을 붙인다: aria-roledescription(er·flowchart …)으로 「Mermaid er 다이어그램」
 */
export function labelSvg(svg: string): string {
	const head = /<svg\b[^>]*>/.exec(svg);
	if (!head || !/\srole="img"/.test(head[0]) || /\saria-label(ledby)?=/.test(head[0])) return svg;
	if (/^\s*<title[\s>]/.test(svg.slice(head.index + head[0].length))) return svg;
	const kind = /\saria-roledescription="([^"]*)"/.exec(head[0])?.[1];
	const label = `Mermaid ${kind ? kind + ' ' : ''}다이어그램`;
	return svg.slice(0, head.index) + head[0].replace(/^<svg\b/, `<svg aria-label="${label}"`) + svg.slice(head.index + head[0].length);
}

/** 첫 줄에 init 지시문을 붙인다. 사용자가 이미 %%{init 을 썼으면 그대로 둔다 */
export function withInit(code: string, init: Record<string, unknown>): string {
	if (/^\s*(---[\s\S]*?---\s*)?%%\{\s*init/.test(code)) return code;
	// 앞머리(--- … ---) 가 있으면 그 뒤에
	const fm = /^\s*---\n[\s\S]*?\n---\s*\n/.exec(code);
	const head = fm ? fm[0] : '';
	return `${head}%%{init: ${JSON.stringify(init)}}%%\n${code.slice(head.length)}`;
}

/** 오류 메시지에서 줄 번호 (지시문을 붙였으면 그만큼 뺀다) */
export function errorLine(msg: string, offset = 0): number | null {
	const m = /line (\d+)/i.exec(msg) ?? /Parse error on line (\d+)/.exec(msg);
	return m ? Math.max(1, +m[1] - offset) : null;
}

/** 저장용: 크기를 px 로 박은 SVG (mermaid 는 width="100%" 로 내놓는다) */
export function sizedSvg(svg: string, scale = 1): { svg: string; width: number; height: number } {
	const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
	const el = doc.documentElement;
	const vb = (el.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
	const width = Math.ceil((vb[2] || parseFloat(el.getAttribute('width') ?? '') || 800) * scale);
	const height = Math.ceil((vb[3] || parseFloat(el.getAttribute('height') ?? '') || 600) * scale);
	el.setAttribute('width', String(width));
	el.setAttribute('height', String(height));
	el.style.removeProperty('max-width');
	if (!el.getAttribute('xmlns')) el.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
	return { svg: new XMLSerializer().serializeToString(el), width, height };
}

export const EXAMPLES: { name: string; code: string }[] = [
	{
		name: '순서도 (flowchart)',
		code: `flowchart LR
  A[요청] --> B{로그인?}
  B -->|예| C[주문 처리]
  B -->|아니오| D[로그인 화면]
  C --> E[(DB)]
  C -.-> F[[결제 API]]`
	},
	{
		name: '시퀀스 (sequenceDiagram)',
		code: `sequenceDiagram
  autonumber
  actor U as 사용자
  participant W as 웹
  participant A as API
  participant D as DB
  U->>W: 주문 버튼
  W->>A: POST /orders
  A->>D: INSERT orders
  D-->>A: id=42
  A-->>W: 201 Created
  alt 결제 실패
    A-->>W: 402
  end
  W-->>U: 완료 화면`
	},
	{
		name: 'ERD (erDiagram)',
		code: `erDiagram
  MEMBER ||--o{ ORDERS : places
  ORDERS ||--|{ ORDER_ITEM : contains
  PRODUCT ||--o{ ORDER_ITEM : "ordered in"
  MEMBER {
    bigint id PK
    varchar email UK
    varchar name
  }
  ORDERS {
    bigint id PK
    bigint member_id FK
    datetime created_at
  }
  ORDER_ITEM {
    bigint order_id FK
    bigint product_id FK
    int qty
  }
  PRODUCT {
    bigint id PK
    varchar name
    int price
  }`
	},
	{
		name: '클래스 (classDiagram)',
		code: `classDiagram
  class OrderService {
    -OrderRepository repo
    +place(cmd) Order
  }
  class OrderRepository {
    <<interface>>
    +save(order) Order
  }
  class JpaOrderRepository
  OrderService --> OrderRepository
  OrderRepository <|.. JpaOrderRepository`
	},
	{
		name: '상태 (stateDiagram)',
		code: `stateDiagram-v2
  [*] --> 주문됨
  주문됨 --> 결제완료: 결제
  주문됨 --> 취소됨: 취소
  결제완료 --> 배송중: 출고
  배송중 --> 배송완료
  배송완료 --> [*]
  취소됨 --> [*]`
	},
	{
		name: '일정 (gantt)',
		code: `gantt
  title 배포 일정
  dateFormat YYYY-MM-DD
  section 개발
    API 설계      :a1, 2026-03-02, 5d
    구현          :a2, after a1, 10d
  section 검증
    QA            :b1, after a2, 5d
    배포          :milestone, after b1, 0d`
	},
	{
		name: '파이 (pie)',
		code: `pie title 오류 종류
  "타임아웃" : 42
  "401" : 23
  "500" : 18
  "기타" : 7`
	},
	{
		name: '마인드맵 (mindmap)',
		code: `mindmap
  root((장애 대응))
    확인
      알림
      대시보드
    조치
      롤백
      재시작
    회고
      원인
      재발 방지`
	},
	{
		name: 'Git 브랜치 (gitGraph)',
		code: `gitGraph
  commit
  branch feature
  checkout feature
  commit
  commit
  checkout main
  merge feature
  commit`
	},
	{
		name: '칸반 (kanban)',
		code: `kanban
  todo[할 일]
    t1[로그인 API 설계]@{ assigned: "민수", priority: "High" }
    t2[주문 목록 화면]
  doing[진행 중]
    t3[결제 연동]@{ ticket: "PAY-12", priority: "Very High" }
  done[완료]
    t4[회원 가입]`
	},
	{
		name: '원인 분석 (ishikawa)',
		code: `ishikawa
  배포 후 응답 지연
    코드
      N+1 쿼리
      캐시 미적용
    인프라
      커넥션 풀 부족
      GC 정지
    데이터
      인덱스 누락
    운영
      트래픽 급증`
	},
	{
		name: '폴더 구조 (treeView)',
		code: `treeView-beta
  "my-app/"
    "src/main/"
      "kotlin/"
        "OrderService.kt"
      "resources/"
        "application.yml"
    "src/test/"
    "build.gradle.kts"
    "Dockerfile"`
	},
	{
		name: '겹치는 범위 (venn)',
		code: `venn-beta
  title "필요한 기술"
  set FE["프론트엔드"]
  set BE["백엔드"]
  set OPS["운영"]
  union FE,BE["풀스택"]
  union BE,OPS["DevOps"]
  union FE,BE,OPS["전부"]`
	}
];

/** 글의 첫 줄이 mermaid 다이어그램 선언인가 */
export const MERMAID_START = /^\s*(?:%%\{[\s\S]*?\}%%\s*)?(?:---\n[\s\S]*?\n---\s*\n)?\s*(flowchart\s+(TB|TD|BT|RL|LR)\b|graph\s+(TB|TD|BT|RL|LR)\b|sequenceDiagram\b|classDiagram\b|stateDiagram(-v2)?\b|erDiagram\b|gantt\b|pie\b|journey\b|mindmap\b|gitGraph\b|timeline\b|quadrantChart\b|xychart-beta\b|sankey-beta\b|block-beta\b|C4Context\b|requirementDiagram\b|architecture-beta\b|kanban\b|packet-beta\b|ishikawa(-beta)?\b|treeView-beta\b|venn-beta\b)/;
