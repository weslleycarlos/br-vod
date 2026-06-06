# BR VOD — Stremio Addon

Addon auto-hospedado para o [Stremio](https://www.stremio.com/) que monta um catálogo de **filmes e séries** a partir de fontes (sites) configuráveis. A aplicação faz *web scraping* das fontes, associa cada título automaticamente ao [TMDB](https://www.themoviedb.org/) (capa, sinopse, gêneros, IMDb ID) e expõe os streams (links diretos, embeds ou torrents via magnet) para o Stremio.

Inclui um **painel administrativo web** completo para gerenciar fontes, configurações, catálogo e acompanhar o scraper em tempo real.

> ⚠️ **Aviso legal:** Este projeto é uma ferramenta técnica de scraping/agregação. Você é o único responsável pelas fontes que configurar e pelo conteúdo acessado. Use apenas com fontes e conteúdos que você tem o direito de acessar.

---

## ✨ Funcionalidades

- **Addon Stremio completo** — implementa os recursos `catalog`, `meta` e `stream` para filmes e séries.
- **Scraping configurável** — defina seletores CSS por fonte (listagem + página de detalhe), sem editar código.
- **Associação automática ao TMDB** — busca por título PT-BR, título original e inglês, com validação de ano e detecção de conteúdo nacional. Títulos não reconhecidos ficam como "Não Associados" para associação manual.
- **Suporte a torrents (P2P)** — streaming de magnet links direto pelo navegador via WebTorrent, com suporte a `Range` (seek).
- **Saúde do torrent (seeders)** — verificação sob demanda da quantidade de seeders/leechers via scrape de trackers, com badge colorido (🟢 ótimo / 🔵 razoável / 🟡 poucos / 🔴 sem seeders) para indicar se o stream direto tende a funcionar bem.
- **Legendas** — busca automática de legendas PT-BR/EN (OpenSubtitles) com proxy e conversão SRT → WebVTT, ativáveis pelo botão **CC** do player.
- **Painel administrativo** — gestão de fontes, configurações, catálogo com filtros (resolução/qualidade/áudio/ano), player integrado (Plyr) e console de logs em tempo real (SSE).
- **Agendador** — raspagem automática recorrente por intervalo configurável.

---

## 🧱 Stack

- **Node.js** + **Express** — servidor e API
- **Axios** + **Cheerio** — requisições HTTP e parsing de HTML
- **WebTorrent** — streaming P2P de torrents
- **Vanilla JS / HTML / CSS** + **Plyr** — painel administrativo
- Persistência simples em **JSON** (`data/db.json`)

---

## 🚀 Instalação

Pré-requisitos: **Node.js 18+** (testado em Node 24).

```bash
git clone https://github.com/<seu-usuario>/br-vod.git
cd br-vod
npm install
```

### Executar

```bash
npm start        # produção
npm run dev      # desenvolvimento (com nodemon, reinicia ao salvar)
```

A porta padrão é `7000` (configurável via variável de ambiente `PORT`).

- **Painel administrativo:** http://localhost:7000
- **Manifesto do addon:** http://localhost:7000/manifest.json

---

## ⚙️ Configuração

Toda a configuração é feita pelo painel administrativo (nenhuma chave fica no código):

1. **Chave do TMDB** — acesse a aba **Configurações** e informe sua API Key do TMDB
   (crie uma gratuita em https://www.themoviedb.org/settings/api). Use o botão **Testar** para validar.
2. **Fontes** — na aba **Fontes**, cadastre os sites a serem raspados informando os seletores CSS:
   - *Listagem:* seletor do item, do título, do link e (opcional) do ano.
   - *Detalhe:* seletor do link de stream, atributo (`href`, `src`, `text`, `html`) e regex opcional.
3. **Raspagem** — dispare manualmente pelo botão **Raspar Fontes** ou configure um intervalo automático nas Configurações.

> O arquivo `data/db.json` (que guarda a chave do TMDB, fontes e catálogo raspado) **não é versionado** — veja o `.gitignore`. Ele é criado automaticamente na primeira execução com valores padrão.

---

## 📺 Instalar no Stremio

1. Inicie o servidor (`npm start`).
2. Abra o Stremio → **Addons** → cole a URL do manifesto:
   ```
   http://localhost:7000/manifest.json
   ```
3. Clique em **Instalar**. Os catálogos "Filmes BR VOD" e "Séries BR VOD" aparecerão na tela inicial.

> Para acessar de outro dispositivo (celular/TV), exponha a porta `7000` na sua rede e use o IP/host correspondente no lugar de `localhost`.

---

## 🗂️ Estrutura do projeto

```
br-vod/
├── manifest.json        # Manifesto do addon Stremio
├── src/
│   ├── index.js         # Servidor Express: rotas do addon + API administrativa
│   ├── db.js            # Persistência em JSON e modelo de dados
│   ├── scraper.js       # Motor de scraping e parsing de títulos
│   ├── tmdb.js          # Cliente da API do TMDB
│   └── public/          # Painel administrativo (HTML/CSS/JS)
├── data/                # Banco de dados local (db.json — gerado em runtime)
└── docs/                # Amostras de HTML das fontes (referência de seletores)
```

---

## 🔌 Endpoints principais

**Addon Stremio**
- `GET /manifest.json` — manifesto
- `GET /catalog/:type/:id.json` — catálogo (com filtros `search`/`genre`/`skip`)
- `GET /meta/:type/:id.json` — metadados do item
- `GET /stream/:type/:id.json` — streams disponíveis

**API administrativa**
- `GET|POST /api/settings`, `POST /api/settings/test-tmdb`
- `GET|POST /api/sources`, `DELETE /api/sources/:id`
- `GET /api/items`, `DELETE /api/items/:id`, `POST /api/items/rematch`
- `POST /api/scrape/start`, `GET /api/scrape/status`, `GET /api/scrape/logs` (SSE)
- `GET /api/play/torrent/:infoHash` — streaming P2P
- `GET /api/health/torrent/:infoHash` — seeders/leechers do torrent (scrape de trackers)
- `GET /api/subtitles/...` — legendas e proxy SRT→VTT

---

## 📝 Notas

- O servidor captura exceções globais (`uncaughtException`/`unhandledRejection`) para evitar que erros assíncronos do WebTorrent derrubem o processo.
- O streaming P2P depende da existência de *seeds/peers* ativos no torrent; há timeout de 30s para obtenção dos metadados.

### Legendas no player

As legendas são buscadas automaticamente no OpenSubtitles (PT-BR e EN) quando o item possui IMDb ID. Ao abrir o player, a barra abaixo do vídeo informa quantas faixas foram encontradas — para ativá-las, use o botão **CC** (closed captions) nos controles do Plyr. Títulos muito recentes ou obscuros podem não ter legendas disponíveis.

### Saúde do torrent (seeders)

Na janela de detalhes de um item, cada link de torrent possui um botão **Verificar** na coluna *Saúde*. Ele consulta uma lista de trackers públicos (e os trackers originais do magnet, quando disponíveis) e exibe um badge com a contagem de seeders, ajudando a decidir se vale a pena iniciar o stream:

| Badge | Seeders | Significado |
|-------|---------|-------------|
| 🟢 Ótimo | ≥ 20 | Stream direto deve funcionar bem |
| 🔵 Razoável | 5–19 | Provavelmente funciona |
| 🟡 Poucos | 1–4 | Pode travar/buffer |
| 🔴 Sem seeders | 0 | Indisponível no momento |

> Links que não são torrents (diretos/embed) exibem **N/A**, pois a métrica de seeders só se aplica a P2P.

## 📄 Licença

Distribuído para fins educacionais. Adicione a licença de sua preferência (ex.: MIT).
