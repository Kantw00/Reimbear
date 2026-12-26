type Stoppable = { stop(): Promise<unknown> }

/** What was started and is to be stopped, in the order in which it was asked for. What still starts counts too. */
const started: Promise<Stoppable>[] = []

/** Gives what starts, and sees to it that `stopAll` stops it, even when that is called before it has started. */
export function stoppedLater<Service extends Stoppable>(starting: Promise<Service>): Promise<Service> {
  started.push(starting)
  return starting
}

/** Stops all that was started, the last first. What fails to stop does not keep the rest. */
export async function stopAll(): Promise<void> {
  for (const service of await Promise.allSettled(started.splice(0).reverse())) {
    if (service.status === 'fulfilled') await service.value.stop().catch(() => undefined)
  }
}
