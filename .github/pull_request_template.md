## Summary
-

## Risk Class
- [ ] Low (copy, docs, styling)
- [ ] Medium (UI state, non-destructive API route)
- [ ] High (auth, crypto, ledger math, SQL migration, account lifecycle)

## Verification Evidence
- [ ] `pnpm lint` (or `node scripts/check-hygiene.mjs` in offline environments)
- [ ] `pnpm typecheck` (GitHub Actions CI)
- [ ] `pnpm test` (GitHub Actions CI)
- [ ] `pnpm build` (GitHub Actions CI)
- [ ] PostgreSQL migration & integration suite (GitHub Actions CI)

## Database / Rollback Notes
- Migration included? (None / path)
- Safe deploy order (e.g. run migration before deploying app)?
- Rollback strategy:

## Oracle Check
- [ ] Verified no weakened assertions, bare `.skip()`, `@ts-ignore`, or unrequested logo/brand edits.
- [ ] Verified multi-currency minor-unit integer math and `user_id` tenant scoping.
