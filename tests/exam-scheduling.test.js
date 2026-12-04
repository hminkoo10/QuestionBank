import assert from "node:assert/strict";
import test from "node:test";
import { normalizeExam } from "../lib/exam-domain.js";

const input = { title: "시간대 검증 시험", subject: "국어" };

test("exam schedules require a timezone and preserve the intended instant", () => {
  for (const setting of ["opensAt", "closesAt"]) {
    assert.throws(
      () => normalizeExam({ ...input, settings: { [setting]: "2026-12-10T09:00" } }),
      { status: 400 },
    );
  }
  const { settings } = normalizeExam({
    ...input,
    settings: { opensAt: "2026-12-10T09:00+09:00", closesAt: "2026-12-10T02:00Z" },
  });
  assert.equal(settings.opensAt, "2026-12-10T00:00:00.000Z");
  assert.equal(settings.closesAt, "2026-12-10T02:00:00.000Z");
});
