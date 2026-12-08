// JSON-Schema validation with Ajv. Bad input never reaches the service layer:
// it is rejected here with 400 and a list of what was wrong.
const Ajv = require('ajv');
const addFormats = require('ajv-formats');
const { badRequest } = require('../lib/errors');

const bodyAjv = new Ajv({ allErrors: true, removeAdditional: 'all', useDefaults: true });
const queryAjv = new Ajv({ allErrors: true, removeAdditional: 'all', useDefaults: true, coerceTypes: true });
addFormats(bodyAjv);
addFormats(queryAjv);

function describe(errors) {
  return errors.map((e) => ({ field: e.instancePath.replace(/^\//, '') || e.params.missingProperty || '(root)', problem: e.message }));
}

function validate({ body, query, params } = {}) {
  const checks = [];
  if (body) checks.push(['body', bodyAjv.compile(body)]);
  if (query) checks.push(['query', queryAjv.compile(query)]);
  if (params) checks.push(['params', queryAjv.compile(params)]);
  return (req, _res, next) => {
    for (const [where, check] of checks) {
      const data = where === 'body' ? (req.body ?? {}) : { ...req[where] };
      if (!check(data)) return next(badRequest('VALIDATION_FAILED', `Invalid ${where}.`, describe(check.errors)));
      if (where === 'body') req.body = data;
      else req.valid = { ...(req.valid || {}), [where]: data };
    }
    next();
  };
}

const idParam = { type: 'object', properties: { id: { type: 'integer', minimum: 1 } }, required: ['id'] };

module.exports = { validate, idParam, bodyAjv };
