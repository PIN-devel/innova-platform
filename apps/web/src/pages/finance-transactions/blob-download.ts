import type { TransactionActionResult } from "./route";

export function runBlobDownloadEffect(
  result: TransactionActionResult | undefined,
  last: { current: Blob | null },
) {
  if (!result || !("blob" in result) || !result.blob) {
    last.current = null;
    return;
  }
  if (last.current === result.blob) return;
  last.current = result.blob;
  const url = URL.createObjectURL(result.blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = result.fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
