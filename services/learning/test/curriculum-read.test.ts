import assert from "node:assert/strict";
import { test } from "node:test";
import { createCurriculumRepository } from "../src/db/curriculum.js";
import {
  createCurriculumReadRepository,
  CurriculumReadingOrderError,
} from "../src/db/curriculum-read.js";
import { createSyntheticCurriculum } from "./fixtures/curriculum-bundle.js";
import { createPgliteDatabase } from "./fixtures/pglite.js";

test("production SQL read repository scopes Subjects/Chapters and preserves canonical interleaving", async (t) => {
  const { db } = await createPgliteDatabase({ testContext: t });
  const importer = createCurriculumRepository(db);
  const reader = createCurriculumReadRepository(db);
  const b = createSyntheticCurriculum();
  b.sourceBlocks.push({ ...b.sourceBlocks[0], id: "parent-continuation", position: 1 });
  const chapter = b.chapters.find((c) => c.id === "chapter-1")!;
  chapter.readingOrder = ["block-body", "block-quiz", "parent-continuation", "block-answer"];
  b.sourceBlocks.reverse();
  await importer.importBundle(b, { expectedSubjectId: b.subject.id });
  const other = createSyntheticCurriculum("synthetic-other");
  await importer.importBundle(other, { expectedSubjectId: other.subject.id });
  assert.equal((await reader.subjects()).length, 2);
  assert.equal(await reader.subject("missing"), undefined);
  assert.deepEqual(
    (await reader.chapters(b.subject.id)).map((c) => c.id),
    ["chapter-1", "chapter-2"],
  );
  assert.deepEqual(
    (await reader.chapter(b.subject.id, chapter.id))?.sourceBlocks.map((s) => s.id),
    chapter.readingOrder,
  );
  assert.equal((await reader.chapter(b.subject.id, chapter.id))?.sections.length, 2);
  assert.equal((await reader.chapter(b.subject.id, chapter.id))?.knowledgePoints.length, 1);
  assert.equal(await reader.chapter("missing", chapter.id), undefined);
  assert.deepEqual(
    (await reader.questions(b.subject.id, chapter.id)).map((q) => q.id),
    b.questions.map((q) => q.id),
  );
  assert.deepEqual(await reader.questions("missing", chapter.id), []);
  await assert.rejects(reader.chapter(other.subject.id, chapter.id), CurriculumReadingOrderError);
  await assert.rejects(reader.questions(other.subject.id, chapter.id), CurriculumReadingOrderError);
});
