export interface OrderedJobs<Job, Answer> {
  readonly jobs: readonly Job[]
  readonly concurrency: number
  /** Never rejects: an answer says what went wrong. */
  readonly ask: (job: Job) => Promise<Answer>
  /** Asked before each job starts; once it says no, no later job starts. */
  readonly mayAsk: () => boolean
  /** Handed the answers in job order; once it says no, no later job starts and no later answer is read. */
  readonly read: (job: Job, answer: Answer) => boolean
}

/**
 * Asks `jobs`, `concurrency` at a time, and reads each answer once those of every job before it
 * have been read, so which answers are read is the same whatever order they arrive in. Resolves
 * once every job that started has answered.
 */
export async function askInJobOrder<Job, Answer>(input: OrderedJobs<Job, Answer>): Promise<void> {
  const { jobs, ask, mayAsk, read } = input
  const arrived = new Map<number, { readonly answer: Answer }>()
  let asked = 0
  let answersRead = 0
  let stopped = false

  const readArrived = (): void => {
    while (!stopped) {
      const job = jobs[answersRead]
      const next = arrived.get(answersRead)
      if (job === undefined || next === undefined) return
      arrived.delete(answersRead)
      answersRead += 1
      stopped = !read(job, next.answer)
    }
  }

  const work = async (): Promise<void> => {
    while (!stopped && mayAsk()) {
      const index = asked
      const job = jobs[index]
      if (job === undefined) return
      asked += 1
      arrived.set(index, { answer: await ask(job) })
      readArrived()
    }
  }

  const workers = Math.min(Math.max(1, input.concurrency), jobs.length)
  await Promise.all(Array.from({ length: workers }, work))
}
