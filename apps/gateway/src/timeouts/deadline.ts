import { ProviderError } from "../providers/provider-error.js";

// One scope owns upstream cancellation; each wait removes its abort listener.
export const createDeadline = (parent?: AbortSignal) => {
  const controller = new AbortController();
  const signal = parent
    ? AbortSignal.any([parent, controller.signal])
    : controller.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const failure = () =>
    signal.reason instanceof ProviderError
      ? signal.reason
      : new ProviderError("provider_cancelled", false);

  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };

  return {
    signal,
    stop,
    arm: (milliseconds: number) => {
      stop();
      timer = setTimeout(
        () => controller.abort(new ProviderError("provider_timeout", true)),
        milliseconds,
      );
    },
    run: async <T>(operation: () => PromiseLike<T>): Promise<T> => {
      if (signal.aborted) throw failure();

      let aborted: () => void = () => undefined;
      const cancellation = new Promise<never>((_resolve, reject) => {
        aborted = () => reject(failure());
        signal.addEventListener("abort", aborted, { once: true });
      });

      try {
        return await Promise.race([
          cancellation,
          Promise.resolve().then(() => {
            if (signal.aborted) throw failure();

            return operation();
          }),
        ]);
      } catch (error) {
        throw signal.aborted ? failure() : error;
      } finally {
        signal.removeEventListener("abort", aborted);
      }
    },
    dispose: () => {
      stop();
      controller.abort();
    },
  };
};
