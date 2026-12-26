export interface RedisCommands {
  send: (command: string, args: string[]) => Promise<unknown>;
}
