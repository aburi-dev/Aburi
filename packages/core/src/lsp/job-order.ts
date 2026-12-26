export interface OrderedJobs<Job, Answer> {
  readonly jobs: readonly Job[]
  readonly concurrency: number
  readonly ask: (job: Job) => Promise<Answer>
  /** Asked before each job starts, and never where none is left; once it says no, no later job starts. */
  readonly mayAsk: () => boolean
  /** Handed the answers in job order; once it says no, no later job starts and no later answer is read. */
  readonly read: (job: Job, answer: Answer) => boolean
}

/**
 * Asks `jobs`, `concurrency` at a time, and reads each answer once those of every job before it
 * have been read, so which answers are read is the same whatever order they arrive in. Settles
 * once every job that started has answered. A job whose `ask` rejects has no answer to read; the
 * rest are read all the same, and the whole then rejects as the first such job did.
 */
export async function askInJobOrder<Job, Answer>(input: OrderedJobs<Job, Answer>): Promise<void> {
  const { jobs, ask, mayAsk, read } = input
  const arrived = new Map<number, PromiseSettledResult<Answer>>()
  let asked = 0
  let answersRead = 0
  let stopped = false
  const rejections: PromiseRejectedResult[] = []

  const readArrived = (): void => {
    while (!stopped) {
      const job = jobs[answersRead]
      const next = arrived.get(answersRead)
      if (job === undefined || next === undefined) return
      arrived.delete(answersRead)
      answersRead += 1
      if (next.status === "rejected") rejections.push(next)
      else stopped = !read(job, next.value)
    }
  }

  const answerOf = async (job: Job): Promise<Answer> => ask(job)

  const work = async (): Promise<void> => {
    while (!stopped) {
      const index = asked
      const job = jobs[index]
      if (job === undefined || !mayAsk()) return
      asked += 1
      const [answer] = await Promise.allSettled([answerOf(job)])
      arrived.set(index, answer)
      readArrived()
    }
  }

  const workers = Math.min(Math.max(1, input.concurrency), jobs.length)
  await Promise.all(Array.from({ length: workers }, work))
  const [rejection] = rejections
  if (rejection !== undefined) throw rejection.reason
}
