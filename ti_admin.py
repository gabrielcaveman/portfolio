from __future__ import annotations
import hashlib,hmac,json,os,secrets,sqlite3,threading,time
from datetime import datetime,timezone
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
ROOT=Path(__file__).resolve().parent; LOCAL=ROOT/"local"; DB=LOCAL/"operations.sqlite3"; PIN_FILE=LOCAL/"ti-admin.pin"
SESSIONS={}; FAILURES={}; LOCK=threading.RLock()
def now(): return datetime.now(timezone.utc).isoformat(timespec="seconds")
def db():
 c=sqlite3.connect(DB,timeout=20); c.row_factory=sqlite3.Row; c.execute("PRAGMA foreign_keys=ON"); return c
def hash_secret(v,salt=None):
 salt=salt or secrets.token_bytes(16); return salt.hex()+":"+hashlib.pbkdf2_hmac("sha256",v.encode(),salt,240000).hex()
def ensure_schema():
 LOCAL.mkdir(parents=True,exist_ok=True)
 with db() as c:
  c.executescript("""CREATE TABLE IF NOT EXISTS it_accounts(id TEXT PRIMARY KEY,username TEXT NOT NULL UNIQUE,display_name TEXT NOT NULL,department TEXT NOT NULL,role TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,password_hash TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY,department TEXT NOT NULL,category TEXT NOT NULL,requester TEXT NOT NULL,location TEXT NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL,priority TEXT NOT NULL,status TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL);""")
  if c.execute("SELECT COUNT(*) FROM it_accounts").fetchone()[0]==0:
   for ident,user,name,dept,role in [("ti-001","producao01","Operador de produção","Produção","Solicitante"),("ti-002","producao02","Líder de produção","Produção","Solicitante"),("ti-003","adm01","Assistente administrativo","Administrativo","Solicitante"),("ti-004","adm02","Coordenação administrativa","Administrativo","Solicitante"),("ti-005","suporte01","Analista de TI","Tecnologia da Informação","TI")]:
    c.execute("INSERT OR IGNORE INTO it_accounts VALUES(?,?,?,?,?,1,?,?,?)",(ident,user,name,dept,role,hash_secret(secrets.token_urlsafe(20)),now(),now()))
 if not PIN_FILE.exists():
  PIN_FILE.write_text(os.environ.get("MADEIRA_TI_PIN") or secrets.token_urlsafe(18),encoding="utf-8")
  try: PIN_FILE.chmod(0o600)
  except OSError: pass
  print("PIN inicial de TI salvo em local/ti-admin.pin (consulte-o localmente).")
 return PIN_FILE.read_text(encoding="utf-8").strip()
def response(h,obj,status=200,extra=None):
 b=json.dumps(obj,ensure_ascii=False).encode(); h.send_response(status); h.send_header("Content-Type","application/json; charset=utf-8"); h.send_header("Content-Length",str(len(b))); h.send_header("Cache-Control","no-store"); h.send_header("X-Content-Type-Options","nosniff")
 origin=h.headers.get("Origin","")
 if origin=="http://localhost:8765":
  h.send_header("Access-Control-Allow-Origin",origin); h.send_header("Access-Control-Allow-Credentials","true"); h.send_header("Vary","Origin")
 for k,v in (extra or {}).items(): h.send_header(k,v)
 h.end_headers(); h.wfile.write(b)
def start_admin_server(port):
 pin=ensure_schema()
 class H(BaseHTTPRequestHandler):
  server_version="OficinaAtlasTI/1.0"
  def log_message(self,*a): pass
  def body(self):
   n=int(self.headers.get("Content-Length","0"))
   if n>12000: raise ValueError("Solicitação muito grande.")
   return json.loads(self.rfile.read(n) or b"{}")
  def token(self):
   for part in self.headers.get("Cookie","").split(";"):
    k,_,v=part.strip().partition("=")
    if k=="ti_session": return v
   return ""
  def authorized(self):
   token=self.token()
   with LOCK:
    expiry=SESSIONS.get(token,0)
    if expiry<time.time(): SESSIONS.pop(token,None); return False
    SESSIONS[token]=time.time()+1800; return True
  def do_OPTIONS(self):
   origin=self.headers.get("Origin","")
   extra={"Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Access-Control-Max-Age":"300"}
   if origin=="http://localhost:8765": extra["Access-Control-Allow-Origin"]=origin; extra["Access-Control-Allow-Credentials"]="true"; extra["Vary"]="Origin"
   self.send_response(204)
   for k,v in extra.items(): self.send_header(k,v)
   self.send_header("Content-Length","0"); self.end_headers()
  def do_GET(self):
   path=urlparse(self.path).path
   if path in ("/","/index.html","/ti.js","/ti.css"):
    target=ROOT/"web"/("ti.html" if path in ("/","/index.html") else path.lstrip("/"))
    b=target.read_bytes(); typ="text/html; charset=utf-8" if path in ("/","/index.html") else ("text/javascript; charset=utf-8" if path.endswith(".js") else "text/css; charset=utf-8")
    self.send_response(200); self.send_header("Content-Type",typ); self.send_header("Content-Length",str(len(b))); self.send_header("Cache-Control","no-store"); self.end_headers(); self.wfile.write(b); return
   if path=="/api/tickets":
    with db() as c: response(self,{"tickets":[dict(r) for r in c.execute("SELECT * FROM tickets ORDER BY CASE status WHEN 'Aberto' THEN 0 WHEN 'Em atendimento' THEN 1 ELSE 2 END,created DESC LIMIT 200")]})
    return
   if path=="/api/session": response(self,{"authenticated":self.authorized()}); return
   if not self.authorized(): response(self,{"error":"Acesso de TI necessário."},401); return
   with db() as c:
    if path=="/api/accounts":
     response(self,{"accounts":[dict(r) for r in c.execute("SELECT id,username,display_name,department,role,active,created,updated FROM it_accounts ORDER BY department,username")]}); return
    if path=="/api/tickets":
     response(self,{"tickets":[dict(r) for r in c.execute("SELECT * FROM tickets ORDER BY CASE status WHEN 'Aberto' THEN 0 WHEN 'Em atendimento' THEN 1 ELSE 2 END,created DESC LIMIT 500")]}); return
   response(self,{"error":"Não encontrado."},404)
  def do_POST(self):
   path=urlparse(self.path).path
   try: b=self.body()
   except Exception as e: response(self,{"error":str(e)},400); return
   if path=="/api/tickets":
    origin=self.headers.get("Origin","")
    if origin and origin!="http://localhost:8765": response(self,{"error":"Origem não permitida."},403); return
    department=str(b.get("department","")).strip(); category=str(b.get("category","")).strip(); requester=str(b.get("requester","")).strip()[:80]; location=str(b.get("location","")).strip()[:100]; title=str(b.get("title","")).strip()[:120]; description=str(b.get("description","")).strip()[:2000]; priority=str(b.get("priority","Normal")).strip()
    if department not in {"Produção","Administrativo"} or category not in {"Manutenção","Tecnologia da Informação"} or priority not in {"Normal","Alta","Crítica"} or not requester or not title or not description:
     response(self,{"error":"Confira setor, tipo, solicitante, assunto e descrição."},400); return
    ip=self.client_address[0]; moment=time.time(); attempts=[x for x in FAILURES.get("ticket:"+ip,[]) if moment-x<60]
    if len(attempts)>=10: response(self,{"error":"Muitos chamados em pouco tempo. Aguarde um minuto."},429); return
    FAILURES["ticket:"+ip]=attempts+[moment]
    created=now(); ident="CH-"+datetime.now(timezone.utc).strftime("%y%m%d")+"-"+secrets.token_hex(3).upper()
    with db() as c:
     c.execute("INSERT INTO tickets VALUES(?,?,?,?,?,?,?,?,?,?,?)",(ident,department,category,requester,location,title,description,priority,"Aberto",created,created))
     row=dict(c.execute("SELECT * FROM tickets WHERE id=?",(ident,)).fetchone())
    response(self,{"ok":True,"ticket":row},201); return
   if path=="/api/login":
    ip=self.client_address[0]; moment=time.time(); attempts=[x for x in FAILURES.get(ip,[]) if moment-x<300]
    if len(attempts)>=5: response(self,{"error":"Muitas tentativas. Aguarde 5 minutos."},429); return
    if not hmac.compare_digest(str(b.get("pin","")),pin): FAILURES[ip]=attempts+[moment]; response(self,{"error":"PIN inválido."},401); return
    FAILURES.pop(ip,None); token=secrets.token_urlsafe(32)
    with LOCK: SESSIONS[token]=moment+1800
    response(self,{"ok":True},200,{"Set-Cookie":"ti_session="+token+"; HttpOnly; SameSite=Strict; Path=/; Max-Age=1800"}); return
   if path=="/api/logout":
    with LOCK: SESSIONS.pop(self.token(),None)
    response(self,{"ok":True},200,{"Set-Cookie":"ti_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"}); return
   if not self.authorized(): response(self,{"error":"Acesso de TI necessário."},401); return
   if path=="/api/accounts":
    user=str(b.get("username","")).strip().lower(); name=str(b.get("display_name","")).strip()[:80]; dept=str(b.get("department","")).strip(); role=str(b.get("role","Solicitante")).strip()
    if not user or len(user)>40 or not user.replace(".","").replace("-","").replace("_","").isalnum() or not name or dept not in {"Produção","Administrativo","Tecnologia da Informação"} or role not in {"Solicitante","TI","Administrador"}: response(self,{"error":"Confira usuário, nome, setor e perfil."},400); return
    temp=secrets.token_urlsafe(10); ident="USR-"+secrets.token_hex(4).upper()
    try:
     with db() as c: c.execute("INSERT INTO it_accounts VALUES(?,?,?,?,?,1,?,?,?)",(ident,user,name,dept,role,hash_secret(temp),now(),now()))
    except sqlite3.IntegrityError: response(self,{"error":"Esse usuário já existe."},409); return
    response(self,{"ok":True,"account":{"id":ident,"username":user,"display_name":name,"department":dept,"role":role,"active":1},"temporary_password":temp},201); return
   response(self,{"error":"Não encontrado."},404)
  def do_PATCH(self):
   if not self.authorized(): response(self,{"error":"Acesso de TI necessário."},401); return
   try: b=self.body()
   except Exception as e: response(self,{"error":str(e)},400); return
   parts=urlparse(self.path).path.strip("/").split("/")
   if len(parts)==3 and parts[:2]==["api","accounts"]:
    ident=parts[2]
    with db() as c:
     row=c.execute("SELECT * FROM it_accounts WHERE id=?",(ident,)).fetchone()
     if not row: response(self,{"error":"Conta não encontrada."},404); return
     active=b.get("active",row["active"])
     if type(active) is not int or active not in (0,1): response(self,{"error":"Estado inválido."},400); return
     c.execute("UPDATE it_accounts SET active=?,updated=? WHERE id=?",(active,now(),ident))
     temp=None
     if b.get("reset_password"):
      temp=secrets.token_urlsafe(10); c.execute("UPDATE it_accounts SET password_hash=?,updated=? WHERE id=?",(hash_secret(temp),now(),ident))
    response(self,{"ok":True,"temporary_password":temp}); return
   if len(parts)==3 and parts[:2]==["api","tickets"]:
    ident=parts[2]; status=str(b.get("status",""))
    if status not in {"Aberto","Em atendimento","Concluído","Cancelado"}: response(self,{"error":"Estado inválido."},400); return
    with db() as c:
     cur=c.execute("UPDATE tickets SET status=?,updated=? WHERE id=?",(status,now(),ident))
     if not cur.rowcount: response(self,{"error":"Chamado não encontrado."},404); return
     row=dict(c.execute("SELECT * FROM tickets WHERE id=?",(ident,)).fetchone())
    response(self,{"ok":True,"ticket":row}); return
   response(self,{"error":"Não encontrado."},404)
 srv=ThreadingHTTPServer(("127.0.0.1",port),H); threading.Thread(target=srv.serve_forever,daemon=True).start(); return srv
