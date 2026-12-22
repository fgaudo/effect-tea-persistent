# Meters fed by a stream

Electricity meters fed by a stream of their readings, as a partition of Kafka gives them. The boundary reads each
reading from the source, sends it to its meter under a request id derived from its offset, and acknowledges it only
once the meter stored its answer, `Accepted` or `Rejected`. A meter answered `Suspended` is sent the reading again,
and so is one whose call failed with `Unavailable`. A meter answered `NotFound` is created at its first reading. The
meter keeps the offset of the last reading applied, and rejects a reading the source gives again, so a crash before an
acknowledgement counts nothing twice, after the reply's keep too. The source must give one reading under an offset. A
second reading under an offset is answered the first reading's reply, and acknowledged. A first version of the meter
dies on a meter replaced. The defect fails that reading's request alone, and the feed stops there without
acknowledging the reading. Once a fix is deployed, the source gives the reading again and the fix applies it.

- [`meter.ts`](meter.ts): the meter.
- [`feed.ts`](feed.ts): the boundary between the source and the runtime.
- [`feed.test.ts`](feed.test.ts): the feed on the runtime, with a source that gives its readings again until each
  is acknowledged.
