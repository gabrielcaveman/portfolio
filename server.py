from __future__ import annotations

import io
import json
import os
import socket
import sqlite3
import ssl
import sys
import threading
import time
import webbrowser
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
import qrcode

ROOT = Path(__file__).resolve().parent
LOCAL = ROOT / "local"
DB_PATH = LOCAL / "operations.sqlite3"
CERT_PATH = LOCAL / "server.crt"
KEY_PATH = LOCAL / "server.key"
TRUST_PATH = LOCAL / "phone-trust.crt"
PORT = int(os.environ.get("MADEIRA_PORT", "8765"))
STARTED = time.monotonic()
NOW = datetime.now(timezone.utc).replace(microsecond=0)
DATA_LOCK = threading.RLock()

LOCATIONS = [
    {"id": "LOC-PROJ-01", "zone": "Projetos", "aisle": "P01", "rack": "Bancada 1", "slot": "01", "label": "Projetos · Bancada 1 · 01"},
    {"id": "LOC-CORTE-01", "zone": "Corte", "aisle": "C01", "rack": "Estante A", "slot": "01", "label": "Corte · Estante A · 01"},
    {"id": "LOC-CORTE-02", "zone": "Corte", "aisle": "C01", "rack": "Estante A", "slot": "02", "label": "Corte · Estante A · 02"},
    {"id": "LOC-MONT-01", "zone": "Montagem", "aisle": "M01", "rack": "Bancada Norte", "slot": "01", "label": "Montagem · Bancada Norte · 01"},
    {"id": "LOC-MONT-02", "zone": "Montagem", "aisle": "M01", "rack": "Bancada Norte", "slot": "02", "label": "Montagem · Bancada Norte · 02"},
    {"id": "LOC-ACAB-01", "zone": "Acabamento", "aisle": "A01", "rack": "Estante B", "slot": "01", "label": "Acabamento · Estante B · 01"},
    {"id": "LOC-ACAB-02", "zone": "Acabamento", "aisle": "A01", "rack": "Estante B", "slot": "02", "label": "Acabamento · Estante B · 02"},
    {"id": "LOC-EXP-01", "zone": "Expedição", "aisle": "E01", "rack": "Pronto para envio", "slot": "01", "label": "Expedição · Pronto para envio · 01"},
    {"id": "LOC-EXP-02", "zone": "Expedição", "aisle": "E01", "rack": "Pronto para envio", "slot": "02", "label": "Expedição · Pronto para envio · 02"},
]

DEPARTMENTS = [
    ("Projetos e engenharia", ["Projetista", "Desenhista técnico", "Engenheiro de produto"], 7, 3900),
    ("Produção e corte", ["Operador CNC", "Marceneiro", "Operador de seccionadora"], 14, 3250),
    ("Montagem e acabamento", ["Montador", "Lixador", "Pintor de móveis"], 12, 3050),
    ("Estoque e expedição", ["Estoquista", "Conferente", "Motorista"], 7, 2850),
    ("Comercial e administração", ["Vendedor técnico", "Assistente administrativo", "Supervisor"], 10, 4100),
]

PRODUCTS = [
    {"name": "Cozinha planejada linear", "unit": "projeto 4 m", "linear_m": 4.0, "material": 4650, "labor": 2380, "waste": 0.07, "overhead": 920, "market_low": 10000, "market_high": 16000, "target_margin": 0.32, "hours": 42},
    {"name": "Guarda-roupa planejado", "unit": "projeto 2,4 m", "linear_m": 2.4, "material": 2540, "labor": 1460, "waste": 0.06, "overhead": 590, "market_low": 6000, "market_high": 10080, "target_margin": 0.32, "hours": 27},
    {"name": "Closet planejado", "unit": "projeto 3 m", "linear_m": 3.0, "material": 3260, "labor": 1900, "waste": 0.07, "overhead": 730, "market_low": 6000, "market_high": 10500, "target_margin": 0.32, "hours": 34},
    {"name": "Painel de TV planejado", "unit": "projeto 2 m", "linear_m": 2.0, "material": 1280, "labor": 760, "waste": 0.05, "overhead": 420, "market_low": 2800, "market_high": 5000, "target_margin": 0.32, "hours": 14},
    {"name": "Home office planejado", "unit": "projeto 2 m", "linear_m": 2.0, "material": 1830, "labor": 1050, "waste": 0.06, "overhead": 480, "market_low": 4400, "market_high": 7200, "target_margin": 0.32, "hours": 19},
    {"name": "Gabinete de banheiro", "unit": "projeto 1,2 m", "linear_m": 1.2, "material": 940, "labor": 520, "waste": 0.05, "overhead": 300, "market_low": 2160, "market_high": 3600, "target_margin": 0.32, "hours": 9},
]

def connect():
    LOCAL.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH, timeout=20)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA foreign_keys=ON")
    return con

def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")

def seed(con):
    con.executescript("""
    CREATE TABLE IF NOT EXISTS employees(id TEXT PRIMARY KEY, department TEXT, role TEXT, base_salary REAL, benefits REAL, burden_rate REAL);
    CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, name TEXT, unit TEXT, linear_m REAL, material REAL, labor REAL, waste REAL, overhead REAL, market_low REAL, market_high REAL, target_margin REAL, hours REAL);
    CREATE TABLE IF NOT EXISTS monthly(month TEXT PRIMARY KEY, units INTEGER, completed INTEGER, sales REAL, material_cost REAL, fixed_cost REAL, overhead REAL, hours REAL, plan_hours REAL, waste_rate REAL);
    CREATE TABLE IF NOT EXISTS locations(id TEXT PRIMARY KEY, zone TEXT, aisle TEXT, rack TEXT, slot TEXT, label TEXT);
    CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, client TEXT, product TEXT, status TEXT, value REAL, due TEXT, location_id TEXT REFERENCES locations(id), created TEXT, last_move TEXT, priority TEXT);
    CREATE TABLE IF NOT EXISTS movements(id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT REFERENCES orders(id), from_location TEXT, to_location TEXT REFERENCES locations(id), moved_at TEXT, note TEXT);
    CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY, department TEXT NOT NULL, category TEXT NOT NULL, requester TEXT NOT NULL, location TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL, priority TEXT NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
    """)
    if con.execute("SELECT COUNT(*) FROM employees").fetchone()[0]:
        return
    con.execute("BEGIN")
    employee_no = 1
    for dept, roles, count, base in DEPARTMENTS:
        for i in range(count):
            role = roles[i % len(roles)]
            salary = round(base + ((i % 5) - 2) * 190 + (450 if "Supervisor" in role or "Engenheiro" in role else 0), 2)
            con.execute("INSERT INTO employees VALUES(?,?,?,?,?,?)", (f"SIM-{employee_no:03d}", dept, role, salary, round(salary * 0.17, 2), 0.62))
            employee_no += 1
    for p in PRODUCTS:
        con.execute("INSERT INTO products(name,unit,linear_m,material,labor,waste,overhead,market_low,market_high,target_margin,hours) VALUES(?,?,?,?,?,?,?,?,?,?,?)", tuple(p[k] for k in ("name","unit","linear_m","material","labor","waste","overhead","market_low","market_high","target_margin","hours")))
    for loc in LOCATIONS:
        con.execute("INSERT INTO locations VALUES(?,?,?,?,?,?)", tuple(loc[k] for k in ("id","zone","aisle","rack","slot","label")))
    payroll = con.execute("SELECT SUM(base_salary + benefits + base_salary*burden_rate) FROM employees").fetchone()[0]
    for idx in range(12):
        month_date = (date(2025, 12, 1) + timedelta(days=idx * 30))
        # Normalize to the exact calendar month.
        year = 2025 + (11 + idx) // 12
        month = (11 + idx) % 12 + 1
        label = f"{year:04d}-{month:02d}"
        units = 72 + ((idx * 13) % 37)
        completed = units - (idx % 5 + 2)
        sales = 650000 + ((idx * 43117) % 165000)
        material = round(sales * (0.295 + (idx % 4) * 0.009), 2)
        fixed = round(payroll * (1 + (0.004 * ((idx % 3) - 1))), 2)
        overhead = round(71000 + ((idx * 5183) % 21000), 2)
        plan_hours = 22 * 8 * 3 * 22
        hours = round(plan_hours * (0.79 + (idx % 5) * 0.025), 1)
        con.execute("INSERT INTO monthly VALUES(?,?,?,?,?,?,?,?,?,?)", (label, units, completed, sales, material, fixed, overhead, hours, plan_hours, 0.055 + (idx % 4) * 0.006))
    product = PRODUCTS
    locations = LOCATIONS
    for n in range(1, 29):
        pr = product[(n * 3) % len(product)]
        loc = locations[(n * 5) % len(locations)]
        age_hours = [2.5, 7, 12, 19, 26, 31, 46, 4, 14, 55, 9, 22, 3, 36][n % 14]
        created = NOW - timedelta(days=4 + (n % 19), hours=(n * 3) % 18)
        last_move = NOW - timedelta(hours=age_hours)
        status = ["Em projeto", "Em corte", "Em montagem", "Em acabamento", "Pronto para expedição"][n % 5]
        value = round((pr["material"] * (1 + pr["waste"]) + pr["labor"] + pr["overhead"]) / (1 - pr["target_margin"]), 2)
        order_id = f"PED-26-{n:04d}"
        con.execute("INSERT INTO orders VALUES(?,?,?,?,?,?,?,?,?,?)", (order_id, f"Cliente simulado {n:02d}", pr["name"], status, value, (NOW + timedelta(days=3 + n % 18)).date().isoformat(), loc["id"], iso(created), iso(last_move), "Alta" if n % 6 == 0 else "Normal"))
        con.execute("INSERT INTO movements(order_id,from_location,to_location,moved_at,note) VALUES(?,?,?,?,?)", (order_id, None, loc["id"], iso(last_move), "Posição inicial simulada"))
    con.commit()

def rowdict(row):
    return dict(row) if row is not None else None

def get_overview(con):
    month = rowdict(con.execute("SELECT * FROM monthly ORDER BY month DESC LIMIT 1").fetchone())
    monthly = [dict(r) for r in con.execute("SELECT * FROM monthly ORDER BY month")]
    orders = [dict(r) for r in con.execute("""SELECT o.*, l.zone,l.aisle,l.rack,l.slot,l.label AS location_label FROM orders o LEFT JOIN locations l ON l.id=o.location_id ORDER BY o.due""")]
    employee_count = con.execute("SELECT COUNT(*) FROM employees").fetchone()[0]
    payroll = con.execute("SELECT SUM(base_salary),SUM(benefits),SUM(base_salary*burden_rate) FROM employees").fetchone()
    product_out = []
    for r in con.execute("SELECT * FROM products"):
        p = dict(r)
        p["unit_cost"] = round(p["material"] * (1 + p["waste"]) + p["labor"] + p["overhead"], 2)
        p["suggested_price"] = round(p["unit_cost"] / (1 - p["target_margin"]), 2)
        p["market_mid"] = round((p["market_low"] + p["market_high"]) / 2, 2)
        product_out.append(p)
    counts = {d[0]:d[1] for d in con.execute("SELECT department,COUNT(*) FROM employees GROUP BY department")}
    return {
        "month": month, "monthly": monthly, "products": product_out, "orders": orders,
        "locations": [dict(r) for r in con.execute("SELECT * FROM locations ORDER BY zone,aisle,rack,slot")],
        "employees": [{**dict(r), "total_cost": round(r["base_salary"] + r["benefits"] + r["base_salary"] * r["burden_rate"],2)} for r in con.execute("SELECT * FROM employees ORDER BY department,id")],
        "employee_count": employee_count,
        "payroll": {"base": round(payroll[0],2), "benefits":round(payroll[1],2), "burden":round(payroll[2],2), "total":round(sum(payroll),2)},
        "department_counts": counts,
        "benchmark": {"title":"Cozinha planejada linear · intermediário · 4 m", "low":10000, "high":16000, "reference":12500, "source":"Vanthos · nov/2026", "url":"https://vanthos.com.br/quanto-custa-moveis-planejados", "excludes":"pedra, eletrodomésticos e obra", "note":"Faixa pública estimativa nacional; varia por projeto e região."},
        "simulation": True,
    }

def safe_host_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("192.0.2.1", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "127.0.0.1"

def make_cert():
    LOCAL.mkdir(parents=True, exist_ok=True)
    if CERT_PATH.exists() and KEY_PATH.exists():
        return
    ip = safe_host_ip()
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Oficina Atlas Local")])
    cert = (x509.CertificateBuilder().subject_name(subject).issuer_name(subject).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(datetime.now(timezone.utc)-timedelta(minutes=2))
            .not_valid_after(datetime.now(timezone.utc)+timedelta(days=825))
            .add_extension(x509.SubjectAlternativeName([x509.DNSName("localhost"),x509.IPAddress(__import__("ipaddress").ip_address("127.0.0.1")),x509.IPAddress(__import__("ipaddress").ip_address(ip))]), critical=False)
            .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True).sign(key, hashes.SHA256()))
    KEY_PATH.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    CERT_PATH.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    TRUST_PATH.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    try:
        os.chmod(KEY_PATH, 0o600)
    except OSError:
        pass

def export_workbook(con):
    data = get_overview(con)
    wb = Workbook()
    wb.remove(wb.active)
    green = "234B3E"
    pale = "E7F0EA"
    def sheet(name, headers, rows, widths=None):
        ws = wb.create_sheet(name)
        ws.append(headers)
        for cell in ws[1]:
            cell.fill = PatternFill("solid", fgColor=green)
            cell.font = Font(color="FFFFFF", bold=True)
            cell.alignment = Alignment(vertical="center")
        for row in rows:
            ws.append(list(row))
        ws.freeze_panes = "A2"
        ws.auto_filter.ref = ws.dimensions
        for col_idx in range(1, ws.max_column + 1):
            width = (widths or {}).get(col_idx, min(38, max(13, max(len(str(ws.cell(r,col_idx).value or "")) for r in range(1,ws.max_row+1)) + 2)))
            ws.column_dimensions[get_column_letter(col_idx)].width = width
        for row in ws.iter_rows(min_row=2):
            if row[0].row % 2 == 0:
                for cell in row: cell.fill = PatternFill("solid", fgColor=pale)
        return ws
    sheet("Premissas", ["Indicador","Valor","Nota"], [
        ("Base dos dados","Simulação fictícia","Nenhum dado empresarial real incluído"),
        ("Pessoas",data["employee_count"],"IDs sintéticos; salários ilustrativos"),
        ("Margem alvo",0.32,"Aplicada sobre preço sugerido"),
        ("Encargos estimados",0.62,"Premissa ilustrativa; validar contabilidade local"),
        ("Benchmark Brasil", "Vanthos · novembro/2026", "Cozinha linear 4 m, padrão intermediário, instalada"),
        ("Fonte benchmark",data["benchmark"]["url"],"Faixa estimativa, exclui pedra/eletrodomésticos/obra"),
    ])
    sheet("Funcionarios", ["ID simulado","Setor","Função","Salário base (R$)","Benefícios (R$)","Encargos estimados (R$)","Custo mensal (R$)"], [(e["id"],e["department"],e["role"],e["base_salary"],e["benefits"],round(e["base_salary"]*e["burden_rate"],2),e["total_cost"]) for e in data["employees"]])
    sheet("Produtos e preços", ["Produto","Unidade","Metragem linear","Material (R$)","Desperdício %","Mão de obra (R$)","Rateio operacional (R$)","Custo total (R$)","Preço sugerido (R$)","Benchmark mín. (R$)","Benchmark máx. (R$)","Horas produção"], [(p["name"],p["unit"],p["linear_m"],p["material"],p["waste"],p["labor"],p["overhead"],p["unit_cost"],p["suggested_price"],p["market_low"],p["market_high"],p["hours"]) for p in data["products"]])
    sheet("Operação mensal", ["Mês","Projetos iniciados","Projetos concluídos","Vendas estimadas (R$)","Materiais (R$)","Folha total (R$)","Despesas e rateios (R$)","Custo da operação (R$)","Horas produtivas","Horas planejadas","Uptime do sistema"], [(m["month"],m["units"],m["completed"],m["sales"],m["material_cost"],m["fixed_cost"],m["overhead"],round(m["material_cost"]+m["fixed_cost"]+m["overhead"],2),m["hours"],m["plan_hours"],"Painel local: tempo desde inicialização; sem histórico externo") for m in data["monthly"]])
    sheet("Encomendas", ["Pedido","Cliente fictício","Produto","Status","Valor estimado (R$)","Entrega","Posição atual","Última movimentação (UTC)","Prioridade"], [(o["id"],o["client"],o["product"],o["status"],o["value"],o["due"],o["location_label"],o["last_move"],o["priority"]) for o in data["orders"]])
    sheet("Localizações", ["ID QR","Setor","Corredor","Estante/bancada","Posição","Descrição"], [(l["id"],l["zone"],l["aisle"],l["rack"],l["slot"],l["label"]) for l in data["locations"]])
    sheet("Referências", ["Ambiente","Padrão","Medida","Faixa mín. (R$)","Faixa máx. (R$)","Centro de faixa (R$)","Fonte","Consulta"], [(data["benchmark"]["title"],"Intermediário","4 m linear instalado",10000,16000,12500,data["benchmark"]["source"],data["benchmark"]["url"])])
    out=io.BytesIO(); wb.save(out); out.seek(0); return out.getvalue()

class Handler(BaseHTTPRequestHandler):
    server_version = "OficinaAtlas/1.0"
    def log_message(self, fmt, *args):
        sys.stdout.write("[local] " + (fmt % args) + "\n")
    def send_bytes(self, body, content_type, status=200, headers=None):
        self.send_response(status); self.send_header("Content-Type",content_type); self.send_header("Content-Length",str(len(body))); self.send_header("Cache-Control","no-store")
        for k,v in (headers or {}).items(): self.send_header(k,v)
        self.end_headers(); self.wfile.write(body)
    def send_json(self, obj, status=200): self.send_bytes(json.dumps(obj,ensure_ascii=False,default=str).encode(),"application/json; charset=utf-8",status)
    def body_json(self):
        n=int(self.headers.get("Content-Length","0"))
        if n > 12000: raise ValueError("Payload muito grande")
        return json.loads(self.rfile.read(n) or b"{}")
    def do_GET(self):
        path=urlparse(self.path).path
        if path == "/api/health":
            self.send_json({"status":"UP","uptime_seconds":int(time.monotonic()-STARTED),"timestamp":iso(datetime.now(timezone.utc))}); return
        with DATA_LOCK, connect() as con:
            if path == "/api/tickets":
                rows=[dict(r) for r in con.execute("SELECT * FROM tickets ORDER BY CASE status WHEN 'Aberto' THEN 0 WHEN 'Em atendimento' THEN 1 ELSE 2 END,created DESC LIMIT 200")]
                self.send_json({"tickets":rows}); return
            if path == "/api/bootstrap": self.send_json(get_overview(con)); return
            if path == "/api/export.xlsx":
                data=export_workbook(con)
                self.send_bytes(data,"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",headers={"Content-Disposition":f'attachment; filename="oficina-atlas-simulacao-{date.today().isoformat()}.xlsx"'}); return
        if path.startswith("/lp/"):
            candidate=ROOT/"web"/"index.html"
            self.send_bytes(candidate.read_bytes(),"text/html; charset=utf-8"); return
        if path.startswith("/api/qr/"):
            code=unquote(path.removeprefix("/api/qr/"))
            if code.startswith("order/"):
                ident=code.split("/",1)[1]
                with connect() as con: exists=con.execute("SELECT 1 FROM orders WHERE id=?",(ident,)).fetchone()
                payload=f"ORDER:{ident}" if exists else None
            elif code.startswith("location/"):
                ident=code.split("/",1)[1]
                with connect() as con: exists=con.execute("SELECT 1 FROM locations WHERE id=?",(ident,)).fetchone()
                payload=f"LOCATION:{ident}" if exists else None
            else: payload=None
            if payload:
                qr=qrcode.QRCode(box_size=8,border=2); qr.add_data(payload); qr.make(fit=True)
                im=qr.make_image(fill_color="#17392f",back_color="white"); out=io.BytesIO(); im.save(out,format="PNG"); self.send_bytes(out.getvalue(),"image/png"); return
            self.send_json({"error":"QR não encontrado"},404); return
        asset="index.html" if path in ("/","/index.html") else path.lstrip("/")
        candidate=(ROOT/"web"/asset).resolve()
        if not candidate.is_relative_to((ROOT/"web").resolve()) or not candidate.is_file(): self.send_json({"error":"Não encontrado"},404); return
        types={".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".svg":"image/svg+xml"}
        self.send_bytes(candidate.read_bytes(),types.get(candidate.suffix,"application/octet-stream"))
    def do_POST(self):
        path=urlparse(self.path).path
        try: body=self.body_json()
        except Exception as exc: self.send_json({"error":str(exc)},400); return
        if path == "/api/tickets":
            department=str(body.get("department","")).strip()
            category=str(body.get("category","")).strip()
            requester=str(body.get("requester","")).strip()[:80]
            location=str(body.get("location","")).strip()[:100]
            title=str(body.get("title","")).strip()[:120]
            description=str(body.get("description","")).strip()[:2000]
            priority=str(body.get("priority","Normal")).strip()
            if department not in {"Produção","Administrativo"} or category not in {"Manutenção","Tecnologia da Informação"} or priority not in {"Normal","Alta","Crítica"} or not requester or not title or not description:
                self.send_json({"error":"Confira setor, tipo, solicitante, assunto e descrição."},400); return
            created=iso(datetime.now(timezone.utc))
            ident="CH-"+datetime.now(timezone.utc).strftime("%y%m%d")+"-"+os.urandom(3).hex().upper()
            with DATA_LOCK, connect() as con:
                con.execute("INSERT INTO tickets VALUES(?,?,?,?,?,?,?,?,?,?,?)",(ident,department,category,requester,location,title,description,priority,"Aberto",created,created))
                row=dict(con.execute("SELECT * FROM tickets WHERE id=?",(ident,)).fetchone())
            self.send_json({"ok":True,"ticket":row},201); return
        if path == "/api/move":
            order_id=str(body.get("order_id", ""))[:32]; location_id=str(body.get("location_id", ""))[:32]
            with DATA_LOCK, connect() as con:
                order=con.execute("SELECT * FROM orders WHERE id=?",(order_id,)).fetchone(); loc=con.execute("SELECT * FROM locations WHERE id=?",(location_id,)).fetchone()
                if not order or not loc: self.send_json({"error":"Pedido ou posição QR não reconhecido."},404); return
                moved=iso(datetime.now(timezone.utc))
                con.execute("INSERT INTO movements(order_id,from_location,to_location,moved_at,note) VALUES(?,?,?,?,?)",(order_id,order["location_id"],location_id,moved,"Movimentação registrada por QR"))
                con.execute("UPDATE orders SET location_id=?,last_move=? WHERE id=?",(location_id,moved,order_id))
                updated=dict(con.execute("SELECT o.*,l.label AS location_label FROM orders o JOIN locations l ON l.id=o.location_id WHERE o.id=?",(order_id,)).fetchone())
            self.send_json({"ok":True,"order":updated}); return
        self.send_json({"error":"Rota não encontrada"},404)
    def do_PATCH(self):
        path=urlparse(self.path).path
        if not path.startswith("/api/orders/"): self.send_json({"error":"Rota não encontrada"},404); return
        order_id=unquote(path.removeprefix("/api/orders/"))
        try: body=self.body_json()
        except Exception as exc: self.send_json({"error":str(exc)},400); return
        status=str(body.get("status",""))
        allowed={"Em projeto","Em corte","Em montagem","Em acabamento","Pronto para expedição"}
        if status not in allowed: self.send_json({"error":"Etapa inválida."},400); return
        with DATA_LOCK, connect() as con:
            cur=con.execute("UPDATE orders SET status=? WHERE id=?",(status,order_id))
            if not cur.rowcount: self.send_json({"error":"Pedido não encontrado."},404); return
        self.send_json({"ok":True})

def main():
    make_cert()
    with connect() as con: seed(con)
    # HTTP is bound to loopback only (a browser treats localhost as secure for camera access).
    # LAN access uses HTTPS on the adjacent port so a phone can use its camera securely.
    local_http=ThreadingHTTPServer(("127.0.0.1",PORT),Handler)
    from ti_admin import start_admin_server
    ti_admin_server=start_admin_server(PORT+2)
    lan_https=ThreadingHTTPServer(("0.0.0.0",PORT+1),Handler)
    context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); context.load_cert_chain(CERT_PATH,KEY_PATH); lan_https.socket=context.wrap_socket(lan_https.socket,server_side=True)
    threading.Thread(target=lan_https.serve_forever,daemon=True).start()
    print(f"Oficina Atlas pronta: http://localhost:{PORT}")
    print(f"Controle local de TI: http://localhost:{PORT+2}")
    print(f"Acesso na rede local: https://{safe_host_ip()}:{PORT+1}")
    print(f"Certificado local para celular: {TRUST_PATH}")
    print("Somente demonstração. Ctrl+C encerra o serviço.")
    if os.environ.get("MADEIRA_OPEN_BROWSER") == "1":
            threading.Timer(1.0, lambda: webbrowser.open(f"http://localhost:{PORT}")).start()
    try: local_http.serve_forever()
    except KeyboardInterrupt: print("\nServidor encerrado.")
    finally:
        local_http.server_close(); lan_https.shutdown(); lan_https.server_close()

if __name__ == "__main__": main()
