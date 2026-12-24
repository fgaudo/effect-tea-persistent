# A draft for Effect

An issue for [Effect-TS/effect](https://github.com/Effect-TS/effect), which only the owner posts. This file goes once
the issue is posted or dropped.

On 2026-12-24 a session judged the fault anew and wrote the draft. A reviewer then judged the script alone, without the
draft or an opinion, and called it a bug. The same reviewer checked each sentence of the draft against a run. The owner
then chose a more cautious wording, which holds the same facts: the draft reports what looks odd, and does not say what
Effect should do, since using a closed resource may be left undefined.

The draft says what happens, and holds no analysis of the cause or of a fix. The owner chose so, since Effect's own
agents analyse each issue. Its lines are not wrapped, since GitHub keeps each break of an issue.

## The draft

Title: Iterating a `FiberSet` or `FiberMap` throws a `TypeError` once its scope is closed

### What version of Effect is running?

`effect@4.2.2`, on Bun 1.4.5 and Node 26.14.0.

### What steps can reproduce the bug?

Close the scope of a `FiberSet` or a `FiberMap`, then iterate the set or map. The script prints the `size` of each, then the number of elements that iterating it gives, or the error.

```js
import { Effect, Exit, FiberMap, FiberSet, Scope } from "effect"

const attempt = (f) => {
  try {
    return f()
  } catch (error) {
    return String(error)
  }
}

const program = Effect.gen(function*() {
  const scope = yield* Scope.make()
  const set = yield* Effect.provideService(FiberSet.make(), Scope.Scope, scope)
  const map = yield* Effect.provideService(FiberMap.make(), Scope.Scope, scope)
  yield* FiberSet.run(set, Effect.never)
  yield* FiberMap.run(map, "key", Effect.never)

  console.log("open set:", yield* FiberSet.size(set), "/", attempt(() => [...set].length))
  console.log("open map:", yield* FiberMap.size(map), "/", attempt(() => [...map].length))

  yield* Scope.close(scope, Exit.void)

  console.log("closed set:", yield* FiberSet.size(set), "/", attempt(() => [...set].length))
  console.log("closed map:", yield* FiberMap.size(map), "/", attempt(() => [...map].length))
})

await Effect.runPromise(program)
```

### What is the expected behavior?

The guide on [Tracking Fibers](https://effect.website/docs/v4/observability/tracking-fibers) says to inspect a `FiberSet` with `FiberSet.size` or by iterating over it directly. It does not say what to expect once the scope has closed. I expected the two to agree, and `size` is 0:

```
open set: 1 / 1
open map: 1 / 1
closed set: 0 / 0
closed map: 0 / 0
```

### What do you see instead?

On Node:

```
open set: 1 / 1
open map: 1 / 1
closed set: 0 / TypeError: set is not iterable
closed map: 0 / TypeError: map is not iterable
```

On Bun, both closed lines end with `TypeError: undefined is not a function`. `for...of` and `Array.from` throw a `TypeError` too.

### Additional information

Using a set or map after its scope has closed may be left undefined on purpose. It still looked odd to me, for these reasons:

- `size` gives 0 for the same closed set or map, while iterating it throws an error that does not say it is closed.
- Code that runs while the scope is still closing meets it too: the `onInterrupt` of a fiber in the set or map, and a finalizer added to the scope before the set or map was made.
- It changed in 3.0.0. `effect@2.4.19`, the release just before it, prints the output I expected, and `effect@3.0.0` prints the errors. To run the script on these two, use the adapter of `Effect.gen`: `function*(_)`, and `yield* _(effect)` for each effect. The script runs as it is on 3.22.6, 4.0.0 and `main` at dae59779ac, and prints the errors there too.

## For us, and not for the issue

- **How we met it.** The stop of our runtime walks its sets of fibers, and one of them may be closed. The throw took the
  place of our own error. That is bug 214 of [`bugs.md`](bugs.md), which step 89 of the [roadmap](roadmap.md) fixes with
  a workaround. The workaround's comment links the issue once it is posted.
- **The cause, by reading alone.** `[Symbol.iterator]` of `FiberSet.ts` and of `FiberMap.ts` returns `Iterable.empty()`
  for a closed one, which is an iterable and no iterator.
- **The best argument against it.** A set used after its scope has closed is used after its release, and neither the
  JSDoc nor the guide says what iterating it gives. The argument is weak. `size` of a closed set gives 0, Effect's own
  tests read it there, and a fiber of the set meets the fault while the scope is still closing. In 2.4.19 the closing
  emptied the set with `clear`, so an empty one was meant.
- **How serious it is.** It is small: nothing is lost, and a caller can read `state` first. It matters where code
  iterates a set beside a closing, since the throw comes in the middle of a cleanup.
- **What was searched.** On 2026-12-24, the issues and the pull requests of the repository, open and closed, by the two
  modules, the messages of the error, the iterator and the closing. Every issue that names `FiberSet` or `FiberMap` was
  listed, and none is about this fault. The pull request
  [Effect-TS/effect#12389](https://github.com/Effect-TS/effect/pull/12389), open that day, changes both files and leaves
  the iterator as it is.
- **What Effect asks of a report.** Its
  [contributing guide](https://github.com/Effect-TS/.github/blob/main/CONTRIBUTING.md) asks for the latest version and a
  small reproduction, prefers an issue to a pull request, and says nothing against a report written with an AI.
