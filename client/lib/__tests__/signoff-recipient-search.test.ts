import { test } from "node:test";
import assert from "node:assert/strict";
import { filterSignoffRecipients } from "../signoff-recipient-search";

const companies = [
  {
    id: "company-a",
    name: "Électricité Martin",
    email: null,
    contacts: [
      {
        id: 7,
        name: "Hervé Dupont",
        email: "herve@example.test",
        is_primary: true,
      },
      { id: 8, name: "Alice", email: "alice@example.test", is_primary: false },
    ],
  },
];
test("empty search and company search retain company and all contacts", () => {
  for (const query of ["", "  ", "ELECTRICITE"]) {
    const results = filterSignoffRecipients(companies, query);
    assert.equal(results[0].options.length, 3);
    assert.equal(results[0].options[0].email, null);
  }
});
test("name, email and combined terms narrow contacts without changing identity", () => {
  for (const query of ["herve", "HERVE@example", "martin dupont"]) {
    const results = filterSignoffRecipients(companies, query);
    assert.equal(results[0].id, "company-a");
    assert.deepEqual(
      results[0].options.map((c) => c.id),
      [7],
    );
    assert.equal(results[0].options[0].email, "herve@example.test");
  }
});
test("no matches produces empty results without modifying the directory", () => {
  assert.deepEqual(filterSignoffRecipients(companies, "missing"), []);
  assert.equal(companies[0].contacts.length, 2);
});
