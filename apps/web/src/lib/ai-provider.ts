import "server-only";
import type { AiRequest, AiResponse, AiProviderConfig } from "@smia/shared";
import { logger } from "./logger";

/**
 * AI provider abstraction — routes requests to the configured LLM provider.
 *
 * Supported providers:
 * - "openai"    — OpenAI-compatible API (GPT-4o, GPT-4o-mini, etc.)
 * - "anthropic" — Anthropic Claude API
 * - "ollama"    — Self-hosted Ollama (local models)
 * - "none"      — Disabled (returns a placeholder)
 *
 * API keys are read from environment:
 *   OPENAI_API_KEY, ANTHROPIC_API_KEY
 *
 * For ollama, baseUrl defaults to http://localhost:11434
 */

export interface AiProvider {
  name: string;
  complete(req: AiRequest): Promise<AiResponse>;
}

// ── OpenAI-compatible provider ───────────────────────

function openaiProvider(config: AiProviderConfig): AiProvider {
  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = config.baseUrl ?? "https://api.openai.com/v1";
  return {
    name: "openai",
    async complete(req) {
      if (!apiKey) throw new Error("OPENAI_API_KEY is not set");
      const start = Date.now();
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: config.model || "gpt-4o-mini",
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.prompt },
          ],
          max_tokens: req.maxTokens ?? 1024,
          temperature: 0.3,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`OpenAI API error ${res.status}: ${body.slice(0, 200)}`);
      }
      const data = await res.json();
      return {
        text: data.choices?.[0]?.message?.content ?? "",
        provider: "openai",
        tokensUsed: data.usage?.total_tokens,
        durationMs: Date.now() - start,
      };
    },
  };
}

// ── Anthropic provider ───────────────────────────────

function anthropicProvider(config: AiProviderConfig): AiProvider {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const baseUrl = config.baseUrl ?? "https://api.anthropic.com";
  return {
    name: "anthropic",
    async complete(req) {
      if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");
      const start = Date.now();
      const res = await fetch(`${baseUrl}/v1/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: config.model || "claude-sonnet-4-20250514",
          system: req.system,
          messages: [{ role: "user", content: req.prompt }],
          max_tokens: req.maxTokens ?? 1024,
          temperature: 0.3,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Anthropic API error ${res.status}: ${body.slice(0, 200)}`);
      }
      const data = await res.json();
      const textBlock = data.content?.find((b: { type: string }) => b.type === "text");
      return {
        text: textBlock?.text ?? "",
        provider: "anthropic",
        tokensUsed: (data.usage?.input_tokens ?? 0) + (data.usage?.output_tokens ?? 0),
        durationMs: Date.now() - start,
      };
    },
  };
}

// ── Ollama provider (self-hosted) ────────────────────

function ollamaProvider(config: AiProviderConfig): AiProvider {
  const baseUrl = config.baseUrl ?? "http://localhost:11434";
  return {
    name: "ollama",
    async complete(req) {
      const start = Date.now();
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.model || "llama3.2",
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.prompt },
          ],
          stream: false,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Ollama error ${res.status}: ${body.slice(0, 200)}`);
      }
      const data = await res.json();
      return {
        text: data.message?.content ?? "",
        provider: "ollama",
        durationMs: Date.now() - start,
      };
    },
  };
}

// ── Disabled provider ────────────────────────────────

const disabledProvider: AiProvider = {
  name: "none",
  async complete() {
    return { text: "", provider: "none", durationMs: 0 };
  },
};

// ── Factory ──────────────────────────────────────────

export function createAiProvider(config: AiProviderConfig): AiProvider {
  if (!config.enabled) return disabledProvider;
  switch (config.provider) {
    case "openai": return openaiProvider(config);
    case "anthropic": return anthropicProvider(config);
    case "ollama": return ollamaProvider(config);
    default: return disabledProvider;
  }
}

/** Safe wrapper — catches errors, logs, and returns null. */
export async function aiComplete(config: AiProviderConfig, req: AiRequest): Promise<AiResponse | null> {
  if (!config.enabled) return null;
  try {
    const provider = createAiProvider(config);
    const res = await provider.complete(req);
    logger.info("ai.complete", { feature: req.feature, provider: res.provider, tokens: res.tokensUsed, ms: res.durationMs });
    return res;
  } catch (e) {
    logger.warn("ai.complete failed", { feature: req.feature, error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}
