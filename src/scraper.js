const axios = require('axios');
const cheerio = require('cheerio');
const db = require('./db');
const tmdb = require('./tmdb');

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function parseTitle(rawTitle) {
  let title = rawTitle.trim();
  let year = null;
  let season = null;
  let episode = null;
  let type = 'movie';

  // 1. Extrair ano de lançamento entre parênteses primeiro (evita pegar ano que faz parte do título do filme, ex: "México 1986")
  const parenthesisYearRegex = /\((?:Filme de |Série de |Desenho de |Temporada de |Ano )?(\d{4})\)/i;
  const parenYearMatch = title.match(parenthesisYearRegex);
  if (parenYearMatch) {
    year = parenYearMatch[1];
    title = title.replace(parenthesisYearRegex, '').trim();
  }

  // 2. Limpar termos comuns em títulos de sites de torrent/streaming
  title = title
    .replace(/^Assistir\s+/gi, '')
    .replace(/\b(Online|Dublado|Legendado|Dual\s+Áudio|Dual\s+Audio|Dublada|Legendada|Nacional|Torrent|Download|Completo|FHD|HD|4K|WEB-DL|BluRay|Rip|1080p|720p|Dual|Multi|CAM|TS|CAMRip|Telesync|HDTC)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  // 3. Se não extraiu o ano dos parênteses, tentar o padrão geral no final
  if (!year) {
    const yearRegex = /\b(19\d\d|20\d\d)\b/;
    const yearMatch = title.match(yearRegex);
    if (yearMatch) {
      year = yearMatch[1];
      title = title.replace(yearRegex, '').replace(/[()]/g, '').trim();
    }
  }

  // 4. Testar padrões de séries e episódios
  // Padrões de Episódio Específico (Temporada + Episódio)
  const s01e02Regex = /\bS(\d+)\s*E(\d+)\b/i;
  const xRegex = /\b(\d+)x(\d+)\b/i;
  const tempEpRegex = /Temporada\s*(\d+)\s*(?:Epis[oó]dio|Ep)?\s*(\d+)/i;
  const ordTempEpRegex = /(\d+)ª?\s*Temporada\s*(?:Epis[oó]dio|Ep)?\s*(\d+)/i;

  // Padrões de Temporada Completa (sem episódio específico)
  const ordTempRegex = /(\d+)ª?\s*Temporada/i;
  const tempRegex = /Temporada\s*(\d+)/i;

  let match;
  if ((match = title.match(s01e02Regex))) {
    type = 'series';
    season = parseInt(match[1]);
    episode = parseInt(match[2]);
    title = title.split(s01e02Regex)[0];
  } else if ((match = title.match(xRegex))) {
    type = 'series';
    season = parseInt(match[1]);
    episode = parseInt(match[2]);
    title = title.split(xRegex)[0];
  } else if ((match = title.match(tempEpRegex))) {
    type = 'series';
    season = parseInt(match[1]);
    episode = parseInt(match[2]);
    title = title.split(tempEpRegex)[0];
  } else if ((match = title.match(ordTempEpRegex))) {
    type = 'series';
    season = parseInt(match[1]);
    episode = parseInt(match[2]);
    title = title.split(ordTempEpRegex)[0];
  } else if ((match = title.match(ordTempRegex))) {
    type = 'series';
    season = parseInt(match[1]);
    episode = null; // Indica temporada completa
    title = title.split(ordTempRegex)[0];
  } else if ((match = title.match(tempRegex))) {
    type = 'series';
    season = parseInt(match[1]);
    episode = null; // Indica temporada completa
    title = title.split(tempRegex)[0];
  }

  // Limpar sujeiras e delimitadores extras do título
  title = title
    .replace(/[-–—:|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Limpar traços ou barras órfãs no final
  title = title.replace(/\s+-\s*$/, '').trim();

  return { title, year, type, season, episode };
}

function extractInfoHash(url) {
  if (url && url.startsWith('magnet:')) {
    const match = url.match(/btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/i);
    if (match) {
      return match[1].toLowerCase();
    }
  }
  return null;
}

// Extrai a lista de trackers (parâmetros tr=) de um magnet link.
// Preserva os trackers originais do torrent, úteis para verificar seeders e melhorar o streaming.
function extractTrackers(url) {
  const trackers = [];
  if (url && url.startsWith('magnet:')) {
    const regex = /[?&]tr=([^&]+)/g;
    let m;
    while ((m = regex.exec(url)) !== null) {
      try {
        trackers.push(decodeURIComponent(m[1]));
      } catch (e) {
        trackers.push(m[1]);
      }
    }
  }
  return trackers;
}

function extractTags(rawTitle) {
  const title = rawTitle.toLowerCase();
  
  // 1. Resolução
  let resolution = null;
  if (title.match(/\b(2160p|4k)\b/)) resolution = '4K';
  else if (title.match(/\b1080p\b/)) resolution = '1080p';
  else if (title.match(/\b720p\b/)) resolution = '720p';
  
  // 2. Qualidade
  let quality = 'WEB-DL'; // padrão
  if (title.match(/\b(bluray|bdrip|brrip)\b/)) quality = 'BluRay';
  else if (title.match(/\b(web-dl|webrip|web)\b/)) quality = 'WEB-DL';
  else if (title.match(/\b(camrip|cam|ts|telesync|hdtc)\b/)) quality = 'CAM/TS';
  else if (title.match(/\bhdtv\b/)) quality = 'HDTV';

  // 3. Áudio / Idioma
  let audio = 'Legendado'; // padrão
  if (title.match(/\b(dublado|dual\s+áudio|dual\s+audio|dub)\b/)) {
    audio = title.match(/\b(dual\s+áudio|dual\s+audio)\b/) ? 'Dual Áudio' : 'Dublado';
  } else if (title.match(/\bnacional\b/)) {
    audio = 'Nacional';
  } else if (title.match(/\blegendado\b/)) {
    audio = 'Legendado';
  }
  
  return { resolution, quality, audio };
}

function extractOriginalTitle(html) {
  const $ = cheerio.load(html);
  
  // 1. Tentar por texto no body com Regex
  const bodyText = $('body').text();
  const match = bodyText.match(/T[ií]tulo\s+Original\s*:\s*([^\n\r|()\-–—]+)/i);
  if (match && match[1]) {
    const cleaned = match[1].trim();
    if (cleaned.length > 1) {
      return cleaned;
    }
  }
  
  // 2. Fallback: buscar o segundo strong dentro do bloco de infos (Apache específico)
  const secondStrong = $('.infos strong').eq(1).text().trim();
  if (secondStrong && !secondStrong.includes('Dublado') && !secondStrong.includes('Legendado') && !secondStrong.includes('Lançamento') && secondStrong.length > 1) {
    return secondStrong;
  }
  
  return null;
}

class ScraperEngine {
  constructor() {
    this.isScraping = false;
    this.schedulerId = null;
    this.initScheduler();
  }

  initScheduler() {
    const settings = db.getSettings();
    if (this.schedulerId) {
      clearInterval(this.schedulerId);
      this.schedulerId = null;
    }

    if (settings.autoScrapeInterval > 0) {
      const ms = settings.autoScrapeInterval * 60 * 60 * 1000;
      db.addLog('info', `Agendador ativado: raspagem automática programada a cada ${settings.autoScrapeInterval} horas.`);
      this.schedulerId = setInterval(() => {
        this.startScrape();
      }, ms);
    }
  }

  updateScheduler() {
    this.initScheduler();
  }

  async startScrape() {
    if (this.isScraping) {
      db.addLog('warn', "Um processo de raspagem já está em execução.");
      return false;
    }

    const apiKey = db.getSettings().tmdbApiKey;
    if (!apiKey) {
      db.addLog('error', "Raspagem cancelada: A chave API do TMDB não está configurada nas Configurações.");
      return false;
    }

    this.isScraping = true;
    db.addLog('info', "Iniciando processo de raspagem de fontes...");

    // Executa em segundo plano para não travar o Express
    this.runScrapingProcess().finally(() => {
      this.isScraping = false;
      db.addLog('info', "Processo de raspagem finalizado.");
    });

    return true;
  }

  async runScrapingProcess() {
    const sources = db.getSources().filter(s => s.enabled);
    if (sources.length === 0) {
      db.addLog('warn', "Nenhuma fonte ativa encontrada para raspar.");
      return;
    }

    for (const source of sources) {
      db.addLog('info', `Iniciando raspagem da fonte: ${source.name}`);
      
      const start = source.startPage || 1;
      const end = source.endPage || 1;

      for (let page = start; page <= end; page++) {
        const url = source.listUrl.replace('{page}', page);
        db.addLog('info', `Acessando listagem da página ${page}: ${url}`);

        try {
          const response = await axios.get(url, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36'
            },
            timeout: 10000
          });

          const $ = cheerio.load(response.data);
          const items = $(source.selectors.item);
          
          db.addLog('info', `Encontrados ${items.length} itens na página ${page}`);

          for (let i = 0; i < items.length; i++) {
            const itemElement = items.eq(i);
            
            // Extrair título
            const rawTitle = itemElement.find(source.selectors.title).text().trim();
            
            // Extrair link de detalhe
            let detailUrl = itemElement.find(source.selectors.link).attr('href');
            if (detailUrl && !detailUrl.startsWith('http')) {
              // Resolver caminho relativo
              detailUrl = new URL(detailUrl, source.baseUrl).href;
            }

            // Extrair ano opcionalmente da listagem
            let year = null;
            if (source.selectors.year) {
              year = itemElement.find(source.selectors.year).text().trim();
              const match = year.match(/\b(19\d\d|20\d\d)\b/);
              if (match) year = match[1];
            }

            if (!rawTitle || !detailUrl) {
              continue;
            }

            // Pausa pequena de cortesia para o servidor de origem
            await sleep(1000);

            // Se já temos esse link mapeado na fonte, podemos ignorar para economizar requisições
            const existingItem = db.getItems().find(it => {
              if (source.type === 'movie') {
                return it.streams.some(st => st.sourceId === source.id && (st.url === detailUrl || st.externalUrl === detailUrl));
              } else {
                return it.episodes.some(ep => ep.streams.some(st => st.sourceId === source.id && (st.url === detailUrl || st.externalUrl === detailUrl)));
              }
            });

            if (existingItem) {
              db.addLog('info', `Item '${rawTitle}' já raspado anteriormente. Pulando.`);
              continue;
            }

            db.addLog('info', `Raspando detalhes de: "${rawTitle}"...`);
            
            try {
              // Acessar a página de detalhes para obter o link do player/torrent
              const detailResponse = await axios.get(detailUrl, {
                headers: {
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36'
                },
                timeout: 10000
              });

              const $detail = cheerio.load(detailResponse.data);
              
              // Extrair link do stream
              let streamLink = '';
              const streamSel = source.detailSelectors.streamUrl;
              const streamAttr = source.detailSelectors.streamUrlAttr || 'src';

              if (streamAttr === 'text') {
                streamLink = $detail(streamSel).text().trim();
              } else if (streamAttr === 'html') {
                streamLink = $detail(streamSel).html() || '';
              } else {
                streamLink = $detail(streamSel).attr(streamAttr) || '';
              }

              if (!streamLink) {
                db.addLog('warn', `Não foi possível extrair link com o seletor '${streamSel}' em ${detailUrl}`);
                continue;
              }

              // Aplicar Expressão Regular opcional
              if (source.detailSelectors.streamRegex) {
                const regex = new RegExp(source.detailSelectors.streamRegex);
                const match = streamLink.match(regex);
                if (match && match[1]) {
                  streamLink = match[1];
                }
              }

              if (!streamLink) {
                continue;
              }

              // Normalizar links magnéticos ou relativos
              if (streamLink.startsWith('magnet:')) {
                // É um torrent
              } else if (!streamLink.startsWith('http') && !streamLink.startsWith('//')) {
                streamLink = new URL(streamLink, source.baseUrl).href;
              } else if (streamLink.startsWith('//')) {
                streamLink = 'https:' + streamLink;
              }

              // Processar o título para o TMDB
              const parsedInfo = parseTitle(rawTitle);
              // Capturar tags de qualidade do título original
              const tags = extractTags(rawTitle);
              // Usar o ano extraído do título se disponível, senão o da listagem
              const searchYear = parsedInfo.year || year;
              const searchType = source.type === 'movie' ? 'movie' : 'series';

              // Extrair título original da página de detalhes
              let originalTitle = extractOriginalTitle(detailResponse.data);
              if (originalTitle) {
                // Limpar tags do título original também para busca no TMDB
                originalTitle = originalTitle
                  .replace(/\b(Online|Dublado|Legendado|Dual\s+Áudio|Dual\s+Audio|Dublada|Legendada|Nacional|Torrent|Download|Completo|FHD|HD|4K|WEB-DL|BluRay|Rip|1080p|720p|Dual|Multi|CAM|TS|CAMRip|Telesync|HDTC)\b/gi, '')
                  .replace(/[-–—:|]/g, ' ')
                  .replace(/\s+/g, ' ')
                  .trim();
                db.addLog('info', `Título original extraído e limpo: "${originalTitle}"`);
              }

              const isNacional = tags.audio === 'Nacional';
              db.addLog('info', `Buscando no TMDB: "${parsedInfo.title}" (${searchYear || 'Ano N/A'}) [Tipo: ${searchType}] [Nacional: ${isNacional}]`);

              // Buscar no TMDB pelo título em português
              let tmdbResult = await tmdb.search(parsedInfo.title, searchType, searchYear, isNacional);

              // Se não encontrou, tenta buscar pelo título original
              if (!tmdbResult && originalTitle) {
                db.addLog('info', `Não encontrado pelo título em português. Buscando pelo título original: "${originalTitle}"...`);
                tmdbResult = await tmdb.search(originalTitle, searchType, searchYear, isNacional);
              }

              const infoHash = extractInfoHash(streamLink);
              const trackers = extractTrackers(streamLink);
              const streamInfo = {
                sourceId: source.id,
                sourceName: source.name,
                url: infoHash ? null : streamLink,
                externalUrl: infoHash ? null : (streamLink.includes('embed') || streamLink.includes('iframe') ? streamLink : null),
                infoHash: infoHash,
                trackers: trackers,
                tags: tags
              };

              if (!tmdbResult) {
                db.addLog('warn', `Sem correspondência no TMDB para: "${parsedInfo.title}". Salvando como Não-Associado.`);
                
                if (searchType === 'movie') {
                  db.addUnmatchedStream('movie', rawTitle, searchYear, streamInfo, null, null, originalTitle);
                } else {
                  db.addUnmatchedStream('series', rawTitle, searchYear, streamInfo, parsedInfo.season || 1, parsedInfo.episode || 1, originalTitle);
                }
                continue;
              }

              // Buscar detalhes completos do item no TMDB
              const tmdbDetails = await tmdb.getDetails(tmdbResult.id, searchType);
              if (!tmdbDetails) continue;

              if (searchType === 'movie') {
                db.addStream('movie', tmdbDetails.id, tmdbDetails, streamInfo);
                db.addLog('success', `Filme adicionado com sucesso: "${tmdbDetails.title || tmdbDetails.name}"`);
              } else {
                // É série. Como definimos temporada e episódio?
                let s = parsedInfo.season || 1;
                let e = parsedInfo.episode;

                if (e !== null && e !== undefined) {
                  // Episódio específico
                  db.addStream('series', tmdbDetails.id, tmdbDetails, streamInfo, s, e);
                  db.addLog('success', `Episódio S${s.toString().padStart(2, '0')}E${e.toString().padStart(2, '0')} de "${tmdbDetails.name}" adicionado.`);
                } else {
                  // Temporada completa! Mapear para todos os episódios da temporada
                  db.addLog('info', `Temporada completa detectada (S${s}). Buscando lista de episódios no TMDB...`);
                  const seasonDetails = await tmdb.getSeasonDetails(tmdbDetails.id, s);
                  if (seasonDetails && seasonDetails.episodes) {
                    db.addLog('info', `Encontrados ${seasonDetails.episodes.length} episódios na temporada ${s}. Associando torrent...`);
                    for (const ep of seasonDetails.episodes) {
                      db.addStream('series', tmdbDetails.id, tmdbDetails, streamInfo, s, ep.episode_number);
                    }
                    db.addLog('success', `Temporada ${s} completa de "${tmdbDetails.name}" adicionada (${seasonDetails.episodes.length} episódios).`);
                  } else {
                    // Fallback para episódio 1 se não puder ler TMDB
                    db.addStream('series', tmdbDetails.id, tmdbDetails, streamInfo, s, 1);
                    db.addLog('warn', `Não foi possível obter episódios do TMDB para a temporada S${s}. Adicionado apenas ao episódio 1.`);
                  }
                }
              }

            } catch (err) {
              db.addLog('error', `Erro ao raspar detalhe de ${detailUrl}: ${err.message}`);
            }
          }

        } catch (err) {
          db.addLog('error', `Erro ao acessar listagem ${url}: ${err.message}`);
        }
      }
    }
  }

  // Permite re-associar um item já existente no banco de dados com outro ID do TMDB
  async rematchItem(itemId, newTmdbId) {
    const item = db.getItem(itemId);
    if (!item) return false;

    try {
      const type = item.type;
      const tmdbDetails = await tmdb.getDetails(newTmdbId, type);
      if (!tmdbDetails) return false;

      // Cria um novo item com os novos dados do TMDB
      const newItemId = `brvod:${type}:${newTmdbId}`;
      const updatedItem = {
        id: newItemId,
        type: type,
        tmdbId: parseInt(newTmdbId),
        title: tmdbDetails.name || tmdbDetails.title,
        metadata: {
          name: tmdbDetails.name || tmdbDetails.title,
          originalName: tmdbDetails.original_title || tmdbDetails.original_name || '',
          imdbId: tmdbDetails.imdb_id || '',
          poster: tmdbDetails.poster_path ? `https://image.tmdb.org/t/p/w500${tmdbDetails.poster_path}` : null,
          background: tmdbDetails.backdrop_path ? `https://image.tmdb.org/t/p/original${tmdbDetails.backdrop_path}` : null,
          description: tmdbDetails.overview || '',
          releaseInfo: type === 'movie' 
            ? (tmdbDetails.release_date ? tmdbDetails.release_date.substring(0, 4) : '') 
            : (tmdbDetails.first_air_date ? tmdbDetails.first_air_date.substring(0, 4) + '-' : ''),
          genres: tmdbDetails.genres ? tmdbDetails.genres.map(g => g.name) : [],
          logo: null,
          runtime: tmdbDetails.runtime ? `${tmdbDetails.runtime} min` : null
        },
        streams: item.streams,
        episodes: item.episodes
      };

      // Exclui o antigo (se o ID mudou) e salva o novo
      if (itemId !== newItemId) {
        db.deleteItem(itemId);
      }
      db.saveItem(updatedItem);
      
      db.addLog('success', `Item "${item.title}" re-associado com sucesso ao TMDB ID ${newTmdbId} ("${updatedItem.title}")`);
      return true;
    } catch (err) {
      db.addLog('error', `Erro ao re-associar item: ${err.message}`);
      return false;
    }
  }
}

module.exports = new ScraperEngine();
