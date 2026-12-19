import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
type Envelope = { v: 1; keyVersion: string; nonce: string; tag: string; body: string };
function envelope(value: unknown): Envelope {
  const e = value as Envelope;
  if (
    !e ||
    typeof e !== "object" ||
    Object.keys(e).length !== 5 ||
    Object.keys(e).some((k) => !["v", "keyVersion", "nonce", "tag", "body"].includes(k)) ||
    e.v !== 1 ||
    typeof e.keyVersion !== "string" ||
    !/^[a-z0-9-]{1,32}$/.test(e.keyVersion) ||
    typeof e.nonce !== "string" ||
    !/^[a-f0-9]{24}$/.test(e.nonce) ||
    typeof e.tag !== "string" ||
    !/^[a-f0-9]{32}$/.test(e.tag) ||
    typeof e.body !== "string" ||
    e.body.length > 1024 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(e.body)
  )
    throw Error("PDF encryption unavailable");
  return e;
}

const aad = (owner: string, id: string, revision: number) =>
  Buffer.from(JSON.stringify(["finance-pdf-password", 1, owner, id, "kb-bank-pdf", revision]));
export function createPdfPasswordCipher(
  encoded = process.env.FINANCE_PDF_PASSWORD_KEYRING,
  active = process.env.FINANCE_PDF_PASSWORD_ACTIVE_KEY_VERSION,
  nonceFactory = () => randomBytes(12),
) {
  let keys: Record<string, string>;
  try {
    keys = JSON.parse(encoded ?? "") as Record<string, string>;
    if (
      !keys ||
      typeof keys !== "object" ||
      Array.isArray(keys) ||
      Object.keys(keys).length > 16 ||
      Object.entries(keys).some(
        ([k, v]) =>
          !/^[a-z0-9-]{1,32}$/.test(k) || typeof v !== "string" || !/^[a-f0-9]{64}$/i.test(v),
      ) ||
      !active ||
      !Object.hasOwn(keys, active) ||
      new Set(Object.values(keys).map((k) => k.toLowerCase())).size !== Object.keys(keys).length ||
      Object.values(keys).some(
        (k) =>
          k.toLowerCase() === process.env.FINANCE_RAW_ENCRYPTION_KEY?.toLowerCase() ||
          k === process.env.JWT_SECRET,
      )
    )
      throw Error();
  } catch {
    throw Error("PDF encryption unavailable");
  }
  const activeVersion = active!;
  return {
    activeVersion,
    has: (version: string) => Object.hasOwn(keys, version),
    seal(owner: string, id: string, revision: number, secret: string) {
      const nonce = nonceFactory();
      if (nonce.length !== 12) throw Error("PDF nonce unavailable");
      const cipher = createCipheriv(
        "aes-256-gcm",
        Buffer.from(keys[activeVersion]!, "hex"),
        nonce,
        { authTagLength: 16 },
      );
      cipher.setAAD(aad(owner, id, revision));
      const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
      const sealed = envelope({
        v: 1,
        keyVersion: activeVersion,
        nonce: nonce.toString("hex"),
        tag: cipher.getAuthTag().toString("hex"),
        body: body.toString("base64"),
      });
      return { payload: JSON.stringify(sealed), keyVersion: activeVersion, nonce: sealed.nonce };
    },
    open(
      owner: string,
      id: string,
      revision: number,
      payload: string,
      keyVersion: string,
      nonce: string,
    ) {
      const e = envelope(JSON.parse(payload));
      if (e.keyVersion !== keyVersion || e.nonce !== nonce || !Object.hasOwn(keys, e.keyVersion))
        throw Error("PDF encryption unavailable");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        Buffer.from(keys[e.keyVersion]!, "hex"),
        Buffer.from(e.nonce, "hex"),
        { authTagLength: 16 },
      );
      decipher.setAAD(aad(owner, id, revision));
      decipher.setAuthTag(Buffer.from(e.tag, "hex"));
      const encrypted = Buffer.from(e.body, "base64");
      if (encrypted.toString("base64") !== e.body) throw Error("PDF encryption unavailable");
      const partial = decipher.update(encrypted);
      let final: Buffer | undefined, bytes: Buffer | undefined;
      try {
        final = decipher.final();
        bytes = Buffer.concat([partial, final]);
        const text = bytes.toString("utf8");
        if (text.length < 1 || text.length > 128) throw Error("PDF encryption unavailable");
        return text;
      } finally {
        partial.fill(0);
        final?.fill(0);
        bytes?.fill(0);
      }
    },
  };
}
export type PdfPasswordCipher = ReturnType<typeof createPdfPasswordCipher>;
