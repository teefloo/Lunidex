# Lunidex account API and MCP

The first-party API contract is published at `GET /api/v1/openapi.json`.
Use a Lunidex bearer key for the intended account; grant `read_write` only
where writes are required. The separate
[lunidex-mcp repository](https://github.com/teefloo/lunidex-mcp) exposes
the fixed, typed operations. This API intentionally does not proxy the
browser's full user-state snapshot or any arbitrary URL.

| Area | Supported |
| --- | --- |
| Cards | Search the catalogue before adding; list/read holdings and set a language/variant's absolute quantity (zero removes it); read, set or clear private notes. |
| Wishlist | List with a cursor; set membership explicitly (no retry-unsafe toggle). |
| Binders | Create, read, rename and delete; add, set, remove and move entries; read, change or move the layout. Deleting a binder requires explicit confirmation and leaves global holdings unchanged. |
| TCG decks | List, create, rename, delete and set card quantities. Pass the deck snapshot from a fresh read to guard against concurrent changes. Deck quantities do not modify global ownership. |
| Sealed | Search products; read positions/current acquisition lots; record and edit buys, sales and multi-leg exchanges; void; set or clear owner aliases. Acquisition lots are optional on position detail with `includeLots=true`. |

For sealed purchases the merchant goes in `platform`. All amounts are integer
EUR cents. Transactions also accept `counterparty`, `notes` and `storage`.
Transaction updates replace the draft, not just supplied fields. Read the
current record and resend its fields plus the changes, including metadata,
using the transaction and account revisions. Use an explicit empty string to
clear a text field. Preserve the original idempotency key when retrying an
identical transaction creation.

## Boundaries and follow-up

- Every account operation uses the key's account, existing quotas, and private
  responses. Local-only data that has not synced is not available.
- The API does not grant account/security administration, API-key issuance,
  credential changes, account deletion or any access to another user's data.
  Network-facing writes remain off unless the MCP is explicitly configured.
- Do not claim parity with the whole web app: synced saved searches, investment
  lots, set-level collection management, comparative views and public sharing,
  historical sealed exports/graphs, and non-TCG features (Pokédex progress,
  team builder, Nuzlocke, profile and friends) do not have dedicated MCP
  operations here. Disabled web price alerts remain disabled.
- After review, stage the Lunidex API first and then the MCP adapter against
  that API. Compare the documented operations with MCP `tools/list` and
  test a clean round trip in a disposable account. Update external clients
  such as Composio by resyncing from the new MCP only after it is deployed
  and validated. Opening these draft PRs does not update either service.
