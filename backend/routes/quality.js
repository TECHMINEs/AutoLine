const express = require('express');
const { withDb, wholeNumbers } = require('../utils/http');

const qualityRouter = express.Router();

qualityRouter.post('/qualitytest', withDb('quality test insert', async (connection, req, res) => {
  const { test_date, line_id, model_id, production_id, inspector_id, shift, notes } = req.body ?? {};
  const tested = Number(req.body?.cars_tested);
  const passed = Number(req.body?.cars_passed);
  const valid = test_date
    && wholeNumbers(req.body, ['line_id', 'model_id', 'cars_tested'], 1)
    && wholeNumbers(req.body, ['cars_passed'])
    && passed <= tested;
  if (!valid) {
    return res.status(400).json({ error: 'A date, line, model and cars tested are required, and cars passed cannot exceed cars tested.' });
  }

  const failed = tested - passed;
  await connection.execute(
    `INSERT INTO QUALITY_TESTING
       (test_id, test_date, line_id, model_id, production_id, cars_tested, cars_passed, cars_failed, defect_percentage, inspector_id, shift, notes)
     SELECT NVL(MAX(test_id), 0) + 1, TO_DATE(:test_date, 'YYYY-MM-DD'), :line_id, :model_id, :production_id,
            :cars_tested, :cars_passed, :cars_failed, :defect_percentage, :inspector_id, :shift, :notes
     FROM QUALITY_TESTING`,
    {
      test_date, line_id, model_id, production_id: production_id || null,
      cars_tested: tested, cars_passed: passed, cars_failed: failed,
      defect_percentage: Number(((failed / tested) * 100).toFixed(2)),
      inspector_id: inspector_id || null, shift: shift || null, notes: notes || '',
    }
  );
  res.status(201).json({ message: 'Quality test recorded' });
}));

qualityRouter.get('/qualitytest', withDb('quality test list', async (connection, req, res) => {
  const result = await connection.execute(`
    SELECT q.test_id, q.test_date, l.line_name, m.model_name, q.production_id, q.cars_tested, q.cars_passed,
           q.cars_failed, q.defect_percentage, q.inspector_id, q.shift, q.notes
    FROM QUALITY_TESTING q
    LEFT JOIN PRODUCTION_LINES l ON q.line_id = l.line_id
    LEFT JOIN CAR_MODELS m ON q.model_id = m.model_id
    ORDER BY q.test_date DESC, q.test_id DESC`);
  res.json(result.rows);
}));

qualityRouter.get('/qualitytest/summary', withDb('quality summary', async (connection, req, res) => {
  const summary = (name, table, key) => connection.execute(`
    SELECT t.${name}, ROUND(AVG(q.defect_percentage), 2) AS avg_defect, COUNT(*) AS test_count, SUM(q.cars_failed) AS total_failed
    FROM QUALITY_TESTING q
    JOIN ${table} t ON q.${key} = t.${key}
    GROUP BY t.${name}
    ORDER BY avg_defect DESC`);

  const byLine = await summary('line_name', 'PRODUCTION_LINES', 'line_id');
  const byModel = await summary('model_name', 'CAR_MODELS', 'model_id');
  res.json({ by_line: byLine.rows, by_model: byModel.rows });
}));

module.exports = qualityRouter;
