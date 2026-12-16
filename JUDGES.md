# Lot Gate: notes for judges

Lot Gate is a Forge app for Jira, built for supplement and food manufacturers. Each Jira issue is one production lot. Lot Gate holds the lot until its release evidence passes, and a workflow validator blocks the move to Released on HOLD.

All specs and sample files are SAMPLE data with a fictional lab and fictional products. They are not real test results and not regulatory advice.

## Install

Install link: it is added here once the app is live in Forge production.

After installing on a Jira site:
1. Create or pick a project, for example key LOT.
2. Optional: in the project workflow, add the validator "Lot Gate release check" to the transition into Released (Project settings, Workflows, edit the transition, Validators, Add validator).

## Test it (about 5 minutes)

1. Create an issue, for example LOT-1, and open the Lot Gate panel (View app actions, then Lot Gate).
2. Click "Load sample lot". This saves lot SAMPLE-A1207, product SAMPLE-MAG-CHEW, made 2026-12-01, expiry 2028-11-30.
3. From this repo, attach samples/pass/coa-SAMPLE-A1207.json and samples/pass/label-SAMPLE-A1207.json to the issue.
4. Click "Sign off as QA". Then, signed in as a second user, click "Sign off as Production". One user signing both is refused.
5. Click "Check lot release". Expected: RELEASE, all 9 checks PASS, a comment on the issue with the locked prediction and a proof hash, and an audit entry.
6. Delete the passing COA and attach samples/hold/coa-SAMPLE-A1207-lead-high.json. Check again. Expected: HOLD, LG-METALS fails (lead 0.92 over the 0.5 limit) and LG-SIGNOFF fails because both sign offs approved the old COA.
7. With the validator added, try moving the issue to Released. Expected: blocked, with the failed checks named.
8. Put the passing COA back, swap the label for samples/hold/label-SAMPLE-A1207-overclaim.json, sign off again and check. Expected: HOLD on LG-LABEL (label claims 120 mg, formula is 100 mg).
9. Rovo: open the Lot Gate agent and ask "Is lot LOT-1 ready to release?" or "Show the audit trail for LOT-1".

## The nine checks

| Check | What fails it |
|---|---|
| LG-LOT | No lot record, bad lot code, unknown product |
| LG-DATES | Bad or future manufacture date, expiry not after manufacture, shelf life past the stability data (24 months), under 365 days left |
| LG-COA | No COA, more than one COA, unreadable COA |
| LG-COA-MATCH | COA for another lot or product, dated before manufacture or in the future |
| LG-POTENCY | Active outside its spec range, reported as a limit only, missing, wrong unit |
| LG-MICRO | Counts over limits, Salmonella or E. coli not negative |
| LG-METALS | Lead, cadmium, arsenic or mercury over limits, unreadable result |
| LG-LABEL | Printed lot or expiry mismatch, claim differs from formula, missing or extra claim, COA below the label claim |
| LG-SIGNOFF | Missing QA or production sign off, same person for both, signed before the COA, signed a different COA version |

## Run the tests locally

    npm install
    npm test          # 33 tests
    npm run typecheck
