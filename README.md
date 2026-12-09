# Oficina Atlas

Painel operacional de demonstração para uma marcenaria fictícia. Pessoas, clientes, pedidos, custos e indicadores são exemplos sintéticos. Não há registros de empresa nenhuma.

A versão que fica no ar usa **Cloudflare Workers**, **assets estáticos** e **D1**. O plano gratuito da Cloudflare é suficiente para esta demonstração, com os limites descritos abaixo. O passo a passo de publicação, no Windows, está em [DEPLOY.md](DEPLOY.md).

`server.py`, `ti_admin.py`, `start.ps1` e `requirements.txt` continuam no repositório como stack local antiga (Python + SQLite). Não são o caminho de produção.

## Painel

```powershell
npm install
copy .dev.vars.example .dev.vars
npm run hash-pin
```

Cole a linha `salt:hash` em `TI_PIN_HASH` dentro de `.dev.vars`. Esse arquivo não entra no Git.

```powershell
npx wrangler d1 migrations apply oficina-atlas --local
npm run seed -- --out local/seed.sql
npx wrangler d1 execute oficina-atlas --local --file=local/seed.sql
npm run dev
```

Abra `http://127.0.0.1:8787`. O console de TI fica em `http://127.0.0.1:8787/ti/`. No `wrangler dev`, o hostname é loopback e `ACCESS_LOCAL_BYPASS=1` (só em `.dev.vars`) dispensa o JWT do Cloudflare Access. No deploy isso não acontece: o header `cf-ray` existe e o bypass é ignorado.

Testes:

```powershell
npm test
```

## O que o Worker faz

- Serve `web/` como static assets e reimplementa as rotas de `server.py` e `ti_admin.py`.
- O console de TI está em `/ti` e em `/ti/api/*`. Além do PIN da aplicação, cada pedido precisa de um JWT válido no header `Cf-Access-Jwt-Assertion`, conferido com as chaves públicas do time (`ACCESS_TEAM_DOMAIN` + `ACCESS_AUD`).
- O PIN não está no código. `TI_PIN_HASH` é um segredo do Worker (`salt:hash` de PBKDF2-SHA256, 20.000 iterações). A comparação usa `crypto.subtle.timingSafeEqual`. Senhas de contas demonstrativas também são hashes; a senha temporária só aparece uma vez na resposta de quem já está autenticado.
- Há limite de taxa em todo pedido que passa pelo Worker (painel, API e console), mais apertado em login, chamados e rotas administrativas. O mecanismo é o [Workers Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/): entra no plano gratuito, não exige KV nem WAF pago, e o período só pode ser 10 ou 60 segundos. A cota estourou devolve **429** com `Retry-After`.

## Comportamento que mudou

| Antes | Agora |
| --- | --- |
| HTTP em `127.0.0.1:8765` e HTTPS com certificado autoassinado na porta 8766 | TLS termina na Cloudflare. O celular usa a URL HTTPS normal; não há `phone-trust.crt`. |
| Console de TI só em `127.0.0.1:8767`, PIN em `local/ti-admin.pin` | `/ti`, atrás do Access e do PIN. Sessão em D1 (cookie `HttpOnly`), não na memória do processo. |
| QR em PNG (`qrcode` + Pillow) | SVG (`/api/qr/...`). As etiquetas continuam imprimíveis. |
| Excel via openpyxl | Planilha `.xlsx` gerada no Worker (mesmas abas e colunas, cabeçalho verde, faixa clara, filtro e painel congelado). |
| Uptime do processo Python | Uptime do isolate do Worker. Isolates nascem e morrem; o número não é um processo único 24/7. |
| 5 falhas de PIN em 5 minutos, só na memória daquela máquina | 5 tentativas de login por minuto por IP, no binding de rate limit (a janela máxima do binding é 60 s). Toda tentativa conta, não só o erro. O limite é aproximado e vale por localização da Cloudflare. |
| Contas de demonstração com senha aleatória descartada na primeira execução | O seed faz o mesmo: grava só o hash e esquece a senha. Quem administra redefine a senha no console. |
| `GET /api/tickets` do processo de TI sempre devolvia 200 linhas (o ramo de 500 linhas era código morto) | O painel continua com 200. O console autenticado em `/ti/api/tickets` devolve até 500. |

O aviso DOWN continua só na página já aberta. Não há push nem alerta externo.

## Plano gratuito

Conferido na documentação da Cloudflare (Workers limits, Workers pricing, D1 pricing, Rate Limiting binding):

- **Workers:** 100.000 pedidos/dia e 10 ms de CPU por invocação. CSS e JS estáticos não passam pelo Worker e não entram nessa cota. HTML, `/api/*`, `/lp/*` e `/ti` passam.
- O painel consulta `/api/health` a cada 2,5 s. Um navegador aberto o dia inteiro faz cerca de 35.000 pedidos/dia. Dois ou três navegadores sempre abertos chegam perto de 100.000.
- **CPU:** 240.000 iterações de PBKDF2, como no Python, estouram os 10 ms. O Worker usa 20.000. Login e criação de conta cabem; se a Cloudflare cortar a CPU, o pedido falha em vez de enfraquecer a comparação.
- **D1:** 5 milhões de linhas lidas/dia, 100.000 linhas escritas/dia, 5 GB de armazenamento na conta e 10 bancos. O seed e o uso de uma oficina de demonstração ficam muito abaixo disso. Desde 1º de setembro de 2026 a cota diária é aplicada de fato.
- **Subrequests no plano free:** 50 externas e 1.000 para serviços Cloudflare por invocação. O painel faz um lote D1; o Access busca as chaves do time (e o `jose` as guarda em memória).
- O rate limit do binding é **aproximado e por data center**. Não substitui um limite rígido global.

## Git e privacidade

Este diretório é um repositório Git. Ative o gancho antes de commitar:

```powershell
git config core.hooksPath .githooks
```

O gancho continua rejeitando dados operacionais, credenciais, `local/`, `exports/`, planilhas, bancos e a pasta `ordens de serviço/`. A allowlist é só o necessário para o Worker existir no Git: `package.json`, `package-lock.json`, `tsconfig.json`, `.dev.vars.example` e `migrations/*.sql`. Não use `git add -f`. Não coloque PIN, hash de produção, `.dev.vars` nem exportações no repositório.

## Referências de preço

Faixa pública de 2026 para uma cozinha linear de 4 m em padrão intermediário (R$ 10.000–R$ 16.000 instalada; referência central R$ 12.500). É planejamento, não orçamento. A simulação exclui pedra, eletrodomésticos e obra.

- Vanthos, *Quanto custa móveis planejados em 2026?*, novembro de 2026: https://vanthos.com.br/quanto-custa-moveis-planejados
- MySide, *Calculadora de móveis planejados*: https://myside.com.br/calculadora-moveis-planejados
