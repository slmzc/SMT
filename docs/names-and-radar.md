# Solana names and the buy radar (v0.7.14)

## Names
- Lookups go to `SNS_PROXY_URL` (default `https://sdk-proxy-v2.sns.id`, described by SNS as experimental; `none` turns names off).
- Old `.sol` names became `.sns`; `.sol` resolution is paused until the new `.sol` launches. A typed `.sol` name is looked up as `.sns` and the page says so. Re-check `packages/shared/src/name-service.ts` when the new `.sol` is live.
- Not verified against the live service.

## Buy radar (front page)
Shows tokens bought by followed wallets in 1h / 6h / 24h. Money-linked wallets count once as independent. A buy only appears if the app has seen it:

1. **Check now / keep checking** (page open). Works even while scheduled monitoring is paused. A wallet's first check only starts it; its later trades count.
2. **Scheduled** (page closed): press "Start monitoring" on Live Activity and call `POST /api/monitor/tick` from a scheduler (`docs/scheduler.md`).
3. **Pushed** (fastest): set `SMIA_WEBHOOK_SECRET` (24+ chars), redeploy, and create a Helius enhanced webhook (type SWAP) to `https://<site>/api/webhooks/helius` with the same value as its auth header, listing the followed addresses. Pushed trades are stored even while monitoring is paused. The address list is maintained by hand. Helius charges per event, outside the app's daily cap.

No database migration. The webhook payload handling is not verified against live Helius.

## Deploy
Upload/redeploy as before. Both new environment variables are optional.
