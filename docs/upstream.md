# Facts for a report to Effect

What was measured of a fault of [Effect-TS/effect](https://github.com/Effect-TS/effect), for whoever judges it again and
writes the issue. It is no draft. The owner chose on 2026-12-24 to have it judged anew and to write the draft, and only
the owner posts it. This file goes once the issue is posted or dropped.

## Iterating a closed `FiberSet` or `FiberMap` throws

**What happens.** Once the scope of a `FiberSet` is closed, iterating the set throws a `TypeError`. A `FiberMap` does
the same. An open one gives its fibers.

**Why it seems wrong.**

- Both types are declared `Iterable`, so `[...set]` compiles under `strict`, and nothing says that it may throw.
- `FiberSet.size` and `FiberMap.size` give 0 for a closed one, and do not fail.
- The code that iterates a set often does not know whether its scope has closed.

### The reproduction

It needs Effect alone. Save it as `repro.mjs`, beside an install of `effect`.

```js
import { Effect, Exit, FiberMap, FiberSet, Scope } from "effect"

const show = (what, f) => {
  try {
    console.log(what, "->", f())
  } catch (e) {
    console.log(what, "->", String(e))
  }
}

await Effect.runPromise(Effect.gen(function*() {
  const scope = yield* Scope.make()
  const set = yield* Effect.provideService(FiberSet.make(), Scope.Scope, scope)
  const map = yield* Effect.provideService(FiberMap.make(), Scope.Scope, scope)
  yield* FiberSet.run(set, Effect.never)
  yield* FiberMap.run(map, "a", Effect.never)
  show("open set", () => [...set].length)
  show("open map", () => [...map].length)
  yield* Scope.close(scope, Exit.void)
  show("closed set", () => [...set].length)
  show("closed map", () => [...map].length)
}))
```

| | Expected | On Bun 1.4.5 | On Node 26.14.0 |
| - | -------- | ------------ | --------------- |
| open set, open map | 1 | 1 | 1 |
| closed set | 0 | `TypeError: undefined is not a function` | `TypeError: set is not iterable` |
| closed map | 0 | `TypeError: undefined is not a function` | `TypeError: map is not iterable` |

On a closed set, `for (const fiber of set)` and `Array.from(set)` throw too, with `undefined is not a function` on both.
What `set[Symbol.iterator]()` gives has no `next`.

### The versions

- It throws alike on 4.2.2, 4.2.1, 4.0.0, 3.22.6 and 3.10.0, each run on Bun 1.4.5 and on Node 26.14.0. No older
  version was run, so the first one with the fault is not known.
- 4.2.2 is the latest on npm on 2026-12-24. The source on `main` at `dae59779ac`, of that day, reads the same there. It
  was read, and not run.

### What was searched

On 2026-12-24, in the issues and the pull requests of the repository, open and closed: `FiberSet iterator`, `FiberMap
iterator`, `FiberSet closed`, `FiberSet iterate`, `FiberMap closed iterate`, `FiberSet scope closed throws`, `FiberSet
"not iterable"`, `FiberMap "not iterable"`, `FiberSet "undefined is not a function"` and `FiberMap "Iterable.empty"`.
The discussions were searched for `FiberSet`. None is about this fault, by its title. Effect's
[contributing guide](https://github.com/Effect-TS/.github/blob/main/CONTRIBUTING.md) asks for the latest version and a
small reproduction, prefers an issue to a pull request, and says nothing against a report written with an AI.

## For us, and not for the issue

- **How we met it.** The stop of our runtime walks its sets of fibers, and one of them may be closed. The throw took the
  place of our own error. That is bug 214 of [`bugs.md`](bugs.md), which step 89 of the [roadmap](roadmap.md) fixes with
  a workaround. The workaround's comment links the issue once it is posted.
- **The cause, by reading alone.** `[Symbol.iterator]` of `FiberSet.ts` and of `FiberMap.ts` returns `Iterable.empty()`
  for a closed one, which is an iterable and no iterator. The issue leaves it out, since Effect's own agents analyse
  each issue.
- **How serious it is.** It is small: nothing is lost, and a caller can read `state` first. It matters where code
  iterates a set beside a closing, since the throw comes in the middle of a cleanup.
