/**
 * One mutation for each check of `src/machine.ts`, and for each region, lock and fork of `src/runtime.ts`, that a rule
 * of `docs/design.md` rests on, each with the tests that must fail under it. `scripts/mutate.ts` applies them one at a
 * time.
 */
export type Mutation = Readonly<{
  /** The check the mutation takes out, as what the code does without it. */
  name: string
  /** The file it changes, from the root of the repository. */
  file: string
  /** What it replaces, which the file must hold exactly once, and with what. */
  from: string
  to: string
  /** The tests that must fail under it, by file and by name as `bun test` prints it. */
  killedBy: ReadonlyArray<readonly [file: string, name: string]>
}>

const machine = 'src/machine.ts'
const runtime = 'src/runtime.ts'

export const mutations: ReadonlyArray<Mutation> = [
  // The checks of a key.
  {
    name: 'a parameter of a key past keyedBytes is admitted',
    file: machine,
    from: 'if (!fits(JSON.stringify(encoded), keyedBytes)) {',
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'keys with a parameter > a parameter its schema refuses, two that encode alike, or no list under such a key is a defect'],
    ],
  },
  {
    name: 'keyOf takes a key the program does not declare',
    file: machine,
    from: "if (!Object.hasOwn(keys, name)) throw new Error(`the program '${program.name}' declares no key",
    to: "if (false) throw new Error(`the program '${program.name}' declares no key",
    killedBy: [
      ['src/machine.test.ts', 'what a check of the machine refuses or keeps > keyOf refuses a key the program does not declare'],
    ],
  },
  // The checks of a piece of work.
  {
    name: 'a timer due at no time is admitted',
    file: machine,
    from: 'if (!DateTime.isDateTime(work.at)) broken(',
    to: 'if (false) broken(',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > a timer a cast lets through with no time, or a time that is no DateTime, is a defect'],
    ],
  },
  {
    name: 'a timer due between two milliseconds is admitted',
    file: machine,
    from: 'if (!Number.isInteger(DateTime.toEpochMillis(work.at))) {',
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > a timer due at no whole millisecond is a defect'],
    ],
  },
  {
    name: 'work with no tag is admitted',
    file: machine,
    from: "if (typeof tag !== 'string') broken(",
    to: 'if (false) broken(',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > what a cast lets through as work that is none is a defect'],
      ['src/machine.test.ts', 'keys with a parameter > a parameter its schema refuses, two that encode alike, or no list under such a key is a defect'],
    ],
  },
  {
    name: 'an operation with no runner is admitted',
    file: machine,
    from: 'if (runnerOf(program, work as T[\'operation\']) === undefined) {',
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'the runners a program gives > a first state that holds one stores nothing'],
      ['src/machine.test.ts', 'the runners a program gives > a deploy with no runner for an operation under way leaves the entity as it was'],
    ],
  },
  // The checks of the work a state holds.
  {
    name: 'work that gives no record is admitted',
    file: machine,
    from: "if (!isPlainRecord(work)) return broken('work gave no record')",
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > what a cast lets through as a record of work that is none is a defect'],
    ],
  },
  {
    name: 'work under a key the program does not declare is admitted',
    file: machine,
    from: "    if (!Object.hasOwn(keys, name)) {\n      broken(`the state holds work under '${name}'",
    to: "    if (false) {\n      broken(`the state holds work under '${name}'",
    killedBy: [
      ['src/machine.test.ts', 'the keys a program declares > a first state that holds one stores nothing'],
      ['src/machine.test.ts', 'the keys a program declares > a key it does not declare is a defect even where it holds no work'],
    ],
  },
  {
    name: 'a key whose work is undefined holds work',
    file: machine,
    from: '    if (returned === undefined) continue\n',
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'keys with a parameter > a parameter is compared by its JSON: one that encodes alike keeps its work'],
      ['src/machine.test.ts', 'keys with a parameter > a name that reads as the JSON of a key with a parameter is a key of its own'],
    ],
  },
  {
    name: 'a key with a parameter is given no list',
    file: machine,
    from: 'if (!Array.isArray(returned)) broken(',
    to: 'if (false) broken(',
    killedBy: [
      ['src/machine.test.ts', 'keys with a parameter > a parameter its schema refuses, two that encode alike, or no list under such a key is a defect'],
    ],
  },
  {
    name: 'an entry of a list is no pair',
    file: machine,
    from: 'if (!Array.isArray(entry) || entry.length !== 2) {',
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'keys with a parameter > a parameter its schema refuses, two that encode alike, or no list under such a key is a defect'],
    ],
  },
  {
    name: 'two pieces of work under parameters that encode alike are admitted',
    file: machine,
    from: 'if (Object.hasOwn(held, text)) broken(',
    to: 'if (false) broken(',
    killedBy: [
      ['src/machine.test.ts', 'keys with a parameter > a parameter its schema refuses, two that encode alike, or no list under such a key is a defect'],
    ],
  },
  // What a step checks before it is stored.
  {
    name: 'two values that encode alike in another order give other texts',
    file: machine,
    from: 'Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))',
    to: 'value',
    killedBy: [
      ['src/machine.test.ts', 'what a check of the machine refuses or keeps > two pieces of work whose JSON holds the same fields in another order are the same work'],
    ],
  },
  {
    name: 'an index that is no scalar is admitted',
    file: machine,
    from: "if (value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {",
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a state whose projection or work does not encode to JSON is a defect, and is not stored'],
    ],
  },
  {
    name: 'an index that is a number JSON does not hold is admitted',
    file: machine,
    from: "if (typeof value === 'number' && !Number.isFinite(value)) {",
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a state whose projection or work does not encode to JSON is a defect, and is not stored'],
    ],
  },
  {
    name: 'an index that is a string a database does not hold is admitted',
    file: machine,
    from: "if (typeof value === 'string' && !isText(value)) {",
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a state whose projection or work does not encode to JSON is a defect, and is not stored'],
      ['src/storage.test.ts', 'reindex passes over an entity whose new index PostgreSQL cannot hold, alike on both dialects'],
    ],
  },
  {
    name: 'a step does not check its projection',
    file: machine,
    from: '  shownOf(program, state)\n  encodeOnce',
    to: '  encodeOnce',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a state whose projection or work does not encode to JSON is a defect, and is not stored'],
      ['src/machine.test.ts', 'the checks of a step > a deploy whose program dies on the stored state suspends the entity on the activation, as it was'],
    ],
  },
  {
    name: 'a step does not check that its state encodes',
    file: machine,
    from: "  encodeOnce(program.schemas.state, state, 'state')\n",
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a state its own schema refuses is a defect, and is not stored'],
    ],
  },
  {
    name: 'a step does not check that its work encodes',
    file: machine,
    from: '  for (const { key, work: held } of Object.values(work)) encodeWork(program, key, held)\n',
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a first state that does not encode stores nothing'],
      ['src/machine.test.ts', 'what a runtime writes > a state whose projection or work does not encode to JSON is a defect, and is not stored'],
    ],
  },
  {
    name: 'a rejection gives its reason as update returned it',
    file: machine,
    from: "reason === null ? null : byProgram(() => readBack(codec, reason, 'reason of the rejection'))",
    to: 'reason',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > a reason is given as a caller reads it from its JSON, -0 as 0'],
      ['src/machine.test.ts', 'what the program throws > flags init rejects create nothing, and the creator is given the reason'],
    ],
  },
  // The keys and their incarnations.
  {
    name: 'an operation delivered otherwise keeps its incarnation',
    file: machine,
    from: 'Object.hasOwn(previous, text) && held.delivery === delivery &&',
    to: 'Object.hasOwn(previous, text) &&',
    killedBy: [
      ['src/machine.test.ts', 'a new program > changing how an operation under way is delivered is a defect'],
      ['src/machine.test.ts', 'a new program > a droppable operation under way may be changed or dropped by a new program'],
    ],
  },
  {
    name: 'a key that does not change is written again',
    file: machine,
    from: '    renewed[text] = same\n      ? held\n',
    to: '    renewed[text] = false\n      ? held\n',
    killedBy: [
      ['src/machine.test.ts', 'keys with a parameter > a parameter is compared by its JSON: one that encodes alike keeps its work'],
      ['src/machine.test.ts', 'keys with a parameter > a deploy that changes the type of a parameter and keeps its JSON keeps the work under its key'],
    ],
  },
  // An activation.
  {
    name: 'a program of another name activates the entity',
    file: machine,
    from: 'if (program.name !== stored.name) {',
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'a new program > a program of another name is a defect, even brought while the entity is suspended'],
    ],
  },
  {
    name: 'a new program may not drop a droppable operation',
    file: machine,
    from: "if (isTimer(was) || delivery === 'Droppable') continue",
    to: 'if (isTimer(was)) continue',
    killedBy: [
      ['src/machine.test.ts', 'a new program > a droppable operation under way may be changed or dropped by a new program'],
      ['src/machine.test.ts', 'a new program > a droppable operation a new program delivers at most once starts, since it acted on nothing'],
    ],
  },
  {
    name: 'a new program may change an operation before its completion',
    file: machine,
    from: '    if (!isSame(program, key, was, next)) {\n      broken(',
    to: '    if (false) {\n      broken(',
    killedBy: [
      ['src/machine.test.ts', 'a new program > an entity it suspended is resumed by a program that keeps the operation'],
      ['src/machine.test.ts', 'a new program > changing or dropping an operation under way is a defect, and the entity stays as it was'],
    ],
  },
  {
    name: 'a new program may deliver an operation otherwise before its completion',
    file: machine,
    from: 'if (keys[text]?.delivery !== delivery) {',
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'a new program > changing how an operation under way is delivered is a defect'],
      ['src/machine.test.ts', 'a new program > a droppable operation under way may be changed or dropped by a new program'],
    ],
  },
  {
    name: 'a suspended entity starts its work at an activation',
    file: machine,
    from: "  if (machine.stored.suspension !== null) return { machine, outputs: [] }\n",
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'a new program > an entity it suspended is resumed by a program that keeps the operation'],
      ['src/machine.test.ts', 'a suspended entity > stays as it was through the deploy of a fix, and is resumed by the program deployed'],
    ],
  },
  {
    name: 'work whose message is queued starts again',
    file: machine,
    from: '      if (isQueued(stored, key, incarnation)) continue\n',
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'a fix > a fixed program gets the entity past the firing it died on'],
      ['src/machine.test.ts', 'a fix > a fixed program gets the entity past the completion it died on'],
    ],
  },
  {
    name: 'a resumption starts again an operation still running',
    file: machine,
    from: "if (started && runner !== null && kept?.kind === 'Operation' && kept.incarnation === incarnation) {",
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'what a suspension stops > an operation under way when the entity suspends runs to its end, and is kept at the resumption'],
      ['src/machine.test.ts', 'what a suspension stops > an operation that dies while the entity is suspended leaves the suspension as it is, and runs again once resumed'],
    ],
  },
  {
    name: 'an at-most-once operation that may have run runs again',
    file: machine,
    from: "if (started && mayHaveRun && runner?.delivery === 'AtMostOnce') {",
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > an unknown that does not encode suspends the entity on the activation'],
      ['src/machine.test.ts', 'what a runtime writes > an unknown that dies at an activation suspends the entity on the activation'],
    ],
  },
  {
    name: 'an at-most-once operation that is new work is recorded unknown',
    file: machine,
    from: "if (started && mayHaveRun && runner?.delivery === 'AtMostOnce') {",
    to: "if (mayHaveRun && runner?.delivery === 'AtMostOnce') {",
    killedBy: [
      ['src/machine.test.ts', 'a new program > an at-most-once operation that is new work at an activation starts: it never ran'],
      ['src/machine.test.ts', 'a new program > a droppable operation a new program delivers at most once starts, since it acted on nothing'],
    ],
  },
  {
    name: 'a creation records unknown its at-most-once operations',
    file: machine,
    from: "activate(program, created, false, { _tag: 'Activation' })",
    to: "activate(program, created, true, { _tag: 'Activation' })",
    killedBy: [
      ['src/runtime.test.ts', 'a timer read as due does not fire once its entity suspends before the fire'],
      ['src/runtime.test.ts', 'a message the program dies on fails its request alone, and the entity runs on'],
    ],
  },
  {
    name: 'an unknown that does not encode is stored',
    file: machine,
    from: "        encodeBy(program.schemas.internal, message, `unknown of the operation under '${shownKey(key)}'`)\n",
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > an unknown that does not encode suspends the entity on the activation'],
    ],
  },
  {
    name: 'a defect of an activation of a suspended entity forgets what suspended it',
    file: machine,
    from: "  return activate(program, { ...machine, stored: { ...machine.stored, suspension: null } }, true, suspension.on)",
    to: "  return activate(program, { ...machine, stored: { ...machine.stored, suspension: null } }, true, { _tag: 'Activation' })",
    killedBy: [
      ['src/machine.test.ts', 'a suspended entity > stays suspended when the fixed program dies on its state'],
    ],
  },
  // A creation.
  {
    name: 'flags that do not encode create the entity',
    file: machine,
    from: "    encodeOnce(program.schemas.flags, flags, 'value of the flags')\n",
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > flags init rejects create nothing, and the creator is given the reason'],
      ['src/machine.test.ts', 'what a runtime writes > flags a refinement of their schema refuses never reach init, and store nothing'],
    ],
  },
  {
    name: 'a suspension keeps the timers armed',
    file: machine,
    from: "running: Records.filter(machine.running, (held) => held.kind === 'Operation'),",
    to: 'running: machine.running,',
    killedBy: [
      ['src/machine.test.ts', 'the choice of an entity\'s next timer > is no timer of a suspended entity'],
      ['src/machine.test.ts', 'what a suspension stops > an operation under way when the entity suspends runs to its end, and is kept at the resumption'],
    ],
  },
  // A message that arrives.
  {
    name: 'a request with a stored reply is handled again',
    file: machine,
    from: "  if (reply !== null) return { machine, outputs: [{ _tag: 'Replied', request, reply }] }\n",
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'a suspended entity > gives the replies it stored, and answers anything else Suspended'],
      ['src/machine.test.ts', 'who a request belongs to > a message is answered the reply it is given, and handled when it is given none'],
    ],
  },
  {
    name: 'a suspended entity handles an inbound message',
    file: machine,
    from: "  if (machine.stored.suspension !== null) {\n    return { machine, outputs: [{ _tag: 'Replied', request, reply: { _tag: 'Suspended' } }] }\n  }\n",
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'a suspended entity > gives the replies it stored, and answers anything else Suspended'],
      ['src/machine.test.ts', 'an inbound message > is answered Suspended by a suspended entity, which leaves its mailbox as it was'],
    ],
  },
  {
    name: "another entity's reply is kept for a time",
    file: machine,
    from: "event.keep === undefined || request._tag !== 'Caller'",
    to: 'event.keep === undefined',
    killedBy: [
      ['src/machine.test.ts', 'how long a reply is kept > another entity\'s reply has no time, whatever keep it is given: it goes with the work that asked'],
    ],
  },
  // A completion and a firing.
  {
    name: 'a message of another incarnation is recorded',
    file: machine,
    from: 'if (running === undefined || running.incarnation !== incarnation || work === undefined) {',
    to: 'if (running === undefined || work === undefined) {',
    killedBy: [
      ['src/machine.test.ts', 'keys with a parameter > a key that leaves loses its row, and comes back in an incarnation no run of it had'],
    ],
  },
  {
    name: "an operation's message that does not encode is recorded",
    file: machine,
    from: "      encodeBy(program.schemas.internal, recorded, `message of the operation under '${shownKey(key)}'`)\n",
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > an operation whose message does not encode suspends the entity on the operation'],
    ],
  },
  // A step.
  {
    name: 'a message of work no longer under way is handled',
    file: machine,
    from: '  if (!holds(stored, head.key, head.incarnation)) {',
    to: '  if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'what a check of the machine refuses or keeps > a queued message of a timer a step dropped since is dropped, and given to no update'],
    ],
  },
  {
    name: 'a suspended entity handles its mailbox',
    file: machine,
    from: 'if (stored.suspension !== null || head === undefined) return { machine, outputs: [] }',
    to: 'if (head === undefined) return { machine, outputs: [] }',
    killedBy: [
      ['src/machine.test.ts', 'what a suspension stops > an operation under way when the entity suspends runs to its end, and is kept at the resumption'],
      ['src/machine.test.ts', 'what an event writes > a step publishes what callers read when it changes, with the message it handled, and nothing else does'],
    ],
  },
  {
    name: 'update may reject an internal message',
    file: machine,
    from: "      if (taken._tag === 'Internal') {\n        return broken(",
    to: '      if (false) {\n        return broken(',
    killedBy: [
      ['src/machine.test.ts', 'the checks of a step > an operation\'s completion that update rejects is a defect'],
    ],
  },
  {
    name: 'the work whose message is handled is not done',
    file: machine,
    from: "    if (taken._tag === 'Internal') delete previous[keyText(taken.key)]\n",
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'a fix > a fixed program gets the entity past the completion it died on'],
      ['src/machine.test.ts', 'a new program > returning a key whose work was delivered starts new work, under a new key'],
    ],
  },
  {
    name: 'a step may drop or change an operation before its completion',
    file: machine,
    from: "if (!isTimer(work) && stored.keys[text]?.delivery !== 'Droppable') {",
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'the checks of a step > a step that drops an operation before its completion is a defect'],
      ['src/machine.test.ts', 'the checks of a step > a step that changes an operation before its completion is a defect'],
    ],
  },
  {
    name: 'a step may not drop a droppable operation',
    file: machine,
    from: "if (!isTimer(work) && stored.keys[text]?.delivery !== 'Droppable') {",
    to: 'if (!isTimer(work)) {',
    killedBy: [
      ['src/machine.test.ts', 'the checks of a step > a step may change a droppable operation, which starts again as new work'],
      ['src/machine.test.ts', 'the checks of a step > a step may drop a droppable operation, which no longer runs, and its late completion is dropped'],
    ],
  },
  {
    name: 'work a step dropped still runs',
    file: machine,
    from: '      delete running[text]\n',
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'the checks of a step > a step may drop a timer, which is disarmed'],
      ['src/machine.test.ts', 'the checks of a step > a step may drop a droppable operation, which no longer runs, and its late completion is dropped'],
    ],
  },
  {
    name: 'a defect on an inbound message suspends the entity',
    file: machine,
    from: "    return taken._tag === 'Inbound'\n      ? { machine, outputs: [{ _tag: 'Failed'",
    to: "    return false\n      ? { machine, outputs: [{ _tag: 'Failed'",
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > a timer due at no whole millisecond is a defect'],
      ['src/machine.test.ts', 'what the program throws > what a cast lets through as work that is none is a defect'],
    ],
  },
  // A resumption, and an operation that dies.
  {
    name: 'an entity that is not suspended is resumed',
    file: machine,
    from: '  if (suspension === null) return { machine, outputs: [] }\n',
    to: "  if (suspension === null) return activate(program, machine, true, { _tag: 'Activation' })\n",
    killedBy: [
      ['src/machine.test.ts', 'what a check of the machine refuses or keeps > a resumption of an entity that is not suspended does nothing, and arms no timer again'],
    ],
  },
  {
    name: 'a second defect replaces the cause of a suspension',
    file: machine,
    from: 'machine.stored.suspension === null ? suspend(machine, suspension) : { machine, outputs: [] }',
    to: 'suspend(machine, suspension)',
    killedBy: [
      ['src/machine.test.ts', 'what a suspension stops > an operation that dies while the entity is suspended leaves the suspension as it is, and runs again once resumed'],
    ],
  },
  {
    name: 'a cause is stored with a lone surrogate or a U+0000',
    file: machine,
    from: "    .replace(/\\u0000|\\p{Cs}/gu, (unheld) => `\\\\u${unheld.charCodeAt(0).toString(16).padStart(4, '0')}`)\n",
    to: '\n',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > the cause a suspension writes is text a database holds, with each character none holds escaped'],
    ],
  },
  // What a step writes.
  {
    name: 'a reply kept for no time is written',
    file: machine,
    from: "handled?._tag === 'Inbound' && handled.keep !== 0",
    to: "handled?._tag === 'Inbound'",
    killedBy: [
      ['src/machine.test.ts', 'how long a reply is kept > a keep of 0 stores no reply: an acceptance writes no reply row, and a rejection that changes nothing writes nothing'],
    ],
  },
  {
    name: "a caller's reply is kept from the epoch",
    file: machine,
    from: 'DateTime.toEpochMillis(at) + handled.keep',
    to: 'handled.keep',
    killedBy: [
      ['src/machine.test.ts', 'who a request belongs to > update is given the step\'s time as meta.at, which the step\'s reply is kept from'],
      ['src/machine.test.ts', 'how long a reply is kept > a caller\'s reply is kept for its keep from the step that answers it, and for ever without one'],
    ],
  },
  {
    name: 'a step whose projection did not change is published',
    file: machine,
    from: 'shownOf(program, before.state).text !== row.text',
    to: 'true',
    killedBy: [
      ['src/machine.test.ts', 'what an event writes > a step publishes what callers read when it changes, with the message it handled, and nothing else does'],
      ['examples/booking/runtime.test.ts', 'a booking holds its seats in the inventory, and confirms them'],
    ],
  },
  {
    name: 'the head of the mailbox is never taken',
    file: machine,
    from: 'after.mailbox[0] !== was[0] ? 1 : 0',
    to: '0',
    killedBy: [
      ['src/machine.test.ts', 'keys with a parameter > a deploy that changes the type of a parameter and keeps its JSON keeps the work under its key'],
      ['src/machine.test.ts', 'what an event writes > applied to the rows before the event, it gives the rows after it, and nothing when nothing changed'],
    ],
  },
  {
    name: 'work that ended keeps the replies to its requests',
    file: machine,
    from: '    if (holds(after, held.key, held.incarnation)) continue\n    ended.push(',
    to: '    if (true) continue\n    ended.push(',
    killedBy: [
      ['src/machine.test.ts', 'a new program > a droppable operation under way may be changed or dropped by a new program'],
      ['src/machine.test.ts', 'what an event writes > it says which work ended, so that the replies to its requests go with it'],
    ],
  },
  {
    name: 'a resumption deletes no wait',
    file: machine,
    from: 'woken: before !== null && before.suspension !== null && after.suspension === null,',
    to: 'woken: false,',
    killedBy: [
      ['src/machine.test.ts', 'the operations a suspended entity answers > an operation answered Suspended is written as a wait, a caller is not, and the resumption wakes them'],
      ['src/runtime.talk.test.ts', 'a resumption between the answer Suspended and the wait of the hold ends the wait'],
    ],
  },
  {
    name: 'a rejection stores no reply',
    file: machine,
    from: 'waits.length === 0 && answered === null',
    to: 'waits.length === 0',
    killedBy: [
      ['src/machine.test.ts', 'how long a reply is kept > a rejection stores its reply, though it leaves the state as it was'],
      ['src/machine.test.ts', 'what an event writes > a step writes the reply it answers the message it handles, and no other event writes one'],
    ],
  },
  {
    name: 'an operation answered Suspended stores no wait',
    file: machine,
    from: ": [{ asked, name: output.request.name }]",
    to: ': []',
    killedBy: [
      ['src/machine.test.ts', 'the operations a suspended entity answers > an operation answered Suspended is written as a wait, a caller is not, and the resumption wakes them'],
    ],
  },
  // The other events.
  {
    name: 'a retry of the request that created the entity is answered AlreadyExists',
    file: machine,
    from: "requestKey(request) === requestKey(machine.stored.creation)\n        ? { _tag: 'Created' }",
    to: "false\n        ? { _tag: 'Created' }",
    killedBy: [
      ['src/machine.test.ts', 'creation > a creation is answered apart from a message under the same request id'],
      ['src/machine.test.ts', 'a suspended entity > gives the replies it stored, and answers anything else Suspended'],
    ],
  },
  {
    name: 'an operation of another incarnation dies',
    file: machine,
    from: "running?.incarnation === incarnation\n",
    to: "running !== undefined\n",
    killedBy: [
      ['src/machine.test.ts', 'what a check of the machine refuses or keeps > the death of an operation of another incarnation suspends nothing'],
    ],
  },
  {
    name: 'a restart keeps the operations running',
    file: machine,
    from: "return activate(program, heldBy(machine.stored, []), true, { _tag: 'Activation' })",
    to: "return activate(program, machine, true, { _tag: 'Activation' })",
    killedBy: [
      ['src/machine.test.ts', 'a new program > restarts an operation it keeps equal under the same key'],
      ['src/machine.test.ts', 'a new program > keeps an operation that differs only by what its schema does not store'],
    ],
  },
  // The timers.
  {
    name: 'a timer fires before its time',
    file: machine,
    from: '    if (DateTime.isGreaterThan(at, until)) continue\n',
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'the choice of an entity\'s next timer > is the timer due earliest, and none due later than the time'],
      ['src/rehearse.test.ts', 'time that passes > fires two timers that arm each other later, each at its time'],
    ],
  },
  {
    name: 'of two timers due at one time the last key fires first',
    file: machine,
    from: '(DateTime.Equivalence(at, next.at) && text < nextText)',
    to: '(DateTime.Equivalence(at, next.at) && text > nextText)',
    killedBy: [
      ['src/machine.test.ts', 'the choice of an entity\'s next timer > orders a timer armed again by its key'],
      ['src/machine.test.ts', 'the choice of an entity\'s next timer > is, of the timers due at one time, the one whose key comes first, whatever the order of the stored work'],
    ],
  },
  {
    name: 'a runner of IdempotentDigest is given the readable key',
    file: machine,
    from: "return delivery === 'IdempotentDigest' ? digestOf(readable) : readable",
    to: 'return readable',
    killedBy: [
      ['src/machine.test.ts', 'a new program > an operation declared with its digest is started with the digest of its idempotency key'],
      ['src/rehearse.test.ts', 'a rehearsal > gives the digest its runner is given for operation.digest, and a timer\'s readable key'],
    ],
  },

  // The transaction of an event.
  {
    name: 'a transaction takes no lock',
    file: runtime,
    from: '      if ((yield* d.storage.lock(id)) > p.launch) return yield* replaced(p)\n',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'a step is at the time its transaction holds the lock of its entity, after the wait for it'],
    ],
  },
  {
    name: 'the time is read before the lock',
    file: runtime,
    from: '      if ((yield* d.storage.lock(id)) > p.launch) return yield* replaced(p)\n      const now = yield* DateTime.now\n',
    to: '      const now = yield* DateTime.now\n      if ((yield* d.storage.lock(id)) > p.launch) return yield* replaced(p)\n',
    killedBy: [
      ['src/runtime.test.ts', 'a step is at the time its transaction holds the lock of its entity, after the wait for it'],
    ],
  },
  // The launch that holds the database.
  {
    name: 'a launch raises no number',
    file: runtime,
    from: 'const launch = yield* raise\n',
    to: 'const launch = 0\n',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
      ['src/runtime.processes.test.ts', 'a launch of a second process on one file holds the database: the first is refused, and the second is served'],
    ],
  },
  {
    name: 'a step reads no number of a newer launch',
    file: runtime,
    from: '      if ((yield* d.storage.lock(id)) > p.launch) return yield* replaced(p)\n',
    to: '      yield* d.storage.lock(id)\n',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
      ['src/runtime.launch.test.ts', 'a timer that comes due after a newer launch fires once, in the newer process, and the fire of the older stops it'],
      ['src/runtime.interruption.test.ts', 'a newer launch at each yield of a step: alone'],
    ],
  },
  {
    name: 'a process replaced interrupts no fiber',
    file: runtime,
    from: '(p.stop(), Effect.die(new Replaced()))',
    to: 'Effect.die(new Replaced())',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
      ['src/runtime.launch.test.ts', 'a timer that comes due after a newer launch fires once, in the newer process, and the fire of the older stops it'],
    ],
  },
  {
    name: 'a process replaced ends no reading that waits',
    file: runtime,
    from: "    halt(p, 'Replaced', Effect.die(new Replaced()))\n",
    to: "    p.phase = 'Replaced'\n",
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
    ],
  },
  {
    name: 'a reading begun in a process replaced waits',
    file: runtime,
    from: "      if (p.phase === 'Closed') return Effect.interrupt\n      if (p.phase === 'Replaced') return Effect.die(new Replaced())\n",
    to: "      if (p.phase === 'Closed') return Effect.interrupt\n",
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
    ],
  },
  {
    name: 'a process replaced keeps its runs',
    file: runtime,
    from: '    p.operations.clear()\n',
    to: '',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch during a drain gives unknown to the run the drain waits for, whose end is then refused'],
    ],
  },
  {
    name: 'a deploy in a process replaced is refused as in one that closes',
    file: runtime,
    from: "      if (p.phase === 'Replaced') return Effect.die(new Replaced())\n      if (p.phase !== 'Running')",
    to: "      if (p.phase !== 'Running')",
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
    ],
  },
  {
    name: 'the refusal of a process replaced is a defect of the call',
    file: runtime,
    from: 'const again = passes(thrown) || thrown instanceof Replaced',
    to: 'const again = passes(thrown)',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
    ],
  },
  {
    name: 'each message of a transaction is handled at a time read again',
    file: runtime,
    from: "{ _tag: 'Handle', at: now }",
    to: "{ _tag: 'Handle', at: yield* DateTime.now }",
    killedBy: [
      ['src/runtime.test.ts', 'every message a transaction handles is given the time the transaction read'],
    ],
  },
  {
    name: 'a suspension is stamped with a time read again',
    file: runtime,
    from: 'yield* d.storage.write(id, moved.written, millis)',
    to: 'yield* d.storage.write(id, moved.written, DateTime.toEpochMillis(yield* DateTime.now))',
    killedBy: [
      ['src/runtime.test.ts', 'a transaction that suspends its entity stores the time the transaction read as the time of the suspension'],
    ],
  },
  {
    name: 'a process never says that it has not activated an entity',
    file: runtime,
    from: 'const held = runs.length === 0 && !p.activated.has(address) ? null : runs',
    to: 'const held = runs',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a resumption between the answer Suspended and the wait of the hold ends the wait'],
      ['src/runtime.talk.test.ts', 'a hold whose inventory a commit given as failed resumed sends again at the retry, and is answered'],
    ],
  },
  {
    name: 'an end the process recorded is not stepped',
    file: runtime,
    from: '          yield* tx.apply(run.end)\n',
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'an operation whose end fails in the database is recorded at the retry'],
      ['src/runtime.test.ts', 'a resumption keeps the operations still running, and starts again the one that died'],
    ],
  },
  {
    name: 'an end the process recorded is stepped by one transaction alone',
    file: runtime,
    from: '          ended.push(run)\n',
    to: '          ended.push(run)\n          run.end = null\n',
    killedBy: [
      ['src/runtime.test.ts', 'a resumption while the process still holds a dead operation starts the operation again, once'],
      ['src/runtime.talk.test.ts', 'an operation whose end fails in the database is recorded at the retry'],
    ],
  },
  {
    name: 'a transaction forgets a run started again since it stepped the end of the run before',
    file: runtime,
    from: '  if (runs?.get(run) !== held) return false\n',
    to: '  if (runs === undefined) return false\n',
    killedBy: [
      ['src/runtime.test.ts', 'a resumption while the process still holds a dead operation starts the operation again, once'],
    ],
  },
  {
    name: 'a transaction that fails forgets the end it stepped of a run it started again',
    file: runtime,
    from: '        else runs.set(under(was.key, was.incarnation), was)\n',
    to: '        else release(p, address, run)\n',
    killedBy: [
      ['src/runtime.test.ts', 'a resumption that fails in the database leaves the death it stepped to the next transaction'],
    ],
  },
  {
    name: 'a run a step dropped before its fiber started is started',
    file: runtime,
    from: '        if (run === undefined || p.operations.get(address)?.get(under(run.key, run.incarnation)) !== run) continue\n',
    to: '        if (run === undefined) continue\n',
    killedBy: [
      ['src/runtime.test.ts', 'a run that a step drops before the process starts its fiber is not started'],
    ],
  },
  {
    name: 'the runs a transaction stored are not claimed before the commit',
    file: runtime,
    from: '        claimed.set(output, { run, was: runs.get(name) })\n        runs.set(name, run)\n',
    to: '        claimed.set(output, { run, was: runs.get(name) })\n',
    killedBy: [
      ['src/runtime.test.ts', 'a timer read as due does not fire once its entity suspends before the fire'],
      ['src/runtime.test.ts', 'a message the program dies on fails its request alone, and the entity runs on'],
    ],
  },
  {
    name: 'a transaction that fails keeps the runs it claimed',
    file: runtime,
    from: '.pipe(Effect.onError(() => unclaim), Effect.orDie)',
    to: '.pipe(Effect.orDie)',
    killedBy: [
      ['src/runtime.test.ts', 'a transaction that fails before its commit leaves no run claimed, and settled ends'],
    ],
  },
  {
    name: 'an interruption divides the commit from the start of its work',
    file: runtime,
    from: 'return Effect.uninterruptible(\n      Effect.map(committed',
    to: 'return (\n      Effect.map(committed',
    killedBy: [
      ['src/runtime.interruption.test.ts', 'a send whose caller gives up anywhere applies its message once, by the end of its retry'],
      ['src/runtime.interruption.test.ts', 'a deploy whose caller gives up anywhere leaves the program deployed whole, or not at all'],
    ],
  },
  {
    name: 'the fiber of a run is recorded a yield after the check that the run is held',
    file: runtime,
    from: '        if (p.driver === undefined) run.fiber = d.fork(operating(p, d, id, output, run))\n',
    to: '        if (p.driver === undefined) {\n          d.fork(Effect.andThen(Effect.yieldNow, Effect.sync(() => (run.fiber = d.fork(operating(p, d, id, output, run))))))\n        }\n',
    killedBy: [
      ['src/runtime.interruption.test.ts', 'a step that drops a droppable run at any yield of the step that starts it leaves no run of it'],
    ],
  },
  {
    name: 'a droppable operation the step dropped runs on',
    file: runtime,
    from: 'if (release(p, address, run)) run.fiber?.interruptUnsafe()',
    to: 'release(p, address, run)',
    killedBy: [
      ['src/runtime.test.ts', 'a droppable operation a step drops is interrupted'],
    ],
  },
  {
    name: 'a droppable run the stored keys no longer hold runs on',
    file: runtime,
    from: "if (run.delivery === 'Droppable' && !kept(run)) dropped.push(run)",
    to: "if (run.delivery === 'Droppable' && false) dropped.push(run)",
    killedBy: [
      ['src/runtime.test.ts', 'a droppable operation a step drops is interrupted'],
      ['src/runtime.test.ts', 'a droppable operation dropped by a step whose commit was given as failed stops with no other step'],
      ['src/runtime.histories.test.ts', 'a history on the runtime over SQLite keeps the promises of the design'],
    ],
  },
  {
    name: 'a timer armed before the time the waker sleeps until does not poke it',
    file: runtime,
    from: 'if (d.next === null || at < d.next) Queue.offerUnsafe(d.poke, undefined)',
    to: 'if (d.next === null) Queue.offerUnsafe(d.poke, undefined)',
    killedBy: [
      ['src/runtime.test.ts', 'a timer armed before the time the waker sleeps until rings at its own time'],
    ],
  },
  {
    name: 'a resumption ends the wait of no sender',
    file: runtime,
    from: "      if (woken) tell(p, 'resumed')\n",
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a resumption between the answer Suspended and the wait of the hold ends the wait'],
      ['src/runtime.talk.test.ts', 'a hold the suspended inventory has no reply to is answered once an operator resumes the inventory'],
    ],
  },
  {
    name: 'a step that publishes ends the wait of no reading',
    file: runtime,
    from: '      if (published) wake(d, id)\n',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'a reindex ends no wait, at once or at the next look'],
      ['src/runtime.read.test.ts', 'a reading after no step waits for the creation of its entity'],
    ],
  },
  // An operation's run.
  {
    name: 'an operation that interrupts itself gives no event',
    file: runtime,
    from: 'if (squashed instanceof Unanswered) return Effect.failCause(exit.cause)',
    to: 'if (squashed instanceof Unanswered || Cause.hasInterruptsOnly(exit.cause)) return Effect.failCause(exit.cause)',
    killedBy: [
      ['src/runtime.test.ts', 'an operation that ends interrupted, which no step dropped, suspends its entity'],
      ['src/rehearse.test.ts', 'a failure a scenario catches > of an operation\'s defect suspends its entity, as in the runtime'],
    ],
  },
  {
    name: 'a run that ended is not forgotten',
    file: runtime,
    from: '      for (const run of ended) release(p, address, run)\n',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'settled ends while a timer is armed for later and no operation runs'],
      ['src/runtime.children.test.ts', 'two ids of a child that encode alike are one child, and its work is held under one key'],
    ],
  },
  {
    name: "an operation's end that fails in the database is lost",
    file: runtime,
    from: '      return persisting(p, inEntity(p, d, id, () => Effect.void))\n    },',
    to: '      return inEntity(p, d, id, () => Effect.void)\n    },',
    killedBy: [
      ['src/runtime.talk.test.ts', 'an operation whose end fails in the database is recorded at the retry'],
      ['src/runtime.launch.test.ts', 'a transaction that fails in the database logs a warning, and is tried again after 50 milliseconds by default'],
    ],
  },
  // The readings that wait.
  {
    name: 'a reading waits past the closing of the scope',
    file: runtime,
    from: "      if (p.phase === 'Closed') return Effect.interrupt\n",
    to: '',
    killedBy: [
      ['src/runtime.read.test.ts', 'the closing of the scope the runtime was launched in interrupts a reading that waits, and one begun after'],
    ],
  },
  {
    name: 'a reading after a step is given that step',
    file: runtime,
    from: 'read !== null && read.step > after ?',
    to: 'read !== null && read.step >= after ?',
    killedBy: [
      ['src/runtime.test.ts', 'a reindex ends no wait, at once or at the next look'],
      ['src/runtime.test.ts', 'fires at once a timer armed at a time that has passed'],
    ],
  },
  {
    name: 'a reading that ends stays enlisted',
    file: runtime,
    from: '        waiters?.delete(waiter)\n',
    to: '',
    killedBy: [
      ['src/runtime.read.test.ts', 'nothing looks at the database, nor sleeps, while no reading waits, and a reading interrupted leaves none'],
    ],
  },
  {
    name: 'the look goes on once no reading waits',
    file: runtime,
    from: '        if (d.waits.size === 0) Latch.closeUnsafe(d.waited)\n',
    to: '',
    killedBy: [
      ['src/runtime.read.test.ts', 'nothing looks at the database, nor sleeps, while no reading waits, and a reading interrupted leaves none'],
    ],
  },
  {
    name: 'a look that finds a step past the one waited past ends no wait',
    file: runtime,
    from: '      for (const { id, step } of found) wake(d, id, step)\n',
    to: '',
    killedBy: [
      ['src/runtime.read.test.ts', 'a step of a newer launch ends the wait of the older process at its next look, and not before'],
      ['src/runtime.read.test.ts', 'a look that fails in the database ends no wait, and the next look ends it'],
    ],
  },
  {
    name: 'a look ends the wait of a reading at the step it waits past',
    file: runtime,
    from: '    if (step === undefined || waiter.after < step) Deferred.doneUnsafe(waiter.woken, Effect.void)',
    to: '    Deferred.doneUnsafe(waiter.woken, Effect.void)',
    killedBy: [
      ['src/runtime.read.test.ts', 'a look that finds the entity at the step a reading waits past leaves the wait, and reads nothing more'],
    ],
  },
  {
    name: 'a look that fails in the database ends the look',
    file: runtime,
    from: "        (cause) => Effect.as(retried(cause, 'a reading of the steps waited for'), []),",
    to: "        (cause) => Effect.die(cause),",
    killedBy: [
      ['src/runtime.read.test.ts', 'a look that fails in the database ends no wait, and the next look ends it'],
    ],
  },
  {
    name: 'the closing of the scope interrupts no reading',
    file: runtime,
    from: '      for (const waiter of waiters) Deferred.doneUnsafe(waiter.woken, end)\n',
    to: '',
    killedBy: [
      ['src/runtime.launch.test.ts', 'the closing of the scope stops the waker, the sweep, the look and the operations'],
      ['src/runtime.read.test.ts', 'the closing of the scope the runtime was launched in interrupts a reading that waits, and one begun after'],
    ],
  },
  // A request.
  {
    name: 'an inbound message that does not encode reaches the entity',
    file: runtime,
    from: "    yield* Effect.sync(() => encode(d.program.schemas.inbound, message, 'inbound message'))\n",
    to: '',
    killedBy: [
      ['examples/cart/scenarios.test.ts', 'cart > an article added with no unit, or a negative one, is refused, and adds no line'],
      ['src/rehearse.test.ts', 'a deploy > runs what follows it by the program deployed, whose schemas a message is checked by'],
    ],
  },
  {
    name: 'an operation is not given again the NotFound of a run before',
    file: runtime,
    from: "      if (kept?._tag === 'NotFound') return kept\n",
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold run again after a crash is given the NotFound of its first run, though the inventory exists since'],
      ['src/rehearse.test.ts', 'a world > answers a run after a crash as the first, where init rejected its creation or its message found no entity'],
    ],
  },
  {
    name: "an operation's NotFound is not kept",
    file: runtime,
    from: "          if (request._tag === 'Operation') yield* d.storage.keepAnswer(id, 'Message', request, none)\n",
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold run again after a crash is given the NotFound of its first run, though the inventory exists since'],
      ['src/rehearse.test.ts', 'a world > answers a run after a crash as the first, where init rejected its creation or its message found no entity'],
    ],
  },
  {
    name: 'flags that do not encode reach the entity',
    file: runtime,
    from: "    yield* Effect.sync(() => encode(d.program.schemas.flags, flags, 'value of the flags'))\n",
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'flags that do not encode are the caller’s defect, at an entity that exists too'],
    ],
  },
  {
    name: 'an operation is not given again the rejection of a creation before',
    file: runtime,
    from: "      if (kept?._tag === 'Rejected') return kept\n",
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold run again after a crash is given the rejection of its first creation, though another made it since'],
      ['src/rehearse.test.ts', 'a world > answers a run after a crash as the first, where init rejected its creation or its message found no entity'],
    ],
  },
  {
    name: "an operation's rejected creation is not kept",
    file: runtime,
    from: "            if (request._tag === 'Operation') yield* d.storage.keepAnswer(id, 'Create', request, started.reply)\n",
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold run again after a crash is given the rejection of its first creation, though another made it since'],
      ['src/rehearse.test.ts', 'a world > answers a run after a crash as the first, where init rejected its creation or its message found no entity'],
    ],
  },
  // What an operation sends with.
  {
    name: 'a droppable operation may send',
    file: runtime,
    from: '      if (droppable) defect(',
    to: '      if (false) defect(',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a droppable operation that sends dies, and suspends its entity'],
      ['src/rehearse.test.ts', 'a world > fails a run of a droppable operation that sends'],
    ],
  },
  {
    name: 'an operation sends to an id a database does not hold',
    file: runtime,
    from: '      if (fault !== undefined) defect(fault)\n',
    to: '',
    killedBy: [
      ['src/rehearse.test.ts', 'a world > fails a creation and a send under an id that is empty'],
    ],
  },
  {
    name: 'an operation sends under a name a database does not hold',
    file: runtime,
    from: '      if (!isText(name)) {\n        defect(',
    to: '      if (false) {\n        defect(',
    killedBy: [
      ['src/rehearse.test.ts', 'a failure a scenario catches > of an operation\'s defect suspends its entity, as in the runtime'],
    ],
  },
  {
    name: 'an operation sends twice under one name',
    file: runtime,
    from: '      if (used.has(to)) defect(',
    to: '      if (false) defect(',
    killedBy: [
      ['src/runtime.talk.test.ts', 'an operation that sends twice under a name to an entity dies at the second, and suspends its entity'],
      ['examples/booking/runtime.test.ts', 'an operation that creates twice under one name is suspended'],
    ],
  },
  {
    name: 'a resumption between the answer and the wait is missed',
    file: runtime,
    from: 'Effect.race(Deferred.await(resumed), Effect.sleep(`${p.retry} millis`))',
    to: 'Effect.race(Deferred.await(p.resumed), Effect.sleep(`${p.retry} millis`))',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a resumption between the answer Suspended and the wait of the hold ends the wait'],
    ],
  },
  // The error of a call the database failed.
  {
    name: 'a failure of the database that passes is a defect of the call',
    file: runtime,
    from: 'return again ? Effect.fail(new Unavailable({ cause: thrown })) : Effect.failCause(cause)',
    to: 'return Effect.failCause(cause)',
    killedBy: [
      ['src/runtime.unavailable.test.ts', 'each call of a handle fails with Unavailable where the failure passes, and dies of any other'],
      ['src/runtime.unavailable.test.ts', 'a send whose connection drops before its commit is given Unavailable, and its retry applies it once'],
    ],
  },
  {
    name: 'every failure of the database passes',
    file: runtime,
    from: 'const again = passes(thrown) || ',
    to: 'const again = SqlError.isSqlError(thrown) || ',
    killedBy: [
      ['src/runtime.unavailable.test.ts', 'each call of a handle fails with Unavailable where the failure passes, and dies of any other'],
    ],
  },
  {
    name: 'a session the server ended is no failure that passes',
    file: 'src/storage/tables.ts',
    from: 'passing.has((thrown.reason.cause as { code?: unknown } | null | undefined)?.code)',
    to: 'false',
    killedBy: [
      ['src/runtime.unavailable.test.ts', 'a server that ends the session, or refuses a new one for now, gives Unavailable'],
    ],
  },
  {
    name: 'a send that fails in the database ends the run',
    file: runtime,
    from: ': Effect.catchCauseIf(attempt(d), failedInDatabase, (cause) => Effect.as(retried(cause), null))',
    to: ': attempt(d)',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold whose transaction of the inventory fails in the database sends again at the retry, unsuspended'],
    ],
  },
  // The timers, the restarts and the sweep.
  {
    name: 'a fire fires a timer due after the time of its transaction',
    file: runtime,
    from: 'Machine.nextTimer(tx.machine, tx.now)',
    to: 'Machine.nextTimer(tx.machine, DateTime.add(tx.now, { days: 1 }))',
    killedBy: [
      ['src/runtime.test.ts', 'a timer due later than the time of the transaction that fires its entity is not fired'],
    ],
  },
  {
    name: 'a restart that fails in the database is not tried again',
    file: runtime,
    from: '(id) => persisting(p, inEntity(p, d, id, () => Effect.void))',
    to: '(id) => inEntity(p, d, id, () => Effect.void)',
    killedBy: [
      ['src/runtime.test.ts', 'a deploy whose restart of an interrupted entity fails in the database restarts it at the retry'],
    ],
  },
  {
    name: 'the waker keeps the time it slept until while it reads',
    file: runtime,
    from: '    d.next = null\n    // An entity leaves once',
    to: '    // An entity leaves once',
    killedBy: [
      ['src/runtime.test.ts', 'fires a timer that a step arms while the waker reads what is due'],
    ],
  },
  {
    name: 'a reading of the due timers that fails ends the waker',
    file: runtime,
    from: "      (cause) => Effect.as(retried(cause, 'a reading of the due timers'), null),",
    to: '      (cause) => Effect.die(cause),',
    killedBy: [
      ['src/runtime.test.ts', 'a reading of what is due that fails in the database is read again at the retry'],
    ],
  },
  // The step owed to an entity whose commit was given as failed.
  {
    name: 'a commit given as failed owes its entity no step',
    file: runtime,
    from: '      if (reached) {',
    to: '      if (false) {',
    killedBy: [
      ['src/runtime.test.ts', 'a droppable operation dropped by a step whose commit was given as failed stops with no other step'],
      ['src/runtime.test.ts', 'an operation started by a step whose commit was given as failed runs with no other step, and settled waits'],
      ['src/runtime.histories.test.ts', 'a history on the runtime over SQLite keeps the promises of the design'],
    ],
  },
  {
    name: 'a transaction that fails before its commit is owed a step',
    file: runtime,
    from: '      if (reached) {',
    to: '      if (true) {',
    killedBy: [
      ['src/runtime.test.ts', 'a resumption that fails in the database leaves the death it stepped to the next transaction'],
      ['src/runtime.talk.test.ts', 'a timer whose fire fails in the database fires at the retry'],
    ],
  },
  {
    name: 'a commit given as failed leaves the waker asleep',
    file: runtime,
    from: '        if (!d.lost.has(id)) Queue.offerUnsafe(d.poke, undefined)\n',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'a droppable operation dropped by a step whose commit was given as failed stops with no other step'],
    ],
  },
  {
    name: 'a debt owed already wakes the waker at once',
    file: runtime,
    from: 'if (!d.lost.has(id)) Queue.offerUnsafe(d.poke, undefined)',
    to: 'Queue.offerUnsafe(d.poke, undefined)',
    killedBy: [
      ['src/runtime.test.ts', 'a step owed whose own commit is given as failed is taken again at the retry, not at once'],
      ['src/runtime.test.ts', 'a commit given as failed while the step owed to its entity commits is owed a step again, at the retry'],
    ],
  },
  {
    name: 'settled ends while the waker owes a step',
    file: runtime,
    from: '        if (d.lost.size > 0) return false\n',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'an operation started by a step whose commit was given as failed runs with no other step, and settled waits'],
    ],
  },
  {
    name: 'an owed step that fails waits for a poke',
    file: runtime,
    from: 'const wait = d.lost.size > 0 ? Math.min(timed ?? p.retry, p.retry) : timed',
    to: 'const wait = timed',
    killedBy: [
      ['src/runtime.test.ts', 'a step owed after a commit given as failed that fails in the database is taken again at the retry'],
    ],
  },
  {
    name: 'a step owed holds back a timer due sooner than the retry',
    file: runtime,
    from: 'Math.min(timed ?? p.retry, p.retry)',
    to: 'p.retry',
    killedBy: [
      ['src/runtime.test.ts', 'a timer due before the retry fires at its time while a step owed fails in the database'],
    ],
  },
  {
    name: 'an owed step that dies stays owed',
    file: runtime,
    from: '      d.lost.delete(id)\n',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'a step owed after a commit given as failed that dies is passed over, and settled ends'],
    ],
  },
  {
    name: 'an owed step forgets a commit given as failed after its lock',
    file: runtime,
    from: 'd.lost.get(id) === false && d.lost.delete(id)',
    to: 'd.lost.delete(id)',
    killedBy: [
      ['src/runtime.test.ts', 'a commit given as failed while the step owed to its entity commits is owed a step again, at the retry'],
    ],
  },
  {
    name: 'a fire that fails in the database ends the waker',
    file: runtime,
    from: '    Effect.catchCauseIf(failedInDatabase, (cause) => Effect.as(retried(cause), undefined)),\n',
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a timer whose fire fails in the database fires at the retry'],
    ],
  },
  {
    name: 'the waker sleeps on the time it read before the reading',
    file: runtime,
    from: 'const after = DateTime.toEpochMillis(yield* DateTime.now)',
    to: 'const after = DateTime.toEpochMillis(now)',
    killedBy: [
      ['src/runtime.test.ts', 'fires a timer whose time passes while the waker reads what is due'],
      ['src/runtime.launch.test.ts', 'the closing of the scope stops the waker, the sweep, the look and the operations'],
    ],
  },
  {
    name: 'a timer due that did not fire is read again at once',
    file: runtime,
    from: 'const timed = due.ready.length > 0 ? p.retry :',
    to: 'const timed = due.ready.length > 0 ? 0 :',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a timer whose fire fails in the database fires at the retry'],
    ],
  },
  {
    name: 'a fire that dies ends the waker',
    file: runtime,
    from: '(cause) => !Cause.hasInterrupts(cause), (cause) => {',
    to: '() => false, (cause) => {',
    killedBy: [
      ['src/runtime.versions.test.ts', 'a due timer of a row of a version the program does not have waits for a deploy that reads it, and the rest fire'],
    ],
  },
  {
    name: 'the waker fires again an entity it passed over',
    file: runtime,
    from: 'const ready = due.ready.filter((id) => !d.passed.has(id))',
    to: 'const ready = due.ready',
    killedBy: [
      ['src/runtime.versions.test.ts', 'the waker reads a row whose fire died once in a deploy, however often it wakes, and settled ends'],
    ],
  },
  {
    name: 'settled waits on an entity the waker passed over',
    file: runtime,
    from: 'if ((yield* dueOf(d, now)).ready.length > 0) return false',
    to: 'if ((yield* d.storage.due(now)).ready.length > 0) return false',
    killedBy: [
      ['src/runtime.versions.test.ts', 'the waker reads a row whose fire died once in a deploy, however often it wakes, and settled ends'],
    ],
  },
  {
    name: 'a page of entities passed over holds back the rest',
    file: runtime,
    from: 'if (ready.length > 0 || due.ready.length < batch) return { ready, next: due.next }',
    to: 'return { ready, next: due.next }',
    killedBy: [
      ['src/runtime.versions.test.ts', 'more entities passed over than a page of the due timers hold back no other timer'],
    ],
  },
  {
    name: 'a round that passed an entity over waits for the retry',
    file: runtime,
    from: 'if (fired > 0 || d.passed.size > passed) return',
    to: 'if (fired > 0) return',
    killedBy: [
      ['src/runtime.versions.test.ts', 'a due timer of a row of a version the program does not have waits for a deploy that reads it, and the rest fire'],
      ['src/runtime.versions.test.ts', 'more entities passed over than a page of the due timers hold back no other timer'],
    ],
  },
  {
    name: 'a sweep that fails ends the sweeps',
    file: runtime,
    from: "        : Effect.logWarning('a sweep failed; the next one runs at the next interval', cause).pipe(",
    to: "        : Effect.die(cause).pipe(",
    killedBy: [
      ['src/runtime.launch.test.ts', 'a sweep that fails logs a warning with its cause, and the next one runs at the next interval'],
    ],
  },
  // The checks of a call.
  {
    name: 'a query that is no object is read',
    file: runtime,
    from: "    if (typeof query !== 'object' || query === null) return",
    to: '    if (false) return',
    killedBy: [
      ['src/runtime.test.ts', 'a query reads the read model by its indexes, and a reindex writes it again with the program deployed'],
    ],
  },
  {
    name: 'a limit that is no non-negative integer is read',
    file: runtime,
    from: '    if (!Number.isSafeInteger(query.limit) || query.limit < 0) {',
    to: '    if (false) {',
    killedBy: [
      ['src/runtime.test.ts', 'a call refused runs no statement, so it reads and stores nothing'],
      ['src/runtime.test.ts', 'a query reads the read model by its indexes, and a reindex writes it again with the program deployed'],
    ],
  },
  {
    name: 'an id a database does not hold is stepped',
    file: runtime,
    from: 'const reason = idFault(id) ?? (requestId',
    to: 'const reason = (requestId',
    killedBy: [
      ['src/runtime.test.ts', 'a call refused runs no statement, so it reads and stores nothing'],
      ['src/runtime.test.ts', 'Id and RequestId take what the handle takes, case for case, and a request id may be empty'],
    ],
  },
  {
    name: 'a request id a database does not hold is stepped',
    file: runtime,
    from: '(requestId === null ? undefined : requestIdFault(requestId)) ??',
    to: '(undefined) ??',
    killedBy: [
      ['src/runtime.test.ts', 'a call refused runs no statement, so it reads and stores nothing'],
      ['src/runtime.test.ts', 'Id and RequestId take what the handle takes, case for case, and a request id may be empty'],
    ],
  },
  {
    name: 'a call within a transaction of the client steps the entity',
    file: runtime,
    from: "(Option.isSome(open) ? 'the call runs within a transaction of the client of the runtime' : undefined)",
    to: '(undefined)',
    killedBy: [
      ['src/runtime.test.ts', 'an id or a request id that is no such value is the caller’s defect'],
      ['src/runtime.read.test.ts', 'a step to read after that is no non-negative integer, or a reading that waits within a transaction, is the caller’s defect'],
    ],
  },
  {
    name: 'a keep that is no non-negative integer is taken',
    file: runtime,
    from: "given('keep', keep, 0)",
    to: '(keep as { millis: number } | null)?.millis',
    killedBy: [
      ['src/runtime.test.ts', 'a time to keep a reply that is no such value is the deployer’s defect, and leaves the name free'],
    ],
  },
  {
    name: 'a reading after no non-negative integer waits',
    file: runtime,
    from: 'if (Number.isSafeInteger(step) && step >= 0) return awaited(p, d, id, step)',
    to: 'return awaited(p, d, id, step)',
    killedBy: [
      ['src/runtime.read.test.ts', 'a step to read after that is no non-negative integer, or a reading that waits within a transaction, is the caller’s defect'],
    ],
  },
  // A deploy and a launch.
  {
    name: 'a program is deployed unchecked',
    file: runtime,
    from: '    yield* Effect.sync(() => checkProgram(program))\n',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'a deploy of a program the check refuses is the launcher’s defect, and deploys nothing'],
    ],
  },
  {
    name: 'a deploy within a transaction of the client is taken',
    file: runtime,
    from: '    if (Option.isSome(yield* Effect.serviceOption(p.sql.transactionService))) {',
    to: '    if (false) {',
    killedBy: [
      ['src/runtime.test.ts', 'an id or a request id that is no such value is the caller’s defect'],
    ],
  },
  {
    name: 'a program is deployed twice',
    file: runtime,
    from: '      if (p.deployments.has(program.name)) return',
    to: '      if (false) return',
    killedBy: [
      ['src/runtime.interruption.test.ts', 'a deploy whose caller gives up anywhere leaves the program deployed whole, or not at all'],
    ],
  },
  {
    name: 'a deploy checks the name a yield before it registers the deployment',
    file: runtime,
    from: "    return yield* Effect.suspend(() => {\n      if (p.phase === 'Replaced') return Effect.die(new Replaced())\n      if (p.phase !== 'Running') return defect(`the runtime closes, and does not deploy '${program.name}'`)\n      if (p.deployments.has(program.name)) return",
    to: "    const taken = p.deployments.has(program.name)\n    yield* Effect.yieldNow\n    return yield* Effect.suspend(() => {\n      if (p.phase !== 'Running') return defect(`the runtime closes, and does not deploy '${program.name}'`)\n      if (taken) return",
    killedBy: [
      ['src/runtime.interruption.test.ts', 'two deploys of one name at once deploy the program once, and the other is refused'],
    ],
  },
  {
    name: 'a deploy ends the wait of no sender',
    file: runtime,
    from: "      p.deployments.set(program.name, d)\n      tell(p, 'resumed')\n",
    to: '      p.deployments.set(program.name, d)\n',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold whose inventory is not deployed yet is answered once the inventory is deployed'],
    ],
  },
  {
    name: 'a retry that is no positive integer is taken',
    file: runtime,
    from: "given('retry', options.retry, 1, 50)",
    to: 'options.retry?.millis ?? 50',
    killedBy: [
      ['src/runtime.test.ts', 'a retry, a sweep or a look that is no positive integer of milliseconds is the launcher’s defect'],
    ],
  },
  {
    name: 'a sweep that is neither none nor a positive integer is taken',
    file: runtime,
    from: "given('sweep', options.sweep, 1, 300_000)",
    to: '(options.sweep?.millis ?? 300_000)',
    killedBy: [
      ['src/runtime.test.ts', 'a retry, a sweep or a look that is no positive integer of milliseconds is the launcher’s defect'],
    ],
  },
  {
    name: 'a look that is no positive integer is taken',
    file: runtime,
    from: "given('look', options.look, 1, 1_000)",
    to: '(options.look?.millis ?? 1_000)',
    killedBy: [
      ['src/runtime.test.ts', 'a retry, a sweep or a look that is no positive integer of milliseconds is the launcher’s defect'],
    ],
  },
  {
    name: 'the closing of the scope halts nothing',
    file: runtime,
    from: '        halt(p)\n        yield* Scope.close(work, exit)',
    to: '        yield* Scope.close(work, exit)',
    killedBy: [
      ['src/runtime.launch.test.ts', 'the closing of the scope stops the waker, the sweep, the look and the operations'],
      ['src/runtime.read.test.ts', 'the closing of the scope the runtime was launched in interrupts a reading that waits, and one begun after'],
    ],
  },
  {
    name: 'a deploy restarts nothing',
    file: runtime,
    from: '        yield* restarting(p, d)\n',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'a deploy whose restart of an interrupted entity fails in the database restarts it at the retry'],
      ['src/runtime.test.ts', 'a deploy whose reading of the interrupted entities waits for the retry fires a due timer meanwhile'],
    ],
  },
  {
    name: 'settled takes its signal after its look',
    file: runtime,
    from: '      const next = p.changed\n      return Effect.flatMap(quiet, (is) => is ? Effect.void : Effect.flatMap(Deferred.await(next), () => settled))',
    to: '      return Effect.flatMap(quiet, (is) => is ? Effect.void : Effect.flatMap(Deferred.await(p.changed), () => settled))',
    killedBy: [
      ['src/runtime.test.ts', 'settled ends when the waker fires a timer while settled reads what is due'],
    ],
  },
  {
    name: 'settled ends while an operation runs',
    file: runtime,
    from: '      if (p.operations.size > 0) return false\n',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'settled waits for an operation that runs, and ends once the operation has ended'],
    ],
  },
  {
    name: 'settled ends while a timer is due',
    file: runtime,
    from: '        if ((yield* dueOf(d, now)).ready.length > 0) return false\n',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'settled ends when the waker fires a timer while settled reads what is due'],
      ['src/runtime.children.test.ts', 'a migration of internal reads a child\'s message as it is stored, wrapped under the child\'s name'],
    ],
  },
  // What a process holds of an entity, and what the machine decides from it.
  {
    name: 'a suspended entity arms its timers',
    file: machine,
    from: '    if (isTimer(work) ? stored.suspension === null : held.has(',
    to: '    if (isTimer(work) ? true : held.has(',
    killedBy: [
      ['src/runtime.test.ts', 'a timer read as due does not fire once its entity suspends before the fire'],
      ['src/machine.test.ts', 'the machine > a process that holds the operations under way meets the machine as its last event left it'],
    ],
  },
  {
    name: 'work whose message waits in the mailbox runs for a process that holds it',
    file: machine,
    from: '    if (isQueued(stored, key, incarnation)) continue\n    if (isTimer(work) ?',
    to: '    if (isTimer(work) ?',
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that holds the operations under way meets the machine as its last event left it'],
      ['src/machine.test.ts', 'the machine > an end stepped again by a process that has not forgotten its run changes nothing'],
    ],
  },
  {
    name: 'a process that has not activated an entity does not activate it',
    file: machine,
    from: '  if (runs !== null && whole) return',
    to: '  if (whole) return',
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that has not activated the entity activates it as a restart does, by the program it runs'],
      ['src/runtime.talk.test.ts', 'a hold whose inventory a commit given as failed resumed sends again at the retry, and is answered'],
    ],
  },
  {
    name: 'an operation no process runs is not started',
    file: machine,
    from: '  if (runs !== null && whole) return',
    to: '  if (runs !== null) return',
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that does not run an operation the entity holds starts it, and keeps those it runs'],
      ['src/runtime.test.ts', 'an operation started by a step whose commit was given as failed runs with no other step, and settled waits'],
    ],
  },
  {
    name: 'an activation forgets the operations the process runs',
    file: machine,
    from: "  const moved = activate(program, machine, true, { _tag: 'Activation' })",
    to: "  const moved = activate(program, { ...machine, running: {} }, true, { _tag: 'Activation' })",
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that does not run an operation the entity holds starts it, and keeps those it runs'],
    ],
  },
  {
    name: 'a suspended entity forgets the operations the process runs where it meets one that died',
    file: machine,
    from: "  if (machine.stored.suspension !== null) return { machine, outputs: [] }\n",
    to: "  if (machine.stored.suspension !== null) return { machine: { ...machine, running: {} }, outputs: [] }\n",
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that does not run an operation the entity holds starts it, and keeps those it runs'],
      ['src/machine.histories.test.ts', 'a history on the machine keeps the promises of the design'],
      ['src/runtime.test.ts', 'a resumption keeps the operations still running, and starts again the one that died'],
    ],
  },
  {
    name: 'the process remembers every entity it activated',
    file: runtime,
    from: '  if (p.activated.size <= remembered) return\n',
    to: '  return\n',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a process remembers the last 10 000 entities it stepped, and activates again one it forgot'],
    ],
  },
  // What a runtime that closes refuses.
  {
    name: 'a closed runtime steps an entity',
    file: runtime,
    from: "    if (p.phase === 'Closed') return defect('the runtime has closed, and steps no entity')\n",
    to: '',
    killedBy: [
      ['src/runtime.launch.test.ts', 'once the scope has closed a call that steps is its caller’s defect and runs no statement, and a read is served'],
    ],
  },
  {
    name: 'a runtime that closes takes a deploy',
    file: runtime,
    from: "      if (p.phase !== 'Running') return defect(`the runtime closes, and does not deploy '${program.name}'`)\n",
    to: '',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a deploy during a drain is the launcher’s defect, and the drain goes on'],
      ['src/runtime.launch.test.ts', 'a deploy once the scope has closed is the launcher’s defect'],
    ],
  },
  {
    name: 'a drain takes a deploy',
    file: runtime,
    from: "        p.phase = 'Closing'\n",
    to: '',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a deploy during a drain is the launcher’s defect, and the drain goes on'],
    ],
  },
  // A planned stop.
  {
    name: 'a planned stop waits for no operation',
    file: runtime,
    from: '        if (drain > 0) yield* Effect.timeoutOption(drained(p), `${drain} millis`)\n',
    to: '',
    killedBy: [
      ['src/runtime.launch.test.ts', 'the closing of a runtime with a drain waits for the at-most-once operation under way, fires no timer and serves a call meanwhile'],
      ['src/runtime.launch.test.ts', 'a drain waits for the at-most-once operation that a step of the drain starts'],
      ['src/runtime.launch.test.ts', 'a drain waits where an interrupted fiber closes the scope'],
    ],
  },
  {
    name: 'a planned stop waits past its time',
    file: runtime,
    from: 'yield* Effect.timeoutOption(drained(p), `${drain} millis`)',
    to: 'yield* drained(p)',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a drain ends at its time, and an at-most-once operation still under way then stops as in a crash'],
    ],
  },
  {
    name: 'a planned stop waits for an operation that may run again',
    file: runtime,
    from: "if (run.delivery === 'AtMostOnce') return",
    to: 'if (run !== undefined) return',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a drain waits for no operation that may run again'],
    ],
  },
  {
    name: 'the timers fire during a planned stop',
    file: runtime,
    from: 'clock(waking(p, d))',
    to: 'fork(waking(p, d))',
    killedBy: [
      ['src/runtime.launch.test.ts', 'the closing of a runtime with a drain waits for the at-most-once operation under way, fires no timer and serves a call meanwhile'],
    ],
  },
  {
    name: 'a planned stop interrupts the operations before it waits for them',
    file: runtime,
    from: '        yield* Scope.close(clocks, exit)\n',
    to: '        yield* Scope.close(clocks, exit)\n        yield* Scope.close(work, exit)\n',
    killedBy: [
      ['src/runtime.launch.test.ts', 'the closing of a runtime with a drain waits for the at-most-once operation under way, fires no timer and serves a call meanwhile'],
    ],
  },
  {
    name: 'a run whose commit failed tells no one that it left',
    file: runtime,
    from: "      tell(p, 'changed') // A run left",
    to: '      // A run left',
    killedBy: [
      ['src/runtime.launch.test.ts', 'settled ends when the commit of a step that started an operation fails'],
    ],
  },
]
