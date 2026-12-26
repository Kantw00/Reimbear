/** Makes those who wait for the same thing wait one behind the other, within this server. */
export type Line = {
  /** Runs a task once those that came before it for the key are over. */
  inTurn<T>(key: string, run: () => Promise<T>): Promise<T>
  /** Waits until `nudge` is called for the key, or for that time. Only the task whose turn it is calls it. */
  pause(key: string, longestMs: number): Promise<void>
  nudge(key: string): void
}

export function createLine(): Line {
  /** The end of the last task of each line. */
  const lasts = new Map<string, Promise<void>>()
  const pauses = new Map<string, () => void>()

  return {
    async inTurn(key, run) {
      const before = lasts.get(key)
      const { promise: over, resolve: leave } = Promise.withResolvers<void>()
      lasts.set(key, over)
      await before
      try {
        return await run()
      } finally {
        if (lasts.get(key) === over) lasts.delete(key)
        leave()
      }
    },

    pause(key, longestMs) {
      return new Promise((resolve) => {
        const goOn = () => {
          clearTimeout(timer)
          pauses.delete(key)
          resolve()
        }
        const timer = setTimeout(goOn, longestMs)
        pauses.set(key, goOn)
      })
    },

    nudge: (key) => pauses.get(key)?.(),
  }
}
