const express = require('express');
const { withDb, wholeNumbers } = require('../utils/http');

const productionRouter = express.Router();

productionRouter.get('/dailyproduction', withDb('daily production list', async (connection, req, res) => {
  let query = `
    SELECT p.production_id, p.production_date, l.line_name, m.model_name, p.quantity_produced, p.shift
    FROM DAILY_PRODUCTION p
    JOIN PRODUCTION_LINES l ON p.line_id = l.line_id
    JOIN CAR_MODELS m ON p.model_id = m.model_id
    WHERE 1=1`;
  const binds = {};

  if (req.query.search) {
    query += `
      AND (LOWER(m.model_name) LIKE :search OR LOWER(l.line_name) LIKE :search OR LOWER(p.shift) LIKE :search)`;
    binds.search = `%${req.query.search.toLowerCase()}%`;
  }

  query += ' ORDER BY p.production_date DESC, p.production_id DESC';
  const result = await connection.execute(query, binds);
  res.json(result.rows);
}));

// Saves the run and the parts it consumed (from the bill of materials) in one transaction.
productionRouter.post('/dailyproduction', withDb('daily production insert', async (connection, req, res) => {
  const { production_date, line_id, model_id, quantity_produced, shift, supervisor_id, notes } = req.body ?? {};
  if (!production_date || !wholeNumbers(req.body, ['line_id', 'model_id', 'quantity_produced'], 1)) {
    return res.status(400).json({ error: 'A date, line, model and whole quantity above zero are required.' });
  }

  await connection.begin();
  const next = await connection.execute('SELECT NVL(MAX(production_id), 0) + 1 FROM DAILY_PRODUCTION');
  const production_id = next.rows[0][0];

  await connection.execute(
    `INSERT INTO DAILY_PRODUCTION
       (production_id, production_date, line_id, model_id, quantity_produced, shift, supervisor_id, notes, created_at)
     VALUES
       (:production_id, TO_DATE(:production_date, 'YYYY-MM-DD'), :line_id, :model_id, :quantity_produced, :shift, :supervisor_id, :notes, SYSTIMESTAMP)`,
    {
      production_id, production_date, line_id, model_id, quantity_produced,
      shift: shift || null, supervisor_id: supervisor_id || null, notes: notes || '',
    }
  );

  const usage = await connection.execute(
    `INSERT INTO PARTS_USAGE
       (usage_id, usage_date, part_id, quantity_used, unit_price, total_cost, line_id, production_id)
     SELECT (SELECT NVL(MAX(usage_id), 0) FROM PARTS_USAGE) + ROW_NUMBER() OVER (ORDER BY b.bom_id),
            TO_DATE(:production_date, 'YYYY-MM-DD'), b.part_id, b.quantity_per_car * :quantity_produced, p.unit_price,
            b.quantity_per_car * :quantity_produced * p.unit_price, :line_id, :production_id
     FROM BILL_OF_MATERIALS b JOIN PARTS p ON b.part_id = p.part_id
     WHERE b.model_id = :model_id`,
    { production_date, quantity_produced, line_id, production_id, model_id }
  );
  await connection.commit();

  res.status(201).json({ message: 'Production record saved', production_id, parts_logged: usage.rowsAffected });
}));

module.exports = productionRouter;
