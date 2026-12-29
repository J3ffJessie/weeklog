require('node:fs').appendFileSync(process.env.FAKE_ROOT + '/notified', JSON.stringify(process.argv.slice(2)) + '\n')
