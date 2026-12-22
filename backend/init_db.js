const { open } = require('sqlite');
const sqlite3 = require('sqlite3');
const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, 'database.sqlite');
const SCHEMA_PATH = path.join(__dirname, '../database_schema.sql');

/** Translates the Oracle schema and seed script into statements SQLite accepts. */
function toSqliteStatements(schema) {
    return schema
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/--.*$/gm, '')
        .replace(/BEGIN[\s\S]*?END;/gi, '')
        .replace(/\//g, '')
        .replace(/CREATE SEQUENCE.*?;/gi, '')
        .replace(/VARCHAR2/gi, 'TEXT')
        .replace(/VARCHAR/gi, 'TEXT')
        .replace(/NUMBER\(\s*\d+\s*,\s*\d+\s*\)/gi, 'NUMERIC')
        .replace(/NUMBER/gi, 'INTEGER')
        .replace(/SYSTIMESTAMP/gi, 'CURRENT_TIMESTAMP')
        .replace(/SYSDATE/gi, 'CURRENT_TIMESTAMP')
        .replace(/TO_DATE\('([^']+)',\s*'[^']+'\)/gi, "'$1'")
        .split(';')
        .map((q) => q.trim())
        .filter((q) => q.length > 0 && !q.startsWith('COMMIT') && !q.startsWith('DECLARE'));
}

// The seed rows carry no dates and a flat cost. Spread them over the last two weeks and price
// each part correctly, so the trend, history and cost figures have something real to show.
const SEED_DATES = `
    UPDATE DAILY_PRODUCTION SET production_date = DATE('now', '-' || ((production_id - 1) % 14) || ' days') WHERE production_date IS NULL;
    UPDATE PARTS_USAGE SET usage_date = DATE('now', '-' || ((usage_id - 1) % 14) || ' days') WHERE usage_date IS NULL;
    UPDATE PARTS_USAGE SET unit_price = (SELECT p.unit_price FROM PARTS p WHERE p.part_id = PARTS_USAGE.part_id);
    UPDATE PARTS_USAGE SET total_cost = quantity_used * unit_price;
    UPDATE QUALITY_TESTING SET
        test_date = DATE('now', '-' || ((test_id - 1) % 14) || ' days'),
        shift = CASE test_id % 3 WHEN 0 THEN 'Night' WHEN 1 THEN 'Morning' ELSE 'Afternoon' END
    WHERE test_date IS NULL;
`;

async function openDatabase() {
    return open({ filename: DB_PATH, driver: sqlite3.Database });
}

async function applySchema(db) {
    await db.exec('PRAGMA foreign_keys = OFF;');
    let failed = 0;
    for (const query of toSqliteStatements(fs.readFileSync(SCHEMA_PATH, 'utf8'))) {
        try {
            await db.exec(query);
        } catch (e) {
            failed += 1;
            console.error('Failed on query:', query);
            console.error('Error:', e.message);
        }
    }
    return failed;
}

/** Creates and seeds the database only when it has no tables. Existing data is never touched. */
async function ensureDatabase() {
    const db = await openDatabase();
    try {
        const { tables } = await db.get("SELECT COUNT(*) AS tables FROM sqlite_master WHERE type = 'table'");
        if (tables > 0) return false;
        const failed = await applySchema(db);
        if (failed > 0) throw new Error(`${failed} seed statement(s) failed`);
        await db.exec(SEED_DATES);
        console.log('[database] Created database.sqlite with the seed data');
        return true;
    } finally {
        await db.close();
    }
}

/** Destructive: deletes the current database and seeds a new one. */
async function resetDatabase() {
    if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
    await ensureDatabase();
}

module.exports = { ensureDatabase, resetDatabase };

if (require.main === module) {
    resetDatabase()
        .then(() => console.log('Seeding complete.'))
        .catch((err) => {
            console.error('Seeding failed:', err.message);
            process.exitCode = 1;
        });
}
