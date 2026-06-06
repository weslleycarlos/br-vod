// Estado global da aplicação
const state = {
  activeTab: 'overview',
  sources: [],
  items: [],
  isScraping: false,
  settings: {},
  sseSource: null,
  
  // Controle de paginação e abas do Catálogo
  currentPage: 1,
  itemsPerPage: 12,
  activeCatalogTab: 'all'
};

// ==========================================
// INICIALIZAÇÃO DA APLICAÇÃO
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
  initNavigation();
  loadSettings();
  loadStats();
  loadSources();
  loadItems();
  initSSE();
  initEventListeners();
});

// ==========================================
// SISTEMA DE NAVEGAÇÃO POR ABAS
// ==========================================
function initNavigation() {
  const navItems = document.querySelectorAll('.nav-item');
  const tabContents = document.querySelectorAll('.tab-content');
  const pageTitle = document.getElementById('page-title');

  // Tratar mudança de hash na URL (ex: #sources)
  const handleHashChange = () => {
    const hash = window.location.hash.substring(1) || 'overview';
    
    // Atualizar classe ativa do menu lateral
    navItems.forEach(item => {
      if (item.getAttribute('data-tab') === hash) {
        item.classList.add('active');
      } else {
        item.classList.remove('active');
      }
    });

    // Mostrar conteúdo da aba correspondente
    tabContents.forEach(tab => {
      if (tab.id === `tab-${hash}`) {
        tab.classList.add('active');
      } else {
        tab.classList.remove('active');
      }
    });

    // Mudar título do cabeçalho
    const titles = {
      overview: 'Painel Geral',
      sources: 'Fontes de Raspagem',
      items: 'Catálogo',
      console: 'Console do Scraper',
      settings: 'Configurações',
      install: 'Instalar Addon no Stremio'
    };
    pageTitle.textContent = titles[hash] || 'Painel Geral';
    state.activeTab = hash;

    // Ações ao abrir certas abas
    if (hash === 'items') loadItems();
    if (hash === 'sources') loadSources();
    if (hash === 'overview') {
      loadStats();
      checkScraperStatus();
    }
  };

  // Escutar cliques nos itens do menu
  navItems.forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const tab = item.getAttribute('data-tab');
      window.location.hash = tab;
    });
  });

  window.addEventListener('hashchange', handleHashChange);
  // Executar na primeira carga
  if (window.location.hash) {
    handleHashChange();
  } else {
    window.location.hash = 'overview';
  }
}

// ==========================================
// FUNÇÕES DE CONSUMO DE DADOS & ESTADO
// ==========================================

// Carregar Configurações do Backend
async function loadSettings() {
  try {
    const res = await fetch('/api/settings');
    const settings = await res.json();
    state.settings = settings;

    // Preencher formulário de configurações
    document.getElementById('setting-tmdb-key').value = settings.tmdbApiKey || '';
    document.getElementById('setting-tmdb-lang').value = settings.tmdbLanguage || 'pt-BR';
    document.getElementById('setting-auto-scrape').value = settings.autoScrapeInterval || '0';

    // Se a chave API existir, testar conexão silenciosamente
    if (settings.tmdbApiKey) {
      testTmdbConnection(settings.tmdbApiKey, false);
    } else {
      updateTmdbBadge(false, "Não configurada");
    }
  } catch (error) {
    console.error("Erro ao carregar configurações:", error);
  }
}

// Atualizar o badge de status do TMDB no painel
function updateTmdbBadge(success, text = null) {
  const badge = document.getElementById('status-tmdb');
  if (!badge) return;

  if (success) {
    badge.className = 'badge badge-success';
    badge.textContent = text || 'Conectado';
  } else {
    badge.className = 'badge badge-danger';
    badge.textContent = text || 'Desconectado';
  }
}

// Testar Chave do TMDB
async function testTmdbConnection(apiKey, alertUser = true) {
  try {
    const res = await fetch('/api/settings/test-tmdb', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey })
    });
    const data = await res.json();

    updateTmdbBadge(data.success, data.success ? 'Conectado' : 'Chave Inválida');

    if (alertUser) {
      alert(data.message);
    }
  } catch (error) {
    if (alertUser) alert("Erro ao testar conexão com o TMDB.");
    updateTmdbBadge(false, "Erro");
  }
}

// Carregar Estatísticas Rápidas
async function loadStats() {
  try {
    const [itemsRes, sourcesRes] = await Promise.all([
      fetch('/api/items'),
      fetch('/api/sources')
    ]);

    const items = await itemsRes.json();
    const sources = await sourcesRes.json();

    state.items = items;
    state.sources = sources;

    // Calcular contagens
    const moviesCount = items.filter(i => i.type === 'movie').length;
    const seriesCount = items.filter(i => i.type === 'series').length;
    let episodesCount = 0;
    items.forEach(i => {
      if (i.episodes) episodesCount += i.episodes.length;
    });

    const activeSourcesCount = sources.filter(s => s.enabled).length;

    // Atualizar DOM
    document.getElementById('stat-movies-count').textContent = moviesCount;
    document.getElementById('stat-series-count').textContent = seriesCount;
    document.getElementById('stat-episodes-count').textContent = episodesCount;
    document.getElementById('stat-sources-count').textContent = activeSourcesCount;

  } catch (error) {
    console.error("Erro ao carregar estatísticas:", error);
  }
}

// Verificar status do scraper
async function checkScraperStatus() {
  try {
    const res = await fetch('/api/scrape/status');
    const data = await res.json();
    updateScraperStatus(data.isScraping);
  } catch (error) {
    console.error("Erro ao verificar status do scraper:", error);
  }
}

function updateScraperStatus(isScraping) {
  state.isScraping = isScraping;
  const statusBadge = document.getElementById('status-scraper');
  const consoleStatus = document.getElementById('console-scraper-status');
  const quickScrapeBtn = document.getElementById('btn-quick-scrape');
  const startScrapeBtn = document.getElementById('btn-start-scrape');

  if (statusBadge) {
    statusBadge.className = isScraping ? 'badge badge-success' : 'badge badge-secondary';
    statusBadge.textContent = isScraping ? 'Executando' : 'Ocioso';
  }

  if (consoleStatus) {
    consoleStatus.className = isScraping ? 'status-running' : 'status-idle';
    consoleStatus.textContent = isScraping ? 'Executando' : 'Ocioso';
  }

  // Desabilitar botões enquanto raspa
  [quickScrapeBtn, startScrapeBtn].forEach(btn => {
    if (btn) {
      if (isScraping) {
        btn.disabled = true;
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Raspando...`;
      } else {
        btn.disabled = false;
        btn.innerHTML = btn.id === 'btn-quick-scrape' ? 
          `<i class="fa-solid fa-rotate"></i> Raspar Fontes` : 
          `<i class="fa-solid fa-play"></i> Iniciar Raspagem`;
      }
    }
  });
}

// Carregar Fontes e Renderizar
async function loadSources() {
  try {
    const res = await fetch('/api/sources');
    const sources = await res.json();
    state.sources = sources;

    const sourcesList = document.getElementById('sources-list');
    sourcesList.innerHTML = '';

    if (sources.length === 0) {
      sourcesList.innerHTML = `
        <div class="dashboard-card" style="grid-column: 1 / -1; text-align: center; padding: 40px;">
          <i class="fa-solid fa-circle-info" style="font-size: 32px; color: var(--text-muted); margin-bottom: 16px;"></i>
          <p>Nenhuma fonte de raspagem cadastrada. Clique em "Adicionar Nova Fonte" para começar.</p>
        </div>
      `;
      return;
    }

    sources.forEach(src => {
      const card = document.createElement('div');
      card.className = `source-card ${src.enabled ? '' : 'disabled'}`;
      card.innerHTML = `
        <div class="source-header">
          <h3>${src.name}</h3>
          <span class="badge ${src.type === 'movie' ? 'badge-primary' : 'badge-warning'}">
            ${src.type === 'movie' ? 'Filmes' : 'Séries'}
          </span>
        </div>
        <div class="source-body">
          <span><strong>URL Base:</strong> <a href="${src.baseUrl}" target="_blank">${src.baseUrl}</a></span>
          <span><strong>Páginas:</strong> ${src.startPage} a ${src.endPage}</span>
          <span><strong>Status:</strong> ${src.enabled ? '<span class="badge badge-success">Ativa</span>' : '<span class="badge badge-secondary">Inativa</span>'}</span>
        </div>
        <div class="source-footer">
          <button class="btn btn-outline btn-edit-source" data-id="${src.id}"><i class="fa-solid fa-pen"></i> Editar</button>
          <button class="btn btn-outline ${src.enabled ? 'btn-disable-source' : 'btn-enable-source'}" data-id="${src.id}">
            ${src.enabled ? '<i class="fa-solid fa-ban"></i> Desativar' : '<i class="fa-solid fa-check"></i> Ativar'}
          </button>
          <button class="btn btn-danger btn-delete-source" data-id="${src.id}"><i class="fa-solid fa-trash"></i></button>
        </div>
      `;
      sourcesList.appendChild(card);
    });

    // Adicionar eventos aos botões das fontes
    document.querySelectorAll('.btn-edit-source').forEach(btn => {
      btn.addEventListener('click', () => openSourceModal(btn.getAttribute('data-id')));
    });

    document.querySelectorAll('.btn-delete-source').forEach(btn => {
      btn.addEventListener('click', () => deleteSource(btn.getAttribute('data-id')));
    });

    document.querySelectorAll('.btn-disable-source, .btn-enable-source').forEach(btn => {
      btn.addEventListener('click', () => toggleSource(btn.getAttribute('data-id')));
    });

  } catch (error) {
    console.error("Erro ao carregar fontes:", error);
  }
}

// Carregar Itens Raspados e Renderizar
async function loadItems() {
  try {
    const res = await fetch('/api/items');
    const items = await res.json();
    state.items = items;
    
    // Popular filtro de anos dinamicamente
    populateYearFilter(items);
    
    renderItemsList();
  } catch (error) {
    console.error("Erro ao carregar itens raspados:", error);
  }
}

function populateYearFilter(items) {
  const yearSelect = document.getElementById('filter-year');
  if (!yearSelect) return;
  
  const years = new Set();
  items.forEach(item => {
    let year = '';
    if (item.metadata && item.metadata.releaseInfo) {
      const match = item.metadata.releaseInfo.match(/^(\d{4})/);
      if (match) {
        year = match[1];
      }
    }
    if (year) {
      years.add(year);
    }
  });
  
  const sortedYears = Array.from(years).sort((a, b) => b - a);
  
  yearSelect.innerHTML = '<option value="all">Todos os Anos</option>';
  
  sortedYears.forEach(year => {
    const opt = document.createElement('option');
    opt.value = year;
    opt.textContent = year;
    yearSelect.appendChild(opt);
  });
}

function renderItemsList() {
  const itemsList = document.getElementById('items-list');
  if (!itemsList) return;

  const searchQuery = document.getElementById('items-search').value.toLowerCase().trim();
  const resFilter = document.getElementById('filter-resolution').value;
  const qualFilter = document.getElementById('filter-quality').value;
  const audioFilter = document.getElementById('filter-audio').value;
  const yearFilter = document.getElementById('filter-year').value;

  itemsList.innerHTML = '';

  let filtered = state.items;

  // 1. Filtrar pela Aba Ativa (Todos, Filmes, Séries, Não Associados)
  if (state.activeCatalogTab === 'movie') {
    filtered = filtered.filter(i => i.type === 'movie');
  } else if (state.activeCatalogTab === 'series') {
    filtered = filtered.filter(i => i.type === 'series');
  } else if (state.activeCatalogTab === 'unmatched') {
    filtered = filtered.filter(i => i.tmdbId === null);
  }

  // 2. Filtrar por Busca Textual
  if (searchQuery) {
    filtered = filtered.filter(i => 
      i.title.toLowerCase().includes(searchQuery) ||
      (i.metadata.name && i.metadata.name.toLowerCase().includes(searchQuery)) ||
      (i.metadata.originalName && i.metadata.originalName.toLowerCase().includes(searchQuery))
    );
  }

  // Helper para verificar se um item possui stream com certa tag
  const hasStreamWithTag = (item, tagCategory, tagValue) => {
    if (item.type === 'movie') {
      return (item.streams || []).some(s => s.tags && s.tags[tagCategory] === tagValue);
    } else {
      return (item.episodes || []).some(ep => 
        (ep.streams || []).some(s => s.tags && s.tags[tagCategory] === tagValue)
      );
    }
  };

  // 3. Filtrar por Resolução
  if (resFilter !== 'all') {
    filtered = filtered.filter(i => hasStreamWithTag(i, 'resolution', resFilter));
  }

  // 4. Filtrar por Qualidade
  if (qualFilter !== 'all') {
    filtered = filtered.filter(i => hasStreamWithTag(i, 'quality', qualFilter));
  }

  // 5. Filtrar por Áudio
  if (audioFilter !== 'all') {
    filtered = filtered.filter(i => hasStreamWithTag(i, 'audio', audioFilter));
  }

  // 6. Filtrar por Ano
  if (yearFilter !== 'all') {
    filtered = filtered.filter(i => 
      i.metadata && i.metadata.releaseInfo && i.metadata.releaseInfo.startsWith(yearFilter)
    );
  }

  // --- Paginação ---
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / state.itemsPerPage));

  // Ajustar página atual caso exceda o limite após filtros
  if (state.currentPage > totalPages) {
    state.currentPage = totalPages;
  }
  if (state.currentPage < 1) {
    state.currentPage = 1;
  }

  // Atualizar DOM da paginação
  const prevBtn = document.getElementById('btn-prev-page');
  const nextBtn = document.getElementById('btn-next-page');
  const pageInfo = document.getElementById('pagination-info');

  if (pageInfo) {
    pageInfo.textContent = `Página ${state.currentPage} de ${totalPages} (${totalItems} itens)`;
  }

  if (prevBtn) prevBtn.disabled = state.currentPage === 1;
  if (nextBtn) nextBtn.disabled = state.currentPage === totalPages;

  // Pegar itens da página atual
  const startIndex = (state.currentPage - 1) * state.itemsPerPage;
  const paginatedItems = filtered.slice(startIndex, startIndex + state.itemsPerPage);

  if (paginatedItems.length === 0) {
    itemsList.innerHTML = `
      <div class="dashboard-card" style="grid-column: 1 / -1; text-align: center; padding: 40px;">
        <i class="fa-solid fa-circle-question" style="font-size: 32px; color: var(--text-muted); margin-bottom: 16px;"></i>
        <p>Nenhum item encontrado no catálogo com os filtros selecionados.</p>
      </div>
    `;
    return;
  }

  // Renderizar itens paginados
  paginatedItems.forEach(item => {
    const card = document.createElement('div');
    card.className = 'item-card';
    card.setAttribute('data-id', item.id);
    card.style.cursor = 'pointer';

    // Determinar contagem de links de reprodução
    let streamCountText = '';
    if (item.type === 'movie') {
      streamCountText = `${item.streams ? item.streams.length : 0} links`;
    } else {
      streamCountText = `${item.episodes ? item.episodes.length : 0} episódios`;
    }

    const posterUrl = item.metadata.poster || 'https://via.placeholder.com/500x750/0f172a/ffffff?text=Não+Associado';

    card.innerHTML = `
      <div class="item-poster-wrapper">
        <img class="item-poster" src="${posterUrl}" alt="${item.title}" loading="lazy">
        <span class="item-badge-type badge ${item.type === 'movie' ? 'badge-primary' : 'badge-warning'}">
          ${item.type === 'movie' ? 'Filme' : 'Série'}
        </span>
        ${item.tmdbId === null ? '<span class="badge badge-danger" style="position: absolute; bottom: 12px; left: 12px; z-index: 2;">Não Associado</span>' : ''}
      </div>
      <div class="item-details">
        <h4 style="margin-bottom: 4px;">${item.metadata.name || item.title}</h4>
        <span class="item-original-title">${item.metadata.originalName || '&nbsp;'}</span>
        <div class="item-info">
          <span>${item.metadata.releaseInfo || 'Ano N/A'}</span>
          <span>${streamCountText}</span>
        </div>
        <div class="item-streams-list">
          ${item.type === 'movie' ? 
            (item.streams || []).slice(0, 2).map(s => {
              const resTag = s.tags && s.tags.resolution ? ` (${s.tags.resolution})` : '';
              return `<span class="stream-pill"><span>${s.sourceName}${resTag}</span> <i class="fa-solid ${s.infoHash ? 'fa-magnet' : 'fa-link'}"></i></span>`;
            }).join('') :
            (item.episodes || []).slice(0, 2).map(ep => `<span class="stream-pill"><span>Temp ${ep.season} Ep ${ep.episode}</span> <i class="fa-solid fa-circle-play"></i></span>`).join('')
          }
        </div>
        <div class="item-actions">
          <button class="btn btn-secondary btn-rematch-item" data-id="${item.id}" data-title="${item.title}" data-type="${item.type}">
            <i class="fa-solid fa-link"></i> Associar
          </button>
          <button class="btn btn-danger btn-delete-item" data-id="${item.id}" style="flex-grow:0;">
            <i class="fa-solid fa-trash"></i>
          </button>
        </div>
      </div>
    `;
    itemsList.appendChild(card);
  });

  // Evento de clique no card inteiro para abrir detalhes
  document.querySelectorAll('.item-card').forEach(card => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('.item-actions')) return;
      openDetailsModal(card.getAttribute('data-id'));
    });
  });

  // Eventos dos botões dos itens
  document.querySelectorAll('.btn-delete-item').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteItem(btn.getAttribute('data-id'));
    });
  });

  document.querySelectorAll('.btn-rematch-item').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openRematchModal(
        btn.getAttribute('data-id'),
        btn.getAttribute('data-title'),
        btn.getAttribute('data-type')
      );
    });
  });
}

function openDetailsModal(id) {
  const item = state.items.find(i => i.id === id);
  if (!item) return;

  const modal = document.getElementById('modal-details');
  
  // Imagem de Fundo (Backdrop)
  const backdrop = document.getElementById('detail-backdrop');
  if (item.metadata.background) {
    backdrop.style.backgroundImage = `url(${item.metadata.background})`;
    backdrop.style.display = 'block';
  } else {
    backdrop.style.backgroundImage = '';
    backdrop.style.display = 'none';
  }

  // Preencher Metadados
  document.getElementById('detail-poster').src = item.metadata.poster || 'https://via.placeholder.com/500x750/0f172a/ffffff?text=Não+Associado';
  document.getElementById('detail-title').textContent = item.metadata.name || item.title;
  document.getElementById('detail-original-title').textContent = item.metadata.originalName || 'Título Original N/A';
  document.getElementById('detail-year').textContent = item.metadata.releaseInfo || 'Ano N/A';
  document.getElementById('detail-runtime').textContent = item.metadata.runtime || 'Duração N/A';
  document.getElementById('detail-type').textContent = item.type === 'movie' ? 'Filme' : 'Série';
  document.getElementById('detail-tmdb-id').textContent = item.tmdbId ? `TMDB ID: ${item.tmdbId}` : 'Não Associado';
  document.getElementById('detail-overview').textContent = item.metadata.description || 'Nenhuma sinopse disponível.';

  // Injetar Gêneros
  const genresContainer = document.getElementById('detail-genres');
  genresContainer.innerHTML = '';
  if (item.metadata.genres && item.metadata.genres.length > 0) {
    item.metadata.genres.forEach(g => {
      const pill = document.createElement('span');
      pill.className = 'genre-pill';
      pill.textContent = g;
      genresContainer.appendChild(pill);
    });
  } else {
    genresContainer.innerHTML = '<span class="genre-pill">Nenhum Gênero</span>';
  }

  // Listar Streams
  const streamsContainer = document.getElementById('detail-streams-list');
  streamsContainer.innerHTML = '';

  let allStreams = [];
  if (item.type === 'movie') {
    allStreams = (item.streams || []).map(s => ({ ...s, episodeInfo: 'Filme' }));
  } else {
    // Para série, juntar streams de todos os episódios
    (item.episodes || []).forEach(ep => {
      (ep.streams || []).forEach(st => {
        allStreams.push({
          ...st,
          episodeInfo: `Temp ${ep.season} Ep ${ep.episode}`,
          season: ep.season,
          episode: ep.episode
        });
      });
    });
  }

  if (allStreams.length === 0) {
    streamsContainer.innerHTML = `
      <tr>
        <td colspan="7" class="placeholder-text" style="padding: 20px;">Nenhum link de stream encontrado para este item.</td>
      </tr>
    `;
  } else {
    allStreams.forEach(st => {
      const tr = document.createElement('tr');
      const tags = st.tags || {};
      
      const playLink = st.url || st.externalUrl || `magnet:?xt=urn:btih:${st.infoHash}`;
      const isTorrent = !!st.infoHash;

      tr.innerHTML = `
        <td><strong>${escapeHTML(st.sourceName)}</strong></td>
        <td><span class="badge badge-primary">${escapeHTML(tags.quality || 'WEB-DL')}</span></td>
        <td><span class="badge badge-secondary">${escapeHTML(tags.resolution || 'N/A')}</span></td>
        <td><span class="badge badge-success">${escapeHTML(tags.audio || 'Legendado')}</span></td>
        <td>${escapeHTML(st.episodeInfo)}</td>
        <td class="stream-health-cell">
          ${isTorrent
            ? `<button class="btn btn-outline btn-check-health" data-info-hash="${st.infoHash}"><i class="fa-solid fa-heart-pulse"></i> Verificar</button>`
            : `<span class="badge badge-secondary" title="A contagem de seeders só se aplica a torrents (magnet). Links diretos não usam P2P.">N/A</span>`}
        </td>
        <td>
          <button class="btn btn-success btn-play-stream"
            data-id="${item.id}" 
            data-type="${item.type}" 
            data-source-name="${escapeHTML(st.sourceName)}" 
            data-url="${playLink}" 
            data-info-hash="${st.infoHash || ''}" 
            data-season="${st.season || ''}" 
            data-episode="${st.episode || ''}">
            <i class="fa-solid fa-play"></i> Assistir
          </button>
          <button class="btn btn-outline btn-copy-stream-url" data-url="${playLink}"><i class="fa-solid fa-copy"></i> Copiar</button>
        </td>
      `;
      streamsContainer.appendChild(tr);
    });

    // Eventos do botão de reproduzir stream
    streamsContainer.querySelectorAll('.btn-play-stream').forEach(btn => {
      btn.addEventListener('click', () => {
        playStream(btn);
      });
    });

    // Eventos do botão de copiar link individual de stream
    streamsContainer.querySelectorAll('.btn-copy-stream-url').forEach(btn => {
      btn.addEventListener('click', () => {
        const url = btn.getAttribute('data-url');
        navigator.clipboard.writeText(url);
        
        const originalHtml = btn.innerHTML;
        btn.innerHTML = `<i class="fa-solid fa-check"></i> Copiado!`;
        btn.classList.remove('btn-outline');
        btn.classList.add('btn-success');
        
        setTimeout(() => {
          btn.innerHTML = originalHtml;
          btn.classList.remove('btn-success');
          btn.classList.add('btn-outline');
        }, 1500);
      });
    });

    // Eventos do botão de verificar saúde (seeders) do torrent
    streamsContainer.querySelectorAll('.btn-check-health').forEach(btn => {
      btn.addEventListener('click', () => checkStreamHealth(btn));
    });
  }

  modal.classList.add('show');
}

// ==========================================
// SAÚDE DO TORRENT (SEEDERS)
// ==========================================

// Renderiza o badge colorido de acordo com a saúde retornada pelo backend
function renderHealthBadge(data) {
  const map = {
    high:    { cls: 'badge-success',   icon: 'fa-circle-check',         label: 'Ótimo' },
    medium:  { cls: 'badge-primary',   icon: 'fa-circle-half-stroke',   label: 'Razoável' },
    low:     { cls: 'badge-warning',   icon: 'fa-triangle-exclamation', label: 'Poucos' },
    dead:    { cls: 'badge-danger',    icon: 'fa-circle-xmark',         label: 'Sem seeders' },
    unknown: { cls: 'badge-secondary', icon: 'fa-circle-question',      label: 'Indeterminado' }
  };
  const m = map[data.health] || map.unknown;
  const detail = data.health === 'unknown'
    ? 'Nenhum tracker respondeu (pode estar offline ou sem peers)'
    : `${data.seeders} seeders · ${data.leechers} leechers (${data.trackersResponded} trackers responderam)`;
  return `<span class="badge ${m.cls}" title="${escapeHTML(detail)}"><i class="fa-solid ${m.icon}"></i> ${m.label} · ${data.seeders} seeders</span>`;
}

// Consulta os trackers para descobrir quantos seeders existem para o torrent
async function checkStreamHealth(btn) {
  const infoHash = btn.getAttribute('data-info-hash');
  const cell = btn.closest('.stream-health-cell');
  if (!cell) return;

  cell.innerHTML = `<span class="badge badge-secondary"><i class="fa-solid fa-spinner fa-spin"></i> Verificando...</span>`;

  try {
    const res = await fetch(`/api/health/torrent/${infoHash}`);
    const data = await res.json();
    if (!res.ok) {
      cell.innerHTML = `<span class="badge badge-secondary" title="${escapeHTML(data.error || '')}">Indisponível</span>`;
      return;
    }
    cell.innerHTML = renderHealthBadge(data);
  } catch (err) {
    cell.innerHTML = `<span class="badge badge-danger" title="${escapeHTML(err.message || '')}">Erro</span>`;
  }
}

// ==========================================
// CONTROLE DO VIDEO PLAYER (PLYR) & LEGENDAS
// ==========================================
let plyrInstance = null;

// Atualiza a barra de status de legendas exibida abaixo do player
function setSubsStatus(html) {
  const el = document.getElementById('player-subs-text');
  if (el) el.innerHTML = html;
}

async function playStream(btn) {
  const itemId = btn.getAttribute('data-id');
  const type = btn.getAttribute('data-type');
  const sourceName = btn.getAttribute('data-source-name');
  const url = btn.getAttribute('data-url');
  const infoHash = btn.getAttribute('data-info-hash');
  const season = btn.getAttribute('data-season');
  const episode = btn.getAttribute('data-episode');

  const playerModal = document.getElementById('modal-player');
  const playerTitle = document.getElementById('player-title');

  // Determinar título da reprodução
  const item = state.items.find(i => i.id === itemId);
  let titleText = item ? (item.metadata.name || item.title) : 'Reproduzir Vídeo';
  if (type === 'series' && season && episode) {
    titleText += ` - Temp ${season} Ep ${episode}`;
  }
  playerTitle.textContent = `${titleText} (${sourceName})`;

  // Limpar instâncias e tags antigas (destrói o Plyr antigo)
  if (plyrInstance) {
    try {
      plyrInstance.destroy();
    } catch (e) {
      console.error(e);
    }
    plyrInstance = null;
  }
  
  const container = document.querySelector('.player-container');
  if (container) {
    container.innerHTML = '<video id="player" playsinline controls crossorigin="anonymous"></video>';
  }

  const newVideoElement = document.getElementById('player');

  // Definir URL
  let videoSrc = url;
  if (infoHash) {
    videoSrc = `/api/play/torrent/${infoHash}`;
  }
  newVideoElement.src = videoSrc;

  // Buscar legendas
  setSubsStatus('<i class="fa-solid fa-spinner fa-spin"></i> Buscando legendas...');
  try {
    let subUrl = `/api/subtitles/${type}/${encodeURIComponent(itemId)}`;
    if (type === 'series' && season && episode) {
      subUrl += `?season=${season}&episode=${episode}`;
    }

    const res = await fetch(subUrl);
    const subData = await res.json();

    if (subData.subtitles && subData.subtitles.length > 0) {
      subData.subtitles.forEach((sub, idx) => {
        const track = document.createElement('track');
        track.kind = 'subtitles';
        track.label = sub.label;
        track.srclang = sub.lang === 'por' || sub.lang === 'pob' ? 'pt' : 'en';
        track.src = sub.src;
        if (idx === 0) {
          track.default = true;
        }
        newVideoElement.appendChild(track);
      });
      const langs = [...new Set(subData.subtitles.map(s => s.label))].join(', ');
      setSubsStatus(`<i class="fa-solid fa-closed-captioning"></i> ${subData.subtitles.length} legenda(s) disponível(is) (${escapeHTML(langs)}) — ative pelo botão <b>CC</b> nos controles do player.`);
    } else {
      setSubsStatus('<i class="fa-solid fa-circle-info"></i> Nenhuma legenda encontrada para este título no OpenSubtitles.');
    }
  } catch (err) {
    console.error("Erro ao buscar legendas:", err);
    setSubsStatus('<i class="fa-solid fa-triangle-exclamation"></i> Não foi possível buscar legendas.');
  }

  // Inicializar Plyr
  plyrInstance = new Plyr(newVideoElement, {
    captions: { active: true, update: true, language: 'auto' },
    controls: [
      'play-large', 'play', 'progress', 'current-time', 'duration',
      'mute', 'volume', 'captions', 'settings', 'pip', 'airplay', 'fullscreen'
    ]
  });

  playerModal.classList.add('show');
  
  plyrInstance.play().catch(err => {
    console.log("Auto-play foi bloqueado pelo navegador, aguardando interação do usuário.");
  });
}

function closePlayer() {
  const playerModal = document.getElementById('modal-player');
  playerModal.classList.remove('show');

  if (plyrInstance) {
    try {
      plyrInstance.destroy();
    } catch (e) {
      console.error(e);
    }
    plyrInstance = null;
  }

  const container = document.querySelector('.player-container');
  if (container) {
    container.innerHTML = '<video id="player" playsinline controls crossorigin="anonymous"></video>';
  }
}


// ==========================================
// CONSOLE & LOGS EM TEMPO REAL (SSE)
// ==========================================
function initSSE() {
  if (state.sseSource) {
    state.sseSource.close();
  }

  const logsContainer = document.getElementById('console-logs');

  // Abre conexão SSE para logs
  const sse = new EventSource('/api/scrape/logs');
  state.sseSource = sse;

  sse.onmessage = (event) => {
    const log = JSON.parse(event.data);
    
    // Adicionar linha no console
    const line = document.createElement('div');
    line.className = `console-line ${log.level}`;
    
    // Formatar timestamp
    const date = new Date(log.timestamp);
    const timeStr = date.toLocaleTimeString();

    line.innerHTML = `
      <span class="timestamp">[${timeStr}]</span>
      <span class="log-text">${escapeHTML(log.message)}</span>
    `;

    logsContainer.appendChild(line);

    // Auto-scroll
    logsContainer.scrollTop = logsContainer.scrollHeight;

    // Atualizar status global do scraper baseado nos logs
    if (log.message.includes("Iniciando processo de raspagem")) {
      updateScraperStatus(true);
    } else if (log.message.includes("Processo de raspagem finalizado")) {
      updateScraperStatus(false);
      loadStats(); // Recarrega estatísticas para pegar novos itens
    }
  };

  sse.onerror = (err) => {
    console.error("Conexão SSE de logs falhou ou foi fechada pelo servidor. Tentando reconectar...");
    sse.close();
    setTimeout(initSSE, 5000);
  };
}

// ==========================================
// OPERAÇÕES DE CRUD (API REQUESTS)
// ==========================================

// Enviar início de raspagem
async function triggerScrape() {
  if (state.isScraping) return;
  try {
    const res = await fetch('/api/scrape/start', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      updateScraperStatus(true);
      window.location.hash = 'console'; // Redireciona o usuário para ver os logs
    } else {
      alert("Não foi possível iniciar o scraper. Verifique se a chave do TMDB está configurada nas Configurações.");
    }
  } catch (error) {
    console.error("Erro ao iniciar raspagem:", error);
  }
}

// Excluir Fonte
async function deleteSource(id) {
  if (!confirm("Deseja realmente excluir esta fonte?")) return;
  try {
    const res = await fetch(`/api/sources/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      loadSources();
      loadStats();
    }
  } catch (error) {
    console.error("Erro ao excluir fonte:", error);
  }
}

// Ativar/Desativar Fonte
async function toggleSource(id) {
  const source = state.sources.find(s => s.id === id);
  if (!source) return;

  const updated = { ...source, enabled: !source.enabled };
  try {
    const res = await fetch('/api/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated)
    });
    const data = await res.json();
    if (data.success) {
      loadSources();
      loadStats();
    }
  } catch (error) {
    console.error("Erro ao alternar estado da fonte:", error);
  }
}

// Excluir Item Raspado
async function deleteItem(id) {
  if (!confirm("Excluir este item removerá todos os seus streams locais. Continuar?")) return;
  try {
    const res = await fetch(`/api/items/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      loadItems();
      loadStats();
    }
  } catch (error) {
    console.error("Erro ao excluir item:", error);
  }
}

// Salvar Configurações
async function saveSettings(e) {
  e.preventDefault();
  const tmdbApiKey = document.getElementById('setting-tmdb-key').value;
  const tmdbLanguage = document.getElementById('setting-tmdb-lang').value;
  const autoScrapeInterval = document.getElementById('setting-auto-scrape').value;

  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tmdbApiKey, tmdbLanguage, autoScrapeInterval })
    });
    const data = await res.json();
    if (data.success) {
      state.settings = data.settings;
      alert("Configurações salvas com sucesso!");
      testTmdbConnection(tmdbApiKey, false);
    }
  } catch (error) {
    alert("Erro ao salvar configurações.");
  }
}

// ==========================================
// MODAL: FONTE DE RASPAGEM
// ==========================================
const sourceModal = document.getElementById('modal-source');

function openSourceModal(id = null) {
  const modalTitle = document.getElementById('modal-source-title');
  const actionInput = document.getElementById('source-action');
  const idInput = document.getElementById('src-id');
  const form = document.getElementById('source-form');

  form.reset();

  if (id) {
    // Editar fonte
    modalTitle.textContent = "Editar Fonte de Raspagem";
    actionInput.value = "update";
    idInput.readOnly = true;

    const src = state.sources.find(s => s.id === id);
    if (src) {
      document.getElementById('src-id').value = src.id;
      document.getElementById('src-name').value = src.name;
      document.getElementById('src-base-url').value = src.baseUrl;
      document.getElementById('src-type').value = src.type;
      document.getElementById('src-list-url').value = src.listUrl;
      document.getElementById('src-start-page').value = src.startPage || 1;
      document.getElementById('src-end-page').value = src.endPage || 1;
      document.getElementById('sel-item').value = src.selectors.item;
      document.getElementById('sel-title').value = src.selectors.title;
      document.getElementById('sel-link').value = src.selectors.link;
      document.getElementById('sel-year').value = src.selectors.year || '';
      document.getElementById('sel-stream').value = src.detailSelectors.streamUrl;
      document.getElementById('sel-stream-attr').value = src.detailSelectors.streamUrlAttr || 'src';
      document.getElementById('sel-stream-regex').value = src.detailSelectors.streamRegex || '';
      document.getElementById('src-enabled').checked = src.enabled;
    }
  } else {
    // Nova fonte
    modalTitle.textContent = "Adicionar Nova Fonte";
    actionInput.value = "create";
    idInput.readOnly = false;
  }

  sourceModal.classList.add('show');
}

async function saveSourceForm(e) {
  e.preventDefault();

  const id = document.getElementById('src-id').value.trim();
  const name = document.getElementById('src-name').value.trim();
  const baseUrl = document.getElementById('src-base-url').value.trim();
  const type = document.getElementById('src-type').value;
  const listUrl = document.getElementById('src-list-url').value.trim();
  const startPage = parseInt(document.getElementById('src-start-page').value) || 1;
  const endPage = parseInt(document.getElementById('src-end-page').value) || 1;
  
  const selectors = {
    item: document.getElementById('sel-item').value.trim(),
    title: document.getElementById('sel-title').value.trim(),
    link: document.getElementById('sel-link').value.trim(),
    year: document.getElementById('sel-year').value.trim() || undefined
  };

  const detailSelectors = {
    streamUrl: document.getElementById('sel-stream').value.trim(),
    streamUrlAttr: document.getElementById('sel-stream-attr').value.trim(),
    streamRegex: document.getElementById('sel-stream-regex').value.trim() || undefined
  };

  const enabled = document.getElementById('src-enabled').checked;

  const sourceData = {
    id, name, baseUrl, type, listUrl, startPage, endPage, selectors, detailSelectors, enabled
  };

  try {
    const res = await fetch('/api/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sourceData)
    });
    const data = await res.json();
    if (data.success) {
      sourceModal.classList.remove('show');
      loadSources();
      loadStats();
    }
  } catch (error) {
    alert("Erro ao salvar a fonte de raspagem.");
  }
}

// ==========================================
// MODAL: RE-ASSOCIAÇÃO TMDB MANUAL
// ==========================================
const rematchModal = document.getElementById('modal-rematch');
const rematchItemIdInput = document.getElementById('rematch-item-id');
const rematchItemTypeInput = document.getElementById('rematch-item-type');
const rematchTitleRaw = document.getElementById('rematch-item-title-raw');
const tmdbSearchInput = document.getElementById('tmdb-search-input');
const tmdbResultsList = document.getElementById('tmdb-search-results');

function openRematchModal(id, title, type) {
  rematchItemIdInput.value = id;
  rematchItemTypeInput.value = type;
  rematchTitleRaw.textContent = title;
  tmdbSearchInput.value = title; // Preenche com o título raspado para buscar direto
  tmdbResultsList.innerHTML = `<div class="placeholder-text">Clique em Buscar para iniciar a pesquisa...</div>`;
  
  rematchModal.classList.add('show');
}

async function searchTmdbManual() {
  const query = tmdbSearchInput.value.trim();
  const type = rematchItemTypeInput.value;

  if (!query) return;

  tmdbResultsList.innerHTML = `
    <div class="placeholder-text"><i class="fa-solid fa-spinner fa-spin"></i> Pesquisando no TMDB...</div>
  `;

  try {
    const res = await fetch(`/api/tmdb/search?query=${encodeURIComponent(query)}&type=${type}`);
    const results = await res.json();

    tmdbResultsList.innerHTML = '';

    if (results.length === 0) {
      tmdbResultsList.innerHTML = `<div class="placeholder-text">Nenhum resultado encontrado no TMDB para "${query}".</div>`;
      return;
    }

    results.slice(0, 10).forEach(result => {
      const row = document.createElement('div');
      row.className = 'tmdb-result-row';
      
      const title = result.title || result.name;
      const releaseDate = result.release_date || result.first_air_date || '';
      const year = releaseDate ? releaseDate.substring(0, 4) : 'Ano N/A';
      const poster = result.poster_path ? `https://image.tmdb.org/t/p/w92${result.poster_path}` : 'https://via.placeholder.com/92x138/0f172a/ffffff?text=Sem+Capa';

      row.innerHTML = `
        <img class="tmdb-result-poster" src="${poster}" alt="Poster">
        <div class="tmdb-result-info">
          <h4>${title}</h4>
          <span>Ano: ${year} | TMDB ID: ${result.id}</span>
        </div>
      `;

      row.addEventListener('click', () => selectTmdbMatch(result.id));
      tmdbResultsList.appendChild(row);
    });
  } catch (error) {
    tmdbResultsList.innerHTML = `<div class="placeholder-text">Erro ao realizar pesquisa no TMDB.</div>`;
  }
}

async function selectTmdbMatch(tmdbId) {
  const itemId = rematchItemIdInput.value;
  
  if (!confirm(`Confirmar associação com este item do TMDB?`)) return;

  try {
    const res = await fetch('/api/items/rematch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId, tmdbId })
    });
    const data = await res.json();
    if (data.success) {
      rematchModal.classList.remove('show');
      loadItems();
    }
  } catch (error) {
    alert("Erro ao associar o item. Verifique os logs no console.");
  }
}

// ==========================================
// OUTROS EVENT LISTENERS
// ==========================================
function initEventListeners() {
  // Botões rápidos de Raspagem
  document.getElementById('btn-quick-scrape').addEventListener('click', triggerScrape);
  document.getElementById('btn-start-scrape').addEventListener('click', triggerScrape);

  // Limpar logs
  document.getElementById('btn-clear-logs').addEventListener('click', async () => {
    try {
      await fetch('/api/scrape/logs/clear', { method: 'POST' });
      document.getElementById('console-logs').innerHTML = '';
    } catch (error) {
      console.error("Erro ao limpar logs:", error);
    }
  });

  // Configurações Form
  document.getElementById('settings-form').addEventListener('submit', saveSettings);
  document.getElementById('btn-test-tmdb').addEventListener('click', () => {
    const key = document.getElementById('setting-tmdb-key').value.trim();
    testTmdbConnection(key, true);
  });

  // Filtros do Catálogo (Search e Dropdowns)
  const resetPageAndRender = () => {
    state.currentPage = 1;
    renderItemsList();
  };
  
  document.getElementById('items-search').addEventListener('input', resetPageAndRender);
  document.getElementById('filter-resolution').addEventListener('change', resetPageAndRender);
  document.getElementById('filter-quality').addEventListener('change', resetPageAndRender);
  document.getElementById('filter-audio').addEventListener('change', resetPageAndRender);
  document.getElementById('filter-year').addEventListener('change', resetPageAndRender);

  // Abas do Catálogo
  document.querySelectorAll('.catalog-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      // Remover classe active de todas as abas do catálogo
      document.querySelectorAll('.catalog-tab-btn').forEach(b => b.classList.remove('active'));
      // Adicionar na clicada
      btn.classList.add('active');
      
      state.activeCatalogTab = btn.getAttribute('data-filter-type');
      state.currentPage = 1;
      renderItemsList();
    });
  });

  // Paginação
  document.getElementById('btn-prev-page').addEventListener('click', () => {
    if (state.currentPage > 1) {
      state.currentPage--;
      renderItemsList();
      document.getElementById('tab-items').scrollIntoView({ behavior: 'smooth' });
    }
  });

  document.getElementById('btn-next-page').addEventListener('click', () => {
    state.currentPage++;
    renderItemsList();
    document.getElementById('tab-items').scrollIntoView({ behavior: 'smooth' });
  });

  // Copiar link do manifesto
  document.getElementById('btn-copy-url').addEventListener('click', () => {
    const copyText = document.getElementById('addon-manifest-url');
    copyText.select();
    copyText.setSelectionRange(0, 99999);
    navigator.clipboard.writeText(copyText.value);

    const copyBtn = document.getElementById('btn-copy-url');
    const originalHtml = copyBtn.innerHTML;
    copyBtn.innerHTML = `<i class="fa-solid fa-check"></i> Copiado!`;
    copyBtn.classList.remove('btn-primary');
    copyBtn.classList.add('btn-success');
    
    setTimeout(() => {
      copyBtn.innerHTML = originalHtml;
      copyBtn.classList.remove('btn-success');
      copyBtn.classList.add('btn-primary');
    }, 2000);
  });

  // Botões de Abrir Modais
  document.getElementById('btn-add-source').addEventListener('click', () => openSourceModal());

  // Fechar Modais
  document.querySelectorAll('.close-modal').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.modal').forEach(m => {
        if (m.id === 'modal-player') {
          closePlayer();
        } else {
          m.classList.remove('show');
        }
      });
    });
  });

  // Fechar clicando fora do modal
  window.addEventListener('click', (e) => {
    if (e.target.classList.contains('modal')) {
      if (e.target.id === 'modal-player') {
        closePlayer();
      } else {
        e.target.classList.remove('show');
      }
    }
  });

  // Formulário de Fonte de Raspagem
  document.getElementById('source-form').addEventListener('submit', saveSourceForm);

  // Pesquisa manual TMDB
  document.getElementById('btn-search-tmdb-manual').addEventListener('click', searchTmdbManual);
  document.getElementById('tmdb-search-input').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') searchTmdbManual();
  });
}

// Auxiliar para evitar injeção de HTML
function escapeHTML(str) {
  return str.replace(/[&<>'"]/g, 
    tag => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    }[tag] || tag)
  );
}
