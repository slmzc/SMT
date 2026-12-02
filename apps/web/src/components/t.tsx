"use client";

import { useT } from "./lang";

/** A fixed piece of interface text in the chosen language. Works inside both server and client components. */
export function T({ s }: { s: string }) {
  return useT()(s);
}

/** An <option> must hold plain text, so it translates itself. */
export function TOption({ value, s }: { value: string; s: string }) {
  return <option value={value}>{useT()(s)}</option>;
}
