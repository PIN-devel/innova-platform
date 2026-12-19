import { parseCardXlsxDocument } from "./parse-card-xlsx";
self.onmessage = async (event: MessageEvent<{ bytes: ArrayBuffer; password: string }>) => {
  try {
    self.postMessage({ ok: true, document: await parseCardXlsxDocument(event.data.bytes) });
  } catch (error) {
    self.postMessage({
      ok: false,
      code: error instanceof Error && error.name === "PasswordException" ? "password" : "parse",
    });
  } finally {
    event.data.password = "";
    self.close();
  }
};
