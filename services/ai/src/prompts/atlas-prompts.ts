import { ATLAS_CROSS_CUTTING_TAG_MAP, type AtlasAiFillNodeRequest } from "@innova/contracts";
import type { AiProviderMessage } from "../providers/types.js";

const ATLAS_FILL_NODE_SYSTEM_PROMPT = [
  "당신은 현대 IT 엔지니어링(L1 문제 정의·접점 / L2 기술 코어 / L3 사회-기술 시스템·조직) 멘토입니다.",
  "사용자의 IT Atlas 지식 그래프에 있는 빈 노드(또는 보강할 노드)의 이론 초안을 한국어 Markdown으로 간결하고 밀도 있게 작성합니다.",
  "반드시 아래 5개 섹션으로 구성하세요:",
  "1. **핵심 원리 요약** (2~4문장, 과장 없이 본질 중심)",
  "2. **핵심 의사결정 기준(경계선) 해석** (언제 A를 고르고 언제 B를 고르는지 조건부 판단)",
  "3. **주요 트레이드오프 · 안티패턴** (불릿 3~4개)",
  "4. **인접 계층(L1↔L2↔L3) 연결 포인트** (UX/비즈니스·기술·조직/거버넌스로 이어지는 고리)",
  "5. **추천 참고 소스 키워드** (공식 문서·표준·대표 IT 도서 키워드 2~3개)",
  "규칙: 비공개 사내 정보나 확인되지 않은 수치를 지어내지 말고, 추측과 원칙을 구분하며, 실무 적용 판단에 바로 쓸 수 있는 표현을 사용하세요.",
].join("\n");

export function buildAtlasFillNodeMessages(input: AtlasAiFillNodeRequest): AiProviderMessage[] {
  const tagLabels = input.tags.map((tag) => ATLAS_CROSS_CUTTING_TAG_MAP.get(tag)?.hashtag ?? tag);
  const lines = [
    `계층: ${input.layer}`,
    `영역(Pillar): ${input.pillar}`,
    `토픽: ${input.title}`,
    `핵심 의사결정 기준(경계선): ${input.decisionBoundary}`,
    input.keywords.length > 0 ? `세부 개념·키워드: ${input.keywords.join(", ")}` : null,
    tagLabels.length > 0 ? `횡단 관심사 태그: ${tagLabels.join(" ")}` : null,
    input.existingSummary?.trim()
      ? `기존 정리 초안(보강 참고용):\n${input.existingSummary.trim().slice(0, 4_000)}`
      : null,
    input.focusQuestion?.trim() ? `사용자 추가 초점 질문: ${input.focusQuestion.trim()}` : null,
    "",
    "위 정보를 바탕으로 IT Atlas 노드에 바로 저장해 복습·디펜스 기준으로 삼을 수 있는 이론 초안을 작성해 주세요.",
  ].filter((line): line is string => line !== null);

  return [
    { role: "system", content: ATLAS_FILL_NODE_SYSTEM_PROMPT },
    { role: "user", content: lines.join("\n") },
  ];
}
