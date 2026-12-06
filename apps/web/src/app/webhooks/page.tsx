import { getT } from "@/lib/lang-server";
import { PageHeader } from "@/components/ui";
import { getWebhookAddresses, checkWebhookStatus } from "./actions";
import { WebhookAddForm, WebhookSyncButton, WebhookAddressRow } from "./webhook-controls";

export const dynamic = "force-dynamic";
export const metadata = { title: "Webhook Manager" };

export default async function WebhooksPage() {
  const t = await getT();
  const { manageable } = await checkWebhookStatus();

  if (!manageable) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <PageHeader title={t("Webhook Manager")} />
        <div className="card p-6 text-center">
          <p className="text-2xl mb-3">🔗</p>
          <p className="font-semibold text-lg mb-2">{t("Not configured")}</p>
          <p className="text-muted text-sm">{t("Set HELIUS_API_KEY and HELIUS_WEBHOOK_ID in environment variables to manage webhook addresses.")}</p>
        </div>
      </div>
    );
  }

  const result = await getWebhookAddresses();
  const addresses = result.ok ? result.addresses : [];
  const error = result.ok ? null : result.error;

  return (
    <div className="mx-auto max-w-3xl p-6">
      <PageHeader title={t("Webhook Manager")} />
      <p className="text-muted text-sm mb-6">{t("Manage Helius webhook addresses from your app.")}</p>

      {/* Add address form */}
      <div className="card p-5 mb-5">
        <h3 className="font-semibold mb-3">{t("Add Address")}</h3>
        <WebhookAddForm />
      </div>

      {/* Sync all wallets button */}
      <div className="card p-5 mb-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="font-semibold">{t("Sync All Wallets")}</h3>
            <p className="text-muted text-xs mt-1">{t("Sync all active Solana wallets to the webhook.")}</p>
          </div>
          <WebhookSyncButton />
        </div>
      </div>

      {/* Current addresses */}
      <div className="card p-5">
        <h3 className="font-semibold mb-1">{t("Webhook addresses")}</h3>
        {error && <p className="text-bad text-sm mb-3">{error}</p>}
        <p className="text-muted text-xs mb-4">{addresses.length} {t("addresses on webhook")}</p>

        {addresses.length === 0 ? (
          <p className="text-muted text-sm text-center py-6">{t("No addresses on webhook yet.")}</p>
        ) : (
          <div className="space-y-1.5 max-h-[60vh] overflow-y-auto">
            {addresses.map((addr) => (
              <WebhookAddressRow key={addr} address={addr} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
