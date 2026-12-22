/**
 * A process that plays worlds, and the player that gives them to it. A world may hang the process it is played in, as
 * bug 135 does with no turn left for a timeout, so no test and no search plays a world in its own process. The process
 * reads a line for each world. It writes a line as each host begins, one for the faults found, and one at each beat of
 * a timer, which stops where the process hangs.
 */
import type { HostName, InOrder } from './runtime.test_hosts.ts'
import type { Fault, World } from './runtime.test_worlds.ts'

/** A world to play on each of `hosts`, or on `host` in the order of `seed`. */
type Asked = Readonly<{ world: World } & ({ hosts: ReadonlyArray<HostName> } | { host: InOrder; seed: number })>
type Told =
  | Readonly<{ worlds: 'ready' }>
  | Readonly<{ worlds: 'alive' }>
  | Readonly<{ worlds: 'host'; host: HostName }>
  | Readonly<{ worlds: 'faults'; faults: ReadonlyArray<Fault> }>
  | Readonly<{ worlds: 'failure'; text: string }>

/** How often the process says that its turns go on, in milliseconds. */
const beat = 100

/** How long the process may say nothing before it is held to hang: no turn of a world takes as long. */
const silence = 2_000

/** How long the hosts may take over one world, which takes them about a tenth of a second. */
const patience = 30_000

/** Gives worlds to a process of its own, one after another. It kills a process that hangs, and starts another. */
export class Player {
  #process: Bun.Subprocess<'pipe', 'pipe', 'ignore'> | undefined
  #lines: AsyncGenerator<Told> | undefined

  #start() {
    const started = Bun.spawn(['bun', import.meta.path], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
    this.#process = started
    this.#lines = (async function*() {
      let rest = ''
      const decoder = new TextDecoder()
      for await (const chunk of started.stdout) {
        const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
        rest = lines.pop() ?? ''
        // The runtime logs on the same output.
        for (const line of lines) if (line.startsWith('{"worlds":')) yield JSON.parse(line) as Told
      }
    })()
  }

  /** The promises `world` breaks on `hosts`, and where a host shows otherwise than the first, as `faultsOf` says. */
  play(world: World, hosts: ReadonlyArray<HostName>): Promise<ReadonlyArray<Fault>> {
    return this.#ask({ world, hosts }, hosts[0]!)
  }

  /** The promises `world` breaks on `host` in the order of `seed`. */
  playInOrder(world: World, host: InOrder, seed: number): Promise<ReadonlyArray<Fault>> {
    return this.#ask({ world, host, seed }, host)
  }

  async #ask(asked: Asked, first: HostName): Promise<ReadonlyArray<Fault>> {
    // The first line says that the hosts are made. Making them holds the process, which is no hang.
    if (this.#process === undefined) {
      this.#start()
      if ((await this.#lines!.next()).done === true) throw new Error('the process that plays the worlds did not start')
    }
    this.#process!.stdin.write(`${JSON.stringify(asked)}\n`)
    await this.#process!.stdin.flush()
    let host = first
    const begun = performance.now()
    while (true) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const silent = new Promise<undefined>((resolve) => (timer = setTimeout(resolve, silence, undefined)))
      const told = await Promise.race([this.#lines!.next(), silent])
      clearTimeout(timer)
      if (told === undefined || performance.now() - begun > patience) {
        this.stop()
        return [{ kind: `${host}: ${told === undefined ? 'the process hangs' : 'the world does not end'}`, detail: '' }]
      }
      if (told.done === true) {
        this.stop()
        throw new Error(`the process that plays the worlds ended on ${host}, playing ${JSON.stringify(asked)}`)
      }
      const line = told.value
      if (line.worlds === 'host') host = line.host
      else if (line.worlds === 'faults') return line.faults
      else if (line.worlds === 'failure') {
        throw new Error(`the player failed on ${host}, playing ${JSON.stringify(asked)}: ${line.text}`)
      }
    }
  }

  stop() {
    this.#process?.kill('SIGKILL')
    this.#process = undefined
  }
}

if (import.meta.main) {
  const { faultsInOrder, faultsOf } = await import('./runtime.test_hosts.ts')
  await faultsOf([], ['sqlite', 'rehearsal', 'pg'])
  const tell = (told: Told) => process.stdout.write(`${JSON.stringify(told)}\n`)
  setInterval(tell, beat, { worlds: 'alive' })
  tell({ worlds: 'ready' })
  for await (const line of console) {
    const asked = JSON.parse(line) as Asked
    const playing = async () =>
      'seed' in asked
        ? faultsInOrder(asked.world, asked.host, asked.seed)
        : faultsOf(asked.world, asked.hosts, (host) => tell({ worlds: 'host', host }))
    tell(
      await playing().then(
        (faults): Told => ({ worlds: 'faults', faults }),
        (thrown): Told => ({ worlds: 'failure', text: thrown instanceof Error ? `${thrown.stack}` : String(thrown) }),
      ),
    )
  }
}
