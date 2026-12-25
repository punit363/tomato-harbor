import { RedisClient } from "bun";
import type { RedisCommands } from "./redis-circuit.store.js";

export const createCircuitRedis = (
  url: string,
): RedisCommands & { close: () => void } => {
  let client: RedisClient | undefined;
  let closed = false;
  let connecting: Promise<void> | undefined;

  return {
    send: async (command, args) => {
      if (closed) throw new Error("Circuit client closed");

      client ??= new RedisClient(url, {
        connectionTimeout: 500,
        maxRetries: 0,
        enableOfflineQueue: false,
        autoReconnect: false,
      });

      const connection = client;
      let timer: ReturnType<typeof setTimeout> | undefined;

      try {
        return await Promise.race([
          (async () => {
            if (!connection.connected) {
              connecting ??= connection.connect();
              await connecting;
            }

            return connection.send(command, args);
          })(),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              connection.close();

              if (client === connection) {
                client = undefined;
                connecting = undefined;
              }

              reject(new Error("Circuit command timed out"));
            }, 500);
          }),
        ]);
      } catch {
        connection.close();

        if (client === connection) {
          client = undefined;
          connecting = undefined;
        }

        throw new Error("Circuit storage unavailable");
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
