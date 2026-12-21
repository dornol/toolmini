/**
 * HTTP 상태 코드·헤더 레퍼런스와 CORS 판정.
 * Spring 상수는 spring-web 6.2 / 7.1 의 HttpStatus·HttpHeaders 를 직접 읽어 맞춘 값이다.
 */

// ── 상태 코드 ──

export type Status = {
	code: number;
	reason: string; // RFC 9110 / IANA 이름
	ko: string;
	desc: string;
	/** Spring HttpStatus 상수. 7에서 이름이 바뀐 경우 spring6 에 6.x 이름 */
	spring?: string;
	spring6?: string | null; // null: 6.x 에는 상수가 없음 (HttpStatusCode.valueOf 사용)
	exceptions?: string[];
	tip?: string;
	common?: boolean;
	source?: 'nginx' | 'Cloudflare' | 'AWS ALB';
};

export const STATUS: Status[] = [
	{ code: 100, reason: 'Continue', ko: '계속', desc: 'Expect: 100-continue 로 보낸 요청의 헤더를 받았으니 본문을 보내라는 뜻.', spring: 'CONTINUE' },
	{ code: 101, reason: 'Switching Protocols', ko: '프로토콜 전환', desc: 'WebSocket 연결처럼 Upgrade 요청을 받아들였을 때.', spring: 'SWITCHING_PROTOCOLS' },
	{ code: 102, reason: 'Processing', ko: '처리 중', desc: 'WebDAV. 오래 걸리는 요청을 아직 처리 중이라는 중간 응답. 지금은 거의 쓰지 않습니다.', spring: 'PROCESSING', tip: 'Spring 7에서 deprecated' },
	{ code: 103, reason: 'Early Hints', ko: '사전 힌트', desc: '최종 응답 전에 Link 헤더로 미리 받아 둘 리소스(preload)를 알려 줍니다.', spring: 'EARLY_HINTS', tip: '6.x 의 CHECKPOINT(103)는 deprecated, 7에서 삭제' },

	{ code: 200, reason: 'OK', ko: '성공', desc: '요청 성공. GET 은 본문에 리소스, POST 는 처리 결과.', spring: 'OK', common: true },
	{ code: 201, reason: 'Created', ko: '생성됨', desc: '리소스를 새로 만들었음. Location 헤더에 새 리소스 URI 를 넣는 것이 관례.', spring: 'CREATED', common: true, tip: 'ResponseEntity.created(URI.create("/users/1")).body(dto)' },
	{ code: 202, reason: 'Accepted', ko: '접수됨', desc: '요청은 받았지만 처리는 나중에(비동기 작업, 큐). 상태를 조회할 URL 을 함께 주면 좋습니다.', spring: 'ACCEPTED' },
	{ code: 203, reason: 'Non-Authoritative Information', ko: '신뢰할 수 없는 정보', desc: '프록시가 원본 응답을 바꿔서 돌려줌.', spring: 'NON_AUTHORITATIVE_INFORMATION' },
	{ code: 204, reason: 'No Content', ko: '내용 없음', desc: '성공했지만 돌려줄 본문이 없음. DELETE, PUT 응답에 흔히 씁니다. 본문을 넣으면 안 됩니다.', spring: 'NO_CONTENT', common: true, tip: 'ResponseEntity.noContent().build()' },
	{ code: 205, reason: 'Reset Content', ko: '화면 초기화', desc: '성공했으니 클라이언트가 폼 등을 초기화하라는 뜻.', spring: 'RESET_CONTENT' },
	{ code: 206, reason: 'Partial Content', ko: '부분 내용', desc: 'Range 요청에 대한 일부 응답. 동영상 탐색, 이어받기.', spring: 'PARTIAL_CONTENT', tip: 'Spring MVC 는 Resource 를 반환하면 Range 요청을 자동 처리합니다' },
	{ code: 207, reason: 'Multi-Status', ko: '다중 상태', desc: 'WebDAV. 여러 리소스의 상태를 본문(XML)에 담아 돌려줌.', spring: 'MULTI_STATUS' },
	{ code: 208, reason: 'Already Reported', ko: '이미 보고됨', desc: 'WebDAV. 207 응답 안에서 같은 리소스를 반복해 나열하지 않을 때.', spring: 'ALREADY_REPORTED' },
	{ code: 226, reason: 'IM Used', ko: 'IM 사용', desc: '델타 인코딩 응답. 거의 쓰이지 않습니다.', spring: 'IM_USED' },

	{ code: 300, reason: 'Multiple Choices', ko: '여러 선택지', desc: '요청한 리소스의 표현이 여러 개라 고르라는 뜻.', spring: 'MULTIPLE_CHOICES' },
	{ code: 301, reason: 'Moved Permanently', ko: '영구 이동', desc: '주소가 영구히 바뀜(Location). 브라우저·검색엔진이 기억합니다. 브라우저는 POST 를 GET 으로 바꿔 다시 보낼 수 있습니다.', spring: 'MOVED_PERMANENTLY', common: true },
	{ code: 302, reason: 'Found', ko: '임시 이동', desc: '임시로 다른 주소(Location). 로그인 페이지로 보낼 때 흔히 씁니다. POST 가 GET 으로 바뀔 수 있습니다.', spring: 'FOUND', common: true, tip: 'Spring Security formLogin 은 인증 안 된 요청을 302로 /login 에 보냅니다. API 라면 401 이 나오도록 AuthenticationEntryPoint 를 바꾸세요. 6.x 의 MOVED_TEMPORARILY 는 deprecated, 7에서 삭제' },
	{ code: 303, reason: 'See Other', ko: '다른 곳 보기', desc: 'POST 처리 후 결과 페이지를 GET 으로 보라는 뜻(PRG 패턴). 메서드가 항상 GET 이 됩니다.', spring: 'SEE_OTHER' },
	{ code: 304, reason: 'Not Modified', ko: '변경 없음', desc: 'If-None-Match(ETag)·If-Modified-Since 조건부 요청에서 캐시가 아직 유효함. 본문 없음.', spring: 'NOT_MODIFIED', common: true, tip: 'ShallowEtagHeaderFilter 나 ResponseEntity.ok().eTag(..) 를 쓰면 Spring 이 304 를 대신 돌려줍니다' },
	{ code: 307, reason: 'Temporary Redirect', ko: '임시 리다이렉트', desc: '302 와 같지만 메서드와 본문을 그대로 유지해서 다시 보냅니다.', spring: 'TEMPORARY_REDIRECT' },
	{ code: 308, reason: 'Permanent Redirect', ko: '영구 리다이렉트', desc: '301 과 같지만 메서드와 본문을 그대로 유지합니다.', spring: 'PERMANENT_REDIRECT' },

	{ code: 400, reason: 'Bad Request', ko: '잘못된 요청', desc: '요청 형식이 잘못됨: JSON 파싱 실패, 필수 파라미터 누락, 타입 변환 실패, @Valid 검증 실패.', spring: 'BAD_REQUEST', common: true, exceptions: ['MethodArgumentNotValidException (@Valid @RequestBody)', 'HandlerMethodValidationException (6.1+, 메서드 검증)', 'HttpMessageNotReadableException (JSON 파싱 실패, 본문 없음)', 'MissingServletRequestParameterException', 'MissingServletRequestPartException', 'MissingRequestHeaderException · ServletRequestBindingException', 'MethodArgumentTypeMismatchException · TypeMismatchException'], tip: '@Validated 클래스의 @RequestParam 제약 위반은 ConstraintViolationException 이 되어 따로 처리하지 않으면 500 이 됩니다' },
	{ code: 401, reason: 'Unauthorized', ko: '인증 필요', desc: '인증이 안 됐거나 토큰이 만료·위조됨. 이름과 달리 "권한 없음"이 아니라 "누군지 모름"입니다. WWW-Authenticate 헤더를 함께 보냅니다.', spring: 'UNAUTHORIZED', common: true, exceptions: ['AuthenticationException (Spring Security → AuthenticationEntryPoint)', 'InsufficientAuthenticationException (로그인 없이 보호된 URL)', 'AccessDeniedException 인데 익명 사용자일 때'], tip: '로그인은 했는데 권한이 없으면 403 입니다' },
	{ code: 402, reason: 'Payment Required', ko: '결제 필요', desc: '표준에 예약만 되어 있음. 일부 서비스가 요금제 한도 초과에 씁니다.', spring: 'PAYMENT_REQUIRED' },
	{ code: 403, reason: 'Forbidden', ko: '권한 없음', desc: '누군지는 알지만 권한이 없음. 또는 서버가 이유를 밝히지 않고 거절.', spring: 'FORBIDDEN', common: true, exceptions: ['AccessDeniedException (Spring Security → AccessDeniedHandler)', 'AuthorizationDeniedException (Security 6.3+, 권한 규칙·@PreAuthorize 거부)', 'InvalidCsrfTokenException · MissingCsrfTokenException'], tip: 'Spring Security 에서 GET 은 되는데 POST·PUT·DELETE 만 403 이면 대부분 CSRF 토큰 문제입니다' },
	{ code: 404, reason: 'Not Found', ko: '없음', desc: '리소스가 없음. 존재를 숨기려고 403 대신 쓰기도 합니다.', spring: 'NOT_FOUND', common: true, exceptions: ['NoResourceFoundException (6.1+, 매핑 없음·정적 리소스 없음)', 'NoHandlerFoundException'], tip: 'Spring Boot 3.2+ 에서는 매핑되지 않은 URL 이 NoResourceFoundException 으로 @ExceptionHandler 에 잡힙니다' },
	{ code: 405, reason: 'Method Not Allowed', ko: '메서드 불가', desc: 'URL 은 있지만 그 메서드는 지원하지 않음. Allow 헤더에 가능한 메서드를 넣습니다.', spring: 'METHOD_NOT_ALLOWED', common: true, exceptions: ['HttpRequestMethodNotSupportedException'] },
	{ code: 406, reason: 'Not Acceptable', ko: '수용 불가', desc: 'Accept 헤더가 원하는 형식으로 응답을 만들 수 없음.', spring: 'NOT_ACCEPTABLE', exceptions: ['HttpMediaTypeNotAcceptableException'], tip: '반환 DTO 에 getter 가 없거나 Jackson 이 직렬화 못 해도 406 이 나곤 합니다' },
	{ code: 407, reason: 'Proxy Authentication Required', ko: '프록시 인증 필요', desc: '프록시에서 인증이 필요함(Proxy-Authenticate).', spring: 'PROXY_AUTHENTICATION_REQUIRED' },
	{ code: 408, reason: 'Request Timeout', ko: '요청 시간 초과', desc: '서버가 요청을 다 받기 전에 시간이 지남. 서버가 놀고 있는 연결을 끊을 때.', spring: 'REQUEST_TIMEOUT' },
	{ code: 409, reason: 'Conflict', ko: '충돌', desc: '현재 리소스 상태와 충돌: 중복 가입, 낙관적 잠금 버전 불일치, 이미 처리된 주문.', spring: 'CONFLICT', common: true, exceptions: ['관례: DataIntegrityViolationException (중복 키)', '관례: OptimisticLockingFailureException'], tip: 'DB 예외는 Spring 이 상태 코드를 정하지 않아 그대로 두면 500 입니다. @ExceptionHandler 로 409 에 매핑하세요' },
	{ code: 410, reason: 'Gone', ko: '영구 삭제', desc: '예전에 있었지만 영구히 없어짐. 404 와 달리 다시 생기지 않는다는 뜻.', spring: 'GONE' },
	{ code: 411, reason: 'Length Required', ko: '길이 필요', desc: 'Content-Length 헤더가 필요함.', spring: 'LENGTH_REQUIRED' },
	{ code: 412, reason: 'Precondition Failed', ko: '사전 조건 실패', desc: 'If-Match·If-Unmodified-Since 조건이 맞지 않음. 다른 사람이 먼저 수정했을 때(낙관적 잠금).', spring: 'PRECONDITION_FAILED' },
	{ code: 413, reason: 'Content Too Large', ko: '본문이 너무 큼', desc: '업로드 크기 제한을 넘음.', spring: 'CONTENT_TOO_LARGE', spring6: 'PAYLOAD_TOO_LARGE', common: true, exceptions: ['MaxUploadSizeExceededException'], tip: 'spring.servlet.multipart.max-file-size / max-request-size, 앞단 nginx 는 client_max_body_size(기본 1m) 를 함께 늘리세요. 7에서 PAYLOAD_TOO_LARGE 는 deprecated' },
	{ code: 414, reason: 'URI Too Long', ko: 'URI 가 너무 김', desc: 'URL 이 너무 김. 큰 데이터는 쿼리스트링 대신 POST 본문으로.', spring: 'URI_TOO_LONG' },
	{ code: 415, reason: 'Unsupported Media Type', ko: '지원하지 않는 형식', desc: '요청 Content-Type 을 처리할 수 없음.', spring: 'UNSUPPORTED_MEDIA_TYPE', common: true, exceptions: ['HttpMediaTypeNotSupportedException'], tip: '@RequestBody 인데 Content-Type: application/json 을 안 보냈거나, 폼 전송(x-www-form-urlencoded)을 @RequestBody 로 받을 때 흔합니다' },
	{ code: 416, reason: 'Range Not Satisfiable', ko: '범위 불가', desc: 'Range 헤더의 범위가 리소스 크기를 벗어남.', spring: 'REQUESTED_RANGE_NOT_SATISFIABLE' },
	{ code: 417, reason: 'Expectation Failed', ko: '기대 불가', desc: 'Expect 헤더의 요구를 들어줄 수 없음.', spring: 'EXPECTATION_FAILED' },
	{ code: 418, reason: "I'm a teapot", ko: '나는 찻주전자', desc: '만우절 농담(RFC 2324). 일부 서비스가 봇 차단에 씁니다.', spring: 'I_AM_A_TEAPOT', tip: 'Spring 7에서 deprecated' },
	{ code: 421, reason: 'Misdirected Request', ko: '잘못 전달된 요청', desc: 'HTTP/2 연결 재사용 때 이 서버가 처리할 수 없는 호스트로 온 요청.', spring: 'MISDIRECTED_REQUEST', spring6: null },
	{ code: 422, reason: 'Unprocessable Content', ko: '처리할 수 없는 내용', desc: '형식(JSON)은 맞지만 의미가 잘못됨: 비즈니스 검증 실패. 400 과 구분해 쓰는 API 가 많습니다.', spring: 'UNPROCESSABLE_CONTENT', spring6: 'UNPROCESSABLE_ENTITY', common: true, tip: '7에서 UNPROCESSABLE_ENTITY 는 deprecated' },
	{ code: 423, reason: 'Locked', ko: '잠김', desc: 'WebDAV. 리소스가 잠겨 있음.', spring: 'LOCKED' },
	{ code: 424, reason: 'Failed Dependency', ko: '의존 실패', desc: 'WebDAV. 앞선 요청이 실패해 이 요청도 실패.', spring: 'FAILED_DEPENDENCY' },
	{ code: 425, reason: 'Too Early', ko: '너무 이름', desc: 'TLS 0-RTT 로 받은 요청은 재전송 공격 위험이 있어 처리하지 않음.', spring: 'TOO_EARLY' },
	{ code: 426, reason: 'Upgrade Required', ko: '업그레이드 필요', desc: '다른 프로토콜(예: TLS, HTTP/2)로 바꿔야 함. Upgrade 헤더로 알려 줍니다.', spring: 'UPGRADE_REQUIRED' },
	{ code: 428, reason: 'Precondition Required', ko: '사전 조건 필요', desc: '덮어쓰기를 막으려고 If-Match 같은 조건부 요청을 요구함.', spring: 'PRECONDITION_REQUIRED' },
	{ code: 429, reason: 'Too Many Requests', ko: '요청 과다', desc: '요청 한도(rate limit) 초과. Retry-After 로 언제 다시 시도할지 알려 줍니다.', spring: 'TOO_MANY_REQUESTS', common: true },
	{ code: 431, reason: 'Request Header Fields Too Large', ko: '헤더가 너무 큼', desc: '헤더가 너무 큼. 쿠키가 쌓였거나 JWT 가 너무 길 때 흔합니다.', spring: 'REQUEST_HEADER_FIELDS_TOO_LARGE', tip: 'Spring Boot(Tomcat) 기본 max-http-request-header-size 는 8KB 입니다' },
	{ code: 451, reason: 'Unavailable For Legal Reasons', ko: '법적 사유로 불가', desc: '법적 요구로 차단된 리소스.', spring: 'UNAVAILABLE_FOR_LEGAL_REASONS' },

	{ code: 500, reason: 'Internal Server Error', ko: '서버 오류', desc: '처리하지 못한 예외. 서버 로그의 스택트레이스를 보세요.', spring: 'INTERNAL_SERVER_ERROR', common: true, exceptions: ['처리하지 않은 모든 예외', 'HttpMessageNotWritableException (응답 직렬화 실패)', 'ConversionNotSupportedException · MethodArgumentConversionNotSupportedException (변환기 없는 타입)', 'MissingPathVariableException'] },
	{ code: 501, reason: 'Not Implemented', ko: '구현 안 됨', desc: '서버가 그 기능(메서드)을 아예 지원하지 않음.', spring: 'NOT_IMPLEMENTED' },
	{ code: 502, reason: 'Bad Gateway', ko: '게이트웨이 오류', desc: '프록시·로드밸런서가 뒤의 서버에서 잘못된 응답을 받음. 앱이 죽었거나 재시작 중일 때 흔합니다.', spring: 'BAD_GATEWAY', common: true, tip: 'nginx 502: upstream 연결 거부(앱 포트가 안 열림), 응답 헤더가 proxy_buffer 보다 큼' },
	{ code: 503, reason: 'Service Unavailable', ko: '서비스 불가', desc: '과부하·점검으로 잠시 처리할 수 없음. Retry-After 를 함께 주면 좋습니다.', spring: 'SERVICE_UNAVAILABLE', common: true, exceptions: ['AsyncRequestTimeoutException (비동기 요청 시간 초과)'] },
	{ code: 504, reason: 'Gateway Timeout', ko: '게이트웨이 시간 초과', desc: '프록시가 뒤의 서버 응답을 기다리다 시간 초과. 느린 쿼리나 외부 API 호출이 원인인 경우가 많습니다.', spring: 'GATEWAY_TIMEOUT', common: true, tip: 'nginx proxy_read_timeout 기본값은 60초입니다' },
	{ code: 505, reason: 'HTTP Version Not Supported', ko: 'HTTP 버전 미지원', desc: '요청의 HTTP 버전을 지원하지 않음.', spring: 'HTTP_VERSION_NOT_SUPPORTED' },
	{ code: 506, reason: 'Variant Also Negotiates', ko: '협상 순환', desc: '콘텐츠 협상 설정 오류.', spring: 'VARIANT_ALSO_NEGOTIATES' },
	{ code: 507, reason: 'Insufficient Storage', ko: '저장 공간 부족', desc: 'WebDAV. 저장할 공간이 없음.', spring: 'INSUFFICIENT_STORAGE' },
	{ code: 508, reason: 'Loop Detected', ko: '무한 루프', desc: 'WebDAV. 처리 중 무한 루프를 발견.', spring: 'LOOP_DETECTED' },
	{ code: 509, reason: 'Bandwidth Limit Exceeded', ko: '대역폭 초과', desc: '비표준. 일부 호스팅(cPanel)이 트래픽 한도를 넘으면 돌려줍니다.', spring: 'BANDWIDTH_LIMIT_EXCEEDED', tip: 'Spring 7에서 deprecated' },
	{ code: 510, reason: 'Not Extended', ko: '확장 필요', desc: '폐기된 HTTP 확장 프레임워크(RFC 2774).', spring: 'NOT_EXTENDED', tip: 'Spring 7에서 deprecated' },
	{ code: 511, reason: 'Network Authentication Required', ko: '네트워크 인증 필요', desc: '공용 Wi-Fi 의 로그인 페이지(종속 포털)처럼 네트워크 접속 인증이 필요.', spring: 'NETWORK_AUTHENTICATION_REQUIRED' },

	{ code: 444, reason: 'No Response', ko: '응답 없이 끊음', desc: 'nginx 가 응답을 보내지 않고 연결을 닫음(return 444). 악성 요청 차단에 씁니다. 클라이언트는 이 코드를 받지 못하고 로그에만 남습니다.', source: 'nginx' },
	{ code: 460, reason: 'Client Closed', ko: '클라이언트가 끊음', desc: 'ALB 의 유휴 시간 초과 전에 클라이언트가 연결을 닫음.', source: 'AWS ALB' },
	{ code: 463, reason: 'Too Many Forwarded IPs', ko: 'X-Forwarded-For 과다', desc: 'X-Forwarded-For 에 IP 가 30개를 넘음. 프록시 루프를 의심하세요.', source: 'AWS ALB' },
	{ code: 499, reason: 'Client Closed Request', ko: '클라이언트가 끊음', desc: '서버가 응답하기 전에 클라이언트가 연결을 닫음. 클라이언트 타임아웃이 서버 처리 시간보다 짧을 때 흔합니다(로그에만 남음).', source: 'nginx', common: true },
	{ code: 520, reason: 'Web Server Returned an Unknown Error', ko: '원본 서버의 알 수 없는 응답', desc: '원본 서버가 빈 응답이나 해석할 수 없는 응답을 보냄. 응답 헤더가 너무 크거나 앱이 연결을 바로 끊을 때.', source: 'Cloudflare' },
	{ code: 521, reason: 'Web Server Is Down', ko: '원본 서버 연결 거부', desc: '원본 서버가 연결을 거부함. 서버가 꺼졌거나 방화벽이 Cloudflare IP 를 막고 있음.', source: 'Cloudflare', common: true },
	{ code: 522, reason: 'Connection Timed Out', ko: '원본 연결 시간 초과', desc: '원본 서버와 TCP 연결이 맺어지지 않음. 서버 과부하나 방화벽(패킷 버림) 문제.', source: 'Cloudflare' },
	{ code: 523, reason: 'Origin Is Unreachable', ko: '원본에 도달 불가', desc: '원본 주소로 갈 수 없음. DNS 레코드의 IP 가 틀렸을 때.', source: 'Cloudflare' },
	{ code: 524, reason: 'A Timeout Occurred', ko: '원본 응답 시간 초과', desc: '연결은 됐지만 원본이 100초 안에 응답하지 않음(무료·Pro 기본값). 오래 걸리는 작업은 비동기로 바꾸세요.', source: 'Cloudflare', common: true },
	{ code: 525, reason: 'SSL Handshake Failed', ko: '원본 SSL 핸드셰이크 실패', desc: 'SSL 모드가 Full(Strict) 인데 원본 서버가 HTTPS 를 제대로 처리하지 못함.', source: 'Cloudflare' },
	{ code: 526, reason: 'Invalid SSL Certificate', ko: '원본 인증서 무효', desc: 'Full (Strict) 모드에서 원본 인증서가 만료·자체 서명·도메인 불일치. Cloudflare Origin CA 인증서를 쓰면 해결됩니다.', source: 'Cloudflare' }
];

export const STATUS_CLASS: Record<string, string> = {
	'1': '정보',
	'2': '성공',
	'3': '리다이렉트',
	'4': '클라이언트 오류',
	'5': '서버 오류'
};

/** 코드·이름·설명·Spring 상수·예외 이름으로 찾기 */
export function searchStatus(q: string, list = STATUS): Status[] {
	const s = q.trim().toLowerCase();
	if (!s) return list;
	if (/^\d{1,3}$/.test(s)) return list.filter((x) => String(x.code).startsWith(s));
	if (/^\dxx$/.test(s)) return list.filter((x) => String(x.code)[0] === s[0]);
	const words = s.split(/\s+/);
	return list.filter((x) => {
		const hay = [x.code, x.reason, x.ko, x.desc, x.spring, x.spring6, x.tip, x.source, ...(x.exceptions ?? [])].join(' ').toLowerCase().replace(/_/g, ' ');
		return words.every((w) => hay.includes(w.replace(/_/g, ' ')));
	});
}

export function springRef(s: Status, v: 6 | 7): string | null {
	if (!s.spring) return null;
	const name = v === 6 && s.spring6 !== undefined ? s.spring6 : s.spring;
	return name ? `HttpStatus.${name}` : `HttpStatusCode.valueOf(${s.code})`;
}

// ── 헤더 ──

export type HeaderCat = '콘텐츠' | '캐시' | '조건부 요청' | '인증' | '쿠키' | 'CORS' | '보안' | '프록시·연결' | '기타';
export type Header = { name: string; dir: '요청' | '응답' | '양쪽'; cat: HeaderCat; desc: string; example?: string; tip?: string; spring?: string };

/** HttpHeaders 상수가 있는 헤더는 spring 에 상수명 (spring-web 6.2/7.1 에서 확인) */
export const HEADERS: Header[] = [
	{ name: 'Content-Type', dir: '양쪽', cat: '콘텐츠', desc: '본문의 미디어 타입과 문자셋.', example: 'application/json', tip: 'JSON 은 UTF-8 이 기본이라 charset 을 붙이지 않아도 됩니다. multipart 는 boundary 가 붙으므로 직접 지정하지 말고 라이브러리에 맡기세요', spring: 'CONTENT_TYPE' },
	{ name: 'Content-Length', dir: '양쪽', cat: '콘텐츠', desc: '본문 바이트 수. 문자 수가 아닙니다.', example: '348', spring: 'CONTENT_LENGTH' },
	{ name: 'Content-Encoding', dir: '양쪽', cat: '콘텐츠', desc: '본문 압축 방식.', example: 'gzip', tip: 'Spring Boot: server.compression.enabled=true', spring: 'CONTENT_ENCODING' },
	{ name: 'Content-Disposition', dir: '응답', cat: '콘텐츠', desc: '브라우저가 바로 보여 줄지(inline), 파일로 받을지(attachment)와 파일 이름.', example: "attachment; filename*=UTF-8''%ED%95%9C%EA%B8%80.pdf", tip: '한글 파일명은 filename*=UTF-8\'\'<퍼센트 인코딩> 으로 보내야 깨지지 않습니다. Spring: ContentDisposition.attachment().filename("한글.pdf", StandardCharsets.UTF_8).build()', spring: 'CONTENT_DISPOSITION' },
	{ name: 'Content-Language', dir: '양쪽', cat: '콘텐츠', desc: '본문의 언어.', example: 'ko-KR', spring: 'CONTENT_LANGUAGE' },
	{ name: 'Content-Range', dir: '응답', cat: '콘텐츠', desc: '206 응답에서 전체 중 어느 부분인지.', example: 'bytes 0-1023/146515', spring: 'CONTENT_RANGE' },
	{ name: 'Accept', dir: '요청', cat: '콘텐츠', desc: '받고 싶은 응답 형식.', example: 'application/json', tip: '서버가 이 형식으로 못 만들면 406', spring: 'ACCEPT' },
	{ name: 'Accept-Encoding', dir: '요청', cat: '콘텐츠', desc: '받을 수 있는 압축 방식. 브라우저가 자동으로 붙입니다.', example: 'gzip, deflate, br, zstd', spring: 'ACCEPT_ENCODING' },
	{ name: 'Accept-Language', dir: '요청', cat: '콘텐츠', desc: '선호하는 언어. Spring 의 LocaleResolver 가 읽습니다.', example: 'ko-KR,ko;q=0.9,en;q=0.8', spring: 'ACCEPT_LANGUAGE' },
	{ name: 'Range', dir: '요청', cat: '콘텐츠', desc: '일부만 요청(이어받기, 동영상 탐색).', example: 'bytes=0-1023', spring: 'RANGE' },
	{ name: 'Accept-Ranges', dir: '응답', cat: '콘텐츠', desc: 'Range 요청을 지원하는지.', example: 'bytes', spring: 'ACCEPT_RANGES' },

	{ name: 'Cache-Control', dir: '양쪽', cat: '캐시', desc: '캐시 정책. no-store: 저장 금지, no-cache: 저장하되 매번 검증, max-age: 유효 시간(초), private: 브라우저만, public: CDN 도.', example: 'max-age=3600, public', tip: 'Spring: ResponseEntity.ok().cacheControl(CacheControl.maxAge(1, TimeUnit.HOURS).cachePublic()). 해시가 붙은 정적 파일은 max-age=31536000, immutable', spring: 'CACHE_CONTROL' },
	{ name: 'ETag', dir: '응답', cat: '캐시', desc: '리소스 버전 식별자. 다음 요청의 If-None-Match 로 돌아옵니다.', example: '"33a64df5"', tip: 'ShallowEtagHeaderFilter 를 등록하면 응답 본문 해시로 자동 생성됩니다', spring: 'ETAG' },
	{ name: 'Last-Modified', dir: '응답', cat: '캐시', desc: '마지막 수정 시각. 다음 요청의 If-Modified-Since 로 돌아옵니다.', example: 'Wed, 21 Oct 2026 07:28:00 GMT', spring: 'LAST_MODIFIED' },
	{ name: 'Expires', dir: '응답', cat: '캐시', desc: '만료 시각. Cache-Control: max-age 가 있으면 무시됩니다.', example: 'Wed, 21 Oct 2026 07:28:00 GMT', spring: 'EXPIRES' },
	{ name: 'Age', dir: '응답', cat: '캐시', desc: '프록시·CDN 캐시에 저장된 지 몇 초 지났는지.', example: '24', spring: 'AGE' },
	{ name: 'Vary', dir: '응답', cat: '캐시', desc: '이 헤더 값이 다르면 다른 응답이니 캐시를 따로 두라는 뜻.', example: 'Origin, Accept-Encoding', tip: '요청 Origin 에 따라 ACAO 를 다르게 주면 Vary: Origin 이 꼭 있어야 CDN 이 다른 Origin 의 응답을 섞어 주지 않습니다(Spring 은 자동으로 붙임)', spring: 'VARY' },
	{ name: 'Pragma', dir: '요청', cat: '캐시', desc: 'HTTP/1.0 시절 no-cache. 지금은 Cache-Control 을 쓰세요.', example: 'no-cache', spring: 'PRAGMA' },

	{ name: 'If-None-Match', dir: '요청', cat: '조건부 요청', desc: '가진 ETag 와 같으면 304 를 달라는 조건.', example: '"33a64df5"', spring: 'IF_NONE_MATCH' },
	{ name: 'If-Modified-Since', dir: '요청', cat: '조건부 요청', desc: '이 시각 이후 바뀌지 않았으면 304.', example: 'Wed, 21 Oct 2026 07:28:00 GMT', spring: 'IF_MODIFIED_SINCE' },
	{ name: 'If-Match', dir: '요청', cat: '조건부 요청', desc: 'ETag 가 같을 때만 수정하라는 조건. 다르면 412 (낙관적 잠금).', example: '"33a64df5"', spring: 'IF_MATCH' },
	{ name: 'If-Unmodified-Since', dir: '요청', cat: '조건부 요청', desc: '이 시각 이후 바뀌지 않았을 때만 처리. 아니면 412.', example: 'Wed, 21 Oct 2026 07:28:00 GMT', spring: 'IF_UNMODIFIED_SINCE' },
	{ name: 'If-Range', dir: '요청', cat: '조건부 요청', desc: '리소스가 그대로면 Range 대로, 바뀌었으면 전체를 달라는 조건.', example: '"33a64df5"', spring: 'IF_RANGE' },

	{ name: 'Authorization', dir: '요청', cat: '인증', desc: '인증 정보. Bearer <토큰>, Basic <base64(id:pw)>.', example: 'Bearer eyJhbGciOiJIUzI1NiJ9...', tip: 'CORS 에서 Access-Control-Allow-Headers: * 로는 허용되지 않아 이름을 직접 적어야 합니다', spring: 'AUTHORIZATION' },
	{ name: 'WWW-Authenticate', dir: '응답', cat: '인증', desc: '401 응답에서 어떤 인증 방식을 써야 하는지.', example: 'Bearer error="invalid_token", error_description="The access token expired"', spring: 'WWW_AUTHENTICATE' },
	{ name: 'Proxy-Authorization', dir: '요청', cat: '인증', desc: '프록시용 인증 정보.', example: 'Basic YWxhZGRpbjpvcGVuc2VzYW1l', spring: 'PROXY_AUTHORIZATION' },

	{ name: 'Cookie', dir: '요청', cat: '쿠키', desc: '브라우저가 저장한 쿠키. 스크립트로 직접 설정할 수 없습니다.', example: 'SESSION=YzQ1...; theme=dark', spring: 'COOKIE' },
	{ name: 'Set-Cookie', dir: '응답', cat: '쿠키', desc: '쿠키 저장. HttpOnly: JS 에서 못 읽음, Secure: HTTPS 만, SameSite: 다른 사이트 요청에 보낼지(Lax 기본).', example: 'SESSION=YzQ1...; Path=/; HttpOnly; Secure; SameSite=Lax', tip: '다른 사이트(도메인)에서 쿠키를 보내려면 SameSite=None; Secure 가 필요하고, CORS 는 credentials 허용이어야 합니다. Spring: ResponseCookie.from("k", v).httpOnly(true).secure(true).sameSite("Lax").build()', spring: 'SET_COOKIE' },

	{ name: 'Origin', dir: '요청', cat: 'CORS', desc: '요청을 보낸 페이지의 출처(스킴+호스트+포트). 브라우저가 붙입니다.', example: 'https://app.example.com', spring: 'ORIGIN' },
	{ name: 'Access-Control-Allow-Origin', dir: '응답', cat: 'CORS', desc: '이 출처의 스크립트가 응답을 읽어도 된다는 허락. 정확히 하나의 출처 또는 *.', example: 'https://app.example.com', tip: '여러 출처를 쉼표로 나열할 수 없습니다. 끝에 / 를 붙이면 불일치. credentials 를 쓰면 * 불가', spring: 'ACCESS_CONTROL_ALLOW_ORIGIN' },
	{ name: 'Access-Control-Allow-Credentials', dir: '응답', cat: 'CORS', desc: '쿠키·인증 정보와 함께 보낸 요청의 응답을 읽어도 되는지. 값은 true 만 의미가 있습니다.', example: 'true', spring: 'ACCESS_CONTROL_ALLOW_CREDENTIALS' },
	{ name: 'Access-Control-Allow-Methods', dir: '응답', cat: 'CORS', desc: '사전 요청(preflight) 응답: 허용하는 메서드.', example: 'GET, POST, PUT, DELETE', spring: 'ACCESS_CONTROL_ALLOW_METHODS' },
	{ name: 'Access-Control-Allow-Headers', dir: '응답', cat: 'CORS', desc: '사전 요청 응답: 허용하는 요청 헤더.', example: 'Authorization, Content-Type', spring: 'ACCESS_CONTROL_ALLOW_HEADERS' },
	{ name: 'Access-Control-Expose-Headers', dir: '응답', cat: 'CORS', desc: 'JS 가 읽을 수 있게 열어 줄 응답 헤더. 기본으로는 Content-Type 등 7개만 읽힙니다.', example: 'Location, X-Total-Count, Content-Disposition', spring: 'ACCESS_CONTROL_EXPOSE_HEADERS' },
	{ name: 'Access-Control-Max-Age', dir: '응답', cat: 'CORS', desc: '사전 요청 결과를 캐시할 초. Chrome 은 최대 7200초(2시간)까지만 씁니다.', example: '3600', spring: 'ACCESS_CONTROL_MAX_AGE' },
	{ name: 'Access-Control-Request-Method', dir: '요청', cat: 'CORS', desc: '사전 요청에서 실제로 보낼 메서드. 브라우저가 붙입니다.', example: 'PUT', spring: 'ACCESS_CONTROL_REQUEST_METHOD' },
	{ name: 'Access-Control-Request-Headers', dir: '요청', cat: 'CORS', desc: '사전 요청에서 실제로 보낼 헤더 이름들(소문자, 정렬). 브라우저가 붙입니다.', example: 'authorization,content-type', spring: 'ACCESS_CONTROL_REQUEST_HEADERS' },

	{ name: 'Strict-Transport-Security', dir: '응답', cat: '보안', desc: 'HSTS. 이 기간 동안 이 도메인은 HTTPS 로만 접속하게 함.', example: 'max-age=31536000; includeSubDomains', tip: 'Spring Security 는 HTTPS 요청에만 자동으로 붙입니다' },
	{ name: 'Content-Security-Policy', dir: '응답', cat: '보안', desc: '스크립트·스타일·이미지 등을 어디서 불러올 수 있는지 제한해 XSS 를 막습니다.', example: "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'" },
	{ name: 'X-Content-Type-Options', dir: '응답', cat: '보안', desc: 'Content-Type 을 무시하고 내용을 추측(MIME 스니핑)하지 말라는 지시.', example: 'nosniff' },
	{ name: 'X-Frame-Options', dir: '응답', cat: '보안', desc: '다른 사이트가 iframe 으로 넣지 못하게(클릭재킹 방지). CSP frame-ancestors 가 더 새로운 방법.', example: 'DENY', tip: 'Spring Security 기본값이 DENY 라 같은 사이트 iframe 도 막힙니다. headers.frameOptions(f -> f.sameOrigin())' },
	{ name: 'Referrer-Policy', dir: '응답', cat: '보안', desc: '다른 곳으로 이동할 때 Referer 에 주소를 얼마나 보낼지.', example: 'strict-origin-when-cross-origin' },
	{ name: 'Permissions-Policy', dir: '응답', cat: '보안', desc: '카메라·위치·마이크 같은 브라우저 기능 사용 허용 범위.', example: 'camera=(), geolocation=(self)' },
	{ name: 'Cross-Origin-Opener-Policy', dir: '응답', cat: '보안', desc: '다른 출처 창과 window 참조를 끊음(COOP).', example: 'same-origin' },
	{ name: 'Cross-Origin-Resource-Policy', dir: '응답', cat: '보안', desc: '다른 출처가 이 리소스(img, script)를 불러가지 못하게(CORP).', example: 'same-site' },
	{ name: 'Sec-Fetch-Site', dir: '요청', cat: '보안', desc: '요청이 어디서 왔는지(same-origin, same-site, cross-site, none). 브라우저가 붙이고 위조할 수 없습니다.', example: 'cross-site' },

	{ name: 'X-Forwarded-For', dir: '요청', cat: '프록시·연결', desc: '프록시를 거치기 전 원래 클라이언트 IP 목록(왼쪽이 원래 클라이언트). 위조할 수 있으니 믿을 수 있는 프록시가 붙인 값만 쓰세요.', example: '203.0.113.7, 10.0.0.2', tip: 'Spring Boot: server.forward-headers-strategy=native(Tomcat RemoteIpValve) 또는 framework 로 request.getRemoteAddr() 에 반영됩니다' },
	{ name: 'X-Forwarded-Proto', dir: '요청', cat: '프록시·연결', desc: '클라이언트가 원래 쓴 스킴. 로드밸런서에서 TLS 를 끝낼 때.', example: 'https', tip: '이 값을 반영하지 않으면 Spring 이 리다이렉트 URL 을 http:// 로 만듭니다' },
	{ name: 'X-Forwarded-Host', dir: '요청', cat: '프록시·연결', desc: '클라이언트가 원래 요청한 Host.', example: 'api.example.com' },
	{ name: 'Forwarded', dir: '요청', cat: '프록시·연결', desc: 'X-Forwarded-* 를 하나로 표준화한 헤더(RFC 7239).', example: 'for=203.0.113.7;proto=https;host=api.example.com' },
	{ name: 'X-Real-IP', dir: '요청', cat: '프록시·연결', desc: 'nginx 가 흔히 붙이는 원래 클라이언트 IP 하나.', example: '203.0.113.7' },
	{ name: 'CF-Connecting-IP', dir: '요청', cat: '프록시·연결', desc: 'Cloudflare 가 붙이는 원래 클라이언트 IP.', example: '203.0.113.7' },
	{ name: 'Host', dir: '요청', cat: '프록시·연결', desc: '요청 대상 호스트와 포트. 가상 호스트를 고르는 데 씁니다.', example: 'api.example.com', spring: 'HOST' },
	{ name: 'Connection', dir: '양쪽', cat: '프록시·연결', desc: '연결을 유지할지(keep-alive) 닫을지(close). HTTP/2 에서는 쓰지 않습니다.', example: 'keep-alive', spring: 'CONNECTION' },
	{ name: 'Transfer-Encoding', dir: '양쪽', cat: '프록시·연결', desc: '본문 전송 방식. chunked 면 Content-Length 없이 조각으로 보냅니다.', example: 'chunked', spring: 'TRANSFER_ENCODING' },
	{ name: 'Upgrade', dir: '양쪽', cat: '프록시·연결', desc: '프로토콜 전환 요청(WebSocket).', example: 'websocket', tip: 'nginx 뒤 WebSocket 은 proxy_set_header Upgrade $http_upgrade; Connection "upgrade" 가 필요합니다', spring: 'UPGRADE' },
	{ name: 'Via', dir: '양쪽', cat: '프록시·연결', desc: '거쳐 온 프록시 목록.', example: '1.1 varnish, 1.1 cloudfront', spring: 'VIA' },

	{ name: 'Location', dir: '응답', cat: '기타', desc: '리다이렉트할 주소(3xx) 또는 새로 만든 리소스 주소(201).', example: '/users/42', spring: 'LOCATION' },
	{ name: 'Retry-After', dir: '응답', cat: '기타', desc: '429·503 에서 몇 초 뒤(또는 언제) 다시 시도할지.', example: '120', spring: 'RETRY_AFTER' },
	{ name: 'Allow', dir: '응답', cat: '기타', desc: '405 응답에서 허용하는 메서드.', example: 'GET, POST', spring: 'ALLOW' },
	{ name: 'User-Agent', dir: '요청', cat: '기타', desc: '클라이언트 프로그램 정보.', example: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ...', spring: 'USER_AGENT' },
	{ name: 'Referer', dir: '요청', cat: '기타', desc: '이전 페이지 주소. 철자가 틀린 채로 표준이 됐습니다(Referrer 아님).', example: 'https://example.com/page', spring: 'REFERER' },
	{ name: 'Link', dir: '응답', cat: '기타', desc: '관련 리소스 링크. 페이지네이션(rel="next"), preload.', example: '</users?page=3>; rel="next"', spring: 'LINK' },
	{ name: 'Server', dir: '응답', cat: '기타', desc: '서버 소프트웨어 정보. 보안상 숨기는 경우가 많습니다.', example: 'nginx', spring: 'SERVER' },
	{ name: 'Date', dir: '양쪽', cat: '기타', desc: '메시지를 만든 시각(GMT).', example: 'Wed, 21 Oct 2026 07:28:00 GMT', spring: 'DATE' },
	{ name: 'Expect', dir: '요청', cat: '기타', desc: '본문을 보내기 전에 서버가 받을지 확인(100-continue). curl 은 1KB 넘는 POST 에 자동으로 붙입니다.', example: '100-continue', spring: 'EXPECT' },
	{ name: 'X-Request-Id', dir: '양쪽', cat: '기타', desc: '요청 추적 ID(비표준 관례). 로그를 이어 볼 때 씁니다. 분산 추적 표준은 traceparent.', example: '9f2c1b7e-...' },
	{ name: 'traceparent', dir: '요청', cat: '기타', desc: 'W3C Trace Context. 서비스 간 분산 추적 ID. Micrometer Tracing 이 읽고 씁니다.', example: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01' }
];

export const HEADER_CATS: HeaderCat[] = ['콘텐츠', '캐시', '조건부 요청', '인증', '쿠키', 'CORS', '보안', '프록시·연결', '기타'];

export function searchHeaders(q: string, list = HEADERS): Header[] {
	const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return list;
	const score = (h: Header) => words.reduce((n, w) => n + (h.name.toLowerCase() === w ? 10 : h.name.toLowerCase().includes(w) ? 4 : 0) + (h.cat.toLowerCase().includes(w) ? 2 : 0), 0);
	return list
		.filter((h) => {
			const hay = [h.name, h.desc, h.example, h.tip, h.cat, h.dir, h.spring].join(' ').toLowerCase();
			return words.every((w) => hay.includes(w));
		})
		.sort((a, b) => score(b) - score(a));
}

// ── CORS ──

export type Credentials = 'omit' | 'same-origin' | 'include';
export type CorsInput = {
	pageOrigin: string;
	url: string;
	method: string;
	headers: string; // "Name: value" 줄들
	credentials: Credentials;
	preflightStatus: number;
	preflightHeaders: string; // 사전 요청(OPTIONS) 응답 헤더
	responseHeaders: string; // 실제 응답 헤더
	readHeaders: string; // JS 에서 읽고 싶은 응답 헤더 이름 (쉼표·줄바꿈)
};

/** ok: true 통과, false 차단, 'warn' 지금은 통과하지만 표준·다른 브라우저에서 막힘, null 정보 */
export type Step = { ok: boolean | 'warn' | null; title: string; detail?: string; fix?: string };
export type CorsResult = {
	crossOrigin: boolean;
	origin: string;
	preflight: boolean;
	preflightReasons: string[];
	unsafeHeaders: string[];
	ignored: string[];
	steps: Step[];
	allowed: boolean;
	readable: { name: string; ok: boolean; why: string }[];
	error?: string;
};

const FORBIDDEN = new Set(['accept-charset', 'accept-encoding', 'access-control-request-headers', 'access-control-request-method', 'connection', 'content-length', 'cookie', 'cookie2', 'date', 'dnt', 'expect', 'host', 'keep-alive', 'origin', 'referer', 'set-cookie', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'via']);
export const isForbiddenHeader = (n: string) => {
	const l = n.toLowerCase();
	return FORBIDDEN.has(l) || l.startsWith('proxy-') || l.startsWith('sec-');
};
const SAFE_METHODS = new Set(['GET', 'HEAD', 'POST']);
const NORMALIZED = ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'POST', 'PUT'];
/** fetch 는 이 여섯 개만 대문자로 바꾼다. patch 는 그대로 보낸다 */
export const normalizeMethod = (m: string) => (NORMALIZED.includes(m.toUpperCase()) ? m.toUpperCase() : m);
export const SAFE_RESPONSE = ['cache-control', 'content-language', 'content-length', 'content-type', 'expires', 'last-modified', 'pragma'];

const unsafeByte = (c: number) => (c < 0x20 && c !== 0x09) || c === 0x7f || '"():<>?@[\\]{}'.includes(String.fromCharCode(c));

/** fetch 표준의 CORS-safelisted request-header */
export function safelisted(name: string, value: string): boolean {
	const n = name.toLowerCase();
	if (value.length > 128) return false;
	switch (n) {
		case 'accept':
			return ![...value].some((c) => unsafeByte(c.charCodeAt(0)));
		case 'accept-language':
		case 'content-language':
			return /^[0-9A-Za-z *,\-.;=]*$/.test(value);
		case 'content-type': {
			if ([...value].some((c) => unsafeByte(c.charCodeAt(0)))) return false;
			const essence = value.split(';')[0].trim().toLowerCase();
			return ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'].includes(essence);
		}
		case 'range':
			return /^bytes=(\d+)-(\d*)$/.test(value) && (() => {
				const m = /^bytes=(\d+)-(\d*)$/.exec(value)!;
				return m[2] === '' || Number(m[1]) <= Number(m[2]);
			})();
	}
	return false;
}

export function parseHeaderLines(s: string): { name: string; value: string }[] {
	const out: { name: string; value: string }[] = [];
	for (const raw of s.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || /^HTTP\/\d/i.test(line)) continue;
		const i = line.indexOf(':');
		if (i <= 0) continue;
		out.push({ name: line.slice(0, i).trim(), value: line.slice(i + 1).trim() });
	}
	return out;
}

/** 같은 이름의 헤더는 ", " 로 합친다 (브라우저가 하는 방식) */
function headerMap(s: string): Map<string, { value: string; count: number }> {
	const m = new Map<string, { value: string; count: number }>();
	for (const { name, value } of parseHeaderLines(s)) {
		const k = name.toLowerCase();
		const cur = m.get(k);
		m.set(k, cur ? { value: `${cur.value}, ${value}`, count: cur.count + 1 } : { value, count: 1 });
	}
	return m;
}

const list = (v: string | undefined) =>
	(v ?? '')
		.split(',')
		.map((x) => x.trim())
		.filter(Boolean);

function originOf(u: string): string | null {
	try {
		const url = new URL(u);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
		return url.origin;
	} catch {
		return null;
	}
}

/** ACAO (+ ACAC) 확인. 사전 요청과 실제 응답에 똑같이 적용된다 */
function corsCheck(h: Map<string, { value: string; count: number }>, origin: string, cred: boolean, where: string): Step[] {
	const steps: Step[] = [];
	const acao = h.get('access-control-allow-origin');
	if (!acao) {
		steps.push({ ok: false, title: `${where}: Access-Control-Allow-Origin 이 없음`, detail: '서버가 CORS 를 허용하지 않았습니다.', fix: `Access-Control-Allow-Origin: ${origin} 를 응답에 넣으세요. 오류 응답(401·500)에도 넣어야 합니다.` });
		return steps;
	}
	const v = acao.value;
	if (acao.count > 1) {
		steps.push({ ok: false, title: `${where}: Access-Control-Allow-Origin 이 ${acao.count}번 들어 있음`, detail: `브라우저는 "${v}" 하나로 합쳐 보고, 이는 어떤 출처와도 맞지 않습니다.`, fix: '앱(Spring)과 프록시(nginx, API Gateway)가 둘 다 CORS 헤더를 붙이고 있습니다. 한 곳에서만 붙이세요.' });
		return steps;
	}
	if (v === '*') {
		if (cred) {
			steps.push({ ok: false, title: `${where}: credentials 요청에 Access-Control-Allow-Origin: *`, detail: '쿠키·인증 정보를 보내는 요청에는 * 를 쓸 수 없습니다.', fix: `정확한 출처 ${origin} 를 돌려주세요. Spring 은 allowedOriginPatterns 를 쓰면 요청 Origin 을 그대로 돌려줍니다.` });
			return steps;
		}
		steps.push({ ok: true, title: `${where}: Access-Control-Allow-Origin: * (모든 출처 허용)` });
		return steps;
	}
	if (v !== origin) {
		let why = `요청 출처 "${origin}" 과 정확히 같아야 합니다.`;
		if (v.includes(',')) why = '여러 출처를 쉼표로 나열할 수 없습니다. 요청 Origin 에 맞는 하나만 돌려줘야 합니다.';
		else if (v.replace(/\/+$/, '') === origin) why = '끝의 / 때문에 다릅니다. 출처에는 경로가 없습니다.';
		else if (v.toLowerCase() === origin.toLowerCase()) why = '대소문자까지 같아야 합니다.';
		else if (originOf(v) === origin) why = '출처에는 경로를 붙이지 않습니다.';
		else if (originOf(v) && new URL(v).hostname === new URL(origin).hostname) why = '스킴(http/https)이나 포트가 다릅니다. 출처는 스킴+호스트+포트가 모두 같아야 합니다.';
		steps.push({ ok: false, title: `${where}: Access-Control-Allow-Origin 불일치 ("${v}")`, detail: why, fix: `Access-Control-Allow-Origin: ${origin}` });
		return steps;
	}
	steps.push({ ok: true, title: `${where}: Access-Control-Allow-Origin 일치` });
	if (cred) {
		const acac = h.get('access-control-allow-credentials')?.value;
		if (acac !== 'true') {
			steps.push({
				ok: false,
				title: `${where}: Access-Control-Allow-Credentials 가 ${acac === undefined ? '없음' : `"${acac}"`}`,
				detail: 'credentials 요청은 이 값이 정확히 소문자 true 여야 합니다.',
				fix: 'Access-Control-Allow-Credentials: true (Spring: setAllowCredentials(true))'
			});
		} else steps.push({ ok: true, title: `${where}: Access-Control-Allow-Credentials: true` });
	}
	return steps;
}

export function checkCors(inp: CorsInput): CorsResult {
	const base: CorsResult = { crossOrigin: false, origin: '', preflight: false, preflightReasons: [], unsafeHeaders: [], ignored: [], steps: [], allowed: true, readable: [] };
	const origin = originOf(inp.pageOrigin);
	if (!origin) return { ...base, allowed: false, error: '페이지 출처는 http:// 또는 https:// 로 시작해야 합니다.' };
	const target = originOf(inp.url);
	if (!target) return { ...base, allowed: false, error: '요청 URL 이 올바르지 않습니다.' };
	base.origin = origin;
	if (origin === target) return { ...base, steps: [{ ok: true, title: '같은 출처 요청이라 CORS 와 상관없습니다' }] };
	base.crossOrigin = true;

	const method = normalizeMethod(inp.method.trim() || 'GET');
	const cred = inp.credentials === 'include';
	const reqHeaders = parseHeaderLines(inp.headers);
	const ignored = reqHeaders.filter((h) => isForbiddenHeader(h.name)).map((h) => h.name);
	const sent = reqHeaders.filter((h) => !isForbiddenHeader(h.name));
	// 같은 이름은 합쳐서 판단
	const merged = new Map<string, string>();
	for (const h of sent) merged.set(h.name.toLowerCase(), merged.has(h.name.toLowerCase()) ? `${merged.get(h.name.toLowerCase())}, ${h.value}` : h.value);
	let unsafe = [...merged].filter(([n, v]) => !safelisted(n, v)).map(([n]) => n);
	const safeBytes = [...merged].filter(([n, v]) => safelisted(n, v)).reduce((s, [, v]) => s + v.length, 0);
	if (safeBytes > 1024) unsafe = [...merged.keys()];
	unsafe.sort();

	const reasons: string[] = [];
	if (!SAFE_METHODS.has(method)) reasons.push(`${method} 메서드 (GET·HEAD·POST 가 아님)`);
	for (const n of unsafe) {
		const v = merged.get(n)!;
		if (n === 'content-type') reasons.push(`Content-Type: ${v} (단순 요청은 form-urlencoded·multipart/form-data·text/plain 만)`);
		else reasons.push(`${n} 헤더`);
	}
	if (safeBytes > 1024) reasons.push('단순 헤더 값의 합이 1024바이트를 넘음');
	const preflight = reasons.length > 0;
	const steps: Step[] = [];

	if (preflight) {
		const ph = headerMap(inp.preflightHeaders);
		steps.push({ ok: null, title: `사전 요청: OPTIONS ${inp.url}`, detail: `Access-Control-Request-Method: ${method}${unsafe.length ? `\nAccess-Control-Request-Headers: ${unsafe.join(',')}` : ''}` });
		const cc = corsCheck(ph, origin, cred, '사전 요청');
		steps.push(...cc);
		const st = inp.preflightStatus;
		if (!(st >= 200 && st <= 299)) {
			const fix =
				st === 401 || st === 403
					? 'OPTIONS 요청에는 인증 정보가 실리지 않습니다. Spring Security 라면 http.cors(withDefaults()) 를 켜서 CorsFilter 가 인증보다 먼저 사전 요청에 답하게 하세요.'
					: st === 404 || st === 405
						? 'OPTIONS 요청을 받는 핸들러가 없습니다. CORS 설정(CorsFilter, WebMvcConfigurer.addCorsMappings)을 켜면 Spring 이 자동으로 답합니다.'
						: st >= 300 && st < 400
							? '사전 요청은 리다이렉트를 따라가지 않습니다. http→https 리다이렉트나 끝의 / 리다이렉트를 확인하세요.'
							: '사전 요청 응답은 2xx 여야 합니다.';
			steps.push({ ok: false, title: `사전 요청 응답 상태가 ${st}`, detail: '2xx 가 아니면 헤더가 맞아도 실패합니다.', fix });
		} else steps.push({ ok: true, title: `사전 요청 응답 상태 ${st}` });

		const methods = list(ph.get('access-control-allow-methods')?.value);
		if (!SAFE_METHODS.has(method) && method !== method.toUpperCase()) {
			steps.push({
				ok: false,
				title: `메서드 "${method}" 는 Chrome 에서 항상 차단됨`,
				detail: `fetch 는 GET·POST·PUT·DELETE·HEAD·OPTIONS 만 대문자로 바꾸고 ${method} 는 소문자 그대로 보냅니다. Chrome 은 소문자가 섞인 메서드를 Access-Control-Allow-Methods 와 상관없이 사전 요청에서 거부합니다.`,
				fix: `클라이언트에서 method: '${method.toUpperCase()}' 로 보내세요.`
			});
		} else if (!SAFE_METHODS.has(method)) {
			const okM = methods.includes(method) || (!cred && methods.includes('*'));
			let detail = methods.length ? `허용 목록: ${methods.join(', ')}` : 'Access-Control-Allow-Methods 가 없습니다.';
			if (!okM && methods.includes('*') && cred) detail += ' — credentials 요청에서는 * 가 와일드카드로 동작하지 않습니다.';
			if (!okM && methods.some((m) => m.toUpperCase() === method.toUpperCase())) detail += ` — 대소문자가 다릅니다. fetch 는 ${method} 를 그대로 보냅니다.`;
			steps.push(okM ? { ok: true, title: `메서드 ${method} 허용됨` } : { ok: false, title: `메서드 ${method} 가 허용되지 않음`, detail, fix: `Access-Control-Allow-Methods: ${[...new Set([...methods.filter((m) => m !== '*'), method])].join(', ')}` });
		}
		const allowH = list(ph.get('access-control-allow-headers')?.value).map((x) => x.toLowerCase());
		const missing: string[] = [];
		const authWild: string[] = [];
		for (const n of unsafe) {
			if (allowH.includes(n)) continue;
			if (!cred && allowH.includes('*')) {
				// 표준은 Authorization 을 * 로 허용하지 않지만 Chrome 은 아직 허용한다(콘솔 경고)
				if (n === 'authorization') authWild.push(n);
				continue;
			}
			missing.push(n);
		}
		if (unsafe.length) {
			if (missing.length) {
				let detail = allowH.length ? `허용 목록: ${allowH.join(', ')}` : 'Access-Control-Allow-Headers 가 없습니다.';
				if (authWild.length) detail += ' — Authorization 은 * 로 허용되지 않아 이름을 직접 적어야 합니다.';
				else if (allowH.includes('*') && cred) detail += ' — credentials 요청에서는 * 가 와일드카드로 동작하지 않습니다.';
				steps.push({ ok: false, title: `요청 헤더가 허용되지 않음: ${missing.join(', ')}`, detail, fix: `Access-Control-Allow-Headers: ${[...new Set([...allowH.filter((x) => x !== '*'), ...unsafe])].join(', ')}` });
			} else steps.push({ ok: true, title: `요청 헤더 허용됨: ${unsafe.join(', ')}` });
			if (authWild.length)
				steps.push({
					ok: 'warn',
					title: 'Authorization 을 Access-Control-Allow-Headers: * 로만 허용함',
					detail: '표준은 Authorization 을 * 로 허용하지 않습니다. Chrome 은 아직 통과시키지만 콘솔에 경고를 띄우고, 표준을 따르는 브라우저에서는 막힙니다.',
					fix: `Access-Control-Allow-Headers: Authorization, ${allowH.join(', ')}`
				});
		}
		const maxAge = ph.get('access-control-max-age')?.value;
		if (maxAge && /^\d+$/.test(maxAge)) {
			const n = +maxAge;
			steps.push({ ok: null, title: `사전 요청 결과 캐시: ${n}초${n > 7200 ? ' (Chrome 은 7200초까지만 씀)' : ''}` });
		} else steps.push({ ok: null, title: '사전 요청 결과 캐시: Access-Control-Max-Age 없음 → Chrome 은 5초 동안만 기억해서 요청마다 OPTIONS 가 다시 갑니다' });
	} else {
		steps.push({ ok: null, title: '단순 요청이라 사전 요청(OPTIONS) 없이 바로 보냅니다' });
	}

	const preflightOk = steps.every((s) => s.ok !== false);
	if (preflightOk) {
		const rh = headerMap(inp.responseHeaders);
		steps.push({ ok: null, title: `실제 요청: ${method} ${inp.url}` });
		steps.push(...corsCheck(rh, origin, cred, '실제 응답'));
	} else {
		steps.push({ ok: null, title: '사전 요청이 실패해서 실제 요청은 보내지 않습니다', detail: '서버 로그에 실제 요청이 안 찍히는 이유입니다.' });
	}
	const allowed = steps.every((s) => s.ok !== false);

	const readable: CorsResult['readable'] = [];
	if (allowed) {
		const rh = headerMap(inp.responseHeaders);
		const expose = list(rh.get('access-control-expose-headers')?.value).map((x) => x.toLowerCase());
		for (const name of inp.readHeaders.split(/[,\n]/).map((x) => x.trim()).filter(Boolean)) {
			const l = name.toLowerCase();
			if (l === 'set-cookie' || l === 'set-cookie2') readable.push({ name, ok: false, why: 'Set-Cookie 는 어떤 경우에도 JS 에서 읽을 수 없습니다' });
			else if (SAFE_RESPONSE.includes(l)) readable.push({ name, ok: true, why: '기본으로 읽을 수 있는 헤더' });
			else if (expose.includes(l)) readable.push({ name, ok: true, why: 'Access-Control-Expose-Headers 에 있음' });
			else if (expose.includes('*') && !cred) readable.push({ name, ok: true, why: 'Access-Control-Expose-Headers: *' });
			else readable.push({ name, ok: false, why: expose.includes('*') ? 'credentials 요청에서는 * 가 동작하지 않습니다. 이름을 적으세요' : 'Access-Control-Expose-Headers 에 없어서 headers.get() 이 null 을 돌려줍니다' });
		}
	}
	return { ...base, preflight, preflightReasons: reasons, unsafeHeaders: unsafe, ignored, steps, allowed, readable };
}

/** 입력에 맞춘 Spring 설정 */
export function springCors(inp: CorsInput, style: 'security' | 'mvc'): string {
	const origin = originOf(inp.pageOrigin) ?? inp.pageOrigin;
	const method = normalizeMethod(inp.method.trim() || 'GET').toUpperCase();
	const methods = [...new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', method])];
	const r = checkCors(inp);
	const headers = r.unsafeHeaders.map((h) => h.replace(/(^|-)([a-z])/g, (_, a, b) => a + b.toUpperCase()));
	const expose = inp.readHeaders
		.split(/[,\n]/)
		.map((x) => x.trim())
		.filter((x) => x && !SAFE_RESPONSE.includes(x.toLowerCase()) && !/^set-cookie2?$/i.test(x));
	const cred = inp.credentials === 'include';
	const q = (xs: string[]) => xs.map((x) => `"${x}"`).join(', ');
	if (style === 'mvc') {
		return [
			'@Configuration',
			'public class WebConfig implements WebMvcConfigurer {',
			'    @Override',
			'    public void addCorsMappings(CorsRegistry registry) {',
			'        registry.addMapping("/**")',
			`                .allowedOrigins(${q([origin])})`,
			`                .allowedMethods(${q(methods)})`,
			headers.length ? `                .allowedHeaders(${q(headers)})` : '                .allowedHeaders("*")',
			...(expose.length ? [`                .exposedHeaders(${q(expose)})`] : []),
			...(cred ? ['                .allowCredentials(true)'] : []),
			'                .maxAge(3600);',
			'    }',
			'}'
		].join('\n');
	}
	return [
		'@Bean',
		'SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {',
		'    http.cors(Customizer.withDefaults()); // 아래 corsConfigurationSource 를 사용, 사전 요청을 인증보다 먼저 처리',
		'    // ... 나머지 설정',
		'    return http.build();',
		'}',
		'',
		'@Bean',
		'CorsConfigurationSource corsConfigurationSource() {',
		'    CorsConfiguration config = new CorsConfiguration();',
		`    config.setAllowedOrigins(List.of(${q([origin])}));`,
		`    config.setAllowedMethods(List.of(${q(methods)}));`,
		headers.length ? `    config.setAllowedHeaders(List.of(${q(headers)}));` : '    config.setAllowedHeaders(List.of("*"));',
		...(expose.length ? [`    config.setExposedHeaders(List.of(${q(expose)}));`] : []),
		...(cred ? ['    config.setAllowCredentials(true); // allowedOrigins 에 "*" 를 함께 쓰면 예외가 납니다 (패턴은 setAllowedOriginPatterns)'] : []),
		'    config.setMaxAge(3600L);',
		'    UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();',
		'    source.registerCorsConfiguration("/**", config);',
		'    return source;',
		'}'
	].join('\n');
}

/** 사전 요청을 그대로 재현하는 curl */
export function preflightCurl(inp: CorsInput): string {
	const r = checkCors(inp);
	const method = normalizeMethod(inp.method.trim() || 'GET');
	const lines = [`curl -i -X OPTIONS '${inp.url.replace(/'/g, "'\\''")}'`, `  -H 'Origin: ${r.origin}'`, `  -H 'Access-Control-Request-Method: ${method}'`];
	if (r.unsafeHeaders.length) lines.push(`  -H 'Access-Control-Request-Headers: ${r.unsafeHeaders.join(',')}'`);
	return lines.join(' \\\n');
}
