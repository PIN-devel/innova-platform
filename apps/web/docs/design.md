# Innova Platform UI 규칙

상태: 현행 UI 기준. 코드·자산 경로는 `apps/web/` 기준이다.

이 문서는 모든 기능에 적용하는 공통 디자인 원칙이다. 토큰의 실제 값과 Tailwind 매핑은 `src/styles.css`, 재사용 가능한 구현은 `src/shared/ui/`가 기준이다.

## 브랜드 마크

- 확정된 Forward N의 SVG 원본은 `public/brand/innova-mark.svg`이며, favicon과 App Shell이 같은 파일을 참조한다.
- 원본의 파란색(`#0750f9`)과 내부 화살표 모양, 투명한 여백을 유지한다. 이 파란색이 `primary` semantic token이다.
- 작은 크기에서 내부 여백이 사라지지 않도록 임의로 잘라내거나 장식·그림자를 추가하지 않는다. 밝은 표면에 사용하는 것을 기본으로 하고, 배경과의 대비를 확인한다.

## 원칙

- 브랜드 마크의 파란색과 차가운 slate 계열을 하나의 semantic token으로 쓴다. 같은 의미는 같은 토큰과 상태 표현으로 표시한다.
- 텍스트, 배경, 테두리의 의미가 먼저다. 새 색을 고르기 전에 아래 역할과 기존 컴포넌트를 확인한다.
- 작은 화면에서도 읽기 쉬운 크기와 줄바꿈을 유지하고, 색만으로 상태를 전달하지 않는다.

## 색상과 상태

| 역할 | 사용 기준 |
| --- | --- |
| `background` / `foreground` | 페이지 바탕과 기본 텍스트 |
| `card` / `card-foreground`, `popover` / `popover-foreground` | 구분된 표면과 그 위의 텍스트 |
| `primary` / `primary-foreground` | 주요 동작, 링크, 강조와 그 위의 텍스트 |
| `secondary` / `secondary-foreground` | 보조 동작과 표면 |
| `muted` / `muted-foreground` | 조용한 표면, 설명, 보조 정보 |
| `accent` / `accent-foreground` | 강조 표면 및 해당 표면의 텍스트 |
| `border`, `input`, `ring` | 경계, 입력 필드, 키보드 포커스 |
| `destructive` | 오류·위험 상태와 검증 메시지 |
| `success` / `success-foreground` / `success-border` | 완료·정답 상태와 그 배경·경계 |
| `warning` / `warning-foreground` / `warning-border` | 확인이 필요한 상태 안내와 그 배경·경계 |

기본 상태는 컴포넌트 기본 스타일을 따른다. hover는 의미를 유지하면서 표면이나 경계를 변화시키고, focus-visible은 `ring`으로 식별한다. disabled는 동작을 막고 시각적으로 낮추되 텍스트를 읽을 수 있게 한다. 오류는 `destructive`와 메시지, 필드에는 `aria-invalid`를 함께 사용한다. 경고는 오류와 구별해 `Alert`의 `warning` variant를 사용한다. 로딩은 기존 `LoadingState`·`Skeleton` 및 동작 중 버튼 문구를 활용한다.

## 글꼴, 간격, 모서리

- 기본 글꼴은 Tailwind `font-sans`이다. 별도 제목 글꼴은 없다. 페이지 제목은 `type-page-title`, 섹션 제목은 `type-section-title`, 본문은 `type-body`, 메타·eyebrow는 `type-meta`를 쓴다. `CardTitle`은 카드 안의 제목에 사용한다.
- 본문은 기본 전경색을 쓰고, 설명과 메타 정보에는 `text-muted-foreground`를 쓴다. 링크는 `text-primary`와 hover·focus 상태로 식별한다.
- 간격은 Tailwind 기본 spacing scale의 `gap-*`, `p-*`, `m-*` 등을 사용한다. 별도의 전역 간격 토큰은 만들지 않는다.
- 모서리는 `styles.css`의 `radius` 계열과 Tailwind `rounded-*`를 사용한다. 같은 컴포넌트 안에서는 기존 radius를 유지한다.

## 컴포넌트와 예외

버튼은 `shared/ui/button`, 카드형 표면은 `card`, 입력과 레이블은 `input`·`label`, 상태 메시지는 `alert`를 우선 재사용한다. 페이지에서 변형이 필요하면 기존 variant와 semantic token을 조합한다. 동일한 의미의 색과 상태를 페이지별 팔레트 값으로 다시 만들지 않는다.

기능별 고유 레이아웃과 학습 상태 표현은 허용하되, 색상·텍스트·테두리·포커스의 공통 의미는 semantic token을 따른다. 기능별 상태가 공통 역할에 없는 색을 필요로 하면 해당 의미에 맞는 semantic token을 사용하고, 새 token은 반복되는 공통 역할이 확인될 때만 `styles.css`에 정의한다. 현재는 light theme만 제공하며 테마 전환은 이 문서의 범위 밖이다.

## 버튼과 탐색 링크

최소 44×44 CSS px는 `button`, `summary`, 텍스트 입력이 아닌 `input`·`select`·`textarea`, `.touch-target`(공통 `Button`, 아이콘 버튼, 앱·제품 탐색, 하단 탭)에 적용한다. 인라인 텍스트 링크에는 이 하한을 강제하지 않는다. 모바일과 데스크톱에 같은 하한을 사용하며, 공통 `Button`의 `default`/`sm`/`xs`는 44px, `lg`는 48px, `icon*`은 44/48px 정사각이다. `Button`은 `nativeButton=true` 기본값을 유지하며 폼 제출 시 `type="submit"`을 명시한다. 화면 이동은 실제 Router `Link`/`a`, 실행은 `Button`/`button`을 사용하고, 버튼 모양의 링크에는 `buttonVariants()`를 적용한다(`Button render={<Link />}` 조합 금지).

크기 규칙 상세, `@base-ui/react` 사용처 전수 목록 및 `PIN-65` 브라우저 실측 기록은 [플랫폼 버튼 적용 기준과 실측 기록(Notion)](https://app.notion.com/p/42369ba4b33081458dc6d0512aad5971)을 따른다. 새 버튼이나 조밀한 컨트롤을 추가할 때 해당 기록의 레이아웃 경계와 미검증 항목도 확인한다.

## 반응형 셸과 제품 레이아웃

`lg`(1024px) 미만은 상단 바와 메뉴 시트의 단일 앱 탐색이고, `lg` 이상은 왼쪽 사이드바다. 둘 다 `app/root-layout.tsx`의 같은 탐색이다. 읽기·폼은 약 720px, 작업 화면은 약 1120px를 넘지 않는다.

Exam과 MOTIFIN은 같은 semantic token을 쓴다. 제품 차이는 레이아웃뿐이다. `lg` 미만에서 제품 하위 탐색은 하단 고정 탭과 safe-area를 쓰고, `lg` 이상에서는 작업 영역 안의 세로 또는 상단 탐색과 다단 본문이 된다. MOTIFIN 헤더·카드·시트는 `shared/ui/motifin/presentation.tsx`, 단일 main과 3탭은 `app/motifin-content-layout.tsx`가 소유한다. 금액·문구의 제품 의미는 [MOTIFIN 제품 기준 및 UX 결정(Notion)](https://app.notion.com/p/42369ba4b3308172912bfd941eab87fa)을 따른다.
