/**
 * Loads the spike's process in place of `src/runtime.ts` and `src/rehearse.ts`, so that the tests and the worlds of
 * `src/` play on it, with no change of theirs:
 *
 *     BUN_OPTIONS='--preload ./spikes/process/instead.ts' bun run test:worlds --without=…
 *     bun test --preload ./spikes/process/instead.ts src/runtime.interruption.test.ts
 *
 * `BUN_OPTIONS` reaches the processes that play the worlds, which a flag of the first process does not.
 */
import { plugin } from 'bun'
import { resolve } from 'node:path'

const instead: Readonly<Record<string, string>> = {
  [resolve(import.meta.dir, '../../src/runtime.ts')]: resolve(import.meta.dir, 'runtime.ts'),
  [resolve(import.meta.dir, '../../src/rehearse.ts')]: resolve(import.meta.dir, 'rehearse.ts'),
}

plugin({
  name: 'the spike of the process',
  setup(build) {
    build.onLoad({ filter: /\/src\/(runtime|rehearse)\.ts$/ }, ({ path }) => {
      const spike = instead[path]
      if (spike === undefined) throw new Error(`no spike stands for ${path}`)
      return { contents: `export * from ${JSON.stringify(spike)}`, loader: 'ts' }
    })
  },
})
