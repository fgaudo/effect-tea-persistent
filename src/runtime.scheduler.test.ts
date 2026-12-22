/** The scheduler that a search of orders runs the worlds under: `runtime.test_scheduler.ts`. */
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { TestClock } from 'effect/testing'
import { scheduled } from './runtime.test_scheduler.ts'

const seeds = Array.from({ length: 200 }, (_, seed) => seed)

/** Three fibers that each write their letter four times, a step apart. */
const written = (seed: number) => {
  const log: Array<string> = []
  const write = (letter: string) => Effect.replicateEffect(Effect.sync(() => log.push(letter)), 4, { discard: true })
  scheduled(() => Effect.all(['a', 'b', 'c'].map(write), { concurrency: 'unbounded' }), seed)
  return log.join('')
}

test('a seed gives one order, and other seeds give others', () => {
  const orders = seeds.map(written)
  expect(seeds.map(written)).toEqual(orders)
  expect(orders).toContain('aaaabbbbcccc')
  expect(new Set(orders).size).toBeGreaterThan(20)
})

test('some seed loses one of two updates that a step divides', () => {
  const counts = seeds.map((seed) => {
    let count = 0
    const increment = Effect.flatMap(Effect.sync(() => count), (read) => Effect.sync(() => void (count = read + 1)))
    scheduled(() => Effect.all([increment, increment], { concurrency: 'unbounded' }), seed)
    return count
  })
  expect(new Set(counts)).toEqual(new Set([1, 2]))
})

test('idle ends once every other fiber has ended or waits, under a clock of the tests too', () => {
  for (const seed of seeds) {
    const exit = scheduled((idle) =>
      Effect.gen(function*() {
        const log: Array<string> = []
        const wrote = (text: string) => Effect.sync(() => log.push(text))
        yield* Effect.forkChild(Effect.gen(function*() {
          for (let turn = 0; turn < 3; turn++) yield* Effect.yieldNow
          yield* wrote('waits')
          yield* Effect.sleep(10)
          yield* wrote('woken')
        }))
        yield* idle
        yield* wrote('idle')
        yield* TestClock.adjust(10)
        yield* idle
        return log
      }).pipe(Effect.provide(TestClock.layer())), seed)
    expect(exit).toEqual(Exit.succeed(['waits', 'idle', 'woken']))
  }
})

test('a run that waits for ever gives no exit', () => {
  expect(scheduled(() => Effect.never, 1)).toBeUndefined()
})
