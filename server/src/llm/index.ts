import type { LLMProvider, ProviderName } from "./types.js";
import { AnthropicProvider } from "./providers/anthropic.js";
import { OpenAIProvider } from "./providers/openai.js";
import { GeminiProvider } from "./providers/gemini.js";
import { OllamaProvider } from "./providers/ollama.js";
import { VertexProvider } from "./providers/vertex.js";

export interface CreateProviderOptions {
  apiKey?: string;
  googleCloudProject?: string;
  googleCloudLocation?: string;
}

export class LLMService {
  createProvider(
    name: ProviderName,
    apiKeyOrOpts?: string | CreateProviderOptions
  ): LLMProvider {
    const opts: CreateProviderOptions =
      typeof apiKeyOrOpts === "string"
        ? { apiKey: apiKeyOrOpts }
        : apiKeyOrOpts || {};
    const k = (opts.apiKey || "").trim();
    switch (name) {
      case "anthropic": {
        const key = k || (process.env.ANTHROPIC_API_KEY || "").trim();
        if (!key) throw new Error("Anthropic API key is missing");
        return new AnthropicProvider({ apiKey: key });
      }
      case "bedrock":
        return new AnthropicProvider({
          bedrock: true,
          awsRegion: process.env.AWS_REGION,
        });
      case "openai": {
        const key = k || (process.env.OPENAI_API_KEY || "").trim();
        if (!key) throw new Error("OpenAI API key is missing");
        return new OpenAIProvider(key);
      }
      case "gemini": {
        const key = k || (process.env.GOOGLE_API_KEY || "").trim();
        if (!key) throw new Error("Google API key is missing");
        return new GeminiProvider(key);
      }
      case "vertex": {
        const project =
          (opts.googleCloudProject || "").trim() ||
          (process.env.GOOGLE_CLOUD_PROJECT || "").trim();
        const location =
          (opts.googleCloudLocation || "").trim() ||
          (process.env.GOOGLE_CLOUD_LOCATION || "").trim() ||
          "global";
        if (!project) {
          throw new Error(
            "Google Cloud project is not set. Set GOOGLE_CLOUD_PROJECT in server/.env or enter it in Settings (with `gcloud auth application-default login`)."
          );
        }
        return new VertexProvider({ project, location });
      }
      case "ollama":
        return new OllamaProvider(process.env.OLLAMA_HOST);
      default:
        throw new Error(`Unknown provider: ${String(name)}`);
    }
  }
}

export function scrubKeys(text: string): string {
  return text
    .replace(/sk-ant-[A-Za-z0-9_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-[A-Za-z0-9_-]{16,}/g, "[REDACTED_KEY]")
    .replace(/AIza[A-Za-z0-9_-]{20,}/g, "[REDACTED_KEY]");
}
