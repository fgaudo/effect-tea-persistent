# A parcel, from its quote to its delivery

A customer opens a parcel, corrects its address while the carrier prices it, accepts the price, and follows it in the
browser until it is delivered. The parcel is an entity, and so is the depot whose places the parcels share. The
example shows what each outside service asks of a program. A price that a new address makes worthless is asked by a
droppable operation. A label is bought once, under the parcel's id as idempotency key, which an attempt after a
long outage carries too. A courier is booked at most once, and a person checks the booking when nobody can tell. It
also shows a deadline, finance's table filled from the outbox, a list read a page at a time, a second version that
reads what the first one stored, and an operator who resumes a parcel after a fix. It was written from the README and
`docs/` alone, by a writer who had not seen the library's code. The guide's page on
[a screen](../../docs/guide/screen.md) is written on the customer's page of this example.

Run it from the root of the repository, with a key for each group of callers:

```sh
export COURIERS_KEY=c STAFF_KEY=s OPERATOR_KEY=o DATABASE="$(mktemp -d)/parcels.sqlite"
bun examples/parcel/server.ts
```

Open a parcel from another terminal, and then its page at
`http://localhost:3000/parcels/3f0c2f5e-7f0a-4b52-9a51-0d1b7f6a1c11`:

```sh
curl localhost:3000/api/parcels -H 'content-type: application/json' -d '{"id":"3f0c2f5e-7f0a-4b52-9a51-0d1b7f6a1c11","weightInGrams":1200,"address":"1 Old Road","depot":"main"}'
```

The server exports its traces, its metrics and its log over OTLP where the variables of OpenTelemetry name a collector:

```sh
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
export OTEL_TRACES_EXPORTER=otlp OTEL_METRICS_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp
```

A deploy of this version over the first one takes three acts. `bun examples/parcel/operator.ts check --database <file>`
runs while the first version still serves. The new server then takes its place. At last
`bun examples/parcel/operator.ts reindex` runs once, so that the staff's list holds the old parcels.

The programs:

- [`schemas.ts`](schemas.ts): what the server, the browser and the courier's app share.
- [`parcel-state.ts`](parcel-state.ts): the states of a parcel, its internal messages and its operations, as they are
  stored.
- [`parcel-operations.ts`](parcel-operations.ts): how each operation runs, and what a crash does to it.
- [`parcel-migrations.ts`](parcel-migrations.ts): how the first version's kilograms, with no depot, are read.
- [`parcel.ts`](parcel.ts): the parcel.
- [`depot.ts`](depot.ts): the depot, which holds a fixed number of parcels.
- [`services.ts`](services.ts): the tariff, the carrier's labels and the couriers' gateway, as services.

The server:

- [`runtime.ts`](runtime.ts): the two programs deployed, with the depots the company has.
- [`boundary.ts`](boundary.ts): what the protocols ask of the parcels, with no HTTP.
- [`api.ts`](api.ts): the HTTP API, which the server serves and the clients call.
- [`http.ts`](http.ts): the API's handlers, over the boundary.
- [`deliveries.ts`](deliveries.ts): finance's table, filled from the outbox.
- [`page.ts`](page.ts): the routes of the customer's page and of its script.
- [`telemetry.ts`](telemetry.ts): what leaves the process for whoever watches it, over OTLP.
- [`alarms.yaml`](alarms.yaml): the alarms on it, as rules of Prometheus.
- [`stand-ins.ts`](stand-ins.ts): the outside services of the process of this example.
- [`server.ts`](server.ts): the process that serves all of it, on a file of SQLite.
- [`operator.ts`](operator.ts): the operator's commands: `stuck`, `show`, `resume`, `reindex` and `check`.

The browser:

- [`screen.ts`](screen.ts): the customer's page, a program of effect-tea.
- [`client.ts`](client.ts): the screen's server, over HTTP.
- [`view.ts`](view.ts): the screen drawn on the elements of the page.
- [`page.html`](page.html): the elements of the page.
- [`browser.ts`](browser.ts): the script of the page, which starts the screen.

The tests:

- [`parcel.test.ts`](parcel.test.ts): rehearsals of the parcel alone.
- [`parcel-and-depot.test.ts`](parcel-and-depot.test.ts): rehearsals of the parcel and its depot, with their runners
  and the crashes that could cost.
- [`parcel.projection.test.ts`](parcel.projection.test.ts): the actions a parcel shows are those it accepts, in every
  state.
- [`parcel-migrations.test.ts`](parcel-migrations.test.ts): the recorded cases of the migration.
- [`screen-and-parcel.test.ts`](screen-and-parcel.test.ts): the page and the parcel rehearsed together.
- [`life.test.ts`](life.test.ts): the whole life of a parcel on the runtime.
- [`courier.test.ts`](courier.test.ts): a booking that died of a defect, resumed.
- [`deliveries.test.ts`](deliveries.test.ts): a crash of finance's report.
- [`deploy.test.ts`](deploy.test.ts): the second version over the first one's parcels, and the pages of the late ones.
- [`http.test.ts`](http.test.ts): the customer's page over HTTP, and what the boundary refuses.
- [`operator.test.ts`](operator.test.ts): the operator's commands against a server, and the check of a version that
  cannot be deployed.
- [`telemetry.test.ts`](telemetry.test.ts): what a collector is sent as a parcel stops on a defect.
- [`parcel.test_version1.ts`](parcel.test_version1.ts): the first version, as far as the tests of the migration need
  it, and a parcel of it in each of its states.
- [`services.test_doubles.ts`](services.test_doubles.ts): the outside services of the tests.
- [`http.test_server.ts`](http.test_server.ts): the API on a free port.
