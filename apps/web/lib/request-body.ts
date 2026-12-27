export const readBoundedBody = async (request: Request, maxBytes = 65536) => {
  const reader = request.body?.getReader();

  if (!reader) return undefined;

  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        void reader.cancel().catch(() => undefined);
        reject(new Error("body_timeout"));
      }, 5000);
    });

    for (;;) {
      const next = await Promise.race([reader.read(), timeout]);

      if (next.done) break;

      size += next.value.byteLength;

      if (size > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error("body_limit");
      }

      chunks.push(next.value);
    }

    const bytes = new Uint8Array(size);
    let offset = 0;

    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
};
