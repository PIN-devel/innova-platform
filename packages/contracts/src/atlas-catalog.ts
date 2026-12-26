import type { AtlasCrossCuttingTag, AtlasEdgeRelation, AtlasLayer } from "./atlas.js";

export interface AtlasLayerMeta {
  id: AtlasLayer;
  label: string;
  subtitle: string;
  description: string;
}

export interface AtlasCrossCuttingTagMeta {
  id: AtlasCrossCuttingTag;
  label: string;
  hashtag: string;
  perspective: string;
  example: string;
}

export interface AtlasCanonicalTopic {
  id: string;
  layer: AtlasLayer;
  pillar: string;
  title: string;
  keywords: readonly string[];
  decisionBoundary: string;
  tags: readonly AtlasCrossCuttingTag[];
}

export interface AtlasCanonicalEdge {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  relationType: AtlasEdgeRelation;
  tag: AtlasCrossCuttingTag | null;
  note: string;
}

export const ATLAS_LAYERS: readonly AtlasLayerMeta[] = [
  {
    id: "L1",
    label: "L1 · 문제 정의와 접점",
    subtitle: "Why & Who",
    description: "사용자·비즈니스 문제 프레이밍, UI/UX 원리, 개발자 경험(DX)",
  },
  {
    id: "L2",
    label: "L2 · 기술 코어",
    subtitle: "What & How",
    description: "컴퓨팅·네트워크, 아키텍처, 클라이언트, 데이터, 인프라/SRE, 보안, AI",
  },
  {
    id: "L3",
    label: "L3 · 사회-기술 시스템, 조직과 실행",
    subtitle: "Where & With Whom",
    description: "조직-아키텍처 정렬, 거버넌스·변경 통제, SDLC/부채, 협업·운영 문화",
  },
] as const;

export const ATLAS_CROSS_CUTTING_TAGS: readonly AtlasCrossCuttingTagMeta[] = [
  {
    id: "performance",
    label: "성능",
    hashtag: "#성능",
    perspective: "지연·처리량·자원 효율 관점",
    example: "체감 성능(L1) ↔ DB 인덱스·네트워크(L2) ↔ 캐파·배포 계획(L3)",
  },
  {
    id: "resilience",
    label: "복원력",
    hashtag: "#복원력",
    perspective: "장애 예방·격리·복구 관점",
    example: "에러 복구 UX(L1) ↔ 서킷 브레이커·멱등성·DR(L2) ↔ 회고·변경 통제(L3)",
  },
  {
    id: "cost",
    label: "비용",
    hashtag: "#비용",
    perspective: "인프라·AI 토큰·개발 및 유지보수 공수",
    example: "MVP ROI(L1) ↔ 클라우드·AI 추론 비용(L2) ↔ 예산·외주 공수(L3)",
  },
  {
    id: "tradeoff",
    label: "트레이드오프",
    hashtag: "#트레이드오프",
    perspective: "정답 없는 선택의 장단점·전제 조건",
    example: "사용성 vs 보안(L1/L2), 일관성 vs 가용성(L2), 표준화 vs 자율성(L3)",
  },
  {
    id: "compliance",
    label: "규제·감사",
    hashtag: "#규제·감사",
    perspective: "법규·보안·내부 통제 제약 추적",
    example: "개인정보 동의 흐름(L1) ↔ 암호화·망분리·감사 로그(L2) ↔ 심의·변경 승인(L3)",
  },
  {
    id: "automation",
    label: "자동화",
    hashtag: "#자동화",
    perspective: "반복 작업·휴먼 에러 제거 관점",
    example: "DX 셀프 서비스(L1) ↔ CI/CD·IaC·AI 하네스(L2) ↔ 온보딩·영향도 점검(L3)",
  },
] as const;

export const ATLAS_CROSS_CUTTING_TAG_MAP: ReadonlyMap<
  AtlasCrossCuttingTag,
  AtlasCrossCuttingTagMeta
> = new Map(ATLAS_CROSS_CUTTING_TAGS.map((item) => [item.id, item]));

export const ATLAS_CANONICAL_TOPICS: readonly AtlasCanonicalTopic[] = [
  // L1. 상위 층: 문제 정의와 접점 (Why & Who) — 5 topics
  {
    id: "l1-problem-framing",
    layer: "L1",
    pillar: "Design Thinking & 문제 정의",
    title: "문제 프레이밍 · 탐색",
    keywords: [
      "더블 다이아몬드",
      "JTBD(Jobs-to-be-Done)",
      "사용자 여정 지도",
      "가설 수립·검증",
      "비기능 요구사항 도출",
    ],
    decisionBoundary: "우리가 풀려는 문제가 기술적 한계인가, 사용자·비즈니스 문제인가?",
    tags: ["tradeoff", "cost"],
  },
  {
    id: "l1-value-validation",
    layer: "L1",
    pillar: "Design Thinking & 문제 정의",
    title: "가치 검증 · 우선순위",
    keywords: [
      "핵심 지표(North Star, Funnel, Retention)",
      "실험 설계(A/B 테스트)",
      "MVP 범위 설정",
      "ROI·기회비용 분석",
    ],
    decisionBoundary: "최소 구현으로 가설을 검증하는 방법과 지금 만들지 말아야 할 범위는?",
    tags: ["cost", "tradeoff"],
  },
  {
    id: "l1-ux-cognitive-load",
    layer: "L1",
    pillar: "UI/UX 원리",
    title: "인지 부하 · 인터랙션",
    keywords: [
      "정보 구조(IA)",
      "어포던스(Affordance)",
      "멘탈 모델",
      "상태 전이(로딩·빈 상태·에러·복구)",
      "체감 성능(Perceived Performance)",
    ],
    decisionBoundary: "시스템 지연·오류가 사용자에게 어떻게 보이며 안전하게 복구할 수 있는가?",
    tags: ["performance", "resilience"],
  },
  {
    id: "l1-design-system-a11y",
    layer: "L1",
    pillar: "UI/UX 원리",
    title: "디자인 시스템 · 접근성",
    keywords: [
      "디자인 토큰",
      "UI 컴포넌트 계약(Contract)",
      "접근성(A11y)",
      "다국어·반응형 제약 이해",
    ],
    decisionBoundary: "디자인 의도를 해치지 않으면서 구현 일관성과 유지보수성을 지키는 경계는?",
    tags: ["tradeoff", "compliance"],
  },
  {
    id: "l1-dx-api-usability",
    layer: "L1",
    pillar: "DX (개발자 경험)",
    title: "내부 도구 · API 사용성",
    keywords: [
      "API/SDK/CLI 일관성",
      "명확한 에러 규격",
      "골든 패스(Golden Path)",
      "셀프 서비스 포털",
      "보일러플레이트 절감",
    ],
    decisionBoundary: "다른 개발자가 문서 없이도 실수하지 않고 안전하게 쓸 수 있는 인터페이스인가?",
    tags: ["automation", "tradeoff"],
  },

  // L2. 중심 층: 기술 코어 (What & How) — 16 topics
  {
    id: "l2-os-runtime-concurrency",
    layer: "L2",
    pillar: "1. 컴퓨팅 & 네트워크 기초",
    title: "OS · 런타임 · 동시성",
    keywords: [
      "프로세스·스레드",
      "메모리 관리·GC",
      "가상 메모리",
      "I/O 모델(Blocking/Non-blocking, epoll)",
      "락·경합·데드락",
    ],
    decisionBoundary: "병목이 CPU, 메모리, 디스크 I/O, 동시성 경합 중 어디에서 발생하는가?",
    tags: ["performance", "resilience"],
  },
  {
    id: "l2-network-protocol",
    layer: "L2",
    pillar: "1. 컴퓨팅 & 네트워크 기초",
    title: "네트워크 · 프로토콜",
    keywords: [
      "TCP/IP",
      "HTTP/1.1~3",
      "TLS 핸드셰이크",
      "DNS",
      "L4/L7 로드밸런싱",
      "리버스 프록시",
      "타임아웃·커넥션 풀",
    ],
    decisionBoundary: "네트워크 지연·패킷 유실·재시도 상황에서 커넥션과 스레드가 고갈되지 않는가?",
    tags: ["performance", "resilience"],
  },
  {
    id: "l2-data-structures-algorithms",
    layer: "L2",
    pillar: "1. 컴퓨팅 & 네트워크 기초",
    title: "자료구조 · 알고리즘",
    keywords: [
      "시간·공간 복잡도",
      "해시·트리·그래프",
      "저장소 구조(B-Tree, LSM-Tree)",
      "병렬·비동기 스케줄링",
    ],
    decisionBoundary: "데이터 규모와 읽기·쓰기 접근 패턴에 맞는 자료구조와 비용 구조인가?",
    tags: ["performance", "cost"],
  },
  {
    id: "l2-code-module-design",
    layer: "L2",
    pillar: "2. 소프트웨어 설계 & 아키텍처",
    title: "코드 · 모듈 설계",
    keywords: [
      "OOP/FP",
      "SOLID",
      "결합도·응집도",
      "헥사고날(Ports & Adapters)",
      "도메인 주도 설계(DDD)",
      "공통 프레임워크 설계",
    ],
    decisionBoundary: "변경 빈도가 높은 영역과 안정적인 코어 영역의 의존성 방향이 올바른가?",
    tags: ["tradeoff"],
  },
  {
    id: "l2-distributed-integration",
    layer: "L2",
    pillar: "2. 소프트웨어 설계 & 아키텍처",
    title: "분산 시스템 · 통합 패턴",
    keywords: [
      "CAP·결과적 일관성",
      "멱등성(Idempotency)",
      "Saga·Outbox 패턴",
      "이벤트 드리븐(EDA)",
      "API Gateway·BFF·MCI/EAI/ESB",
    ],
    decisionBoundary: "부분 실패가 일상인 분산 환경에서 정합성과 가용성 중 무엇을 우선할 것인가?",
    tags: ["resilience", "tradeoff"],
  },
  {
    id: "l2-legacy-modernization",
    layer: "L2",
    pillar: "2. 소프트웨어 설계 & 아키텍처",
    title: "레거시 현대화 · 아키텍처 평가",
    keywords: [
      "Strangler Fig",
      "Anti-Corruption Layer(ACL)",
      "C4 모델",
      "품질 속성 트레이드오프(ATAM)",
      "모듈러 모놀리스 vs MSA",
    ],
    decisionBoundary: "운영 중인 시스템을 멈추지 않고 점진적으로 경계를 분리·전환할 수 있는가?",
    tags: ["tradeoff", "cost", "resilience"],
  },
  {
    id: "l2-client-rendering-state",
    layer: "L2",
    pillar: "3. 클라이언트 & 프론트엔드",
    title: "렌더링 · 상태 아키텍처",
    keywords: [
      "브라우저·네이티브 렌더링 파이프라인",
      "CSR/SSR/RSC",
      "서버·클라이언트 상태 분리",
      "낙관적 업데이트",
      "오프라인 동기화",
    ],
    decisionBoundary: "상태의 단일 진실 공급원(SSOT)을 어디에 두고 동기화 복잡도를 통제할 것인가?",
    tags: ["performance", "tradeoff"],
  },
  {
    id: "l2-client-perf-compatibility",
    layer: "L2",
    pillar: "3. 클라이언트 & 프론트엔드",
    title: "클라이언트 성능 · 호환성",
    keywords: [
      "Core Web Vitals",
      "번들·리소스 최적화",
      "메모리 누수",
      "앱-서버 API 버저닝",
      "하위 호환성 유지",
    ],
    decisionBoundary: "구버전 클라이언트와 저사양 환경에서도 기능과 성능이 안전하게 유지되는가?",
    tags: ["performance", "resilience"],
  },
  {
    id: "l2-rdbms-operations",
    layer: "L2",
    pillar: "4. 데이터 & 스토리지",
    title: "RDBMS 내부 · 무중단 운영",
    keywords: [
      "ACID·트랜잭션 격리 수준(MVCC)",
      "실행 계획·인덱스 튜닝",
      "락 경합 분석",
      "파티셔닝·샤딩",
      "무중단 DDL/DML",
    ],
    decisionBoundary:
      "트래픽이 흐르는 상태에서 스키마 변경과 대용량 처리가 락 장애를 유발하지 않는가?",
    tags: ["performance", "resilience"],
  },
  {
    id: "l2-cache-nosql-pipeline",
    layer: "L2",
    pillar: "4. 데이터 & 스토리지",
    title: "캐시 · NoSQL · 파이프라인",
    keywords: [
      "캐시 전략(Look-Aside, Write-Through, 무효화)",
      "NoSQL·검색엔진·벡터 DB",
      "배치(Chunk) vs 스트리밍(CDC)",
    ],
    decisionBoundary: "데이터 신선도(Freshness), 처리량, 저장 비용 사이의 최적 균형점은 어디인가?",
    tags: ["performance", "cost", "tradeoff"],
  },
  {
    id: "l2-deploy-automation",
    layer: "L2",
    pillar: "5. 인프라, 플랫폼 & SRE",
    title: "배포 · 환경 자동화",
    keywords: [
      "클라우드·온프레미스·하이브리드",
      "컨테이너·Kubernetes",
      "CI/CD",
      "IaC",
      "무중단 배포(Blue-Green, Canary)",
      "환경 패리티",
    ],
    decisionBoundary: "사람의 수작업 없이 동일한 환경을 재현하고 안전하게 배포·롤백할 수 있는가?",
    tags: ["automation", "resilience", "cost"],
  },
  {
    id: "l2-observability-resilience",
    layer: "L2",
    pillar: "5. 인프라, 플랫폼 & SRE",
    title: "관측 가능성 · 복원력",
    keywords: [
      "Logging·Metrics·Tracing(OpenTelemetry)",
      "SLI/SLO·에러 버짓",
      "P95/P99 지연",
      "서킷 브레이커·Rate Limit·DR",
    ],
    decisionBoundary:
      "장애를 사용자보다 먼저 인지하고 연쇄 장애를 차단해 목표 시간(RTO/RPO) 내 복구할 수 있는가?",
    tags: ["resilience", "performance"],
  },
  {
    id: "l2-auth-data-protection",
    layer: "L2",
    pillar: "6. 보안 & 컴플라이언스",
    title: "인증·인가 · 데이터 보호",
    keywords: [
      "OAuth 2.0/OIDC",
      "JWT·세션 격리",
      "RBAC/ABAC",
      "Zero Trust",
      "전송/저장 암호화·키 관리(KMS)",
      "개인정보·민감정보 보호",
    ],
    decisionBoundary:
      "최소 권한 원칙이 지켜지며 키·토큰·민감 데이터가 유출돼도 피해 반경이 격리되는가?",
    tags: ["compliance", "resilience", "tradeoff"],
  },
  {
    id: "l2-infra-supply-compliance",
    layer: "L2",
    pillar: "6. 보안 & 컴플라이언스",
    title: "인프라·공급망 · 규제 대응",
    keywords: [
      "망분리·방화벽·접근 통제",
      "OWASP Top 10",
      "SBOM·오픈소스 공급망 보안",
      "감사 로그·보안 심의·법규 준수",
    ],
    decisionBoundary: "보안 규제와 감사 요건을 사후 대응이 아니라 설계 단계의 제약으로 녹여냈는가?",
    tags: ["compliance", "automation"],
  },
  {
    id: "l2-ai-context-agent",
    layer: "L2",
    pillar: "7. AI 엔지니어링",
    title: "컨텍스트 · 에이전트 아키텍처",
    keywords: [
      "컨텍스트 엔지니어링",
      "RAG·하이브리드 검색",
      "에이전트 오케스트레이션·하네스(Harness)",
      "도구 연동(MCP)",
      "메모리 설계",
    ],
    decisionBoundary: "비결정적 모델에 어떤 컨텍스트와 도구 권한을 주어야 일관된 결과를 얻는가?",
    tags: ["automation", "cost", "tradeoff"],
  },
  {
    id: "l2-ai-eval-ops-sdlc",
    layer: "L2",
    pillar: "7. AI 엔지니어링",
    title: "AI 평가 · 운영 · SDLC 통합",
    keywords: [
      "자동 평가(Eval)·벤치마크",
      "가드레일·환각 통제",
      "모델 라우팅·추론 최적화(지연/비용)",
      "AI 보조 코딩·리뷰·문서화",
    ],
    decisionBoundary: "AI 출력의 품질·보안·비용을 정량적으로 검증하고 통제할 안전장치가 있는가?",
    tags: ["cost", "automation", "compliance"],
  },

  // L3. 기반 층: 사회-기술 시스템, 조직과 실행 (Where & With Whom) — 7 topics
  {
    id: "l3-org-arch-alignment",
    layer: "L3",
    pillar: "1. 사회-기술 시스템 & 조직",
    title: "조직-아키텍처 정렬",
    keywords: [
      "콘웨이의 법칙(Conway's Law)",
      "역콘웨이 기동",
      "팀 토폴로지(Stream-aligned, Platform 등)",
      "시스템 소유권·경계",
    ],
    decisionBoundary:
      "현재 조직의 의사소통 구조가 목표 아키텍처의 병목이나 결합을 강제하고 있지 않은가?",
    tags: ["tradeoff"],
  },
  {
    id: "l3-enterprise-rnr-stakeholders",
    layer: "L3",
    pillar: "1. 사회-기술 시스템 & 조직",
    title: "엔터프라이즈 R&R · 이해관계자",
    keywords: [
      "현업·기획·구축(SI)·운영(SM)·인프라·보안 간 책임 경계",
      "벤더·외주 협업 구조",
      "사일로 간 인터페이스 합의",
    ],
    decisionBoundary:
      "부서·벤더 경계를 넘는 변경에서 책임 공백(Hand-off)과 대기 시간을 어떻게 줄일 것인가?",
    tags: ["cost", "tradeoff"],
  },
  {
    id: "l3-change-risk-control",
    layer: "L3",
    pillar: "2. 거버넌스 & 변경 통제",
    title: "변경 관리 · 리스크 통제",
    keywords: [
      "변경 관리(Change Management)·배포 승인 절차",
      "변경 영향도 분석",
      "롤백 계획",
      "IT 감사·컴플라이언스",
      "예산 단위 정렬",
    ],
    decisionBoundary: "안전한 통제 절차를 지키면서도 납기와 배포 민첩성을 해치지 않는 균형점은?",
    tags: ["compliance", "resilience", "cost"],
  },
  {
    id: "l3-tech-standard-governance",
    layer: "L3",
    pillar: "2. 거버넌스 & 변경 통제",
    title: "기술 표준 · 플랫폼 거버넌스",
    keywords: [
      "전사 아키텍처 표준(EA)",
      "공통 프레임워크 통제 강도(강제 vs 가이드)",
      "예외 승인 프로세스",
      "기술 도입 심의",
    ],
    decisionBoundary:
      "어디까지 중앙 표준으로 통제하고 어디부터 도메인 팀에 자율성을 위임할 것인가?",
    tags: ["tradeoff", "compliance"],
  },
  {
    id: "l3-sdlc-test-strategy",
    layer: "L3",
    pillar: "3. 엔지니어링 프로세스 & 품질",
    title: "SDLC · 테스트 전략",
    keywords: [
      "요구사항·스펙 명세",
      "테스트 피라미드·계약 테스트·회귀 테스트",
      "코드 리뷰 기준",
      "릴리스·핫픽스 전략",
    ],
    decisionBoundary: "결함을 운영 환경 이전 단계에서 가장 낮은 비용으로 걸러내는 검증 체계인가?",
    tags: ["automation", "resilience", "cost"],
  },
  {
    id: "l3-decision-tech-debt",
    layer: "L3",
    pillar: "3. 엔지니어링 프로세스 & 품질",
    title: "의사결정 · 기술 부채",
    keywords: [
      "아키텍처 의사결정 기록(ADR)",
      "RFC 프로세스",
      "기술 부채 가시화·상환 기준",
      "레거시 퇴역(Deprecation) 전략",
    ],
    decisionBoundary: "당장의 속도를 위해 진 빚의 이자와 상환 시점을 팀과 이해관계자가 합의했는가?",
    tags: ["tradeoff", "cost"],
  },
  {
    id: "l3-knowledge-ops-culture",
    layer: "L3",
    pillar: "4. 협업, 지식 자산화 & 문화",
    title: "지식 관리 · 운영 문화",
    keywords: [
      "아키텍처·운영 문서화(Wiki/Vault)",
      "인수인계·온보딩 체계",
      "비난 없는 회고(Blameless Postmortem)",
      "장애 커뮤니케이션",
    ],
    decisionBoundary:
      "특정 개인이 없어도 시스템이 운영되고 장애 경험이 조직의 재발 방지 자산으로 남는가?",
    tags: ["resilience", "automation"],
  },
] as const;

export const ATLAS_CANONICAL_TOPIC_MAP: ReadonlyMap<string, AtlasCanonicalTopic> = new Map(
  ATLAS_CANONICAL_TOPICS.map((topic) => [topic.id, topic]),
);

export const ATLAS_CANONICAL_EDGES: readonly AtlasCanonicalEdge[] = [
  // #성능 (Performance) cross-layer links
  {
    id: "edge-perf-l1-ux-l2-rdbms",
    sourceNodeId: "l1-ux-cognitive-load",
    targetNodeId: "l2-rdbms-operations",
    relationType: "cross_cutting",
    tag: "performance",
    note: "체감 성능(L1) ↔ DB 인덱스·실행 계획 튜닝(L2)",
  },
  {
    id: "edge-perf-l1-ux-l2-net",
    sourceNodeId: "l1-ux-cognitive-load",
    targetNodeId: "l2-network-protocol",
    relationType: "cross_cutting",
    tag: "performance",
    note: "체감 성능(L1) ↔ 네트워크 지연·커넥션 풀(L2)",
  },
  {
    id: "edge-perf-l2-rdbms-l3-change",
    sourceNodeId: "l2-rdbms-operations",
    targetNodeId: "l3-change-risk-control",
    relationType: "cross_cutting",
    tag: "performance",
    note: "무중단 DDL·락 튜닝(L2) ↔ 캐파·배포 승인 계획(L3)",
  },
  {
    id: "edge-perf-l2-client-l2-os",
    sourceNodeId: "l2-client-perf-compatibility",
    targetNodeId: "l2-os-runtime-concurrency",
    relationType: "related",
    tag: "performance",
    note: "엔드투엔드 응답 지연 최적화",
  },
  {
    id: "edge-perf-l2-ds-l2-rdbms",
    sourceNodeId: "l2-data-structures-algorithms",
    targetNodeId: "l2-rdbms-operations",
    relationType: "prerequisite",
    tag: "performance",
    note: "B-Tree/LSM-Tree 저장소 구조 이해",
  },
  {
    id: "edge-perf-l2-cache-l2-rdbms",
    sourceNodeId: "l2-cache-nosql-pipeline",
    targetNodeId: "l2-rdbms-operations",
    relationType: "related",
    tag: "performance",
    note: "읽기 부하 분산과 캐시 무효화 균형",
  },

  // #복원력 (Resilience) cross-layer links
  {
    id: "edge-res-l1-ux-l2-obs",
    sourceNodeId: "l1-ux-cognitive-load",
    targetNodeId: "l2-observability-resilience",
    relationType: "cross_cutting",
    tag: "resilience",
    note: "에러 복구 UX(L1) ↔ 서킷 브레이커·DR·RTO/RPO(L2)",
  },
  {
    id: "edge-res-l2-dist-l2-obs",
    sourceNodeId: "l2-distributed-integration",
    targetNodeId: "l2-observability-resilience",
    relationType: "related",
    tag: "resilience",
    note: "부분 실패·멱등성 ↔ 연쇄 장애 차단",
  },
  {
    id: "edge-res-l2-obs-l3-culture",
    sourceNodeId: "l2-observability-resilience",
    targetNodeId: "l3-knowledge-ops-culture",
    relationType: "cross_cutting",
    tag: "resilience",
    note: "관측·장애 대응(L2) ↔ 비난 없는 회고·재발 방지(L3)",
  },
  {
    id: "edge-res-l2-obs-l3-change",
    sourceNodeId: "l2-observability-resilience",
    targetNodeId: "l3-change-risk-control",
    relationType: "cross_cutting",
    tag: "resilience",
    note: "롤백·복구 목표(L2) ↔ 변경 통제·영향도 분석(L3)",
  },

  // #비용 (FinOps) cross-layer links
  {
    id: "edge-cost-l1-value-l2-ai-ops",
    sourceNodeId: "l1-value-validation",
    targetNodeId: "l2-ai-eval-ops-sdlc",
    relationType: "cross_cutting",
    tag: "cost",
    note: "MVP ROI(L1) ↔ AI 추론·토큰 비용 최적화(L2)",
  },
  {
    id: "edge-cost-l1-value-l2-cache",
    sourceNodeId: "l1-value-validation",
    targetNodeId: "l2-cache-nosql-pipeline",
    relationType: "cross_cutting",
    tag: "cost",
    note: "MVP ROI(L1) ↔ 저장·처리 비용 균형(L2)",
  },
  {
    id: "edge-cost-l2-modern-l3-rnr",
    sourceNodeId: "l2-legacy-modernization",
    targetNodeId: "l3-enterprise-rnr-stakeholders",
    relationType: "cross_cutting",
    tag: "cost",
    note: "현대화 전환 비용(L2) ↔ 예산·외주/SI 공수 정렬(L3)",
  },

  // #트레이드오프 (Trade-off) cross-layer links
  {
    id: "edge-to-l1-frame-l2-code",
    sourceNodeId: "l1-problem-framing",
    targetNodeId: "l2-code-module-design",
    relationType: "applies_to",
    tag: "tradeoff",
    note: "문제 프레이밍(L1) ↔ 도메인 경계·모듈 설계(L2)",
  },
  {
    id: "edge-to-l1-a11y-l2-auth",
    sourceNodeId: "l1-design-system-a11y",
    targetNodeId: "l2-auth-data-protection",
    relationType: "tradeoff",
    tag: "tradeoff",
    note: "사용성(L1) vs 보안·재인증 마찰(L2)",
  },
  {
    id: "edge-to-l2-code-l2-dist",
    sourceNodeId: "l2-code-module-design",
    targetNodeId: "l2-distributed-integration",
    relationType: "prerequisite",
    tag: "tradeoff",
    note: "모듈 경계 응집도 ↔ 분산 서비스 경계·일관성",
  },
  {
    id: "edge-to-l2-dist-l3-org",
    sourceNodeId: "l2-distributed-integration",
    targetNodeId: "l3-org-arch-alignment",
    relationType: "cross_cutting",
    tag: "tradeoff",
    note: "MSA/분산 경계(L2) ↔ 콘웨이의 법칙·팀 토폴로지(L3)",
  },
  {
    id: "edge-to-l2-modern-l3-debt",
    sourceNodeId: "l2-legacy-modernization",
    targetNodeId: "l3-decision-tech-debt",
    relationType: "cross_cutting",
    tag: "tradeoff",
    note: "아키텍처 평가(L2) ↔ ADR·기술 부채 상환 합의(L3)",
  },
  {
    id: "edge-to-l2-code-l3-std",
    sourceNodeId: "l2-code-module-design",
    targetNodeId: "l3-tech-standard-governance",
    relationType: "cross_cutting",
    tag: "tradeoff",
    note: "공통 프레임워크 표준화 vs 도메인 팀 자율성(L3)",
  },

  // #규제·감사 (Compliance) cross-layer links
  {
    id: "edge-comp-l1-frame-l2-auth",
    sourceNodeId: "l1-problem-framing",
    targetNodeId: "l2-auth-data-protection",
    relationType: "cross_cutting",
    tag: "compliance",
    note: "개인정보 동의·비기능 요구(L1) ↔ 암호화·접근 격리(L2)",
  },
  {
    id: "edge-comp-l2-auth-l2-infra-sec",
    sourceNodeId: "l2-auth-data-protection",
    targetNodeId: "l2-infra-supply-compliance",
    relationType: "related",
    tag: "compliance",
    note: "인증·보호 설계 ↔ 망분리·감사 로그·SBOM",
  },
  {
    id: "edge-comp-l2-infra-sec-l3-change",
    sourceNodeId: "l2-infra-supply-compliance",
    targetNodeId: "l3-change-risk-control",
    relationType: "cross_cutting",
    tag: "compliance",
    note: "보안 심의·규제 요건(L2) ↔ 배포 승인·IT 감사(L3)",
  },

  // #자동화 (Automation) cross-layer links
  {
    id: "edge-auto-l1-dx-l2-deploy",
    sourceNodeId: "l1-dx-api-usability",
    targetNodeId: "l2-deploy-automation",
    relationType: "cross_cutting",
    tag: "automation",
    note: "DX 셀프 서비스·골든 패스(L1) ↔ CI/CD·IaC 자동화(L2)",
  },
  {
    id: "edge-auto-l1-dx-l2-ai-agent",
    sourceNodeId: "l1-dx-api-usability",
    targetNodeId: "l2-ai-context-agent",
    relationType: "cross_cutting",
    tag: "automation",
    note: "도구 인터페이스 규격(L1) ↔ MCP·에이전트 하네스(L2)",
  },
  {
    id: "edge-auto-l2-deploy-l3-sdlc",
    sourceNodeId: "l2-deploy-automation",
    targetNodeId: "l3-sdlc-test-strategy",
    relationType: "cross_cutting",
    tag: "automation",
    note: "배포 파이프라인(L2) ↔ 테스트 피라미드·회귀 검증(L3)",
  },
  {
    id: "edge-auto-l2-ai-eval-l3-sdlc",
    sourceNodeId: "l2-ai-eval-ops-sdlc",
    targetNodeId: "l3-sdlc-test-strategy",
    relationType: "related",
    tag: "automation",
    note: "AI 보조 리뷰·Eval(L2) ↔ 코드 리뷰·품질 게이트(L3)",
  },
  {
    id: "edge-auto-l2-ai-agent-l3-culture",
    sourceNodeId: "l2-ai-context-agent",
    targetNodeId: "l3-knowledge-ops-culture",
    relationType: "cross_cutting",
    tag: "automation",
    note: "컨텍스트·메모리(L2) ↔ 문서화·온보딩 체계(L3)",
  },
  {
    id: "edge-rel-l2-client-l2-net",
    sourceNodeId: "l2-client-rendering-state",
    targetNodeId: "l2-network-protocol",
    relationType: "related",
    tag: "performance",
    note: "CSR/SSR/RSC·낙관적 업데이트 ↔ HTTP/TLS·타임아웃",
  },
  {
    id: "edge-rel-l2-client-l2-compat",
    sourceNodeId: "l2-client-rendering-state",
    targetNodeId: "l2-client-perf-compatibility",
    relationType: "related",
    tag: "tradeoff",
    note: "렌더링/상태 전략 ↔ Core Web Vitals·하위 호환성",
  },
] as const;
