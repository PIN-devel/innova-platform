import { unzipSync, strFromU8 } from "fflate";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import {
  cardRawColumns,
  financeRawDocumentSchema,
  type FinanceRawDocument,
} from "@innova/contracts";

export const integer = (v: string) => {
  const s = v.replace(/\s+/g, "").replaceAll(",", "").replace(/원$/, "");
  if (!/^-?\d+$/.test(s)) throw Error("invalid-amount");
  return BigInt(s);
};

export const hashRawBytes = async (bytes: ArrayBuffer) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");

const array = <T>(v: T | T[] | undefined): T[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];
type Xml = Record<string, any>; // XML has an external, validated OOXML shape.
const xml = (bytes: Uint8Array): Xml => {
  const s = strFromU8(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(s) || XMLValidator.validate(s) !== true)
    throw Error("invalid-workbook");
  return new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    parseTagValue: false,
    trimValues: false,
    processEntities: true,
  }).parse(s);
};
const text = (v: any): string => (typeof v === "string" ? v : (v?.["#text"] ?? ""));
const richText = (v: Xml) =>
  v.t !== undefined
    ? text(v.t)
    : array<Xml>(v.r)
        .map((r) => text(r.t))
        .join("");

export function parseCardCells(
  bytes: ArrayBuffer,
): Pick<FinanceRawDocument, "kind" | "metadata" | "rows"> {
  let expanded = 0;
  const files = unzipSync(new Uint8Array(bytes), {
    filter: (entry) => {
      expanded += entry.originalSize;
      if (entry.originalSize > 12_000_000 || expanded > 40_000_000) throw Error("file-limit");
      return entry.name.startsWith("xl/") && entry.name.endsWith(".xml");
    },
  });
  const sheets = Object.keys(files).filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/.test(p));
  if (sheets.length !== 1) throw Error("unsupported-workbook");
  const strings = files["xl/sharedStrings.xml"]
    ? array<Xml>(xml(files["xl/sharedStrings.xml"]).sst.si).map(richText)
    : [];
  const sheet = xml(files[sheets[0]]).worksheet;
  const sourceRows = array<Xml>(sheet.sheetData?.row);
  const rows: FinanceRawDocument["rows"] = [];
  let parent = false;
  for (const r of sourceRows) {
    const sourceRow = Number(r["@_r"]);
    if (!Number.isInteger(sourceRow) || sourceRow < 1) throw Error("invalid-workbook");
    const map = new Map<string, FinanceRawDocument["rows"][number]["cells"][number]>();
    for (const c of array<Xml>(r.c)) {
      const address = String(c["@_r"]);
      const column = address.replace(/\d/g, "");
      if (!cardRawColumns.includes(column)) throw Error("unsupported-column");
      if (c.f !== undefined) throw Error("unsupported-formula");
      const t = c["@_t"];
      let value: string | null = c.v === undefined || c.v === "" ? null : text(c.v);
      if (t === "s") {
        const i = Number(c.v);
        if (!Number.isInteger(i) || strings[i] === undefined) throw Error("invalid-workbook");
        value = strings[i];
      }
      if (t === "inlineStr" && c.is !== undefined) value = richText(c.is);
      const type =
        value === null
          ? "blank"
          : t === "s" || t === "inlineStr" || t === "str"
            ? "text"
            : t === "b"
              ? "boolean"
              : t === "e"
                ? "error"
                : "number";
      map.set(column, { column, value, type, source: address });
    }
    const cells = cardRawColumns.map(
      (column) =>
        map.get(column) ?? {
          column,
          value: null,
          type: "blank" as const,
          source: `${column}${sourceRow}`,
        },
    );
    const val = (column: string) => cells.find((c) => c.column === column)?.value;
    const transaction = /^\d{2,4}\.\d{2}\.\d{2}/.test(val("B") ?? "") && !!val("C");
    let kind: FinanceRawDocument["rows"][number]["kind"] =
      sourceRow < 4
        ? "header"
        : transaction
          ? "transaction"
          : val("B")
            ? "summary"
            : cells.some((c) => c.value !== null && c.value !== "")
              ? "continuation"
              : "blank";
    if (kind === "transaction") {
      integer(val("G") ?? "");
      integer(val("I") ?? "");
      parent = true;
    }
    if (kind === "summary") parent = false;
    if (kind === "continuation" && !parent) throw Error("orphan-row");
    rows.push({ sequence: rows.length + 1, sourceRow, page: 1, kind, cells });
  }
  if (!rows.some((r) => r.kind === "transaction")) throw Error("empty-document");
  const merges = array<Xml>(sheet.mergeCells?.mergeCell).map((c) => String(c["@_ref"]));
  return {
    kind: "kb-card-xlsx",
    rows,
    metadata: [
      { key: "worksheet-part", value: sheets[0], page: 1 },
      { key: "merged-cells", value: JSON.stringify(merges), page: 1 },
      { key: "coverage", value: "unknown", page: 1 },
    ],
  };
}

export async function parseCardXlsxDocument(bytes: ArrayBuffer): Promise<FinanceRawDocument> {
  if (bytes.byteLength > 20_000_000 || bytes.byteLength < 5) throw Error("file-limit");
  const signature = new Uint8Array(bytes, 0, 5);
  if (!(signature[0] === 80 && signature[1] === 75)) throw Error("unsupported-format");
  const fileHash = await hashRawBytes(bytes);
  return financeRawDocumentSchema.parse({
    ...parseCardCells(bytes),
    fileHash,
    parserVersion: "kb-raw-v1",
  });
}
