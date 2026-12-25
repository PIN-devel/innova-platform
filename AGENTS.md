# AI 에이전트 공용 지침

이 파일은 저장소 전체에 적용된다. `apps/web/AGENTS.md`, `apps/api-gateway/AGENTS.md`, `services/auth/AGENTS.md`, `services/learning/AGENTS.md`, `services/finance/AGENTS.md`, `services/ai/AGENTS.md`는 각 앱/서비스를 작업할 때 이 지침에 추가로 적용된다. 저장소 루트에서 AI 에이전트를 시작했다면 해당 앱/서비스를 수정하기 전에 그 대상의 `AGENTS.md`를 직접 읽는다.

## 저장소와 작업 원칙

- 이 저장소는 pnpm 워크스페이스다. `apps/web`은 React 웹 앱, `apps/api-gateway`는 APISIX 게이트웨이, `services/auth`는 분리된 인증/회원 마이크로서비스(Cloud Run), `services/learning`은 분리된 학습(Exam & Curriculum) 마이크로서비스(Cloud Run), `services/finance`는 분리된 개인 금융(MOTIFIN) 마이크로서비스(Cloud Run), `services/ai`는 분리된 AI(K-EXAONE 2.5 PoC) 마이크로서비스(Cloud Run), `packages/contracts`는 공유 Zod 스키마, `packages/auth-kit`은 Fastify 인증 공통 킷이다.
- **MSA Database-per-Service 원칙**: 각 마이크로서비스(`services/*`)는 자신이 소유한 전용 데이터베이스(`innova_auth`, `innova_learning`, `innova_finance` 등)에만 접속하며, 다른 마이크로서비스의 데이터베이스에 직접 접속(읽기 전용 포함)하거나 테이블·외래키(FK)·SQL 잠금을 공유하지 않는다([ADR-0004](docs/adr/0004-split-domain-services-into-packages.md)). 타 도메인 데이터의 조회·검증·변경은 반드시 소유 서비스의 HTTP API를 호출하고, 다중 서비스에 걸친 상태 변경이 필요한 경우 보상 트랜잭션(망취소)으로 원자성을 보호한다.
- **서버리스 캐시·분산 락·Push 이벤트 전파**: Scale-to-Zero를 유지하는 Upstash Redis REST(`CacheStore`, `DistributedLock`)와 Cloud Pub/Sub Push(1:N Fan-out 및 DLQ, 로컬 `EVENT_SUBSCRIBER_URLS` HTTP Fan-out 폴백)를 사용하며(`@innova/auth-kit`, [ADR-0005](docs/adr/0005-adopt-serverless-cache-distributed-lock-and-pubsub-eda.md)), `/internal/events/*` 엔드포인트는 APISIX 공개 라우트에 노출하지 않는다.
- **Cloud Run Zero Trust IAM**: 백엔드 4개 서비스(`innova-auth-api`, `innova-learning-api`, `innova-finance-api`, `innova-ai-api`)는 `--no-allow-unauthenticated`로 배포하여 `*.run.app` 직접 호출을 IAM 레벨(`403`)에서 차단한다. 퍼블릭 진입점인 `innova-api-gateway`(`UPSTREAM_IAM_AUTH=true`)와 서비스 간 호출(`GCP_IAM_AUTH_ENABLED=true` 또는 Cloud Run `K_SERVICE` + HTTPS 자동 감지)은 GCP 메타데이터 OIDC ID 토큰(`X-Serverless-Authorization`)과 최소 권한 `roles/run.invoker` 바인딩을 사용하며, 로컬·`docker-compose.yml` 환경에서는 IAM 토큰 조회가 비활성화된다.
- 의존성 설치와 공통 검증은 저장소 루트에서 `pnpm`으로 실행한다. 패키지 매니저나 잠금 파일을 임의로 바꾸지 않는다.
- 작업 전에 관련 코드와 기존 수정 사항을 확인한다. 이미 있는 수정 사항을 보존하고, 요청과 무관한 파일은 수정하지 않는다.
- API 요청과 응답의 형태를 바꿀 때는 `packages/contracts`를 기준으로 `@innova/web`과 각 서비스(`services/*`)의 사용처를 함께 확인한다. 공유 계약을 변경한 뒤에는 루트에서 `pnpm build` 또는 `pnpm typecheck`로 패키지들을 검증한다.
- **운영(Production) 자격증명 조회 및 노출 전면 금지**:
  - Neon MCP(예: `get_connection_string` 등), 클라우드 CLI, REST API 등을 사용하여 운영(`production`) 브랜치나 운영 환경의 데이터베이스 Connection string, 비밀번호, 서비스 계정 키 등 민감 자격증명을 AI 에이전트가 직접 조회·취득·저장하는 행위를 엄격히 금지한다.
  - Connection string, API 키, 비밀번호 등 모든 비밀 정보를 터미널 명령어의 인라인 인자(`DATABASE_URL=... <cmd>`), 쿼리스트링, 코드, 일회성 스크립트, 대화, 로그, PR, Linear에 평문으로 전달하거나 노출하는 행위를 엄격히 금지한다.
  - 로컬 환경의 DB 연결 및 검증은 오직 사용자가 직접 확인하고 설정한 로컬 `.env` 파일의 `dev` 브랜치 Connection string만을 사용해야 한다.
- **운영(Production) 마이그레이션 및 DB 변경의 배포 파이프라인(CI/CD) 독점 원칙**:
  - 운영 데이터베이스의 스키마 마이그레이션(`db:migrate`) 및 상태 변경은 로컬 환경이나 AI 에이전트의 터미널/임시 스크립트에서 직접 실행할 수 없으며, 반드시 검증된 GitHub Actions CI/CD 파이프라인(`.github/workflows/deploy-production.yml`)의 격리된 러너에서 암호화된 GitHub Secrets를 통해서만 안전하게 수행되어야 한다.
- 실제 학습 은행의 문제·정답·해설과 사용자 데이터는 저장소나 테스트 fixture에 넣지 않는다. 검증에는 합성 데이터를 사용한다.
- 완료 시 변경 내용, 실행한 검증과 그 결과, 남은 제약을 간결하게 보고한다.

## 외부 리소스·의존성 최신성 및 보안 원칙

- **학습 데이터 기반 버전 추측 엄격 금지**: GitHub Actions(`uses: ...@vX`), 컨테이너 베이스 이미지, npm 패키지 의존성, 런타임 환경 등을 새로 도입하거나 수정할 때 AI 모델의 과거 사전학습 데이터에만 의존하여 오래된 버전을 관성적으로 작성하는 행위를 엄격히 금지한다.
- **최신 안정 버전 및 EOL/Deprecation 정책 실시간 조회 필수**:
  - 외부 액션이나 도구를 지정할 때는 반드시 CLI(`gh release view`, `npm view` 등), 릴리스 정보, 공식 문서 또는 웹 검색을 통해 **현재 유지보수 중인 최신 안정(Stable) 메이저 버전**과 **런타임 지원 중단(EOL/Deprecation) 공지**를 직접 확인한다.
  - GitHub Actions의 경우 러너의 Node.js 런타임 지원 정책(예: Node.js 20 지원 중단에 따른 Node.js 24 호환 메이저 버전 채택) 및 최신 보안 패치를 사전에 검증하여, 구버전 런타임 강제 실행 경고나 보안 사고가 유발되지 않도록 한다.
- **토큰 절감을 이유로 한 검증 생략 금지**: 버전 확인, 마이그레이션 변경점 점검, 보안 권고사항 확인 시 토큰 소모를 피하기 위해 조회를 생략하고 임의의 구버전이나 과거 학습된 낡은 문법을 사용하는 행위를 일절 금지한다.

## 필요한 문서만 읽기

- 아래 표에서 작업에 해당하는 문서만 읽는다. 같은 세션에서 내용이 바뀌지 않은 문서를 다시 읽거나 측정 기록을 기본 문맥에 넣지 않는다.
- 검색은 경로·키워드부터 좁히고 필요한 절만 읽는다. 원격 정보는 작업 전 한 번 확인하고, 쓰기·병합 직전에 달라질 수 있는 상태만 다시 확인한다.

| 작업 | 추가 기준 |
| --- | --- |
| 문서 작성·이동·명명·정책 채택 | [문서 정책](docs/documentation-policy.md) |
| 여러 단계의 조사·구현·검증·전달 절차 설계 | [AI 작업 흐름](docs/ai-workflow.md) |
| 브랜치·PR·릴리스·정리 | [Git 운영](docs/git-workflow.md) |
| Node.js 런타임 버전 업데이트 | [Node.js 버전 업데이트 기준](docs/node-version-upgrade.md) |
| Linear 조회·생성·분류·갱신·종료, 기술 부채 Triage·범위 방화벽 | [Linear 운영](docs/linear-workflow.md) |
| DB 스키마·migration 변경, 신규 테이블 메타 설계, 복구 준비 | [DB 스키마 변경과 복구 지침](docs/database-migrations.md) |
| 백업·복원, RPO/RTO, 도메인별 격리 복구, 신규 유일 원본 게이트 | [백업·복원 및 도메인별 복구 기준](docs/backup-and-recovery.md) |
| 개인 데이터 도메인의 접근·세션·오류/로그·보존 경계 및 검증 행렬 | [개인 데이터 경계 기준](docs/personal-data-boundaries.md) |
| 중대 아키텍처 결정 확인·작성, 설계 변경 맥락 | `docs/adr/` 내 관련 결정 ([ADR-0001](docs/adr/0001-record-architecture-decisions.md) 체계 준수) |
| 제품 기획·기능 스펙·컴포넌트 영향도·릴리스/감사 조회 | [Innova Platform Notion 허브](https://app.notion.com/p/42369ba4b33081fca91cf9d63f44208e?pvs=204) |

## Linear 작업 관리

- Pin(PIN) 팀의 Innova Platform 프로젝트에서 관련 이슈를 먼저 조회하고 중복 생성·PR 연결·결과 기록을 피한다. 요청 범위 안에서 목표·범위·완료 기준을 갱신한다.
- 영역 분류는 주요 `Area` Label 하나, Milestone은 완료 기준이 명확한 목표에만 사용한다. 적합한 목표가 없으면 Milestone을 비워 두며 기존 포괄 Milestone에 자동 배정하지 않는다.
- 작업 중 발견한 비차단 기술 부채·아키텍처 개선 후보는 현재 PR 범위를 넓히지 않고 미완료 이슈 제목 중복 확인 후 Linear `Triage`에 초경량 독립 이슈(5줄 요약)로 분리 등록한 뒤 본 작업으로 복귀한다(단일 사례 성급한 추상화는 기록 생략). 현재 AC·보안·데이터 무결성을 막는 차단성 아키텍처 결함도 임의로 대규모 변경하지 않고 즉시 사용자에게 보고해 최소 국소 방어 vs 선행 이슈 분리를 결정한다. 상세 기준과 부채 청산(WIP 상한 5건·14일, 정비 배치)은 [Linear 운영](docs/linear-workflow.md#작업-중-발견-사항-방화벽과-기술-부채-triage)을 따른다.
- PR 생성의 In Review, 병합의 Done 전환은 기존 자동화에 맡긴다. 현재 값과 적용 조건을 확인하고, 연동 지연을 즉시 수동 상태 변경으로 대체하지 않는다.
- 자동화 밖의 실제 착수·PR 없는 작업만 필요 시 상태를 갱신한다. 기존 담당자·프로젝트·주기·우선순위는 근거 없이 바꾸지 않는다.
- 검증 결과·미실행 항목·잔여 작업을 구분한다. 배포 등 독립 완료 조건은 PR 연결 전에 범위를 정리하며, 비공개 콘텐츠·사용자 데이터·비밀 값은 Linear에도 복제하지 않는다.

## 파일 이름 규칙

- 직접 관리하는 source file과 directory는 kebab-case를 사용한다.
- 하나의 source file에 대응하는 unit test는 `<source>.test.ts(x)` 형식을 우선한다.
- integration 또는 behavior-oriented test는 설명적인 `*.test.*` 이름을 사용할 수 있다.
- ecosystem/tooling이 정한 이름, generated file, migration file, tool-managed file은 예외로 둔다.
- 문서 이름과 위치는 위 문서 정책을 따른다. `README.md`와 `AGENTS.md`의 이름·적용 위치는 유지한다.

## 기본 검증

- 앱별 명령을 직접 실행할 때 `@innova/contracts`나 `@innova/auth-kit`의 빌드 결과가 없거나 공유 패키지가 바뀌었다면 먼저 `pnpm build:shared`(또는 해당 패키지 `build`, 예: `pnpm --filter @innova/contracts build`)를 실행한다.
- 변경 범위에 맞는 검증을 먼저 실행한다. 전체 통합 확인이 필요한 경우 루트에서 `pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check`를 실행한다.
- 문서만 변경한 경우 링크·앵커·경로·diff와 빌드 입력 여부를 검사한다. Tailwind 스캔처럼 문서가 입력이면 관련 생성물/빌드를 검증하고, 아니면 앱 빌드·테스트·브라우저 QA를 반복하지 않는다.
- 루트 `pnpm test`는 Contracts를 빌드한 뒤 API와 Web 단위·통합 테스트를 모두 실행한다. 새 앱의 테스트를 추가할 때 공용 검증에서 누락되지 않도록 한다.
- 브라우저 E2E(`pnpm test:e2e`)는 주요 사용자 여정만 검증한다. AI 에이전트 사용량 절감을 위해 매 작업마다 필수 실행하지 않으며, UI·라우팅·세션·MOTIFIN 변경이나 출시 검증 등 필요 시에만 명시적으로 실행한다(PR CI에서는 `.github/workflows/web-e2e.yml`이 웹/계약 변경 시 자동 실행한다).
- 테스트나 빌드가 실패하면 원인과 범위를 확인한다. 실행하지 못한 검증은 통과했다고 보고하지 않는다.
