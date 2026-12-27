import { expect, test } from 'bun:test'
import { type MigrationCase, migrationViolations } from '@fgaudo/effect-tea-persistent/testing'
import { parcel } from './parcel.ts'

const old = { id: 'p-1', weightInKilograms: 1.2345, address: '1 Old Road' }
// The id stays in the JSON, which the schemas of this version read without it.
const now = { id: 'p-1', weightInGrams: 1_235, address: '1 Old Road', depot: 'main' }
const payment = { priceInCents: 900, token: 'tok' }
const shown = { status: 'Priced', address: '1 Old Road', priceInCents: 900, failure: null, lateSince: null, deliveredAt: null }
const allowed = {
  canCorrectAddress: true,
  canAccept: true,
  canCheckBooking: false,
  canPickUp: false,
  canDeliver: false,
  canCancel: false,
}

const cases: ReadonlyArray<MigrationCase> = [
  {
    from: 1,
    of: 'state',
    written: { _tag: 'Priced', parcel: old, priceInCents: 900 },
    read: { _tag: 'Priced', parcel: now, priceInCents: 900 },
  },
  {
    from: 1,
    of: 'state',
    written: { _tag: 'PickedUp', parcel: old, payment, label: 'l-1' },
    read: { _tag: 'PickedUp', parcel: now, payment, label: 'l-1', givingBack: false },
  },
  {
    from: 1,
    of: 'operation',
    written: { _tag: 'BuyLabel', parcel: 'p-1', weightInKilograms: 1.2345, address: '1 Old Road' },
    read: { _tag: 'BuyLabel', parcel: 'p-1', weightInGrams: 1_235, address: '1 Old Road' },
  },
  {
    from: 1,
    of: 'operation',
    written: { _tag: 'BookCourier', label: 'l-1' },
    read: { _tag: 'BookCourier', label: 'l-1', depot: 'main' },
  },
  {
    from: 1,
    of: 'projection',
    written: { ...shown, ...allowed, weightInKilograms: 0.0004 },
    read: { ...shown, ...allowed, weightInGrams: 1, depot: 'main' },
  },
]

test('the parcel reads what the first version wrote', () => {
  expect(migrationViolations(parcel, cases)).toEqual([])
})
