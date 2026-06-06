// Captura de exceções globais para evitar que erros assíncronos do WebTorrent parem o servidor
process.on('uncaughtException', (err) => {
  console.error("Exceção não capturada (evitou crash do servidor):", err);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error("Rejeição de Promise não tratada em:", promise, "motivo:", reason);
});

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const db = require('./db');
const tmdb = require('./tmdb');
const scraper = require('./scraper');

const app = express();
const PORT = process.env.PORT || 7000;

let torrentClient;
import('webtorrent').then(module => {
  const WebTorrent = module.default;
  torrentClient = new WebTorrent();
  db.addLog('info', 'Cliente WebTorrent (P2P) inicializado com sucesso.');
}).catch(err => {
  db.addLog('error', `Falha ao inicializar o WebTorrent: ${err.message}`);
});

// Carregamento dinâmico do scraper de trackers (ESM) usado para verificar a saúde dos torrents (seeders)
let trackerScrape = null;
import('bittorrent-tracker').then(module => {
  trackerScrape = module.default.scrape;
}).catch(err => {
  db.addLog('error', `Falha ao carregar bittorrent-tracker: ${err.message}`);
});

// Lista ampla de trackers públicos usada para o scrape de saúde dos torrents
const HEALTH_TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://tracker.openbittorrent.com:6969/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://explodie.org:6969/announce',
  'udp://tracker.dler.org:6969/announce'
];

// Classifica a saúde do torrent com base na quantidade de seeders
function classifyHealth(seeders) {
  if (seeders >= 20) return 'high';   // ótimo: stream direto deve funcionar bem
  if (seeders >= 5) return 'medium';  // razoável
  if (seeders >= 1) return 'low';     // poucos seeders, pode travar
  return 'dead';                      // nenhum seeder
}

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Servir arquivos estáticos do painel administrativo
app.use(express.static(path.join(__dirname, 'public')));

// Middleware para limpar a extensão ".json" enviada pelo Stremio nos parâmetros
const cleanParams = (req, res, next) => {
  if (req.params.type) req.params.type = req.params.type.replace('.json', '');
  if (req.params.id) req.params.id = req.params.id.replace('.json', '');
  if (req.params.extra) req.params.extra = req.params.extra.replace('.json', '');
  next();
};

// ==========================================
// ROTAS DO ADDON STREMIO
// ==========================================

// 1. Manifesto do Addon
app.get('/manifest.json', (req, res) => {
  try {
    const manifestPath = path.join(__dirname, '..', 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      return res.status(404).json({ error: "manifest.json não encontrado" });
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    
    // Atualizar dinamicamente os gêneros disponíveis nos catálogos com base no banco
    const items = db.getItems();
    const movieGenres = [...new Set(items.filter(i => i.type === 'movie').flatMap(i => i.metadata.genres || []))];
    const seriesGenres = [...new Set(items.filter(i => i.type === 'series').flatMap(i => i.metadata.genres || []))];
    
    if (manifest.catalogs) {
      manifest.catalogs.forEach(cat => {
        const genExtra = cat.extra ? cat.extra.find(e => e.name === 'genre') : null;
        if (genExtra) {
          const genres = cat.type === 'movie' ? movieGenres : seriesGenres;
          if (genres.length > 0) {
            genExtra.options = genres;
          }
        }
      });
    }
    
    res.json(manifest);
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar manifesto: " + error.message });
  }
});

// 2. Catálogos do Addon (Filmes e Séries)
const handleCatalog = (req, res) => {
  const { type, id, extra } = req.params;
  
  // Filtrar itens do banco por tipo
  let items = db.getItems().filter(item => item.type === type);

  // Extrair filtros se houver
  let search = null;
  let genre = null;
  let skip = 0;

  if (extra) {
    // Stremio envia filtros como par chave=valor (ex: "search=Matrix" ou "genre=Ação")
    const extraParams = new URLSearchParams(extra);
    search = extraParams.get('search');
    genre = extraParams.get('genre');
    const skipVal = extraParams.get('skip');
    if (skipVal) skip = parseInt(skipVal) || 0;
  }

  // Filtrar por gênero
  if (genre) {
    items = items.filter(item => 
      item.metadata.genres && 
      item.metadata.genres.some(g => g.toLowerCase() === genre.toLowerCase())
    );
  }

  // Filtrar por pesquisa
  if (search) {
    items = items.filter(item => 
      item.title.toLowerCase().includes(search.toLowerCase()) ||
      (item.metadata.name && item.metadata.name.toLowerCase().includes(search.toLowerCase()))
    );
  }

  // Paginação simples
  const pageSize = 100;
  const paginatedItems = items.slice(skip, skip + pageSize);

  // Mapear para o formato que o Stremio espera (Metahub format)
  const metas = paginatedItems.map(item => ({
    id: item.id,
    type: item.type,
    name: item.metadata.name || item.title,
    poster: item.metadata.poster,
    background: item.metadata.background,
    description: item.metadata.description,
    releaseInfo: item.metadata.releaseInfo,
    genres: item.metadata.genres
  }));

  res.json({ metas });
};

app.get('/catalog/:type/:id.json', cleanParams, handleCatalog);
app.get('/catalog/:type/:id/:extra.json', cleanParams, handleCatalog);

// 3. Metadados do Item (Meta)
app.get('/meta/:type/:id.json', cleanParams, async (req, res) => {
  const { type, id } = req.params;
  
  let item;
  if (id.startsWith('brvod:')) {
    item = db.getItem(id);
  } else {
    item = db.getItems().find(i => i.type === type && i.metadata && i.metadata.imdbId === id);
  }
  
  if (!item) {
    return res.status(404).json({ error: "Item não encontrado" });
  }

  const meta = {
    id: item.id,
    type: item.type,
    name: item.metadata.name || item.title,
    poster: item.metadata.poster,
    background: item.metadata.background,
    description: item.metadata.description,
    releaseInfo: item.metadata.releaseInfo,
    genres: item.metadata.genres,
    runtime: item.metadata.runtime,
    logo: item.metadata.logo
  };

  // Se for série, precisamos expor o array de episódios no formato do Stremio
  if (type === 'series') {
    meta.videos = item.episodes.map(ep => ({
      id: `${item.id}:${ep.season}:${ep.episode}`,
      title: ep.title || `Temporada ${ep.season} - Episódio ${ep.episode}`,
      season: ep.season,
      episode: ep.episode,
      released: ep.released || new Date().toISOString()
    }));
  }

  res.json({ meta });
});

// 4. Fluxo de Reprodução (Streams)
app.get('/stream/:type/:id.json', cleanParams, (req, res) => {
  const { type, id } = req.params;
  let streams = [];
  
  db.addLog('info', `[Stremio] Requisição de streams recebida - Tipo: "${type}", ID: "${id}"`);

  if (type === 'movie') {
    let item;
    if (id.startsWith('brvod:')) {
      item = db.getItem(id);
    } else {
      // É um ID do IMDB (ex: tt37961742)
      item = db.getItems().find(i => i.type === 'movie' && i.metadata && i.metadata.imdbId === id);
    }
    if (item) {
      db.addLog('info', `[Stremio] Filme correspondente encontrado no catálogo: "${item.title}"`);
      if (item.streams) {
        streams = item.streams;
      }
    } else {
      db.addLog('warn', `[Stremio] Nenhum filme correspondente ao ID "${id}" encontrado no catálogo.`);
    }
  } else if (type === 'series') {
    const parts = id.split(':');
    let item = null;
    let season = null;
    let episode = null;

    if (id.startsWith('brvod:')) {
      // ID interno: "brvod:series:tmdbId:season:episode"
      if (parts.length >= 5) {
        const tmdbId = parts[2];
        season = parseInt(parts[3]);
        episode = parseInt(parts[4]);
        item = db.getItemByTmdb(tmdbId, 'series');
      }
    } else {
      // ID do IMDB: "tt1234567:season:episode"
      if (parts.length >= 3) {
        const imdbId = parts[0];
        season = parseInt(parts[1]);
        episode = parseInt(parts[2]);
        item = db.getItems().find(i => i.type === 'series' && i.metadata && i.metadata.imdbId === imdbId);
      }
    }

    if (item && season !== null && episode !== null) {
      db.addLog('info', `[Stremio] Série correspondente encontrada: "${item.title}" (T${season}E${episode})`);
      const ep = item.episodes.find(e => e.season === season && e.episode === episode);
      if (ep && ep.streams) {
        streams = ep.streams;
      }
    } else {
      db.addLog('warn', `[Stremio] Nenhuma série correspondente ao ID "${id}" encontrada no catálogo.`);
    }
  }

  // Formatar streams para o Stremio
  const formattedStreams = streams.map(st => {
    const tags = st.tags || {};
    const qualParts = [];
    if (tags.quality) qualParts.push(tags.quality);
    if (tags.resolution) qualParts.push(tags.resolution);
    if (tags.audio) qualParts.push(tags.audio);
    
    const tagString = qualParts.length > 0 ? ` [${qualParts.join(' | ')}]` : '';

    const streamObj = {
      name: `BR VOD\n${st.sourceName}${tagString}`,
      title: `${st.sourceName}\n${st.infoHash ? '🧲 Torrent (Magnet)' : '🔗 Link Direto'}${tagString}`
    };

    if (st.infoHash) {
      streamObj.infoHash = st.infoHash;
      // Stremio baixa os metadados do torrent usando trackers
      streamObj.sources = [
        "tracker.coppersurfer.tk:6969/announce",
        "tracker.leechers-paradise.org:6969/announce",
        "udp://tracker.opentrackr.org:1337/announce",
        "udp://tracker.coppersurfer.tk:6969/announce",
        "udp://open.demonii.com:1337/announce"
      ];
    } else if (st.externalUrl) {
      streamObj.externalUrl = st.externalUrl;
    } else {
      streamObj.url = st.url;
    }

    return streamObj;
  });

  db.addLog('info', `[Stremio] Retornando ${formattedStreams.length} stream(s) para o ID "${id}"`);
  res.json({ streams: formattedStreams });
});

// ==========================================
// ROTAS DA API ADMINISTRATIVA
// ==========================================

// Configurações
app.get('/api/settings', (req, res) => {
  res.json(db.getSettings());
});

app.post('/api/settings', (req, res) => {
  const { tmdbApiKey, tmdbLanguage, autoScrapeInterval } = req.body;
  const newSettings = db.saveSettings({
    tmdbApiKey,
    tmdbLanguage,
    autoScrapeInterval: parseInt(autoScrapeInterval) || 0
  });
  
  // Atualiza o agendador de scraping no motor
  scraper.updateScheduler();
  res.json({ success: true, settings: newSettings });
});

// Testar Chave TMDB
app.post('/api/settings/test-tmdb', async (req, res) => {
  const { apiKey } = req.body;
  if (!apiKey) return res.json({ success: false, message: "Chave de API não informada." });
  
  const success = await tmdb.testConnection(apiKey);
  if (success) {
    res.json({ success: true, message: "Conexão com TMDB realizada com sucesso!" });
  } else {
    res.json({ success: false, message: "Falha na conexão. Verifique sua chave API do TMDB." });
  }
});

// Fontes (Sources)
app.get('/api/sources', (req, res) => {
  res.json(db.getSources());
});

app.post('/api/sources', (req, res) => {
  const source = req.body;
  if (!source.id || !source.name || !source.baseUrl || !source.listUrl) {
    return res.status(400).json({ error: "Dados incompletos para a fonte" });
  }
  
  const savedSource = db.saveSource(source);
  res.json({ success: true, source: savedSource });
});

app.delete('/api/sources/:id', (req, res) => {
  db.deleteSource(req.params.id);
  res.json({ success: true });
});

// Itens Raspados
app.get('/api/items', (req, res) => {
  res.json(db.getItems());
});

app.delete('/api/items/:id', (req, res) => {
  db.deleteItem(req.params.id);
  res.json({ success: true });
});

// Pesquisar TMDB (para re-associação manual)
app.get('/api/tmdb/search', async (req, res) => {
  const { query, type } = req.query;
  if (!query) return res.json([]);
  
  const results = await tmdb.searchAll(query, type || 'movie');
  res.json(results);
});

// Re-associar Item com TMDB
app.post('/api/items/rematch', async (req, res) => {
  const { itemId, tmdbId } = req.body;
  if (!itemId || !tmdbId) {
    return res.status(400).json({ error: "itemId e tmdbId são obrigatórios" });
  }
  
  const success = await scraper.rematchItem(itemId, tmdbId);
  if (success) {
    res.json({ success: true });
  } else {
    res.status(500).json({ error: "Falha ao re-associar o item" });
  }
});

// Controle do Scraper
app.post('/api/scrape/start', async (req, res) => {
  const success = await scraper.startScrape();
  res.json({ success });
});

app.get('/api/scrape/status', (req, res) => {
  res.json({ isScraping: scraper.isScraping });
});

// Limpar Logs
app.post('/api/scrape/logs/clear', (req, res) => {
  db.clearLogs();
  res.json({ success: true });
});

// Server-Sent Events (SSE) para logs em tempo real
app.get('/api/scrape/logs', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  // Enviar logs antigos armazenados para preencher o console
  const oldLogs = db.getLogs();
  oldLogs.forEach(log => {
    res.write(`data: ${JSON.stringify(log)}\n\n`);
  });

  const onLog = (logEntry) => {
    res.write(`data: ${JSON.stringify(logEntry)}\n\n`);
  };

  db.on('log', onLog);

  req.on('close', () => {
    db.off('log', onLog);
  });
});

// ==========================================
// API DE VIDEO PLAYER & LEGENDAS
// ==========================================

// Rota de streaming de torrent (P2P para HTTP)
app.get('/api/play/torrent/:infoHash', async (req, res) => {
  const infoHash = req.params.infoHash;
  if (!torrentClient) {
    return res.status(503).json({ error: "O cliente WebTorrent ainda está sendo inicializado. Tente novamente em alguns segundos." });
  }
  let torrent = await torrentClient.get(infoHash);
  
  const handleTorrent = (t) => {
    // Se o torrent ainda não obteve os metadados (files está undefined), esperamos ficar pronto
    if (!t.files) {
      const timeoutId = setTimeout(() => {
        t.off('ready', onReady);
        t.off('error', onError);
        if (!res.headersSent) {
          res.status(504).json({ error: "Tempo limite esgotado ao buscar metadados do torrent (sem sementes/peers ativos)." });
        }
      }, 30000); // 30 segundos de timeout

      const onReady = () => {
        clearTimeout(timeoutId);
        t.off('error', onError);
        handleTorrent(t);
      };

      const onError = (err) => {
        clearTimeout(timeoutId);
        t.off('ready', onReady);
        if (!res.headersSent) {
          res.status(500).json({ error: "Erro no torrent: " + err.message });
        }
      };

      t.once('ready', onReady);
      t.once('error', onError);
      return;
    }

    try {
      // Buscar arquivos de vídeo no torrent
      const videoExtensions = ['.mp4', '.mkv', '.avi', '.webm', '.mov'];
      const videoFiles = t.files.filter(f => videoExtensions.some(ext => f.name.toLowerCase().endsWith(ext)));
      
      if (videoFiles.length === 0) {
        return res.status(404).json({ error: "Nenhum arquivo de vídeo compatível encontrado no torrent." });
      }
      
      // Pegar o maior arquivo de vídeo
      videoFiles.sort((a, b) => b.length - a.length);
      const file = videoFiles[0];
      
      const range = req.headers.range;
      if (!range) {
        res.setHeader('Content-Length', file.length);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Accept-Ranges', 'bytes');
        const stream = file.createReadStream();
        
        stream.on('error', (err) => {
          console.error("Erro na stream de leitura do torrent:", err.message);
        });

        stream.pipe(res);
        return;
      }
      
      const parts = range.replace(/bytes=/, "").split("-");
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : file.length - 1;
      const chunksize = (end - start) + 1;
      
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${file.length}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunksize,
        'Content-Type': 'video/mp4'
      });
      
      const stream = file.createReadStream({ start, end });
      
      stream.on('error', (err) => {
        console.error("Erro na stream de leitura do torrent (range):", err.message);
      });

      stream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: "Erro interno no streaming do torrent: " + err.message });
      }
    }
  };
  
  if (torrent) {
    handleTorrent(torrent);
  } else {
    db.addLog('info', `Inicializando streaming do torrent via P2P: ${infoHash}`);
    // Combina trackers padrão com os trackers originais do torrent (se armazenados) para melhorar a descoberta de peers
    const defaultAnnounce = [
      "udp://tracker.opentrackr.org:1337/announce",
      "udp://tracker.coppersurfer.tk:6969/announce",
      "udp://tracker.leechers-paradise.org:6969/announce",
      "udp://open.demonii.com:1337/announce",
      "udp://exodus.desync.com:6969/announce"
    ];
    const announce = [...new Set([...defaultAnnounce, ...db.getTrackersByInfoHash(infoHash)])];
    torrentClient.add(`magnet:?xt=urn:btih:${infoHash}`, { announce }, handleTorrent);
  }
});

// Verificar a saúde de um torrent (quantidade de seeders/leechers) via scrape de trackers
// Indica ao usuário se um stream direto/P2P tende a funcionar bem.
app.get('/api/health/torrent/:infoHash', (req, res) => {
  const infoHash = (req.params.infoHash || '').toLowerCase().replace('.json', '');

  if (!/^[a-f0-9]{40}$/.test(infoHash)) {
    return res.status(400).json({ error: 'infoHash inválido (esperado hash hexadecimal de 40 caracteres).' });
  }
  if (!trackerScrape) {
    return res.status(503).json({ error: 'Verificador de trackers ainda inicializando. Tente novamente em instantes.' });
  }

  // Combina a lista pública com os trackers originais armazenados para este torrent (se houver)
  const storedTrackers = db.getTrackersByInfoHash(infoHash);
  const announceList = [...new Set([...HEALTH_TRACKERS, ...storedTrackers])];

  let seeders = 0;
  let leechers = 0;
  let trackersResponded = 0;
  let finished = false;
  const clients = [];

  const finish = () => {
    if (finished) return;
    finished = true;
    clients.forEach(c => { try { c.destroy(); } catch (e) { /* ignora */ } });
    res.json({
      infoHash,
      seeders,
      leechers,
      trackersResponded,
      health: trackersResponded === 0 ? 'unknown' : classifyHealth(seeders)
    });
  };

  // Faz o scrape de cada tracker individualmente e agrega o maior valor encontrado
  announceList.forEach(tr => {
    try {
      const client = trackerScrape({ infoHash, announce: tr }, (err, data) => {
        if (!err && data) {
          trackersResponded++;
          seeders = Math.max(seeders, data.complete || 0);
          leechers = Math.max(leechers, data.incomplete || 0);
        }
      });
      clients.push(client);
    } catch (e) { /* ignora trackers inválidos */ }
  });

  // Tempo máximo aguardando respostas dos trackers
  setTimeout(finish, 8000);
});

// Auxiliar para conversão SRT para WebVTT
function srtToVtt(srtContent) {
  let vtt = srtContent.trim();
  if (!vtt.startsWith('WEBVTT')) {
    vtt = 'WEBVTT\n\n' + vtt;
  }
  // Substitui vírgula por ponto em marcações de tempo: 00:00:00,000 -> 00:00:00.000
  vtt = vtt.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return vtt;
}

// Proxy de legendas para evitar CORS no browser
app.get('/api/subtitles/proxy', async (req, res) => {
  const subUrl = req.query.url;
  if (!subUrl) {
    return res.status(400).send("Parâmetro URL ausente.");
  }
  
  try {
    const response = await axios.get(subUrl, { 
      responseType: 'text',
      timeout: 6000 
    });
    
    let content = response.data;
    
    // Se for formato SRT (ou não começar com WEBVTT), convertemos para VTT
    if (subUrl.toLowerCase().endsWith('.srt') || !content.trim().startsWith('WEBVTT')) {
      content = srtToVtt(content);
    }
    
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.send(content);
  } catch (error) {
    res.status(500).send("Erro ao obter legenda via proxy: " + error.message);
  }
});

// Busca de legendas em português/inglês via API OpenSubtitles do Stremio
app.get('/api/subtitles/:type/:itemId', async (req, res) => {
  const { type, itemId } = req.params;
  const { season, episode } = req.query;
  
  let actualItemId = itemId;
  let s = season;
  let e = episode;

  if (type === 'series' || type === 'tv') {
    const parts = itemId.split(':');
    if (parts.includes('unmatched')) {
      if (parts.length >= 6) {
        actualItemId = parts.slice(0, 4).join(':');
        s = s || parts[4];
        e = e || parts[5];
      }
    } else {
      if (parts.length >= 5) {
        actualItemId = parts.slice(0, 3).join(':');
        s = s || parts[3];
        e = e || parts[4];
      }
    }
  }

  const item = db.getItem(actualItemId);
  if (!item) {
    return res.status(404).json({ error: "Item não encontrado." });
  }
  
  const imdbId = item.metadata.imdbId;
  if (!imdbId) {
    return res.json({ subtitles: [] });
  }
  
  try {
    let subLookupId = imdbId;
    if (type === 'series' || type === 'tv') {
      if (s && e) {
        subLookupId = `${imdbId}:${s}:${e}`;
      } else {
        subLookupId = `${imdbId}:1:1`;
      }
    }

    const stremioType = (type === 'tv' || type === 'series') ? 'series' : 'movie';
    const url = `https://opensubtitles-v3.stremio.technology/subtitles/${stremioType}/${subLookupId}.json`;

    // Base URL dinâmica para que o proxy funcione mesmo quando acessado de outro dispositivo (celular/TV)
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    
    db.addLog('info', `Buscando legendas OpenSubtitles em: ${url}`);
    
    const response = await axios.get(url, { timeout: 6000 });
    
    const allSubs = response.data.subtitles || [];
    
    // Filtrar PT-BR e EN
    const filteredSubs = allSubs.filter(sub => 
      sub.lang === 'por' || 
      sub.lang === 'pob' || 
      sub.lang === 'eng'
    ).map(sub => {
      const label = sub.lang === 'por' || sub.lang === 'pob' ? 'Português' : 'English';
      return {
        id: sub.id,
        lang: sub.lang,
        label: label,
        src: `${baseUrl}/api/subtitles/proxy?url=${encodeURIComponent(sub.url)}`
      };
    });
    
    res.json({ subtitles: filteredSubs });
  } catch (error) {
    console.error("Erro ao obter legendas:", error.message);
    res.json({ subtitles: [] });
  }
});

// Iniciar servidor
app.listen(PORT, () => {
  db.addLog('info', `Servidor iniciado na porta ${PORT}`);
  db.addLog('info', `Addon Stremio disponível em: http://localhost:${PORT}/manifest.json`);
  db.addLog('info', `Painel Administrativo disponível em: http://localhost:${PORT}`);
});
