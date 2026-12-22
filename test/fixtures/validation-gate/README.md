# Validation gate fixtures

Each `*.test.ts.txt` file is copied into a throwaway package as `test/case.test.ts` by
`test/validation-gate.test.ts`, then scanned by the gate. They carry a `.txt` suffix so that
tsc, biome and vitest never run or lint them (several are deliberately broken).

| Fixture       | What it contains                             | Gate result                         |
| ------------- | -------------------------------------------- | ----------------------------------- |
| good          | one runnable test inside `describe('suite')` | passes                              |
| commented-out | the test exists only in a `//` comment       | fails                               |
| it-skip       | `it.skip('...')`                             | fails                               |
| describe-skip | a test inside `describe.skip(...)`           | fails                               |
| only          | `it.only(...)` in a test file                | fails (focused tests hide the rest) |

The deleted-test, wrong-path, empty-title and generic-marker cases need no separate file: they
point matrix rows at the good fixture with a title that is absent, a path that does not exist,
an empty title, or a marker such as `[published]`.
