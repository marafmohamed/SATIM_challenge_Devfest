import assert from "node:assert/strict";
import test from "node:test";
import { auditSearchMatcher, auditSearchText, getAuditPage } from "../src/components/audit/audit-table.ts";

const approvedEvent = auditSearchText([
  "ops@bank-a.demo",
  "Événement approuvé",
  "Campagne AADL",
  "Banque A",
  "Échéance confirmée après l’examen",
]);

test("audit search matches unaccented terms across localized fields", () => {
  assert.ok(auditSearchMatcher("  approuve   AADL  ")(approvedEvent));
  assert.ok(auditSearchMatcher("ECHEANCE ops@bank-a.demo")(approvedEvent));
  assert.ok(auditSearchMatcher("l'examen")(approvedEvent));
  assert.ok(auditSearchMatcher("   ")(approvedEvent));
  assert.ok(!auditSearchMatcher("AADL rejeté")(approvedEvent));
});

test("a one-letter bank identifier must match a whole word", () => {
  const matchesBankA = auditSearchMatcher("banque a");
  assert.ok(matchesBankA(approvedEvent));
  assert.ok(!matchesBankA(auditSearchText(["Banque B", "Campagne AADL"])));
});

test("audit pages provide contiguous slices and a partial final page", () => {
  assert.deepEqual(getAuditPage(26, 0, 12), {
    pageCount: 3, pageIndex: 0, start: 0, end: 12, pageNumbers: [0, 1, 2],
  });
  assert.deepEqual(getAuditPage(26, 1, 12), {
    pageCount: 3, pageIndex: 1, start: 12, end: 24, pageNumbers: [0, 1, 2],
  });
  assert.deepEqual(getAuditPage(26, 2, 12), {
    pageCount: 3, pageIndex: 2, start: 24, end: 26, pageNumbers: [0, 1, 2],
  });
});

test("audit pages clamp the previous selection when results shrink", () => {
  assert.deepEqual(getAuditPage(2, 8, 12), {
    pageCount: 1, pageIndex: 0, start: 0, end: 2, pageNumbers: [0],
  });
  assert.deepEqual(getAuditPage(0, 8, 12), {
    pageCount: 0, pageIndex: 0, start: 0, end: 0, pageNumbers: [],
  });
});

test("long audit logs expose the first, last and neighboring pages", () => {
  assert.deepEqual(getAuditPage(262, 9, 12).pageNumbers, [0, 8, 9, 10, 21]);
  assert.deepEqual(getAuditPage(262, 21, 12).pageNumbers, [0, 20, 21]);
});
