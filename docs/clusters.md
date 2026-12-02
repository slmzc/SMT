# Clusters (SMR-M10)

A cluster is an **inference**: wallets that are connected by stored relationship edges that passed the evidence rules. It is a lead for investigation, never proof of common ownership or insider status.

## How a cluster is formed
`buildClusters` (`packages/shared/src/clusters.ts`) takes the stored relationship edges (transfer, funding, shared counterparty, shared token) and:
1. drops edges through known infrastructure (exchanges, routers, hubs) and edges below the evidence thresholds (`minConfidence` default 0.3, `minEvidence` default 1);
2. counts an edge once even when both endpoints report it;
3. joins the remaining edges into connected components of two or more wallets.

One shared funder or one shared token is therefore only as strong as the edge confidence it carries; the thresholds decide whether it joins a cluster.

## Reproducible
The same stored edges and the same parameters always give the same clusters, the same sorted member lists and the same **cluster key** (`cl-` + a 64-bit hash of chain + sorted members). The algorithm version (`cluster-2`) and the parameters are stored with every run.

## Versioned
Every rebuild is saved as a **new numbered run** (`wallet_cluster_runs`, migration 0024). Nothing is overwritten. The newest 20 runs per chain are kept, older ones are pruned. A run is created as `building` and only becomes `complete` after all its clusters are stored, so a rebuild that fails half-way never replaces the last good run (the half-built run is removed best-effort). Run 0 = clusters stored before versioning.

After a rebuild the person sees what changed compared with the previous run: unchanged (same key), **changed** (member set differs but overlaps at least 50% with exactly one earlier cluster), new, gone.

## Confirm / dismiss
A person can **confirm** or **dismiss** a cluster. Every decision needs an audit note of 10-500 characters, is stored with the reviewed member list in the append-only `wallet_cluster_feedback` table (a trigger blocks update and delete), and the newest decision wins.

- A decision applies to the **exact member set** (same key). It survives rebuilds and the pruning of old runs.
- If the member set changes, the old decision is **not applied**. The cluster is shown as "Changed since review", with the earlier decision and its overlap, and needs a new decision. A different member set is a different claim.
- "Confirmed" means "worth treating as one group in this app", not proven ownership.
- Dismissed clusters are hidden from the default view and from the Overview/Radar cluster counts; "show dismissed" lists them. Nothing is deleted.
- The server reads the member list from the stored cluster; the browser only sends the key, verdict and note.

## Limits
- A rebuild reads at most 200 active wallets x 50 relationships each (as before). Tracing depth, node and API limits are configured in the relationship tracer, not here.
- Table/list view only: there is no interactive graph. There is no synchronized-entry signal (edge types are transfer, funding, shared counterparty, shared token).
- Decisions are cluster-level, not edge-level. Nothing but the counts uses them yet; M13 consensus will discount related clusters.
- Saving a run is several Supabase requests, not one transaction (see "Versioned"). Not run against a live Supabase project; the SQL is tested on PGlite.
- No settings UI for `minConfidence` / `minEvidence` yet (code defaults, stored with each run).
