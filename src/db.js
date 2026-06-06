const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const DB_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DB_DIR, 'db.json');

const DEFAULT_DB = {
// ... (DEFAULT_DB structure here, we'll keep it exactly the same)

  settings: {
    tmdbApiKey: "",
    tmdbLanguage: "pt-BR",
    autoScrapeInterval: 0, // 0 = desativado, ou em horas
  },
  sources: [
    {
      id: "exemplo-filmes-torrent",
      name: "Exemplo Torrents",
      baseUrl: "https://exemplo-torrents.com",
      type: "movie",
      enabled: false,
      listUrl: "https://exemplo-torrents.com/filmes/page/{page}",
      startPage: 1,
      endPage: 1,
      selectors: {
        item: "article.torrent-card",
        title: "h2.torrent-title",
        link: "a.torrent-link",
        year: "span.torrent-year"
      },
      detailSelectors: {
        streamUrl: "a.magnet-download",
        streamUrlAttr: "href",
        streamRegex: ""
      }
    }
  ],
  items: [],
  logs: []
};

// Garantir que o diretório data existe
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

class Database extends EventEmitter {
  constructor() {
    super();
    this.cache = null;
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(DB_PATH)) {
        const fileContent = fs.readFileSync(DB_PATH, 'utf8');
        this.cache = JSON.parse(fileContent);
        // Garantir campos padrão se estiverem ausentes
        this.cache.settings = { ...DEFAULT_DB.settings, ...this.cache.settings };
        this.cache.sources = this.cache.sources || DEFAULT_DB.sources;
        this.cache.items = this.cache.items || DEFAULT_DB.items;
        this.cache.logs = this.cache.logs || DEFAULT_DB.logs;
      } else {
        this.cache = JSON.parse(JSON.stringify(DEFAULT_DB));
        this.save();
      }
    } catch (error) {
      console.error("Erro ao carregar banco de dados JSON, reiniciando:", error);
      this.cache = JSON.parse(JSON.stringify(DEFAULT_DB));
      this.save();
    }
  }

  save() {
    try {
      fs.writeFileSync(DB_PATH, JSON.stringify(this.cache, null, 2), 'utf8');
    } catch (error) {
      console.error("Erro ao salvar no banco de dados JSON:", error);
    }
  }

  // Settings
  getSettings() {
    return this.cache.settings;
  }

  saveSettings(settings) {
    this.cache.settings = { ...this.cache.settings, ...settings };
    this.save();
    return this.cache.settings;
  }

  // Sources
  getSources() {
    return this.cache.sources;
  }

  getSource(id) {
    return this.cache.sources.find(s => s.id === id);
  }

  saveSource(source) {
    const idx = this.cache.sources.findIndex(s => s.id === source.id);
    if (idx !== -1) {
      this.cache.sources[idx] = { ...this.cache.sources[idx], ...source };
    } else {
      this.cache.sources.push(source);
    }
    this.save();
    return source;
  }

  deleteSource(id) {
    this.cache.sources = this.cache.sources.filter(s => s.id !== id);
    this.save();
  }

  // Items (Movies and Series)
  getItems() {
    return this.cache.items;
  }

  getItem(id) {
    return this.cache.items.find(item => item.id === id);
  }

  getItemByTmdb(tmdbId, type) {
    return this.cache.items.find(item => item.tmdbId === parseInt(tmdbId) && item.type === type);
  }

  // Recupera os trackers originais armazenados para um determinado infoHash (em qualquer item/episódio)
  getTrackersByInfoHash(infoHash) {
    const hash = (infoHash || '').toLowerCase();
    for (const item of this.cache.items) {
      for (const st of (item.streams || [])) {
        if (st.infoHash === hash && Array.isArray(st.trackers)) return st.trackers;
      }
      for (const ep of (item.episodes || [])) {
        for (const st of (ep.streams || [])) {
          if (st.infoHash === hash && Array.isArray(st.trackers)) return st.trackers;
        }
      }
    }
    return [];
  }

  saveItem(item) {
    const idx = this.cache.items.findIndex(i => i.id === item.id);
    if (idx !== -1) {
      this.cache.items[idx] = item;
    } else {
      this.cache.items.push(item);
    }
    this.save();
    return item;
  }

  deleteItem(id) {
    this.cache.items = this.cache.items.filter(item => item.id !== id);
    this.save();
  }

  // Helper para salvar ou atualizar link de reprodução de forma inteligente
  addStream(type, tmdbId, metaData, streamInfo, season = null, episode = null) {
    const itemId = `brvod:${type}:${tmdbId}`;
    let item = this.getItem(itemId);

    if (!item) {
      item = {
        id: itemId,
        type: type,
        tmdbId: parseInt(tmdbId),
        title: metaData.name || metaData.title,
        metadata: {
          name: metaData.name || metaData.title,
          originalName: metaData.original_title || metaData.original_name || '',
          imdbId: metaData.imdb_id || '',
          poster: metaData.poster_path ? `https://image.tmdb.org/t/p/w500${metaData.poster_path}` : null,
          background: metaData.backdrop_path ? `https://image.tmdb.org/t/p/original${metaData.backdrop_path}` : null,
          description: metaData.overview || '',
          releaseInfo: type === 'movie' 
            ? (metaData.release_date ? metaData.release_date.substring(0, 4) : '') 
            : (metaData.first_air_date ? metaData.first_air_date.substring(0, 4) + '-' : ''),
          genres: metaData.genres ? metaData.genres.map(g => g.name) : [],
          logo: null,
          runtime: metaData.runtime ? `${metaData.runtime} min` : null
        },
        streams: [],
        episodes: []
      };
    } else {
      // Atualizar metadados caso estejam incompletos
      if (!item.metadata.poster && metaData.poster_path) {
        item.metadata.poster = `https://image.tmdb.org/t/p/w500${metaData.poster_path}`;
      }
      if (!item.metadata.background && metaData.backdrop_path) {
        item.metadata.background = `https://image.tmdb.org/t/p/original${metaData.backdrop_path}`;
      }
      if (!item.metadata.originalName) {
        item.metadata.originalName = metaData.original_title || metaData.original_name || '';
      }
      if (!item.metadata.imdbId) {
        item.metadata.imdbId = metaData.imdb_id || '';
      }
    }

    const newStream = {
      sourceId: streamInfo.sourceId,
      sourceName: streamInfo.sourceName,
      url: streamInfo.url || null,
      externalUrl: streamInfo.externalUrl || null,
      infoHash: streamInfo.infoHash || null,
      trackers: streamInfo.trackers || [],
      tags: streamInfo.tags || {},
      addedAt: new Date().toISOString()
    };

    if (type === 'movie') {
      // Remover stream duplicado da mesma fonte
      item.streams = item.streams.filter(s => s.sourceId !== streamInfo.sourceId);
      item.streams.push(newStream);
    } else if (type === 'series' && season !== null && episode !== null) {
      // Buscar ou criar episódio
      let ep = item.episodes.find(e => e.season === parseInt(season) && e.episode === parseInt(episode));
      if (!ep) {
        ep = {
          season: parseInt(season),
          episode: parseInt(episode),
          title: `Episódio ${episode}`,
          released: new Date().toISOString(),
          streams: []
        };
        item.episodes.push(ep);
      }
      // Ordenar episódios por temporada e número
      item.episodes.sort((a, b) => {
        if (a.season !== b.season) return a.season - b.season;
        return a.episode - b.episode;
      });

      // Remover stream duplicado da mesma fonte no episódio
      ep.streams = ep.streams.filter(s => s.sourceId !== streamInfo.sourceId);
      ep.streams.push(newStream);
    }

    this.saveItem(item);
    return item;
  }

  // Adiciona um stream para um item não encontrado no TMDB (Não-Associado)
  addUnmatchedStream(type, rawTitle, year, streamInfo, season = null, episode = null, originalTitle = '') {
    // Procurar se já temos um item não associado com esse mesmo título
    let item = this.cache.items.find(i => i.tmdbId === null && i.title === rawTitle && i.type === type);
    
    if (!item) {
      const id = `brvod:${type}:unmatched:${Math.random().toString(36).substring(2, 9)}`;
      item = {
        id: id,
        type: type,
        tmdbId: null, // indica não associado
        title: rawTitle,
        metadata: {
          name: rawTitle,
          originalName: originalTitle || '',
          poster: null, // Painel usará placeholder
          background: null,
          description: 'Este conteúdo não foi associado automaticamente ao TMDB. Use o painel administrativo para pesquisar e associar manualmente.',
          releaseInfo: year || '',
          genres: []
        },
        streams: [],
        episodes: []
      };
    } else {
      if (!item.metadata.originalName && originalTitle) {
        item.metadata.originalName = originalTitle;
      }
    }

    const newStream = {
      sourceId: streamInfo.sourceId,
      sourceName: streamInfo.sourceName,
      url: streamInfo.url || null,
      externalUrl: streamInfo.externalUrl || null,
      infoHash: streamInfo.infoHash || null,
      trackers: streamInfo.trackers || [],
      tags: streamInfo.tags || {},
      addedAt: new Date().toISOString()
    };

    if (type === 'movie') {
      item.streams = item.streams.filter(s => s.sourceId !== streamInfo.sourceId);
      item.streams.push(newStream);
    } else {
      const s = season || 1;
      const e = episode || 1;
      let ep = item.episodes.find(epItem => epItem.season === s && epItem.episode === e);
      if (!ep) {
        ep = {
          season: s,
          episode: e,
          title: `Episódio ${e}`,
          released: new Date().toISOString(),
          streams: []
        };
        item.episodes.push(ep);
      }
      ep.streams = ep.streams.filter(s => s.sourceId !== streamInfo.sourceId);
      ep.streams.push(newStream);
    }

    this.saveItem(item);
    return item;
  }

  // Logs
  getLogs() {
    return this.cache.logs;
  }

  addLog(level, message) {
    const logEntry = {
      timestamp: new Date().toISOString(),
      level: level, // 'info' | 'warn' | 'error' | 'success'
      message: message
    };
    
    // Printar no terminal também
    const color = level === 'error' ? '\x1b[31m' : level === 'success' ? '\x1b[32m' : level === 'warn' ? '\x1b[33m' : '\x1b[36m';
    console.log(`${color}[${level.toUpperCase()}] [${new Date().toLocaleTimeString()}] ${message}\x1b[0m`);

    this.cache.logs.push(logEntry);

    // Manter no máximo 300 logs para evitar consumo excessivo de memória
    if (this.cache.logs.length > 300) {
      this.cache.logs.shift();
    }
    
    this.save();
    
    // Emitir evento
    this.emit('log', logEntry);
  }

  clearLogs() {
    this.cache.logs = [];
    this.save();
  }
}

module.exports = new Database();
