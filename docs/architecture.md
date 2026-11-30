# Architecture and integration

Express serves public/ and HTTP APIs. lib/mailbox.mjs reads IMAP with readOnly enabled, hashes attachments and stages candidates. lib/parsers.mjs extracts dates and unit NAV from tabular documents. Confirmation recognition supports selected custodian formats and may require a registered product.

The server owns the JSON database and a single-writer lock. Startup creates an empty ledger. Data, reference snapshots and credentials are never shipped in this repository. Index sources are public financial data endpoints and may change.

## Local API workflow

GET /api/health, GET /api/state and GET /api/export inspect the instance. State/export contain sensitive user data, so clients should avoid logging their entire contents.

POST /api/products creates a product. POST /api/transactions records a user-approved trade. POST /api/mail/settings configures IMAP host, port, account, folder, since, limit and optional session secret. POST /api/mail/sync starts a background job. GET /api/state includes progress. POST /api/candidates/approve takes an items array with id, productId, date and value. Replacement of conflicting NAV requires explicit replace=true after review.

POST /api/indices/sync refreshes indices. GET /api/analysis/:id and GET /api/portfolio expose calculations. POST writes require the X-Local-Request header set to 1. Only local Host and same-origin requests are accepted.

## Extension points

Add mailbox authentication in mailbox.mjs for OAuth-only providers. Add NAV layouts in parsers.mjs using synthetic rows. Add custodian trade formats in confirmations.mjs. Use indices.mjs for index providers and source provenance.

A local AI tool can call these HTTP endpoints. No hosted AI API or cloud database is required. Model-provider adapters and MCP are future work.

## Known limitations

Some original reconciliation screens require user-supplied snapshots and show unavailable until those exist. Automatic account history reconstruction is a review draft. No arbitrary account history is inferred. There is no public multi-user server authentication. TLS IMAP is mandatory. Provider outages and scanned or encrypted attachments require manual review.
