# Agent workflow

Use the user's local instance and preserve its existing ledger.

1. Read /api/health. Verify the intended data directory and diskMatchesMemory.
2. Export a local snapshot and back up attachments before changing records.
3. Write through HTTP APIs, never edit a running JSON database.
4. POST requires X-Local-Request: 1 and a same-origin Origin if supplied.
5. Sync /api/mail/sync, wait until /api/state mailJob.running is false.
6. Inspect original attachments and exact share class, date and unit NAV. Confirm only verified candidates via /api/candidates/approve using items with id, productId, date and value.
7. Do not turn transaction confirmation dates into NAV dates or apply incomplete mailbox drafts to the ledger.
8. Check duplicate trades by confirmation identifier and document hash. Add transactions only when the user has authorized bookkeeping.
9. Verify shares and transactions are unchanged after a NAV update.
10. Keep credentials, data, exports and attachments local. Use synthetic fixtures for contributions.

Default local address is http://127.0.0.1:4319. No AI provider is required. Do not send financial records to AI providers without authorization.
