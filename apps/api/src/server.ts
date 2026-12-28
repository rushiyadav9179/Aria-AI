import { createApp } from './app.js'
import { loadConfig } from './env.js'

const config = loadConfig()
const server = createApp(config).listen(config.PORT, '127.0.0.1', () => {
  console.info('Aria API on http://127.0.0.1:' + config.PORT)
})
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error('API failed to start', error.code)
  process.exitCode = 1
})
function shutdown() {
  const timeout = setTimeout(() => server.closeAllConnections(), 5000)
  timeout.unref()
  server.close((err) => {
    clearTimeout(timeout)
    if (err) process.exitCode = 1
  })
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
