# Lot Gate: Devpost entry draft for Codegeist 2026

Prepared Wed Dec 16, 2026, about 4:30 PM ET. Draft only. Nothing was submitted, posted or changed on Devpost, Atlassian or GitHub.

Deadline: Tue Dec 22, 2026, 3:00 PM ET.

Links
* Install link (judges): https://github.com/MikeysMolecules/lot-gate/blob/master/JUDGES.md
* Repo: https://github.com/MikeysMolecules/lot-gate
* Demo video: https://youtu.be/yoJQ9MN4vHw

---

## Entry copy

### Project name
Lot Gate

### Tagline
A release gate for Jira that holds a supplement or food production lot until its COA, label, sign offs and lot dates pass nine checks, and blocks the move to Released on HOLD.

### Inspiration
Before a production lot can ship, someone has to confirm that the lab Certificate of Analysis is in spec, that the label matches the formula and the lab results, that QA and production both signed off, and that the lot and expiry dates are right. A soft chew manufacturer I work with tracks lots as Jira issues, and I wanted the release decision to sit on that same issue, with the reasons written down. A ticket that just says "released" does not show which check passed or who signed.

### What it does
Lot Gate is a Forge app for Jira. Each Jira issue is a supplement or food production lot, and Lot Gate holds the lot until its release evidence passes. The verdict is RELEASE or HOLD.

It reads the lot record saved on the issue, the attached COA and label files (JSON attachments with coa or label in the name), and the QA and production sign offs. Before it reads any result, it locks a prediction based only on which evidence is present. Then it runs nine checks:

* LG-LOT, Lot record is complete: the lot number is a valid lot code and the product code has a release spec.
* LG-DATES, Manufacture and expiry dates are valid: real dates, manufacture not in the future, expiry after manufacture, shelf life within the spec, and enough shelf life left at release.
* LG-COA, Certificate of Analysis attached and readable: exactly one COA, and it parses.
* LG-COA-MATCH, COA belongs to this lot: the COA lot and product match the lot record, and the COA is not dated before manufacture or in the future.
* LG-POTENCY, Potency within spec: each potency result falls in its allowed range around the label claim.
* LG-MICRO, Microbials within limits: counts at or under their limits, and pathogens such as E. coli and Salmonella negative.
* LG-METALS, Heavy metals within limits: lead, cadmium, arsenic and mercury at or under their limits.
* LG-LABEL, Label claims match the formula and the COA: the printed product, lot and expiry match, every formula claim is on the label at the right amount, and the COA meets each label claim.
* LG-SIGNOFF, Required sign offs recorded: QA and production signed, by two different people, after the COA was issued, and each signed the COA version attached now.

The lot gets RELEASE only if all nine pass. Otherwise it gets HOLD, with the reason for each failed check. Every run logs the verdict as a comment on the issue, as the issue property lot-gate-last-run, and as an entry in the audit trail, along with the locked prediction, whether it held, and a proof hash.

Three ways to run it:
1. The Lot Gate panel on a Jira issue. It shows the last verdict, each check, both sign offs, the lot record form, a "Load sample lot" button and the audit trail.
2. The Lot Gate release check, a Jira workflow validator for the transition into Released. It runs the checks and blocks the move unless the lot gets RELEASE.
3. The Lot Gate Rovo agent, with the actions check-lot-release and get-lot-audit.

A sign off is tied to the COA attached at that moment, so if the COA is swapped later the sign off goes stale and LG-SIGNOFF fails. One person cannot sign both roles.

The specs and sample files are sample data with a fictional lab. When a report uses sample data, the panel and the comment say so. Lot Gate is not regulatory advice.

### How we built it
* Forge on the Node.js 22 runtime, with UI Kit and React for the issue panel.
* Jira modules: jira:issuePanel and jira:workflowValidator ("Lot Gate release check").
* Rovo: a rovo:agent named Lot Gate with two actions, check-lot-release and get-lot-audit.
* The lot record, the sign offs and the last run are stored as Jira issue properties (lot-gate-lot, lot-gate-signoffs, lot-gate-last-run).
* Forge KVS (storage:app) holds the locked predictions, the audit trail (the latest 50 entries per issue) and the hourly run counter.
* Each run follows one order: the hourly cap, load the evidence, lock the prediction, run the checks, then log the comment, the issue property and the audit entry. The hourly cap is 20 runs per project per hour by default.
* The prediction is written with FAIL_IF_EXISTS, so a locked prediction cannot be overwritten.
* Each COA and label attachment is hashed with SHA-256, and the proof hash covers the report and the evidence hashes.
* Permissions are read:jira-work, write:jira-work and storage:app.
* Michael York, founder of ISU (Intergalactic Services Unlimited), is the individual entrant.

### Challenges we ran into
* Tying sign offs to the evidence. A sign off records a hash of the COA attached when it was signed, so a later swap cannot ride on an old approval.
* Making "no" the safe answer. If the evidence cannot be read, the lot stays on hold. If the prediction cannot be locked or the hourly cap cannot be checked, the checks do not run. If the validator hits an error, it blocks the transition.
* Lab results come in different shapes. The checks read numbers, "<10" style reporting limits, and words like "Negative" and "ND", and they fail a result reported in the wrong unit.
* Keeping the prediction honest. It is made from which evidence is present, before any result is read, so it can miss, and the report says whether it held.

### Accomplishments that we're proud of
* Nine checks that cover the lot record, dates, the COA, lab results, the label and sign offs, each with its own reason when it fails.
* A workflow validator that stops a lot on HOLD from moving to Released, even if someone skips the panel.
* A prediction locked before the checks run, shown next to the verdict.
* An audit trail of checks, sign offs and lot record saves, readable from the panel and from Rovo.

### What we learned
* A release decision is easier to trust when every failed check says exactly what was wrong, such as which metal was over its limit.
* Fail closed is worth the extra code. A gate that lets a lot through when it cannot read its own evidence is not a gate.
* A Rovo agent is more useful when it reports exactly what the action returned and does not add its own judgment.

### What's next
* Read COA and label files in formats other than JSON, since today the attachments must be .json files.
* Let each company load its own product specs, since today the specs are the built in sample specs.
* Show more of the audit trail in the panel, which reads the latest 10 entries today.

### Bonus prize write up: Best Agents
Lot Gate includes a rovo:agent named Lot Gate with two action modules. check-lot-release takes a Jira issue key, runs the same release checks as the panel and the validator, and logs the RELEASE or HOLD verdict as a comment, an issue property and an audit entry. It returns the verdict, each failed check with its details, the locked prediction, whether the prediction held, the proof hash, and whether the results are sample data. get-lot-audit returns the most recent audit entries for a lot, up to 20.

The agent's prompt tells it to ask for the issue key if it is missing, call check-lot-release once, and report the verdict, failed checks, prediction and proof hash exactly as returned. It is told never to invent lab results, never to record a sign off, never to call a lot safe or compliant beyond what the checks returned, and to say when results are sample data. The conversation starters are "Is lot LOT-1 ready to release?", "Why is LOT-1 on hold?" and "Show the audit trail for LOT-1".

### Built with
forge, jira, rovo, typescript, react, ui-kit, node.js, forge-kvs

### Try it out
* Install Lot Gate on Jira: https://github.com/MikeysMolecules/lot-gate/blob/master/JUDGES.md
* Source code: https://github.com/MikeysMolecules/lot-gate
* Demo video: https://youtu.be/yoJQ9MN4vHw

<!--
Sources (all under /workspace/isu/grants/codegeist_2026/lot-gate/)
- Jira app, each issue is a lot, COA in spec, label claims, two person sign offs, lot and expiry, holds until evidence passes: README.md
- Inspiration from a soft chew manufacturer (described generically, no client name per standing rule); sample soft chew specs: src/engine/specs.ts
- Nine checks with ids and titles, what each checks: src/engine/checks.ts (runChecks lists all nine)
- Locked prediction before reading results, FAIL_IF_EXISTS, predictionHeld, proof hash, comment format, sample notice in comment: src/engine/gate.ts, src/run.ts
- Workflow validator "Lot Gate release check", blocks unless RELEASE, blocks on error: manifest.yml, src/run.ts, src/index.ts
- Issue panel contents and buttons, sample data warning: manifest.yml, src/frontend/index.tsx
- Rovo agent name, prompt rules, conversation starters, actions check-lot-release and get-lot-audit, action descriptions: manifest.yml, src/index.ts, src/run.ts (actionSummary)
- get-lot-audit returns up to 20 entries: src/index.ts (readAudit limit 20)
- Comment, issue property lot-gate-last-run, audit entry logged per run: src/run.ts, src/jira.ts (PROPS)
- Audit trail events check, signoff, lot-saved; latest 50 kept: src/engine/audit.ts; shown in panel: src/frontend/index.tsx
- Sign off bound to COA hash, one person cannot sign both roles: src/jira.ts (buildSignoff), src/engine/checks.ts (checkSignoffs)
- Hourly cap 20 per project per hour, fails closed: src/engine/cap.ts, src/run.ts
- Fail closed on unreadable evidence, failed prediction lock, validator error: src/run.ts
- Result parsing (<10, Negative, ND), unit checks: src/engine/util.ts, src/engine/checks.ts
- JSON attachments with coa or label in name, 256 KB limit: src/jira.ts
- Runtime nodejs22.x, modules, scopes: manifest.yml; UI Kit React: src/frontend/index.tsx; dependencies: package.json
- Panel audit reads latest 10 (getState -> readAudit default limit 10): src/run.ts, src/engine/audit.ts
- Sample data, fictional lab, not regulatory advice: README.md, src/engine/specs.ts
- Entrant: Michael York, LICENSE (copyright 2026 Michael York); ISU founder per brief
-->
