import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { useCurrentUser } from "@/features/auth/hooks";

export default function SignupRejectedPage() {
  const currentUser = useCurrentUser();

  return (
    <Card className="mx-auto w-full max-w-xl">
      <CardHeader>
        <p className="type-meta uppercase text-primary">Innova Platform</p>
        <CardTitle className="type-page-title">가입 요청이 승인되지 않았습니다</CardTitle>
        <CardDescription>현재 이 계정으로는 서비스 기능을 이용할 수 없습니다.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {currentUser.data?.email && (
          <p className="text-sm text-muted-foreground">계정: {currentUser.data.email}</p>
        )}
        <p className="text-sm text-foreground">
          추가 문의 또는 재검토 요청은 아래 이메일로 보내 주세요.
        </p>
        <a
          className="w-fit font-medium text-primary hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          href="mailto:innovaplatform.support@gmail.com"
        >
          innovaplatform.support@gmail.com
        </a>
      </CardContent>
    </Card>
  );
}
