/**
 * One mutation for each check of `src/machine.ts`, and for each region, lock and fork of `src/process.ts` and
 * `src/runtime.ts`, that a rule of `docs/design.md` rests on, each with the tests that must fail under it. What a
 * rehearsal does to its process and to a run, in `src/rehearse.ts`, has its own too, and so has what the storage does as
 * a transaction begins, for the rows of a run that ended and with a number of a query. `scripts/mutate.ts` applies them
 * one at a time.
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
const program = 'src/program.ts'
const process = 'src/process.ts'
const door = 'src/door.ts'
const runtime = 'src/runtime.ts'
const telemetry = 'src/telemetry.ts'
const rehearse = 'src/rehearse.ts'
const tables = 'src/storage/tables.ts'
const entities = 'src/storage/entities.ts'
const held = 'src/storage/held.ts'
const projections = 'src/storage/projections.ts'

/** What a deploy does from the making of its indexes to its look at the name. */
const deployChecked = `    yield* writing(p, d, null, (to) => to.indexed)
    // The checks, the deployment and its fibers are one synchronous step, so that two deploys of one name take it
    // once, a deploy refused as deployed already finds a whole deployment, and no waker is forked once they stop.
    return yield* Effect.suspend(() => {
      if (p.phase !== 'Running') return defect(\`the runtime closes, and does not deploy '\${program.name}'\`)
      if (p.deployments.has(program.name)) return`

/** The tests of `rehearse` in a database that fails a step. */
const databaseFails = 'a step that the database fails, and that no call of the test asked for'

export const mutations: ReadonlyArray<Mutation> = [
  // The checks of a key.
  {
    name: 'a parameter of a key past keyedBytes is admitted',
    file: machine,
    from: 'if (!fits(text, keyedBytes)) {',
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
  {
    name: 'keyOf throws an error around the defect of the program',
    file: machine,
    from: 'told(() => keyBy(name, keys[name] ?? null, parameter))',
    to: 'keyBy(name, keys[name] ?? null, parameter)',
    killedBy: [
      ['src/machine.test.ts', 'what a check of the machine refuses or keeps > a call outside a step throws the defect of the program as the step fails on it, and no error around it'],
    ],
  },
  {
    name: 'candidate throws an error around the defect of the program',
    file: machine,
    from: 'told(() => beginning(program, \'candidate\', given, request, false))',
    to: 'beginning(program, \'candidate\', given, request, false)',
    killedBy: [
      ['src/machine.test.ts', 'what a check of the machine refuses or keeps > a call outside a step throws the defect of the program as the step fails on it, and no error around it'],
    ],
  },
  {
    name: 'candidate steps a message that does not encode',
    file: machine,
    from: '        offered(program, \'inbound\', message)\n',
    to: '',
    killedBy: [
      ['src/testing.test.ts', 'projectionViolations steps a message as the runtime does > names a message that its schema refuses, whether update would accept it or not'],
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
    from: 'const held = ordered(json)',
    to: 'const held = json',
    killedBy: [
      ['src/machine.test.ts', 'what a check of the machine refuses or keeps > two pieces of work whose JSON holds the same fields in another order are the same work'],
    ],
  },
  {
    name: 'a value too deep to compare is the runtime\'s fault and not a defect',
    file: machine,
    from: 'const compared = (json: Json): Encoded =>\n  byProgram(() => {',
    to: 'const compared = (json: Json): Encoded =>\n  (<A>(call: () => A): A => call())(() => {',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > a value nested deeper than the stack holds is a defect wherever a step stores it, at every depth'],
      ['src/runtime.test.ts', 'an operation that ends with a value nested too deep suspends its entity, at every depth'],
    ],
  },
  {
    name: 'a step does not encode its new work',
    file: machine,
    from: '  encodeWork(program, under, value)\n',
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > a value nested deeper than the stack holds is a defect wherever a step stores it, at every depth'],
    ],
  },
  {
    name: 'a projection that reads otherwise than its JSON is admitted',
    file: machine,
    from: 'if (compared(projection as Json).text !== text) broken(',
    to: 'if (false) broken(',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a projection that reads otherwise than its JSON is a defect, though its schema gives it back'],
    ],
  },
  {
    name: 'an index that is not of its type is admitted',
    file: machine,
    from: 'if (value !== null && typeof value !== type) {',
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
    from: '  const work = workUnder(program, state)\n  shownOf(program, state)\n',
    to: '  const work = workUnder(program, state)\n',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a state whose projection or work does not encode to JSON is a defect, and is not stored'],
      ['src/machine.test.ts', 'the checks of a step > a deploy whose program dies on the stored state suspends the entity on the activation, as it was'],
    ],
  },
  {
    name: 'a step stores its state as update gave it',
    file: machine,
    from: "admitted(program.schemas.state, result, 'state').value",
    to: 'result',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a state its own schema refuses is a defect, and is not stored'],
      ['src/machine.test.ts', 'what a runtime writes > a value its schema does not give back from its JSON is a defect wherever a step stores it'],
      ['src/machine.test.ts', 'what a runtime writes > a step goes on with what its storage gives back: a -0 it stores is 0 to whatever it calls next'],
    ],
  },
  {
    name: 'a creation stores its state as init gave it',
    file: machine,
    from: "admitted(program.schemas.state, given, 'state').value",
    to: 'given',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a first state that does not encode, or does not come back, stores nothing'],
    ],
  },
  {
    name: 'a step that gives the state it was given stores it again',
    file: machine,
    from: 'result === stored.state ? result : admitted(',
    to: 'admitted(',
    killedBy: [
      ['src/machine.test.ts', 'what an event writes > a step that gives the state it was given stores its reply, and neither the state nor the read model'],
    ],
  },
  {
    name: 'a value its schema does not decode back is admitted',
    file: program,
    from: 'back = decode(codec, json)',
    to: 'back = value',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > a timer due past the last date of a DateTime is a defect, and one due at the last date is none'],
      ['src/machine.test.ts', 'what a runtime writes > a value its schema does not give back from its JSON is a defect wherever a step stores it'],
      ['src/machine.test.ts', 'what a runtime writes > a step goes on with what its storage gives back: a -0 it stores is 0 to whatever it calls next'],
    ],
  },
  {
    name: 'a value that comes back as another is admitted',
    file: program,
    from: 'if (JSON.stringify(again) !== text && canonical(again) !== canonical(json)) {',
    to: 'if (false) {',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a value its schema does not give back from its JSON is a defect wherever a step stores it'],
    ],
  },
  {
    name: 'a value that comes back with its fields in another order is refused',
    file: program,
    from: 'JSON.stringify(again) !== text && canonical(again) !== canonical(json)',
    to: 'JSON.stringify(again) !== text',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a value whose fields come back in another order is admitted'],
    ],
  },
  {
    name: 'a step stores its new work as the program gave it',
    file: machine,
    from: 'work: workAdmitted(program, key, work),',
    to: 'work,',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > a state whose projection or work does not encode to JSON is a defect, and is not stored'],
      ['src/machine.test.ts', 'what a runtime writes > a value its schema does not give back from its JSON is a defect wherever a step stores it'],
      ['src/machine.test.ts', 'what a runtime writes > a step goes on with what its storage gives back: a -0 it stores is 0 to whatever it calls next'],
    ],
  },
  {
    name: 'a rejection gives its reason as update returned it',
    file: machine,
    from: "given === null ? null : admitted(program.schemas.rejection, given, 'reason of the rejection').value",
    to: 'given',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > a reason is given as a caller reads it from its JSON, -0 as 0'],
      ['src/machine.test.ts', 'what the program throws > flags init rejects create nothing, and the creator is given the reason'],
      ['src/machine.test.ts', 'what a runtime writes > a value its schema does not give back from its JSON is a defect wherever a step stores it'],
    ],
  },
  {
    name: 'a migration gives what JSON does not hold',
    file: program,
    from: 'return isJson(read) ? read : defect(',
    to: 'return true ? read : defect(',
    killedBy: [
      ['src/testing.test.ts', 'migrationViolations > a case whose migration gives what JSON does not hold fails, though the schema decodes it'],
      ['src/check.test.ts', 'the check of a program > gives as Load a row that a migration reads as what JSON does not hold'],
    ],
  },
  {
    name: 'a migration is given the null of a reason dropped',
    file: program,
    from: "(of === 'rejection' && json === null)",
    to: 'false',
    killedBy: [
      ['src/program.values.test.ts', 'a reason that a version drops is given to no migration after it'],
      ['src/testing.test.ts', 'migrationViolations of a reason > a case of a reason read as null breaks nothing, since a retry reads it'],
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
    from: "if (!isTimer(run.work) && run.delivery !== 'Droppable' && keys[text]?.delivery !== run.delivery) {",
    to: 'if (!isTimer(run.work) && keys[text]?.delivery !== run.delivery) {',
    killedBy: [
      ['src/machine.test.ts', 'a new program > a droppable operation under way may be changed or dropped by a new program'],
      ['src/machine.test.ts', 'a new program > a droppable operation a new program delivers at most once starts, since it acted on nothing'],
    ],
  },
  {
    name: 'a new program may change an operation before its completion',
    file: machine,
    from: "    checkKept(program, 'program', run, work[text]?.work)\n",
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'a new program > an entity it suspended is resumed by a program that keeps the operation'],
      ['src/machine.test.ts', 'a new program > changing or dropping an operation under way is a defect, and the entity stays as it was'],
    ],
  },
  {
    name: 'a new program may deliver an operation otherwise before its completion',
    file: machine,
    from: "if (!isTimer(run.work) && run.delivery !== 'Droppable' && keys[text]?.delivery !== run.delivery) {",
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
    name: 'work whose message is queued has not ended',
    file: machine,
    from: '.filter(([, run]) => !queued.has(runText(run)))',
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that holds the operations under way meets the machine as its last event left it'],
      ['src/machine.test.ts', 'the machine > an end stepped again by a process that has not forgotten its run changes nothing'],
      ['src/machine.test.ts', 'a fix > a fixed program gets the entity past the firing it died on'],
      ['src/machine.test.ts', 'a fix > a fixed program gets the entity past the completion it died on'],
    ],
  },
  {
    name: 'a resumption starts again an operation still running',
    file: machine,
    from: "if (kept?.kind === 'Operation' && kept.incarnation === incarnation) {",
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
    name: 'an unknown is stored as the runner gave it',
    file: machine,
    from: 'admitted(program.schemas.internal, unknown, what).value',
    to: 'unknown',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > an unknown that does not encode suspends the entity on the activation'],
      ['src/machine.test.ts', 'what a runtime writes > a value its schema does not give back from its JSON is a defect wherever a step stores it'],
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
    from: "  if (reply !== null) return { machine, outputs: [{ _tag: 'Repeated', request, reply }] }\n",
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
    name: 'the message of an operation is recorded as its run gave it',
    file: machine,
    from: "admitted(program.schemas.internal, recorded, `message of the operation under '${shownKey(key)}'`).value",
    to: 'recorded',
    killedBy: [
      ['src/machine.test.ts', 'what a runtime writes > an operation whose message does not encode suspends the entity on the operation'],
      ['src/machine.test.ts', 'what a runtime writes > a value its schema does not give back from its JSON is a defect wherever a step stores it'],
      ['src/machine.test.ts', 'what a runtime writes > a step goes on with what its storage gives back: a -0 it stores is 0 to whatever it calls next'],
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
    from: "      checkKept(program, 'step', stored.keys[text]!, after[text]?.work)\n",
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'the checks of a step > a step that drops an operation before its completion is a defect'],
      ['src/machine.test.ts', 'the checks of a step > a step that changes an operation before its completion is a defect'],
    ],
  },
  {
    name: 'a step may not drop a droppable operation',
    file: machine,
    from: "if (isTimer(work) || delivery === 'Droppable' || isSame(",
    to: 'if (isTimer(work) || isSame(',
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
    from: ".replace(/\\u0000|\\p{Cs}/gu, (unheld) => `\\\\u${unheld.charCodeAt(0).toString(16).padStart(4, '0')}`)\n",
    to: '\n',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > the cause a suspension writes is text a database holds, with each character none holds escaped'],
    ],
  },
  {
    name: 'a cause that no text shows leaves the step',
    file: program,
    from: "  } catch {\n    return 'a value that no text shows'\n",
    to: '  } catch (thrown) {\n    throw thrown\n',
    killedBy: [
      ['src/machine.test.ts', 'what the program throws > a cause that no text shows is given a text of its own'],
      ['src/testing.test.ts', 'migrationViolations > a migration that throws a value no text shows is a violation, as any migration that throws'],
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
      ['src/runtime.talk.test.ts', 'a resumption begun before the hold is given Suspended waits for that step, and the hold is then answered'],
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
  // The timers.
  {
    name: 'a timer fires before its time',
    file: machine,
    from: '    if (DateTime.isGreaterThan(at, until)) continue\n',
    to: '',
    killedBy: [
      ['src/machine.test.ts', "the choice of an entity's next timer > is the timer due earliest, and none due later than the time"],
      ['src/rehearse.test.ts', 'a rehearsal is a host of the process the runtime runs > advance fires at its time a timer a new version moves later'],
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
      ['src/rehearse.test.ts', 'a rehearsal > gives the digest its runner is given for operation.digest, and no idempotency key for a timer'],
    ],
  },

  {
    name: 'an operation that no process started shows an idempotency key',
    file: machine,
    from: "incarnation === unstarted || (delivery !== 'Idempotent' && delivery !== 'IdempotentDigest')",
    to: "delivery !== 'Idempotent' && delivery !== 'IdempotentDigest'",
    killedBy: [
      ['src/machine.test.ts', 'who a request belongs to > a run whose runner is given no idempotency key has none, and neither has an operation that no process started'],
    ],
  },
  {
    name: 'work whose runner is given no idempotency key shows one',
    file: machine,
    from: "incarnation === unstarted || (delivery !== 'Idempotent' && delivery !== 'IdempotentDigest')",
    to: 'incarnation === unstarted',
    killedBy: [
      ['src/machine.test.ts', 'who a request belongs to > a run whose runner is given no idempotency key has none, and neither has an operation that no process started'],
      ['src/runtime.test.ts', 'a runner is told the id of its entity, and the idempotency key where its delivery has one, which inspect gives too'],
    ],
  },
  {
    name: 'an idempotency key ends with no id of the database',
    file: program,
    from: '    incarnation,\n    database,\n',
    to: '    incarnation,\n',
    killedBy: [
      ['src/runtime.database.test.ts', 'two databases that hold an entity of one name and id ask one service for two charges'],
    ],
  },
  {
    name: 'every launch draws an id of the database',
    file: tables,
    from: 'SET newest = newest + 1 RETURNING newest, database`',
    to: 'SET newest = newest + 1, database = ${randomBytes(9).toString(\'base64url\')} RETURNING newest, database`',
    killedBy: [
      ['src/runtime.database.test.ts', 'a copy put back under a timer that fired since asks for its charge again under the key it had'],
    ],
  },

  // The transaction of an event.
  {
    name: 'a step takes no lock of its entity',
    file: process,
    from: 'restore(writing(p, d, id, stepped, how))',
    to: 'restore(writing(p, d, null, stepped, how))',
    killedBy: [
      ['src/runtime.test.ts', 'a step is at the time its transaction holds the lock of its entity, after the wait for it'],
    ],
  },
  // The guards of the gate.
  {
    name: 'a call that writes or waits is taken within a transaction of the client',
    file: tables,
    from: 'Option.isSome(open) ? defect(',
    to: 'false ? defect(',
    killedBy: [
      ['src/runtime.test.ts', 'an id or a request id that is no such value is the caller’s defect'],
      ['src/runtime.read.test.ts', 'a step to read after that is no non-negative integer, or a reading that waits within a transaction, is the caller’s defect'],
      ['src/runtime.talk.test.ts', 'an operation that sends within a transaction of the client is refused, whether its receiver is deployed or not'],
      ['src/storage.test.ts', 'createTables dies within a transaction of its client and makes nothing, and runs outside one'],
    ],
  },
  {
    name: 'a write within a transaction of the client passes the gate',
    file: tables,
    from: "how === 'joins' ? gated : outside(sql, gated)",
    to: 'gated',
    killedBy: [
      ['src/runtime.test.ts', 'an id or a request id that is no such value is the caller’s defect'],
    ],
  },
  {
    name: 'a step within a transaction of the client waits for the owner of its entity',
    file: process,
    from: 'outside(p.sql, owning(p, d, id, (entity) => owned(p, d, id, entity, body)))',
    to: 'owning(p, d, id, (entity) => owned(p, d, id, entity, body))',
    killedBy: [
      ['src/runtime.fibers.test.ts', 'a call within a transaction of the client is refused while another step owns its entity and waits for the connection'],
    ],
  },
  // The launch that holds the database.
  {
    name: 'a launch raises no number',
    file: process,
    from: '  launch: newest,\n',
    to: '  launch: 0,\n',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
      ['src/runtime.processes.test.ts', 'a launch of a second process on one file holds the database: the first is refused, and the second is served'],
    ],
  },
  {
    name: 'the gate reads no number of a newer launch',
    file: tables,
    from: `    if (launch !== null) yield* newestIs(sql, launch)
    return yield* effect
`,
    to: `    return yield* effect
`,
    killedBy: [
      ['src/runtime.versions.test.ts', 'reindex of a process whose launch is behind writes no row over the ones of the newer version'],
      ['src/runtime.launch.test.ts', 'a sweep of an older process is refused as a step is, and stops the process'],
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
      ['src/runtime.launch.test.ts', 'a timer that comes due after a newer launch fires once, in the newer process, and the fire of the older stops it'],
      ['src/runtime.interruption.test.ts', 'a newer launch at each yield of a step: alone'],
    ],
  },
  {
    name: 'a refusal of a process replaced is divided by the stop it asks for',
    file: process,
    from: '  Effect.uninterruptible(Effect.suspend(() => {\n    const told',
    to: '  (Effect.suspend(() => {\n    const told',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a sweep of an older process is refused as a step is, and stops the process'],
    ],
  },
  {
    name: 'a process replaced interrupts no fiber',
    file: process,
    from: 'Effect.sync(() => isStopped(p) && p.stop())',
    to: 'Effect.void',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
      ['src/runtime.launch.test.ts', 'a timer that comes due after a newer launch fires once, in the newer process, and the fire of the older stops it'],
    ],
  },
  {
    name: 'a stop interrupts the fibers of a process that still runs',
    file: process,
    from: '      open(p).phase = phase\n',
    to: "      if (phase !== 'Closing') p.stop()\n      open(p).phase = phase\n",
    killedBy: [
      ['src/runtime.stop.test.ts', 'a run that a closing cuts sends nothing from its finalizers'],
    ],
  },
  {
    name: 'a stop walks a set of fibers that is closed',
    file: runtime,
    from: "state._tag === 'Open' && [...state.backing]",
    to: '[...(state as unknown as Iterable<Fiber.Fiber<void>>)]',
    killedBy: [
      ['src/runtime.stop.test.ts', 'a call at a process that drains, once a newer launch holds the database, fails with Unavailable'],
    ],
  },
  {
    name: 'a process that stops ends no reading that waits',
    file: process,
    from: "p.phase === phase || p.phase === 'Closing' ? Effect.void : tell(p.stopped)",
    to: 'Effect.void',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
      ['src/runtime.launch.test.ts', 'the closing of the scope stops the waker, the sweep and the operations'],
      ['src/runtime.read.test.ts', 'the closing of the scope the runtime was launched in interrupts a reading that waits, and one begun after'],
    ],
  },
  {
    name: 'a reading begun in a process replaced waits',
    file: process,
    from: "(phase) => phase === 'Closed' ? Effect.interrupt : Effect.die(new Replaced())",
    to: "(phase) => phase === 'Closed' ? Effect.interrupt : Effect.never",
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
    ],
  },
  {
    name: 'a process that stopped keeps its runs',
    file: process,
    from: "      if (phase !== 'Closing') open(p).operations.clear()\n",
    to: '',
    killedBy: [
      ['src/rehearse.acts.test.ts', 'a run > of an at-most-once operation does not call its runner once unknown was told, wherever a fiber yields'],
    ],
  },
  {
    name: 'a run that the process no longer holds calls its runner',
    file: process,
    from: "    return !holds(p, entity, held)\n      ? Effect.interrupt\n      : runner.delivery",
    to: '    return runner.delivery',
    killedBy: [
      ['src/runtime.interruption.test.ts', 'a step that drops a droppable run at any turn after the step that starts it leaves no run of it'],
      ['src/rehearse.acts.test.ts', 'a run > of an at-most-once operation does not call its runner once unknown was told, wherever a fiber yields'],
    ],
  },
  {
    name: 'a run whose host ended its life sends on',
    file: rehearse,
    from: 'Deferred.isDoneUnsafe(life.cut) ? Effect.interrupt : attempt',
    to: 'attempt',
    killedBy: [
      ['src/rehearse.acts.test.ts', 'a run > with no reply sends nothing from its finalizers'],
      ['src/rehearse.acts.test.ts', 'a run > that the test interrupts sends nothing from its finalizers'],
    ],
  },
  // What a rehearsal does to its process, and to a run.
  {
    name: 'the end of a rehearsal halts no process',
    file: rehearse,
    from: `    finished = true
    return Process.halt(process)`,
    to: `    finished = true
    return Effect.void`,
    killedBy: [
      ['src/rehearse.acts.test.ts', 'a fiber that a runner left > is interrupted in its wait once the rehearsal has ended'],
      ['src/rehearse.acts.test.ts', 'a fiber that a runner left > is interrupted at its send once the rehearsal has ended'],
    ],
  },
  {
    name: 'a send of a run in a rehearsal takes no turn',
    file: rehearse,
    from: 'turn(mine, Effect.catchCauseIf(',
    to: 'Effect.suspend(() => Effect.catchCauseIf(',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'a run by a key > runs the work under the key beside a run whose sends replace it, in any order of the fibers'],
    ],
  },
  {
    name: 'an interruption divides a turn of a rehearsal',
    file: rehearse,
    from: 'lock.withPermit(Effect.uninterruptible(Effect.suspend(',
    to: 'lock.withPermit(Effect.flatten(Effect.sync(',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'an act that the test interrupts > is done whole, so that the next one finds every timer fired'],
    ],
  },
  {
    name: 'an act tells what fell in its own turn alone',
    file: rehearse,
    from: 'outside(sql, telling((mine) => turn(mine, effect), ({ over }) => over, says))',
    to: 'outside(sql, telling((mine) => turn(mine, effect), () => false, says))',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'an act that the test interrupts > is told by the next act where it suspended an entity, once'],
      ['src/rehearse.turns.test.ts', 'a suspension that a fiber left by a runner caused > is told by the next act once the run has ended, and by the run while it goes on'],
      ['src/rehearse.turns.test.ts', 'a suspension that a fiber left by a runner caused > is told by the next act where it waited for its turn as the run ended, or as the test gave the run up'],
    ],
  },
  {
    name: 'an act tells what fell in the turns of a run under way',
    file: rehearse,
    from: 'outside(sql, telling((mine) => turn(mine, effect), ({ over }) => over, says))',
    to: 'outside(sql, telling((mine) => turn(mine, effect), () => true, says))',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'a suspension that a send of a run caused > fails the run, and no act that another fiber takes before the run has ended'],
    ],
  },
  {
    name: 'a run tells what the test interrupted',
    file: rehearse,
    from: 'also: (by: Teller) => boolean = () => false,',
    to: 'also: (by: Teller) => boolean = ({ over }) => over,',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'an act that the test interrupts > is not told by a run under way, whose sends touched no such entity'],
    ],
  },
  {
    name: 'a run or an act that the test interrupts is never over',
    file: rehearse,
    from: '          mine.over = true\n          return exit\n',
    to: '          return exit\n',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'an act that the test interrupts > is told by the next act where it suspended an entity, once'],
      ['src/rehearse.turns.test.ts', 'a suspension that a send of a run caused > is told by the next act once the test interrupts the run, or by the end of the scenario'],
    ],
  },
  {
    name: 'the end of a scenario tells nothing of a run under way',
    file: rehearse,
    from: 'lastTurn(mine, finish), () => true)',
    to: 'lastTurn(mine, finish), ({ over }) => over)',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'a suspension that a send of a run caused > is told by the end of the scenario where the run is still under way'],
    ],
  },
  {
    name: 'the end of a scenario waits for no turn under way',
    file: rehearse,
    from: 'lastTurn(mine, finish)',
    to: 'finish',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'an act that the test interrupts > is told by the end of the scenario, which waits for it'],
    ],
  },
  {
    name: 'a rehearsal tells no one of a step that the database failed',
    file: rehearse,
    from: 'failed: (cause) => Effect.sync(() => fell(null, cause, true))',
    to: 'failed: () => Effect.void',
    killedBy: ['advance', 'fire', 'restart', 'transaction'].map((act) =>
      ['src/rehearse.acts.test.ts', `${databaseFails} > is told by the ${act} that it is a part of`]),
  },
  {
    name: 'the time of a rehearsal passes a step that the database failed',
    file: rehearse,
    from: 'fell(null, cause, true)',
    to: 'fell(null, cause)',
    killedBy: [
      ['src/rehearse.acts.test.ts', `${databaseFails} > ends the act that moves the time at the time of its timer`],
    ],
  },
  {
    name: 'a step that the database failed in a rehearsal waits for the time to pass',
    file: rehearse,
    from: 'retry: 0,',
    to: 'retry: 1,',
    killedBy: [
      ['src/rehearse.acts.test.ts', `${databaseFails} > is taken by the next advance, and by no act that reads`],
    ],
  },
  {
    name: 'a timer that an owed step fires is heard by no one',
    file: process,
    from: 'if (rang !== undefined) each(id, rang)',
    to: 'void rang',
    killedBy: [
      ['src/rehearse.acts.test.ts', `${databaseFails} > leaves its timer to the next fire, which tells that it fired`],
    ],
  },
  {
    name: 'an act that moves the time goes on from the page that an earlier one left',
    file: rehearse,
    from: "        d.cursor = ''\n",
    to: '',
    killedBy: [
      ['src/rehearse.acts.test.ts', `${databaseFails} > has the next act fire every timer of its entity at its time, where the act stopped between two pages`],
      ['src/rehearse.acts.test.ts', `${databaseFails} > leaves the other timer of its entity due at its time, where a transaction took it between two acts`],
      ['src/rehearse.acts.test.ts', `${databaseFails} > leaves the other timer of its entity due at its time, where a send took it between two acts`],
    ],
  },
  {
    name: 'a run of a rehearsal that has ended calls its runner again',
    file: rehearse,
    from: 'end !== null ? Exit.succeed(end) : ',
    to: '',
    killedBy: [
      ['src/rehearse.acts.test.ts', `${databaseFails} > is taken again by a run of its operation, which calls no runner twice`],
      ['src/rehearse.acts.test.ts', `${databaseFails} > is taken by a run of its operation, which calls no runner, where an answer had ended it`],
      ['src/rehearse.acts.test.ts', `${databaseFails} > is taken again by a run of its operation, where its runner died`],
    ],
  },
  {
    name: 'a send that the database fails in a rehearsal is told to its run alone, which may have heard its runner end',
    file: rehearse,
    from: '                fell(null, cause)\n',
    to: '                if (!going.has(life)) fell(null, cause)\n',
    killedBy: [
      ['src/rehearse.acts.test.ts', `${databaseFails} > is told once, by the run or by the next act, at whatever moment a fiber that the runner left sends`],
    ],
  },
  {
    name: 'a loop that an interrupted act met ends the rounds of the next',
    file: rehearse,
    from: 'stops > before',
    to: 'stops > 0',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'an act that the test interrupts > ends no later advance by the loop it met'],
      ['src/rehearse.acts.test.ts', `${databaseFails} > ends no later act of the same runner`],
    ],
  },
  {
    name: 'a resumption that leaves the entity suspended drops what another turn suspended',
    file: rehearse,
    from: 'by === mine && entity !== null &&',
    to: 'entity !== null &&',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'a suspension that a send of a run caused > fails the run, though a resumption leaves the entity suspended meanwhile'],
    ],
  },
  {
    name: 'a reply given again forgets the timers that fired',
    file: rehearse,
    from: "output._tag === 'Replied' && output.reply._tag === 'Accepted') firings",
    to: "(output._tag === 'Replied' || output._tag === 'Repeated') && output.reply._tag === 'Accepted') firings",
    killedBy: [
      ['src/rehearse.loops.test.ts', 'a timer that fires twice in one state > fails the test though a retry was given its stored reply between the two'],
    ],
  },
  {
    name: 'a rehearsal cuts a run whose life goes on',
    file: rehearse,
    from: '              Deferred.doneUnsafe(life.cut, Effect.void)\n',
    to: '',
    killedBy: [
      ['src/rehearse.acts.test.ts', 'a run > with no reply sends nothing from its finalizers'],
      ['src/rehearse.acts.test.ts', 'a run > that the test interrupts sends nothing from its finalizers'],
    ],
  },
  {
    name: 'a rehearsal cuts a run that ended by itself',
    file: rehearse,
    from: 'if (runner.pollUnsafe() === undefined) {',
    to: 'if (true) {',
    killedBy: [
      ['src/rehearse.acts.test.ts', 'a fiber that a runner left > sends once its run has ended'],
      ['src/rehearse.acts.test.ts', 'a fiber that a runner left > is answered once its receiver is deployed, and fails no act'],
    ],
  },
  {
    name: 'a run of a rehearsal that the test cuts still reaches the process',
    file: rehearse,
    from: 'Deferred.isDoneUnsafe(cut) || began !== process',
    to: 'began !== process',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a run that the test cuts stores nothing from its finalizer by a call of a handle'],
      ['src/rehearse.transaction.test.ts', 'a run that the test cuts stores nothing from its finalizer by a transaction'],
    ],
  },
  {
    name: 'a run of a rehearsal reaches the next process until it hears that its own ended',
    file: rehearse,
    from: 'Deferred.isDoneUnsafe(cut) || began !== process',
    to: 'Deferred.isDoneUnsafe(cut)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a runner that acts between the end of its process and its own cut stores nothing by a handle'],
    ],
  },
  {
    name: 'a call that may be of a run that goes on is refused for one that was cut',
    file: rehearse,
    from: ' && others.every(ends)',
    to: '',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a service that a run made, which is ending, calls a handle for a run after a restart'],
    ],
  },
  {
    name: 'the runs of a rehearsal share one key',
    file: rehearse,
    from: '`${prefix}/${++runs}`',
    to: '`${prefix}/run`',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a run that the test cuts stores nothing from its finalizer by a call of a handle'],
      ['src/rehearse.transaction.test.ts', 'a run that the test cuts stores nothing from its finalizer by a transaction'],
    ],
  },
  {
    name: 'the worlds of two rehearsals share the keys of their runs',
    file: rehearse,
    from: 'Running/${++worlds}`',
    to: 'Running`',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a runner of one world that calls a handle of another is told what the call suspended there'],
      ['src/rehearse.transaction.test.ts', 'a scenario that a runner of another scenario runs fails with what fell in it'],
    ],
  },
  {
    name: 'a transaction of a run that was cut reaches the process that runs',
    file: rehearse,
    from: 'Process.transaction(p, effect, Effect.andThen(left, back))',
    to: 'Process.transaction(process, effect, Effect.andThen(left, back))',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a run that a restart cuts stores nothing from its finalizer by a transaction'],
      ['src/rehearse.transaction.test.ts', 'a run that the test cuts stores nothing from its finalizer by a transaction'],
    ],
  },
  {
    name: 'a call of a handle by a run that was cut reaches the process that runs',
    file: rehearse,
    from: 'Effect.flatMap(reached, (p) => {',
    to: 'Effect.flatMap(Effect.sync(() => process), (p) => {',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a run that a restart cuts stores nothing from its finalizer by a call of a handle'],
      ['src/rehearse.transaction.test.ts', 'a run that the test cuts stores nothing from its finalizer by a call of a handle'],
      ['src/rehearse.transaction.test.ts', 'a reading that waits, asked for by the finalizer of a run that a restart cuts, is interrupted as on the runtime'],
    ],
  },
  {
    name: 'a service that keeps the context of a run hides the run that calls it',
    file: rehearse,
    from: 'goingIn(context).at(-1)?.teller ?? Context.get(context, Running)',
    to: 'Context.get(context, Running)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a run that calls a service made by a run under way tells what the call suspended'],
    ],
  },
  {
    name: 'a fiber that a runner left acts as the test once its run is over',
    file: rehearse,
    from: 'goingIn(context).at(-1)?.teller ?? Context.get(context, Running)',
    to: 'goingIn(context).at(-1)?.teller ?? null',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a fiber that a runner left is answered by a handle as on the runtime, and the next act tells what it suspended'],
    ],
  },
  {
    name: 'a run of a rehearsal that is over still counts as one that goes on',
    file: rehearse,
    from: '            going.delete(life)\n',
    to: '',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a service that a run made, which ended, calls a handle for a run after a restart'],
      ['src/rehearse.transaction.test.ts', 'a service that a run made, which was cut, calls a handle for a run after a restart'],
      ['src/rehearse.transaction.test.ts', 'a service that a run made, which is ending, calls a handle for a run after a restart'],
    ],
  },
  {
    name: 'a run that another run asks for stores as long as the other goes on',
    file: rehearse,
    from: 'others.reduce((held, key) => Context.omit(key)(held), context)',
    to: 'context',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a run that a runner asks for and gives up stores nothing from its finalizer'],
    ],
  },
  {
    name: 'a run that another run asked for hides it by a service that it made',
    file: rehearse,
    from: 'Context.omit(key)(held)',
    to: 'Context.add(held, key, false)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'the finalizer of a run that is cut stores nothing by a service that a run it asked for made'],
    ],
  },
  {
    name: 'a transaction within another of a run that was cut joins it',
    file: rehearse,
    from: 'either(Effect.flatMap(reached, (p) => Process.transaction(p, effect))',
    to: 'either(Effect.suspend(() => Process.transaction(process, effect))',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a run that the test cuts adds nothing to its open transaction by one within it'],
    ],
  },
  {
    name: 'a reading in a region no interruption reaches outlives the cut of its run',
    file: rehearse,
    from: 'untilCut(now((handle) => handle.readAfter(id, step)))',
    to: 'now((handle) => handle.readAfter(id, step))',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a reading that waits in a region no interruption reaches ends as the test cuts its run'],
    ],
  },
  {
    name: 'a send with no reply in a rehearsal hears no signal of the process',
    file: rehearse,
    from: 'Effect.interruptible(Process.moved(taken))',
    to: 'Effect.interruptible(Effect.never)',
    killedBy: [
      ['src/rehearse.acts.test.ts', 'a fiber that a runner left > is answered once its receiver is deployed, and fails no act'],
      ['src/rehearse.acts.test.ts', 'a fiber that a runner left > is interrupted in its wait by a restart'],
      ['src/rehearse.acts.test.ts', 'a fiber that a runner left > is interrupted in its wait once the rehearsal has ended'],
    ],
  },
  {
    name: 'a send with no reply in a rehearsal waits in the region of its runner',
    file: rehearse,
    from: 'Effect.interruptible(Process.moved(taken))',
    to: 'Process.moved(taken)',
    killedBy: [
      ['src/rehearse.acts.test.ts', 'a run > that sends in a region no interruption reaches ends too, where its receiver has no reply'],
    ],
  },
  {
    name: 'a run with a crash whose runner dies restarts the world',
    file: rehearse,
    from: "options?.crash === true && Exit.isSuccess(exit) && exit.value._tag === 'Complete'",
    to: 'options?.crash === true && Exit.isSuccess(exit)',
    killedBy: [
      ['src/rehearse.acts.test.ts', 'a run > with a crash whose runner dies suspends its entity, and restarts nothing'],
    ],
  },
  {
    name: 'a resumption that the test gave up tells a suspension that no one heard',
    file: rehearse,
    from: 'outside(sql, telling((mine) => turn(mine, effect), ({ over }) => over, says))',
    to: `outside(sql, telling((mine) => turn(mine, Effect.tap(effect, (answer) => Effect.sync(() => {
      fallen = fallen.filter(({ by, entity }) => by !== mine || says?.(answer, entity) !== true)
    }))), ({ over }) => over))`,
    killedBy: [
      ['src/rehearse.turns.test.ts', 'a suspension that a resumption given up could not tell is told by the end of the scenario'],
    ],
  },
  {
    name: 'an act yields between a suspension that leaves the list and the answer that tells it',
    file: rehearse,
    from: 'Effect.catchCause(restore(given), () => left)',
    to: 'Effect.matchCauseEffect(restore(given), { onFailure: () => left, onSuccess: Effect.succeed })',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'a suspension is told once, wherever the resumption that caused it is given up'],
    ],
  },
  {
    name: 'an act that the test gave up takes the suspension that its answer told no one',
    file: rehearse,
    from: 'Effect.catchCause(restore(given), () => left)',
    to: 'Effect.catchCause(given, () => left)',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'a suspension is told once, wherever the resumption that caused it is given up'],
    ],
  },
  {
    name: 'an act that the test gave up takes the suspension that its failure told no one',
    file: rehearse,
    from: 'restore(Effect.sync(() => answers() ? undefined : take(told)))',
    to: 'Effect.sync(() => answers() ? undefined : take(told))',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'an act that the test interrupts > is told by the next act where it suspended an entity, once'],
    ],
  },
  {
    name: 'an interruption divides the end of an act from what it tells',
    file: rehearse,
    from: 'Effect.uninterruptibleMask((restore) => {\n      const mine: Teller = { over: false }\n',
    to: `Effect.suspend(() => {
      const restore = <B, F, S>(effect: Effect.Effect<B, F, S>) => effect
      const mine: Teller = { over: false }
`,
    killedBy: [
      ['src/rehearse.turns.test.ts', 'a suspension is told once, wherever the send that caused it is given up'],
      ['src/rehearse.turns.test.ts', 'a suspension is told once, wherever the run that caused it is given up'],
    ],
  },
  {
    name: 'an act that fails drops the suspension that its answer would have told',
    file: rehearse,
    from: 'answers() ? undefined : take(told)',
    to: 'answers() ? undefined : (take(said), take(told))',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'a suspension that a resumption answers is told, where the act fails by the suspension of an act given up'],
    ],
  },
  {
    name: 'an act fails though another act told first what it was to fail by',
    file: rehearse,
    from: 'answers() ? undefined : take(told)',
    to: 'take(told)',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'a reading gives its answer where another act tells first what it was to fail by'],
      ['src/rehearse.turns.test.ts', 'a resumption gives its answer where another act tells first what it was to fail by'],
    ],
  },
  {
    name: 'an answer takes a suspension that it does not tell',
    file: rehearse,
    from: '              take(said)\n',
    to: '              take(told)\n',
    killedBy: [
      ['src/rehearse.turns.test.ts', 'a suspension that a fiber left by a runner causes as an act ends is told once'],
    ],
  },
  // What a rehearsal says of a program that the runtime would run round without end.
  {
    name: 'a timer that fires twice in one state passes a rehearsal',
    file: rehearse,
    from: 'if (!met && last.armed.size < mostArmed) continue',
    to: 'if (last.armed.size < mostArmed) continue',
    killedBy: [
      ['src/rehearse.loops.test.ts', 'a timer that fires twice in one state > fails the test where the end of an operation armed it again at the same time, by fire and by advance'],
    ],
  },
  {
    name: 'a rehearsal compares the states of its timers as JSON writes them',
    file: rehearse,
    from: "canonical(encode(program.schemas.state, before, 'state'))",
    to: 'JSON.stringify(before)',
    killedBy: [
      ['src/rehearse.loops.test.ts', 'a timer that fires twice in one state > compares the states as they are stored'],
    ],
  },
  {
    name: 'a message accepted between two firings clears nothing in a rehearsal',
    file: rehearse,
    from: "output.reply._tag === 'Accepted') firings.delete(which)",
    to: "output.reply._tag === 'Accepted') continue",
    killedBy: [
      ['src/rehearse.loops.test.ts', 'a timer that fires twice in one state > passes where the entity accepted a message between, of a caller or of another entity'],
    ],
  },
  {
    name: 'a message rejected between two firings clears them in a rehearsal',
    file: rehearse,
    from: "output._tag === 'Replied' && output.reply._tag === 'Accepted'",
    to: "output._tag === 'Replied'",
    killedBy: [
      ['src/rehearse.loops.test.ts', 'a timer that fires twice in one state > fails the test though the time moved between the two, or a message was rejected'],
    ],
  },
  {
    name: 'an `unknown` keeps the firings of the timers of its entity in a rehearsal',
    file: rehearse,
    from: '            if (cut) firings.delete(which)\n',
    to: '',
    killedBy: [
      ['src/rehearse.loops.test.ts', 'a timer that fires twice in one state > passes where a resumption sent the entity back to it, by the `unknown` of an operation'],
      ['src/rehearse.loops.test.ts', 'a timer that fires twice in one state > passes where the `unknown` waited behind the message that the entity died on'],
    ],
  },
  {
    name: 'the time of a rehearsal moves past a timer that a step armed meanwhile',
    file: rehearse,
    from: '        next = Math.min(next, armed)\n',
    to: '',
    killedBy: [
      ['src/rehearse.test.ts', 'a rehearsal is a host of the process the runtime runs > advance fires at its time a timer a new version moves later'],
    ],
  },
  {
    name: 'a rehearsal forgets between two rounds a timer that a step armed',
    file: rehearse,
    from: '        let again = false\n',
    to: '        armed = Infinity\n        let again = false\n',
    killedBy: [
      ['src/rehearse.acts.test.ts', `${databaseFails} > has a timer that it arms fire at its time, where the rounds have read past the page of its entity`],
    ],
  },
  {
    name: 'the time of a rehearsal moves though a round fired a timer',
    file: rehearse,
    from: 'if (done.fired > 0 || done.more) again = true',
    to: 'if (done.more) again = true',
    killedBy: [
      ['src/rehearse.test.ts', 'time that passes > fires two timers of an entity due at one time in the order of their keys'],
    ],
  },
  {
    name: 'a restart of a rehearsal keeps the firings of its timers',
    file: rehearse,
    from: '      strict.restarted()\n',
    to: '',
    killedBy: [
      ['src/rehearse.loops.test.ts', 'a timer that fires twice in one state > passes where a deploy brought another program, which leaves the state otherwise'],
    ],
  },
  {
    name: 'a rehearsal lets an entity arm 2,000 timers due no later than one that fired',
    file: rehearse,
    from: 'const mostArmed = 1_000',
    to: 'const mostArmed = 2_000',
    killedBy: [
      ['src/rehearse.loops.test.ts', 'an entity whose states never come back > fails the test once it armed 1,000 timers due no later than one that fired, each under a new key'],
    ],
  },
  {
    name: 'a rehearsal counts the timers that fire, and not those armed',
    file: rehearse,
    from: 'last.states.add(state)',
    to: 'last.states.add(state), last.armed.add(-last.states.size)',
    killedBy: [
      ['src/rehearse.loops.test.ts', 'an entity whose states never come back > passes where more than 1,000 timers fire at one time, of which fewer were armed since'],
    ],
  },
  {
    name: 'a rehearsal counts a timer each time that it is told of',
    file: rehearse,
    from: 'last.armed.add(output.incarnation)',
    to: 'last.armed.add(last.armed.size)',
    killedBy: [
      ['src/rehearse.loops.test.ts', 'a timer that stands armed while a thousand messages are rejected within transactions counts once'],
    ],
  },
  {
    name: 'a rehearsal counts a timer armed for later',
    file: rehearse,
    from: 'if (last !== undefined && millisOf(output.timer.at) <= last.due) last.armed.add(',
    to: 'if (last !== undefined) last.armed.add(',
    killedBy: [
      ['src/rehearse.loops.test.ts', 'an entity whose states never come back > passes with 1,000 timers armed for a later time'],
    ],
  },
  {
    name: 'a rehearsal counts on from a later due time',
    file: rehearse,
    from: 'if (last === undefined || due > last.due) firings',
    to: 'if (last !== undefined && due > last.due) last.due = due\n          if (last === undefined) firings',
    killedBy: [
      ['src/rehearse.loops.test.ts', 'an entity whose states never come back > counts the timers it arms anew from a later due time'],
    ],
  },
  {
    name: 'an operation that comes back the same on its own end passes a rehearsal',
    file: rehearse,
    from: 'if (cut || !Machine.isSame(program, key, work, next)) continue\n',
    to: 'continue\n',
    killedBy: [
      ['src/rehearse.loops.test.ts', 'an operation that comes back the same > fails the resume whose message returns it, by the member and by the handle'],
      ['src/rehearse.test.ts', 'a rehearsal > fails when a completion returns the same operation, which would run again at once'],
    ],
  },
  {
    name: 'an `unknown` is the end of a run in a rehearsal',
    file: rehearse,
    from: 'if (cut || !Machine',
    to: 'if (!Machine',
    killedBy: [
      ['src/rehearse.loops.test.ts', 'an operation that comes back the same > passes where its `unknown` returns it, at a restart and at the resumption that a fix allows'],
    ],
  },
  {
    name: 'a rehearsal forgets an `unknown` that a suspension keeps',
    file: rehearse,
    from: '      const which = addressText(entity)\n',
    to: '      const which = addressText(entity)\n      unknown.clear()\n',
    killedBy: [
      ['src/rehearse.loops.test.ts', 'an operation that comes back the same > passes where its `unknown` returns it, at a restart and at the resumption that a fix allows'],
    ],
  },
  {
    name: 'a rehearsal reads the operation that comes back off all that a transaction started',
    file: rehearse,
    from: '!Machine.isSame(program, key, work, next)',
    to: "!outputs.some((one) => one._tag === 'Started' && Machine.isSame(program, key, work, one.operation))",
    killedBy: [
      ['src/rehearse.loops.test.ts', 'an operation that comes back the same > passes where the end of another operation starts it again in the transaction of its own'],
    ],
  },
  {
    name: 'the refusal of a process replaced is a defect of the call',
    file: process,
    from: 'const again = passes(thrown) || thrown instanceof Replaced',
    to: 'const again = passes(thrown)',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served'],
    ],
  },
  {
    name: 'each message of a transaction is handled at a time read again',
    file: process,
    from: "{ _tag: 'Handle', at: now }",
    to: "{ _tag: 'Handle', at: yield* DateTime.now }",
    killedBy: [
      ['src/runtime.test.ts', 'every message a transaction handles is given the time the transaction read'],
    ],
  },
  {
    name: 'a suspension is stamped with a time read again',
    file: process,
    from: 'yield* to.write(id, moved.written, millis)',
    to: 'yield* to.write(id, moved.written, DateTime.toEpochMillis(yield* DateTime.now))',
    killedBy: [
      ['src/runtime.test.ts', 'a transaction that suspends its entity stores the time the transaction read as the time of the suspension'],
    ],
  },
  {
    name: 'a process never says that it has not activated an entity',
    file: process,
    from: 'runs?.length === 0 && !p.activated.has(addressText(entity)) ? null : runs',
    to: 'runs',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a resumption begun before the hold is given Suspended waits for that step, and the hold is then answered'],
      ['src/runtime.talk.test.ts', 'a hold whose inventory a commit given as failed resumed is answered, with no move of the clock'],
    ],
  },
  {
    name: 'an end the process recorded is not stepped',
    file: process,
    from: `        yield* tx.apply(run.end)
`,
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'an operation whose end fails in the database is recorded at the retry'],
      ['src/runtime.test.ts', 'a resumption keeps the operations still running, and starts again the one that died'],
    ],
  },
  {
    name: 'an interruption divides the commit from the start of its work',
    file: process,
    from: 'return Effect.uninterruptibleMask((restore) => {',
    to: 'return Effect.suspend(() => {\n      const restore = <X>(effect: X) => effect',
    killedBy: [
      ['src/runtime.interruption.test.ts', 'a first send to an entity whose caller gives up anywhere, for good, has the mail that it stored sent'],
    ],
  },
  {
    name: 'a commit that an interruption hides is taken for one that failed',
    file: process,
    from: 'kept !== undefined && Cause.hasInterrupts(cause)',
    to: 'false',
    killedBy: [
      ['src/runtime.interruption.test.ts', 'a first send to an entity whose caller gives up anywhere, for good, has the mail that it stored sent'],
    ],
  },
  {
    name: 'a step that waits for its connection or its lock is not given up',
    file: process,
    from: 'restore(writing(p, d, id, stepped, how))',
    to: 'writing(p, d, id, stepped, how)',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'on SQLite a send given up while a transaction left open holds the connection ends in time, and is never applied'],
      ['src/runtime.transaction.test.ts', 'on SQLite a closing beside a transaction left open ends by the drain, though an operation of another entity has ended meanwhile'],
      ['src/runtime.transaction.test.ts', 'a closing beside a transaction left open ends, though another transaction has ended just before it'],
    ],
  },
  {
    name: 'a step that waits within its transaction is not given up',
    file: process,
    from: 'restore(writing(p, d, id, stepped, how))',
    to: 'restore(writing(p, d, id, (to) => Effect.uninterruptible(stepped(to)), how))',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a closing waits for no step that waits for the table that a deploy waits to index, and neither does a caller that gives up'],
    ],
  },
  {
    name: 'the fiber of a run is recorded a yield after the run begins',
    file: runtime,
    from: "      job.run.fiber = forks.get(job.d)?.(counted) ?? null\n",
    to: "      const fork = forks.get(job.d)!\n      const begun = fork(counted)\n      fork(Effect.andThen(Effect.yieldNow, Effect.sync(() => void (job.run.fiber = begun))))\n",
    killedBy: [
      ['src/runtime.interruption.test.ts', 'a step that drops a droppable run at any turn after the step that starts it leaves no run of it'],
    ],
  },
  {
    name: 'a droppable operation the step dropped runs on',
    file: process,
    from: "if (run.fiber !== null) p.perform({ _tag: 'Stop', fiber: run.fiber })",
    to: 'if (run.fiber !== null) {}',
    killedBy: [
      ['src/runtime.test.ts', 'a droppable operation a step drops is interrupted'],
    ],
  },
  {
    name: 'a timer armed before the time the waker sleeps until does not poke it',
    file: process,
    from: 'if (d.next === null || at < d.next)',
    to: 'if (d.next === null)',
    killedBy: [
      ['src/runtime.test.ts', 'a timer armed before the time the waker sleeps until rings at its own time'],
    ],
  },
  {
    name: 'a resumption ends the wait of no sender',
    file: process,
    from: "        if (woken) told.add(mine.resumed)\n",
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a resumption begun before the hold is given Suspended waits for that step, and the hold is then answered'],
      ['src/runtime.talk.test.ts', 'a hold the suspended inventory has no reply to is answered once an operator resumes the inventory'],
    ],
  },
  {
    name: 'a step that publishes ends the wait of no reading',
    file: process,
    from: 'if (published || pays) told',
    to: 'if (pays) told',
    killedBy: [
      ['src/runtime.test.ts', 'a reindex ends no wait'],
      ['src/runtime.read.test.ts', 'a reading after no step waits for the creation of its entity'],
    ],
  },
  // An operation's run.
  {
    name: 'an operation that interrupts itself gives no event',
    file: process,
    from: '    if (Exit.isSuccess(exit)) return Effect.succeed({ _tag: \'Complete\'',
    to: '    if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) return Effect.interrupt\n    if (Exit.isSuccess(exit)) return Effect.succeed({ _tag: \'Complete\'',
    killedBy: [
      ['src/runtime.test.ts', 'an operation that ends interrupted, which no step dropped, suspends its entity'],
      ['src/rehearse.test.ts', "a failure a scenario catches > of an operation\'s defect suspends its entity, as in the runtime"],
    ],
  },
  {
    name: 'a run that ended is not forgotten',
    file: process,
    from: "          run.outputs = given\n          release(open(p), address, run)\n",
    to: "          run.outputs = given\n",
    killedBy: [
      ['src/runtime.test.ts', 'settled ends once a run of a suspended entity has ended, whose completion waits for the resumption'],
    ],
  },
  {
    name: "an operation's end that fails in the database is taken for one that died",
    file: process,
    from: 'again(p, finish(p, d, id, run, event))',
    to: 'finish(p, d, id, run, event)',
    killedBy: [
      ['src/runtime.talk.test.ts', 'an operation whose end fails in the database is recorded at the retry'],
      ['src/runtime.launch.test.ts', 'a drain waits for the end of an at-most-once operation whose step fails in the database, and records it at the retry'],
    ],
  },
  // The readings that wait.
  {
    name: 'a reading waits past the closing of the scope',
    file: process,
    from: "(phase) => phase === 'Closed' ? Effect.interrupt :",
    to: "(phase) => phase === 'Closed' ? Effect.never :",
    killedBy: [
      ['src/runtime.read.test.ts', 'the closing of the scope the runtime was launched in interrupts a reading that waits, and one begun after'],
    ],
  },
  {
    name: 'a reading after a step is given that step',
    file: process,
    from: 'read !== null && read.step > after ?',
    to: 'read !== null && read.step >= after ?',
    killedBy: [
      ['src/runtime.test.ts', 'a reindex ends no wait'],
      ['src/runtime.test.ts', 'fires at once a timer armed at a time that has passed'],
    ],
  },
  {
    name: 'a reading that ends leaves its entity held',
    file: process,
    from: '(--entity.holders === 0 && p.entities.delete(address))',
    to: '0',
    killedBy: [
      ['src/runtime.read.test.ts', 'a reading interrupted as it waits leaves nothing in the process, and another of its entity waits on'],
    ],
  },
  {
    name: 'an entity is forgotten while a reading still holds it',
    file: process,
    from: '(--entity.holders === 0 && p.entities.delete(address))',
    to: '(--entity.holders, p.entities.delete(address))',
    killedBy: [
      ['src/runtime.read.test.ts', 'a reading interrupted as it waits leaves nothing in the process, and another of its entity waits on'],
    ],
  },
  // A request.
  {
    name: 'an inbound message that does not encode reaches the entity',
    file: process,
    from: "    yield* Effect.sync(() => Machine.offered(d.program, 'inbound', message))\n",
    to: '',
    killedBy: [
      ['examples/cart/scenarios.test.ts', 'cart > an article added with no unit, or a negative one, is refused, and adds no line'],
      ['src/rehearse.test.ts', 'a deploy > runs what follows it by the program deployed, whose schemas a message is checked by'],
      ['src/runtime.test.ts', 'flags or a message that do not encode are the caller’s defect, whether the entity exists or not'],
    ],
  },
  {
    name: 'an operation is not given again the NotFound of a run before',
    file: process,
    from: "      if (kept?._tag === 'NotFound') return kept\n",
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold run again after a crash is given the NotFound of its first run, though the inventory exists since'],
      ['src/rehearse.test.ts', 'a world > answers a run after a crash as the first, where init rejected its creation or its message found no entity'],
    ],
  },
  {
    name: "an operation's NotFound is not kept",
    file: process,
    from: "          if (request._tag === 'Operation') yield* tx.to.keepAnswer(id, 'Message', request, none)\n",
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold run again after a crash is given the NotFound of its first run, though the inventory exists since'],
      ['src/rehearse.test.ts', 'a world > answers a run after a crash as the first, where init rejected its creation or its message found no entity'],
    ],
  },
  {
    name: 'flags that do not encode reach the entity',
    file: process,
    from: "    yield* Effect.sync(() => Machine.offered(d.program, 'flags', flags))\n",
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'flags or a message that do not encode are the caller’s defect, whether the entity exists or not'],
    ],
  },
  {
    name: 'an operation is not given again the rejection of a creation before',
    file: process,
    from: "      if (kept?._tag === 'Rejected') return kept\n",
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold run again after a crash is given the rejection of its first creation, though another made it since'],
      ['src/rehearse.test.ts', 'a world > answers a run after a crash as the first, where init rejected its creation or its message found no entity'],
    ],
  },
  {
    name: "an operation's rejected creation is not kept",
    file: process,
    from: "            if (request._tag === 'Operation') yield* tx.to.keepAnswer(id, 'Create', request, started.reply)\n",
    to: '',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold run again after a crash is given the rejection of its first creation, though another made it since'],
      ['src/rehearse.test.ts', 'a world > answers a run after a crash as the first, where init rejected its creation or its message found no entity'],
    ],
  },
  // What an operation sends with.
  {
    name: 'a droppable operation may send',
    file: process,
    from: '      if (droppable) defect(',
    to: '      if (false) defect(',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a droppable operation that sends dies, and suspends its entity'],
      ['src/rehearse.test.ts', 'a world > fails a run of a droppable operation that sends'],
    ],
  },
  {
    name: 'an operation sends to an id a database does not hold',
    file: process,
    from: '      if (fault !== undefined) defect(fault)\n',
    to: '',
    killedBy: [
      ['src/rehearse.test.ts', 'a world > fails a creation and a send under an id that is empty'],
    ],
  },
  {
    name: 'an operation sends under a name a database does not hold',
    file: process,
    from: '      if (!isText(name)) {\n        defect(',
    to: '      if (false) {\n        defect(',
    killedBy: [
      ['src/rehearse.test.ts', 'a failure a scenario catches > of an operation\'s defect suspends its entity, as in the runtime'],
    ],
  },
  {
    name: 'an operation sends twice under one name',
    file: process,
    from: '      if (used.has(to)) defect(',
    to: '      if (false) defect(',
    killedBy: [
      ['src/runtime.talk.test.ts', 'an operation that sends twice under a name to an entity dies at the second, and suspends its entity'],
      ['examples/booking/runtime.test.ts', 'an operation that creates twice under one name is suspended'],
    ],
  },
  {
    name: 'a send to a suspended receiver waits for a deploy too',
    file: process,
    from: 'until(p, [signal], turn(',
    to: 'until(p, [signal, p.deployed], turn(',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold that waits for its suspended inventory sends nothing as another program is deployed'],
    ],
  },
  {
    name: 'a resumption of one entity tells the sends to every other',
    file: process,
    from: 'if (woken) told.add(mine.resumed)',
    to: 'if (woken) for (const one of p.entities.values()) told.add(one.resumed)',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold that waits for its suspended inventory sends nothing as another inventory is resumed'],
    ],
  },
  {
    name: 'a cut run of a rehearsal waits for the deploy of its receiver',
    file: process,
    from: 'until(p, [signal], turn(Effect.map(check, Option.fromNullishOr)),',
    to: 'until(p, [signal], (signal === p.deployed ? (one: any) => one : turn)(Effect.map(check, Option.fromNullishOr)),',
    killedBy: [
      ['src/rehearse.acts.test.ts', 'a run > that the test interrupts ends, though a finalizer waits for a send to a program that the world does not run'],
    ],
  },
  {
    name: 'a resumption between the answer and the wait is missed',
    file: process,
    from: '(taken) => wait(program.name, taken))',
    to: '() => Effect.flatMap(mark(signal), (late) => wait(program.name, late)))',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a resumption begun before the hold is given Suspended waits for that step, and the hold is then answered'],
    ],
  },
  // The error of a call the database failed.
  {
    name: 'a failure of the database that passes is a defect of the call',
    file: process,
    from: 'return again ? Effect.fail(new Unavailable({ cause: thrown })) : Effect.failCause(cause)',
    to: 'return Effect.failCause(cause)',
    killedBy: [
      ['src/runtime.unavailable.test.ts', 'each call of a handle fails with Unavailable where the failure passes, and dies of any other'],
      ['src/runtime.unavailable.test.ts', 'a send whose connection drops before its commit is given Unavailable, and its retry applies it once'],
    ],
  },
  {
    name: 'every failure of the database passes',
    file: process,
    from: 'const again = passes(thrown) || ',
    to: 'const again = SqlError.isSqlError(thrown) || ',
    killedBy: [
      ['src/runtime.unavailable.test.ts', 'each call of a handle fails with Unavailable where the failure passes, and dies of any other'],
    ],
  },
  // The transactions of the storage, the rows it keeps for a run, and the numbers of a query.
  {
    name: 'a launch that dies leaves the table of the migrations',
    file: tables,
    from: '  const making = transaction(sql, Effect.gen(function*() {\n    // `Migrator`',
    to: '  const making = Effect.suspend(() => Effect.gen(function*() {\n    // `Migrator`',
    killedBy: [
      ['src/storage.test.ts', 'a launch on a database that holds a table named as one of the runtime’s dies, and leaves no object of its own'],
      ['src/storage.test.ts', 'a launch that died on a name the application holds holds back no launch in another schema'],
    ],
  },
  {
    name: 'a write of Migrator that the server refuses fails the transaction of the launch',
    file: tables,
    from: '=> sql.withTransaction(write) as',
    to: '=> write as',
    killedBy: [
      ['src/runtime.postgres.test.ts', 'on PostgreSQL a launch dies of the reason for which the server refuses the table of the migrations'],
    ],
  },
  {
    name: 'a role that may make no table is told nothing of createTables',
    file: tables,
    from: "if (!SqlError.isSqlError(cause) || cause.reason._tag !== 'AuthorizationError') return error",
    to: 'if (error !== null) return error',
    killedBy: [
      ['src/runtime.postgres.test.ts', 'on PostgreSQL a launch by a role that may not run a migration still to run names createTables'],
      ['src/runtime.postgres.test.ts', 'on PostgreSQL a launch by a role that may make no table names createTables, where the tables are not made'],
    ],
  },
  {
    name: 'a launch asks Migrator though every migration is recorded',
    file: tables,
    from: 'if (lacking.length === 0) return',
    to: '',
    killedBy: [
      ['src/storage.test.ts', 'createTables on tables and indexes that are made takes no lock and makes nothing'],
    ],
  },
  {
    name: 'a write of SQLite begins without the one writer',
    file: tables,
    from: "write: 'BEGIN IMMEDIATE'",
    to: "write: 'BEGIN'",
    killedBy: [
      ['src/storage.test.ts', 'on SQLite a write takes the one writer as it begins, however its caller begins, and a reading never waits for it'],
    ],
  },
  {
    name: 'a reading of PostgreSQL reads each statement from a snapshot of its own',
    file: tables,
    from: "snapshot: 'BEGIN ISOLATION LEVEL REPEATABLE READ'",
    to: "snapshot: 'BEGIN ISOLATION LEVEL READ COMMITTED'",
    killedBy: [
      ['src/postgres.test.ts', 'a page of the read model > a page read in its own transaction gives a row once though a step moves it between its parts'],
      ['src/postgres.test.ts', 'a reading of several statements beside a step > inspect reads a step that commits between two of its statements whole, or not at all'],
      ['src/postgres.test.ts', 'a reading of several statements beside a step > suspended reads a step that commits between two of its statements whole, or not at all'],
      ['src/postgres.test.ts', 'a reading of several statements beside a step > check reads a step that commits between two of its statements whole, or not at all'],
    ],
  },
  {
    name: 'a step writes its row of the read model once it has committed',
    file: entities,
    from: 'if (written.shown !== null) yield* row(id, written.shown, written.published !== null)',
    to: 'if (written.shown !== null) yield* sql.afterCommit(Effect.orDie(Effect.asVoid(row(id, written.shown, written.published !== null))))',
    killedBy: [
      ['src/runtime.unavailable.test.ts', 'a send whose commit loses its answer is given Unavailable, and its retry the reply stored, applied once'],
    ],
  },
  {
    name: 'a reading of SQLite takes the one writer',
    file: tables,
    from: "snapshot: 'BEGIN' }",
    to: "snapshot: 'BEGIN IMMEDIATE' }",
    killedBy: [
      ['src/storage.test.ts', 'on SQLite a write takes the one writer as it begins, however its caller begins, and a reading never waits for it'],
    ],
  },
  {
    name: 'a sweep leaves the waits of the runs that ended',
    file: entities,
    from: "  effecttea_waiting: { keys: ['id', ...sender, 'request'], decode: Rows.waiting, atEnd: false },\n",
    to: '',
    killedBy: [
      ['src/storage.test.ts', 'a sweep deletes the waits of runs that ended, more than a batch, and keeps those of runs that hold'],
      ['src/storage.test.ts', 'the sweep reads every table that holds a row for a run'],
      ['src/runtime.talk.test.ts', 'the waits of runs that ended leave the storage while their receiver is suspended'],
      ['src/rehearse.acts.test.ts', 'a suspended entity > keeps no wait of a sendFrom past a sweep'],
    ],
  },
  {
    name: 'a wait of a sendFrom is no row of the storage',
    file: 'src/storage/rows.ts',
    from: '    sender_incarnation: Integer,',
    to: '    sender_incarnation: Count,',
    killedBy: [
      ['src/rehearse.acts.test.ts', 'a suspended entity > keeps no wait of a sendFrom past a sweep'],
    ],
  },
  {
    name: 'a query of SQLite binds the double of a number',
    file: 'src/storage/projections.ts',
    from: "    if (dialect === 'sqlite' && typeof value === 'number') return",
    to: '    if (false) return',
    killedBy: [
      ['src/storage.values.test.ts', 'what comes back of a value at its end > SQLite compares a number as it reads the number of a row, off its digits'],
    ],
  },
  {
    name: 'a session the server ended is no failure that passes',
    file: tables,
    from: 'passing.has((thrown.reason.cause as { code?: unknown } | null | undefined)?.code)',
    to: 'false',
    killedBy: [
      ['src/runtime.unavailable.test.ts', 'a server that ends the session, or refuses a new one for now, gives Unavailable'],
    ],
  },
  {
    name: 'a send that fails in the database ends the run',
    file: runtime,
    from: 'turn: (attempt) => Process.again(p, attempt)',
    to: 'turn: (attempt) => attempt',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold whose transaction of the inventory fails in the database sends again at the retry, unsuspended'],
    ],
  },
  {
    name: 'a step of a run that fails in the database is taken again before the retry',
    file: process,
    from: 'Effect.sleep(`${p.retry} millis`)).pipe(',
    to: 'Effect.sleep(`${p.retry / 2} millis`)).pipe(',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold whose every commit is given as failed sends again at each retry of 50 ms by default, and not sooner'],
    ],
  },
  {
    name: 'the wait of a send for the retry is not ended by the stop',
    file: runtime,
    from: 'turn: (attempt) => Process.again(p, attempt)',
    to: 'turn: (attempt) => Effect.uninterruptible(Process.again(p, attempt))',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a closing ends at once a hold that waits for the retry in a region no interruption reaches'],
    ],
  },
  {
    name: 'a run of a rehearsal tells its runner that a send failed in the database',
    file: rehearse,
    from: '              Process.failedInDatabase,\n',
    to: '              () => false,\n',
    killedBy: [
      ['src/rehearse.test.ts', 'a rehearsal is a host of the process the runtime runs > a run whose send fails in the database ends with that failure, and its runner is told nothing'],
    ],
  },
  {
    name: 'a send to a suspended receiver is tried again at each retry',
    file: runtime,
    from: 'wait: (_, taken) => Process.moved(taken) }',
    to: 'wait: (_, taken) => Effect.race(Process.moved(taken), Effect.sleep(`${retry} millis`)) }',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold that waits for its suspended inventory tries once, while nothing is resumed or deployed'],
    ],
  },
  // The timers, the restarts and the sweep.
  {
    name: 'a fire fires a timer due after the time of its transaction',
    file: process,
    from: 'Machine.nextTimer(tx.machine, tx.now)',
    to: 'Machine.nextTimer(tx.machine, DateTime.add(tx.now, { days: 1 }))',
    killedBy: [
      ['src/rehearse.test.ts', 'a rehearsal is a host of the process the runtime runs > advance fires at its time a timer a new version moves later'],
    ],
  },
  {
    name: 'a reading of what to restart that fails is not tried again',
    file: runtime,
    from: 'done === null || d.restarts === null || ',
    to: 'done === null || ',
    killedBy: [
      ['src/runtime.test.ts', 'a deploy whose reading of the interrupted entities fails in the database reads them again at the retry'],
    ],
  },
  {
    name: 'the waker keeps the time it slept until while it reads',
    file: process,
    from: "    d.next = null\n    const { pass } = d",
    to: '    const { pass } = d',
    killedBy: [
      ['src/runtime.test.ts', 'fires a timer that a step arms while the waker reads what is due'],
    ],
  },
  {
    name: 'a reading of the due timers that fails ends the waker',
    file: process,
    from: "orRetried(p, dueOf(d, now, d.cursor), 'a reading of the due timers')",
    to: 'dueOf(d, now, d.cursor)',
    killedBy: [
      ['src/runtime.test.ts', 'a reading of what is due that fails in the database is read again at the retry'],
    ],
  },
  {
    name: 'the runtime takes the time between two milliseconds that its clock gives',
    file: runtime,
    from: 'Effect.map(DateTime.now, (at) => DateTime.makeUnsafe(Math.floor(DateTime.toEpochMillis(at) + 1e-6)))',
    to: 'DateTime.now',
    killedBy: [
      ['src/runtime.test.ts', 'a step under a clock that stands between two milliseconds is at the whole millisecond before'],
    ],
  },
  {
    name: 'a step owed at once is owed from 1970',
    file: process,
    from: 'const atOnce = -Infinity',
    to: 'const atOnce = 0',
    killedBy: [
      ['src/runtime.life.test.ts', 'a launch one millisecond before 1970 restarts at once the entities that hold an operation'],
    ],
  },
  {
    name: 'the time of the runtime is rounded towards 1970',
    file: runtime,
    from: 'Math.floor(DateTime.toEpochMillis(at) + 1e-6)',
    to: 'Math.trunc(DateTime.toEpochMillis(at) + 1e-6)',
    killedBy: [
      ['src/runtime.test.ts', 'a step under a clock that stands between two milliseconds is at the whole millisecond before'],
    ],
  },
  {
    name: 'a clock less than a nanosecond before a timer has not reached it',
    file: runtime,
    from: 'DateTime.toEpochMillis(at) + 1e-6',
    to: 'DateTime.toEpochMillis(at)',
    killedBy: [
      ['src/runtime.test.ts', 'a timer fires where the sleep of the waker ends less than a nanosecond before it'],
    ],
  },
  {
    name: 'the waker sleeps from the floored time of the process',
    file: runtime,
    from: 'const now = DateTime.toEpochMillis(yield* DateTime.now)',
    to: 'const now = DateTime.toEpochMillis(yield* p.now)',
    killedBy: [
      ['src/runtime.test.ts', 'a timer armed under a clock that stands between two milliseconds fires at its own time'],
    ],
  },
  // The step owed to an entity whose commit was given as failed.
  {
    name: 'a commit given as failed owes its entity no step',
    file: process,
    from: 'change(p, (open) => owe(open(d), id, atOnce, { link })),',
    to: 'Effect.void,',
    killedBy: [
      ['src/runtime.test.ts', 'a droppable operation dropped by a step whose commit was given as failed stops with no other step'],
      ['src/runtime.test.ts', 'an operation started by a step whose commit was given as failed runs with no other step, and settled waits'],
      ['src/runtime.worlds.test.ts', 'a world where the commit of a step that drops a droppable run is given as failed'],
    ],
  },
  {
    name: 'a transaction that fails before its commit is owed a step',
    file: process,
    from: 'reached === undefined ? Effect.void : Effect.andThen(',
    to: 'reached === undefined ? change(p, (open) => owe(open(d), id, atOnce)) : Effect.andThen(',
    killedBy: [
      ['src/runtime.test.ts', 'a resumption that fails in the database leaves the death it stepped to the next transaction'],
    ],
  },
  {
    name: 'a resumption whose commit is given as failed ends the wait of no sender',
    file: process,
    from: 'reached.woken ? tell(mine.resumed) : Effect.void',
    to: 'Effect.void',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold whose inventory a commit given as failed resumed is answered, with no move of the clock'],
    ],
  },
  {
    name: 'any commit given as failed ends the wait of each sender',
    file: process,
    from: 'reached.woken ? tell(mine.resumed) : Effect.void',
    to: 'tell(mine.resumed)',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold that waits for its suspended inventory tries once, while nothing is resumed or deployed'],
    ],
  },
  {
    name: 'settled ends while the waker owes a step',
    file: process,
    from: 'd.restarts === null || d.owed.size > 0 || (yield*',
    to: 'd.restarts === null || (yield*',
    killedBy: [
      ['src/runtime.test.ts', 'an operation started by a step whose commit was given as failed runs with no other step, and settled waits'],
    ],
  },
  {
    name: 'an owed step that fails waits for a poke',
    file: runtime,
    from: " || d.owed.size > 0\n    const timed",
    to: "\n    const timed",
    killedBy: [
      ['src/runtime.test.ts', 'a step owed after a commit given as failed that fails in the database is taken again at the retry'],
      ['src/runtime.test.ts', 'a deploy whose restart of an interrupted entity fails in the database restarts it at the retry'],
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
    file: process,
    from: "        open(d).passed.set(id, cause)\n        open(d).owed.delete(id)\n",
    to: "        open(d).passed.set(id, cause)\n",
    killedBy: [
      ['src/runtime.test.ts', 'a step owed after a commit given as failed that dies is passed over, and settled ends'],
    ],
  },
  {
    name: 'a step owed ends the wait of no reading',
    file: process,
    from: 'if (published || pays) told',
    to: 'if (published) told',
    killedBy: [
      ['src/runtime.read.test.ts', 'a commit given as failed ends the wait of a reading, with no other call and no move of the clock'],
    ],
  },
  {
    name: 'settled reads the operations before the timers alone',
    file: process,
    from: 'return p.changes === changes ? Option.some(undefined) : Option.none()',
    to: 'return Option.some(undefined)',
    killedBy: [
      ['src/runtime.settled.test.ts', 'settled waits for the operation that a due timer starts while settled reads what is due'],
      ['src/runtime.settled.test.ts', 'settled does not end while a chain of work goes on, beside a slow act of another entity'],
    ],
  },
  {
    name: 'settled waits in a process that closed',
    file: process,
    from: "    () => Effect.void,\n",
    to: "    (phase) => phase === 'Closed' ? Effect.never : Effect.void,\n",
    killedBy: [
      ['src/runtime.settled.test.ts', 'settled ends once the scope has closed over an operation, whether it was called before or after'],
    ],
  },
  {
    name: 'a step owed that dies ends the wait of no reading',
    file: process,
    from: 'waited === undefined ? Effect.void : tell(waited.published)',
    to: 'Effect.void',
    killedBy: [
      ['src/runtime.read.test.ts', 'a step owed that dies, whose entity is passed over, ends the wait of a reading'],
    ],
  },
  {
    name: 'a fire that fails in the database ends the waker',
    file: process,
    from: '(cause) => failedInDatabase(cause) || isHeld(cause), (cause) =>',
    to: 'isHeld, (cause) =>',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a timer whose fire fails in the database fires at the retry'],
    ],
  },
  {
    name: 'the waker sleeps on the time it read before the reading',
    file: runtime,
    from: "    const done = yield* Process.round(p, d)\n",
    to: "    const early = DateTime.toEpochMillis(yield* DateTime.now)\n    const done = Object.assign((yield* Process.round(p, d)) ?? {}, {}) as Process.Round\n    if (done.next !== null) Object.assign(done, { next: done.next + DateTime.toEpochMillis(yield* DateTime.now) - early })\n",
    killedBy: [
      ['src/runtime.test.ts', 'fires a timer whose time passes while the waker reads what is due'],
      ['src/runtime.launch.test.ts', 'the closing of the scope stops the waker, the sweep and the operations'],
    ],
  },
  {
    name: 'what a round left to do is taken again at once',
    file: runtime,
    from: 'Math.min(timed ?? p.retry, p.retry)',
    to: '0',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a timer whose fire fails in the database fires at the retry'],
    ],
  },
  {
    name: 'a fire that dies ends the waker',
    file: process,
    from: "(cause) => !Cause.hasInterrupts(cause) && !isStopped(p),",
    to: '() => false,',
    killedBy: [
      ['src/runtime.versions.test.ts', 'a due timer of a row of a version the program does not have waits for a deploy that reads it, and the rest fire'],
    ],
  },
  {
    name: 'the waker fires again an entity it passed over',
    file: process,
    from: 'const ready = due.ready.filter((id) => !d.passed.has(id))',
    to: 'const ready = due.ready',
    killedBy: [
      ['src/runtime.versions.test.ts', 'the waker reads a row whose fire died once in a deploy, however often it wakes, and settled ends'],
    ],
  },
  {
    name: 'settled waits on an entity the waker passed over',
    file: process,
    from: '(yield* dueOf(d, now)).ready',
    to: '(yield* d.storage.due(now)).ready',
    killedBy: [
      ['src/runtime.versions.test.ts', 'the waker reads a row whose fire died once in a deploy, however often it wakes, and settled ends'],
    ],
  },
  {
    name: 'a page of entities passed over holds back the rest',
    file: process,
    from: "if (ready.length > 0 || after === '') return",
    to: 'return',
    killedBy: [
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
    file: process,
    from: "    if (typeof query !== 'object' || query === null) return",
    to: '    if (false) return',
    killedBy: [
      ['src/runtime.test.ts', 'a query reads the read model by its indexes, and a reindex writes it again with the program deployed'],
    ],
  },
  {
    name: 'a limit that is no non-negative integer is read',
    file: process,
    from: '    if (!Number.isSafeInteger(query.limit) || query.limit < 0) {',
    to: '    if (false) {',
    killedBy: [
      ['src/runtime.test.ts', 'a call refused runs no statement, so it reads and stores nothing'],
      ['src/runtime.test.ts', 'a query reads the read model by its indexes, and a reindex writes it again with the program deployed'],
    ],
  },
  {
    name: 'an id a database does not hold is stepped',
    file: process,
    from: 'const reason = idFault(id) ?? (requestId',
    to: 'const reason = (requestId',
    killedBy: [
      ['src/runtime.test.ts', 'a call refused runs no statement, so it reads and stores nothing'],
      ['src/runtime.test.ts', 'Id and RequestId take what the handle takes, case for case, and a request id may be empty'],
    ],
  },
  {
    name: 'a request id a database does not hold is stepped',
    file: process,
    from: '?? (requestId === null ? undefined : requestIdFault(requestId))',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'a call refused runs no statement, so it reads and stores nothing'],
      ['src/runtime.test.ts', 'Id and RequestId take what the handle takes, case for case, and a request id may be empty'],
    ],
  },
  {
    name: 'a keep that is no non-negative integer is taken',
    file: process,
    from: "given('keep', keep, 0)",
    to: '(keep as { millis: number } | null)?.millis',
    killedBy: [
      ['src/runtime.test.ts', 'a time to keep a reply that is no such value is the deployer’s defect, and leaves the name free'],
    ],
  },
  {
    name: 'a reading after no non-negative integer waits',
    file: process,
    from: 'if (Number.isSafeInteger(step) && step >= 0) return awaited(p, d, id, step)',
    to: 'return awaited(p, d, id, step)',
    killedBy: [
      ['src/runtime.read.test.ts', 'a step to read after that is no non-negative integer, or a reading that waits within a transaction, is the caller’s defect'],
    ],
  },
  // A deploy and a launch.
  {
    name: 'a program is deployed unchecked',
    file: process,
    from: '    yield* Effect.sync(() => checkProgram(program))\n',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'a deploy of a program the check refuses is the launcher’s defect, and deploys nothing'],
    ],
  },
  {
    name: 'a program is deployed twice',
    file: process,
    from: '      if (p.deployments.has(program.name)) return',
    to: '      if (false) return',
    killedBy: [
      ['src/runtime.interruption.test.ts', 'a deploy whose caller gives up anywhere leaves the program deployed whole, or not at all'],
    ],
  },
  {
    name: 'a deploy checks the name before it makes the indexes',
    file: process,
    from: deployChecked,
    to: `    const taken = p.deployments.has(program.name)\n${deployChecked.replace('p.deployments.has(program.name)', 'taken')}`,
    killedBy: [
      ['src/runtime.interruption.test.ts', 'two deploys of one name at once deploy the program once, and the other is refused'],
    ],
  },
  {
    name: 'a deploy ends the wait of no sender',
    file: process,
    from: 'p.deployments.size === size ? Effect.void : tell(p.deployed)',
    to: 'Effect.void',
    killedBy: [
      ['src/runtime.talk.test.ts', 'a hold whose inventory is not deployed yet is answered once the inventory is deployed'],
    ],
  },
  {
    name: 'a retry that is no positive integer is taken',
    file: runtime,
    from: "Process.given('retry', options.retry, 1, 50)",
    to: 'options.retry?.millis ?? 50',
    killedBy: [
      ['src/runtime.test.ts', 'a retry or a sweep that is no positive integer of milliseconds is the launcher’s defect'],
    ],
  },
  {
    name: 'a sweep that is neither none nor a positive integer is taken',
    file: runtime,
    from: "Process.given('sweep', options.sweep, 1, 300_000)",
    to: '(options.sweep?.millis ?? 300_000)',
    killedBy: [
      ['src/runtime.test.ts', 'a retry or a sweep that is no positive integer of milliseconds is the launcher’s defect'],
    ],
  },
  {
    name: 'the closing of the scope halts nothing',
    file: runtime,
    from: "        yield* Process.halt(p)\n        yield* Scope.close(work, exit)",
    to: '        yield* Scope.close(work, exit)',
    killedBy: [
      ['src/runtime.launch.test.ts', 'the closing of the scope stops the waker, the sweep and the operations'],
      ['src/runtime.read.test.ts', 'the closing of the scope the runtime was launched in interrupts a reading that waits, and one begun after'],
    ],
  },
  {
    name: 'a deploy waits for no restart',
    file: runtime,
    from: "        yield* Process.restarted(p, d)\n",
    to: '',
    killedBy: [
      ['src/runtime.versions.test.ts', 'a deploy that restarts an entity of a version the program does not have dies'],
      ['src/runtime.launch.test.ts', 'a deploy of an older process that must restart an entity dies, since a newer launch holds the database'],
    ],
  },
  {
    name: 'a wait takes its mark after its look',
    file: process,
    from: ': Effect.flatMap(wait(taken), ()',
    to: ': Effect.flatMap(Effect.flatMap(mark(...signals), wait), ()',
    killedBy: [
      ['src/runtime.test.ts', 'settled ends when the waker fires a timer while settled reads what is due'],
    ],
  },
  {
    name: 'settled ends while an operation runs',
    file: process,
    from: '      if (isRunning(p)) return Option.none()\n',
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'settled waits for an operation that runs, and ends once the operation has ended'],
    ],
  },
  {
    name: 'a look waits for no step under way',
    file: process,
    from: '({ owner }) => owner.withPermit(Effect.void)',
    to: '() => Effect.void',
    killedBy: [
      ['src/runtime.settled.test.ts', 'settled does not end while a chain of work goes on, beside a slow act of another entity'],
      ['src/runtime.beside.test.ts', 'a drain waits for the at-most-once operation that a step under way starts'],
    ],
  },
  {
    name: 'a look waits for the steps under way in turn',
    file: process,
    from: "{ concurrency: 'unbounded', discard: true }",
    to: '{ discard: true }',
    killedBy: [
      ['src/runtime.beside.test.ts', 'a drain waits for no step that begins after it, though an older one holds another entity'],
    ],
  },
  {
    name: 'a drain waits for no step that began before the closing',
    file: process,
    from: 'return Effect.andThen(Effect.suspend(() => acted(p)), until(p, [p.changed], none, () => Effect.void))',
    to: 'return until(p, [p.changed], none, () => Effect.void)',
    killedBy: [
      ['src/runtime.beside.test.ts', 'a drain waits for the at-most-once operation that a step under way starts'],
    ],
  },
  {
    name: 'a wait counts a run whose end no step can take',
    file: process,
    from: '!run.stuck && counts(run)',
    to: 'counts(run)',
    killedBy: [
      ['src/runtime.beside.test.ts', 'a run whose end no step can take is told in the log, and settled ends'],
      ['src/runtime.beside.test.ts', 'a drain does not wait for a run that ended and whose end no step can take'],
    ],
  },
  {
    name: 'the process forgets a run whose end no step can take',
    file: process,
    from: '          open(p)\n          run.stuck = true\n',
    to: '        release(open(p), addressOf({ name: d.program.name, id }), run)\n',
    killedBy: [
      ['src/runtime.beside.test.ts', 'the end that no step could take is stepped by the next step of its entity, and the operation runs once'],
    ],
  },
  {
    name: 'a step that fails keeps its place among the steps owed',
    file: process,
    from: '  owed.delete(id)\n  owed.set(id, {\n',
    to: '  owed.set(id, {\n',
    killedBy: [
      ['src/runtime.loops.test.ts', 'the steps owed: a restart is taken within three rounds, though the 24 before it go on failing'],
    ],
  },
  {
    name: 'a round takes again a step that failed in it',
    file: process,
    from: 'tries.has(id) || isLater',
    to: 'isLater',
    killedBy: [
      ['src/runtime.beside.test.ts', 'a step owed that fails in the database is taken again after the retry, and not at once'],
    ],
  },
  {
    name: 'settled ends while a timer is due',
    file: process,
    from: 'd.owed.size > 0 || (yield* dueOf(d, now)).ready.length > 0) return',
    to: 'd.owed.size > 0) return',
    killedBy: [
      ['src/runtime.test.ts', 'settled ends when the waker fires a timer while settled reads what is due'],
    ],
  },
  // What a process holds of an entity, and what the machine decides from it.
  {
    name: 'a suspended entity arms its timers',
    file: machine,
    from: '    if (isTimer(run.work) ? stored.suspension === null : held.has(',
    to: '    if (isTimer(run.work) ? true : held.has(',
    killedBy: [
      ['src/runtime.test.ts', 'a timer read as due does not fire once its entity suspends before the fire'],
      ['src/machine.test.ts', 'the machine > a process that holds the operations under way meets the machine as its last event left it'],
    ],
  },
  {
    name: 'the mailbox is read once for each key',
    file: machine,
    from: '!queued.has(runText(run))',
    to: '!new Set(stored.mailbox.map(runText)).has(runText(run))',
    killedBy: [
      ['src/runtime.costs.test.ts', 'a send at four times the size takes no longer than its bound: the messages that wait on a suspended entity'],
    ],
  },
  {
    name: 'a process that has not activated an entity does not activate it',
    file: machine,
    from: '  if (runs !== null && whole) return',
    to: '  if (whole) return',
    killedBy: [
      ['src/machine.test.ts', 'a new program > a timer it changes is armed again, as new work'],
      ['src/machine.test.ts', 'passivation > a restart with only timers under way arms them again, in their incarnations, and changes nothing stored'],
      ['src/runtime.talk.test.ts', 'a hold whose inventory a commit given as failed resumed is answered, with no move of the clock'],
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
    from: 'return activated(program, machine, runs === null)',
    to: 'return activated(program, { ...machine, running: {} }, runs === null)',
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
    file: process,
    from: '  if (p.activated.size <= remembered) return\n',
    to: '  return\n',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a process remembers the last 10 000 entities it stepped, and activates again one it forgot'],
    ],
  },
  // What a runtime that closes refuses.
  {
    name: 'a process that stopped goes back to a phase before',
    file: process,
    from: '    if (phases.indexOf(phase) <= phases.indexOf(p.phase)) return\n',
    to: '',
    killedBy: [
      ['src/runtime.beside.test.ts', 'a process a newer launch stopped stays stopped as its scope closes, and acts on no commit'],
    ],
  },
  {
    name: 'a process that has stopped steps an entity',
    file: process,
    from: `and tells no reading that waits of it.
    if (isStopped(p)) return refused(p, 'steps no entity')
`,
    to: `and tells no reading that waits of it.
`,
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a call that waits for a transaction as its process closes is refused once the transaction has ended, and stores nothing'],
    ],
  },
  {
    name: 'a call begun in a process that has stopped waits for a transaction',
    file: process,
    from: "isStopped(p) ? refused(p, 'steps no entity') : held(p, d, id, (entity) =>",
    to: 'held(p, d, id, (entity) =>',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a call that steps is refused at once in a process that has closed, though a transaction holds its entity'],
      ['src/runtime.transaction.pool.test.ts', 'a call that steps is refused at once in a process that a newer launch replaced, though a transaction holds its entity'],
    ],
  },
  {
    name: 'a process that a newer launch replaced refuses as one that closed',
    file: process,
    from: "p.phase === 'Closed' ? defect(`the runtime has closed, and ${what}`) : Effect.die(new Replaced())",
    to: 'defect(`the runtime has closed, and ${what}`)',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a process that a newer launch replaced refuses a call that steps and a transaction before any statement, and leaves no job'],
    ],
  },
  {
    name: 'a runtime that closes takes a deploy',
    file: process,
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
    from: "        yield* Process.halt(p, 'Closing')\n",
    to: '',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a deploy during a drain is the launcher’s defect, and the drain goes on'],
    ],
  },
  // A process that closes starts no operation, and the next one starts what it left.
  {
    name: 'a process that closes draws an incarnation for an operation',
    file: machine,
    from: 'closing && !isTimer(work) ? unstarted : ++incarnations',
    to: '++incarnations',
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that closes starts no operation, and the next one starts each that it left, and gives none unknown'],
      ['src/runtime.launch.test.ts', 'a drain leaves the operations that its steps store to the next process, which starts each'],
    ],
  },
  {
    name: 'a process that closes starts again an operation that a crash interrupted',
    file: machine,
    from: '      } else if (isTimer(work) || !machine.closing) {\n',
    to: '      } else {\n',
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that closes starts no operation, and the next one starts each that it left, and gives none unknown'],
    ],
  },
  {
    name: 'a process that closes gives unknown to an operation that another one left',
    file: machine,
    from: '      if (incarnation === unstarted) continue\n',
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that closes starts no operation, and the next one starts each that it left, and gives none unknown'],
    ],
  },
  {
    name: 'a step of a process that closes starts the operation it stores',
    file: machine,
    from: '      if (run.incarnation === unstarted) continue\n',
    to: '',
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that closes starts no operation, and the next one starts each that it left, and gives none unknown'],
    ],
  },
  {
    name: 'no process starts an operation that another one left',
    file: machine,
    from: '      (closing || held.incarnation !== unstarted) && isSame',
    to: '      isSame',
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that closes starts no operation, and the next one starts each that it left, and gives none unknown'],
      ['src/machine.histories.test.ts', 'a history on the machine keeps the promises of the design'],
      ['src/runtime.launch.test.ts', 'a drain leaves the operations that its steps store to the next process, which starts each'],
    ],
  },
  {
    name: 'a process that closes draws again for an operation that runs',
    file: machine,
    from: '      (closing || held.incarnation !== unstarted) && isSame',
    to: '      !closing && held.incarnation !== unstarted && isSame',
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that closes starts no operation, and the next one starts each that it left, and gives none unknown'],
    ],
  },
  {
    name: 'a creation of a process that closes starts its operations',
    file: process,
    from: 'from }, request, tx.closing)',
    to: 'from }, request)',
    killedBy: [
      ['src/runtime.beside.test.ts', 'a creation as the process closes leaves its operation to the next process'],
    ],
  },
  {
    name: 'the steps of a process that closes start operations',
    file: process,
    from: "const closing = runs === null || p.phase !== 'Running'",
    to: 'const closing = runs === null',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a drain leaves the operations that its steps store to the next process, which starts each'],
      ['src/runtime.beside.test.ts', 'a mail that a process leaves as it closes is started once: the next process starts it, and a crash there makes it unknown'],
      ['src/runtime.beside.test.ts', 'a planned stop gives no unknown to a mail that the end of another operation starts within the drain'],
    ],
  },
  {
    name: 'a step whose transaction begins in a process that has closed stores its operations as started',
    file: process,
    from: "const closing = runs === null || p.phase !== 'Running'",
    to: "const closing = runs === null || p.phase === 'Closing'",
    killedBy: [
      ['src/runtime.beside.test.ts', 'a step that waits for the connection of a closing leaves what it stores to the next process, which starts it'],
    ],
  },
  {
    name: 'a closing waits for no finalizer of an operation',
    file: runtime,
    from: 'yield* Scope.close(work, exit)',
    to: 'yield* Effect.forkDetach(Scope.close(work, exit))',
    killedBy: [
      ['src/runtime.stop.test.ts', 'the closing waits for the finalizer of an operation that it interrupts'],
    ],
  },
  {
    name: 'a closing within a transaction of the client waits for its fibers',
    file: runtime,
    from: 'if (Option.isSome(yield* Effect.serviceOption(sql.transactionService))) {',
    to: 'if (Option.isSome(Option.none())) {',
    killedBy: [
      ['src/runtime.beside.test.ts', 'a scope closed within a transaction of the client closes, though a run reads the database as it is interrupted'],
      ['src/runtime.launch.test.ts', 'a scope closed within a transaction of the client stops as in a crash, and says so in the log'],
    ],
  },
  {
    name: 'a process that a newer launch stopped forks a fiber',
    file: runtime,
    from: 'Process.isStopped(p) ? null : fork(effect)',
    to: 'fork(effect)',
    killedBy: [
      ['src/runtime.fibers.test.ts', 'a deploy that a newer launch refuses leaves no fiber asleep'],
    ],
  },
  // A planned stop.
  {
    name: 'a planned stop waits for no operation',
    file: runtime,
    from: "        if (drain > 0) yield* Effect.timeoutOption(Process.drained(p), `${drain} millis`)\n",
    to: '',
    killedBy: [
      ['src/runtime.launch.test.ts', 'the closing of a runtime with a drain waits for the at-most-once operation under way, fires no timer and serves a call meanwhile'],
      ['src/runtime.launch.test.ts', 'a drain waits where an interrupted fiber closes the scope'],
    ],
  },
  {
    name: 'a planned stop waits past its time',
    file: runtime,
    from: 'yield* Effect.timeoutOption(Process.drained(p), `${drain} millis`)',
    to: 'yield* Process.drained(p)',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a drain ends at its time, and an at-most-once operation still under way then stops as in a crash'],
      ['src/runtime.beside.test.ts', 'a drain ends at its time, though a step under way still holds its entity'],
    ],
  },
  {
    name: 'a planned stop waits for an operation that may run again',
    file: process,
    from: "({ delivery }: Held) => delivery === 'AtMostOnce'",
    to: '() => true',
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
  // The owner of a step, its host and the rounds.
  {
    name: 'two steps of an entity overlap in a process',
    file: process,
    from: `      entity.owner.withPermit(Effect.andThen(
`,
    to: `      ((all: Effect.Effect<A>) => all)(Effect.andThen(
`,
    killedBy: [
      ['src/runtime.test.ts', 'a resumption begun while the process still holds a dead operation waits, and starts the operation again, once'],
      ['src/runtime.talk.test.ts', 'a resumption begun before the hold is given Suspended waits for that step, and the hold is then answered'],
    ],
  },
  {
    name: "a call that waits for the step before it is not its caller's to give up",
    file: process,
    from: `      entity.owner.withPermit(Effect.andThen(
`,
    to: `      ((all: Effect.Effect<A>) => Effect.uninterruptible(entity.owner.withPermit(all)))(Effect.andThen(
`,
    killedBy: [
      ['src/runtime.test.ts', 'a send given up while it waits for the step before it ends at once, and its message is never applied'],
    ],
  },
  {
    name: 'a process that stopped acts on a commit',
    file: process,
    from: '      if (isStopped(p)) return Effect.void\n',
    to: '',
    killedBy: [
      ['src/runtime.stop.test.ts', 'a process that stopped acts on no commit that answers late'],
    ],
  },
  {
    name: 'the hand performs a job on the stack of the step',
    file: runtime,
    from: 'perform: (job) => void Queue.offerUnsafe(jobs, job)',
    to: 'perform: (job) => performed(job)',
    killedBy: [
      ['src/runtime.fibers.test.ts', 'a chain of entities that each create the next goes on to its end'],
    ],
  },
  {
    name: 'a fact that changes tells no one',
    file: process,
    from: '    return tell(p.changed).pipe(',
    to: '    return Effect.void.pipe(',
    killedBy: [
      ['src/runtime.interruption.test.ts', 'settled ends where a step drops a droppable run at any turn after the step that starts it'],
      ['src/runtime.test.ts', 'settled waits for an operation that runs, and ends once the operation has ended'],
    ],
  },
  {
    name: 'an act that opens no fact tells the waits of the process',
    file: process,
    from: 'const { changes, phase, deployments: { size } } = p',
    to: 'const { changes, phase, deployments: { size } } = { ...p, changes: (p as Open<Process>).changes++ }',
    killedBy: [
      ['src/runtime.settled.test.ts', 'settled ends though a caller’s step that starts nothing commits beside each of its looks'],
    ],
  },
  {
    name: 'a send waits past the closing of the scope',
    file: process,
    from: 'Option.fromNullishOr)), () => Effect.interrupt,',
    to: 'Option.fromNullishOr)), () => Effect.never,',
    killedBy: [
      ['src/runtime.launch.test.ts', 'the closing of the scope ends over an operation that acquires by a send to a program not deployed'],
    ],
  },
  {
    name: 'a wait gives its caller the refusal of a step by the stop of the process',
    file: process,
    from: 'Effect.catchCause(raced, (cause) => unlessStopped(Effect.failCause(cause)))',
    to: 'raced',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'on SQLite settled and a reading that wait for the connection of a transaction left open end as the runtime closes'],
    ],
  },
  {
    name: 'a check that waits in a region no interruption reaches outlives the stop of the process',
    file: process,
    from: 'Effect.raceFirst(check, Effect.andThen(stop, Effect.interrupt))',
    to: 'check',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'on SQLite a closing beside a transaction left open ends, though an operation sends in a region that no interruption reaches'],
      ['src/runtime.launch.test.ts', 'a send that waits for another step as the runtime closes ends, and gives its runner no defect'],
    ],
  },
  {
    name: 'a round tells no one that it ended',
    file: process,
    from: "    yield* tell(p.changed)\n    return { ...pass",
    to: '    return { ...pass',
    killedBy: [
      ['src/runtime.settled.test.ts', 'settled ends where a caller’s step moves the due timer to a later time before the waker fires it'],
    ],
  },
  {
    name: 'a round fires one entity until nothing of it is due',
    file: process,
    from: `      const timer = yield* guarded(p, d, id, tried(p, d, id))
`,
    to: `      let timer: Machine.Due | undefined
      let next: Machine.Due | undefined
      while ((next = yield* guarded(p, d, id, tried(p, d, id))) !== undefined) {
        timer = next
        yield* change(p, (open) => owe(open(d), id, now, { rings: true }))
      }
`,
    killedBy: [
      ['src/runtime.fibers.test.ts', 'a timer of one entity that catches up on a day holds back no timer of another'],
    ],
  },
  {
    name: 'each round begins at the first entity by id',
    file: process,
    from: "    d.cursor = due.after\n",
    to: '',
    killedBy: [
      ['src/runtime.fibers.test.ts', 'more entities that catch up than a page of the due timers hold back no other timer'],
    ],
  },
  {
    name: 'a round that left a page waits for the retry',
    file: runtime,
    from: 'done.more || done.fired > 0)',
    to: 'done.more)',
    killedBy: [
      ['src/runtime.test.ts', 'a page full of entities with two timers due has both fired, though the page after it is empty'],
    ],
  },
  {
    name: 'the waker takes its mark after its round',
    file: runtime,
    from: 'Effect.race(Process.moved(taken), slept)',
    to: 'Effect.race(Effect.flatMap(Process.mark(d.poked), Process.moved), slept)',
    killedBy: [
      ['src/runtime.test.ts', 'fires a timer that a step arms while the waker reads what is due'],
    ],
  },
  {
    name: 'the waker sleeps until a timer however far',
    file: runtime,
    from: 'Effect.sleep(Math.min(wait, longest))',
    to: 'Effect.sleep(wait)',
    killedBy: [
      ['src/runtime.fibers.test.ts', 'the waker reads the clock again within an hour, however far the next timer is'],
    ],
  },
  {
    name: 'a deploy whose restart died is served',
    file: process,
    from: "      for (const [id, died] of d.passed) if (d.restarts.has(id)) return Effect.failCause(died)\n",
    to: '',
    killedBy: [
      ['src/runtime.versions.test.ts', 'a deploy that restarts an entity of a version the program does not have dies'],
    ],
  },
  {
    name: 'a process replaced passes the entities of its steps over',
    file: process,
    from: '!Cause.hasInterrupts(cause) && !isStopped(p)',
    to: '!Cause.hasInterrupts(cause)',
    killedBy: [
      ['src/runtime.launch.test.ts', 'a deploy of an older process that must restart an entity dies, since a newer launch holds the database'],
    ],
  },
  {
    name: 'pages whose fires fail are read again at once',
    file: process,
    from: "more: due.after !== '' || left }",
    to: "more: due.after !== '' || left || pass.ready > 0 }",
    killedBy: [
      ['src/runtime.test.ts', 'more entities than a page whose fires fail in the database are tried again at the retry, and not at once'],
    ],
  },
  {
    name: 'the restarts are all taken before a timer fires',
    file: process,
    from: 'owing(p, d, share, ',
    to: 'owing(p, d, Infinity, ',
    killedBy: [
      ['src/runtime.test.ts', 'a timer due at a deploy fires while the deploy still restarts other entities'],
    ],
  },
  {
    name: 'a step owed that failed in the database is taken at each round',
    file: process,
    from: 'd.owed.has(id) && owe(open(d), id, from, taken)',
    to: 'owe(open(d), id, atOnce, taken)',
    killedBy: [
      ['src/runtime.test.ts', 'a timer due before the retry fires at its time while a step owed fails in the database'],
    ],
  },
  {
    name: 'a timer whose fire failed fires at the next round, however soon',
    file: process,
    from: `      if (isLater(p, d, id, now)) continue
      // Owed`,
    to: '      // Owed',
    killedBy: [
      ['src/runtime.life.test.ts', 'a fire that fails in the database is tried again after the retry, though another entity catches up'],
    ],
  },
  {
    name: 'a signal joins the transaction of TxRefs of the caller',
    file: process,
    from: 'Context.omit(Effect.Transaction)(held)',
    to: 'held',
    killedBy: [
      ['src/runtime.waits.test.ts', 'a timer armed by a send in a transaction of TxRefs that runs again rings'],
      ['src/runtime.waits.test.ts', 'a reading that waits in a transaction of TxRefs ends at the step of its entity'],
    ],
  },
  {
    name: 'a call waits within a transaction of the client',
    file: process,
    from: 'return outside(p.sql, awaiting([p.stopped, ...signals], unlessStopped(checked), wait))',
    to: 'return awaiting([p.stopped, ...signals], unlessStopped(checked), wait)',
    killedBy: [
      ['src/runtime.settled.test.ts', 'settled within a transaction of the client is refused, as every call that waits'],
    ],
  },
  {
    name: 'an at-most-once operation the process never started is given unknown after a commit given as failed',
    file: machine,
    from: 'return activated(program, machine, runs === null)',
    to: 'return activated(program, machine, true)',
    killedBy: [
      ['src/machine.test.ts', 'the machine > a process that does not run an operation the entity holds starts it, and keeps those it runs'],
      ['src/machine.histories.test.ts', 'a history on the machine keeps the promises of the design'],
    ],
  },
  {
    name: 'a share of the steps owed leaves the rest to the retry',
    file: process,
    from: 'if (taken === most) return true',
    to: 'if (taken === most) return false',
    killedBy: [
      ['src/runtime.test.ts', 'a timer due at a deploy fires while the deploy still restarts other entities'],
    ],
  },
  {
    name: 'a runner that throws ends the hand',
    file: process,
    from: '  const run = Effect.flatMap(Telemetry.current, (span) => {\n    held.span = span\n    return !holds(p, entity, held)',
    to: '  const run = ((begin: () => Effect.Effect<any, never, any>) => begin())(() => {\n    return !holds(p, entity, held)',
    killedBy: [
      ['src/runtime.fibers.test.ts', 'a runner that throws, and gives no effect, suspends its entity, and the operations of others run on'],
    ],
  },
  {
    name: 'a run whose own call drops it before its first yield runs on',
    file: runtime,
    from: "      if (!Process.holds(p, entity, job.run)) job.run.fiber?.interruptUnsafe()\n",
    to: '',
    killedBy: [
      ['src/runtime.test.ts', 'a droppable operation whose own call drops it is interrupted'],
    ],
  },
  {
    name: 'settled waits in a process replaced',
    file: process,
    from: "    () => Effect.void,\n",
    to: "    (phase) => phase === 'Replaced' ? Effect.never : Effect.void,\n",
    killedBy: [
      ['src/runtime.launch.test.ts', 'settled ends in a process that a newer launch replaced while it owed a step'],
    ],
  },
  // The transaction that `runtime.transaction` opens. One killed by a test on a pool needs a server.
  {
    name: 'the end of the body waits for no call',
    file: door,
    from: 'Effect.andThen(door.turn.withPermit(shut), whole)',
    to: 'Effect.andThen(shut, whole)',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a call of a fiber that outlives the body, and that dies as it reads its entity, fails the transaction'],
    ],
  },
  {
    name: "the client's savepoint passes for the transaction",
    file: door,
    from: 'doors.get(open.value) ??',
    to: 'doors.get(open.value) ?? ({ open: true, turn: Semaphore.makeUnsafe(1), cut: Deferred.makeUnsafe(), undone: null, joined: { entities: new Map(), ended: Deferred.makeUnsafe() } } as any) ??',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a call within a transaction or a savepoint that the client opened is refused, and stores nothing'],
    ],
  },
  {
    name: 'a call takes no turn',
    file: door,
    from: `  door.turn.withPermit(Effect.suspend(() =>
    door.open`,
    to: `  Effect.scoped(Effect.suspend(() =>
    door.open`,
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a reading within a transaction waits for the call that another fiber of the body makes, and reads what it wrote'],
    ],
  },
  {
    name: 'a call passes a door that is shut',
    file: door,
    from: `    door.open
      ? Effect`,
    to: `    true
      ? Effect`,
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a call that a fiber makes once its transaction has ended is refused before its first statement'],
    ],
  },
  {
    name: 'a failed body gives no call up',
    file: door,
    from: `          Effect.andThen(Deferred.die(door.cut, new Error('the transaction that the call ran within has failed'))),
`,
    to: '',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a transaction that its caller times out ends in time, though a call of a fiber it left waits for a lock'],
    ],
  },
  {
    name: 'a failed body does not wait for the call it gave up',
    file: door,
    from: `          Effect.andThen(door.turn.withPermit(Effect.void)),
`,
    to: '',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a call of a fiber that outlives a transaction whose body failed stores nothing, on sqlite'],
    ],
  },
  {
    name: 'the end reads no launch',
    file: process,
    from: 'Effect.tap(Effect.ensuring(body, owed), () => sealed(p.sql, p.launch))',
    to: 'Effect.ensuring(body, owed)',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a transaction of a process that a newer launch replaced fails, with no call too, and stores no row'],
    ],
  },
  {
    name: 'the entities are owed nothing as the door shuts',
    file: process,
    from: 'Effect.ensuring(body, owed), ()',
    to: 'body, ()',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'the work a joined call starts begins after the commit, once, and never where the transaction rolls back'],
    ],
  },
  {
    name: 'no fiber takes the steps after',
    file: runtime,
    from: 'return void forks.get(job.d)?.(Process.visiting(p, job.d, job.ids))',
    to: 'return',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a timer of an entity fires, and its work starts, while transactions that all commit hold it one after the other'],
    ],
  },
  {
    name: 'a round waits for the lock',
    file: process,
    from: "(tx) => Effect.succeed(tx.rang), 'tries')",
    to: '(tx) => Effect.succeed(tx.rang))',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'the waker asks the database for no entity that a transaction of its process holds'],
    ],
  },
  {
    name: 'a round waits for the owner',
    file: process,
    from: 'entity.owner.withPermitsIfAvailable(1)(Effect.suspend(() => {',
    to: '((step: Effect.Effect<any>) => Effect.asSome(entity.owner.withPermit(step)))(Effect.suspend(() => {',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'an entity that another process holds holds back no timer of another entity, nor does a caller that waits for it'],
    ],
  },
  {
    name: 'a step pays whatever is owed as it acts',
    file: process,
    from: 'const pays = met !== undefined && d.owed.get(id) === met',
    to: 'const pays = d.owed.has(id)',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a step that acts late takes no step that a transaction after it is owed'],
    ],
  },
  {
    name: 'a step that pays tells no waker',
    file: process,
    from: "if (pays && how !== 'tries') told.add(d.poked)",
    to: '',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a timer of a transaction that commits after its commit was given as failed is fired in time'],
    ],
  },
  {
    name: 'a step that lets go tells no waker',
    file: process,
    from: `Effect.suspend(() => d.owed.has(id) ? tell(d.poked) : Effect.void),
    ))`,
    to: `Effect.void,
    ))`,
    killedBy: [
      ['src/runtime.test.ts', 'a droppable operation dropped by a step whose commit was given as failed stops with no other step'],
    ],
  },
  {
    name: 'a step fires no timer that a round left',
    file: process,
    from: 'const rings = met?.rings === true',
    to: "const rings = how === 'tries' && met?.rings === true",
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a timer of an entity fires, and its work starts, while transactions that all commit hold it one after the other'],
    ],
  },
  {
    name: 'a joined call shares the lock of the launch',
    file: tables,
    from: 'sql`pg_advisory_xact_lock${lock}, current_setting',
    to: 'sql`pg_advisory_xact_lock${lock}, ${share}, current_setting',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a launch waits for no open transaction beside nothing, whose commit then fails'],
    ],
  },
  {
    name: 'a joined call takes any level',
    file: tables,
    from: "row.level !== 'read committed'",
    to: 'false',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'on PostgreSQL a call joins no transaction that its caller set at another level than READ COMMITTED'],
    ],
  },
  {
    name: 'a body begins as the runtime does',
    file: process,
    from: 'Effect.provideService(effect, SqlClient.BeginTransaction, undefined)',
    to: 'effect',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a transaction that a body opens on another client begins as its caller says'],
    ],
  },
  {
    name: 'a transaction drops the statement that its caller asks to begin by',
    file: process,
    from: 'if (asked !== undefined) {',
    to: 'if (false) {',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a transaction that its caller asks to begin otherwise dies, and runs nothing'],
    ],
  },
  {
    name: 'a joined call may give unknown',
    file: machine,
    from: 'activated(program, heldBy(stored, [], true), false)',
    to: 'activated(program, heldBy(stored, [], true), true)',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a joined call beside a step not acted on gives no unknown to the operation that the step started'],
    ],
  },
  {
    name: 'a joined call starts what it stores',
    file: process,
    from: 'const closing = runs === null || ',
    to: 'const closing = ',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'an operation that a joined creation holds starts once, and is given no unknown'],
    ],
  },
  {
    name: 'a transaction within passes no outer door',
    file: process,
    from: 'return yield* passing(outer, Effect.suspend(() => {',
    to: 'return yield* ((_: any, within: Effect.Effect<any, any, any>) => within)(outer, Effect.suspend(() => {',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a transaction within another, of a fiber that outlives the outer one, is stored whole or not at all, on sqlite'],
    ],
  },
  {
    name: 'a rehearsal hears a call that a transaction within undid',
    file: process,
    from: 'void (joined.gave.length = before)',
    to: 'void before',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a suspension that a transaction within undid is told by no act'],
    ],
  },
  {
    name: 'a transaction within given up as it is kept forgets its calls',
    file: process,
    from: 'return opened(Effect.onError(body, () => Effect.sync(() => void (joined.gave.length = before))))',
    to: 'return Effect.onError(opened(body), () => Effect.sync(() => void (joined.gave.length = before)))',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a suspension is told where the transaction within that made it is given up as it is kept'],
    ],
  },
  {
    name: 'a transaction that does not commit has no end',
    file: process,
    from: '() => left(false))',
    to: '() => Effect.void)',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'settled ends after a transaction that rolled back, with no time passed'],
    ],
  },
  {
    name: 'a rehearsal hears a call of a transaction that rolled back',
    file: process,
    from: 'committed && !isStopped(p) ? joined.gave : []',
    to: '!isStopped(p) ? joined.gave : []',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a suspension that a transaction undid is told by no act'],
    ],
  },
  {
    name: 'a transaction that commits once the process has stopped tells its host what its calls gave',
    file: process,
    from: 'committed && !isStopped(p) ? joined.gave : []',
    to: 'committed ? joined.gave : []',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'no process counts or logs the suspension of a transaction that commits once the process has stopped'],
    ],
  },
  {
    name: 'the end of a transaction comes after the callbacks of its body',
    file: process,
    from: `Effect.andThen(
      p.sql.afterCommit(left(true)),
      Effect.tap(Effect.ensuring(body, owed), () => sealed(p.sql, p.launch)),
    )`,
    to: `Effect.tap(Effect.ensuring(body, owed), () =>
      Effect.andThen(sealed(p.sql, p.launch), p.sql.afterCommit(left(true))))`,
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a send that a body leaves to run after the commit, by the client’s afterCommit, ends'],
      ['src/runtime.transaction.test.ts', 'a reading of the work’s end that a body leaves to run after the commit, by the client’s afterCommit, ends'],
    ],
  },
  {
    name: 'the end of a transaction tells no waker',
    file: process,
    from: `        told.add(d.poked)
      }
      Deferred`,
    to: `      }
      Deferred`,
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'an operation that a transaction stored starts, though another transaction holds another entity of the first'],
      ['src/runtime.transaction.pool.test.ts', 'a timer that a transaction armed fires, though another transaction holds another entity of the first'],
    ],
  },
  {
    name: 'the end of a transaction tells no reading',
    file: process,
    from: 'if (published && waited !== undefined) told.add(waited.published)',
    to: '',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a reading ends once a transaction has committed, though another transaction holds its entity since'],
    ],
  },
  {
    name: 'a rehearsal takes no step after a transaction',
    file: rehearse,
    from: 'Effect.andThen(left, back)',
    to: 'back',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a scenario commits a row with an entity, and runs the work it started'],
    ],
  },
  {
    name: 'what a host does at the end of a transaction is done twice',
    file: process,
    from: `      if (Deferred.isDoneUnsafe(joined.ended)) return Effect.void
`,
    to: '',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'what a host does at the end of a transaction is done once, before the callbacks of the body, however it ended'],
    ],
  },
  {
    name: 'a transaction of a rehearsal holds its turn until its callbacks have run',
    file: rehearse,
    from: 'Effect.andThen(left, back)',
    to: 'left',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a call that a body leaves to run after the commit, by the client’s afterCommit, is an act of its own'],
    ],
  },
  {
    name: 'a transaction of a rehearsal gives its turn back before the steps after it',
    file: rehearse,
    from: 'Effect.andThen(left, back)',
    to: 'Effect.andThen(back, left)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a transaction gives its turn to the next act once the steps after it are taken'],
    ],
  },
  {
    name: 'a transaction of a rehearsal is cut between its turn and what gives it back',
    file: rehearse,
    from: 'restore(Scope.provide(lock.takeScoped(1), held))',
    to: 'Effect.andThen(restore(lock.take(1)), Scope.addFinalizer(held, Effect.asVoid(lock.release(1))))',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a transaction given up as it is given the turn keeps it from no other act'],
    ],
  },
  {
    name: 'a transaction of a rehearsal that is over is cut',
    file: rehearse,
    from: 'over() ? Effect.never : Effect.succeedNone',
    to: 'Effect.succeedNone',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a transaction that gave its turn back gives its value, though its callback restarts the world'],
    ],
  },
  {
    name: 'an act that ends the process of a rehearsal undoes no transaction',
    file: rehearse,
    from: 'Effect.andThen(Deferred.succeed(asked, undefined), Effect.andThen(begins, turn(by, ends)))',
    to: 'Effect.andThen(begins, turn(by, ends))',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a restart undoes a transaction left open, and so does the end of the scenario'],
      ['src/rehearse.transaction.test.ts', 'a scenario that fails beside a transaction left open ends, and tells what it failed with'],
    ],
  },
  {
    name: 'the transactions after a process of a rehearsal ended are undone too',
    file: rehearse,
    from: `      end = ending(Deferred.await(over))
`,
    to: '',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a restart undoes the transaction left open and the one that waits for it, and tells their callers'],
    ],
  },
  {
    name: 'a restart of a rehearsal waits for a transaction left open',
    file: rehearse,
    from: 'killing(restart())',
    to: 'act(restart())',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a restart undoes the transaction left open and the one that waits for it, and tells their callers'],
    ],
  },
  {
    name: 'a deploy of a rehearsal waits for a transaction left open',
    file: rehearse,
    from: 'return killing(deployed)',
    to: 'return deployed',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a deploy undoes the transaction left open and the one that waits for it, and tells their callers'],
    ],
  },
  {
    name: 'a run with a crash waits for a transaction left open',
    file: rehearse,
    from: 'crashes ? lastTurn(mine, ends, began) : turn(mine, ends)',
    to: 'turn(mine, ends)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a run with a crash undoes the transaction left open and the one that waits for it, and tells their callers'],
    ],
  },
  {
    name: 'the end of a scenario waits for a transaction left open',
    file: rehearse,
    from: 'lastTurn(mine, finish)',
    to: 'turn(mine, finish)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a restart undoes a transaction left open, and so does the end of the scenario'],
    ],
  },
  {
    name: 'the caller of a transaction that the end of a process undoes is told before that end',
    file: rehearse,
    from: 'Effect.andThen(Fiber.interrupt(fiber), Deferred.await(dying.over))',
    to: 'Fiber.interrupt(fiber)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a restart cuts a run that is in a transaction, and leaves its operation under way'],
      ['src/rehearse.transaction.test.ts', 'a deploy cuts a run that is in a transaction and handles its failure, and leaves its operation under way'],
      ['src/rehearse.transaction.test.ts', 'a crash of another run cuts a run that is in a transaction, and leaves its operation under way'],
      ['src/rehearse.transaction.test.ts', 'a run that a restart cuts in its transaction sends nothing from its finalizer'],
    ],
  },
  {
    name: 'a transaction of a rehearsal takes the turn of an end asked for before it',
    file: rehearse,
    from: 'Effect.andThen(dying.begins, effect)',
    to: 'effect',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a restart and the end of the scenario come, though another fiber asks for a transaction meanwhile'],
    ],
  },
  {
    name: 'an act that ends the process of a rehearsal does not wait for the one before it',
    file: rehearse,
    from: 'Effect.andThen(begins, turn(by, ends))',
    to: 'turn(by, ends)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'two acts end the process at once, though another fiber asks for a transaction that never ends'],
    ],
  },
  {
    name: 'a run with a crash whose process has ended undoes the transactions of the next',
    file: rehearse,
    from: 'if (of !== undefined && of !== process) ',
    to: 'if (false) ',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a run with a crash whose process a restart has ended undoes no transaction of the next process'],
    ],
  },
  {
    name: 'a run with a crash whose process has ended cannot be given up',
    file: rehearse,
    from: 'return restore(turn(by, ends))',
    to: 'return turn(by, ends)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a run with a crash whose process a restart has ended is given up as any act, while it waits for its turn'],
    ],
  },
  {
    name: 'an act that ends the process of a rehearsal is given up as it waits',
    file: rehearse,
    from: 'Effect.ensuring(ended, Deferred',
    to: 'Effect.ensuring(restore(ended), Deferred',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'an act that ends the process is carried out though its caller gives it up'],
    ],
  },
  {
    name: 'an act that fails to end the process of a rehearsal holds every later one',
    file: rehearse,
    from: 'Effect.ensuring(ended, Deferred.succeed(over, undefined))',
    to: 'Effect.tap(ended, () => Deferred.succeed(over, undefined))',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a restart that fails is told, and holds back no later act nor the end of the scenario'],
    ],
  },
  {
    name: 'an act of a rehearsal that is cut takes the suspensions of others with it',
    file: rehearse,
    from: 'if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) return left\n',
    to: '\n',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a transaction of the test that a deploy given up cuts in its transaction leaves the suspensions of the deploy to the next act'],
    ],
  },
  {
    name: 'a process of a rehearsal begins once the scenario has ended',
    file: rehearse,
    from: 'if (finished) return',
    to: 'if (false) return',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'no process begins once the scenario has ended, though a fiber asks for one as the end waits for its turn'],
    ],
  },
  {
    name: 'a deploy that a rehearsal refuses undoes the transactions',
    file: rehearse,
    from: `        checkProgram(program)
        return killing`,
    to: '        return killing',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a deploy that is refused undoes no transaction'],
    ],
  },
  {
    name: 'a fiber that a body leaves in a rehearsal ends with its transaction',
    file: rehearse,
    from: 'Effect.awaitAllChildren(Deferred.into(Effect.andThen(dying.begins, effect), ended))',
    to: 'Deferred.into(Effect.andThen(dying.begins, effect), ended)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a fiber that a body leaves goes on once the transaction has ended, as on the runtime'],
    ],
  },
  {
    name: 'a transaction of a rehearsal that ended is interrupted with what its body left',
    file: rehearse,
    from: 'Deferred.isDoneUnsafe(ended) ? Effect.void : Fiber.interrupt(fiber)',
    to: 'Fiber.interrupt(fiber)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a fiber that a body leaves goes on once the transaction has ended, as on the runtime'],
    ],
  },
  {
    name: 'a transaction of a rehearsal goes on once its caller gave it up',
    file: rehearse,
    from: 'Deferred.isDoneUnsafe(ended) ? Effect.void : Fiber.interrupt(fiber)',
    to: 'Effect.void',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a transaction that its caller gave up is undone before a finalizer of the caller acts'],
    ],
  },
  {
    name: 'a transaction of a rehearsal goes on as the end of its process is asked for',
    file: rehearse,
    from: 'Effect.andThen(Fiber.interrupt(fiber), Deferred.await(dying.over))',
    to: 'Deferred.await(dying.over)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a scenario goes on after its own transaction, which a restart of another fiber undid'],
      ['src/rehearse.transaction.test.ts', 'a restart undoes a transaction left open, and so does the end of the scenario'],
    ],
  },
  {
    name: 'a run leaves out what its runner was answered',
    file: rehearse,
    from: 'run !== null ? turns(run) :',
    to: `run !== null ? Effect.tap(turns(run), (answer) => Effect.sync(() => {
      fallen = fallen.filter((fall) => !(fall.by === run && says(answer, fall.entity)))
    })) :`,
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'a run whose runner is answered StillSuspended fails with that suspension'],
    ],
  },
  {
    name: 'a runner is told what its own act suspended',
    file: rehearse,
    from: '(run) => run !== null ? turns(run) : Effect.uninterruptibleMask((restore) => {',
    to: '() => Effect.uninterruptibleMask((restore) => {',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'an operation whose runner suspends another entity by a call of a handle completes, and its run alone tells of it'],
      ['src/rehearse.transaction.test.ts', 'an operation whose runner suspends another entity by a transaction completes, and its run alone tells of it'],
      ['src/rehearse.transaction.test.ts', 'an operation whose runner reads by a handle is told nothing of what a deploy given up suspended'],
    ],
  },
  {
    name: 'an act within a transaction is allowed',
    file: rehearse,
    from: '    outside(sql, telling((mine) => turn(mine, effect), ({ over }) => over, says))',
    to: '    telling((mine) => turn(mine, effect), ({ over }) => over, says)',
    killedBy: [
      ['src/rehearse.transaction.test.ts', 'an act that joins no transaction is refused within one, and changes nothing'],
    ],
  },
  {
    name: 'a step after a transaction does not look if it is still owed',
    file: process,
    from: '      d.owed.has(id)\n        ? Telemetry.spanned(',
    to: '      true\n        ? Telemetry.spanned(',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a step that met what a transaction left does all of it, and none follows it'],
    ],
  },
  {
    name: 'a transaction opens in a process that has stopped',
    file: process,
    from: "if (isStopped(p)) return yield* answering(refused(p, 'opens no transaction'))",
    to: '',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a process that a newer launch replaced refuses a call that steps and a transaction before any statement, and leaves no job'],
      ['src/runtime.transaction.test.ts', 'a transaction, and a call within one, are refused once the scope has closed'],
    ],
  },
  {
    name: 'a call joins in a process that has stopped',
    file: process,
    from: `      if (isStopped(p)) return refused(p, 'steps no entity')
      entities.set`,
    to: '      entities.set',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a transaction, and a call within one, are refused once the scope has closed'],
    ],
  },
  {
    name: 'a call undone leaves the transaction to its body',
    file: door,
    from: `door.undone === null
        ? Effect.void`,
    to: `true
        ? Effect.void`,
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a transaction of which a call was given up fails, though its body went on, and stores no row'],
    ],
  },
  {
    name: 'a call that dies as it reads its entity undoes nothing',
    file: door,
    from: 'door.undone ??= cause as Cause.Cause<never>',
    to: 'if (Cause.hasInterruptsOnly(cause)) door.undone ??= cause as Cause.Cause<never>',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a call that dies as it reads its entity fails the transaction, though its body handled the death'],
    ],
  },
  {
    name: 'a call given up is an interruption of the body',
    file: door,
    from: 'Cause.hasInterruptsOnly(door.undone)',
    to: 'false',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a transaction of which a call was given up fails, though its body went on, and stores no row'],
    ],
  },
  {
    name: 'a reading takes no turn',
    file: door,
    from: 'passing(door, undoing(door, reading))',
    to: 'undoing(door, reading)',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a reading within a transaction waits for the call that another fiber of the body makes, and reads what it wrote'],
    ],
  },
  {
    name: 'a reading undone leaves the transaction to its body',
    file: door,
    from: 'passing(door, undoing(door, reading))',
    to: 'passing(door, reading)',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a transaction of which a reading was given up fails, as one of which a call was, and stores no row'],
      ['src/runtime.transaction.test.ts', 'a reading that dies on a row that no migration reads fails its transaction, though the body handled the death'],
    ],
  },
  {
    name: 'a reading of several statements takes no turn',
    file: held,
    from: 'inTurn(sql, Effect.flatMap(',
    to: '((_: any, read: any) => read)(sql, Effect.flatMap(',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a transaction of which a reading was given up fails, as one of which a call was, and stores no row'],
      ['src/runtime.transaction.test.ts', 'a reading that dies on a row that no migration reads fails its transaction, though the body handled the death'],
    ],
  },
  {
    name: 'a reading opens a savepoint within a transaction',
    file: held,
    from: "Option.isSome(open) ? effect : transaction(sql, effect, 'snapshot')",
    to: "transaction(sql, effect, 'snapshot')",
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a reading that dies in a transaction that the client opened undoes no row that another fiber wrote there'],
      ['src/runtime.transaction.test.ts', 'a reading that is given up in a transaction that the client opened undoes no row that another fiber wrote there'],
      ['src/runtime.transaction.test.ts', 'a reading that dies in a savepoint of the client within a transaction undoes no row that another fiber wrote there'],
      ['src/runtime.transaction.test.ts', 'a reading that is given up in a savepoint of the client within a transaction undoes no row that another fiber wrote there'],
      ['src/runtime.transaction.test.ts', 'a query that dies on a row that no migration reads undoes nothing in a transaction that the client opened'],
      ['src/runtime.transaction.pool.test.ts', 'a transaction of the client in which a reading was given up as the server ran it, with a row after it, stores no row and says so'],
    ],
  },
  {
    name: 'a read takes no turn',
    file: projections,
    from: 'inTurn(sql, Effect.gen(',
    to: '((_: any, read: any) => read)(sql, Effect.gen(',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a reading within a transaction waits for the call that another fiber of the body makes, and reads what it wrote'],
    ],
  },
  {
    name: 'an entity that no migration reads fails the transaction that check reads it in',
    file: entities,
    from: `    }).pipe(
      Effect.map((found): Examined<T> | null => found === null ? null : { _tag: 'Read', stored: found.stored }),
      Effect.catchDefect((defect) =>
        defect instanceof Unread ? Effect.succeed({ _tag: 'Unread', cause: defect.reason } as const) : Effect.die(defect)
      ),
    ))`,
    to: `    })).pipe(
      Effect.map((found): Examined<T> | null => found === null ? null : { _tag: 'Read', stored: found.stored }),
      Effect.catchDefect((defect) =>
        defect instanceof Unread ? Effect.succeed({ _tag: 'Unread', cause: defect.reason } as const) : Effect.die(defect)
      ),
    )`,
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a check that finds an entity that no migration reads tells of it within a transaction, which commits'],
    ],
  },
  {
    name: 'the process runs on a client that renames',
    file: process,
    from: 'sql: given.sql.withoutTransforms(),',
    to: '',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a transaction commits on a client that renames the columns of its results'],
    ],
  },
  {
    name: 'a call joins a transaction of another runtime',
    file: process,
    from: 'door === null || door.joined.by === p ? door',
    to: 'true ? door',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a call within a transaction of another runtime on the client is refused, and its entity goes on firing its timers'],
    ],
  },
  {
    name: 'the end takes any level',
    file: tables,
    from: "if (row!.level !== 'read committed') {",
    to: 'if (false) {',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'on PostgreSQL a transaction that its caller set at another level than READ COMMITTED dies as it ends, though it makes no call'],
      ['src/runtime.transaction.pool.test.ts', 'a transaction that its caller set at REPEATABLE READ, and that a newer launch replaced, stores no row'],
    ],
  },
  {
    name: 'the end is no savepoint',
    file: tables,
    from: `  sql.withTransaction(Effect.gen(function*() {
    if (dialectOf(sql) === 'pg') {
      const [row]`,
    to: `  ((end: Effect.Effect<void, any>) => end)(Effect.gen(function*() {
    if (dialectOf(sql) === 'pg') {
      const [row]`,
    killedBy: [
      ['src/runtime.transaction.test.ts', 'the end of a transaction waits for a savepoint that a fiber of its body has open, and its caller may give the wait up'],
      ['src/runtime.transaction.pool.test.ts', 'a launch waits for a transaction that is about to commit, though a fiber that its body left rolls back a savepoint'],
    ],
  },
  {
    name: 'a defect of a creation undoes its step',
    file: process,
    from: `if (started._tag === 'Defect') return started
`,
    to: `if (started._tag === 'Defect') return yield* Effect.die(started.cause)
`,
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a row that a body writes beside a call whose program dies is stored with the transaction'],
    ],
  },
  {
    name: 'a step waits for a transaction in the database',
    file: process,
    from: '[...joinedOf(p, d, id)], Deferred.await',
    to: '[] as Array<Deferred.Deferred<void>>, Deferred.await',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'callers that wait for as many held entities as the pool has connections hold back no other entity'],
    ],
  },
  {
    name: 'a page of a reindex waits for the entities it takes',
    file: tables,
    from: "SELECT id, pg_try_advisory_xact_lock${entityLock(sql, sql.literal('name'), sql.literal('id'))} AS free",
    to: "SELECT id, pg_advisory_xact_lock${entityLock(sql, sql.literal('name'), sql.literal('id'))} IS NOT NULL AS free",
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a transaction and a reindex that take two entities in another order both end, and neither fails'],
      ['src/runtime.transaction.pool.test.ts', 'a transaction left open beside a reindex holds back no timer of an entity that neither holds'],
    ],
  },
  {
    name: 'a page of a reindex locks no entity',
    file: tables,
    from: "dialectOf(sql) === 'sqlite' || ids.length === 0 ? Effect.succeed(ids)",
    to: 'true ? Effect.succeed(ids)',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a reindex writes an entity that another process holds once it is let go, from the state that the other stored'],
    ],
  },
  {
    name: 'a page of a reindex reads its entities before it takes them',
    file: projections,
    from: `      const taken = yield* taking(sql, name, ids)
      // Read by a statement of its own, which reads what the last holder of each lock committed.
      const page = taken.length === 0 ? [] : yield*`,
    to: `      const early = yield* rows('effecttea_entities', Rows.state)(sql\`
        SELECT id, state, version FROM effecttea_entities WHERE name = \${name} AND \${sql.in('id', ids)} ORDER BY id\`)
      const taken = yield* taking(sql, name, ids)
      const page = true ? early.filter(({ id }) => taken.includes(id)) : yield*`,
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a reindex writes a row from the state that a step left before the page took the entity'],
    ],
  },
  {
    name: 'a reindex forgets the entities that another transaction held',
    file: process,
    from: 'for (const id of yield* taken(ids, null)) passed.push(id)',
    to: 'yield* taken(ids, null)',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a reindex writes an entity that another process holds once it is let go, from the state that the other stored'],
      ['src/runtime.transaction.pool.test.ts', 'a transaction and a reindex that take two entities in another order both end, and neither fails'],
    ],
  },
  {
    name: 'a reindex only tries again an entity that was held',
    file: process,
    from: 'taken([id], id)',
    to: 'taken([id], null)',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a reindex writes an entity that another process holds once it is let go, from the state that the other stored'],
    ],
  },
  {
    name: 'a reindex waits for a transaction in the database',
    file: process,
    from: 'Effect.andThen(freed(p, d, id), taken([id], id))',
    to: 'taken([id], id)',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'as many reindexes as the pool has connections, which wait for a transaction, hold back no caller'],
    ],
  },
  {
    name: 'a page of no entity passes no gate',
    file: process,
    from: 'for (const id of yield* taken(ids, null)) passed',
    to: 'if (ids.length > 0) for (const id of yield* taken(ids, null)) passed',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a reindex of a program with no entity passes the gate, as one with entities does'],
    ],
  },
  {
    name: 'a reindex within a transaction reads a page before it is refused',
    file: process,
    from: `  outside(p.sql, Effect.gen(function*() {
    let written = 0`,
    to: `  ((_: unknown, whole: any) => whole)(p.sql, Effect.gen(function*() {
    let written = 0`,
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a call that waits, and a call of an operator, are refused within a transaction'],
    ],
  },
  {
    name: 'a round asks for an entity of a transaction of its own',
    file: process,
    from: 'joinedOf(p, d, id).size > 0 ? Effect.undefined : ',
    to: '',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'the waker asks the database for no entity that a transaction of its process holds'],
    ],
  },
  {
    name: "the wait for a transaction is not its caller's to give up",
    file: process,
    from: `      entity.owner.withPermit(Effect.andThen(
`,
    to: `      entity.owner.withPermit(((a: any, b: any) => Effect.uninterruptible(Effect.andThen(a, b)))(
`,
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'callers that wait for as many held entities as the pool has connections hold back no other entity'],
    ],
  },
  {
    name: 'a process that closes fires a timer',
    file: process,
    from: "met?.rings === true && p.phase === 'Running'",
    to: 'met?.rings === true',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a timer that a transaction held back is left to the next process where the runtime closes meanwhile'],
    ],
  },
  {
    name: 'an ended transaction still holds its entities',
    file: process,
    from: 'open?.delete(joined.ended) === true && open.size === 0',
    to: 'open === null',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a timer a joined call arms fires in time, and a reading that waits is answered'],
    ],
  },
  {
    name: 'the entity of a transaction is let go before it ends',
    file: process,
    from: `      p.joined.set(address, (p.joined.get(address) ?? new Set()).add(ended))
`,
    to: '',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'the waker asks the database for no entity that a transaction of its process holds'],
    ],
  },
  {
    name: 'a round counts an entity that it found held',
    file: process,
    from: 'if (d.owed.get(id) !== owed) taken++',
    to: 'taken++',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'the waker sleeps while a transaction holds many entities whose timers are due'],
    ],
  },
  {
    name: 'a step that failed is owed again though another has taken it',
    file: process,
    from: 'd.owed.has(id) && owe(open(d), id, from, taken)',
    to: 'owe(open(d), id, from, taken)',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'settled ends where the waker has taken the step that the fiber after a transaction was to try again'],
    ],
  },
  {
    name: 'the end of a transaction shares no lock of the launch',
    file: tables,
    from: 'SELECT pg_try_advisory_xact_lock_shared(${sql.literal(launchLock)}) AS free, current_setting',
    to: 'SELECT true AS free, current_setting',
    killedBy: [
      ['src/runtime.transaction.pool.test.ts', 'a launch waits for a transaction that is about to commit, and reads what it stored'],
    ],
  },
  {
    name: 'a joined call reads no launch',
    file: tables,
    from: '    if (launch !== null) yield* newestIs(sql, launch)\n    return yield* effect',
    to: '    if (launch !== null && how !== \'joins\') yield* newestIs(sql, launch)\n    return yield* effect',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a call within a transaction of a replaced process is unavailable, though a newer version wrote its entity'],
    ],
  },
  {
    name: 'the end of a transaction stops no process that is replaced',
    file: process,
    from: 'thrown instanceof Replaced ? replaced(p) : Effect.die(thrown)',
    to: 'Effect.die(thrown)',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'a transaction of a process that a newer launch replaced fails, with no call too, and stores no row'],
    ],
  },
  {
    name: 'a rehearsal whose process closes takes the rounds of its timers',
    file: rehearse,
    from: "if (process.phase === 'Closing') return void",
    to: 'if (false) return void',
    killedBy: [
      ['src/runtime.worlds.test.ts', 'a world where a process drains with a timer due beside an operation that waits for the next process'],
    ],
  },
  // What a release does beside another one.
  {
    name: 'a launch migrates the tables of an older release',
    file: tables,
    from: 'upgrades || made ?',
    to: 'true ?',
    killedBy: [
      ['src/runtime.release.test.ts', 'who migrates the tables > a launch that finds no tables migrates none that an older release makes before it does'],
    ],
  },
  {
    name: 'a launch that makes the tables leaves out the migrations after the first',
    file: tables,
    from: 'upgrades || made ?',
    to: 'upgrades ?',
    killedBy: [
      ['src/runtime.release.test.ts', 'who migrates the tables > a launch on a database with no tables runs every migration of its release'],
    ],
  },
  {
    name: 'a release runs on the tables that a newer one migrated',
    file: tables,
    from: 'if (newer.length > 0) {',
    to: 'if (false) {',
    killedBy: [
      ['src/runtime.release.test.ts', 'an older release on tables that a newer one migrated > its launch, its createTables and its check die, name the newer release, and change nothing'],
    ],
  },
  {
    name: 'a launch looks at the tables no more as it raises its number',
    file: tables,
    from: 'Effect.andThen(Effect.andThen(readable(sql), bounded), raised(sql))',
    to: 'Effect.andThen(bounded, raised(sql))',
    killedBy: [
      ['src/runtime.release.test.ts', 'an older release on tables that a newer one migrated > a launch raises no number, where the migration comes after its look at the tables'],
    ],
  },
  {
    name: 'a launch takes the lock before the list',
    file: tables,
    from: 'Effect.andThen(Effect.andThen(readable(sql), bounded), raised(sql))',
    to: 'Effect.tap(Effect.andThen(bounded, raised(sql)), () => readable(sql))',
    killedBy: [
      ['src/runtime.release.test.ts', 'a release beside another on a pool > a launch of the older release and a migration of the tables close no ring'],
    ],
  },
  {
    name: 'a createTables looks at the tables no more once it holds their list',
    file: tables,
    from: '    yield* readable(sql)\n  }))',
    to: '  }))',
    killedBy: [
      ['src/runtime.release.test.ts', 'an older release on tables that a newer one migrated > a createTables that would make the tables says so, where the migration comes after its look at the tables'],
    ],
  },
  {
    name: 'a createTables looks at the tables no more as it makes an index',
    file: tables,
    from: '    if (launch === null) yield* readable(sql)\n',
    to: '',
    killedBy: [
      ['src/runtime.release.test.ts', 'an older release on tables that a newer one migrated > a createTables makes no index, where the migration comes after its look at the tables'],
    ],
  },
  {
    name: 'a createTables shares the lock before it reads the list',
    file: tables,
    from: 'if (launch === null) yield* readable(sql)',
    to: 'if (launch === null) yield* Effect.andThen(sql`SELECT pg_advisory_xact_lock_shared(${sql.literal(launchLock)})`, readable(sql))',
    killedBy: [
      ['src/runtime.release.test.ts', 'a release beside another on a pool > a createTables that makes an index of the older release and a migration of the tables close no ring'],
    ],
  },
  {
    name: 'a migration of the tables raises no number',
    file: tables,
    from: 'Effect.andThen(raised(sql), run)',
    to: 'run',
    killedBy: [
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > its next write is refused and stores nothing, and the process stops'],
    ],
  },
  {
    name: 'the number is raised beside a write under way',
    file: tables,
    from: '=== \'pg\' ? Effect.andThen(alone, next) : next',
    to: '=== null ? Effect.andThen(alone, next) : next',
    killedBy: [
      ['src/runtime.release.test.ts', 'a release beside another on a pool > a migration of the tables waits for the writes under way, and none follows it'],
    ],
  },
  {
    name: 'the end of a transaction waits for the lock of a migration',
    file: tables,
    from: 'SELECT pg_try_advisory_xact_lock_shared(${sql.literal(launchLock)}) AS free',
    to: 'SELECT pg_advisory_xact_lock_shared(${sql.literal(launchLock)}) IS NOT NULL AS free',
    killedBy: [
      ['src/runtime.release.test.ts', 'a release beside another on a pool > a transaction that ends while a migration waits for its tables fails with Unavailable, and the migration ends'],
    ],
  },
  {
    name: 'the lock of a launch is the id of its table',
    file: tables,
    from: 'hashtextextended(\'effecttea_launch\', \'effecttea_launch\'::regclass::oid::bigint)',
    to: '\'effecttea_launch\'::regclass::oid::bigint',
    killedBy: [
      ['src/runtime.release.test.ts', 'a release beside another on a pool > an advisory lock that an application takes by the id of a table holds up no write and no launch'],
    ],
  },
  {
    name: 'two schemas share the lock of a launch',
    file: tables,
    from: 'hashtextextended(\'effecttea_launch\', \'effecttea_launch\'::regclass::oid::bigint)',
    to: 'hashtextextended(\'effecttea_launch\', 0)',
    killedBy: [
      ['src/runtime.release.test.ts', 'two applications in two schemas of one database hold up neither an entity nor a launch of each other'],
    ],
  },
  {
    name: 'two schemas share the lock of an entity',
    file: tables,
    from: '(\'effecttea_launch\'::regclass::oid::int # hashtext(${name}), ',
    to: '(hashtext(${name}), ',
    killedBy: [
      ['src/runtime.release.test.ts', 'two applications in two schemas of one database hold up neither an entity nor a launch of each other'],
    ],
  },
  {
    name: 'the lock of an entity names a table that a later release may rename',
    file: tables,
    from: '(\'effecttea_launch\'::regclass::oid::int # hashtext(${name}), ',
    to: '(\'effecttea_entities\'::regclass::oid::int # hashtext(${name}), ',
    killedBy: [
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a send is refused, and stops the process, whatever the newer release names the tables of its own'],
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > the end of an operation is refused, and stops the process, whatever the newer release names the tables of its own'],
    ],
  },
  {
    name: 'the lock of a launch has another key',
    file: tables,
    from: 'hashtextextended(\'effecttea_launch\', \'effecttea_launch\'::regclass::oid::bigint)',
    to: 'hashtextextended(\'effecttea_launches\', \'effecttea_launch\'::regclass::oid::bigint)',
    killedBy: [
      ['src/runtime.release.test.ts', 'a release beside another on a pool > a write waits for whoever holds the lock of the launch, by the key that 0.1.0 gives it'],
    ],
  },
  {
    name: 'a reading that dies asks nothing',
    file: process,
    from: 'storage: asking(p, storage(program, p.sql, outbox))',
    to: 'storage: storage(program, p.sql, outbox)',
    killedBy: [
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a reading of what has changed fails with Unavailable, and stops the process: read'],
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a reading of what has changed fails with Unavailable, and stops the process: readAfter'],
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a reading of what has changed fails with Unavailable, and stops the process: query'],
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a reading of what has changed fails with Unavailable, and stops the process: suspended'],
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a reading of what has changed fails with Unavailable, and stops the process: reindex'],
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a reading of what has changed fails with Unavailable, and stops the process: inspect'],
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > its waker, which reads what has changed, stops the process'],
    ],
  },
  {
    name: 'a reading asks for a statement that failed alone',
    file: process,
    from: 'lasts(cause) ? standing(p)',
    to: 'lasts(cause) && failedInDatabase(cause) ? standing(p)',
    killedBy: [
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a reading of what has changed fails with Unavailable, and stops the process: inspect of a row that its schema refuses'],
    ],
  },
  {
    name: 'a reading of a process replaced tells what it died of',
    file: process,
    from: 'return p.phase === \'Replaced\' ? Effect.die(new Replaced()) : Effect.void',
    to: 'return Effect.void',
    killedBy: [
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a reading of what has changed fails with Unavailable, and stops the process: read'],
    ],
  },
  {
    name: 'the end of a transaction asks for no reading within it',
    file: process,
    from: 'met && !Cause.hasInterrupts(cause) ? answering(standing(p)) : Effect.void',
    to: 'Effect.void',
    killedBy: [
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a transaction of the runtime with such a reading fails with Unavailable, and one that dies by itself tells its defect'],
    ],
  },
  {
    name: 'the end of a transaction asks for a defect of its body',
    file: process,
    from: 'met && !Cause.hasInterrupts(cause) ? answering(standing(p))',
    to: 'Cause.hasDies(cause) ? answering(standing(p))',
    killedBy: [
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a transaction of the runtime with such a reading fails with Unavailable, and one that dies by itself tells its defect'],
    ],
  },
  {
    name: 'the end of a transaction asks only where the transaction died',
    file: process,
    from: 'met && !Cause.hasInterrupts(cause) ? answering(standing(p))',
    to: 'met && Cause.hasDies(cause) ? answering(standing(p))',
    killedBy: [
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a transaction whose body handles such a reading, and fails by the statement after it, fails with Unavailable'],
    ],
  },
  {
    name: 'the end of a transaction asks though its caller gave it up',
    file: process,
    from: 'met && !Cause.hasInterrupts(cause) ? answering(standing(p))',
    to: 'met ? answering(standing(p))',
    killedBy: [
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a transaction with such a reading that its caller gives up ends interrupted, and asks nothing: with no finalizer'],
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a transaction with such a reading that its caller gives up ends interrupted, and asks nothing: with a finalizer that dies'],
    ],
  },
  {
    name: 'a launch makes tables beside those that its role may write in another schema',
    file: tables,
    from: 'if (!(yield* historyMade(sql))) yield* apart(sql, upgrades)',
    to: 'yield* historyMade(sql)',
    killedBy: [
      ['src/storage.test.ts', 'on PostgreSQL a launch dies where another schema holds tables that its role may write, and createTables makes a second set'],
    ],
  },
  {
    name: 'createTables makes no second set of tables',
    file: tables,
    from: 'if (!asked) {',
    to: 'if (true) {',
    killedBy: [
      ['src/storage.test.ts', 'on PostgreSQL a launch dies where another schema holds tables that its role may write, and createTables makes a second set'],
    ],
  },
  {
    name: 'a launch dies where another application holds tables of its own',
    file: tables,
    from: " AND has_any_column_privilege(pg_class.oid, 'UPDATE')",
    to: '',
    killedBy: [
      ['src/storage.test.ts', 'on PostgreSQL a launch makes its tables where another schema holds tables that its role may not write'],
    ],
  },
  {
    name: 'a launch dies beside tables whose schema its role may not use',
    file: tables,
    from: "AND has_schema_privilege(pg_namespace.oid, 'USAGE')",
    to: '',
    killedBy: [
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > makes its own where it may not use the schema of the others, though it has the grants of their rows'],
    ],
  },
  {
    name: 'a launch makes tables beside those that its role may write by grants of columns',
    file: tables,
    from: 'has_any_column_privilege(',
    to: 'has_table_privilege(',
    killedBy: [
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > makes none where it may launch on the others by grants of columns'],
    ],
  },
  {
    name: 'a launch looks for the tables of another schema by a name that a release may change',
    file: tables,
    from: "WHERE relname = 'effecttea_launch' AND nspname",
    to: "WHERE relname = 'effecttea_entities' AND nspname",
    killedBy: [
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > makes none where a newer release gave those that it may write other names'],
    ],
  },
  {
    name: 'a launch makes tables past a schema of its path that holds them and that its role may not use',
    file: tables,
    from: 'if (first !== null && shut !== null) {',
    to: 'if (false) {',
    killedBy: [
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > is told that it may not use the schema that its search_path names before other tables'],
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > is told that it may not use the schema that holds the tables, where its search_path is app, public'],
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > is told that it may not use the schema that holds the tables, where its search_path is public, app'],
    ],
  },
  {
    name: 'a launch names the tables that its path names after those that its role may not use',
    file: tables,
    from: 'if (first !== null && shut !== null) {',
    to: 'if (first !== null && shut !== null && (holder === null || holder === first)) {',
    killedBy: [
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > is told so before it is told of the other tables, where a schema with none stands between them'],
    ],
  },
  {
    name: 'a launch looks for the tables that its role may not use by a name that a release may change',
    file: tables,
    from: "WHERE relname = 'effecttea_launch' AND NOT",
    to: "WHERE relname = 'effecttea_entities' AND NOT",
    killedBy: [
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > is told that it may not use the schema whose tables a newer release gave other names'],
    ],
  },
  {
    name: 'a launch dies of a schema that its path names after the tables that it finds',
    file: tables,
    from: 'AND NOT EXISTS (SELECT FROM path AS before WHERE before.name = holder AND before.at < path.at)',
    to: '',
    killedBy: [
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > runs on the tables that its search_path names first, whatever a later schema holds'],
    ],
  },
  {
    name: 'a launch reads no schema of the name of its role in its path',
    file: tables,
    from: "CASE name WHEN '$user' THEN current_user ELSE name::name END",
    to: 'name',
    killedBy: [
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > is told that it may not use the schema that holds the tables, where its search_path is "$user", public'],
    ],
  },
  {
    name: 'a launch reads a quoted name of its path as it is written',
    file: tables,
    from: 'replace(part[1], \'""\', \'"\')',
    to: 'part[1]',
    killedBy: [
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > is told that it may not use the schema that holds the tables, where its search_path is "$user", "odd, ""Name"'],
    ],
  },
  {
    name: 'a launch reads a name of its path with no quotes as it is written',
    file: tables,
    from: 'lower(part[2] COLLATE "C")',
    to: 'part[2]',
    killedBy: [
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > is told that it may not use the schema that holds the tables, where its search_path is APP, public'],
    ],
  },
  {
    name: 'a launch on a path of no schema it may use is told so only beside tables it may write',
    file: tables,
    from: 'if (here === null) {',
    to: 'if (here === null && there !== null) {',
    killedBy: [
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > is told that it may not use its schema, and of createTables, where the tables are made'],
      ['src/storage.test.ts', 'a role of PostgreSQL beside tables that it did not make > is told that it may not use its schema, and of createTables, where the tables are not made'],
    ],
  },
  {
    name: 'the statement_timeout of its role ends a launch that waits',
    file: tables,
    from: "'statement_timeout', ",
    to: '',
    killedBy: [
      ['src/postgres.test.ts', 'a step whose session hangs in its transaction > holds up a launch whose role has a statement_timeout shorter than its wait, and does not end it'],
    ],
  },
  {
    name: 'the transaction_timeout of its role ends a launch that waits',
    file: tables,
    from: ", 'transaction_timeout'",
    to: '',
    killedBy: [
      ['src/postgres.test.ts', 'a step whose session hangs in its transaction > holds up a launch whose role has a transaction_timeout shorter than its wait, and does not end it'],
    ],
  },
  {
    name: 'a server that takes no writes is no failure that passes',
    file: tables,
    from: "['25006', ",
    to: '[',
    killedBy: [
      ['src/runtime.unavailable.test.ts', 'a call that PostgreSQL refuses as it takes no writes fails with Unavailable, and its retry is applied'],
    ],
  },
  {
    name: 'a launch waits for the lock of the database for as long as another holds it',
    file: tables,
    from: "THEN '1s' ELSE '0' END",
    to: "THEN '0' ELSE '0' END",
    killedBy: [
      ['src/postgres.test.ts', 'a step whose session hangs in its transaction > holds up a launch, which warns of it, and neither the older server nor the launch once it ends'],
    ],
  },
  {
    name: 'a launch on SQLite waits for the writer for ever',
    file: tables,
    from: "=> pg && SqlError.isSqlError(error)",
    to: '=> SqlError.isSqlError(error)',
    killedBy: [
      ['src/runtime.transaction.test.ts', 'on SQLite a launch of another process dies once its client has waited too long for a transaction left open'],
    ],
  },
  {
    name: 'a launch that gave up its wait is not tried again',
    file: tables,
    from: 'Effect.retry({ while: heldUp,',
    to: 'Effect.retry({ while: () => false,',
    killedBy: [
      ['src/postgres.test.ts', 'a step whose session hangs in its transaction > holds up a launch, which warns of it, and neither the older server nor the launch once it ends'],
    ],
  },
  {
    name: 'a field that is undefined is a defect',
    file: program,
    from: 'const written = encodedOf(() => withoutUnset(value))',
    to: 'const written = encoded',
    killedBy: [
      ['src/program.test.ts', 'a field that is undefined is left out, as JSON.stringify leaves it, and an element of an array is refused'],
      ['src/program.values.test.ts', 'a field set to undefined is stored as left out, and read so by the step after and by another process'],
    ],
  },
  {
    name: 'a launch asks for the lock of the list though the tables are of an older release',
    file: tables,
    from: 'if (held.length > 0 && !upgrades) behind(lacking)',
    to: '',
    killedBy: [
      ['src/runtime.release.test.ts', 'a release beside another on a pool > a launch on the tables of an older release dies at once beside a reader of the database, as pg_dump, and holds up no older launch'],
    ],
  },
  {
    name: 'a role that may not migrate the tables is told that they are not made',
    file: tables,
    from: '      held.length === 0\n',
    to: '      true\n',
    killedBy: [
      ['src/runtime.release.test.ts', 'who migrates the tables > on PostgreSQL a role that may only read and write rows is told who migrates the tables'],
    ],
  },
  {
    name: 'a joined call that dies asks nothing at the end',
    file: process,
    from: 'undoing(door, writing(p, d, id, visited, \'joins\'))',
    to: 'Effect.onError(writing(p, d, id, visited, \'joins\'), (cause) => Effect.sync(() => void (door.undone ??= cause)))',
    killedBy: [
      ['src/runtime.release.test.ts', 'a release beside another on a pool > a call that joined a transaction, and that a migration passed as it read its entity, fails with Unavailable'],
    ],
  },
  {
    name: 'a reading that dies waits for the writers',
    file: process,
    from: 'outside(p.sql, newestIs(p.sql, p.launch))',
    to: 'transacting(p.sql, newestIs(p.sql, p.launch))',
    killedBy: [
      ['src/runtime.release.test.ts', 'a reading that dies beside a client that holds the writer of SQLite waits for nothing'],
    ],
  },
  {
    name: 'a reading whose connection drops asks for another',
    file: process,
    from: '=> Cause.hasDies(cause) && !passes(Cause.squash(cause))',
    to: '=> Cause.hasDies(cause)',
    killedBy: [
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a reading whose connection drops asks nothing more of the database'],
    ],
  },
  {
    name: 'a transaction whose reading lost its connection asks for another',
    file: process,
    from: 'void (met ||= lasts(cause))',
    to: 'void (met ||= Cause.hasDies(cause))',
    killedBy: [
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > nor does a transaction with such a reading, whose body dies of the failure itself'],
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > nor does a transaction with such a reading, whose body dies of a defect of its own'],
    ],
  },
  {
    name: 'the end of a transaction asks for the last failure within it alone',
    file: process,
    from: 'void (met ||= lasts(cause))',
    to: 'void (met = lasts(cause))',
    killedBy: [
      ['src/runtime.release.test.ts', 'the process of an older release, once the tables are migrated > a transaction whose body handles such a reading, and dies of the next, which lost its connection, fails with Unavailable'],
    ],
  },
  {
    name: 'a check looks at the list once',
    file: 'src/check.ts',
    from: '    yield* Effect.catchCauseIf(\n      tablesMade,',
    to: '    yield* Effect.catchCauseIf(\n      Effect.void as typeof tablesMade,',
    killedBy: [
      ['src/runtime.release.test.ts', 'a check of the older release that a migration of the tables overtakes > names the newer release, and blames no entity on the program: a column'],
      ['src/runtime.release.test.ts', 'a check of the older release that a migration of the tables overtakes > names the newer release, and blames no entity on the program: a field of a JSON'],
    ],
  },
  {
    name: 'a check gives its report where its second look fails',
    file: 'src/check.ts',
    from: 'Exit.isFailure(read) && ',
    to: '',
    killedBy: [
      ['src/runtime.release.test.ts', 'a check of the older release that a migration of the tables overtakes > a check that read every entity, and whose second look loses its connection, gives no report'],
    ],
  },
  {
    name: 'a check in a transaction that failed tells the refusal of its second look',
    file: 'src/check.ts',
    from: '(cause) => Exit.isFailure(read) && SqlError.isSqlError(Cause.squash(cause))',
    to: '() => false',
    killedBy: [
      ['src/runtime.release.test.ts', 'a check of the older release that a migration of the tables overtakes > a check whose statement fails for another reason dies of it, within a transaction of the caller too'],
    ],
  },
  // What the runtime records for an operator.
  {
    name: 'the runtime forks with the span of the deploy',
    file: runtime,
    from: 'Effect.updateContext(FiberSet.runtime(set)(), Telemetry.spanless)',
    to: 'FiberSet.runtime(set)()',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'nothing that the runtime does by itself is under the span of the deploy, and what it does for no entity has none'],
    ],
  },
  {
    name: 'the warning of a try that failed is kept on the span of its run',
    file: runtime,
    from: 'Telemetry.aside(Effect.logWarning(`${what} failed in the database; it is tried again after the retry`, cause))',
    to: 'Effect.logWarning(`${what} failed in the database; it is tried again after the retry`, cause)',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'the span of a run keeps nothing for each try of a send that fails in the database'],
    ],
  },
  {
    name: 'the warning of a try that failed names no span',
    file: telemetry,
    from: 'ids === null ? spanless(context) :',
    to: 'true ? spanless(context) :',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'the span of a run keeps nothing for each try of a send that fails in the database'],
    ],
  },
  {
    name: 'a sweep at an interval begins a trace',
    file: runtime,
    from: 'Telemetry.silent(Process.sweep(p, d))',
    to: 'Process.sweep(p, d)',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'nothing that the runtime does by itself is under the span of the deploy, and what it does for no entity has none'],
    ],
  },
  {
    name: 'the reading of the due timers begins a trace',
    file: process,
    from: 'Telemetry.silent(orRetried(p, dueOf(d, now, d.cursor), \'a reading of the due timers\'))',
    to: 'orRetried(p, dueOf(d, now, d.cursor), \'a reading of the due timers\')',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'nothing that the runtime does by itself is under the span of the deploy, and what it does for no entity has none'],
    ],
  },
  {
    name: 'the reading of the operations to restart begins a trace',
    file: process,
    from: 'Telemetry.silent(orRetried(p, d.storage.interrupted, \'a reading of the operations to restart\'))',
    to: 'orRetried(p, d.storage.interrupted, \'a reading of the operations to restart\')',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'nothing that the runtime does by itself is under the span of the deploy, and what it does for no entity has none'],
    ],
  },
  {
    name: 'each try of an entity that another session holds has a span',
    file: process,
    from: 'if (owed?.taken !== true) return spanned',
    to: 'if (true) return spanned',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'a timer whose entity another session holds gives one failed span, however long, and one that succeeds once it is free'],
    ],
  },
  {
    name: 'the look at the lock of an entity held begins a trace',
    file: process,
    from: 'Telemetry.silent(writing(p, d, id, () => Effect.void, \'tries\'))',
    to: 'writing(p, d, id, () => Effect.void, \'tries\')',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'a timer whose entity another session holds gives one failed span, however long, and one that succeeds once it is free'],
    ],
  },
  {
    name: 'a step whose tracing is off is linked',
    file: telemetry,
    from: 'Context.get(span.annotations, Tracer.DisablePropagation)',
    to: 'false',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'a run links no step whose tracing was off, and a step owed links none either'],
    ],
  },
  {
    name: 'a link holds the span itself',
    file: telemetry,
    from: 'Tracer.externalSpan({ spanId: span.spanId, traceId: span.traceId, sampled: span.sampled })',
    to: '(span as unknown as Tracer.ExternalSpan)',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'a chain of runs keeps in memory no span of a run that has ended'],
    ],
  },
  {
    name: 'a step given as failed is not linked by the one owed for it',
    file: process,
    from: 'owe(open(d), id, atOnce, { link })),',
    to: 'owe(open(d), id, atOnce)),',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'a step owed after a commit given as failed links the step that lost it, and the run that it starts links the step owed'],
    ],
  },
  {
    name: 'a step owed that fails forgets what left it owed',
    file: process,
    from: 'link: also.link ?? before?.link ?? null',
    to: 'link: also.link ?? null',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'a step owed that fails in the database still links, once taken again, the step that left it owed'],
    ],
  },
  {
    name: 'a call of a transaction is not linked by the step owed after it',
    file: process,
    from: '{ link: links.get(address) ?? null }',
    to: '{}',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'the links lead from a call of a transaction to the run that it started, by the step owed to the entity'],
      ['src/runtime.telemetry.test.ts', 'the links lead from a call of a transaction to the run that it started, though another call took the entity first'],
    ],
  },
  {
    name: 'a suspension is logged by no one',
    file: process,
    from: 'Effect.andThen(() => then))',
    to: 'Effect.andThen(Effect.void))',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'each step that suspends an entity counts once and is in the log once, one of a deploy too, and one of a resume'],
    ],
  },
  {
    name: 'a transaction logs no suspension',
    file: process,
    from: '[...[...told].map(tell), ...thens, then]',
    to: '[...[...told].map(tell), then]',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'a suspension within a transaction counts and is logged once the transaction commits, and never where it rolls back'],
    ],
  },
  {
    name: 'the gauge of the runs is set, and not moved',
    file: telemetry,
    from: '() => Metric.modify(gauge, -1)',
    to: '() => Metric.update(gauge, 0)',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'the gauge counts the runs under way of every runtime of the process, and falls to 0 as they end, are dropped or are stopped'],
    ],
  },
  {
    name: 'a step writes on its span before the process acts on its commit',
    file: process,
    from: '        Effect.map(acted(done), () => {\n          Telemetry.describe(span, done)\n',
    to: '        Effect.map(Effect.suspend(() => (Telemetry.describe(span, done), acted(done))), () => {\n',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'a tracer that throws divides no commit from the act on it, so the run that the step started runs'],
    ],
  },
  {
    name: 'a run that the process holds no more takes the step of its end',
    file: process,
    from: '    !holds(p, { name: d.program.name, id }, run)\n      ? Effect.void\n',
    to: '    false\n      ? Effect.void\n',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'a run that a step dropped before it began has a span that ends interrupted, and no step of its end'],
      ['src/runtime.stop.test.ts', 'a closing records no end of a run that another one lets go as it is interrupted'],
    ],
  },
  {
    name: 'a step owed anew forgets that its entity was found held',
    file: process,
    from: 'taken: also.taken ?? before?.taken ?? false',
    to: 'taken: also.taken ?? false',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'each of many entities that another session holds gives one failed span, a restart of a deploy too'],
    ],
  },
  {
    name: 'a restart of an entity that another session holds has a span at each try',
    file: process,
    from: 'const taken = isHeld(cause) ? { taken: true } : {}',
    to: 'const taken = isHeld(cause) && d.owed.get(id)?.rings === true ? { taken: true } : {}',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'each of many entities that another session holds gives one failed span, a restart of a deploy too'],
    ],
  },
  {
    name: 'the opening of a span joins the stack of an error',
    file: telemetry,
    from: '    captureStackTrace: false,\n',
    to: '',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'the span of a call that dies, and of one that the database fails, tells of what, and that of a rejection ends well'],
    ],
  },
  {
    name: 'the counter of the suspensions may fall',
    file: telemetry,
    from: '  incremental: true,\n',
    to: '',
    killedBy: [
      ['examples/parcel/telemetry.test.ts', 'a collector is sent the trace, the count and the log of a parcel that stops, and how many are stuck'],
    ],
  },
  {
    name: 'the lateness has another set of bounds',
    file: telemetry,
    from: 'boundaries: [0.01, 0.1, 1, 10, 60, 600, 3_600, 86_400]',
    to: 'boundaries: [1]',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'a timer that the waker fires has a span of its own, and its lateness is counted once'],
    ],
  },
  {
    name: 'a suspension that the step itself lifted is told',
    file: process,
    from: "const suspended = outputs.some(({ _tag }) => _tag === 'Suspended') ? stored?.suspension ?? null : null",
    to: "const suspended = outputs.some(({ _tag }) => _tag === 'Suspended') ? stored?.suspension ?? ({ cause: 'lifted', on: { _tag: 'Operation' } } as any) : null",
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'a resume that lifts the suspension that its own step made tells of none'],
    ],
  },
  {
    name: 'a step that leaves an entity suspended as it found it tells a suspension',
    file: process,
    from: "outputs.some(({ _tag }) => _tag === 'Suspended') ? stored",
    to: 'true ? stored',
    killedBy: [
      ['src/runtime.telemetry.test.ts', 'each step that suspends an entity counts once and is in the log once, one of a deploy too, and one of a resume'],
    ],
  },
]
