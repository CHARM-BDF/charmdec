import type { ProviderName } from "../types.js";

export type { ProviderName };

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  thoughtSignature?: string;
}

export interface ChatMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolCallId?: string;
  toolCalls?: ToolCall[];
  rawContent?: unknown[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface StreamEvent {
  type: "delta" | "tool_call" | "done" | "error";
  content?: string;
  toolCall?: ToolCall;
  error?: string;
  rawContent?: unknown[];
  usage?: {
    promptTokens: number;
    completionTokens: number;
  };
}

export interface StreamOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  toolChoice?: "auto" | "none";
}

export interface LLMProvider {
  stream(
    messages: ChatMessage[],
    tools?: ToolDefinition[],
    options?: StreamOptions
  ): AsyncIterable<StreamEvent>;
}
