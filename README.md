# Lot Gate

Forge app for Jira. Each Jira issue is a supplement or food production lot. Lot Gate holds the lot until its release evidence passes: COA in spec (potency, microbials, heavy metals), label claims matching the formula and the COA, QA and production sign offs from two different people bound to the attached COA, and valid lot and expiry fields. It locks a prediction first, runs nine checks, logs a comment, an issue property and an audit trail, and a workflow validator blocks the move to Released on HOLD.

All specs and files in samples/ are SAMPLE data with a fictional lab. Not regulatory advice.

npm test runs the unit tests. npm run typecheck runs tsc.
