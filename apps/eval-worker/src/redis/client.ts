import { RedisClient } from "bun";

export interface EvaluationRedis {
  send: (command: string, args: string[]) => Promise<unknown>;
}

export class StreamGroupExists extends Error {}

export const createEvaluationRedis = (url: string) => {
  let client: RedisClient | undefined;
  let closed = false;

  return {
    send: async (command: string, args: string[]): Promise<unknown> => {
      if (closed) throw new Error("Evaluation Redis closed");

      client ??= new RedisClient(url, {
        connectionTimeout: 1000,
        maxRetries: 0,
        autoReconnect: false,
        enableOfflineQueue: false,
      });
      const connection = client;
      let timer: ReturnType<typeof setTimeout> | undefined;

      try {
        return await Promise.race([
          (async () => {
            if (!connection.connected) await connection.connect();

            return connection.send(command, args);
          })(),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
              () => reject(new Error("Evaluation Redis timeout")),
              1500,
            );
          }),
        ]);
      } catch (error) {
        if (error instanceof Error && /^BUSYGROUP\b/.test(error.message))
          throw new StreamGroupExists();

        connection.close();
        client = undefined;
        // Raw Redis errors can contain credentials; deliberately discard the cause.
        // eslint-disable-next-line preserve-caught-error
        throw new Error("Evaluation Redis unavailable");
      } finally {
        clearTimeout(timer);
      }
    },

    close: () => {
      closed = true;
      client?.close();
      client = undefined;
    },
  };
};
