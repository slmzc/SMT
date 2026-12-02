# Entity labels (SMR-M11)

A label is a **claim by a source**, never a verified fact. Page: `/relationships/labels`. Export: `/api/labels/export?format=csv|json[&all=1]`.

## What is stored (migration 0023)
One row per `(chain, address, source, source_id)`: category, label, aliases, entity name, source class (`manual`, `import`, `external`), confidence (0..1), observed date (as stated by the source), evidence, licence note, status (`active` / `retracted`). Every change appends a row to `entity_label_history` (before/after, actor, note). History cannot be edited.

## Which label wins
Rank: built-in > registry (`known_entities`) > manual > import > external. Then higher confidence, then newer observed date. Weaker sources are **kept, not applied**; the conflict is shown. Two same-rank, confident labels with different infrastructure categories are *contested*: nothing is applied until a person retracts one.

## What a label can change
Only confident (>= 0.6) labels in an infrastructure category (exchange, bridge, router, lp, treasury, faucet, service) for addresses the built-in/registry list does not know are added to the known-entity index, which keeps those addresses out of discovery and clusters. Individuals, funds, market makers, teams and "other" never change behaviour; they are display-only.

## Import format
CSV (header row) or JSON (`[...]` or `{ "labels": [...] }`). Required: `address`, `label`. Optional: `chain`, `category`, `aliases` (separated by `|` or `;`), `entity`, `source_id`, `confidence` (0..1 or percent), `observed_at`, `evidence`, `license_note`. Header synonyms: wallet/pubkey, name/tag, kind/type, owner, id/ref, date/as_of, url, license/usage. Unknown columns are ignored and reported. The source name, default chain and licence note come from the import form. Max 2000 rows / 1 MB (refused, not cut). Use **Preview** first: it saves nothing.

## External sources
`ExternalLabelSource` + `refreshExternalLabels` (`packages/shared/src/entity-labels.ts`) take rows from any adapter you write for a source you have access to. No vendor adapter ships. Do not scrape sites against their terms. With no adapter, or when one fails, nothing else is affected.

## Known limits
Label writes are two requests (history first, then labels), not one transaction. Not verified against a live Supabase project.
