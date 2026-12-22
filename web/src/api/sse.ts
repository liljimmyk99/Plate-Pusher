/** One Server-Sent Event: its `event:` name ("message" when absent) and its `data:` lines joined by "\n". */
export type ServerEvent = { event: string; data: string };

/**
 * Reads a `text/event-stream` body (fetch + a stream reader, because `EventSource` can't send the
 * bearer token). Yields each event once its blank line arrives; comments (`:`) and events without
 * data are skipped.
 *
 * @param body - The response's body.
 * @returns The events, as they arrive.
 */
export async function* readServerEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ServerEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = done ? "" : (blocks.pop() ?? "");
      for (const block of blocks) {
        let event = "message";
        const data: string[] = [];
        for (const line of block.split(/\r?\n/)) {
          const colon = line.indexOf(":");
          const field = colon === -1 ? line : line.slice(0, colon);
          const val = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
          if (field === "event") event = val;
          else if (field === "data") data.push(val);
        }
        if (data.length) yield { event, data: data.join("\n") };
      }
      if (done) return;
    }
  } finally {
    reader.releaseLock();
  }
}
