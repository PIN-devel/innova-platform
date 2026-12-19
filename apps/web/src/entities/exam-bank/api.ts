import { ExamBankRecordSchema, type ExamBank, type ExamBankRecord } from "@innova/contracts";
import { apiClient } from "@/shared/api/client";

const examRequestInit: RequestInit = { cache: "no-store" };

export async function getExamBank(id: string, signal?: AbortSignal): Promise<ExamBankRecord> {
  const data = await apiClient.get(
    `/exam/banks/${id === "aws-sap" ? "default" : encodeURIComponent(id)}`,
    { ...examRequestInit, signal },
  );
  return ExamBankRecordSchema.parse(data);
}

export async function createExamBank(
  bank: ExamBank,
  options?: { replaceBankId?: string },
): Promise<ExamBankRecord> {
  const path = options?.replaceBankId
    ? `/exam/banks?replaceBankId=${encodeURIComponent(options.replaceBankId)}`
    : "/exam/banks";
  const data = await apiClient.post(path, bank, examRequestInit);
  return ExamBankRecordSchema.parse(data);
}
