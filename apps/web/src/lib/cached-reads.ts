import "server-only";
import { cache } from "react";
import type { EvmChain } from "@smia/shared";
import { loadEvmLaunch } from "./evm-intel";

/** One early-buyers read per page view, however many parts of the page ask for it. */
export const launchOf = cache((chain: EvmChain, address: string, read: boolean, again: boolean) => loadEvmLaunch(chain, address, { read, again }));
