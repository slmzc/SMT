# Parts of a token page that load by themselves (v0.7.38)

## Opening a page
The Explore token page and the saved token page show at once. Early buyers, Big holders, Risk / contract checks and Other networks then fill in one by one (a grey "Loading…" card is shown meanwhile). The reads are the same ones the buttons start, so a result already saved is shown without any provider call.

**Settings → Data providers → "Load early buyers, big holders … by themselves"** (default 1). Set 0 and every read waits for its button again. A first read of a token uses the usual daily key budget (Early buyers ~2 Helius calls on Solana or up to ~35 Alchemy calls on EVM, Big holders 4 Helius calls on Solana, Solana risk 2 calls); EVM big holders, GoPlus and Other networks are keyless. A read that gave nothing is not started again by itself for 10 minutes (per server instance), so a failing provider is not hammered by page views.

## Buttons and "Search again"
They no longer reload the page. A marked link (`data-live`) refreshes only the region it belongs to:
- Explore token page: the page is fetched again in the background with `live=1` and the `reads` region is replaced by the answer. The refresh only does what the pressed link asks; it never starts the other automatic reads.
- Saved token page: the region holds buttons that must stay alive (save a buyer wallet), so React renders it again through the router instead of swapping HTML.
Without JavaScript, or if anything fails, the link is followed as a normal page load, so every button still works.

## Limits
- On the Explore page the whole page is rendered again on the server for a refresh (only the region is replaced in the browser).
- Copy buttons inside a swapped region are handled by a small click handler, since the swapped HTML is not hydrated.
- On a saved Solana token the early buyers still come from the saved analysis (Analyze button); only Big holders and Other networks load by themselves there.
- On a saved token page the "big holder" marks inside the buyers table appear from the next visit (they use stored holders).
- Demo mode keeps demo reads in server memory only (nothing is saved).
- Solana risk checks are now saved (snapshot kind `sol_risk`, migration 0039); earlier they were read again every time.
