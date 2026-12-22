import { readServerEvents } from "./sse";

/**
 * Builds a response body that arrives in pieces.
 * @param chunks - The text of each piece, in order.
 * @returns A stream of the pieces as bytes.
 */
function streamOf(...chunks: string[]) {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    /**
     * Sends every chunk at once and closes the stream.
     * @param c - The stream's controller.
     */
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}

/**
 * Reads every server-sent event in a body.
 * @param body - The stream to read to its end.
 * @returns The events, in order.
 */
async function all(body: ReadableStream<Uint8Array>) {
  const out = [];
  for await (const e of readServerEvents(body)) out.push(e);
  return out;
}

describe("readServerEvents", () => {
  it("parses named events split across chunks, skipping comments", async () => {
    const events = await all(streamOf(": hello\n\nevent: progress\nda", 'ta: {"a":1}\n\n', "event: finished\r\ndata: x\r\ndata: y\r\n\r\n"));
    expect(events).toEqual([
      { event: "progress", data: '{"a":1}' },
      { event: "finished", data: "x\ny" },
    ]);
  });

  it("yields a last event that ends without its blank line", async () => {
    expect(await all(streamOf("data: tail"))).toEqual([{ event: "message", data: "tail" }]);
  });
});
