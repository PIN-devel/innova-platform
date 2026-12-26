# @innova/learning

Innova 플랫폼의 학습(IT Atlas) 마이크로서비스입니다. Cloud Run(`innova-learning-api`)으로 배포되며 API Gateway(APISIX)가 `/api/atlas/**` 트래픽을 전달합니다.

## 기술 스택
- **런타임**: Node.js (v24), Fastify 5
- **ORM / DB**: Drizzle ORM, Neon PostgreSQL (`innova_learning` 전용 데이터베이스, `atlas_nodes`, `atlas_edges`, `atlas_deleted_nodes` 3개 테이블)
- **공유 패키지**: `@innova/contracts`, `@innova/auth-kit`

## 엔드포인트
- `/api/atlas/**`: IT Atlas 지식 그래프 조회 (`GET /graph`), Tier 1 오버레이/Tier 2 노드 저장 (`PUT /nodes/:nodeId`, `POST /nodes`), 노드 삭제 (`DELETE /nodes/:nodeId`), 커스텀 엣지 추가/삭제 (`POST /edges`, `DELETE /edges/:edgeId`)
- `POST /internal/events/user-status`, `POST /internal/events/dlq`: (내부 전용, APISIX 비공개) 사용자 상태 변경 Push 수신 및 `auth:user:{userId}` 캐시 무효화
- `GET /health`, `GET /api/health`, `GET /ready`, `GET /api/ready`

그 외 `/api/*` 경로는 `404 NOT_FOUND`를 반환합니다.

## 사용자 상태 조회 (Database-per-Service)
이 서비스는 `innova_auth` 데이터베이스에 직접 접속하지 않으며 `users` 테이블 또는 외래키를 갖지 않습니다. 매 요청의 사용자 존재 및 승인 상태(`approvalStatus === 'approved'`)는 `AUTH_SERVICE_URL`을 통해 Auth 마이크로서비스(`innova-auth-api`)의 HTTP API(`GET /api/auth/me`)를 호출하여 검증합니다. Cloud Run 운영 환경에서는 `--no-allow-unauthenticated`로 보호된 `innova-auth-api` 호출을 위해 GCP 메타데이터 OIDC ID 토큰(`X-Serverless-Authorization`)을 자동 첨부합니다.

## 개인 데이터 격리 및 CSRF 방어
모든 `/api/atlas/*` 요청은 `owner_id` 단위로 엄격히 격리되며(`admin` 포함 타인 리소스 `404`), `Cache-Control: no-store`, `Vary: Cookie`, `X-Expected-User` 검증을 강제합니다. 변경 요청(`PUT`, `POST`, `DELETE`)은 `LEARNING_ALLOWED_ORIGINS` 기반 Origin 검증, `sec-fetch-site`, `X-Atlas-Request: 1`, `application/json` 검사를 수행합니다.

## 환경 변수
`.env.example`을 복사하여 `.env`를 생성합니다.
- `DATABASE_URL`: `innova_learning` 연결 문자열
- `AUTH_SERVICE_URL`: Auth 마이크로서비스(`innova-auth-api`) 기본 URL (예: 로컬 `http://127.0.0.1:8081`)
- `JWT_SECRET`: Auth 서비스와 동일한 값 (32자 이상)
- `LEARNING_ALLOWED_ORIGINS`: 변경 요청 Origin 검증 허용 목록 (쉼표 구분)
- `AUTH_COOKIE_NAME`: 세션 쿠키명 (기본: `innova_auth`)
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`: (선택) 서버리스 Redis 캐시 (미설정 시 인메모리 폴백)
- `AUTH_USER_CACHE_TTL_MS`: (선택) 사용자 상태 캐시 TTL (ms)
- `INTERNAL_EVENT_TOKEN`: (선택) `/internal/events/*` 웹훅 인증 토큰
- `GCP_IAM_AUTH_ENABLED`: (선택) 비공개 Cloud Run `AUTH_SERVICE_URL` 호출 시 OIDC ID 토큰 첨부 여부 (`K_SERVICE` + HTTPS 환경에서는 기본 활성화, 로컬에서는 비활성화)
- `PORT`: 서비스 포트 (기본: 8080)

## 스크립트
- `pnpm dev` / `pnpm build` / `pnpm start`
- `pnpm test`: PGlite 기반 합성 데이터 및 라우트/격리/CSRF 테스트
- `pnpm typecheck`, `pnpm lint`
- `pnpm db:generate`, `pnpm db:migrate`

## 문서 및 카탈로그

- AI 구현·검증 지침: [AGENTS.md](./AGENTS.md)
- 서비스 카탈로그: [@innova/learning (Notion)](https://app.notion.com/p/42369ba4b33081308471c1fa5826fd44?pvs=204) · [Innova Platform 허브](https://app.notion.com/p/42369ba4b33081fca91cf9d63f44208e?pvs=204)
