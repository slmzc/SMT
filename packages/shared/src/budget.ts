import type { WalletRepository } from "./repository";
import { utcDay } from "./trace-service";

/**
 * M4.8 provider budget. `reserveProviderUsage` is an atomic check-and-add (SQL: reserve_provider_usage), so two
 * parallel callers can never push the day past the cap (the M3 read-then-add pattern could overshoot).
 *
 * Automation (trigger = tick) is additionally limited to a share of the daily cap (SMIA_AUTOMATION_SHARE); the
 * remainder is left for manual use. The share is tracked on a second usage row (`<provider>:automation`) and both
 * reservations are atomic; a partial grant on the second step is handed back, so neither cap is ever exceeded.
 */
export type BudgetWallets = Pick<WalletRepository, "reserveProviderUsage" | "releaseProviderUsage" | "getProviderUsage" | "addProviderUsage">;

export const automationKey = (provider: string) => `${provider}:automation`;

/** Share of the daily cap automation may use (rounded down; at least 1 call when the cap allows any). */
export function automationCap(dailyCap: number, sharePercent: number): number {
  if (dailyCap <= 0) return 0;
  const share = Math.min(100, Math.max(0, sharePercent));
  return Math.max(1, Math.floor((dailyCap * share) / 100));
}

export interface ReserveRequest {
  provider: string;
  day: string;
  calls: number;
  dailyCap: number;
  /** Set for automation (tick) reservations. */
  automationShare?: number;
}

/** Returns how many calls were granted (0..calls). Never throws on an exhausted budget. */
export async function reserveBudget(wallets: Pick<BudgetWallets, "reserveProviderUsage" | "releaseProviderUsage">, req: ReserveRequest): Promise<number> {
  const want = Math.max(0, Math.floor(req.calls));
  if (want === 0) return 0;
  if (req.automationShare === undefined) {
    return (await wallets.reserveProviderUsage(req.provider, req.day, want, req.dailyCap)).granted;
  }
  const key = automationKey(req.provider);
  const a = await wallets.reserveProviderUsage(key, req.day, want, automationCap(req.dailyCap, req.automationShare));
  if (a.granted === 0) return 0;
  const t = await wallets.reserveProviderUsage(req.provider, req.day, a.granted, req.dailyCap);
  if (t.granted < a.granted) await wallets.releaseProviderUsage(key, req.day, a.granted - t.granted);
  return t.granted;
}

/**
 * A reserved block of calls. `wallets()` returns a view of the wallet repository whose provider-usage methods draw from
 * the reservation instead of the shared counter, so existing services (scanToken, scanAndIngestHolders, processQueue)
 * work unchanged: they see `dailyCap = granted` and `used = granted - left`, and can never spend more than was reserved.
 * `release()` returns the unused part to the pool (both rows for automation).
 */
export class BudgetLease {
  private left: number;
  private released = false;

  constructor(
    private base: BudgetWallets,
    readonly provider: string,
    readonly day: string,
    readonly granted: number,
    private automation: boolean,
  ) {
    this.left = granted;
  }

  get remaining() {
    return this.left;
  }
  get used() {
    return this.granted - this.left;
  }

  wallets<T extends BudgetWallets>(real: T): T {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const lease = this;
    return new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === "getProviderUsage") return async (provider: string) => (provider === lease.provider ? lease.used : target.getProviderUsage(provider, lease.day));
        if (prop === "addProviderUsage") {
          return async (provider: string, day: string, calls: number) => {
            if (provider !== lease.provider) return target.addProviderUsage(provider, day, calls);
            lease.left = Math.max(0, lease.left - Math.max(0, Math.floor(calls)));
            return lease.used;
          };
        }
        const v = Reflect.get(target, prop, receiver);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
  }

  /** Gives the unused calls back. Idempotent. */
  async release(): Promise<number> {
    if (this.released) return 0;
    this.released = true;
    const unused = this.left;
    if (unused > 0) {
      await this.base.releaseProviderUsage(this.provider, this.day, unused);
      if (this.automation) await this.base.releaseProviderUsage(automationKey(this.provider), this.day, unused);
    }
    return unused;
  }
}

/** Reserves up to `calls` and wraps them in a lease (granted may be 0). */
export async function leaseBudget(base: BudgetWallets, req: ReserveRequest): Promise<BudgetLease> {
  const granted = await reserveBudget(base, req);
  return new BudgetLease(base, req.provider, req.day, granted, req.automationShare !== undefined);
}
