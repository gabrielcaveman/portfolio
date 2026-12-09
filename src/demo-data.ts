import { hashSecret } from "./crypto.ts";
import { iso, roundTo } from "./format.ts";

const LOCATIONS = [
  { id: "LOC-PROJ-01", zone: "Projetos", aisle: "P01", rack: "Bancada 1", slot: "01", label: "Projetos · Bancada 1 · 01" },
  { id: "LOC-CORTE-01", zone: "Corte", aisle: "C01", rack: "Estante A", slot: "01", label: "Corte · Estante A · 01" },
  { id: "LOC-CORTE-02", zone: "Corte", aisle: "C01", rack: "Estante A", slot: "02", label: "Corte · Estante A · 02" },
  { id: "LOC-MONT-01", zone: "Montagem", aisle: "M01", rack: "Bancada Norte", slot: "01", label: "Montagem · Bancada Norte · 01" },
  { id: "LOC-MONT-02", zone: "Montagem", aisle: "M01", rack: "Bancada Norte", slot: "02", label: "Montagem · Bancada Norte · 02" },
  { id: "LOC-ACAB-01", zone: "Acabamento", aisle: "A01", rack: "Estante B", slot: "01", label: "Acabamento · Estante B · 01" },
  { id: "LOC-ACAB-02", zone: "Acabamento", aisle: "A01", rack: "Estante B", slot: "02", label: "Acabamento · Estante B · 02" },
  { id: "LOC-EXP-01", zone: "Expedição", aisle: "E01", rack: "Pronto para envio", slot: "01", label: "Expedição · Pronto para envio · 01" },
  { id: "LOC-EXP-02", zone: "Expedição", aisle: "E01", rack: "Pronto para envio", slot: "02", label: "Expedição · Pronto para envio · 02" },
] as const;

const DEPARTMENTS: ReadonlyArray<readonly [string, readonly string[], number, number]> = [
  ["Projetos e engenharia", ["Projetista", "Desenhista técnico", "Engenheiro de produto"], 7, 3900],
  ["Produção e corte", ["Operador CNC", "Marceneiro", "Operador de seccionadora"], 14, 3250],
  ["Montagem e acabamento", ["Montador", "Lixador", "Pintor de móveis"], 12, 3050],
  ["Estoque e expedição", ["Estoquista", "Conferente", "Motorista"], 7, 2850],
  ["Comercial e administração", ["Vendedor técnico", "Assistente administrativo", "Supervisor"], 10, 4100],
];

const PRODUCTS = [
  { name: "Cozinha planejada linear", unit: "projeto 4 m", linear_m: 4.0, material: 4650, labor: 2380, waste: 0.07, overhead: 920, market_low: 10000, market_high: 16000, target_margin: 0.32, hours: 42 },
  { name: "Guarda-roupa planejado", unit: "projeto 2,4 m", linear_m: 2.4, material: 2540, labor: 1460, waste: 0.06, overhead: 590, market_low: 6000, market_high: 10080, target_margin: 0.32, hours: 27 },
  { name: "Closet planejado", unit: "projeto 3 m", linear_m: 3.0, material: 3260, labor: 1900, waste: 0.07, overhead: 730, market_low: 6000, market_high: 10500, target_margin: 0.32, hours: 34 },
  { name: "Painel de TV planejado", unit: "projeto 2 m", linear_m: 2.0, material: 1280, labor: 760, waste: 0.05, overhead: 420, market_low: 2800, market_high: 5000, target_margin: 0.32, hours: 14 },
  { name: "Home office planejado", unit: "projeto 2 m", linear_m: 2.0, material: 1830, labor: 1050, waste: 0.06, overhead: 480, market_low: 4400, market_high: 7200, target_margin: 0.32, hours: 19 },
  { name: "Gabinete de banheiro", unit: "projeto 1,2 m", linear_m: 1.2, material: 940, labor: 520, waste: 0.05, overhead: 300, market_low: 2160, market_high: 3600, target_margin: 0.32, hours: 9 },
] as const;

const ACCOUNTS = [
  ["ti-001", "producao01", "Operador de produção", "Produção", "Solicitante"],
  ["ti-002", "producao02", "Líder de produção", "Produção", "Solicitante"],
  ["ti-003", "adm01", "Assistente administrativo", "Administrativo", "Solicitante"],
  ["ti-004", "adm02", "Coordenação administrativa", "Administrativo", "Solicitante"],
  ["ti-005", "suporte01", "Analista de TI", "Tecnologia da Informação", "TI"],
] as const;

const AGES = [2.5, 7, 12, 19, 26, 31, 46, 4, 14, 55, 9, 22, 3, 36];
const STATUSES = ["Em projeto", "Em corte", "Em montagem", "Em acabamento", "Pronto para expedição"];

function q(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function utcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Fictional sample rows. Account passwords are random, hashed, and discarded. */
export async function buildSeedSql(now: Date): Promise<string> {
  const lines: string[] = [
    "DELETE FROM movements;",
    "DELETE FROM orders;",
    "DELETE FROM tickets;",
    "DELETE FROM ti_sessions;",
    "DELETE FROM it_accounts;",
    "DELETE FROM employees;",
    "DELETE FROM products;",
    "DELETE FROM monthly;",
    "DELETE FROM locations;",
  ];
  const employees: Array<{ salary: number; benefits: number; burden: number }> = [];
  let employeeNo = 1;
  for (const [dept, roles, count, base] of DEPARTMENTS) {
    for (let i = 0; i < count; i++) {
      const role = roles[i % roles.length] ?? roles[0];
      const bonus = role.includes("Supervisor") || role.includes("Engenheiro") ? 450 : 0;
      const salary = roundTo(base + ((i % 5) - 2) * 190 + bonus, 2);
      const benefits = roundTo(salary * 0.17, 2);
      employees.push({ salary, benefits, burden: 0.62 });
      lines.push(
        `INSERT INTO employees(id,department,role,base_salary,benefits,burden_rate) VALUES(${q(`SIM-${String(employeeNo).padStart(3, "0")}`)},${q(dept)},${q(role)},${salary},${benefits},0.62);`,
      );
      employeeNo += 1;
    }
  }
  for (const product of PRODUCTS) {
    lines.push(
      `INSERT INTO products(name,unit,linear_m,material,labor,waste,overhead,market_low,market_high,target_margin,hours) VALUES(${q(product.name)},${q(product.unit)},${product.linear_m},${product.material},${product.labor},${product.waste},${product.overhead},${product.market_low},${product.market_high},${product.target_margin},${product.hours});`,
    );
  }
  for (const loc of LOCATIONS) {
    lines.push(
      `INSERT INTO locations(id,zone,aisle,rack,slot,label) VALUES(${q(loc.id)},${q(loc.zone)},${q(loc.aisle)},${q(loc.rack)},${q(loc.slot)},${q(loc.label)});`,
    );
  }
  const payroll = employees.reduce((sum, e) => sum + e.salary + e.benefits + e.salary * e.burden, 0);
  for (let idx = 0; idx < 12; idx++) {
    const year = 2025 + Math.floor((11 + idx) / 12);
    const month = ((11 + idx) % 12) + 1;
    const label = `${year}-${String(month).padStart(2, "0")}`;
    const units = 72 + ((idx * 13) % 37);
    const completed = units - ((idx % 5) + 2);
    const sales = 650000 + ((idx * 43117) % 165000);
    const material = roundTo(sales * (0.295 + (idx % 4) * 0.009), 2);
    const fixed = roundTo(payroll * (1 + 0.004 * ((idx % 3) - 1)), 2);
    const overhead = roundTo(71000 + ((idx * 5183) % 21000), 2);
    const planHours = 22 * 8 * 3 * 22;
    const hours = roundTo(planHours * (0.79 + (idx % 5) * 0.025), 1);
    const waste = 0.055 + (idx % 4) * 0.006;
    lines.push(
      `INSERT INTO monthly(month,units,completed,sales,material_cost,fixed_cost,overhead,hours,plan_hours,waste_rate) VALUES(${q(label)},${units},${completed},${sales},${material},${fixed},${overhead},${hours},${planHours},${waste});`,
    );
  }
  for (let n = 1; n <= 28; n++) {
    const product = PRODUCTS[(n * 3) % PRODUCTS.length];
    const loc = LOCATIONS[(n * 5) % LOCATIONS.length];
    const ageHours = AGES[n % AGES.length] ?? 0;
    const created = new Date(now.getTime() - ((4 + (n % 19)) * 86_400_000 + ((n * 3) % 18) * 3_600_000));
    const lastMove = new Date(now.getTime() - ageHours * 3_600_000);
    const due = new Date(now.getTime() + (3 + (n % 18)) * 86_400_000);
    const status = STATUSES[n % STATUSES.length] ?? STATUSES[0];
    const value = roundTo((product.material * (1 + product.waste) + product.labor + product.overhead) / (1 - product.target_margin), 2);
    const orderId = `PED-26-${String(n).padStart(4, "0")}`;
    const priority = n % 6 === 0 ? "Alta" : "Normal";
    lines.push(
      `INSERT INTO orders(id,client,product,status,value,due,location_id,created,last_move,priority) VALUES(${q(orderId)},${q(`Cliente simulado ${String(n).padStart(2, "0")}`)},${q(product.name)},${q(status)},${value},${q(utcDate(due))},${q(loc.id)},${q(iso(created))},${q(iso(lastMove))},${q(priority)});`,
    );
    lines.push(
      `INSERT INTO movements(order_id,from_location,to_location,moved_at,note) VALUES(${q(orderId)},NULL,${q(loc.id)},${q(iso(lastMove))},${q("Posição inicial simulada")});`,
    );
  }
  const stamp = iso(now);
  for (const [id, username, name, dept, role] of ACCOUNTS) {
    const password = bytesToUrl(crypto.getRandomValues(new Uint8Array(20)));
    const passwordHash = await hashSecret(password);
    lines.push(
      `INSERT INTO it_accounts(id,username,display_name,department,role,active,password_hash,created,updated) VALUES(${q(id)},${q(username)},${q(name)},${q(dept)},${q(role)},1,${q(passwordHash)},${q(stamp)},${q(stamp)});`,
    );
  }
  return lines.join("\n");
}

function bytesToUrl(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function seedDemo(db: D1Database, now: Date): Promise<void> {
  await db.exec(await buildSeedSql(now));
}
