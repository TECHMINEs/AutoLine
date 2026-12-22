import { SAMPLE_DATA } from './sampleData';

// Every method returns the same shape as the Express route it stands in for: rows are arrays
// in the column order the pages read by position.

const STORAGE_KEY = 'autoline_demo_state_v2';

const isoDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// The sample rows carry no dates and a flat cost, so they are spread over the last two weeks
// and priced from the parts list, exactly as backend/init_db.js does.
function withDates(data) {
  data.daily_production.forEach((r) => { r.production_date ??= isoDay((r.production_id - 1) % 14); });
  data.parts_usage.forEach((r) => {
    r.usage_date ??= isoDay((r.usage_id - 1) % 14);
    r.unit_price = data.parts.find((p) => p.part_id === r.part_id)?.unit_price ?? r.unit_price;
    r.total_cost = r.quantity_used * r.unit_price;
  });
  data.quality_testing.forEach((r) => {
    r.test_date ??= isoDay((r.test_id - 1) % 14);
    r.shift ??= ['Night', 'Morning', 'Afternoon'][r.test_id % 3];
  });
  return data;
}

const nextId = (rows, key) => Math.max(0, ...rows.map((r) => r[key] || 0)) + 1;
const byNewest = (dateKey, idKey) => (a, b) => b[dateKey].localeCompare(a[dateKey]) || b[idKey] - a[idKey];
const byName = (key) => (a, b) => a[key].localeCompare(b[key]);
const lineName = (id) => state.production_lines.find((l) => l.line_id === id)?.line_name ?? `Line ${id}`;
const modelName = (id) => state.car_models.find((m) => m.model_id === id)?.model_name ?? `Model ${id}`;

function getInitialState() {
  const saved = sessionStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      return JSON.parse(saved);
    } catch {
      // fallback
    }
  }
  return withDates(JSON.parse(JSON.stringify(SAMPLE_DATA)));
}

let state = getInitialState();

function persist() {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn('Unable to persist demo state:', e);
  }
}

export const demoAdapter = {
  isDemo: true,

  async login(username, password) {
    const user = state.users.find(
      (u) => u.username?.toLowerCase() === username?.trim()?.toLowerCase()
    );
    if (!user) {
      // allow default demo fallback for any demo test
      if (username === 'admin' || !username) {
        return {
          data: {
            user_id: 1,
            username: 'admin',
            displayName: 'System Admin (Demo)',
            role: 'admin',
          },
        };
      }
      throw { response: { status: 401, data: { error: 'Invalid username or password. Try admin / admin' } } };
    }
    return {
      data: {
        user_id: user.user_id,
        username: user.username,
        displayName: user.full_name,
        role: user.user_role || 'admin',
      },
    };
  },

  async getTotalProduction() {
    const total = state.daily_production.reduce((acc, row) => acc + (Number(row.quantity_produced) || 0), 0);
    return { data: { total_production: total } };
  },

  async getTotalCost() {
    const total = state.parts_usage.reduce((acc, row) => acc + (Number(row.total_cost) || 0), 0);
    return { data: { total_cost: Math.round(total) } };
  },

  async getDefectRate() {
    const count = state.quality_testing.length || 1;
    const sum = state.quality_testing.reduce((acc, row) => acc + (Number(row.defect_percentage) || 0), 0);
    const avg = (sum / count).toFixed(2);
    return { data: { defect_rate: parseFloat(avg) } };
  },

  async getProductionTrend() {
    const unitsOn = (day) => state.daily_production
      .filter((r) => r.production_date.slice(0, 10) === day)
      .reduce((sum, r) => sum + (Number(r.quantity_produced) || 0), 0);
    const today = unitsOn(isoDay(0));
    const yesterday = unitsOn(isoDay(1));
    const trend = yesterday ? Math.round(((today - yesterday) / yesterday) * 1000) / 10 : 0;
    return { data: { today, yesterday, trend, direction: today >= yesterday ? 'UP' : 'DOWN' } };
  },

  async getDailyProduction(search = '') {
    const q = search.toLowerCase();
    const rows = [...state.daily_production]
      .sort(byNewest('production_date', 'production_id'))
      .map((r) => [
        r.production_id, r.production_date.slice(0, 10), lineName(r.line_id), modelName(r.model_id),
        r.quantity_produced, r.shift,
      ])
      .filter((r) => !q || [r[2], r[3], r[5]].some((c) => String(c ?? '').toLowerCase().includes(q)));
    return { data: rows };
  },

  async postDailyProduction(payload) {
    const production_id = nextId(state.daily_production, 'production_id');
    state.daily_production.push({ ...payload, production_id });
    persist();
    return { data: { message: 'Production record saved', production_id } };
  },

  async getParts(search = '') {
    const q = search.toLowerCase();
    const rows = [...state.parts]
      .filter((p) => !q || p.part_name.toLowerCase().includes(q))
      .sort(byName('part_name'))
      .map((p) => [
        p.part_id, p.part_name, p.part_code, p.part_category, p.unit_price, p.stock_quantity,
        p.min_stock_level, p.last_updated,
      ]);
    return { data: rows };
  },

  async getPartsSummary() {
    return {
      data: {
        total_parts: state.parts.length,
        total_inventory_value: state.parts.reduce((sum, p) => sum + p.unit_price * p.stock_quantity, 0),
        low_stock_count: state.parts.filter((p) => p.stock_quantity > 0 && p.stock_quantity < p.min_stock_level).length,
        out_of_stock_count: state.parts.filter((p) => p.stock_quantity === 0).length,
      },
    };
  },

  async bulkUpdateParts(updates) {
    updates.forEach(({ part_id, type, quantity }) => {
      const part = state.parts.find((p) => p.part_id === Number(part_id));
      if (!part) return;
      const qty = Number(quantity);
      if (type === 'ADD') part.stock_quantity += qty;
      else if (type === 'SUBTRACT') part.stock_quantity = Math.max(0, part.stock_quantity - qty);
      else part.stock_quantity = qty;
      part.last_updated = new Date().toISOString();
    });
    persist();
    return { data: { message: 'Bulk update successful' } };
  },

  async placeOrder(items) {
    items.forEach((item) => {
      const part = state.parts.find((p) => p.part_id === Number(item.part_id));
      if (!part) return;
      part.stock_quantity += Number(item.quantity);
      part.last_updated = new Date().toISOString();
    });
    persist();
    return { data: { total_cost: items.reduce((sum, i) => sum + i.quantity * i.unit_price, 0), items } };
  },

  async getPartsUsage() {
    const rows = [...state.parts_usage].sort(byNewest('usage_date', 'usage_id')).map((u) => [
      u.usage_id, u.usage_date.slice(0, 10),
      state.parts.find((p) => p.part_id === u.part_id)?.part_name ?? `Part ${u.part_id}`,
      u.quantity_used, u.total_cost, lineName(u.line_id),
    ]);
    return { data: rows };
  },

  async postPartsUsage(payload) {
    state.parts_usage.push({
      ...payload,
      usage_id: nextId(state.parts_usage, 'usage_id'),
      total_cost: payload.quantity_used * payload.unit_price,
    });
    persist();
    return { data: { message: 'Parts usage logged' } };
  },

  async getQualityTests() {
    const rows = [...state.quality_testing].sort(byNewest('test_date', 'test_id')).map((q) => [
      q.test_id, q.test_date.slice(0, 10), lineName(q.line_id), modelName(q.model_id), q.production_id,
      q.cars_tested, q.cars_passed, q.cars_failed, q.defect_percentage, q.inspector_id, q.shift, q.notes,
    ]);
    return { data: rows };
  },

  async postQualityTest(payload) {
    const cars_failed = payload.cars_tested - payload.cars_passed;
    state.quality_testing.push({
      ...payload,
      test_id: nextId(state.quality_testing, 'test_id'),
      cars_failed,
      defect_percentage: Number(((cars_failed / payload.cars_tested) * 100).toFixed(2)),
    });
    persist();
    return { data: { message: 'Quality test recorded' } };
  },

  async getQualitySummary() {
    const summarise = (key, nameOf) => {
      const groups = new Map();
      state.quality_testing.forEach((q) => groups.set(q[key], [...(groups.get(q[key]) ?? []), q]));
      return [...groups].map(([id, tests]) => [
        nameOf(id),
        Number((tests.reduce((sum, t) => sum + t.defect_percentage, 0) / tests.length).toFixed(2)),
        tests.length,
        tests.reduce((sum, t) => sum + t.cars_failed, 0),
      ]).sort((a, b) => b[1] - a[1]);
    };
    return { data: { by_line: summarise('line_id', lineName), by_model: summarise('model_id', modelName) } };
  },

  async getDropdownLines() {
    return {
      data: state.production_lines.filter((l) => l.status === 'Active').sort(byName('line_name'))
        .map((l) => [l.line_id, l.line_name]),
    };
  },

  async getDropdownModels() {
    return {
      data: state.car_models.filter((m) => m.is_active === 'Y').sort(byName('model_name'))
        .map((m) => [m.model_id, m.model_name]),
    };
  },

  async getLines() {
    return { data: state.production_lines.map((l) => [l.line_id, l.line_name, l.line_type, l.status, l.daily_capacity]) };
  },

  async postLine(data) {
    const newId = (state.production_lines.length ? Math.max(...state.production_lines.map(l => l.line_id || 0)) : 0) + 1;
    state.production_lines.push({ line_id: newId, ...data });
    persist();
    return { data: { message: 'Line added', id: newId } };
  },

  async putLine(id, data) {
    const line = state.production_lines.find((l) => l.line_id === Number(id));
    if (line) Object.assign(line, data);
    persist();
    return { data: { message: 'Line updated' } };
  },

  async getModels(search = '') {
    const q = search.toLowerCase();
    const rows = state.car_models.filter((m) => !q || m.model_name.toLowerCase().includes(q)).sort(byName('model_name'))
      .map((m) => [m.model_id, m.model_name, m.model_type, m.base_price, m.model_code, m.description, m.is_active]);
    return { data: rows };
  },

  async postModel({ isactive, ...data }) {
    state.car_models.push({ ...data, is_active: isactive, model_id: nextId(state.car_models, 'model_id') });
    persist();
    return { data: { message: 'Model added' } };
  },

  async putModel(id, { isactive, ...data }) {
    const model = state.car_models.find((m) => m.model_id === Number(id));
    if (model) Object.assign(model, data, { is_active: isactive });
    persist();
    return { data: { message: 'Model updated' } };
  },

  async getEmployees(search = '') {
    const q = search.toLowerCase();
    const rows = state.employees.filter((e) => !q || e.employee_name.toLowerCase().includes(q)).sort(byName('employee_name'))
      .map((e) => [
        e.employee_id, e.employee_name, e.employee_code, e.designation, e.line_id, e.email, e.phone,
        e.joining_date, e.is_active,
      ]);
    return { data: rows };
  },

  async postEmployee(data) {
    const newId = (state.employees.length ? Math.max(...state.employees.map(e => e.employee_id || 0)) : 0) + 1;
    state.employees.push({ employee_id: newId, ...data });
    persist();
    return { data: { message: 'Employee added', id: newId } };
  },

  async putEmployee(id, data) {
    const emp = state.employees.find((e) => e.employee_id === Number(id));
    if (emp) Object.assign(emp, data);
    persist();
    return { data: { message: 'Employee updated' } };
  },

  async getDefectCategories() {
    return { data: state.defect_categories.map((d) => [d.defect_id, d.defect_name, d.defect_severity, d.status]) };
  },
};
