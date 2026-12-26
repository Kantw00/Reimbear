/**
 * Settles as `work` does, or rejects with the code TIMED_OUT when that takes longer than `limitMs`. Nothing can stop
 * the work itself: it may still end later, and nobody learns how.
 */
export async function withinTime<T>(limitMs: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const tooLong = new Promise<never>((_, reject) => {
    const error = Object.assign(new Error('This took too long'), { code: 'TIMED_OUT' })
    timer = setTimeout(() => reject(error), limitMs)
  })
  try {
    return await Promise.race([work, tooLong])
  } finally {
    clearTimeout(timer)
  }
}
