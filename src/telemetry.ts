/**
 * What the runtime records for an operator, as `docs/design.md` says under What the runtime records: the names and the
 * attributes of its spans, what links one to another, its three metrics, and the line of the log for a suspension. The
 * process opens the spans, and the runtime alone writes the metrics and the log.
 */
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Metric from 'effect/Metric'
import * as Tracer from 'effect/Tracer'
import { type Output, shownKey, type Suspension } from './machine.ts'
import type { Address, Key } from './program.ts'

/** What a step tells its host: what the machine gave, and what an operator is told of it. */
export type Told = Readonly<{
  outputs: ReadonlyArray<Output<any>>
  /**
   * The suspension that the step left, or null where it suspended nothing. One step may suspend the entity, by the end of a
   * run that it takes along, and then resume it. So a suspension that a later event of the step lifted is not told.
   */
  suspended: Suspension | null
  /** The timer that it fired, with how many milliseconds late. */
  fired: Readonly<{ key: Key; late: number }> | null
}>

/** Runs `effect` in a span of the entity named after `act`, which the stack of an error names, with no line of the library. */
export const spanned = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  entity: Address,
  act: string,
  { attributes, ...options }: Tracer.SpanOptionsNoTrace = {},
): Effect.Effect<A, E, R> =>
  Effect.withSpan(effect, `${entity.name}.${act}`, {
    ...options,
    captureStackTrace: false,
    attributes: { 'effecttea.name': entity.name, 'effecttea.id': entity.id, ...attributes },
  }) as Effect.Effect<A, E, R>

/** The span that `spanned` opened last around the fiber. */
export const current: Effect.Effect<Tracer.Span> = Effect.orDie(Effect.currentSpan)

/** `call` of the entity in its span, which tells the tag of the answer. */
export const answered = <A extends Readonly<{ _tag: string }>>(
  call: Effect.Effect<A>,
  entity: Address,
  act: 'create' | 'send' | 'resume',
): Effect.Effect<A> =>
  spanned(
    Effect.flatMap(current, (span) =>
      Effect.map(call, (answer) => {
        span.attribute('effecttea.answer', answer._tag)
        return answer
      })),
    entity,
    act,
  )

/**
 * The ids of `span`, by which a later span links it, or null where the tracing is off, since no exporter may write the id
 * that Effect gives such a span. A link to the span itself would keep in memory every span before it.
 */
export const linkOf = (span: Tracer.AnySpan): Tracer.ExternalSpan | null =>
  Context.get(span.annotations, Tracer.DisablePropagation)
    ? null
    : Tracer.externalSpan({ spanId: span.spanId, traceId: span.traceId, sampled: span.sampled })

/** The links of a span that comes after `link`, where there is one. */
export const after = (link: Tracer.ExternalSpan | null): ReadonlyArray<Tracer.SpanLink> =>
  link === null ? [] : [{ span: link, attributes: {} }]

/** Runs `effect` with no span, as what the runtime does for no entity. */
export const silent: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R> = Effect.withTracerEnabled(false)

/** `context` with no span. */
export const spanless = <R>(context: Context.Context<R>) => Context.omit(Tracer.ParentSpan)(context) as Context.Context<R>

/**
 * Logs by `line` under the ids of the fiber's span, and not on the span. Effect's default loggers write a line on its span
 * too, which keeps it in memory until it ends, and the span of a run lasts as long as an outage that logs at each try.
 */
export const aside = (line: Effect.Effect<void>): Effect.Effect<void> =>
  Effect.updateContext(line, (context: Context.Context<never>) => {
    const span = Context.getOrUndefined(context, Tracer.ParentSpan)
    const ids = span === undefined ? null : linkOf(span)
    return ids === null ? spanless(context) : Context.add(context, Tracer.ParentSpan, ids) as Context.Context<never>
  })

/** Writes on the span of a step which timer it fired, and on what it suspended its entity. */
export const describe = (span: Tracer.Span, told: Told): void => {
  if (told.fired !== null) span.attribute('effecttea.fired', shownKey(told.fired.key))
  if (told.suspended !== null) span.attribute('effecttea.suspended', told.suspended.on._tag)
}

const suspensions = Metric.counter('effecttea.suspensions', {
  description: 'The steps that suspended an entity, or left it suspended at a resume',
  // An exporter would else give the counter as one that may fall.
  incremental: true,
})

const lateness = Metric.histogram('effecttea.timer.lateness', {
  description: 'The time from the one a timer was due at to that of the step that fired it, in seconds',
  boundaries: [0.01, 0.1, 1, 10, 60, 600, 3_600, 86_400],
  // The attribute by which an exporter of Effect names the unit.
  attributes: { unit: 'seconds' },
})

const operations = Metric.gauge('effecttea.operations.running', {
  description: 'The runs of operations under way in the process',
})

/**
 * Counts in the metrics of `context` what a committed step of the entity told, at once, and gives what logs the suspension
 * that it left.
 */
export const recorded = (context: Context.Context<never>, entity: Address, told: Told): Effect.Effect<void> => {
  const named = { 'effecttea.name': entity.name }
  if (told.fired !== null) Metric.withAttributes(lateness, named).updateUnsafe(told.fired.late / 1_000, context)
  if (told.suspended === null) return Effect.void
  const { on, cause } = told.suspended
  Metric.withAttributes(suspensions, { ...named, 'effecttea.suspended': on._tag }).updateUnsafe(1, context)
  return Effect.logError(
    `${entity.name} '${entity.id}' is suspended; it waits for the deploy of a fix, and then for a resume`,
    Cause.die(cause),
  )
}

/**
 * `run`, the life of a run of `operation` up to the step of its end, counted among those under way. The count is moved
 * and never set, since two runtimes of one process may run programs of one name.
 */
export const running = <A, E, R>(run: Effect.Effect<A, E, R>, name: string, operation: string): Effect.Effect<A, E, R> => {
  const gauge = Metric.withAttributes(operations, { 'effecttea.name': name, 'effecttea.operation': operation })
  return Effect.acquireUseRelease(Metric.modify(gauge, 1), () => run, () => Metric.modify(gauge, -1))
}
