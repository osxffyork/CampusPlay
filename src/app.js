// Builds the Express application. Kept separate from server.js so the tests can
// create an app on an in-memory database without opening a network port.
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { loadUser } = require('./middleware/auth');
const { requestLogger, requireJson, notFoundApi, errorHandler } = require('./middleware/http');

function createApp(ctx) {
  const { config, repos, services, clock } = ctx;
  const app = express();
  if (config.trustProxy) app.set('trust proxy', 1); // behind nginx on EC2
  app.disable('x-powered-by');

  // Security headers (Lecture 11). The CSP only allows our own scripts, so an
  // injected <script> tag would not run even if it reached the page.
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        'img-src': ["'self'", 'data:'],
        'connect-src': ["'self'"],
        'upgrade-insecure-requests': config.cookieSecure ? [] : null,
      },
    },
    strictTransportSecurity: config.cookieSecure,
  }));
  app.use(express.json({ limit: '20kb' }));
  app.use(cookieParser());
  app.use(requestLogger({ repos, clock, enabled: config.logRequests }));
  app.use(requireJson);
  app.use(loadUser(services.auth));

  app.get('/api/health', (_req, res) => res.json({ status: 'ok', time: new Date().toISOString(), ai_provider: ctx.agent.provider.name }));
  app.use('/api/auth', require('./routes/auth')(ctx));
  app.use('/api/admin', require('./routes/admin')(ctx));
  app.use('/api/assistant', require('./routes/assistant')(ctx));
  app.use('/api', require('./routes/stream')(ctx));
  app.use('/api', require('./routes/evaluation')(ctx));
  app.use('/api', require('./routes/games')(ctx));
  app.use('/api', notFoundApi);

  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'], maxAge: config.env === 'production' ? '1h' : 0 }));
  app.use((_req, res) => res.status(404).sendFile(path.join(__dirname, '..', 'public', '404.html')));
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
