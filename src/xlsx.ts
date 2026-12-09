import { roundTo } from "./http";

type Cell = string | number;
type Sheet = { name: string; headers: string[]; rows: Cell[][]; widths?: number[] };

function xml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function columnName(index: number): string {
  let n = index + 1;
  let name = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function zipStore(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const local = new Uint8Array(30 + name.length + file.data.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(8, 0, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, file.data.length, true);
    view.setUint32(22, file.data.length, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(file.data, 30 + name.length);
    locals.push(local);
    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, file.data.length, true);
    centralView.setUint32(24, file.data.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const centralDir = concat(centrals);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralDir.length, true);
  endView.setUint32(16, offset, true);
  return concat([...locals, centralDir, end]);
}

function worksheet(sheet: Sheet): string {
  const lastCol = columnName(sheet.headers.length - 1);
  const lastRow = sheet.rows.length + 1;
  const cols = sheet.headers
    .map((_, index) => `<col min="${index + 1}" max="${index + 1}" width="${sheet.widths?.[index] ?? 22}" customWidth="1"/>`)
    .join("");
  const header = sheet.headers
    .map((header, index) => `<c r="${columnName(index)}1" t="inlineStr" s="1"><is><t xml:space="preserve">${xml(header)}</t></is></c>`)
    .join("");
  const body = sheet.rows
    .map((row, rowIndex) => {
      const excelRow = rowIndex + 2;
      const style = excelRow % 2 === 0 ? ` s="2"` : "";
      const cells = row
        .map((value, index) => {
          const ref = `${columnName(index)}${excelRow}`;
          if (typeof value === "number") return `<c r="${ref}"${style}><v>${value}</v></c>`;
          return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
        })
        .join("");
      return `<row r="${excelRow}">${cells}</row>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <cols>${cols}</cols>
  <sheetData><row r="1">${header}</row>${body}</sheetData>
  <autoFilter ref="A1:${lastCol}${lastRow}"/>
</worksheet>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF234B3E"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7F0EA"/></patternFill></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" applyFill="1"/></cellXfs>
</styleSheet>`;

export function workbook(sheets: Sheet[]): Uint8Array {
  const encoder = new TextEncoder();
  const files: Array<{ name: string; data: Uint8Array }> = [];
  const overrides = sheets
    .map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join("");
  files.push({
    name: "[Content_Types].xml",
    data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${overrides}
</Types>`),
  });
  files.push({
    name: "_rels/.rels",
    data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
  });
  const sheetTags = sheets
    .map((sheet, index) => `<sheet name="${xml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
    .join("");
  files.push({
    name: "xl/workbook.xml",
    data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetTags}</sheets></workbook>`),
  });
  const rels = [
    ...sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`),
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  ].join("");
  files.push({
    name: "xl/_rels/workbook.xml.rels",
    data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`),
  });
  files.push({ name: "xl/styles.xml", data: encoder.encode(STYLES) });
  sheets.forEach((sheet, index) => {
    files.push({ name: `xl/worksheets/sheet${index + 1}.xml`, data: encoder.encode(worksheet(sheet)) });
  });
  return zipStore(files);
}

type Overview = {
  employee_count: number;
  benchmark: { url: string; title: string; source: string };
  employees: Array<Record<string, unknown>>;
  products: Array<Record<string, unknown>>;
  monthly: Array<Record<string, unknown>>;
  orders: Array<Record<string, unknown>>;
  locations: Array<Record<string, unknown>>;
};

function num(row: Record<string, unknown>, key: string): number {
  return Number(row[key] ?? 0);
}

export function exportWorkbook(data: Overview): Uint8Array {
  return workbook([
    {
      name: "Premissas",
      headers: ["Indicador", "Valor", "Nota"],
      rows: [
        ["Base dos dados", "Simulação fictícia", "Nenhum dado empresarial real incluído"],
        ["Pessoas", data.employee_count, "IDs sintéticos; salários ilustrativos"],
        ["Margem alvo", 0.32, "Aplicada sobre preço sugerido"],
        ["Encargos estimados", 0.62, "Premissa ilustrativa; validar contabilidade local"],
        ["Benchmark Brasil", "Vanthos · novembro/2026", "Cozinha linear 4 m, padrão intermediário, instalada"],
        ["Fonte benchmark", data.benchmark.url, "Faixa estimativa, exclui pedra/eletrodomésticos/obra"],
      ],
    },
    {
      name: "Funcionarios",
      headers: ["ID simulado", "Setor", "Função", "Salário base (R$)", "Benefícios (R$)", "Encargos estimados (R$)", "Custo mensal (R$)"],
      rows: data.employees.map((e) => [
        String(e.id),
        String(e.department),
        String(e.role),
        num(e, "base_salary"),
        num(e, "benefits"),
        roundTo(num(e, "base_salary") * num(e, "burden_rate"), 2),
        num(e, "total_cost"),
      ]),
    },
    {
      name: "Produtos e preços",
      headers: ["Produto", "Unidade", "Metragem linear", "Material (R$)", "Desperdício %", "Mão de obra (R$)", "Rateio operacional (R$)", "Custo total (R$)", "Preço sugerido (R$)", "Benchmark mín. (R$)", "Benchmark máx. (R$)", "Horas produção"],
      rows: data.products.map((p) => [
        String(p.name),
        String(p.unit),
        num(p, "linear_m"),
        num(p, "material"),
        num(p, "waste"),
        num(p, "labor"),
        num(p, "overhead"),
        num(p, "unit_cost"),
        num(p, "suggested_price"),
        num(p, "market_low"),
        num(p, "market_high"),
        num(p, "hours"),
      ]),
    },
    {
      name: "Operação mensal",
      headers: ["Mês", "Projetos iniciados", "Projetos concluídos", "Vendas estimadas (R$)", "Materiais (R$)", "Folha total (R$)", "Despesas e rateios (R$)", "Custo da operação (R$)", "Horas produtivas", "Horas planejadas", "Uptime do sistema"],
      rows: data.monthly.map((m) => [
        String(m.month),
        num(m, "units"),
        num(m, "completed"),
        num(m, "sales"),
        num(m, "material_cost"),
        num(m, "fixed_cost"),
        num(m, "overhead"),
        roundTo(num(m, "material_cost") + num(m, "fixed_cost") + num(m, "overhead"), 2),
        num(m, "hours"),
        num(m, "plan_hours"),
        "Painel: tempo desde o início do isolate; sem histórico externo",
      ]),
    },
    {
      name: "Encomendas",
      headers: ["Pedido", "Cliente fictício", "Produto", "Status", "Valor estimado (R$)", "Entrega", "Posição atual", "Última movimentação (UTC)", "Prioridade"],
      rows: data.orders.map((o) => [String(o.id), String(o.client), String(o.product), String(o.status), num(o, "value"), String(o.due), String(o.location_label ?? ""), String(o.last_move), String(o.priority)]),
    },
    {
      name: "Localizações",
      headers: ["ID QR", "Setor", "Corredor", "Estante/bancada", "Posição", "Descrição"],
      rows: data.locations.map((l) => [String(l.id), String(l.zone), String(l.aisle), String(l.rack), String(l.slot), String(l.label)]),
    },
    {
      name: "Referências",
      headers: ["Ambiente", "Padrão", "Medida", "Faixa mín. (R$)", "Faixa máx. (R$)", "Centro de faixa (R$)", "Fonte", "Consulta"],
      rows: [[data.benchmark.title, "Intermediário", "4 m linear instalado", 10000, 16000, 12500, data.benchmark.source, data.benchmark.url]],
    },
  ]);
}
