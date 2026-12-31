import { Journals } from './journal.js'
import { historyStore } from './history.js'
import { Settings } from './settings.js'
import { closeDatabase } from './db/pool.js'
import { attachVoice } from './voice/relay.js'
import { createApp } from './app.js'
import { loadConfig } from './env.js'

const config = loadConfig()
const settings = new Settings()
const history = historyStore()
const journals = new Journals(history)
const server = createApp(config, undefined, settings, history).listen(
  config.PORT,
  config.PUBLIC_API_ORIGIN ? '0.0.0.0' : '127.0.0.1',
  () => {
    void journals.recover()
    console.info('Aria API listening on port ' + config.PORT)
  },
)
const closeVoice = attachVoice(server, config, undefined, settings, journals)
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error('API failed to start', error.code)
  process.exitCode = 1
})
function shutdown() {
  closeVoice()
  void journals
    .drain()
    .then(() => closeDatabase())
    .catch(() => {
      console.error('Database shutdown failed')
      process.exitCode = 1
    })
  const timeout = setTimeout(() => server.closeAllConnections(), 5000)
  timeout.unref()
  server.close((err) => {
    clearTimeout(timeout)
    if (err) process.exitCode = 1
  })
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
