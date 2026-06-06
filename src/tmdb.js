const axios = require('axios');
const db = require('./db');

class TmdbClient {
  getApiKey() {
    return db.getSettings().tmdbApiKey;
  }

  getLanguage() {
    return db.getSettings().tmdbLanguage || 'pt-BR';
  }

  async testConnection(apiKey) {
    try {
      const url = `https://api.themoviedb.org/3/authentication?api_key=${apiKey}`;
      const res = await axios.get(url);
      return res.data.success === true;
    } catch (error) {
      console.error("Erro ao testar conexão TMDB:", error.message);
      return false;
    }
  }

  findBestMatch(results, year, isNacional) {
    for (const item of results) {
      const dateStr = item.release_date || item.first_air_date || '';
      const matchedYear = dateStr ? parseInt(dateStr.substring(0, 4)) : null;

      // 1. Validar ano: diferença máxima de 2 anos se ano de busca foi fornecido
      if (year && matchedYear) {
        const yearDiff = Math.abs(matchedYear - parseInt(year));
        if (yearDiff > 2) {
          continue; // Pular correspondência com grande diferença de ano
        }
      }

      // 2. Validar nacionalidade: se for nacional, o idioma original tem que ser português
      if (isNacional) {
        if (item.original_language !== 'pt') {
          continue; // Pular se não for um filme originalmente em português
        }
      }

      return item; // Retorna o primeiro que passou nas validações
    }
    return null;
  }

  async search(query, type = 'movie', year = null, isNacional = false) {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      db.addLog('warn', "TMDB API Key não configurada. Pulando busca.");
      return null;
    }

    const lang = this.getLanguage();
    const endpoint = type === 'movie' ? 'search/movie' : 'search/tv';
    
    // Tratamento para séries: o parâmetro do ano muda
    const yearParam = year ? (type === 'movie' ? `&year=${year}` : `&first_air_date_year=${year}`) : '';
    
    try {
      // 1. Tentar busca com o ano (se fornecido)
      let url = `https://api.themoviedb.org/3/${endpoint}?api_key=${apiKey}&query=${encodeURIComponent(query)}&language=${lang}${yearParam}`;
      let res = await axios.get(url);
      let match = this.findBestMatch(res.data.results || [], year, isNacional);
      
      // 2. Se não encontrou correspondência válida e foi buscado com ano, tentar sem o ano
      if (!match && year) {
        url = `https://api.themoviedb.org/3/${endpoint}?api_key=${apiKey}&query=${encodeURIComponent(query)}&language=${lang}`;
        res = await axios.get(url);
        match = this.findBestMatch(res.data.results || [], year, isNacional);
      }

      // 3. Se ainda assim não encontrou correspondência válida, tenta buscar em inglês
      if (!match) {
        // Tentar com ano primeiro
        url = `https://api.themoviedb.org/3/${endpoint}?api_key=${apiKey}&query=${encodeURIComponent(query)}&language=en-US${yearParam}`;
        res = await axios.get(url);
        match = this.findBestMatch(res.data.results || [], year, isNacional);

        // Se falhou com ano, tentar sem ano
        if (!match && year) {
          url = `https://api.themoviedb.org/3/${endpoint}?api_key=${apiKey}&query=${encodeURIComponent(query)}&language=en-US`;
          res = await axios.get(url);
          match = this.findBestMatch(res.data.results || [], year, isNacional);
        }
      }

      return match;
    } catch (error) {
      db.addLog('error', `Erro ao buscar no TMDB (${query}): ${error.message}`);
      return null;
    }
  }

  async searchAll(query, type = 'movie') {
    const apiKey = this.getApiKey();
    if (!apiKey) return [];

    const lang = this.getLanguage();
    const endpoint = type === 'movie' ? 'search/movie' : 'search/tv';
    
    try {
      const url = `https://api.themoviedb.org/3/${endpoint}?api_key=${apiKey}&query=${encodeURIComponent(query)}&language=${lang}`;
      const res = await axios.get(url);
      return res.data.results || [];
    } catch (error) {
      console.error("Erro ao buscar múltiplos no TMDB:", error.message);
      return [];
    }
  }

  async getDetails(id, type = 'movie') {
    const apiKey = this.getApiKey();
    if (!apiKey) return null;

    const lang = this.getLanguage();
    const tmdbType = type === 'series' ? 'tv' : type;
    try {
      const url = `https://api.themoviedb.org/3/${tmdbType}/${id}?api_key=${apiKey}&language=${lang}`;
      const res = await axios.get(url);
      const data = res.data;

      // Buscar ID IMDB se for série
      if (tmdbType === 'tv') {
        try {
          const extUrl = `https://api.themoviedb.org/3/tv/${id}/external_ids?api_key=${apiKey}`;
          const extRes = await axios.get(extUrl);
          data.imdb_id = extRes.data.imdb_id || null;
        } catch (e) {
          console.error("Erro ao buscar IDs externos de série:", e.message);
        }
      }

      return data;
    } catch (error) {
      // Se falhar em português, tenta buscar detalhes gerais
      try {
        const url = `https://api.themoviedb.org/3/${tmdbType}/${id}?api_key=${apiKey}`;
        const res = await axios.get(url);
        const data = res.data;

        // Buscar ID IMDB se for série
        if (tmdbType === 'tv') {
          try {
            const extUrl = `https://api.themoviedb.org/3/tv/${id}/external_ids?api_key=${apiKey}`;
            const extRes = await axios.get(extUrl);
            data.imdb_id = extRes.data.imdb_id || null;
          } catch (e) {
            console.error("Erro ao buscar IDs externos de série:", e.message);
          }
        }

        return data;
      } catch (err) {
        db.addLog('error', `Erro ao obter detalhes do TMDB (${type} ID: ${id}): ${err.message}`);
        return null;
      }
    }
  }

  async getSeasonDetails(tvId, seasonNumber) {
    const apiKey = this.getApiKey();
    if (!apiKey) return null;

    const lang = this.getLanguage();
    try {
      const url = `https://api.themoviedb.org/3/tv/${tvId}/season/${seasonNumber}?api_key=${apiKey}&language=${lang}`;
      const res = await axios.get(url);
      return res.data;
    } catch (error) {
      try {
        const url = `https://api.themoviedb.org/3/tv/${tvId}/season/${seasonNumber}?api_key=${apiKey}`;
        const res = await axios.get(url);
        return res.data;
      } catch (err) {
        db.addLog('error', `Erro ao obter detalhes da temporada ${seasonNumber} (TV ID: ${tvId}): ${err.message}`);
        return null;
      }
    }
  }
}

module.exports = new TmdbClient();
