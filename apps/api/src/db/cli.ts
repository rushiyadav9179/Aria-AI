import { closeDatabase, safeFailure, transaction } from './pool.js'
import { migrate } from './migrations.js'
import { seed } from './seed.js'

async function run() {
  switch (process.argv[2]) {
    case 'check':
      await transaction(async (client) => {
        await client.query('SELECT 1')
      })
      console.info('PostgreSQL connection verified.')
      break
    case 'migrate': {
      const files = await transaction((client) => migrate(client))
      console.info(files.length ? 'Applied ' + files.join(', ') : 'No pending migrations.')
      break
    }
    case 'seed': {
      const counts = await transaction(seed)
      console.info('Rows inserted', counts)
      break
    }
    default:
      throw Error('Unknown command')
  }
}
run()
  .finally(closeDatabase)
  .catch((error: unknown) => {
    console.error(safeFailure(error))
    process.exitCode = 1
  })
