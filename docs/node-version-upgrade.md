# Node.js 런타임 버전 업데이트 기준

상태: 현행 정책. 저장소 전체의 Node.js 마이너·패치·메이저 버전 업그레이드 작업에 적용한다.

## 1. 필수 수정 파일 (5개)

마이너·패치 업데이트를 포함해 Node.js 버전을 올릴 때는 아래 5개 파일을 항상 함께 갱신한다.

| 파일 | 수정 위치 및 형식 | 역할 |
| --- | --- | --- |
| `.node-version` | 단일 버전 문자열 (예: `24.23.0`) | 로컬 버전 관리자 및 GitHub Actions `setup-node` 기준 |
| `services/ai/Dockerfile` | `builder`·`runner` 2곳 (`FROM node:<VERSION>-bookworm-slim`) | AI 서비스 Cloud Run / Docker 런타임 |
| `services/auth/Dockerfile` | `builder`·`runner` 2곳 (`FROM node:<VERSION>-bookworm-slim`) | Auth 서비스 Cloud Run / Docker 런타임 |
| `services/finance/Dockerfile` | `builder`·`runner` 2곳 (`FROM node:<VERSION>-bookworm-slim`) | Finance 서비스 Cloud Run / Docker 런타임 |
| `services/learning/Dockerfile` | `builder`·`runner` 2곳 (`FROM node:<VERSION>-bookworm-slim`) | Learning 서비스 Cloud Run / Docker 런타임 |

신규 Node.js 기반 서비스 또는 `Dockerfile`을 추가할 때는 위 표와 `Dockerfile` 목록을 함께 갱신한다.

## 2. 자동 연동 및 비대상 파일

| 파일 | 처리 기준 | 비고 |
| --- | --- | --- |
| `.github/workflows/ci.yml` | 수정 불필요 (`.node-version` 자동 참조) | `node-version-file: .node-version` 사용 (PR/push 공용 검증) |
| `.github/workflows/deploy-production.yml` | 수정 불필요 (`.node-version` 자동 참조) | `node-version-file: .node-version` 사용 및 `.node-version` 변경 감지 경로 포함 |
| `.github/workflows/web-e2e.yml` | 수정 불필요 (`.node-version` 자동 참조) | `node-version-file: .node-version` 사용 및 `.node-version` 트리거 포함 |
| `apps/api-gateway/Dockerfile` | 비대상 | `apache/apisix` 기반이며 Node.js 미사용 |

## 3. 메이저·분기 업데이트 시 추가 확인 항목

- 루트·앱·서비스·패키지 `package.json`의 `engines.node` 및 `@types/node` 호환 여부 확인(현재 워크스페이스에 `engines.node`는 미고정 상태이며, 도입 시 함께 갱신).
- 외부 GitHub Actions의 러너 Node.js 런타임 지원 중단(EOL) 정책 및 공식 지원 메이저 버전 확인(루트 `AGENTS.md` 외부 리소스 최신성 원칙 준수).
- Docker 베이스 이미지 데비안 배포판(`bookworm-slim` 등) 변경 시 네이티브/보안 패키지 호환성 확인.

## 4. 표준 점검 및 검증 절차

1. **구버전 잔여 확인 및 로컬 런타임 확인**
   ```sh
   git grep -nE '24\.[0-9]+\.[0-9]+|node-version|FROM node:|"node":' -- ':!pnpm-lock.yaml' ':!*.lock'
   node -v
   ```
2. **공유 패키지 및 기본 검증 (마이너·패치 업데이트)**
   ```sh
   pnpm build:shared
   pnpm typecheck
   pnpm test
   pnpm lint
   pnpm format:check
   ```
3. **메이저 업데이트 또는 베이스 이미지 OS 변경 시 추가 검증**
   - `pnpm build` 전체 빌드
   - 변경된 서비스 `Dockerfile`의 `docker build` 확인 및 필요 시 `pnpm test:e2e` 실행
