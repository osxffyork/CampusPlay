// Wires the layers together: database -> repositories -> services -> agent.
// Used by the server, the tests, the seed script, the simulation and the evaluation.
const { EventEmitter } = require('events');
const config = require('./config');
const { openDatabase } = require('./db');
const createRepositories = require('./repositories');
const createGameService = require('./services/games');
const createAuthService = require('./services/auth');
const createAdminService = require('./services/admin');
const { createAgent, createProvider } = require('./ai/agent');
const { clock } = require('./lib/time');

function createContext({ dbFile = config.dbFile, ai = config.ai, provider, logAi = true, aiFallback = true } = {}) {
  const db = openDatabase(dbFile);
  const repos = createRepositories(db);
  const bus = new EventEmitter();
  bus.setMaxListeners(500);
  const services = {
    games: createGameService({ repos, clock, bus }),
    auth: createAuthService({ repos, clock, config }),
    admin: createAdminService({ repos, clock }),
  };
  const agent = createAgent({ services, repos, clock, provider: provider || createProvider(ai), aiConfig: ai, log: logAi, fallbackOnError: aiFallback });
  return { db, repos, services, agent, bus, clock, config };
}

module.exports = { createContext };
