// S.H.I.E.L.D. Pillar 15: Asynchronous Sequential Write Queue (FIFO)

type QueueTask<T = void> = () => Promise<T>;

class MutationQueue {
  private chain: Promise<unknown> = Promise.resolve();
  private minIntervalMs = 50;

  public enqueue<T = void>(task: QueueTask<T>): Promise<T> {
    const nextPromise = this.chain.then(async () => {
      try {
        return await task();
      } finally {
        if (this.minIntervalMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, this.minIntervalMs));
        }
      }
    });

    // Preserva la continuidad secuencial FIFO incluso si una tarea falla
    this.chain = nextPromise.catch(() => {});
    return nextPromise;
  }
}

export const mutationQueue = new MutationQueue();
