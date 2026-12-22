/**
 * What step 57 of the roadmap rests on: the process of `spikes/process/`, with one owner of a step and one process
 * under the runtime and a rehearsal, keeps the promises of the drawn worlds on the three hosts, and in the orders of
 * the fibers that a seed decides. The worlds hold the forms of the bugs the process takes out, and lack those of the
 * bugs it leaves: a value that is stored and not read back, which step 59 fixes.
 *
 * Each search is a process of its own, which loads the spike in place of `src/runtime.ts` and `src/rehearse.ts` by
 * `spikes/process/instead.ts`. Step 57 moves the spike into `src/`, and deletes this file with it.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const env = { ...process.env, BUN_OPTIONS: '--preload ./spikes/process/instead.ts' }

/** What a process of `command` writes and how it ends, on the spike. */
const onSpike = async (command: ReadonlyArray<string>) => {
  const child = Bun.spawn(['bun', ...command], { cwd: root, env, stdout: 'pipe', stderr: 'ignore' })
  const said = await new Response(child.stdout).text()
  return { said, code: await child.exited }
}

const left = '--without=142,143,144,157'

test('the worlds keep their promises on the spike, on the three hosts', async () => {
  const { said, code } = await onSpike(['scripts/worlds.ts', '--seconds=15', '--jobs=2', left])
  expect({ code, said: said.split('\n').at(-2) }).toEqual({ code: 0, said: expect.stringMatching(/^0 kinds of faults in \d+ worlds$/) })
}, 60_000)

test('the worlds keep their promises on the spike, in the orders of a seed', async () => {
  const { said, code } = await onSpike(['scripts/worlds.ts', '--orders', '--seconds=15', '--jobs=2', left])
  expect({ code, said: said.split('\n').at(-2) }).toEqual({ code: 0, said: expect.stringMatching(/^0 kinds of faults in \d+ worlds$/) })
}, 60_000)

// Bug 135: on `src/runtime.ts` the process hangs, and the child is killed.
test('two readings that wait on one entity leave the process of the spike running', async () => {
  expect((await onSpike(['src/runtime.test_wake.ts'])).said).toBe('waiting\nended\n')
}, 20_000)
