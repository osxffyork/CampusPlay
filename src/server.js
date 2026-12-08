// Entry point: opens the database, starts the deadline job and the HTTP server.
const cron = require('node-cron');
const config = require('./config');
const { createContext } = require('./context');
const { createApp } = require('./app');

const ctx = createContext();
const app = createApp(ctx);

if (!ctx.repos.users.counts().total) {
  console.warn('⚠  The database is empty. Run `npm run seed` to create demo data.');
}

// Background job: every minute, confirm/cancel games whose deadline passed and
// complete games that finished. It compares stored times with the clock, so a
// late or skipped run just catches up next time.
let job = null;
if (config.schedulerEnabled) {
  job = cron.schedule('* * * * *', () => {
    try {
      const out = ctx.services.games.runDeadlineCheck();
      const n = out.confirmed.length + out.cancelled.length + out.completed.length;
      if (n) console.log(`[deadline-job] confirmed=${out.confirmed} cancelled=${out.cancelled} completed=${out.completed}`);
      ctx.repos.sessions.deleteExpired(Date.now());
    } catch (e) { console.error('[deadline-job] failed', e); }
  });
  ctx.services.games.runDeadlineCheck(); // catch up immediately after a restart
}

const server = app.listen(config.port, () => {
  console.log(`CampusPlay listening on http://localhost:${config.port}  (AI: ${ctx.agent.provider.name} ${ctx.agent.provider.model})`);
});

function shutdown() {
  console.log('Shutting down…');
  if (job) job.stop();
  server.close(() => { ctx.db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
