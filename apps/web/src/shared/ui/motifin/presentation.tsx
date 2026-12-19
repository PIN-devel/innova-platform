import type { ReactNode } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { ArrowLeft, Settings2 } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/shared/ui/button";
export function MotifinHeader({
  title,
  monthControl,
  review = false,
  backTo,
  month,
  children,
}: {
  title: string;
  monthControl?: ReactNode;
  review?: boolean;
  backTo?: string;
  month?: string;
  children?: ReactNode;
}) {
  return (
    <>
      <header className={`mf-product-header ${review ? "mf-review-header" : ""}`}>
        <div>
          <Link
            className="mf-brand"
            to={month ? `/motifin/review?month=${encodeURIComponent(month)}` : "/motifin/review"}
            aria-label="MOTIFIN 월간 리뷰"
          >
            MOTIFIN<span aria-hidden="true">.</span>
          </Link>
          {!review && <span className="mf-brand-caption">한 달의 기록, 다음의 발견</span>}
        </div>
        {review && monthControl}
        <Link
          className="mf-icon-link"
          aria-label="설정 열기"
          to={month ? `/motifin/security?month=${encodeURIComponent(month)}` : "/motifin/security"}
        >
          <Settings2 size={19} />
        </Link>
      </header>
      {review ? (
        <h1 className="sr-only">MOTIFIN · {title}</h1>
      ) : (
        <div className="mf-title-row">
          {backTo && (
            <Link className="mf-icon-link" aria-label="이전 화면으로" to={backTo}>
              <ArrowLeft size={20} />
            </Link>
          )}
          <h1 tabIndex={-1} aria-label={`MOTIFIN · ${title}`}>
            {title}
          </h1>
          {monthControl}
        </div>
      )}
      {children}
    </>
  );
}
export function MotifinMonth({
  label,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="mf-month-picker">
      <span className="sr-only">{label}</span>
      <input
        aria-label={label}
        type="month"
        min="1900-01"
        max="2199-12"
        value={value}
        disabled={disabled}
        onChange={(e) => {
          if (/^\d{4}-\d{2}$/.test(e.target.value)) onChange(e.target.value);
        }}
      />
    </label>
  );
}
export function MotifinSection({
  title,
  children,
  aside,
  className = "",
  label,
}: {
  title: string;
  children: ReactNode;
  aside?: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <section className={`mf-live-card ${className}`} aria-label={label ?? title}>
      <div className="mf-section-heading">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}
export function MotifinSheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="mf-backdrop" />
        <Dialog.Popup className="motifin mf-sheet">
          <div className="mf-section-heading">
            <Dialog.Title className="mf-sheet-title">{title}</Dialog.Title>
            <Dialog.Close render={<Button variant="ghost" />}>닫기</Dialog.Close>
          </div>
          <div className="mf-live-sheet-content">{children}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
