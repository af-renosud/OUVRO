---
name: Node test module mocking
description: Voice service fixtures require an explicit Node CLI flag.
---

Run module-mocking tests with `node --experimental-test-module-mocks --import tsx --test`.

**Why:** Plain tsx execution leaves `mock.module` unavailable in this environment;
Node rejects this experimental flag in NODE_OPTIONS. Initialization failures
must not be mistaken for product regressions or silently excluded from totals.

**How to apply:** When running the full test set, use the Node CLI flag for
fixtures that call `mock.module`. Keep initial runner failures distinct from
the subsequent correctly configured test results.

Queue fault-injection fixtures must explicitly mock deployment permission rather
than relying on the running server's health response.

**Why:** A closed production boundary otherwise prevents the worker from running,
so tests report persistence and duplicate-protection failures without exercising
those paths. Keep boundary behavior covered in separate permission tests.

**How to apply:** For isolated hand-off tests, supply an explicit allowed fixture;
for pause tests, explicitly deny permission. Do not change runtime gates to make
tests pass.