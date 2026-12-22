const express = require('express');
const bcrypt = require('bcryptjs');
const { getConnection } = require('../db');
const { sendServerError, withDb } = require('../utils/http');

const settingsRouter = express.Router();

// List endpoints name their columns because the UI reads rows by position.

settingsRouter.get('/lines', withDb('lines list', async (connection, req, res) => {
  const result = await connection.execute('SELECT line_id, line_name, line_type, status, daily_capacity FROM PRODUCTION_LINES');
  res.json(result.rows);
}));

settingsRouter.post('/lines', withDb('lines insert', async (connection, req, res) => {
  const { line_name, line_type, status, daily_capacity } = req.body ?? {};
  if (!line_name) return res.status(400).json({ error: 'A name is required.' });
  await connection.execute(
    `INSERT INTO PRODUCTION_LINES (line_id, line_name, line_type, status, daily_capacity)
     SELECT NVL(MAX(line_id), 0) + 1, :line_name, :line_type, :status, :daily_capacity
     FROM PRODUCTION_LINES`,
    { line_name, line_type, status, daily_capacity }
  );
  res.status(201).json({ message: 'Row inserted' });
}));

settingsRouter.get('/models', withDb('models list', async (connection, req, res) => {
  const binds = {};
  let query = 'SELECT model_id, model_name, model_type, base_price, model_code, description, is_active FROM CAR_MODELS';
  if (req.query.search) {
    query += ' WHERE LOWER(model_name) LIKE :search';
    binds.search = `%${req.query.search.toLowerCase()}%`;
  }
  const result = await connection.execute(`${query} ORDER BY model_name`, binds);
  res.json(result.rows);
}));

settingsRouter.post('/models', withDb('models insert', async (connection, req, res) => {
  const { model_name, model_type, base_price, model_code, description, isactive } = req.body ?? {};
  if (!model_name) return res.status(400).json({ error: 'A name is required.' });
  await connection.execute(
    `INSERT INTO CAR_MODELS (model_id, model_name, model_type, base_price, model_code, description, is_active)
     SELECT NVL(MAX(model_id), 0) + 1, :model_name, :model_type, :base_price, :model_code, :description, :isactive
     FROM CAR_MODELS`,
    { model_name, model_type, base_price, model_code, description: description || null, isactive }
  );
  res.status(201).json({ message: 'Row inserted' });
}));

settingsRouter.get('/parts', withDb('parts list', async (connection, req, res) => {
  const binds = {};
  let query = 'SELECT part_id, part_name, part_code, part_category, unit_price, stock_quantity, min_stock_level, last_updated FROM PARTS';
  if (req.query.search) {
    query += ' WHERE LOWER(part_name) LIKE :search';
    binds.search = `%${req.query.search.toLowerCase()}%`;
  }
  const result = await connection.execute(`${query} ORDER BY part_name`, binds);
  res.json(result.rows);
}));

settingsRouter.post('/parts', withDb('parts insert', async (connection, req, res) => {
  const { part_name, part_code, part_category, unit_price, stock_quantity, min_stock_level } = req.body ?? {};
  if (!part_name) return res.status(400).json({ error: 'A name is required.' });
  await connection.execute(
    `INSERT INTO PARTS (part_id, part_name, part_code, part_category, unit_price, stock_quantity, min_stock_level)
     SELECT NVL(MAX(part_id), 0) + 1, :part_name, :part_code, :part_category, :unit_price, :stock_quantity, :min_stock_level
     FROM PARTS`,
    { part_name, part_code, part_category, unit_price, stock_quantity, min_stock_level }
  );
  res.status(201).json({ message: 'Row inserted' });
}));

settingsRouter.get('/employees', withDb('employees list', async (connection, req, res) => {
  const binds = {};
  let query = 'SELECT employee_id, employee_name, employee_code, designation, line_id, email, phone, joining_date, is_active FROM EMPLOYEES';
  if (req.query.search) {
    query += ' WHERE LOWER(employee_name) LIKE :search';
    binds.search = `%${req.query.search.toLowerCase()}%`;
  }
  const result = await connection.execute(`${query} ORDER BY employee_name`, binds);
  res.json(result.rows);
}));

settingsRouter.post('/employees', withDb('employees insert', async (connection, req, res) => {
  const { employee_name, employee_code, designation, line_id, email, phone, joining_date, is_active } = req.body ?? {};
  if (!employee_name) return res.status(400).json({ error: 'A name is required.' });
  await connection.execute(
    `INSERT INTO EMPLOYEES (employee_id, employee_name, employee_code, designation, line_id, email, phone, joining_date, is_active)
     SELECT NVL(MAX(employee_id), 0) + 1, :employee_name, :employee_code, :designation, :line_id, :email, :phone, :joining_date, :is_active
     FROM EMPLOYEES`,
    { employee_name, employee_code, designation, line_id, email: email || null, phone: phone || null, joining_date: joining_date || null, is_active }
  );
  res.status(201).json({ message: 'Row inserted' });
}));

settingsRouter.post('/auth/login', async (req, res) => {
  let connection;
  try {
    const { username, password } = req.body;

    connection = await getConnection();
    const result = await connection.execute(
      `SELECT user_id, username, password_hash, user_role, full_name
       FROM USERS
       WHERE LOWER(username) = LOWER(:username)`,
      { username }
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const row = result.rows[0];
    // row: [0:user_id, 1:username, 2:password_hash, 3:role, 4:full_name]

    const storedHash = row[2] || '';
    const isBcryptHash = /^\$2[aby]\$\d{2}\$/.test(storedHash);

    // bcrypt verification; legacy plaintext seed rows are accepted once and
    // transparently re-hashed so no credential stays in plaintext after first login.
    const valid = isBcryptHash
      ? await bcrypt.compare(password || '', storedHash)
      : typeof password === 'string' && password.length > 0 && password === storedHash;

    if (!valid) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    if (!isBcryptHash) {
      const upgraded = await bcrypt.hash(password, 12);
      await connection.execute(
        'UPDATE USERS SET password_hash = :hash WHERE user_id = :id',
        { hash: upgraded, id: row[0] }
      );
    }

    res.json({
      user_id:     row[0],
      username:    row[1],
      role:        row[3] || 'operator',
      displayName: row[4] || row[1],
    });

  } catch (err) {
    sendServerError(res, 'settings route', err);
  } finally {
    if (connection) await connection.close();
  }
});

settingsRouter.get('/defectcategory', withDb('defect categories list', async (connection, req, res) => {
  const result = await connection.execute('SELECT defect_id, defect_name, defect_severity, status FROM DEFECT_CATEGORIES');
  res.json(result.rows);
}));

settingsRouter.put('/employees/:id', withDb('employees update', async (connection, req, res) => {
  const { employee_name, employee_code, designation, line_id, email, phone, joining_date, is_active } = req.body;
  await connection.execute(
    `UPDATE EMPLOYEES SET
      employee_name = :employee_name,
      employee_code = :employee_code,
      designation   = :designation,
      line_id       = :line_id,
      email         = :email,
      phone         = :phone,
      joining_date  = :joining_date,
      is_active     = :is_active
    WHERE employee_id = :id`,
    {
      employee_name, employee_code, designation, line_id, is_active,
      email: email || null, phone: phone || null, joining_date: joining_date || null,
      id: Number(req.params.id),
    }
  );
  res.json({ message: 'Employee updated' });
}));

settingsRouter.put('/models/:id', withDb('models update', async (connection, req, res) => {
  const { model_name, model_type, base_price, model_code, description, isactive } = req.body;
  await connection.execute(
    `UPDATE CAR_MODELS SET
      model_name  = :model_name,
      model_type  = :model_type,
      base_price  = :base_price,
      model_code  = :model_code,
      description = :description,
      is_active   = :isactive
    WHERE model_id = :id`,
    { model_name, model_type, base_price, model_code, description: description || null, isactive, id: Number(req.params.id) }
  );
  res.json({ message: 'Model updated' });
}));

settingsRouter.put('/lines/:id', withDb('lines update', async (connection, req, res) => {
  const { line_name, line_type, status, daily_capacity } = req.body;
  await connection.execute( 
    `UPDATE PRODUCTION_LINES SET
      line_name      = :line_name,
      line_type      = :line_type,
      status         = :status,
      daily_capacity = :daily_capacity
    WHERE line_id = :id`,
    { line_name, line_type, status, daily_capacity, id: Number(req.params.id) }
  );
  res.json({ message: 'Line updated' });
}));

module.exports = settingsRouter;
