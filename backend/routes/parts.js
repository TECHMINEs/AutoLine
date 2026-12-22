const { sendServerError, withDb, wholeNumbers } = require('../utils/http');
const express = require('express');
const PDFDocument = require('pdfkit');
const partsusageRouter = express.Router();
const {getConnection} = require('../db');

partsusageRouter.get('/partsusage', withDb('parts usage list', async (connection, req, res) => {
  const result = await connection.execute(`
    SELECT pu.usage_id, pu.usage_date, p.part_name, pu.quantity_used, pu.total_cost, l.line_name
    FROM PARTS_USAGE pu
    JOIN PARTS p ON pu.part_id = p.part_id
    JOIN PRODUCTION_LINES l ON pu.line_id = l.line_id
    ORDER BY pu.usage_date DESC, pu.usage_id DESC`);
  res.json(result.rows);
}));

partsusageRouter.post('/partsusage', withDb('parts usage insert', async (connection, req, res) => {
  const { usage_date, part_id, quantity_used, unit_price, line_id, production_id } = req.body ?? {};
  if (!usage_date || !wholeNumbers(req.body, ['part_id', 'line_id', 'quantity_used'], 1) || !(Number(unit_price) >= 0)) {
    return res.status(400).json({ error: 'A date, part, line, unit price and whole quantity above zero are required.' });
  }
  await connection.execute(
    `INSERT INTO PARTS_USAGE
       (usage_id, usage_date, part_id, quantity_used, unit_price, total_cost, line_id, production_id)
     VALUES
       (seq_usage.NEXTVAL, TO_DATE(:usage_date, 'YYYY-MM-DD'), :part_id, :quantity_used, :unit_price, :total_cost, :line_id, :production_id)`,
    { usage_date, part_id, quantity_used, unit_price, total_cost: quantity_used * unit_price, line_id, production_id: production_id || null }
  );
  res.status(201).json({ message: 'Parts usage logged' });
}));

partsusageRouter.get('/parts/summary', async (req, res) => {
    let connection;

    try {
        connection = await getConnection();

        const result = await connection.execute(`
            SELECT
                COUNT(*) AS total_parts,
                NVL(SUM(unit_price * stock_quantity), 0) AS total_inventory_value,

                SUM(CASE 
                    WHEN stock_quantity < min_stock_level AND stock_quantity > 0 
                    THEN 1 ELSE 0 
                END) AS low_stock_count,

                SUM(CASE 
                    WHEN stock_quantity = 0 
                    THEN 1 ELSE 0 
                END) AS out_of_stock_count

            FROM PARTS
        `);

        const row = result.rows[0];

        res.json({
            total_parts: row[0],
            total_inventory_value: row[1],
            low_stock_count: row[2],
            out_of_stock_count: row[3]
        });

    } catch (err) {
        sendServerError(res, 'Error fetching parts summary', err);

    } finally {
        if (connection) await connection.close();
    }
});


partsusageRouter.post('/parts/bulk-update', async (req, res) => {
    let connection;

    try {
        const { updates } = req.body;

        const VALID_TYPES = ['ADD', 'SUBTRACT', 'SET'];
        const invalid = !Array.isArray(updates) || updates.length === 0 || updates.some(u =>
            !VALID_TYPES.includes(u?.type) || !Number.isInteger(Number(u?.quantity)) || Number(u.quantity) < 0 || u?.part_id == null);
        if (invalid) {
            return res.status(400).json({ error: 'Each update needs a part_id, a type (ADD, SUBTRACT or SET) and a non-negative whole quantity.' });
        }

        connection = await getConnection();
        // All-or-nothing: a failure part-way through must not leave stock half-updated
        await connection.begin();

        for (let item of updates) {

            let query = "";
            
            if (item.type === "ADD") {
                query = `
                    UPDATE PARTS 
                    SET stock_quantity = stock_quantity + :qty
                    WHERE part_id = :id
                `;
            }

            else if (item.type === "SUBTRACT") {
                query = `
                    UPDATE PARTS 
                    SET stock_quantity = MAX(stock_quantity - :qty, 0)
                    WHERE part_id = :id
                `;
            }

            else if (item.type === "SET") {
                query = `
                    UPDATE PARTS 
                    SET stock_quantity = :qty
                    WHERE part_id = :id
                `;
            }

            await connection.execute(query, {
                qty: item.quantity,
                id: item.part_id
            });
        }

        await connection.commit();

        res.json({ message: "Bulk update successful" });

    } catch (err) {
        if (connection) {
            try { await connection.rollback(); } catch { /* connection already unusable */ }
        }
        sendServerError(res, 'Bulk update error', err);

    } finally {
        if (connection) await connection.close();
    }
});

// Prices the order and adds the ordered quantities to stock.
partsusageRouter.post('/parts/order', async (req, res) => {
    let connection;
    try {
        const { items } = req.body;

        if (!items || items.length === 0) {
            return res.status(400).json({ error: 'No items in order' });
        }

        let total = 0;
        items.forEach(item => {
            total += item.quantity * item.unit_price;
        });

        connection = await getConnection();
        await connection.begin();

        for (const item of items) {
            await connection.execute(
                `UPDATE PARTS
                 SET stock_quantity = stock_quantity + :qty,
                     last_updated   = SYSDATE
                 WHERE part_id = :id`,
                { qty: item.quantity, id: item.part_id }
            );
        }

        await connection.commit();

        res.json({ total_cost: total, items });

    } catch (err) {
        if (connection) {
            try { await connection.rollback(); } catch { /* connection already unusable */ }
        }
        sendServerError(res, 'parts route', err);
    } finally {
        if (connection) await connection.close();
    }
});

partsusageRouter.post('/parts/order/pdf', (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (items.length === 0) return res.status(400).json({ error: 'No items in order' });

  // The built-in PDF fonts have no rupee sign, so amounts are written as Rs.
  const money = (v) => `Rs. ${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  res.setHeader('Content-Type', 'application/pdf');
  doc.pipe(res);

  const columns = [
    { title: 'Part', x: 50, width: 230 },
    { title: 'Qty', x: 280, width: 50, align: 'right' },
    { title: 'Unit price', x: 335, width: 100, align: 'right' },
    { title: 'Amount', x: 440, width: 105, align: 'right' },
  ];
  const row = (cells, bold) => {
    if (doc.y > 760) doc.addPage();
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10);
    columns.forEach((c, i) => doc.text(String(cells[i] ?? ''), c.x, y, { width: c.width, align: c.align, lineBreak: false }));
    doc.y = y + 20;
  };
  const rule = () => {
    doc.moveTo(50, doc.y - 4).lineTo(545, doc.y - 4).strokeColor('#999').lineWidth(0.5).stroke();
    doc.y += 4;
  };

  doc.font('Helvetica-Bold').fontSize(20).text('AutoLine parts order');
  doc.font('Helvetica').fontSize(10).fillColor('#555').text(new Date().toLocaleDateString('en-IN', { dateStyle: 'long' }));
  doc.fillColor('#000').moveDown(1.5);

  row(columns.map((c) => c.title), true);
  rule();
  let total = 0;
  for (const item of items) {
    const amount = Number(item.quantity) * Number(item.unit_price);
    total += amount;
    row([item.part_name || `Part ${item.part_id}`, item.quantity, money(item.unit_price), money(amount)]);
  }
  rule();
  row(['Total', '', '', money(total)], true);
  doc.end();
});

module.exports = partsusageRouter;
