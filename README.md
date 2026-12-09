# Oficina Atlas — local operations dashboard

This project is a fictional demonstration for a made-to-order furniture workshop. All people, customers, orders, costs, and operating metrics are synthetic examples. No company records are included.

## Run

Requirements: Python 3.12 or later, plus `openpyxl`, `qrcode[pil]`, and `cryptography`.

```powershell
python -m pip install openpyxl "qrcode[pil]" cryptography
.\start.ps1 -OpenBrowser
```

The server stays in the PowerShell window; press Ctrl+C there to stop it. To start without opening a browser, run `python server.py`.

Open `http://localhost:8765` on the host computer. The plain HTTP listener is restricted to the host computer; localhost is a browser secure context for camera access. On a phone on the same Wi-Fi, open `https://<host-LAN-IP>:8766`. The first run creates a local SQLite database and a self-signed HTTPS certificate under `local/`. Install and trust `local/phone-trust.crt` on the phone to enable camera access. The browser may show its certificate warning until this is done. Allow camera access when prompted.

The internal support tab lets Production and Administration open maintenance or IT requests. Ticket records are stored in the local SQLite database. The parallel IT console is available at http://localhost:8767; it binds to loopback only. On first start, an administrative PIN is generated in local/ti-admin.pin. Set MADEIRA_TI_PIN before the first start if you want to choose it yourself. The console can create demo account records, deactivate/reactivate them, issue temporary passwords, and update ticket status. Account records are not wired to sign-in for the operations dashboard and are not production identity management.

Active orders open an individual /lp/<order-id> page with the simulated product assumptions, current stock position, due date, production duration, and estimated cost/result. Actual costs are not available until recorded separately.

The dashboard polls the local service while open and shows UP/DOWN and process uptime. A DOWN warning is visible only in an already-open dashboard; this local app does not send push or external alerts. Order and location QR labels are available from the location tab. Scan an order label and then a shelf label to record a move. The Excel export is available in the top bar.

## Privacy and Git

The delivery folder is not a Git repository and has no Git remote or history. Do not initialize or connect one for live operating data. The application stores its database, HTTPS keys/certificates, logs, and generated exports under `local/` and `exports/`; `.gitignore` excludes these along with common database, spreadsheet, JSON, credential, and backup formats. The demo data in source is fictional.

For an intentionally code-only repository, activate the included guard before creating commits:

```powershell
git config core.hooksPath .githooks
```

The pre-commit and pre-push guards reject staged operational data, credentials, local exports, and the ordens de serviço/ folder. Do not bypass these hooks. Never add runtime files with `git add -f`. Git ignore rules do not remove data already committed, so keep live company data out of Git entirely.

## Benchmark notes

The dashboard uses broad public 2026 Brazilian retail estimates for a 4 m linear kitchen in an intermediate finish (R$10,000–R$16,000 installed; central reference R$12,500). These are planning references, not quotes. The simulation excludes stone, appliances, and construction work, and its normalized benchmark is shown alongside the source assumptions.

- Vanthos, *Quanto custa móveis planejados em 2026?*, November 2026: https://vanthos.com.br/quanto-custa-moveis-planejados
- MySide, *Calculadora de móveis planejados*: https://myside.com.br/calculadora-moveis-planejados

