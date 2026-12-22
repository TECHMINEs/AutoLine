const { getConnection } = require('../db');

/**
 * Logs the real failure server-side and returns a generic 500 to the client.
 * Raw database/driver messages must never reach the browser.
 */
function sendServerError(res, context, err) {
  if (err?.code === 'SQLITE_CONSTRAINT') {
    return res.status(409).json({ error: 'That name or code is already in use, or it refers to a record that does not exist.' });
  }
  console.error(`[${context}]`, err);
  res.status(500).json({ error: 'An unexpected server error occurred. Please try again.' });
}

/**
 * Wraps a route that needs the database: opens a connection, passes it to the handler and
 * always closes it, which also rolls back any transaction left open by an error.
 */
const withDb = (context, handler) => async (req, res) => {
  let connection;
  try {
    connection = await getConnection();
    await handler(connection, req, res);
  } catch (err) {
    sendServerError(res, context, err);
  } finally {
    if (connection) await connection.close();
  }
};

/** True when every named field of the body is a whole number of at least `min`. */
const wholeNumbers = (body, fields, min = 0) =>
  fields.every((f) => body?.[f] !== '' && body?.[f] != null && Number.isInteger(Number(body[f])) && Number(body[f]) >= min);

module.exports = { sendServerError, withDb, wholeNumbers };
