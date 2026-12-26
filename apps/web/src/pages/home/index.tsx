import { Link } from "react-router";
import { Card, CardContent } from "@/shared/ui/card";
import { PageHeader } from "@/shared/ui/page-header";
import { useCurrentUser } from "@/features/auth/hooks";

const cardClass =
  "h-full border border-primary/20 bg-accent py-6 shadow-sm transition-colors hover:border-primary";

export default function Home() {
  const currentUser = useCurrentUser();
  const isApprovedAdmin =
    currentUser.data?.role === "admin" && currentUser.data.approvalStatus === "approved";

  return (
    <div className="grid gap-8">
      <PageHeader
        eyebrow="Innova Platform"
        title="서비스 목록"
        description="Innova Platform의 서비스와 실험 기능을 이용할 수 있습니다."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Link
          to="/atlas"
          className="touch-target block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Card className={cardClass}>
            <CardContent>
              <span className="type-meta uppercase text-primary">Knowledge &amp; Defense</span>
              <h2 className="type-section-title mt-2">IT Atlas</h2>
              <p className="mt-2 text-muted-foreground">
                3층 IT Engineering 지식 지도 · 공백 탐색 · AI 이론 초안 정리
              </p>
            </CardContent>
          </Card>
        </Link>
        <Link
          to="/motifin/review"
          className="touch-target block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Card className={cardClass}>
            <CardContent>
              <span className="type-meta uppercase text-primary">Personal Finance</span>
              <h2 className="type-section-title mt-2">MOTIFIN</h2>
              <p className="mt-2 text-muted-foreground">
                금융 자료 가져오기 · 월간 검토 · 지출 분류 · 일정 관리
              </p>
            </CardContent>
          </Card>
        </Link>
        {isApprovedAdmin && (
          <Link
            to="/ai"
            className="touch-target block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Card className={cardClass}>
              <CardContent>
                <span className="type-meta uppercase text-primary">K-EXAONE 2.5</span>
                <h2 className="type-section-title mt-2">AI Lab</h2>
                <p className="mt-2 text-muted-foreground">
                  한국어 생성 품질 및 실시간 스트리밍 대화 검증
                </p>
              </CardContent>
            </Card>
          </Link>
        )}
      </div>
    </div>
  );
}
