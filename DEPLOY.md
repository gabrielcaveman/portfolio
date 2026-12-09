# Publicar a Oficina Atlas no plano gratuito da Cloudflare

Este guia é para o dono do repositório, a partir do Windows. Nada aqui cria o banco nem publica o Worker por você: os comandos abaixo são os que você executa na sua máquina, na sua conta.

Não cole o PIN, o hash ou qualquer segredo neste arquivo, no chat, no `wrangler.jsonc` ou no Git.

## 1. Programas

1. Instale [Node.js 22 ou mais novo](https://nodejs.org/) (marca "Add to PATH").
2. Abra **PowerShell 7** (`pwsh`), não o Windows PowerShell 5.1. O 5.1 manda texto em UTF-16 para programas nativos e pode estragar o PIN.
3. Confira:

```powershell
node -v
npm -v
```

4. Entre na pasta do projeto:

```powershell
cd C:\caminho\para\oficina-atlas
npm install
```

5. Ative o gancho que bloqueia dados operacionais:

```powershell
git config core.hooksPath .githooks
```

## 2. Entrar na Cloudflare

Crie uma conta em https://dash.cloudflare.com/sign-up se ainda não tiver. O plano Workers Free chega junto.

```powershell
npx wrangler login
```

O navegador abre. Autorize o Wrangler. Confira:

```powershell
npx wrangler whoami
```

## 3. Criar o banco D1

```powershell
npx wrangler d1 create oficina-atlas
```

A resposta traz um `database_id` (UUID). Abra `wrangler.jsonc` e troque o placeholder:

```jsonc
"database_id": "00000000-0000-0000-0000-000000000000"
```

pelo UUID que o comando mostrou. O `database_name` continua `oficina-atlas`. Não invente outro nome sem ajustar os comandos abaixo.

## 4. Schema e dados fictícios

O schema vai para o banco remoto. O arquivo de seed fica em `local/`, que o Git ignora. Rodar o seed de novo **apaga e recria** funcionários, produtos, meses, locais, pedidos, movimentos, contas de demonstração e sessões de TI. Chamados também são apagados.

```powershell
npx wrangler d1 migrations apply oficina-atlas --remote
npm run seed -- --out local/seed.sql
npx wrangler d1 execute oficina-atlas --remote --file=local/seed.sql
```

Confirme com `y` quando o Wrangler pedir.

As senhas das cinco contas de demonstração são sorteadas na hora, viram hash PBKDF2 e a senha em claro é descartada. Ninguém as conhece. No console, use "Redefinir senha" para gerar uma temporária (ela aparece uma vez na tela e não fica no Git).

Para experimentar só nesta máquina, repita com `--local` no lugar de `--remote`. O `database_id` placeholder serve para o modo local; o remoto exige o UUID real.

## 5. Segredo do PIN

O Worker guarda só `sal:hash`. Você escolhe o PIN agora. Ele não vai para o disco do repositório.

```powershell
npm run hash-pin
```

Digite o PIN (a digitação não aparece) e Enter. Copie a única linha impressa (`64 caracteres hex`, dois-pontos, `64 caracteres hex`).

```powershell
npx wrangler secret put TI_PIN_HASH
```

Cole o hash quando o prompt pedir e Enter. O Wrangler grava o segredo na conta e publica uma versão. Não use `echo`, não salve o hash num arquivo do projeto e não rode `git add .dev.vars`.

`.dev.vars` é só para `wrangler dev` na sua máquina:

```powershell
copy .dev.vars.example .dev.vars
```

Coloque o hash na linha `TI_PIN_HASH=`. Deixe `ACCESS_LOCAL_BYPASS=1` apenas nesse arquivo local. Esse bypass só vale em `localhost` / `127.0.0.1` quando o pedido **não** traz `cf-ray`. Na Cloudflare o header existe, então o bypass não abre o console publicado mesmo que alguém coloque `1` nas vars do `wrangler.jsonc`. Mesmo assim, não mude `ACCESS_LOCAL_BYPASS` no arquivo versionado: deixe `""`.

## 6. Publicar o Worker

```powershell
npx wrangler deploy
```

Anote a URL, no formato `https://oficina-atlas.<sua-subconta>.workers.dev`.

Abra essa URL. O painel deve carregar os dados fictícios. `/ti` ainda responde 401 até o Access e as vars baterem com o token. Isso é o esperado.

Não use `npx wrangler deploy` daqui de um agente, e não crie o banco por API em nome de outra pessoa. Os comandos são seus.

## 7. Cloudflare Access no caminho `/ti`

O console não deve ficar só com o PIN. O Access autentica a pessoa; o Worker confere o JWT; o PIN é a segunda fechadura.

1. No dashboard, abra **Zero Trust**. Se for a primeira vez, escolha o plano Zero Trust Free e um nome de time, por exemplo `oficina`. O domínio do time fica `https://oficina.cloudflareaccess.com`.
2. Vá em **Access controls** → **Applications** → **Add an application** → **Self-hosted**.
3. Nome: `Oficina Atlas TI`.
4. Session duration: o que preferir (por exemplo 24 horas). O cookie `ti_session` da aplicação, separado, dura 30 minutos e é renovado a cada pedido autenticado.
5. Em **Application domain**:
   - Subdomínio / domínio: o hostname do Worker (`oficina-atlas.<subconta>.workers.dev`), ou o domínio próprio se você adicionou um.
   - Path: `ti`.
   - Inclua também, se a tela pedir paths extras, o mesmo hostname com path `ti/*`.
   O objetivo é cobrir `https://<hostname>/ti` e tudo embaixo (`/ti/`, `/ti/api/*`, `/ti/ti.js`, `/ti/ti.css`). O painel em `/` fica de fora.
6. Crie uma policy **Allow**. Dê um nome (`Equipe de TI`). Em **Include**, use **Emails** e liste só os endereços que podem abrir o console. Action: Allow.
7. Salve a aplicação.
8. Em **Additional settings** / **Overview** da aplicação, copie a **Application Audience (AUD) Tag**.

Volte ao `wrangler.jsonc`:

```jsonc
"ACCESS_TEAM_DOMAIN": "https://NOME-DO-TIME.cloudflareaccess.com",
"ACCESS_AUD": "cole-a-tag-aud-aqui"
```

`ACCESS_TEAM_DOMAIN` é a origem completa, com `https://`, sem barra no fim. Não é só o nome do time.

Publique de novo para as vars entrarem na versão:

```powershell
npx wrangler deploy
```

Abra `https://<hostname>/ti/` numa janela anônima. O Access pede login. Depois o console pede o PIN. Sem o JWT, o Worker responde 401 mesmo que alguém saiba o PIN. Sem o PIN, o Access sozinho não cria a sessão `ti_session`.

As chaves públicas usadas na verificação são as de `https://<time>.cloudflareaccess.com/cdn-cgi/access/certs`. O Worker não aceita uma URL de chaves vinda do token.

## 8. Domínio próprio (opcional)

No dashboard do Worker, **Settings** → **Domains & routes** → **Add** → **Custom domain**. O plano free inclui o domínio `workers.dev`. Domínio próprio precisa de uma zona na Cloudflare (há zona gratuita).

Se mudar o hostname, edite a aplicação Access para o novo host e o mesmo path `ti`, e rode `npx wrangler deploy` outra vez se as vars mudarem. A tag AUD muda se você apagar e recriar a aplicação; aí atualize `ACCESS_AUD`.

## 9. Desenvolvimento local

```powershell
npx wrangler d1 migrations apply oficina-atlas --local
npm run seed -- --out local/seed.sql
npx wrangler d1 execute oficina-atlas --local --file=local/seed.sql
npm run dev
```

- Painel: http://127.0.0.1:8787
- TI: http://127.0.0.1:8787/ti/

`npm test` sobe o Worker no Miniflare (o mesmo runtime do `wrangler dev`) e não usa a sua conta.

## 10. Limites do plano free

| Recurso | Limite | Risco nesta demonstração |
| --- | --- | --- |
| Pedidos ao Worker | 100.000 / dia | `/api/health` a cada 2,5 s ≈ 35.000/dia por navegador aberto sem parar. Três telas o dia inteiro estouram a cota. CSS/JS estáticos não contam. |
| CPU | 10 ms por invocação | PBKDF2 com 20.000 iterações cabe; 240.000 (o Python) não caberia. |
| Subrequests | 50 externas / invocação | Só a busca das chaves do Access, e ela fica em cache no isolate. |
| D1 leituras | 5 milhões de linhas / dia | O bootstrap lê poucas centenas de linhas. |
| D1 escritas | 100.000 linhas / dia | Movimentos, chamados e sessões. O seed conta como escrita no dia em que você roda. |
| D1 armazenamento | 5 GB na conta, 10 bancos | O seed é minúsculo. |
| Rate limit binding | janela de 10 ou 60 s, aproximado, por data center | Por isso o login é 5/minuto, não 5 a cada 5 minutos. Um ataque espalhado em vários países pode passar um pouco de cada limite. |
| Assets | 20.000 arquivos, 25 MiB cada | O `web/` está muito abaixo. |

A cota diária do D1 no plano free passou a ser aplicada em 1º de setembro de 2026. Se estourar, as consultas falham até 00:00 UTC. Os dados não são apagados.

## 11. O que não veio do Python

- Certificado autoassinado e a porta 8766. O HTTPS é o da Cloudflare. A câmera do celular funciona na URL HTTPS, sem instalar `phone-trust.crt`.
- A biblioteca `openpyxl`. A exportação continua sendo `.xlsx`, montada no Worker.
- PNG do QR. A etiqueta é SVG, com as mesmas cores, e a página de impressão não mudou de endereço (`/api/qr/order/...` e `/api/qr/location/...`).
- PIN em `local/ti-admin.pin`. Só o hash, no segredo `TI_PIN_HASH`.
- Uptime de um processo que fica o tempo todo ligado. O número é a vida daquele isolate.

O stack Python (`python server.py` ou `.\start.ps1`) ainda roda localmente se você quiser o SQLite na máquina. Ele não é o serviço 24/7.
