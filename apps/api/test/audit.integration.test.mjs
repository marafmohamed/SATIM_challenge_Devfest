import assert from "node:assert/strict";
import test from "node:test";

// Run against a local API with the demo database seeded.
const apiUrl = process.env.AUDIT_TEST_API_URL ?? "http://localhost:4000/api";

async function signIn(t, email, password) {
  const response = await fetch(`${apiUrl}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.ok(response.ok, `Demo sign-in returned HTTP ${response.status}`);
  const { token } = await response.json();
  const headers = { Authorization: `Bearer ${token}` };
  t.after(() => fetch(`${apiUrl}/auth/logout`, { method: "POST", headers }));
  return headers;
}

async function readAudit(headers, query) {
  const result = await fetch(`${apiUrl}/audit?${new URLSearchParams(query)}`, { headers });
  assert.equal(result.status, 200);
  return result.json();
}

test("an operator can page through the seeded audit log in order", async (t) => {
  const headers = await signIn(t, "admin@admin.com", "admin");
  const reference = await readAudit(headers, { limit: 500 });
  assert.ok(reference.items.length > 1, "Seed at least two audit entries");
  const pageSize = Math.min(37, reference.items.length - 1);
  const ids = new Set();
  let beforeId;

  do {
    const page = await readAudit(headers, { limit: pageSize, ...(beforeId && { beforeId }) });
    assert.equal(page.total, page.items.length);
    assert.ok(page.items.length > 0 && page.items.length <= pageSize);
    for (const item of page.items) {
      assert.ok(!ids.has(item.id), `Repeated audit entry ${item.id}`);
      ids.add(item.id);
    }
    if (page.nextCursor !== null) {
      assert.equal(page.items.length, pageSize);
      assert.equal(page.nextCursor, page.items.at(-1).id);
    }
    beforeId = page.nextCursor;
  } while (beforeId);

  assert.deepEqual([...ids].slice(0, reference.total), reference.items.map((item) => item.id));
  if (reference.nextCursor === null) assert.equal(ids.size, reference.total);
});

test("continuation preserves the bank and action filters", async (t) => {
  const headers = await signIn(t, "admin@admin.com", "admin");
  const filters = { bankId: "bank_a", action: "event_created" };
  const reference = await readAudit(headers, { ...filters, limit: 2 });
  assert.equal(reference.items.length, 2, "Seed two Bank A event creations");
  const first = await readAudit(headers, { ...filters, limit: 1 });
  const second = await readAudit(headers, { ...filters, limit: 1, beforeId: first.nextCursor });

  assert.equal(first.nextCursor, first.items[0].id);
  assert.deepEqual([...first.items, ...second.items], reference.items);
  assert.ok(reference.items.every((item) => item.bankId === filters.bankId && item.action === filters.action));
});

test("the audit feed rejects an invalid cursor and bank-account access", async (t) => {
  const operator = await signIn(t, "admin@admin.com", "admin");
  const bank = await signIn(t, "bank1@bank1.com", "bank1");
  const malformed = await fetch(`${apiUrl}/audit?beforeId=invalid`, { headers: operator });
  const forbidden = await fetch(`${apiUrl}/audit?limit=1`, { headers: bank });

  assert.equal(malformed.status, 400);
  assert.equal(forbidden.status, 403);
});
