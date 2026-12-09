import { roundTo } from "./http";

const BENCHMARK = {
  title: "Cozinha planejada linear · intermediário · 4 m",
  low: 10000,
  high: 16000,
  reference: 12500,
  source: "Vanthos · nov/2026",
  url: "https://vanthos.com.br/quanto-custa-moveis-planejados",
  excludes: "pedra, eletrodomésticos e obra",
  note: "Faixa pública estimativa nacional; varia por projeto e região.",
};

export async function getOverview(db: D1Database): Promise<Record<string, unknown> | null> {
  const countRow = await db.prepare("SELECT COUNT(*) AS n FROM employees").first<{ n: number }>();
  if (!countRow?.n) return null;
  const [monthRes, monthlyRes, ordersRes, employeesRes, productsRes, locationsRes, payrollRes, countsRes] = await db.batch([
    db.prepare("SELECT * FROM monthly ORDER BY month DESC LIMIT 1"),
    db.prepare("SELECT * FROM monthly ORDER BY month"),
    db.prepare("SELECT o.*, l.zone, l.aisle, l.rack, l.slot, l.label AS location_label FROM orders o LEFT JOIN locations l ON l.id = o.location_id ORDER BY o.due"),
    db.prepare("SELECT * FROM employees ORDER BY department, id"),
    db.prepare("SELECT * FROM products"),
    db.prepare("SELECT * FROM locations ORDER BY zone, aisle, rack, slot"),
    db.prepare("SELECT SUM(base_salary) AS base, SUM(benefits) AS benefits, SUM(base_salary * burden_rate) AS burden FROM employees"),
    db.prepare("SELECT department, COUNT(*) AS n FROM employees GROUP BY department"),
  ]);
  const payroll = payrollRes.results[0] as { base: number; benefits: number; burden: number };
  const base = roundTo(Number(payroll.base), 2);
  const benefits = roundTo(Number(payroll.benefits), 2);
  const burden = roundTo(Number(payroll.burden), 2);
  const products = productsRes.results.map((row) => {
    const p = row as Record<string, number>;
    const unitCost = roundTo(p.material * (1 + p.waste) + p.labor + p.overhead, 2);
    return {
      ...(row as Record<string, unknown>),
      unit_cost: unitCost,
      suggested_price: roundTo(unitCost / (1 - p.target_margin), 2),
      market_mid: roundTo((p.market_low + p.market_high) / 2, 2),
    };
  });
  const counts: Record<string, number> = {};
  for (const row of countsRes.results) {
    const item = row as { department: string; n: number };
    counts[item.department] = item.n;
  }
  return {
    month: monthRes.results[0] ?? null,
    monthly: monthlyRes.results,
    products,
    orders: ordersRes.results,
    locations: locationsRes.results,
    employees: employeesRes.results.map((row) => {
      const e = row as { base_salary: number; benefits: number; burden_rate: number };
      return { ...(row as Record<string, unknown>), total_cost: roundTo(e.base_salary + e.benefits + e.base_salary * e.burden_rate, 2) };
    }),
    employee_count: countRow.n,
    payroll: { base, benefits, burden, total: roundTo(base + benefits + burden, 2) },
    department_counts: counts,
    benchmark: BENCHMARK,
    simulation: true,
  };
}
