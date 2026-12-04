export interface ParsedSSEEvent {
  event: string;
  data: Record<string, unknown>;
}

export async function* parseSSE(
  response: Response
): AsyncGenerator<ParsedSSEEvent> {
  const reader = response.body?.getReader();
  if (!reader) return;

  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";

    for (const part of parts) {
      let event = "message";
      const dataLines: string[] = [];
      for (const line of part.split("\n")) {
        if (line.startsWith("event:")) {
          event = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) continue;
      const raw = dataLines.join("\n");
      try {
        yield { event, data: JSON.parse(raw) as Record<string, unknown> };
      } catch {
        yield { event, data: { raw } };
      }
    }
  }
}
