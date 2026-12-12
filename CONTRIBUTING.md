# Contributing

Thanks for trying `dsh-next-footer`.

## Development

```bash
npm test          # 25 tests, no dependencies beyond Node
npm run check     # syntax check every lib file
npm pack          # build the installable tgz in dist/
```

There are no build steps. `lib/*.js` is the runtime, `test/*.mjs` is the suite.

## Design rules

1. Never auto-send. A suggestion only fills the composer.
2. Prefer no footer over a wrong footer.
3. Do not write session logs, business data, or cache files.
4. Keep the host route loopback-only.
5. Suggestions must stay model-name agnostic when possible: the installed workflow library decides whether K2, MOSS, H3, or something else runs.
6. New behavior needs a test. Filtering regressions usually start as a real screenshot or a real turn.

## Pull requests

- Keep changes focused; one behavior per PR.
- Include the before/after footer text in the description.
- Run `npm test` and `npm run check`.
- Do not add runtime dependencies without a clear reason; this plugin is deliberately dependency-free.
