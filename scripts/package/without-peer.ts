/**
 * What a project loads that has not installed the optional peer, as a server on PostgreSQL: the main entry and the one
 * of a program. `scripts/package.ts` runs it outside the repository, as it runs `whole.ts`.
 */
import { launch } from '@fgaudo/effect-tea-persistent'
import { versionOf } from '@fgaudo/effect-tea-persistent/program'
import { hold } from '../../examples/quick-start/hold.ts'

if (typeof launch !== 'function' || versionOf(hold) !== 1) throw new Error('the entries gave something else')
