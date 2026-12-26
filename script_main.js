const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_API_KEY = '4b153b123319df27bb67fcbfe219537d';
const PROXY_BASE = TMDB_BASE;
const IMG_url = 'https://image.tmdb.org/t/p/w500';
const SPORTS_API = 'https://api.embedsportex.fun/api';
const LIVE_SPORTS_ENABLED = false; // domain dead; flip true when a replacement feed exists
const NEPALI_FEATURED_ID = 1423966;
const ANILIST_API = 'https://graphql.anilist.co';

// --- AniList GraphQL Queries (generated from shared field list) ---
const ANILIST_MEDIA_FIELDS = `
                id
                title { romaji english native }
                coverImage { large medium color }
                bannerImage
                averageScore
                meanScore
                popularity
                episodes
                status
                format
                genres
                description(asHtml: false)
                nextAiringEpisode { episode timeUntilAiring airingAt }
                startDate { year month day }
                endDate { year month day }
                studios { nodes { name isAnimationStudio } }
                source
                countryOfOrigin
                streamingEpisodes { title thumbnail url site }
                relations { edges { node { id title { romaji english } format } relationType } }
                synonyms`;

const ANILIST_SORTS = {
    trending: 'TRENDING_DESC',
    popular: 'POPULARITY_DESC',
    topRated: 'SCORE_DESC'
};

// Trending intentionally filters to currently-airing shows
const ANILIST_EXTRA_ARGS = { trending: ', status: RELEASING' };

function buildAniListQuery(kind) {
    if (kind === 'search') {
        return `query ($search: String, $page: Int, $perPage: Int) {
            Page(page: $page, perPage: $perPage) {
                media(search: $search, type: ANIME) {${ANILIST_MEDIA_FIELDS}
                }
            }
        }`;
    }
    return `query ($page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
            media(sort: ${ANILIST_SORTS[kind]}, type: ANIME${ANILIST_EXTRA_ARGS[kind] || ''}) {${ANILIST_MEDIA_FIELDS}
            }
        }
    }`;
}

const ANILIST_QUERIES = {
    trending: buildAniListQuery('trending'),
    popular: buildAniListQuery('popular'),
    topRated: buildAniListQuery('topRated'),
    search: buildAniListQuery('search')
};

// Fetch with timeout — a hung request must never leave a spinner spinning forever
async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

// Fetch anime from AniList GraphQL
async function fetchAniList(queryName, variables = {}) {
    const query = ANILIST_QUERIES[queryName];
    if (!query) throw new Error('Unknown query: ' + queryName);
    const res = await fetchWithTimeout(ANILIST_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ query, variables })
    });
    if (!res.ok) throw new Error('AniList API error');
    const json = await res.json();
    return json.data?.Page?.results || json.data?.Page?.media || [];
}

// Fetch a single anime by AniList id (for favorites/history lookups)
async function fetchAniListMediaById(id) {
    const query = `query ($id: Int) {
        Media(id: $id, type: ANIME) {
            id
            title { english romaji native }
            coverImage { large medium }
            episodes
            status
        }
    }`;
    const res = await fetchWithTimeout(ANILIST_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ query, variables: { id: Number(id) } })
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json.data?.Media || null;
}

// --- Miruro broadcast note system ---
function getBroadcastNote(a){const s=a.status||'',n=a.nextAiringEpisode,e=a.episodes,sd=a.startDate,ed=a.endDate;if(n&&n.timeUntilAiring>0){const d=Math.floor(n.timeUntilAiring/86400),h=Math.floor((n.timeUntilAiring%86400)/3600),m=Math.floor((n.timeUntilAiring%3600)/60);let t='';if(d>0)t+=d+'d ';if(h>0)t+=h+'h ';if(m>0&&d===0)t+=m+'m';return{text:'Ep '+n.episode+' in '+t.trim(),type:'airing',icon:'\u{1F4FA}'};}if(s==='FINISHED'){const e2=ed?ed.year+'-'+String(ed.month).padStart(2,'0')+'-'+String(ed.day).padStart(2,'0'):'';return{text:(e||'?')+' episodes'+(e2?' \u00b7 Ended '+e2:''),type:'finished',icon:'\u2705'};}if(s==='NOT_YET_RELEASED'){const d2=sd?sd.year+'-'+String(sd.month).padStart(2,'0')+'-'+String(sd.day).padStart(2,'0'):'';return{text:d2?'Starts '+d2:'Upcoming',type:'upcoming',icon:'\u{1F51C}'};}if(s==='HIATUS')return{text:'On Hiatus',type:'hiatus',icon:'\u23F8\uFE0F'};if(s==='RELEASING')return{text:'Airing \u00b7 Schedule TBA',type:'airing',icon:'\u{1F4FA}'};return{text:s,type:'unknown',icon:'\u{1F4CB}'};}
function getFormatBadge(f){return{TV:'TV',TV_SHORT:'TV Short',MOVIE:'Movie',OVA:'OVA',ONA:'ONA',SPECIAL:'Special',MUSIC:'Music'}[f]||f||'';}
function getFormatClass(f){return{TV:'fmt-tv',MOVIE:'fmt-movie',OVA:'fmt-ova',ONA:'fmt-ona',SPECIAL:'fmt-special'}[f]||'fmt-default';}
function getScoreClass(s){return s>=8?'score-high':s>=6?'score-mid':'score-low';}
function getSequel(a){if(!a.relations?.edges)return null;for(const e of a.relations.edges){if(e.relationType==='SEQUEL')return e.node;}return null;}
function getStudio(a){if(!a.studios?.nodes)return '';const m=a.studios.nodes.find(s=>s.isAnimationStudio);return m?m.name:(a.studios.nodes[0]?.name||'');}

let _heroInterval=null,_heroIdx=0;
function renderAnimeHero(){const el=document.getElementById('animeHero');if(!el||!window._animeHeroData||!window._animeHeroData.length||currentSection!=='anime'){if(el)el.style.display='none';return;}el.style.display='block';_heroIdx=0;showHeroSlide(0);if(_heroInterval)clearInterval(_heroInterval);_heroInterval=setInterval(()=>{_heroIdx=(_heroIdx+1)%window._animeHeroData.length;showHeroSlide(_heroIdx);},8000);}
function showHeroSlide(i){const el=document.getElementById('animeHero');if(!el||!window._animeHeroData)return;const a=window._animeHeroData[i];if(!a)return;const t=a.title?.english||a.title?.romaji||a.title?.native||'',b=a.bannerImage||'',sc=a.averageScore?(a.averageScore/10).toFixed(1):'?',g=(a.genres||[]).slice(0,4).join(' \u00b7 ');let d=(a.description||'').replace(/<[^>]*>/g,' ').substring(0,180);const dc=d.lastIndexOf(' ');if(dc>60)d=d.slice(0,dc).trimEnd();const sty=b?'background-image:linear-gradient(rgba(0,0,0,0.3),rgba(0,0,0,0.8)),url('+b+')':'background:linear-gradient(135deg,#16213e,#0f3460)';const dots=window._animeHeroData.map((_,j)=>'<span class="'+(j===i?'hero-dot active':'hero-dot')+'" onclick="showHeroSlide('+j+')"></span>').join('');el.innerHTML='<div class="anime-hero-slide" style="'+sty+'"><div class="anime-hero-content"><span class="anime-hero-format">'+escapeHtml(a.format||'')+'</span><h1 class=\"anime-hero-title\">'+escapeHtml(t)+'</h1><div class="anime-hero-meta"><span class="anime-hero-score">\u2605 '+sc+'</span><span> \u00b7 '+(a.episodes||'?')+' eps</span><span> \u00b7 '+escapeHtml(a.status||'')+'</span></div><p class="anime-hero-desc">'+escapeHtml(d)+'...</p><div class="anime-hero-genres">'+escapeHtml(g)+'</div><button class="anime-hero-watch" onclick="openAnimeStreamFromHero('+i+')">\u25B6 Watch Now</button></div><div class="anime-hero-dots">'+dots+'</div></div>';
}
function openAnimeStreamFromHero(i){const a=window._animeHeroData?.[i];if(!a)return;openAnimeStream({id:a.id,title:a.title?.english||a.title?.romaji||a.title?.native||'Untitled',anilist_id:a.id,episodes:a.episodes,media_type:'anime'});}
function showAnimeSortBar(){const b=document.getElementById('animeSortBar');if(b)b.style.display='flex';}
function hideAnimeSortBar(){const b=document.getElementById('animeSortBar');if(b)b.style.display='none';}
function setActiveSortBtn(s){document.querySelectorAll('.sort-btn').forEach(b=>b.classList.toggle('active',b.dataset.sort===s));}
function showAnimeCommunity(){const b=document.getElementById('animeCommunity');if(b)b.style.display='block';}
function hideAnimeCommunity(){const b=document.getElementById('animeCommunity');if(b)b.style.display='none';}

// --- XSS sanitization ---
function escapeHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.appendChild(document.createTextNode(str));
    return div.innerHTML;
}

// --- Loading spinner ---
let spinnerTimeout = null;
function showSpinner(delayMs = 300) {
    clearTimeout(spinnerTimeout);
    spinnerTimeout = setTimeout(() => {
        const el = document.getElementById('loadingSpinner');
        if (el) el.classList.add('active');
    }, delayMs);
}

function hideSpinner() {
    clearTimeout(spinnerTimeout);
    spinnerTimeout = null;
    const el = document.getElementById('loadingSpinner');
    if (el) el.classList.remove('active');
}

// --- Build proxied TMDB URLs ---
function tmdbUrl(endpoint, params = {}) {
    const allParams = { api_key: TMDB_API_KEY, ...params };
    const qs = new URLSearchParams(allParams).toString();
    return `${PROXY_BASE}/${endpoint}?${qs}`;
}

// Prefer Hindi dubbed titles in mixed browse/search results
function hindiDubScore(item) {
    const text = `${item.title || ''} ${item.name || ''} ${item.overview || ''}`;
    let score = 0;
    if (item.original_language === 'hi') score += 3;
    if (/\bhindi\b/i.test(text)) score += 2;
    return score;
}

function preferHindiDubbed(items) {
    return items
        .map((item, index) => ({ item, index, score: hindiDubScore(item) }))
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .map(entry => entry.item);
}

// --- Search ranking ---
// TMDB's /search ignores with_original_language (it's discover-only), so the
// section language preference is applied here as a ranking boost instead of an
// API filter. Deep matches also sit pages down the list ("Jerry On Top" ranks
// #54 for query "jerry"), so search fetches a window of pages first.
const SEARCH_WINDOW_PAGES = 3;

function searchRankScore(item, query, sectionLang) {
    const title = String(item.title || item.name || '').toLowerCase();
    const q = String(query || '').trim().toLowerCase();
    let score = 0;
    if (sectionLang && item.original_language === sectionLang) score += 100;
    if (q && title) {
        if (title === q) score += 10;
        else if (title.startsWith(q)) score += 5;
        else if (title.includes(q)) score += 2;
    }
    if (item.original_language === 'ne') score += 6;
    score += hindiDubScore(item);
    return score;
}

function rankSearchResults(items, query, sectionLang) {
    return items
        .map((item, index) => ({ item, index, score: searchRankScore(item, query, sectionLang) }))
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .map(entry => entry.item);
}

function buildDiscoverUrl(mediaType, extraParams) {
    const base = mediaType === 'movie' ? 'discover/movie' : 'discover/tv';
    return tmdbUrl(base, { sort_by: 'popularity.desc', ...extraParams });
}

function buildSearchUrl(mediaType, query, extraParams) {
    const base = mediaType === 'movie' ? 'search/movie' : 'search/tv';
    return tmdbUrl(base, { query, ...extraParams });
}

const API_url = buildDiscoverUrl('movie', {});
const TV_url = tmdbUrl('tv/popular', { 'vote_count.gte': 100 });
const BOLLYWOOD_url = buildDiscoverUrl('movie', { with_original_language: 'hi', sort_by: 'primary_release_date.desc', 'vote_count.gte': 50 });
const SOUTH_HINDI_url = tmdbUrl('discover/movie', { with_original_language: 'te', sort_by: 'popularity.desc', 'vote_count.gte': 50 });
const ANIME_url = buildDiscoverUrl('tv', { with_genres: 16, with_original_language: 'ja', 'vote_count.gte': 50 });
const SPORTS_TV_url = buildDiscoverUrl('tv', { with_genres: 10769, sort_by: 'popularity.desc', 'vote_count.gte': 50 });
const SPORTS_MOVIE_url = buildDiscoverUrl('movie', { with_genres: 28, sort_by: 'popularity.desc', 'vote_count.gte': 200 });
const NEPALI_url = buildDiscoverUrl('movie', { with_original_language: 'ne', 'vote_count.gte': 0 });
const KOREAN_TV_url = buildDiscoverUrl('tv', { with_original_language: 'ko', sort_by: 'popularity.desc', 'vote_count.gte': 50 });
const KOREAN_MOVIE_url = buildDiscoverUrl('movie', { with_original_language: 'ko', sort_by: 'popularity.desc', 'vote_count.gte': 100 });
// Hindi dubbed K-dramas search URLs
const KOREAN_HINDI_TV_url = buildSearchUrl('tv', 'korean drama hindi');
const WEB_SERIES_url = buildDiscoverUrl('tv', { with_genres: 18, sort_by: 'popularity.desc', 'vote_count.gte': 200 });
const DOCU_url = buildDiscoverUrl('tv', { with_genres: 99, sort_by: 'popularity.desc', 'vote_count.gte': 50 });
const DOCU_MOVIE_url = buildDiscoverUrl('movie', { with_genres: 99, sort_by: 'popularity.desc', 'vote_count.gte': 100 });

// --- Miruro & Anime Streaming Servers ---
// `langs` lists the audio versions the provider actually documents. MegaPlay /
// MegaVid take a sub-or-dub path segment; VidNest publishes a real `hindi`
// route (vidnest.fun/anime/{anilistId}/{ep}/hindi).
const ANIME_SERVERS = [
    {
        // Plays inside the in-page player iframe (verified: One Piece streams
        // fine) - default server.
        name: 'Megavid',
        langs: ['sub', 'dub'],
        url: (id, ep, lang) => `https://megavid.buzz/ani/${id}/${ep || 1}/${lang || 'sub'}`
    },
    {
        // Refuses to play embedded ("Sandboxed our player is not allowed"),
        // so it opens in a new tab where its ads stay contained.
        name: 'MegaPlay',
        external: true,
        langs: ['sub', 'dub'],
        url: (id, ep, lang) => `https://megaplay.buzz/stream/ani/${id}/${ep || 1}/${lang || 'sub'}`
    },
    {
        // Same embed refusal ("Please Disable Sandbox") - new tab only.
        name: 'VidNest',
        external: true,
        langs: ['sub', 'dub', 'hindi'],
        url: (id, ep, lang) => `https://vidnest.fun/anime/${id}/${ep || 1}/${lang || 'sub'}`
    },
    {
        name: 'HiAnime',
        url: (id, ep) => `https://hianime.to/anime/${id}${ep ? '?ep=' + ep : ''}`,
        external: true
    },
    {
        name: 'Miruro',
        url: (id, ep) => `https://www.miruro.tv/watch?id=${id}${ep ? '&ep=' + ep : ''}`,
        external: true
    },
    {
        name: 'AnimeSalt',
        // Hindi-first anime catalog (their player defaults to the Hindi track).
        // Keys pages by WordPress title slug, not by AniList id, and blocks
        // iframes — so we open their series/movie page in a new tab.
        langs: ['hindi'],
        external: true,
        url: () => {
            const item = (typeof currentStreamItem !== 'undefined' && currentStreamItem) || {};
            const title = item.title || item.name || '';
            const slug = slugifyTitle(title);
            if (!slug) return 'https://animesalt.cx/';
            const isMovie = item.format === 'MOVIE' || item.media_type === 'movie';
            // History, hero and favorites entries omit AniList's `format`, and
            // guessing /series/ for a film is a hard nginx 404 on their side —
            // fall back to their search, which resolves either page type.
            if (!item.format && !isMovie) {
                return 'https://animesalt.cx/?s=' + encodeURIComponent(title);
            }
            return `https://animesalt.cx/${isMovie ? 'movies' : 'series'}/${slug}/`;
        }
    }
];

// WordPress-style permalink slug — matches animesalt.cx permalinks: lowercase,
// apostrophes and periods dropped outright ("Dr. STONE" -> "dr-stone",
// "Hero's" -> "heros"), everything else collapsed to hyphens.
function slugifyTitle(text) {
    return String(text || '')
        .toLowerCase()
        .replace(/['\u2019\u02bc.]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

// Audio versions offered in the anime modal, labelled for what they really are.
const ANIME_AUDIO_OPTIONS = [
    { value: 'sub', label: 'Subtitled (original audio)' },
    { value: 'dub', label: 'Dubbed (English / other)' },
    { value: 'hindi', label: 'Hindi Dub' }
];

const ANIME_AUDIO_LABELS = {
    sub: 'subtitles',
    dub: 'the English/other dub',
    hindi: 'the Hindi dub'
};

// Providers only carry the versions they document — fall back honestly.
function animeLangFor(server, requested) {
    const supported = server.langs || ['sub', 'dub'];
    if (supported.includes(requested)) return { used: requested, coerced: false };
    return { used: 'dub', coerced: true };
}

function renderAnimeHint(server, requested) {
    const hint = document.getElementById('playerHint');
    if (!hint || !server) return;

    hint.style.display = 'flex';
    const picked = animeLangFor(server, requested);
    const want = ANIME_AUDIO_LABELS[requested] || requested;
    const got = ANIME_AUDIO_LABELS[picked.used] || picked.used;

    if (picked.coerced) {
        hint.className = 'player-hint';
        hint.innerHTML =
            '<i class="fas fa-circle-info"></i><span><strong>' + server.name +
            '</strong> does not carry ' + want + ' — playing <strong>' + got +
            '</strong> instead. Pick VidNest for a Hindi dub.</span>';
    } else {
        hint.className = 'player-hint supports-audio';
        hint.innerHTML =
            '<i class="fas fa-volume-high"></i><span><strong>' + server.name +
            '</strong> is playing <strong>' + got + '</strong>.</span>';
    }
}

let currentAnimeSort = 'trending';
let currentAnimePage = 1;
let totalAnimePages = 5;

// Display anime from AniList data
function showAniListAnime(data) {
    const main = document.querySelector('#main');
    main.innerHTML = '';
    hideSpinner();

    window._animeHeroData = data.slice(0, 3);
    renderAnimeHero();

    data.forEach((anime, index) => {
        const title = anime.title?.english || anime.title?.romaji || anime.title?.native || 'Untitled';
        const poster = anime.coverImage?.large || anime.coverImage?.medium || '';
        const score = anime.averageScore || anime.meanScore || 0;
        const scoreVal = (score / 10).toFixed(1);
        const genres = (anime.genres || []).slice(0, 3);
        const desc = (anime.description || '').replace(/<[^>]*>/g, '').substring(0, 200);
        const status = anime.status || '';
        // AniList leaves episodes null while a show airs — count episodes
        // aired so far from the airing schedule (no extra request needed).
        const airedSoFar = !anime.episodes && anime.nextAiringEpisode?.episode
            ? Math.max(anime.nextAiringEpisode.episode - 1, 0) : 0;
        const episodes = anime.episodes || airedSoFar || '?';
        const format = anime.format || '';
        const studio = getStudio(anime);
        const broadcast = getBroadcastNote(anime);
        const sequel = getSequel(anime);
        const src = anime.source || '';
        const srcMap = {MANGA:'Manga',LIGHT_NOVEL:'Light Novel',ORIGINAL:'Original',VISUAL_NOVEL:'Visual Novel'};
        const srcLabel = srcMap[src] || src;

        const card = document.createElement('div');
        card.classList.add('anime-card', 'fade-in-up');
        if (index < 8) card.classList.add('stagger-' + (index + 1));
        card.dataset.item = JSON.stringify({
            id: anime.id, title, poster_path: poster, vote_average: score / 10,
            overview: desc, media_type: 'anime', anilist_id: anime.id,
            episodes, genres: genres.join(', '), status, format, studio, source: srcLabel
        });

        const sTitle = escapeHtml(title);
        const sDesc = escapeHtml(desc);
        const fmtBadge = getFormatBadge(format);
        const fmtCls = getFormatClass(format);
        const scCls = getScoreClass(score / 10);
        const sequelHtml = sequel ? '<div class="anime-relation">\u2192 ' + escapeHtml(sequel.title?.english || sequel.title?.romaji || '') + '</div>' : '';
        const studioHtml = studio ? '<div class="anime-studio">' + escapeHtml(studio) + '</div>' : '';
        const srcHtml = srcLabel ? '<div class="anime-source">Based on: ' + escapeHtml(srcLabel) + '</div>' : '';

        card.innerHTML = `
        <div class="anime-card-poster">
            <img src="${poster}" alt="${sTitle}" loading="lazy">
            <span class="anime-format-badge ${fmtCls}">${fmtBadge}</span>
            <span class="anime-score-badge ${scCls}">\u2605 ${scoreVal}</span>
        </div>
        <div class="anime-card-info">
        <h3 class="anime-card-title">${sTitle}</h3>
        ${studioHtml}
        <div class="anime-card-genres">${genres.map(g => '<span class="anime-genre-tag">' + escapeHtml(g) + '</span>').join('')}</div>
        <div class="anime-broadcast-note ${broadcast.type}">
            <span class="broadcast-icon">${broadcast.icon}</span>
            <span class="broadcast-text">${escapeHtml(broadcast.text)}</span>
        </div>
        ${srcHtml}
        <div class="anime-card-actions">
            <button class="watchnow anime-watch-btn">Watch Now</button>
            <button class="favorite-btn" data-id="${anime.id}" data-type="anime" title="Add to favorites">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a4.97 4.97 0 0 0-7.14 0L12 6.01 9.3 3.3a4.97 4.97 0 0 0-7.14 0C.29 6.45 0 8.9 0 11.35c0 3.63 3.28 6.32 8.17 10.87L12 22.3l3.83-3.41c4.89-4.55 8.14-7.24 8.14-10.87 0-2.45-.29-4.9-1.93-6.54z"></path></svg>
            </button>
        </div>
        </div>
        <div class="overview">
        <h3>${sTitle}</h3>
        <div class="anime-overview-meta">${fmtBadge} \u00b7 ${episodes} eps \u00b7 ${escapeHtml(status)}${studio ? ' \u00b7 ' + escapeHtml(studio) : ''}</div>
        <span class="overview-content">${sDesc}...</span>
        ${sequelHtml}
        <br><button class="watchnow">Watch Now</button>
        </span>
        </div>
        `;
        main.appendChild(card);
    });
    document.querySelectorAll('.watchnow').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const card = btn.closest('.anime-card');
            if (card && card.dataset.item) openAnimeStream(JSON.parse(card.dataset.item));
        });
    });
    setupFavoriteButtons();
}

// Load anime with sort option
async function loadAnimeFromAniList(sort = 'trending', page = 1) {
    currentAnimeSort = sort;
    currentAnimePage = page;
    setActiveSortBtn(sort);
    showSpinner();
    try {
        const data = await fetchAniList(sort, { page, perPage: 20 });
        if (data.length > 0) {
            showAniListAnime(data);
            // AniList pagination
            totalAnimePages = 5;
            if (window.currentBtn) window.currentBtn.innerText = page;
            if (window.prevBtn) window.prevBtn.classList.toggle('disabled', page <= 1);
            if (window.nextBtn) window.nextBtn.classList.toggle('disabled', page >= totalAnimePages);
        } else {
            hideSpinner();
            document.querySelector('#main').innerHTML = '<div class="empty-state fade-in"><div style="font-size:2.5rem;margin-bottom:12px;">🎬</div><p>No anime found</p></div>';
        }
    } catch (err) {
        hideSpinner();
        console.error('AniList error:', err);
        // Fallback to TMDB anime
        LoadMovieOrTv('tv', ANIME_url);
    }
}

// Search anime on AniList
async function searchAniListAnime(query, page = 1) {
    showSpinner();
    try {
        const data = await fetchAniList('search', { search: query, page, perPage: 20 });
        if (data.length > 0) {
            showAniListAnime(data);
            totalAnimePages = 5;
            if (window.currentBtn) window.currentBtn.innerText = page;
            if (window.prevBtn) window.prevBtn.classList.toggle('disabled', page <= 1);
            if (window.nextBtn) window.nextBtn.classList.toggle('disabled', page >= totalAnimePages);
        } else {
            hideSpinner();
            document.querySelector('#main').innerHTML = '<div class="empty-state fade-in"><div style="font-size:2.5rem;margin-bottom:12px;">🔍</div><p>No anime found for "' + escapeHtml(query) + '"</p></div>';
        }
    } catch (err) {
        hideSpinner();
        console.error('AniList search error:', err);
        // Fallback to TMDB search
        LoadMovieOrTv('tv', buildSearchUrl('tv', query, { with_original_language: 'ja' }));
    }
}

// Anime episode tracking
let currentAnimeEpisode = 1;
let currentAnimeTotalEpisodes = 1;
let currentAnimeLang = 'dub';

// Build the Episode <select> for the stream modal (50-option cap, as before)
function buildEpisodeOptions(episodeSelect, totalEps) {
    episodeSelect.innerHTML = '';
    const capped = Math.min(Number(totalEps) || 12, 50);
    for (let i = 1; i <= capped; i++) {
        const opt = document.createElement('option');
        opt.value = i;
        opt.textContent = `Episode ${i}`;
        episodeSelect.appendChild(opt);
    }
}

// AniList leaves episodes null for airing shows. Ask for the real count
// once per title and cache it for the session; for airing shows fall back
// to episodes aired so far.
const animeEpisodeCountCache = new Map();
async function resolveAnimeEpisodeCount(item) {
    const id = Number(item.anilist_id || item.id);
    if (!id) return null;
    if (animeEpisodeCountCache.has(id)) return animeEpisodeCountCache.get(id);
    const query = `query ($id: Int) {
        Media(id: $id, type: ANIME) {
            episodes
            nextAiringEpisode { episode }
        }
    }`;
    try {
        const res = await fetchWithTimeout(ANILIST_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ query, variables: { id } })
        });
        if (!res.ok) return null;
        const json = await res.json();
        const media = json.data?.Media;
        if (!media) return null;
        let count = media.episodes;
        if (!count && media.nextAiringEpisode?.episode) {
            count = media.nextAiringEpisode.episode - 1; // aired so far
        }
        if (count) animeEpisodeCountCache.set(id, count);
        return count || null;
    } catch (e) {
        return null; // decorative enhancement — never block the player
    }
}

// Open anime streaming modal with real embed servers
function openAnimeStream(item) {
    // Same routing as openStream(): on a watch page, play in the page itself.
    if (!document.body.classList.contains('watch-route')) {
        if (navigateToWatch(item, 'anime')) return;
    }
    addToHistory(item);
    currentStreamItem = item;
    // External anime servers open a new tab instead of the iframe, so never
    // restore them as the active embed — they would leave a blank player.
    currentServerIndex = recallServer(
        ANIME_SERVERS.length,
        LAST_ANIME_SERVER_KEY,
        (i) => !ANIME_SERVERS[i].external
    );
    currentAnimeEpisode = 1;
    // Grid cards store '?' when AniList has no episode count — a truthy
    // string that survives `|| 12` and turns Math.min into NaN (empty select).
    const epsInt = parseInt(item.episodes, 10);
    currentAnimeTotalEpisodes = Number.isFinite(epsInt) && epsInt > 0 ? epsInt : 12;
    currentAnimeLang = 'dub';
    const modal = document.getElementById('streamModal');
    const title = document.getElementById('streamTitle');
    title.textContent = item.title || 'Anime';
    modal.classList.add('active');
    lastModalTrigger = document.activeElement;
    const animeCloseBtn = modal.querySelector('.close-stream');
    if (animeCloseBtn && animeCloseBtn.getClientRects().length) animeCloseBtn.focus();
    document.body.style.overflow = 'hidden';

    // Hide movie/TV server tabs, show anime server tabs. The movie language
    // dropdown has no effect on anime servers, so hide it — the audio selector
    // below is the real control.
    document.querySelector('.server-tabs').style.display = 'none';
    document.getElementById('animeServerTabs').style.display = 'flex';
    const movieLangSelect = document.getElementById('languageSelect');
    if (movieLangSelect) movieLangSelect.style.display = 'none';

    // Show episode selector for anime
    const seasonContainer = document.getElementById('seasonSelectContainer');
    seasonContainer.style.display = 'flex';
    const seasonLabel = seasonContainer.querySelector('label[for="seasonSelect"]');
    const seasonSelect = document.getElementById('seasonSelect');
    const episodeLabel = seasonContainer.querySelector('label[for="episodeSelect"]');
    const episodeSelect = document.getElementById('episodeSelect');
    if (seasonLabel) seasonLabel.textContent = 'Audio:';
    if (episodeLabel) episodeLabel.textContent = 'Episode:';

    // Audio version selector — labelled for what the providers really serve
    seasonSelect.innerHTML = '';
    ANIME_AUDIO_OPTIONS.forEach(audioOption => {
        const opt = document.createElement('option');
        opt.value = audioOption.value;
        opt.textContent = audioOption.label;
        seasonSelect.appendChild(opt);
    });
    seasonSelect.value = 'dub';
    seasonSelect.onchange = (e) => {
        currentAnimeLang = e.target.value;
        loadAnimeServer(currentServerIndex);
    };

    // Episode selector
    buildEpisodeOptions(episodeSelect, currentAnimeTotalEpisodes);
    episodeSelect.value = currentAnimeEpisode;
    episodeSelect.onchange = (e) => {
        currentAnimeEpisode = parseInt(e.target.value);
        // An uploaded file covers one episode: surface the pinned server only
        // when the selector is on the episode it was uploaded for, and play it
        // as soon as it appears — otherwise resume the regular anime servers.
        const pin = animePinnedStreamFor(currentStreamItem, currentAnimeEpisode);
        renderAnimePinnedServerTab(pin);
        if (pin) loadPinnedStream(pin);
        else loadAnimeServer(currentServerIndex);
    };

    // The card stores '?' when the count is unknown — fetch the real number
    // in the background and rebuild the selector when it arrives. Guarded so
    // a stale response never lands in a modal now showing another title.
    if (!Number.isFinite(parseInt(item.episodes, 10))) {
        resolveAnimeEpisodeCount(item).then((count) => {
            if (!count || currentStreamItem !== item) return;
            currentAnimeTotalEpisodes = count;
            buildEpisodeOptions(episodeSelect, count);
            if (currentAnimeEpisode > count) currentAnimeEpisode = 1;
            episodeSelect.value = currentAnimeEpisode;
        });
    }

    // A pinned upload may cover the opening episode — prefer it over the
    // default anime server, mirroring the movie/TV flow in openStream.
    const openingPin = animePinnedStreamFor(currentStreamItem, currentAnimeEpisode);
    renderAnimePinnedServerTab(openingPin);
    if (openingPin) loadPinnedStream(openingPin);
    else loadAnimeServer(currentServerIndex);
    loadTrailer(item);
}

// Monotonic token for player loads: every real load bumps it, and every async
// continuation (health probes, server fallbacks, blank-embed timeouts) checks
// the token it captured so a stale probe can never clobber a newer player —
// e.g. an in-flight probe replacing a pinned upload that just started.
let playerLoadSeq = 0;
function beginPlayerLoad() { return ++playerLoadSeq; }
function playerLoadIsCurrent(seq) { return seq === playerLoadSeq; }

function loadAnimeServer(index) {
    const prevIndex = currentServerIndex;
    currentServerIndex = index;
    const frame = document.getElementById('streamFrame');
    const animeId = currentStreamItem?.anilist_id || currentStreamItem?.id;
    if (!animeId) return;

    const server = ANIME_SERVERS[index];
    if (!server) return;

    // Providers only carry the versions they document, so resolve before loading
    const picked = animeLangFor(server, currentAnimeLang);

    if (server.external) {
        // Open in new tab instead of iframe. noopener so the external site
        // never gets a handle on our window (reverse-tabnabbing).
        window.open(server.url(animeId, currentAnimeEpisode, currentAnimeLang), '_blank', 'noopener');
        renderExternalServerHint(server, ANIME_SERVERS[prevIndex]);
        // External servers block iframes — keep the previous embed active
        currentServerIndex = prevIndex;
        document.querySelectorAll('.anime-server-tab').forEach((tab, i) => {
            tab.classList.toggle('active', tabServerIndex(tab, i) === prevIndex);
        });
        return;
    }

    const seq = beginPlayerLoad();
    // Only a real embed swap deactivates the pinned pill: external servers
    // return above and keep whatever player is already running.
    setPinnedTabActive(false);
    renderAnimeHint(server, currentAnimeLang);
    hideNativePlayer();
    frame.src = server.url(animeId, currentAnimeEpisode, picked.used);
    renderDownloadSources('anime');
    frame.style.display = 'block';
    document.getElementById('serverError').style.display = 'none';

    // Health-check the host (see loadServer) — fall through to the next
    // live anime server or surface the error panel when all are down.
    probeServerHealth(frame.src).then(alive => {
        if (!playerLoadIsCurrent(seq)) return; // a newer player took over
        if (alive) {
            markDeadServerTabs('.anime-server-tab', ANIME_SERVERS);
            return;
        }
        const tab = document.querySelector('.anime-server-tab[data-server="' + index + '"]');
        if (tab) { tab.classList.add('server-dead'); tab.title = 'Server unreachable right now'; }
        if (currentServerIndex !== index) return; // user already moved on
        firstLiveServerIndex(ANIME_SERVERS, index).then(fallback => {
            if (!playerLoadIsCurrent(seq) || currentServerIndex !== index) return;
            if (fallback >= 0) {
                loadAnimeServer(fallback);
            } else {
                const errorMsg2 = document.getElementById('serverError');
                frame.style.display = 'none';
                errorMsg2.style.display = 'flex';
                const p = errorMsg2.querySelector('p');
                if (p) {
                    p.textContent = '⚠️ Streaming servers are unreachable right now. Check your connection or try again later.';
                    p.insertAdjacentHTML('beforeend', ' <button type="button" class="server-retry">Retry</button>');
                    p.querySelector('.server-retry').addEventListener('click', () => {
                        _hostHealth.clear();
                        loadAnimeServer(index);
                    });
                }
            }
        });
    });

    // Detect failed embed after a delay
    clearTimeout(window._animeLoadTimeout);
    window._animeLoadTimeout = setTimeout(() => {
        if (!playerLoadIsCurrent(seq)) return; // a newer player took over
        try {
            // If iframe is still blank/errored, show error
            const doc = frame.contentDocument || frame.contentWindow?.document;
            if (doc && (!doc.body || doc.body.innerHTML.length < 10)) {
                document.getElementById('serverError').style.display = 'flex';
                frame.style.display = 'none';
            }
        } catch(e) {
            // Cross-origin — can't check, assume OK
        }
    }, 5000);

    document.querySelectorAll('.anime-server-tab').forEach((tab, i) => {
        tab.classList.toggle('active', tabServerIndex(tab, i) === index);
    });
}

function switchAnimeServer(index) {
    // External servers open a new tab and never become the active embed,
    // so don't store them as the last-used server.
    if (ANIME_SERVERS[index] && !ANIME_SERVERS[index].external) {
        rememberServer(index, LAST_ANIME_SERVER_KEY);
    }
    loadAnimeServer(index);
}

// --- Hindi dubbed K-dramas ---
async function loadHindiKDramas() {
    try {
        // Search for popular Korean dramas with Hindi in title
        const res = await fetchWithTimeout(KOREAN_HINDI_TV_url);
        if (!res.ok) throw new Error('Search failed');
        const data = await res.json();
        
        if (data.results && data.results.length > 0) {
            // Filter to only Korean language content (Hindi dubbed K-dramas)
            // TV search results use 'name', not 'title'
            const hindiKdramas = data.results.filter(item => 
                item.original_language === 'ko' || 
                (item.name && (item.name.includes('Hindi') || item.name.includes('hindi')))
            );
            
            if (hindiKdramas.length > 0) {
                // Set pagination state so Prev/Next work
                lastUrl = KOREAN_HINDI_TV_url;
                currentPage = 1;
                nextPage = 2;
                prevPage = 1;
                totalPages = 1;
                if (window.currentBtn) window.currentBtn.innerText = '1';
                if (window.prevBtn) window.prevBtn.classList.add('disabled');
                if (window.nextBtn) window.nextBtn.classList.add('disabled');
                showTvShows(hindiKdramas);
            } else {
                LoadMovieOrTv('tv', KOREAN_TV_url);
            }
        } else {
            LoadMovieOrTv('tv', KOREAN_TV_url);
        }
    } catch (err) {
        LoadMovieOrTv('tv', KOREAN_TV_url);
    }
}

// --- South Indian Movies (Hindi Dubbed) ---
async function LoadSouthHindiMovies() {
    // TMDB with_original_language does not accept comma lists — fetch each language
    const languages = ['te', 'ta', 'kn', 'ml'];
    const searchQueries = [
        'telugu dubbed hindi',
        'tamil dubbed hindi',
        'south indian hindi',
        'baahubali hindi',
        'kgf hindi'
    ];

    const strategies = [
        ...languages.map(lang =>
            tmdbUrl('discover/movie', {
                with_original_language: lang,
                sort_by: 'popularity.desc',
                'vote_count.gte': 30
            })
        ),
        ...searchQueries.map(query =>
            tmdbUrl('search/movie', { query })
        )
    ];

    let allResults = [];

    const fetches = await Promise.allSettled(            strategies.map(url => fetchWithTimeout(url, {}, 8000).then(res => (res.ok ? res.json() : null)))
    );

    for (const outcome of fetches) {
        if (outcome.status !== 'fulfilled' || !outcome.value) continue;
        const data = outcome.value;
        if (data.results && data.results.length > 0) {
            const movies = data.results.filter(item =>
                item.media_type === 'movie' || !item.media_type
            );
            allResults = allResults.concat(movies);
        }
    }

    // Remove duplicates by ID
    const uniqueMovies = [];
    const seenIds = new Set();
    for (const movie of allResults) {
        if (movie.id && !seenIds.has(movie.id)) {
            seenIds.add(movie.id);
            uniqueMovies.push(movie);
        }
    }

    // Boost titles that mention Hindi (dubbed), keep popularity within groups
    uniqueMovies.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
    const finalList = preferHindiDubbed(uniqueMovies);

    if (finalList.length > 0) {
        lastUrl = SOUTH_HINDI_url;
        currentPage = 1;
        nextPage = 2;
        prevPage = 1;
        totalPages = Math.ceil(finalList.length / 20);
        if (window.currentBtn) window.currentBtn.innerText = '1';
        if (window.prevBtn) window.prevBtn.classList.add('disabled');
        if (window.nextBtn) window.nextBtn.classList.remove('disabled');
        showMovies(finalList.slice(0, 20));
    } else {
        LoadMovieOrTv('movie', SOUTH_HINDI_url);
    }
}



// Sports content with fallback
async function loadSportsContent() {
    try {
        const res = await fetchWithTimeout(SPORTS_TV_url);
        const data = await res.json();
        if (data.results && data.results.length > 0) {
            LoadMovieOrTv('tv', SPORTS_TV_url);
        } else {
            // Fallback to popular action/sports movies
            LoadMovieOrTv('movie', SPORTS_MOVIE_url);
        }
    } catch (e) {
        LoadMovieOrTv('movie', SPORTS_MOVIE_url);
    }
}

// Live sports data and stream player
let liveSportsData = null;

async function loadLiveSports() {
    const container = document.getElementById('liveSportsContainer');
    if (!container) return;

    if (!LIVE_SPORTS_ENABLED) {
        container.innerHTML = '<div class="live-sports-empty fade-in">📺 Live sports feed unavailable<br><small>Highlights and sports movies are still available below.</small></div>';
        return;
    }

    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        const res = await fetch(SPORTS_API, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) throw new Error('Sports API ' + res.status);
        const data = await res.json();
        liveSportsData = data;
        renderLiveSports(container, data);
    } catch (e) {
        container.innerHTML = '<div class="live-sports-empty fade-in">📺 Live sports feed unavailable<br><small>Highlights and sports movies are still available below.</small></div>';
    }
}

function renderLiveSports(container, data) {
    const sports = ['cricket', 'football', 'basketball', 'tennis', 'hockey'];
    let matches = [];

    sports.forEach(sport => {
        if (data[sport] && Array.isArray(data[sport])) {
            data[sport].forEach(match => {
                if (match.iframes && match.iframes.length > 0) {
                    matches.push({ ...match, sport });
                }
            });
        }
    });

    if (matches.length === 0) {
        container.innerHTML = '<div class="live-sports-empty fade-in">📺 No live matches right now<br><small>Check back during major sporting events!</small></div>';
        return;
    }

    container.innerHTML = matches.map((match, i) => {
        const sportEmoji = { cricket: '🏏', football: '⚽', basketball: '🏀', tennis: '🎾', hockey: '🏒' }[match.sport] || '🏆';
        const safeTag = escapeHtml(match.tag || match.league || 'Live Match');
        const safeLeague = escapeHtml(match.league || '');
        return `
        <div class="live-match-card" onclick="openLiveMatch(${i})">
            <div class="live-match-emoji">${sportEmoji}</div>
            <div class="live-match-tag">${safeTag}</div>
            <div class="live-match-league">${safeLeague}</div>
            <div class="live-match-status">LIVE NOW</div>
        </div>`;
    }).join('');

    window._liveMatches = matches;
}

// Free sports streaming servers
const SPORTS_SERVERS = [
    {
        name: 'EmbedSportex',
        // Uses the live match iframe URL from the API
        getUrl: (match) => match.iframes && match.iframes[0] ? match.iframes[0].url : ''
    },
    {
        name: 'Sportsurge',
        getUrl: (match) => {
            const q = encodeURIComponent(match.tag || match.league || 'live sports');
            return `https://sportsurge.net/box-ng/embed/${q}`;
        }
    },
    {
        name: 'Footstar',
        getUrl: (match) => {
            const q = encodeURIComponent(match.tag || match.league || 'live');
            return `https://footstar.org/embed/${q}`;
        }
    },
    {
        name: 'TopEmbed',
        getUrl: (match) => {
            const q = encodeURIComponent(match.tag || match.league || 'live');
            return `https://topembed.pw/video/${q}`;
        }
    }
];

let currentSportsServerIndex = 0;
let currentLiveMatch = null;

function openLiveMatch(index) {
    const match = window._liveMatches && window._liveMatches[index];
    if (!match) return;

    currentLiveMatch = match;
    currentSportsServerIndex = 0;
    const wrapper = document.getElementById('livePlayerWrapper');
    const title = document.getElementById('livePlayerTitle');

    title.textContent = match.tag || match.league || 'Live Match';
    wrapper.style.display = 'block';
    wrapper.classList.add('fade-in');
    wrapper.scrollIntoView({ behavior: 'smooth', block: 'start' });

    // Reset active server tab
    document.querySelectorAll('.sports-server-tab').forEach((tab, i) => {
        tab.classList.toggle('active', i === 0);
    });

    loadSportsServer(0);
}

function loadSportsServer(index) {
    if (!currentLiveMatch) return;
    currentSportsServerIndex = index;
    const frame = document.getElementById('livePlayerFrame');
    const url = SPORTS_SERVERS[index].getUrl(currentLiveMatch);
    if (url) frame.src = url;

    document.querySelectorAll('.sports-server-tab').forEach((tab, i) => {
        tab.classList.toggle('active', i === index);
    });
}

function switchSportsServer(index) {
    loadSportsServer(index);
}

function closeLivePlayer() {
    const wrapper = document.getElementById('livePlayerWrapper');
    const frame = document.getElementById('livePlayerFrame');
    frame.src = '';
    wrapper.style.display = 'none';
    currentLiveMatch = null;
}

const genres = [
    { "id": 28, "name": "Action" },
    { "id": 12, "name": "Adventure" },
    { "id": 16, "name": "Animation" },
    { "id": 35, "name": "Comedy" },
    { "id": 80, "name": "Crime" },
    { "id": 99, "name": "Documentary" },
    { "id": 18, "name": "Drama" },
    { "id": 10751, "name": "Family" },
    { "id": 14, "name": "Fantasy" },
    { "id": 36, "name": "History" },
    { "id": 27, "name": "Horror" },
    { "id": 10402, "name": "Music" },
    { "id": 9648, "name": "Mystery" },
    { "id": 10749, "name": "Romance" },
    { "id": 878, "name": "Science Fiction" },
    { "id": 10770, "name": "TV Movie" },
    { "id": 53, "name": "Thriller" },
    { "id": 10752, "name": "War" },
    { "id": 37, "name": "Western" }
];

/* --------------------------------------------------------------------------
   Audio / subtitle language support.
   Verified 2026-09-27 against each provider's own published documentation.
   Only a server that genuinely documents a language parameter gets one sent;
   everything else is marked NONE so we never pass a query param that the
   embedded player silently ignores.

     AUDIO    - the player uses it to choose the AUDIO TRACK
     SUBTITLE - the player uses it to choose the SUBTITLE track only
     NONE     - no documented language parameter

   Evidence:
     vixsrc.to      "lang - Sets preferred language for the audio track"
     yapgrid.com    "lang - Default subtitle language code (e.g. en, es, fr)"
     vidlink.pro    full parameter list published; no language parameter
     vidphantom.com full parameter list published; subtitles are sub_file/sub_lang only
     vidnest.fun    movie/TV params are startAt, progress, server, hide-controls only
     vidsrc.to      no parameter; FAQ: library is English-first, subtitles included
     2embed.cc      no parameter documented
     multiembed.mov, embedmaster.link, embed.su, player.videasy.net
                    no reachable documentation -> treated as none
   -------------------------------------------------------------------------- */
const LANG_MODE = { AUDIO: 'audio', SUBTITLE: 'subtitle', NONE: 'none' };

const LANGUAGE_LABELS = {
    hi: 'Hindi', en: 'English', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam',
    kn: 'Kannada', bn: 'Bengali', ur: 'Urdu', ko: 'Korean', ja: 'Japanese',
    es: 'Spanish', fr: 'French'
};

// --- Embed host health probing ---
// Embed iframes fire `load` even when the network request was blocked or the
// host is gone (ORB blocks, DNS failures), so iframe events cannot tell a
// working server from a dead one. A no-cors fetch resolves only when the host
// actually answers and rejects on network-level failure — exactly the "server
// is down" case. Results are cached per host for the page session.
const SERVER_ERROR_DEFAULT_TEXT = '⚠️ This server is currently unavailable. Please try another server.';
const _hostHealth = new Map();

function probeServerHealth(sampleUrl) {
    let host = '';
    try { host = new URL(sampleUrl).host; } catch (e) { return Promise.resolve(false); }
    if (!host) return Promise.resolve(false);
    if (_hostHealth.has(host)) return Promise.resolve(_hostHealth.get(host));
    return new Promise(resolve => {
        let settled = false;
        const finish = ok => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            _hostHealth.set(host, ok);
            resolve(ok);
        };
        const timer = setTimeout(() => finish(false), 6000);
        fetch('https://' + host + '/favicon.ico', { mode: 'no-cors', cache: 'no-store' })
            .then(() => finish(true))
            .catch(() => finish(false));
    });
}

// Dim every tab whose host is unreachable so users can see why it was skipped
async function markDeadServerTabs(selector, servers) {
    await Promise.all(servers.map(async (s, i) => {
        // External servers are probed too: they are never embedded, so this is
        // the only way their tabs ever learn the host went down (e.g. HiAnime 521).
        if (!s) return;
        const sample = s.movie ? s.movie(1) : s.url(1, 1, 'sub');
        if (await probeServerHealth(sample)) return;
        const tab = document.querySelector(selector + '[data-server="' + i + '"]');
        if (tab) {
            tab.classList.add('server-dead');
            tab.title = 'Server unreachable right now';
        }
    }));
}

// First reachable non-external server other than startIndex, or -1
async function firstLiveServerIndex(servers, startIndex) {
    for (let i = 0; i < servers.length; i++) {
        if (i === startIndex) continue;
        const s = servers[i];
        if (!s || s.external) continue;
        const sample = s.movie ? s.movie(1) : s.url(1, 1, 'sub');
        if (await probeServerHealth(sample)) return i;
    }
    return -1;
}

// Streaming servers configuration. Providers run their own ads: servers marked
// external open in a new tab so their ads and redirects stay off our page.
// Order (probed 2026-10-10, headless Chromium): verified-working first, then
// partial loads, then hosts unreachable from the probe network (they stay last
// — markDeadServerTabs dims them per-visitor anyway, and they may work elsewhere).
const STREAMING_SERVERS = [
    {
        // Verified: player page loads with the correct title. Default.
        name: '2Embed',
        movie: (id) => `https://2embed.skin/embed/${id}`,
        tv: (id, s, e) => `https://2embed.skin/embed/${id}?s=${s}&e=${e}`,
        langMode: LANG_MODE.NONE
    },
    {
        // Verified: plays real video; its ad redirects need to escape, so it
        // opens in a new tab (keeping them off our page).
        name: 'VidNest',
        external: true,
        movie: (id) => `https://vidnest.fun/movie/${id}`,
        tv: (id, s, e) => `https://vidnest.fun/tv/${id}/${s}/${e}`,
        langMode: LANG_MODE.NONE
    },
    {
        // Player page loads (redirects to embdmstrplayer.com) but no video
        // surfaced inside the probe window - kept high as a fallback.
        name: 'EmbedMaster',
        movie: (id) => `https://embedmaster.link/movie/${id}`,
        tv: (id, s, e) => `https://embedmaster.link/tv/${id}/${s}/${e}`,
        langMode: LANG_MODE.NONE
    },
    {
        // Player includes a built-in Download button where the source provides one.
        // Documented: "lang - Sets preferred language for the audio track".
        // Only server that honours the language selector for audio; sits behind a
        // Cloudflare challenge for bots but loads in a normal browser.
        name: 'VixSrc',
        movie: (id) => `https://vixsrc.to/movie/${id}`,
        tv: (id, s, e) => `https://vixsrc.to/tv/${id}/${s}/${e}`,
        langMode: LANG_MODE.AUDIO
    },
    {
        // Embed loads and chains through vsembed.ru, but nested source frames
        // stayed blank in the probe.
        name: 'VidSrc.to',
        movie: (id) => `https://vidsrc.to/embed/movie/${id}`,
        tv: (id, s, e) => `https://vidsrc.to/embed/tv/${id}/${s}/${e}`,
        langMode: LANG_MODE.NONE
    },
    {
        // Page loads ("no available servers" depends on the title); embed
        // refusal ("Restricted Embed Detected") - opens in a new tab.
        name: 'VidSrc.su',
        external: true,
        movie: (id) => `https://vidsrc.su/embed/movie/${id}`,
        tv: (id, s, e) => `https://vidsrc.su/embed/tv/${id}/${s}/${e}`,
        langMode: LANG_MODE.NONE
    },
    {
        // Unreachable from the 2026-10-10 probe network (connection reset).
        name: 'VidLink',
        movie: (id) => `https://vidlink.pro/movie/${id}`,
        tv: (id, s, e) => `https://vidlink.pro/tv/${id}/${s}/${e}`,
        langMode: LANG_MODE.NONE
    },
    {
        name: 'VidPhantom',
        movie: (id) => `https://vidphantom.com/movie/${id}`,
        tv: (id, s, e) => `https://vidphantom.com/tv/${id}/${s}/${e}`,
        langMode: LANG_MODE.NONE
    },
    {
        name: 'YapGrid',
        movie: (id) => `https://yapgrid.com/embed/movie/${id}`,
        tv: (id, s, e) => `https://yapgrid.com/embed/tv/${id}/${s}/${e}`,
        langMode: LANG_MODE.SUBTITLE
    },
    {
        name: 'VidSrc',
        movie: (id) => `https://vidsrc.me/embed/movie?tmdb=${id}`,
        tv: (id, s, e) => `https://vidsrc.me/embed/tv?tmdb=${id}&season=${s}&episode=${e}`,
        langMode: LANG_MODE.NONE
    },
    {
        name: 'VidSrc.cc',
        movie: (id) => `https://vidsrc.cc/v2/embed/movie/${id}`,
        tv: (id, s, e) => `https://vidsrc.cc/v2/embed/tv/${id}/${s}/${e}`,
        langMode: LANG_MODE.NONE
    },
    {
        // TMDB-keyed watch routes on cinejoy.pk. Probe network couldn't reach
        // the host at all; X-Frame-Options: DENY when it is up, so new tab.
        name: 'Cinejoy',
        external: true,
        movie: (id) => `https://cinejoy.pk/watch/movie/${id}`,
        tv: (id, s, e) => `https://cinejoy.pk/watch/tv/${id}/${s}/${e}`,
        langMode: LANG_MODE.NONE
    },
    {
        // Abyss (abyss.to / abyssplayer.com) is a video host, not a catalogue:
        // its player is keyed by a per-upload slug (/e/{slug}, ?v={slug}), and
        // /movie/{id} + /embed/movie/{id} answer 404, so no TMDB-keyed URL can
        // be built from it. This tab is backed by moviesapi.to (VidSpark), the
        // TMDB-keyed player that answered 200 with no X-Frame-Options or
        // frame-ancestors block on 2026-11-07 (movie and /tv/{id}/{s}/{e}).
        name: 'Abyss',
        movie: (id) => `https://moviesapi.to/movie/${id}`,
        tv: (id, s, e) => `https://moviesapi.to/tv/${id}/${s}/${e}`,
        langMode: LANG_MODE.NONE
    }

];

function serverLangMode(server) {
    return (server && server.langMode) || LANG_MODE.NONE;
}

// Build the embed URL, appending a language param only for players that read it.
function buildStreamUrl(server, item, lang) {
    const url = item.media_type === 'tv'
        ? server.tv(item.id, currentSeason, currentEpisode)
        : server.movie(item.id);

    if (!url || serverLangMode(server) === LANG_MODE.NONE) return url;

    return url + (url.includes('?') ? '&' : '?') + 'lang=' + encodeURIComponent(lang);
}

// Tell the user exactly what the selected server does with their language choice.
function renderPlayerHint(server, lang) {
    const hint = document.getElementById('playerHint');
    if (!hint || !server) return;

    hint.style.display = 'flex';
    const label = LANGUAGE_LABELS[lang] || lang;
    const mode = serverLangMode(server);

    if (mode === LANG_MODE.AUDIO) {
        hint.className = 'player-hint supports-audio';
        hint.innerHTML =
            '<i class="fas fa-volume-high"></i><span><strong>' + server.name +
            '</strong> chooses the audio track itself — requesting <strong>' + label +
            ' audio</strong>.</span>';
    } else if (mode === LANG_MODE.SUBTITLE) {
        hint.className = 'player-hint supports-subtitle';
        hint.innerHTML =
            '<i class="fas fa-closed-captioning"></i><span><strong>' + server.name +
            '</strong> reads the language for <strong>subtitles</strong> only — requesting ' + label +
            ' subtitles. The audio stays whatever this server carries.</span>';
    } else {
        hint.className = 'player-hint';
        hint.innerHTML =
            '<i class="fas fa-circle-info"></i><span><strong>' + server.name +
            '</strong> ignores language requests. Open its own <strong>settings / audio</strong> menu and pick ' +
            label + ' there — if this title has a ' + label + ' track at all.</span>';
    }
}

// Tell the truth when a server can't be embedded and opened in a new tab.
function renderExternalServerHint(server, prevServer) {
    const hint = document.getElementById('playerHint');
    if (!hint || !server) return;

    hint.style.display = 'flex';
    hint.className = 'player-hint';
    const stays = (prevServer && !prevServer.external)
        ? ' The player here stays on <strong>' + prevServer.name + '</strong>.'
        : '';
    hint.innerHTML =
        '<i class="fas fa-arrow-up-right-from-square"></i><span><strong>' + server.name +
        '</strong> does not allow embedding, so it opened in a new tab — pick the audio track inside its own player.' +
        stays + '</span>';
}

// Remember the last server the user played so the next title opens on it.
// v2: server order changed when dead providers were swapped out — a saved
// index from the old list would point at the wrong server.
// v3: order changed again - EmbedMaster is the default and embed refusers
// (VidNest, VidSrc.su, Cinejoy) open in new tabs. Old saved indexes invalid.
// v4: play4u.org dropped - its player is IMDb-id keyed (watch/{tt-id}) and
// 404s for TMDB ids, so every tab after it shifted down one.
const LAST_SERVER_KEY = 'pkview_last_server_v4';
// v2: anime servers reordered - Megavid, the only embed that tolerated
// is now the default, so a saved index from the old list points elsewhere.
const LAST_ANIME_SERVER_KEY = 'pkview_last_anime_server_v2';

function rememberServer(index, key = LAST_SERVER_KEY) {
    try { localStorage.setItem(key, String(index)); } catch (e) { /* storage unavailable */ }
}

function recallServer(count, key = LAST_SERVER_KEY, isValid) {
    try {
        const saved = parseInt(localStorage.getItem(key), 10);
        if (!isNaN(saved) && saved >= 0 && saved < count && (!isValid || isValid(saved))) {
            return saved;
        }
    } catch (e) { /* storage unavailable */ }
    return 0;
}

// The server index a tab refers to: data-server is canonical, DOM position is
// only a fallback — so reordering tabs can never flag or highlight the wrong
// entry while the click handler still plays the right one.
function tabServerIndex(tab, fallback) {
    const n = parseInt(tab && tab.dataset ? tab.dataset.server : NaN, 10);
    return isNaN(n) ? fallback : n;
}

// Small flag on a server tab so the ones that really honour the selector stand out.
function annotateServerTab(tab, server) {
    const mode = serverLangMode(server);
    const langs = server.langs || [];

    if (server.external) {
        tab.title = server.name + ': opens in a new tab (this site does not allow embedding)';
        tab.appendChild(makeTabFlag('external', 'NEW TAB'));
        if (langs.includes('hindi')) {
            tab.appendChild(makeTabFlag('audio', 'HINDI'));
        }
        return;
    }

    if (mode === LANG_MODE.AUDIO) {
        tab.title = server.name + ': honours the language selector for audio tracks';
        tab.appendChild(makeTabFlag('audio', 'AUDIO'));
    } else if (mode === LANG_MODE.SUBTITLE) {
        tab.title = server.name + ': honours the language selector for subtitles';
        tab.appendChild(makeTabFlag('subtitle', 'SUBS'));
    } else if (langs.includes('hindi')) {
        tab.title = server.name + ': offers a Hindi dub';
        tab.appendChild(makeTabFlag('audio', 'HINDI'));
    } else {
        tab.title = server.name + ': pick the audio track inside the player';
    }
}

function makeTabFlag(kind, text) {
    const flag = document.createElement('span');
    flag.className = 'tab-flag ' + kind;
    flag.textContent = text;
    return flag;
}

/* --- Hindi dual-audio download sources -----------------------------------
   External index sites that carry Hindi (dual-audio) download releases.

   mode 'search'  - the site's native search is verified working, so link
                    straight to its results page.
   mode 'google'  - these sites get DMCA-deindexed and rotate domains often
                    (their own ?s= searches are frequently broken — verified
                    against each one), so open a Google search for the site
                    BRAND + the title. Google surfaces the site's current
                    live domain; the user picks the release there.

   kind gates which modal shows the source: movie / tv / anime.
   -------------------------------------------------------------------------- */
const DOWNLOAD_SOURCES = [
    { name: '4KHDHub',    mode: 'search', url: q => `https://4khdhub.one/?s=${encodeURIComponent(q)}`, kinds: ['movie', 'tv', 'anime'], note: '4K/1080p dual audio' },
    // AnimeSalt's WP search needs the bare title — strip the "year" and "hindi"
    // suffixes we append for the other sites, or AND-matched search returns nothing.
    { name: 'AnimeSalt',  mode: 'search', url: q => `https://animesalt.cx/?s=${encodeURIComponent(q.replace(/\s+hindi$/i, '').replace(/\s+\d{4}$/, '').trim())}`, kinds: ['anime'], note: 'Hindi-first streams, download button in player' },
    { name: 'HDHub4u',    mode: 'google', brand: 'hdhub4u',    kinds: ['movie', 'tv'], note: 'Hindi dubs' },
    { name: 'KatMovieHD', mode: 'google', brand: 'katmoviehd', kinds: ['movie', 'tv'], note: 'Dual audio' },
    { name: 'MoviesBaba', mode: 'google', brand: 'moviesbaba', kinds: ['movie', 'tv'], note: 'Hindi movies' },
    { name: 'KatDrama',   mode: 'google', brand: 'katdrama',   kinds: ['tv'],          note: 'K/C-dramas' },
    { name: 'PikaHD',     mode: 'google', brand: 'pikahd',     kinds: ['anime'],       note: 'Hindi anime' },
    { name: 'AnimeWorld', mode: 'google', brand: 'animeworld', kinds: ['anime'],       note: 'Anime streams' }
];

function renderDownloadSources(kind) {
    const wrap = document.getElementById('downloadSources');
    if (!wrap || !currentStreamItem) return;

    const item = currentStreamItem;
    const title = item.title || item.name || '';
    const year = (item.release_date || item.first_air_date || item.year || '').slice(0, 4);
    const query = [title, year].filter(Boolean).join(' ') + ' hindi';

    const links = DOWNLOAD_SOURCES
        .filter(src => src.kinds.includes(kind))
        .map(src => {
            const href = src.mode === 'search'
                ? src.url(query)
                : 'https://www.google.com/search?q=' + encodeURIComponent(src.brand + ' ' + query);
            return '<a class="dl-source" href="' + href + '" target="_blank" rel="noopener" '
                + 'title="' + src.note + ' — opens ' + src.name + ' in a new tab">'
                + '<i class="fas fa-download"></i>' + src.name + '</a>';
        });

    if (!links.length) { wrap.style.display = 'none'; return; }

    wrap.innerHTML =
        '<span class="dl-source-label"><i class="fas fa-language"></i>Hindi audio downloads:</span>'
        + links.join('');
    wrap.style.display = 'flex';
}

// State management
let currentStreamItem = null;
let currentServerIndex = 0;
let currentTvSeasons = [];
let currentSeason = 1;
let currentEpisode = 1;
// Safe localStorage JSON parse — corrupted storage must never prevent boot
function safeParse(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
}

let watchHistory = safeParse('pkview_history', []);
let favorites = safeParse('pkview_favorites', []);
let selectedGenre = [];
let currentSection = 'home'; // home, bollywood, anime, sports
let currentPage = 1;
let nextPage = 2;
let prevPage = 3;
let lastUrl = '';
let totalPages = 100;

window.addEventListener("DOMContentLoaded", (ev) => {
    let main = document.querySelector('#main');

    loadThemePreference();
    setupHeaderControls();
    setupSideMenu();
    setupNavigation();

    // Flag server tabs whose host is unreachable — including external/new-tab
    // servers, which are otherwise never health-checked. Results are cached in
    // _hostHealth, so loadServer/loadAnimeServer reuse them.
    markDeadServerTabs('.server-tab', STREAMING_SERVERS);
    markDeadServerTabs('.anime-server-tab', ANIME_SERVERS);

    // Genre hub delegation (setGenre('X') onclicks were removed; buttons use data-genre)
    document.addEventListener('click', (e) => {
        const btn = e.target.closest('.hub-btn');
        if (btn) {
            const genreId = btn.getAttribute('data-genre');
            if (genreId) setGenreFromStrip(genreId);
        }
    });

    // Filter reset button in the hero
    const filterReset = document.getElementById('filterReset');
    if (filterReset) {
        filterReset.addEventListener('click', () => {
            selectedGenre = [];
            setGenreFromStrip(null);
        });
    }

    const hubScroll = document.getElementById('hubScroll');
    const rightArrow = document.querySelector(".scrollable-tabs-container .right-arrow svg");
    const leftArrow = document.querySelector(".scrollable-tabs-container .left-arrow svg");

    if (hubScroll && rightArrow && leftArrow) {
        rightArrow.addEventListener("click", () => {
            hubScroll.scrollLeft += 500;
        });
        leftArrow.addEventListener("click", () => {
            hubScroll.scrollLeft -= 500;
        });
    }

    let onPage = null;
    let whichPage = localStorage.getItem('page');
    if (whichPage == null) {
        localStorage.setItem("page", "movie");
        onPage = "movie";
    } else {
        onPage = whichPage;
    }

    let pgChange = document.querySelector('.pageChange');
    if (pgChange) pgChange.addEventListener('click', () => {
        let whichPage = localStorage.getItem('page');
        if (whichPage == 'movie') {
            localStorage.setItem('page', 'tv');
            let tv_svg = `<svg class="switch" xmlns="http://www.w3.org/2000/svg" class="icon icon-tabler icon-tabler-movie" viewBox="0 0 24 24" stroke-width="2" stroke="#7378c5" fill="none" stroke-linecap="round" stroke-linejoin="round">
            <path stroke="none" d="M0 0h24v24H0z" fill="none"></path>
            <path d="M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z"></path>
            <path d="M8 4l0 16"></path>
            <path d="M16 4l0 16"></path>
            <path d="M4 8l4 0"></path>
            <path d="M4 16l4 0"></path>
            <path d="M4 12l16 0"></path>
            <path d="M16 8l4 0"></path>
            <path d="M16 16l4 0"></path>
            </svg>`;
            pgChange.innerHTML = tv_svg;
            LoadDataAndDisplay();
        } else if (whichPage == 'tv') {
            localStorage.setItem('page', 'movie');
            let movie_svg = `<svg class="switch" xmlns="http://www.w3.org/2000/svg" class="icon icon-tabler icon-tabler-device-desktop" viewBox="0 0 24 24" stroke-width="2" stroke="#7378c5" fill="none" stroke-linecap="round" stroke-linejoin="round">
            <path stroke="none" d="M0 0h24v24H0z" fill="none"></path>
            <path d="M3 4m0 1a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1z"></path>
            <path d="M7 20l10 0"></path>
            <path d="M9 16l0 4"></path>
            <path d="M15 16l0 4"></path>
            </svg>`;
            pgChange.innerHTML = movie_svg;
            LoadDataAndDisplay();
        }
    });

    LoadDataAndDisplay();
    loadHomeSpotlight();
    loadWatchHistory();
    loadFavorites();
    setupPillNav();
    relocateGenreHub();
    wireFilters();
    loadHomeRows();
    applyPageChrome(currentSection);

    // Expose pagination elements globally so LoadMovieOrTv can access them
    window.prevBtn = document.getElementById("prev");
    window.currentBtn = document.getElementById("current");
    window.nextBtn = document.getElementById("next");
    const prev = window.prevBtn;
    const current = window.currentBtn;
    const next = window.nextBtn;

    if (prev) prev.addEventListener('click', () => {
        if (prevPage > 0) {
            pageCall(prevPage);
            main.scrollIntoView({ behavior: 'smooth' });
        }
    });

    if (next) next.addEventListener('click', () => {
        if (nextPage <= totalPages) {
            pageCall(nextPage);
            main.scrollIntoView({ behavior: 'smooth' });
        }
    });

    let searchBar = document.querySelector('.search');
    searchBar.addEventListener('input', (e) => {
        // Search results render into #main, which the watch route hides.
        exitWatchRouteForNav();
        searchStart(e);
    });

    // Prevent form submit from reloading the page
    const searchForm = document.getElementById('form');
    if (searchForm) {
        searchForm.addEventListener('submit', (e) => e.preventDefault());
    }

    let copyRightYear = document.getElementById("copyright-year");
    let currentDate = new Date();
    let currentYear = currentDate.getFullYear();
    if (copyRightYear) copyRightYear.innerText = currentYear;

    // Keyboard navigation
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeStream();
            closeSeasonModal();
        }
    });

    // Arrow keys step through the server pills of whichever strip has focus, so
    // the servers hidden past the right edge are reachable without a mouse.
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        const active = document.activeElement;
        const strip = active && active.closest ? active.closest('.server-tabs') : null;
        if (!strip) return;
        const pills = [...strip.querySelectorAll('button')].filter(el => el.getClientRects().length > 0);
        const at = pills.indexOf(active);
        if (at === -1) return;
        e.preventDefault();
        const step = e.key === 'ArrowRight' ? 1 : -1;
        pills[(at + step + pills.length) % pills.length].focus();
        keepActiveTabVisible(document.activeElement);
    });

    // Focus trap: keep Tab cycling inside the stream modal while it is open.
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab') return;
        // The watch page keeps its info block and recs below the player in the
        // tab order — trapping here would make them unreachable.
        if (document.body.classList.contains('watch-route')) return;
        const modal = document.getElementById('streamModal');
        if (!modal || !modal.classList.contains('active')) return;
        // Skip display:none elements (hidden trailer iframe, anime's hidden
        // language select) - otherwise Tab escapes the modal at its edges.
        const focusables = [...modal.querySelectorAll('button:not([disabled]), select, a[href], iframe, [tabindex]:not([tabindex="-1"])')].filter(el => el.getClientRects().length > 0);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    // Close modal when clicking outside
    window.addEventListener('click', (e) => {
        if (e.target === document.getElementById('streamModal')) {
            // On the watch route the modal sits in the flow — its box is part
            // of the page, not an overlay around it, so never treat it as
            // "clicked outside".
            if (!document.body.classList.contains('watch-route')) closeStream();
        }
        if (e.target === document.getElementById('seasonModal')) {
            closeSeasonModal();
        }
    });

    // Server tab clicks — annotate first so the flags reflect the metadata above
    document.querySelectorAll('.server-tab').forEach((tab, i) => {
        const serverIndex = tabServerIndex(tab, i);
        const server = STREAMING_SERVERS[serverIndex];
        if (server) annotateServerTab(tab, server);
        tab.addEventListener('click', () => {
            // External servers never become the active embed, so never store them.
            if (STREAMING_SERVERS[serverIndex] && !STREAMING_SERVERS[serverIndex].external) {
                rememberServer(serverIndex);
            }
            // force: an explicit click on a flagged-dead server must still
            // attempt it — auto-skip is only for unattended opens.
            loadServer(serverIndex, { force: true });
        });
    });

    document.querySelectorAll('.anime-server-tab').forEach((tab, i) => {
        const server = ANIME_SERVERS[tabServerIndex(tab, i)];
        if (server) annotateServerTab(tab, server);
        tab.addEventListener('click', () => switchAnimeServer(tabServerIndex(tab, i)));
    });

    // The server strip's visible width changes with the window, so a pill that
    // was on screen can end up clipped after a resize.
    let tabScrollFrame = null;
    window.addEventListener('resize', () => {
        if (tabScrollFrame) return;
        tabScrollFrame = requestAnimationFrame(() => {
            tabScrollFrame = null;
            keepActiveTabVisible(document.querySelector('.server-tab.active'));
            document.querySelectorAll('.server-tabs').forEach(updateStripScrollCue);
        });
    });

    // Language selector — reload player with preferred audio language
    const langSelect = document.getElementById('languageSelect');
    if (langSelect) {
        langSelect.addEventListener('change', () => {
            if (currentStreamItem && currentStreamItem.media_type !== 'anime') {
                loadServer(currentServerIndex);
            }
        });
    }

    // Season/Episode selectors
    const seasonSelect = document.getElementById('seasonSelect');
    const episodeSelect = document.getElementById('episodeSelect');
    if (seasonSelect) {
        seasonSelect.addEventListener('change', async (e) => {
            // Anime repurposes this select for audio (sub/dub/hindi) and owns it
            // via openAnimeStream — loadEpisodes here would fetch a bogus TMDB
            // season and wipe the episode dropdown.
            if (currentStreamItem && currentStreamItem.media_type === 'anime') return;
            if (currentStreamItem) {
                const seasonNum = parseInt(e.target.value);
                await loadEpisodes(currentStreamItem.id, seasonNum);
            }
        });
    }
    if (episodeSelect) {
        episodeSelect.addEventListener('change', (e) => {
            // Anime owns this selector too: openAnimeStream's handler reloads
            // the anime server (or the pinned upload) for the new episode, and
            // loadServer here would build a movie URL from an AniList id.
            if (currentStreamItem && currentStreamItem.media_type === 'anime') return;
            currentEpisode = parseInt(e.target.value);
            loadServer(currentServerIndex);
        });
    }

    // Clear favorites button
    const clearBtn = document.getElementById('clearFavorites');
    if (clearBtn) {
        clearBtn.addEventListener('click', clearFavorites);
    }
});

function topFunction() {
    document.body.scrollTop = 0;
    document.documentElement.scrollTop = 0;
}



function setupNavigation() {
    const navLinks = document.querySelectorAll('.nav-link');
    navLinks.forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const section = link.dataset.section;
            switchSection(section);
        });
    });

    // Footer quick links share the nav switching
    document.querySelectorAll('.footer-link').forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            switchSection(link.dataset.section);
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    });

    // Sports channel click handlers
    document.querySelectorAll('.sports-channel-card').forEach(card => {
        card.addEventListener('click', (e) => {
            // Let the default link behavior work (opens YouTube)
        });
    });
}

function switchSection(section) {
    // Picking a section from a watch page leaves it first. This strips the
    // route in place instead of history.back(): stepping back could land on
    // another watch entry left behind by a "More like this" chain.
    exitWatchRouteForNav();
    currentSection = section;
    selectedGenre = [];
    currentPage = 1;
    highlightSelection();

    // Section transition animation
    const main = document.querySelector('#main');
    main.classList.remove('section-transition');
    void main.offsetWidth;
    main.classList.add('section-transition');

    // Update active nav link
    document.querySelectorAll('.nav-link').forEach(link => {
        link.classList.remove('active');
        if (link.dataset.section === section) {
            link.classList.add('active');
        }
    });

    // Genre tag strip is now in the hub section; hidden on all sections except home
    const genreStrip = document.querySelector('.hub-section.primary');
    if (genreStrip) {
        genreStrip.style.display = section === 'home' ? 'flex' : 'none';
    }

    // Anime sort bar & community belong to the anime section only (redesign dropped this)
    if (section !== 'anime') {
        hideAnimeSortBar();
        hideAnimeCommunity();
    }

    // Show/hide sports channels
    const sportsChannels = document.getElementById('sportsChannelsSection');
    if (sportsChannels) {
        sportsChannels.style.display = section === 'sports' ? 'block' : 'none';
    }

    // Show/hide nepali featured
    const nepaliFeatured = document.getElementById('nepaliFeaturedSection');
    if (nepaliFeatured) {
        nepaliFeatured.style.display = section === 'nepali' ? 'block' : 'none';
    }

    // Spotlight hero only on home
    if (section !== 'home') hideHomeSpotlight();

    // Show/hide anime hero only in anime section
    const animeHero = document.getElementById('animeHero');
    if (animeHero) {
        if (section === 'anime') {
            if (window._animeHeroData && window._animeHeroData.length) {
                renderAnimeHero();
            }
        } else {
            animeHero.style.display = 'none';
            if (_heroInterval) {
                clearInterval(_heroInterval);
                _heroInterval = null;
            }
        }
    }

    // Load appropriate content
    if (section === 'home') {
        loadHomeSpotlight();
        let whichPage = localStorage.getItem('page');
        LoadDataAndDisplay();
    } else if (section === 'bollywood') {
        currentSection = 'bollywood';
        LoadMovieOrTv('movie', BOLLYWOOD_url);
    } else if (section === 'south') {
        currentSection = 'south';
        LoadSouthHindiMovies();
    } else if (section === 'nepali') {
        currentSection = 'nepali';
        loadNepaliFeatured();
        LoadMovieOrTv('movie', NEPALI_url);
    } else if (section === 'anime') {
        currentSection = 'anime';
        showAnimeSortBar();
        showAnimeCommunity();
        setActiveSortBtn('trending');
        loadAnimeFromAniList('trending', 1);
    } else if (section === 'korean') {
        currentSection = 'korean';
        // Try Hindi dubbed K-dramas first, fallback to Korean if empty
        loadHindiKDramas();
    } else if (section === 'webseries') {
        currentSection = 'webseries';
        LoadMovieOrTv('tv', WEB_SERIES_url);
    } else if (section === 'docs') {
        currentSection = 'docs';
        LoadMovieOrTv('tv', DOCU_url);
    } else if (section === 'sports') {
        currentSection = 'sports';
        loadSportsContent();
        loadLiveSports();
    } else if (section === 'movies' || section === 'shows') {
        currentSection = section;
        localStorage.setItem('page', section === 'movies' ? 'movie' : 'tv');
        LoadDataAndDisplay();
    } else if (section === 'mylist') {
        currentSection = 'mylist';
        loadFavorites();
    }

    updateSectionLabel(section);
    applyPageChrome(section);
}

const manageIcons = () => {
    const row = document.querySelector('.hub-row');
    const leftArrowContainer = document.querySelector(".scrollable-tabs-container .left-arrow");
    const rightArrowContainer = document.querySelector(".scrollable-tabs-container .right-arrow");
    if (!tagsEl || !leftArrowContainer || !rightArrowContainer) return;

    if (row && leftArrowContainer) {
        if (row.scrollLeft >= 20) {
            leftArrowContainer.classList.add("active");
        } else {
            leftArrowContainer.classList.remove("active");
        }
        let maxScrollValue = row.scrollWidth - row.clientWidth - 20;

        if (row.scrollLeft >= maxScrollValue) {
            rightArrowContainer.classList.remove("active");
        } else {
            rightArrowContainer.classList.add("active");
        }
    }
}

function setGenreFromStrip(genreId) {
    // Anime renders from AniList — lastUrl is stale there, so genre filters don't apply
    if (!lastUrl || currentSection === 'anime') return;
    const url = new URL(lastUrl, window.location.origin);
    url.searchParams.delete('with_genres');
    url.searchParams.delete('page');
    if (genreId && Number(genreId) !== selectedGenre[0]) {
        selectedGenre = [Number(genreId)];
        url.searchParams.set('with_genres', genreId);
    } else {
        // Clicking the active genre again (or reset) clears the filter
        selectedGenre = [];
    }
    const whichPage = url.pathname.includes('/tv') ? 'tv' : 'movie';
    LoadMovieOrTv(whichPage, url.href);
    highlightSelection();
}

function setGenre(section) {
    if (currentSection !== 'home') return;
    setGenreFromStrip(section);
}

function highlightSelection() {
    const tags = document.querySelectorAll('.hub-btn');
    tags.forEach(tag => {
        tag.classList.remove('active');
    });
    if (selectedGenre.length != 0) {
        selectedGenre.forEach(id => {
            document.querySelectorAll('.hub-btn[data-genre="' + id + '"]').forEach(el => {
                el.classList.add('active');
            });
        });
    }
}

function pageCall(page) {
    if (currentSection === 'anime') {
        loadAnimeFromAniList(currentAnimeSort, page);
        return;
    }
    try {
        const url = new URL(lastUrl, window.location.origin);
        url.searchParams.set('page', page);
        const whichPage = localStorage.getItem('page');
        LoadMovieOrTv(whichPage, url.href);
    } catch (e) {
        console.error('pageCall URL parse error:', e);
    }
}

function LoadDataAndDisplay() {
    let whichPage = localStorage.getItem('page');
    let main = document.querySelector('#main');
    showSkeletons();

    if (whichPage == 'movie') {
        LoadMovieOrTv(whichPage, API_url);
    } else if (whichPage == 'tv') {
        LoadMovieOrTv(whichPage, TV_url);
    }
}

// Show skeleton loaders while content loads
function showSkeletons() {
    const main = document.querySelector('#main');
    main.innerHTML = '';
    const frag = document.createDocumentFragment();
    const tpl = document.createElement('template');
    tpl.innerHTML = `
        <div class="skeleton-card">
            <div class="skeleton skeleton-poster"></div>
            <div class="skeleton-info">
                <div class="skeleton skeleton-title"></div>
                <div class="skeleton skeleton-rating"></div>
            </div>
        </div>
    `;
    for (let i = 0; i < 6; i++) {
        frag.appendChild(tpl.content.cloneNode(true));
    }
    main.appendChild(frag);
}

async function LoadSearchResults(url) {
    lastUrl = url;
    const main = document.querySelector('#main');
    showSpinner();

    try {
        const parsed = new URL(url, window.location.origin);
        const mediaType = parsed.pathname.includes('/search/tv') ? 'tv' : 'movie';
        const query = parsed.searchParams.get('query') || '';
        const sectionLang = parsed.searchParams.get('with_original_language') || '';
        // Windowed search pagination: the `page` param is a logical page that
        // covers SEARCH_WINDOW_PAGES TMDB pages (1 → TMDB 1-3, 2 → TMDB 4-6).
        const logicalPage = Math.max(1, parseInt(parsed.searchParams.get('page'), 10) || 1);
        const firstTmdbPage = (logicalPage - 1) * SEARCH_WINDOW_PAGES + 1;
        const tmdbPages = Array.from({ length: SEARCH_WINDOW_PAGES }, (_, i) => firstTmdbPage + i);

        const settled = await Promise.allSettled(tmdbPages.map(page => {
            const pageUrl = new URL(parsed.href);
            pageUrl.searchParams.set('page', page);
            return fetchWithTimeout(pageUrl.href).then(res => {
                if (!res.ok) throw new Error('API request failed');
                return res.json();
            });
        }));

        const fulfilled = settled.filter(entry => entry.status === 'fulfilled');
        if (fulfilled.length === 0) throw new Error('API request failed');

        const seen = new Set();
        const merged = [];
        let tmdbTotalPages = 1;
        fulfilled.forEach(entry => {
            const data = entry.value;
            if (Number.isFinite(data.total_pages)) tmdbTotalPages = Math.max(tmdbTotalPages, data.total_pages);
            (data.results || []).forEach(item => {
                if (item.id == null || seen.has(item.id)) return;
                seen.add(item.id);
                merged.push(item);
            });
        });

        if (merged.length === 0) {
            hideSpinner();
            main.innerHTML = `<div class="empty-state fade-in">
        <div style="font-size: 2.5rem; margin-bottom: 12px;">🎬</div>
        <p style="margin: 0 0 8px;">No results found</p>
        <small style="color: #888;">Try a different search term or browse another section</small>
      </div>`;
            return;
        }

        const results = rankSearchResults(merged, query, sectionLang);
        if (mediaType === 'tv') {
            showTvShows(results);
        } else {
            showMovies(results);
        }

        currentPage = logicalPage;
        nextPage = currentPage + 1;
        prevPage = currentPage - 1;
        totalPages = Math.ceil(tmdbTotalPages / SEARCH_WINDOW_PAGES);
        if (window.currentBtn) window.currentBtn.innerText = currentPage;
        const countEl = document.querySelector('.section-label .section-count');
        if (countEl) countEl.textContent = results.length + ' titles';
        if (window.prevBtn) window.prevBtn.classList.toggle('disabled', currentPage <= 1);
        if (window.nextBtn) window.nextBtn.classList.toggle('disabled', currentPage >= totalPages);
    } catch (error) {
        hideSpinner();
        console.error('Error loading search results:', error);
        main.innerHTML = `
        <div class="error-state">
            <h2>⚠️ Failed to load content</h2>
            <p>${escapeHtml(error.message || 'Unknown error')}</p>
            <button onclick="LoadDataAndDisplay()" class="knowmore">Retry</button>
        </div>
        `;
    }
}

async function LoadMovieOrTv(whichPage, url) {
    if (typeof url === 'string' && url.includes('/search/')) {
        return LoadSearchResults(url);
    }
    lastUrl = url;
    let main = document.querySelector('#main');
    showSpinner();

    try {
        let res = await fetchWithTimeout(url);
        if (!res.ok) throw new Error('API request failed');
        let data = await res.json();

        if (data.results && data.results.length !== 0) {
            const results = preferHindiDubbed(data.results);
            if (whichPage == 'movie') {
                showMovies(results);
            } else if (whichPage == 'tv') {
                showTvShows(results);
            }
            currentPage = data.page;
            nextPage = currentPage + 1;
            prevPage = currentPage - 1;
            totalPages = data.total_pages;
            if (window.currentBtn) window.currentBtn.innerText = currentPage;
            const countEl = document.querySelector('.section-label .section-count');
            if (countEl) countEl.textContent = data.results.length + ' titles';

            if (currentPage <= 1) {
                if (window.prevBtn) window.prevBtn.classList.add('disabled');
                if (window.nextBtn) window.nextBtn.classList.remove('disabled');
            } else if (currentPage >= totalPages) {
                if (window.prevBtn) window.prevBtn.classList.remove('disabled');
                if (window.nextBtn) window.nextBtn.classList.add('disabled');
            } else {
                if (window.prevBtn) window.prevBtn.classList.remove('disabled');
                if (window.nextBtn) window.nextBtn.classList.remove('disabled');
            }
        } else {
            hideSpinner();
            main.innerHTML = `<div class="empty-state fade-in">
        <div style="font-size: 2.5rem; margin-bottom: 12px;">🎬</div>
        <p style="margin: 0 0 8px;">No results found</p>
        <small style="color: #888;">Try a different search term or browse another section</small>
      </div>`;
        }
    } catch (error) {
        hideSpinner();
        console.error('Error loading data:', error);
        main.innerHTML = `
        <div class="error-state">
            <h2>⚠️ Failed to load content</h2>
            <p>${escapeHtml(error.message || 'Unknown error')}</p>
            <button onclick="LoadDataAndDisplay()" class="knowmore">Retry</button>
        </div>
        `;
    }
}

// Format a rating for display: 1 decimal, or NR when unrated
function formatRating(vote) {
    const n = Number(vote);
    if (!n) return { text: 'NR', cls: 'nr' };
    return { text: n.toFixed(1), cls: getColor(n) };
}

// "2026-07-29" → "29 Jul 2026"
function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(iso + 'T00:00:00');
    if (isNaN(d)) return iso;
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function showMovies(data) {
    let main = document.querySelector('#main');
    main.innerHTML = '';
    hideSpinner();

    data.forEach((movie, index) => {
        const { title, poster_path, vote_average, overview, release_date, id } = movie;
        const movieEl = document.createElement('div');
        movieEl.classList.add('movie', 'fade-in-up');
        if (index < 8) movieEl.classList.add('stagger-' + (index + 1));
        movieEl.dataset.item = JSON.stringify({...movie, media_type: 'movie'});

        const safeTitle = escapeHtml(title);
        const safeOverview = escapeHtml(overview);
        const posterSrc = poster_path ? IMG_url + poster_path : 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQfpnrrw7q4mQEeICRY-v-Nx_hfzEwDLrUtog&usqp=CAU';
        const rating = formatRating(vote_average);

        movieEl.innerHTML = `
        <div>
        <span class="releaseDate">${escapeHtml(formatDate(release_date))}</span>
        <img src="${posterSrc}" alt="${safeTitle}" loading="lazy">
        </div>
        <div class="movie-info">
        <h3>${safeTitle}</h3>
        <div class="movie-info-meta">
        <span class="rating ${rating.cls}">${rating.text}</span>
        <button class="favorite-btn" data-id="${id}" data-type="movie" title="Add to favorites">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M20.84 4.61a4.97 4.97 0 0 0-7.14 0L12 6.01 9.3 3.3a4.97 4.97 0 0 0-7.14 0C.29 6.45 0 8.9 0 11.35c0 3.63 3.28 6.32 8.17 10.87L12 22.3l3.83-3.41c4.89-4.55 8.14-7.24 8.14-10.87 0-2.45-.29-4.9-1.93-6.54z"></path>
            </svg>
        </button>
        </div>
        </div>
        <div class="overview">
        <span>
        <h3>${safeTitle}</h3>
        <span class="overview-content">${safeOverview}</span>
        <br>
        <button class="watchnow">Watch Now</button>
        </span>
        </div>
        `;
        main.appendChild(movieEl);
    });

    setupWatchButtons();
    setupFavoriteButtons();
}

function showTvShows(data) {
    let main = document.querySelector('#main');
    main.innerHTML = '';
    hideSpinner();

    data.forEach((tvshow, index) => {
        const { name, overview, poster_path, vote_average, first_air_date, id } = tvshow;
        const tvEl = document.createElement('div');
        tvEl.classList.add('tvshow', 'fade-in-up');
        if (index < 8) tvEl.classList.add('stagger-' + (index + 1));
        tvEl.dataset.item = JSON.stringify({...tvshow, media_type: 'tv'});

        const safeName = escapeHtml(name);
        const safeOverview = escapeHtml(overview);
        const posterSrc = poster_path ? IMG_url + poster_path : 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQfpnrrw7q4mQEeICRY-v-Nx_hfzEwDLrUtog&usqp=CAU';
        const rating = formatRating(vote_average);

        tvEl.innerHTML = `
      <div>
      <span class="releaseDate">${escapeHtml(formatDate(first_air_date))}</span>
      <img src="${posterSrc}" alt="${safeName}" loading="lazy">
      </div>
      <div class="movie-info">
      <h3>${safeName}</h3>
      <div class="movie-info-meta">
      <span class="rating ${rating.cls}">${rating.text}</span>
      <button class="favorite-btn" data-id="${id}" data-type="tv" title="Add to favorites">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M20.84 4.61a4.97 4.97 0 0 0-7.14 0L12 6.01 9.3 3.3a4.97 4.97 0 0 0-7.14 0C.29 6.45 0 8.9 0 11.35c0 3.63 3.28 6.32 8.17 10.87L12 22.3l3.83-3.41c4.89-4.55 8.14-7.24 8.14-10.87 0-2.45-.29-4.9-1.93-6.54z"></path>
          </svg>
      </button>
      </div>
      </div>
      <div class="overview">
    <h3>${safeName}</h3>
    <span class="overview-content">${safeOverview}</span>
    <br>
    <button class="watchnow">Watch Now</button>
    </span>
   </div>
    `;
        main.appendChild(tvEl);
    });

    setupWatchButtons();
    setupFavoriteButtons();
}

function setupWatchButtons() {
    document.querySelectorAll('.watchnow').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const card = btn.closest('.movie, .tvshow');
            if (card && card.dataset.item) {
                const item = JSON.parse(card.dataset.item);
                openStream(item);
            }
        });
    });
    // Make the whole card tappable — mobile has no hover to reveal the Watch Now button
    document.querySelectorAll('#main .movie, #main .tvshow').forEach(card => {
        card.addEventListener('click', (e) => {
            if (e.target.closest('.favorite-btn, .watchnow')) return;
            if (!card.dataset.item) return;
            try {
                openStream(JSON.parse(card.dataset.item));
            } catch (err) {
                console.error('Bad card item data:', err);
            }
        });
    });
}

function setupFavoriteButtons() {
    document.querySelectorAll('.favorite-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = parseInt(btn.dataset.id);
            const type = btn.dataset.type;
            toggleFavorite(id, type);
            // Heart pulse animation
            btn.classList.remove('pulse');
            void btn.offsetWidth; // trigger reflow
            btn.classList.add('pulse');
        });
    });
    updateFavoriteButtons();
}

function getColor(vote) {
    if (vote >= 7) {
        return 'green';
    } else if (vote >= 5) {
        return 'orange';
    } else {
        return 'red';
    }
}

function searchResultsAndDisplayWrapper(ev) {
    let whichPage = localStorage.getItem('page');
    const searchQuery = ev.target.value;

    // Search results live in the grid — leave My List (which hides it) for them
    if (searchQuery && currentSection === 'mylist') {
        currentSection = 'home';
        updateSectionLabel('home');
        applyPageChrome('home');
    }

    if (!searchQuery) {
        if (currentSection === 'bollywood') {
            LoadMovieOrTv('movie', BOLLYWOOD_url);
        } else if (currentSection === 'south') {
            LoadSouthHindiMovies();
        } else if (currentSection === 'nepali') {
            LoadMovieOrTv('movie', NEPALI_url);
        } else if (currentSection === 'anime') {
            loadAnimeFromAniList('trending', 1);
        } else if (currentSection === 'korean') {
            LoadMovieOrTv('tv', KOREAN_TV_url);
        } else if (currentSection === 'webseries') {
            LoadMovieOrTv('tv', WEB_SERIES_url);
        } else if (currentSection === 'docs') {
            LoadMovieOrTv('tv', DOCU_url);
        } else if (currentSection === 'sports') {
            loadSportsContent();
        } else if (currentSection === 'movies' || currentSection === 'shows') {
            applyDiscoverFilters();
        } else if (whichPage == 'movie') {
            LoadMovieOrTv(whichPage, API_url);
        } else if (whichPage == 'tv') {
            LoadMovieOrTv(whichPage, TV_url);
        }
    } else {
        const langMap = {
            bollywood: 'movie',
            south: 'movie',
            nepali: 'movie',
            anime: 'tv',
            korean: 'tv',
            webseries: 'tv',
            docs: 'tv',
            sports: 'tv'
        };
        const langCodeMap = {
            bollywood: 'hi',
            south: 'te',
            nepali: 'ne',
            anime: 'ja',
            korean: 'ko',
            webseries: 'en',
            docs: 'en',
            sports: 'hi'
        };

        if (currentSection === 'anime') {
            // Use AniList search for anime section
            searchAniListAnime(searchQuery, 1);
        } else if (currentSection && langMap[currentSection]) {
            const type = langMap[currentSection];
            const lang = langCodeMap[currentSection];
            const url = buildSearchUrl(type, searchQuery, { with_original_language: lang });
            LoadMovieOrTv(type, url);
        } else if (whichPage == 'movie') {
            LoadMovieOrTv('movie', buildSearchUrl('movie', searchQuery));
        } else {
            LoadMovieOrTv('tv', buildSearchUrl('tv', searchQuery));
        }
    }
}

function searchAndDisplay(func, delay) {
    let timer;
    return function () {
        let context = this, arg = arguments;
        clearTimeout(timer);
        timer = setTimeout(() => {
            func.apply(context, arguments);
        }, delay);
    };
}

const searchStart = searchAndDisplay(searchResultsAndDisplayWrapper, 900);

// Nepali featured movie banner
async function loadNepaliFeatured() {
    const container = document.getElementById('nepaliFeatured');
    if (!container) return;

    try {
        const res = await fetchWithTimeout(tmdbUrl('movie/' + NEPALI_FEATURED_ID));
        const movie = await res.json();
        const safeTitle = escapeHtml(movie.title || '');
        const safeOverview = escapeHtml(movie.overview ? movie.overview.substring(0, 200) + '...' : '');
        const backdropUrl = movie.backdrop_path ? 'https://image.tmdb.org/t/p/w1280' + movie.backdrop_path : '';
        const releaseDate = escapeHtml(movie.release_date || '');
        const rating = movie.vote_average ? ' · ⭐ ' + movie.vote_average.toFixed(1) : '';

        container.innerHTML = `
            <div class="nepali-banner fade-in">
                <img src="${backdropUrl}" alt="${safeTitle}" class="nepali-banner-img">
                <div class="nepali-banner-content">
                    <span class="nepali-banner-tag">Featured Nepali Film</span>
                    <h1 class="nepali-banner-title">${safeTitle}</h1>
                    <p class="nepali-banner-meta">${releaseDate}${rating}</p>
                    <p class="nepali-banner-desc">${safeOverview}</p>
                    <button class="nepali-banner-btn" data-item='${escapeHtml(JSON.stringify({ ...movie, media_type: 'movie' }))}'>
                        ▶ Watch Now
                    </button>
                </div>
            </div>
        `;
        const bannerBtn = container.querySelector('.nepali-banner-btn');
        if (bannerBtn) {
            bannerBtn.addEventListener('click', () => {
                try {
                    openStream(JSON.parse(bannerBtn.dataset.item), 'movie');
                } catch (e) {
                    console.error('Bad banner item data:', e);
                }
            });
        }
    } catch (e) {
        container.innerHTML = '<div class="nepali-banner-empty">Featured movie unavailable</div>';
    }
}

// --- Home Spotlight Hero (rotating trending backdrops) ---
let _spotTimer = null, _spotIdx = 0;
let _spotData = [];

async function loadHomeSpotlight() {
    const el = document.getElementById('homeHero');
    if (!el) return;
    try {
        if (!_spotData.length) {
            const res = await fetchWithTimeout(tmdbUrl('movie/popular'));
            const data = await res.json();
            _spotData = (data.results || []).filter(m => m.backdrop_path).slice(0, 5);
        }
        if (!_spotData.length || currentSection !== 'home') return;
        el.style.display = 'block';
        _spotIdx = 0;
        showSpotSlide(0);
        clearInterval(_spotTimer);
        _spotTimer = setInterval(() => {
            _spotIdx = (_spotIdx + 1) % _spotData.length;
            showSpotSlide(_spotIdx);
        }, 7000);
    } catch (e) {
        // Hero is decorative — fail silently
    }
}

function hideHomeSpotlight() {
    const el = document.getElementById('homeHero');
    if (el) el.style.display = 'none';
    if (_spotTimer) {
        clearInterval(_spotTimer);
        _spotTimer = null;
    }
}

function showSpotSlide(i) {
    const el = document.getElementById('homeHero');
    const m = _spotData[i];
    if (!el || !m) return;
    const title = escapeHtml(m.title || '');
    const rating = m.vote_average ? Number(m.vote_average).toFixed(1) : 'NR';
    const year = (m.release_date || '').slice(0, 4);
    const gnames = (m.genre_ids || [])
        .map(id => (genres.find(g => g.id === id) || {}).name)
        .filter(Boolean).slice(0, 3).join(' \u00b7 ');
    const rawDesc = (m.overview || '').substring(0, 180);
    const cut = rawDesc.lastIndexOf(' ');
    const clipped = cut > 60 ? rawDesc.slice(0, cut).trimEnd() : rawDesc.trimEnd();
    const desc = escapeHtml(clipped) + (m.overview && m.overview.length > 180 ? '...' : '');
    const bg = 'https://image.tmdb.org/t/p/w1280' + m.backdrop_path;
    const dots = _spotData.map((_, j) => '<span class="hero-dot ' + (j === i ? 'active' : '') + '" onclick="spotlightGo(' + j + ')"></span>').join('');
    el.innerHTML = `
        <div class="spotlight-slide" style="background-image:linear-gradient(0deg,rgba(7,10,24,0.98) 0%,rgba(7,10,24,0.4) 32%,rgba(7,10,24,0) 58%),linear-gradient(90deg,rgba(7,10,24,0.92) 0%,rgba(7,10,24,0.45) 50%,rgba(7,10,24,0.05) 100%),url('${bg}')">
            <div class="spotlight-content">
                <h1 class="spotlight-title">${title}</h1>
                <div class="spotlight-meta">
                    <span class="spotlight-score">\u2605 ${rating}/10</span>
                    ${year ? '<span class="pj-dotsep">\u00b7</span><span>' + year + '</span>' : ''}
                    ${gnames ? '<span class="pj-dotsep">\u00b7</span><span>' + escapeHtml(gnames) + '</span>' : ''}
                </div>
                <p class="spotlight-desc" id="spotDesc">${desc}</p>
                <div class="spotlight-actions">
                    <button class="pj-play" onclick="spotlightWatch(${i})"><i class="fas fa-play"></i> Play</button>
                    <button class="pj-round" onclick="spotlightAdd(${i})" title="Add to My List" aria-label="Add to My List"><i class="fas fa-plus"></i></button>
                    <button class="pj-round" onclick="spotlightInfo()" title="More info" aria-label="More info"><i class="fas fa-circle-info"></i></button>
                </div>
            </div>
            <div class="spotlight-dots">${dots}</div>
        </div>`;
}

function spotlightGo(i) {
    _spotIdx = i;
    showSpotSlide(i);
}

function spotlightWatch(i) {
    const m = _spotData[i];
    if (m) openStream({ ...m, media_type: 'movie' }, 'movie');
}

function spotlightAdd(i) {
    const m = _spotData[i];
    if (m) toggleFavorite(m.id, 'movie');
}

function spotlightInfo() {
    const d = document.getElementById('spotDesc');
    if (d) d.classList.toggle('open');
}

/* --------------------------------------------------------------------------
   cinejoy-style chrome: floating pill nav, bottom dock, browse pages,
   home poster rows and the Movies/Shows filter bar.
   -------------------------------------------------------------------------- */
const SECTION_LABELS = {
    home: 'Now Playing', movies: 'Movies', shows: 'TV Shows', mylist: 'My List',
    bollywood: 'Bollywood', south: 'South Hindi', nepali: 'Nepali', anime: 'Anime',
    korean: 'Korean', webseries: 'Web Series', docs: 'Documentaries', sports: 'Sports'
};

function updateSectionLabel(section) {
    const el = document.querySelector('.section-label .section-title');
    if (el && SECTION_LABELS[section]) el.textContent = SECTION_LABELS[section];
}

// Wire the pill nav, dock and "View All" buttons (all carry data-target)
function setupPillNav() {
    document.querySelectorAll('[data-target]').forEach(el => {
        el.addEventListener('click', (e) => {
            const target = el.dataset.target;
            if (!target) return;
            e.preventDefault();
            if (target === 'search') {
                const s = document.getElementById('search');
                if (s) {
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    s.focus();
                }
                return;
            }
            if (target === 'theme') {
                const t = document.getElementById('themeToggle');
                if (t) t.click();
                return;
            }
            switchSection(target);
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    });

    // Dock rides along with the hero, then tucks away once you scroll past it
    window.addEventListener('scroll', () => {
        document.body.classList.toggle('dock-hidden', window.scrollY > 420);
    }, { passive: true });
}

// Per-section visibility for hero rows, My List, filters and the grid chrome
// Re-entrancy guard: renderProviderRow/renderProw call applyPageChrome back,
// and on Movies/Shows that re-enters ensureFilterOptions -> loadProviderOptions
// -> renderProviderRow, which used to recurse until "Maximum call stack size
// exceeded". Nested calls with the same section are redundant anyway.
let _applyingPageChrome = false;
function applyPageChrome(section) {
    if (_applyingPageChrome) return;
    _applyingPageChrome = true;
    try {
        applyPageChromeBody(section);
    } finally {
        _applyingPageChrome = false;
    }
}

function applyPageChromeBody(section) {
    const isHome = section === 'home';
    const isBrowse = section === 'movies' || section === 'shows';
    const isMyList = section === 'mylist';

    document.body.classList.toggle('on-home', isHome);

    document.querySelectorAll('.pj-row').forEach(r => {
        r.style.display = (isHome && r.dataset.ready === '1') ? '' : 'none';
    });

    const cw = document.getElementById('watchHistorySection');
    const cwGrid = document.getElementById('watchHistoryGrid');
    if (cw) cw.style.display = (isHome && cwGrid && cwGrid.children.length) ? 'block' : 'none';

    const fav = document.getElementById('favoritesSection');
    const favGrid = document.getElementById('favoritesGrid');
    if (fav && favGrid) {
        if (isMyList) {
            fav.style.display = 'block';
            if (!favorites.length) {
                favGrid.innerHTML = '<div class="empty-state fade-in">'
                    + '<div style="font-size:2.5rem;margin-bottom:10px;">\u{1F516}</div>'
                    + '<p style="margin:0 0 6px;">Your list is empty</p>'
                    + '<small style="color:#888;">Open any title and tap + to save it here</small></div>';
            }
        } else {
            fav.style.display = 'none';
        }
    }

    const fb = document.getElementById('filterBar');
    if (fb) fb.style.display = isBrowse ? 'flex' : 'none';

    const showGrid = !isMyList;
    const label = document.querySelector('.section-label');
    const pag = document.querySelector('.pagination');
    const main = document.getElementById('main');
    if (label) label.style.display = showGrid ? 'flex' : 'none';
    if (pag) pag.style.display = showGrid ? 'flex' : 'none';
    if (main) main.style.display = showGrid ? '' : 'none';

    if (isBrowse) ensureFilterOptions();

    document.querySelectorAll('.pj-navlink, .pj-dock a').forEach(l => {
        l.classList.toggle('active', l.dataset.target === section);
    });
}

// Genre chips belong next to the grid they filter, not above the hero
function relocateGenreHub() {
    const hub = document.querySelector('.hub-section.primary');
    const label = document.querySelector('.section-label');
    if (!hub || !label) return;
    const gridWrap = label.closest('.container');
    if (!gridWrap || !gridWrap.parentNode) return;
    if (gridWrap.previousElementSibling === hub) return; // already in place
    gridWrap.parentNode.insertBefore(hub, gridWrap);
}

/* --- Movies / Shows browse filters -------------------------------------- */
let _providerList = null;

function ensureFilterOptions() {
    const g = document.getElementById('fGenre');
    if (g && g.options.length <= 1) {
        genres.forEach(gen => {
            const o = document.createElement('option');
            o.value = gen.id;
            o.textContent = gen.name;
            g.appendChild(o);
        });
    }
    const y = document.getElementById('fYear');
    if (y && y.options.length <= 1) {
        const now = new Date().getFullYear();
        for (let yy = now; yy >= now - 14; yy--) {
            const o = document.createElement('option');
            o.value = yy;
            o.textContent = yy;
            y.appendChild(o);
        }
    }
    const s = document.getElementById('fSort');
    if (s && s.options.length <= 1) {
        s.options[0].value = 'popularity.desc';
        [['rating', 'Top Rated'], ['new', 'Newest']].forEach(([v, l]) => {
            const o = document.createElement('option');
            o.value = v;
            o.textContent = l;
            s.appendChild(o);
        });
    }
    loadProviderOptions();
}

async function loadProviderOptions() {
    if (_providerList) {
        renderProviderOptions();
        renderProviderRow();
        return;
    }
    try {
        const res = await fetchWithTimeout(tmdbUrl('watch/providers/movie', { watch_region: 'IN', language: 'en' }));
        const data = await res.json();
        _providerList = (data.results || [])
            .map(p => ({
                id: p.provider_id,
                name: p.provider_name,
                logo: p.logo_path,
                rank: (p.display_priorities && p.display_priorities.IN != null) ? p.display_priorities.IN : 999
            }))
            .sort((a, b) => a.rank - b.rank);
        renderProviderOptions();
        renderProviderRow();
    } catch (e) {
        // Provider features are decorative — stay hidden on failure
    }
}

function renderProviderOptions() {
    const p = document.getElementById('fProvider');
    if (!p || p.options.length > 1 || !_providerList) return;
    _providerList.slice(0, 30).forEach(x => {
        const o = document.createElement('option');
        o.value = x.id;
        o.textContent = x.name;
        p.appendChild(o);
    });
}

function applyDiscoverFilters() {
    const isMovies = currentSection === 'movies';
    if (!isMovies && currentSection !== 'shows') return;
    const type = isMovies ? 'movie' : 'tv';
    const params = {};

    const sortVal = (document.getElementById('fSort') || {}).value || 'popularity.desc';
    if (sortVal === 'rating') {
        params.sort_by = 'vote_average.desc';
        params['vote_count.gte'] = 300;
    } else if (sortVal === 'new') {
        params.sort_by = isMovies ? 'primary_release_date.desc' : 'first_air_date.desc';
    } else {
        params.sort_by = 'popularity.desc';
    }

    const genre = (document.getElementById('fGenre') || {}).value;
    if (genre) params.with_genres = genre;
    const year = (document.getElementById('fYear') || {}).value;
    if (year) params[isMovies ? 'primary_release_year' : 'first_air_date_year'] = year;
    const prov = (document.getElementById('fProvider') || {}).value;
    if (prov) {
        params.with_watch_providers = prov;
        params.watch_region = 'IN';
    }

    LoadMovieOrTv(type, tmdbUrl('discover/' + type, params));
}

function wireFilters() {
    ['fGenre', 'fYear', 'fSort', 'fProvider'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('change', applyDiscoverFilters);
    });
    const reset = document.getElementById('fReset');
    if (reset) reset.addEventListener('click', () => {
        ['fGenre', 'fYear', 'fProvider'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        const s = document.getElementById('fSort');
        if (s) s.value = 'popularity.desc';
        applyDiscoverFilters();
    });
}

/* --- Home poster rows ---------------------------------------------------- */
let _rowsLoaded = false;

async function loadHomeRows() {
    if (_rowsLoaded) return;
    _rowsLoaded = true;
    fetchRow('trendMoviesTrack', 'trending/movie/day', 'movie', 'rowTrendMovies');
    fetchRow('trendTvTrack', 'trending/tv/day', 'tv', 'rowTrendTv');
    fetchRow('awardTrack', 'discover/movie', 'movie', 'rowAward', { sort_by: 'vote_average.desc', 'vote_count.gte': 400 });
    loadBecauseRow();
    loadProviderOptions();
}

async function fetchRow(trackId, endpoint, type, rowId, params = {}) {
    try {
        const res = await fetchWithTimeout(tmdbUrl(endpoint, params));
        const data = await res.json();
        const items = (data.results || []).filter(m => m.poster_path).slice(0, 12);
        renderProw(trackId, items, type, rowId);
    } catch (e) {
        const row = document.getElementById(rowId);
        if (row) row.style.display = 'none';
    }
}

function renderProw(trackId, items, type, rowId) {
    const track = document.getElementById(trackId);
    const row = document.getElementById(rowId);
    if (!track) return;
    if (!items.length) {
        if (row) row.style.display = 'none';
        return;
    }
    track.innerHTML = items.map((m, i) => {
        const title = escapeHtml(m.title || m.name || '');
        const year = (m.release_date || m.first_air_date || '').slice(0, 4);
        const rating = m.vote_average ? Number(m.vote_average).toFixed(1) : 'NR';
        return '<div class="pcard" tabindex="0" role="button" aria-label="' + title + '">'
            + '<div class="pcard-poster"><img src="https://image.tmdb.org/t/p/w342' + m.poster_path + '" alt="' + title + '" loading="lazy"></div>'
            + '<div class="pcard-title">' + title + '</div>'
            + '<div class="pcard-meta"><span class="pcard-star">\u2605 ' + rating + '</span>'
            + (year ? '<span>' + year + '</span>' : '') + '</div></div>';
    }).join('');
    track.querySelectorAll('.pcard').forEach((el, i) => {
        const open = () => openStream({ ...items[i], media_type: type }, type);
        el.addEventListener('click', open);
        el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                open();
            }
        });
    });
    if (row) {
        row.dataset.ready = '1';
    }
    // Re-apply chrome: a fetch may have finished after the user navigated away
    applyPageChrome(currentSection);
}

async function loadBecauseRow() {
    const row = document.getElementById('rowBecause');
    if (!row) return;
    const hist = (watchHistory || []).find(h => h.type === 'movie' || h.type === 'tv');
    if (!hist) return;
    try {
        const res = await fetchWithTimeout(tmdbUrl(hist.type + '/' + hist.id + '/recommendations'));
        const data = await res.json();
        const items = (data.results || []).filter(m => m.poster_path).slice(0, 12);
        if (!items.length) return;
        const t = document.getElementById('becauseTitle');
        if (t) t.textContent = 'Because you watched ' + (hist.title || '');
        renderProw('becauseTrack', items, hist.type, 'rowBecause');
    } catch (e) {
        // Row stays hidden
    }
}

function renderProviderRow() {
    const track = document.getElementById('providerTrack');
    const row = document.getElementById('rowProviders');
    if (!track || !row || !_providerList) return;
    const top = _providerList.filter(p => p.logo).slice(0, 12);
    if (!top.length) {
        row.style.display = 'none';
        return;
    }
    track.innerHTML = top.map(p =>
        '<button type="button" class="pj-provider" data-provider="' + p.id + '" title="' + escapeHtml(p.name) + '">'
        + '<img src="https://image.tmdb.org/t/p/w92' + p.logo + '" alt="' + escapeHtml(p.name) + '" loading="lazy">'
        + '<span>' + escapeHtml(p.name) + '</span></button>'
    ).join('');
    track.querySelectorAll('.pj-provider').forEach(btn => {
        btn.addEventListener('click', () => {
            const pid = btn.dataset.provider;
            switchSection('movies');
            const sel = document.getElementById('fProvider');
            if (sel) {
                ensureFilterOptions();
                sel.value = pid;
            }
            applyDiscoverFilters();
        });
    });
    row.dataset.ready = '1';
    applyPageChrome(currentSection);
}

// Theme toggle functionality
const themeSystemMedia = window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: light)')
    : null;

function resolvePreferredTheme() {
    try {
        const saved = localStorage.getItem('pkview_theme');
        if (saved === 'light' || saved === 'dark') return saved;
    } catch (e) {
        // Storage blocked (private mode etc.) - fall through to system preference.
    }
    return themeSystemMedia && themeSystemMedia.matches ? 'light' : 'dark';
}

function applyTheme(theme) {
    document.body.classList.toggle('light-theme', theme === 'light');
    document.documentElement.style.colorScheme = theme === 'light' ? 'light' : 'dark';
}

// Saved choice wins; otherwise track the OS preference (including live changes
// until the user picks a theme explicitly).
function loadThemePreference() {
    applyTheme(resolvePreferredTheme());

    if (!themeSystemMedia) return;
    const onSystemChange = (e) => {
        let saved = null;
        try {
            saved = localStorage.getItem('pkview_theme');
        } catch (err) {
            // treated as no explicit choice
        }
        if (saved !== 'light' && saved !== 'dark') {
            applyTheme(e.matches ? 'light' : 'dark');
        }
    };
    if (themeSystemMedia.addEventListener) {
        themeSystemMedia.addEventListener('change', onSystemChange);
    } else if (themeSystemMedia.addListener) {
        themeSystemMedia.addListener(onSystemChange); // older Safari
    }
}

function setupHeaderControls() {
    const themeToggle = document.getElementById('themeToggle');
    if (themeToggle) {
        themeToggle.addEventListener('click', () => {
            const next = document.body.classList.contains('light-theme') ? 'dark' : 'light';
            applyTheme(next);
            try {
                localStorage.setItem('pkview_theme', next);
            } catch (e) {
                // Storage blocked - theme still applies for this visit.
            }
        });
    }
}

// Side menu: fixed sidebar on desktop, slide-in drawer on small screens
function setupSideMenu() {
    const sideMenu = document.getElementById('sideMenu');
    const toggle = document.getElementById('menuToggle');
    if (!sideMenu || !toggle) return;

    const closeBtn = document.getElementById('sideClose');
    const backdrop = document.getElementById('sideBackdrop');
    const isOpen = () => document.body.classList.contains('menu-open');

    const setOpen = (open) => {
        document.body.classList.toggle('menu-open', open);
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    };

    toggle.addEventListener('click', () => setOpen(!isOpen()));
    if (closeBtn) closeBtn.addEventListener('click', () => setOpen(false));
    if (backdrop) backdrop.addEventListener('click', () => setOpen(false));

    // Picking anything in the menu on the drawer layout closes it again
    sideMenu.addEventListener('click', (e) => {
        const link = e.target.closest('.nav-link, .side-github, .side-brand');
        if (!link || !isOpen()) return;
        setOpen(false);
        if (link.classList.contains('nav-link')) {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && isOpen()) setOpen(false);
    });

    // Leaving the drawer layout (resize / rotate) resets the open state
    const drawerLayout = window.matchMedia('(max-width: 1024px)');
    const onLayoutChange = (e) => {
        if (!e.matches) setOpen(false);
    };
    if (drawerLayout.addEventListener) {
        drawerLayout.addEventListener('change', onLayoutChange);
    } else if (drawerLayout.addListener) {
        drawerLayout.addListener(onLayoutChange);
    }
}

// Watch History functionality
async function addToHistory(item) {
    // Use the item's real media type (anime/movie/tv) — not the movie/TV page switch
    const mediaType = item.media_type || (localStorage.getItem('page') === 'movie' ? 'movie' : 'tv');
    const historyItem = {
        id: item.id,
        title: item.title || item.name,
        // Anime items come from AniList and carry coverImage instead of poster_path
        poster: item.poster_path || item.poster || (mediaType === 'anime' ? (item.coverImage?.extraLarge || item.coverImage?.large) : '') || '',
        type: mediaType,
        timestamp: Date.now()
    };

    // Remove existing entry if present
    watchHistory = watchHistory.filter(h => h.id !== item.id || h.type !== mediaType);
    watchHistory.unshift(historyItem);
    watchHistory = watchHistory.slice(0, 10); // Keep last 10
    localStorage.setItem('pkview_history', JSON.stringify(watchHistory));
}

function historyItemPoster(item) {
    return item.poster_path || item.poster || '';
}

// Older history entries (especially anime) were saved without a poster —
// backfill the visible ones once from their provider so the rail shows art.
let _historyBackfilled = false;
async function backfillHistoryPosters(entries) {
    if (_historyBackfilled) return;
    const missing = entries.filter(e => e && e.id != null && !historyItemPoster(e));
    if (!missing.length) return;
    _historyBackfilled = true;
    let changed = false;
    await Promise.all(missing.map(async entry => {
        try {
            let poster = '';
            if (entry.type === 'anime') {
                const media = await fetchAniListMediaById(entry.id);
                poster = media?.coverImage?.extraLarge || media?.coverImage?.large || '';
            } else if (entry.type === 'movie' || entry.type === 'tv') {
                const res = await fetchWithTimeout(`${TMDB_BASE}/${entry.type}/${entry.id}?api_key=${TMDB_API_KEY}`);
                if (res.ok) poster = (await res.json()).poster_path || '';
            }
            if (poster) {
                entry.poster = poster;
                changed = true;
            }
        } catch (e) { /* leave the placeholder for this entry */ }
    }));
    if (changed) {
        localStorage.setItem('pkview_history', JSON.stringify(watchHistory));
        loadWatchHistory();
    }
}

function loadWatchHistory() {
    const section = document.getElementById('watchHistorySection');
    const grid = document.getElementById('watchHistoryGrid');
    if (!section || !grid) return;

    if (!watchHistory.length) {
        section.style.display = 'none';
        return;
    }

    section.style.display = 'block';
    grid.innerHTML = '';
    backfillHistoryPosters(watchHistory);

    watchHistory.slice(0, 6).forEach((item, index) => {
        const div = document.createElement('div');
        div.classList.add('movie', 'fade-in-up');
        if (index < 6) div.classList.add('stagger-' + (index + 1));
        div.dataset.item = JSON.stringify({...item, media_type: item.type});
        const safeTitle = escapeHtml(item.title || '');
        // AniList covers are absolute URLs; TMDB posters are relative paths
        const poster = historyItemPoster(item);
        const posterSrc = !poster ? 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQfpnrrw7q4mQEeICRY-v-Nx_hfzEwDLrUtog&usqp=CAU'
            : /^https?:\/\//.test(poster) ? poster
            : IMG_url + poster;
        div.innerHTML = `
            <img src="${posterSrc}" alt="${safeTitle}" loading="lazy">
            <div class="movie-info"><h3>${safeTitle}</h3></div>
        `;
        div.addEventListener('click', () => {
            const data = JSON.parse(div.dataset.item);
            if (data.media_type === 'anime') {
                openAnimeStream({ ...data, anilist_id: data.id });
            } else {
                openStream(data);
            }
        });
        grid.appendChild(div);
    });
}

// Favorites functionality
function toggleFavorite(id, type) {
    const item = { id, type };
    const existingIndex = favorites.findIndex(f => f.id === id && f.type === type);

    if (existingIndex >= 0) {
        favorites.splice(existingIndex, 1);
    } else {
        favorites.push(item);
    }

    // Keep favorites usable for this session if browser storage is blocked or full.
    try {
        localStorage.setItem('pkview_favorites', JSON.stringify(favorites));
    } catch (error) {
        console.warn('Could not persist favorites in browser storage:', error);
    }
    updateFavoriteButtons();
}

function updateFavoriteButtons() {
    document.querySelectorAll('.favorite-btn').forEach(btn => {
        const id = parseInt(btn.dataset.id);
        const type = btn.dataset.type;
        const isFavorited = favorites.some(f => f.id === id && f.type === type);
        btn.innerHTML = isFavorited
            ? '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 21.35l-1.45-1.34C5.41 15.74 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.41 7.24-8.55 14.21L12 21.35z"/></svg>'
            : '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a4.97 4.97 0 0 0-7.14 0L12 6.01 9.3 3.3a4.97 4.97 0 0 0-7.14 0C.29 6.45 0 8.9 0 11.35c0 3.63 3.28 6.32 8.17 10.87L12 22.3l3.83-3.41c4.89-4.55 8.14-7.24 8.14-10.87 0-2.45-.29-4.9-1.93-6.54z"></path></svg>';
        btn.style.color = isFavorited ? '#ff1361' : '#aaa';
    });
}

function loadFavorites() {
    const section = document.getElementById('favoritesSection');
    const grid = document.getElementById('favoritesGrid');
    const clearBtn = document.getElementById('clearFavorites');
    if (!section || !grid) return;

    if (!favorites.length) {
        section.style.display = 'none';
        return;
    }

    section.style.display = 'block';
    if (clearBtn) clearBtn.style.display = 'inline-block';
    grid.innerHTML = '';

    favorites.forEach(item => {
        // Anime favorites live on AniList — TMDB ids don't match
        if (item.type === 'anime') {
            fetchAniListMediaById(item.id)
                .then(a => {
                    if (!a) return;
                    const div = document.createElement('div');
                    div.classList.add('movie', 'fade-in-up');
                    const title = a.title?.english || a.title?.romaji || a.title?.native || 'Untitled';
                    const cover = a.coverImage?.large || a.coverImage?.medium || '';
                    div.dataset.item = JSON.stringify({
                        id: a.id, anilist_id: a.id, title, poster_path: cover,
                        episodes: a.episodes, media_type: 'anime'
                    });
                    const displayName = escapeHtml(title);
                    div.innerHTML = `
                        <img src="${cover}" alt="${displayName}" loading="lazy">
                        <div class="movie-info"><h3>${displayName}</h3></div>
                    `;
                    div.addEventListener('click', () => openAnimeStream(JSON.parse(div.dataset.item)));
                    grid.appendChild(div);
                    updateFavoriteButtons();
                })
                .catch(err => console.error('Error loading anime favorite:', err));
            return;
        }

        const whichPage = item.type === 'movie' ? 'movie' : 'tv';
        const endpoint = whichPage === 'movie' ? 'movie/' + item.id : 'tv/' + item.id;
        const url = tmdbUrl(endpoint);

        fetch(url)
            .then(res => res.json())
            .then((data, idx) => {
                const div = document.createElement('div');
                div.classList.add('movie', 'fade-in-up');
                div.dataset.item = JSON.stringify({...data, media_type: item.type});
                const displayName = escapeHtml(data.title || data.name || '');
                const posterSrc = data.poster_path ? IMG_url + data.poster_path : 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQfpnrrw7q4mQEeICRY-v-Nx_hfzEwDLrUtog&usqp=CAU';
                div.innerHTML = `
                    <img src="${posterSrc}" alt="${displayName}">
                    <div class="movie-info"><h3>${displayName}</h3></div>
                `;
                div.addEventListener('click', () => {
                    const streamData = JSON.parse(div.dataset.item);
                    openStream(streamData);
                });
                grid.appendChild(div);
                updateFavoriteButtons();
            })
            .catch(err => console.error('Error loading favorite:', err));
    });
}

// Open streaming modal
function openStream(item, mediaType) {
    // On a watch page a click means "play here": route it to the page's own
    // player instead of popping the overlay. Falls through (modal stays as the
    // fallback) when the item carries no usable id to build a watch key from.
    if (!document.body.classList.contains('watch-route')) {
        if (navigateToWatch(item, mediaType)) return;
    }
    addToHistory(item);

    currentStreamItem = item;
    if (mediaType) currentStreamItem.media_type = mediaType;
    // Open on the server the user last played (EmbedMaster by default; VixSrc
    // honours the language selector for audio when saved). Never recall an
    // external server — it would pop a window instead of embedding.
    currentServerIndex = recallServer(STREAMING_SERVERS.length, LAST_SERVER_KEY,
        (i) => STREAMING_SERVERS[i] && !STREAMING_SERVERS[i].external);
    const modal = document.getElementById('streamModal');
    const title = document.getElementById('streamTitle');
    const langSelect = document.getElementById('languageSelect');
    title.textContent = item.title || item.name;
    modal.classList.add('active');
    lastModalTrigger = document.activeElement;
    const closeBtn = modal.querySelector('.close-stream');
    // Hidden on the watch route — never park focus on a display:none button.
    if (closeBtn && closeBtn.getClientRects().length) closeBtn.focus();
    document.body.style.overflow = 'hidden';
    initServerStripCues();

    // Prefer Hindi dubbed audio by default
    langSelect.value = 'hi';

    // The movie/TV language selector is meaningless for anime, which uses the
    // audio selector below — put it back for regular titles.
    langSelect.style.display = '';

    // Handle TV show season/episode selection
    if (item.media_type === 'tv') {
        const seasonContainer = document.getElementById('seasonSelectContainer');
        // openAnimeStream relabels these for anime — restore them here
        const seasonLabel = seasonContainer.querySelector('label[for="seasonSelect"]');
        const episodeLabel = seasonContainer.querySelector('label[for="episodeSelect"]');
        if (seasonLabel) seasonLabel.textContent = 'Season:';
        if (episodeLabel) episodeLabel.textContent = 'Episode:';
        seasonContainer.style.display = 'flex';
        loadSeasonEpisode(item.id);
    } else {
        document.getElementById('seasonSelectContainer').style.display = 'none';
    }

    const pin = pinnedStreamFor(currentStreamItem);
    renderPinnedServerTab(pin);
    if (pin) {
        loadPinnedStream(pin);
    } else {
        loadServer(currentServerIndex);
    }
    loadTrailer(item);
}

// Load seasons and episodes for TV shows
async function loadSeasonEpisode(tvId) {
    try {
        const detailsUrl = tmdbUrl('tv/' + tvId);
        const res = await fetchWithTimeout(detailsUrl);
        const details = await res.json();

        currentTvSeasons = details.seasons || [];
        const seasonSelect = document.getElementById('seasonSelect');
        const episodeSelect = document.getElementById('episodeSelect');

        seasonSelect.innerHTML = '';
        if (currentTvSeasons.length > 0) {
            currentTvSeasons.forEach((season, idx) => {
                if (season.season_number > 0) { // Skip season 0
                    const option = document.createElement('option');
                    option.value = season.season_number;
                    option.textContent = `Season ${season.season_number} (${season.episode_count} episodes)`;
                    seasonSelect.appendChild(option);
                }
            });

            currentSeason = currentTvSeasons.find(s => s.season_number > 0)?.season_number || 1;
            await loadEpisodes(tvId, currentSeason);
        }
    } catch (error) {
        console.error('Error loading seasons:', error);
        const seasonSelect = document.getElementById('seasonSelect');
        if (seasonSelect) {
            seasonSelect.innerHTML = '<option value="">Failed to load seasons</option>';
        }
    }
}

async function loadEpisodes(tvId, seasonNum) {
    try {
        const seasonUrl = tmdbUrl('tv/' + tvId + '/season/' + seasonNum);
        const res = await fetchWithTimeout(seasonUrl);
        const data = await res.json();

        const episodeSelect = document.getElementById('episodeSelect');
        episodeSelect.innerHTML = '';

        data.episodes?.forEach(ep => {
            const option = document.createElement('option');
            option.value = ep.episode_number;
            option.textContent = `S${seasonNum}E${ep.episode_number} - ${ep.name || ''}`;
            episodeSelect.appendChild(option);
        });

        currentSeason = seasonNum;
        currentEpisode = data.episodes?.[0]?.episode_number || 1;
        loadServer(currentServerIndex);
    } catch (error) {
        console.error('Error loading episodes:', error);
        const episodeSelect = document.getElementById('episodeSelect');
        if (episodeSelect) {
            episodeSelect.innerHTML = '<option value="">Failed to load episodes</option>';
        }
    }
}

// Keep the selected server pill on screen. The strip scrolls horizontally and
// with 13 servers the active one can sit entirely outside the visible area, so
// the modal shows no indication of which server is playing.
function keepActiveTabVisible(activeTab) {
    if (!activeTab) return;
    const strip = activeTab.parentElement;
    if (!strip || strip.scrollWidth <= strip.clientWidth) return;
    // Next frame: the modal's entry animation rescales it, so a rect measured
    // in the same tick as the class change is a few pixels off.
    requestAnimationFrame(() => {
        // Center the pill by scrolling the strip itself — never the page.
        // scrollIntoView() would also scroll vertically, which fights the
        // watch route's scroll-to-top and leaves the new title mid-page.
        const stripRect = strip.getBoundingClientRect();
        const tabRect = activeTab.getBoundingClientRect();
        const offset = (tabRect.left + tabRect.width / 2)
            - (stripRect.left + stripRect.clientWidth / 2);
        if (offset) strip.scrollLeft += offset;
        updateStripScrollCue(strip);
    });
}

// The strip hides roughly half its pills on a laptop and its scrollbar is
// deliberately invisible, so the servers past the right edge look like they do
// not exist. Fade whichever edge still has pills behind it, and let a plain
// vertical wheel scroll the strip sideways instead of requiring shift+wheel.
function updateStripScrollCue(strip) {
    if (!strip) return;
    const max = strip.scrollWidth - strip.clientWidth;
    strip.classList.toggle('can-scroll-left', strip.scrollLeft > 4);
    strip.classList.toggle('can-scroll-right', max > 4 && strip.scrollLeft < max - 4);
}

function initServerStripCues() {
    document.querySelectorAll('.server-tabs').forEach(strip => {
        updateStripScrollCue(strip);
        if (strip.dataset.cuesBound) return;
        strip.dataset.cuesBound = '1';
        strip.addEventListener('scroll', () => updateStripScrollCue(strip), { passive: true });
        strip.addEventListener('wheel', (e) => {
            // Only hijack the wheel when the strip actually overflows and the
            // gesture is vertical — trackpad horizontal panning stays native.
            if (strip.scrollWidth <= strip.clientWidth) return;
            if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
            // At either end the strip cannot move, so let the modal itself scroll
            // instead of swallowing the gesture.
            const max = strip.scrollWidth - strip.clientWidth;
            if ((e.deltaY < 0 && strip.scrollLeft <= 0) || (e.deltaY > 0 && strip.scrollLeft >= max - 1)) return;
            e.preventDefault();
            strip.scrollLeft += e.deltaY;
            updateStripScrollCue(strip);
        }, { passive: false });
    });
}

// Per-title overrides for providers that only serve individual uploaded files.
// PlayDrive (playdrive.vip) is an embed-only host: its player is keyed by an
// upload slug (/e/{slug}), and every title-shaped route answers 404 — /movie/603,
// /tv/1399/1/1, /e/603, /e/tt0133093, /embed/movie/603 (checked 2026-11-07).
// So it cannot build a URL from a TMDB id; it is pinned to the one title it has,
// and it opens as the first server for that title only. The page sends
// `frame-ancestors *` with no X-Frame-Options, so it embeds fine.
const PINNED_STREAMS = {
    // 1368337 = The Odyssey (2026), the upload titled
    // "The Odyssey (2026) · Hindi, Tamil, Telugu, English — HDHub4u".
    'movie:1368337': {
        name: 'PlayDrive',
        url: 'https://playdrive.vip/e/AQIDM6IAAsNimQ',
        note: 'carries Hindi, Tamil, Telugu and English audio — pick the track in its player'
    },
    // 152677 = The Detective Is Already Dead Season 2 (AniList, Fall 2026).
    // send.now's page sends X-Frame-Options: SAMEORIGIN (checked 2026-12-23),
    // so it cannot be embedded — but the page exposes a direct file URL that
    // serves with Accept-Ranges + Access-Control-Allow-Origin: * and plays in
    // a plain <video>. `native: true` selects that path. The upload is a single
    // episode file, so `episode` gates the tab to S02E05 only.
    'anime:152677': {
        name: 'Send.now',
        url: 'https://d0626.usercdn.com/d/7zyq7zvv6cosj4l4xnwfxdnvqek4p3en2junq5owvo62dh6235a5hkrkvfcdxpw32wddsoz5/video.mkv',
        native: true,
        episode: 5,
        externalPage: 'https://send.now/ltf3spp6z25i',
        note: 'uploaded file: S02E05 · Hindi, English & Japanese audio · 1080p HEVC'
    }
};

function pinnedStreamFor(item) {
    if (!item || item.id == null) return null;
    return PINNED_STREAMS[item.media_type + ':' + item.id] || null;
}

// Anime pins are episode-scoped: an uploaded file covers one episode, so the
// tab only surfaces when the selector is on the episode it was uploaded for.
function animePinnedStreamFor(item, episode) {
    if (!item || item.media_type !== 'anime') return null;
    const pin = pinnedStreamFor(item);
    if (!pin) return null;
    if (pin.episode != null && Number(episode) !== Number(pin.episode)) return null;
    return pin;
}

// The pinned pill is not a .server-tab on purpose: every existing loop reads a
// .server-tab as an index into STREAMING_SERVERS, and a pinned entry has none.
function ensurePinnedTab(strip, tabId, onClick) {
    if (!strip) return null;
    let tab = document.getElementById(tabId);
    if (!tab) {
        tab = document.createElement('button');
        tab.id = tabId;
        tab.type = 'button';
        tab.className = 'server-tab-pin';
        tab.addEventListener('click', onClick);
        strip.prepend(tab);
    }
    return tab;
}

function renderPinnedServerTab(pin) {
    const strip = document.querySelector('.server-tabs:not(.anime-server-tabs)');
    if (!strip) return;
    if (!pin) {
        const old = document.getElementById('pinnedServerTab');
        if (old) old.remove();
        updateStripScrollCue(strip);
        return;
    }
    const tab = ensurePinnedTab(strip, 'pinnedServerTab', () => {
        const current = pinnedStreamFor(currentStreamItem);
        if (current) loadPinnedStream(current);
    });
    tab.textContent = pin.name;
    tab.title = pin.name + ': ' + pin.note;
    updateStripScrollCue(strip);
}

// Anime counterpart: the anime strip is a separate element, and its pin is
// re-resolved against the episode on every click (the selector can move).
function renderAnimePinnedServerTab(pin) {
    const strip = document.getElementById('animeServerTabs');
    if (!strip) return;
    if (!pin) {
        const old = document.getElementById('pinnedAnimeServerTab');
        if (old) old.remove();
        updateStripScrollCue(strip);
        return;
    }
    const tab = ensurePinnedTab(strip, 'pinnedAnimeServerTab', () => {
        const current = animePinnedStreamFor(currentStreamItem, currentAnimeEpisode);
        if (current) loadPinnedStream(current);
    });
    tab.textContent = pin.name;
    tab.title = pin.name + ': ' + pin.note;
    updateStripScrollCue(strip);
}

function setPinnedTabActive(on) {
    ['pinnedServerTab', 'pinnedAnimeServerTab'].forEach(id => {
        const tab = document.getElementById(id);
        if (tab) tab.classList.toggle('active', !!on);
    });
}

function loadPinnedStream(pin) {
    const frame = document.getElementById('streamFrame');
    const errorMsg = document.getElementById('serverError');
    if (!frame || !pin) return;
    beginPlayerLoad(); // cancel in-flight server probes for the older player
    if (pin.native) { loadNativePinnedStream(pin); return; }
    hideNativePlayer();
    frame.src = pin.url;
    frame.style.display = 'block';
    errorMsg.style.display = 'none';
    // Only the pinned pill may look selected: a leftover highlight on a real
    // server pill would claim two players are active at once.
    document.querySelectorAll('.server-tab, .anime-server-tab').forEach(tab => tab.classList.remove('active'));
    setPinnedTabActive(true);
    const hint = document.getElementById('playerHint');
    if (hint) {
        hint.style.display = 'flex';
        hint.className = 'player-hint supports-audio';
        hint.innerHTML = '<i class="fas fa-volume-high"></i><span><strong>' + pin.name +
            '</strong> — ' + pin.note + '.</span>';
    }
    renderDownloadSources(currentStreamItem.media_type === 'anime' ? 'anime' : (currentStreamItem.media_type === 'tv' ? 'tv' : 'movie'));
    keepActiveTabVisible(document.getElementById('pinnedServerTab'));
}

// A pinned upload can be a raw file (native: true) rather than an embeddable
// page: hosts like send.now send X-Frame-Options: SAMEORIGIN, so their page
// cannot be iframed, but their direct file URL plays in our own <video>.
function loadNativePinnedStream(pin) {
    const frame = document.getElementById('streamFrame');
    const errorMsg = document.getElementById('serverError');
    const video = document.getElementById('nativePlayer');
    if (!video || !pin) return;
    if (frame) { frame.src = ''; frame.style.display = 'none'; }
    if (errorMsg) errorMsg.style.display = 'none';
    video.style.display = 'block';
    video.onerror = () => showNativePlayerFallback(pin);
    video.src = pin.url;
    video.load();
    const autoplay = video.play();
    if (autoplay && typeof autoplay.catch === 'function') autoplay.catch(() => {});
    document.querySelectorAll('.server-tab, .anime-server-tab').forEach(tab => tab.classList.remove('active'));
    setPinnedTabActive(true);
    const hint = document.getElementById('playerHint');
    if (hint) {
        hint.style.display = 'flex';
        hint.className = 'player-hint supports-audio';
        hint.innerHTML = '<i class="fas fa-volume-high"></i><span><strong>' + pin.name +
            '</strong> — ' + pin.note + '.</span>';
    }
    const kind = currentStreamItem?.media_type === 'anime' ? 'anime' : (currentStreamItem?.media_type === 'tv' ? 'tv' : 'movie');
    renderDownloadSources(kind);
    keepActiveTabVisible(document.getElementById('pinnedAnimeServerTab') || document.getElementById('pinnedServerTab'));
}

// The upload is HEVC (H.265) in MKV, which not every machine can decode —
// surface a fallback that still reaches the source instead of a dead player.
function showNativePlayerFallback(pin) {
    const video = document.getElementById('nativePlayer');
    const errorMsg = document.getElementById('serverError');
    if (!video || video.style.display === 'none') return; // user already moved on
    video.style.display = 'none';
    video.removeAttribute('src');
    if (!errorMsg) return;
    errorMsg.style.display = 'flex';
    const p = errorMsg.querySelector('p');
    if (p && pin.externalPage) {
        p.innerHTML = '⚠️ This upload is an HEVC (H.265) file your browser cannot decode. ' +
            '<a href="' + pin.externalPage + '" target="_blank" rel="noopener" ' +
            'style="color:#ff9000;font-weight:700;text-decoration:underline;">Open it on send.now</a> ' +
            'or pick another server.';
    }
}

// Stop the native player (and its download) whenever any iframe server takes
// over — two active players would fight over the same modal.
function hideNativePlayer() {
    const video = document.getElementById('nativePlayer');
    if (!video) return;
    if (video.getAttribute('src')) {
        video.pause();
        video.removeAttribute('src');
        video.load();
    }
    video.style.display = 'none';
}

// Load streaming server
function loadServer(index, opts = {}) {
    setPinnedTabActive(false);
    const prevIndex = currentServerIndex;
    currentServerIndex = index;
    const frame = document.getElementById('streamFrame');
    const errorMsg = document.getElementById('serverError');
    if (!currentStreamItem) return;

    const server = STREAMING_SERVERS[index];
    if (!server) return;

    const langSelect = document.getElementById('languageSelect');
    const preferredLang = (langSelect && langSelect.value) || 'hi';

    // Sites like cinejoy.pk send X-Frame-Options: DENY — open them in a new
    // tab and keep the current embed playing underneath.
    if (server.external) {
        window.open(buildStreamUrl(server, currentStreamItem, preferredLang), '_blank', 'noopener');
        renderExternalServerHint(server, STREAMING_SERVERS[prevIndex]);
        currentServerIndex = prevIndex;
        document.querySelectorAll('.server-tab').forEach((tab, i) => {
            tab.classList.toggle('active', tabServerIndex(tab, i) === prevIndex);
        });
        keepActiveTabVisible(document.querySelector('.server-tab.active'));
        return;
    }

    const seq = beginPlayerLoad();
    hideNativePlayer();
    frame.src = buildStreamUrl(server, currentStreamItem, preferredLang);
    renderPlayerHint(server, preferredLang);
    renderDownloadSources(currentStreamItem.media_type === 'anime' ? 'anime' : (currentStreamItem.media_type === 'tv' ? 'tv' : 'movie'));
    errorMsg.style.display = 'none';
    frame.style.display = 'block';

    // Health-check the host in the background: a blocked/dead embed still
    // fires iframe `load`, so this is the only reliable detection. If the
    // host is unreachable, transparently move to the first live server —
    // and if none respond, surface the error panel with a retry.
    probeServerHealth(frame.src).then(alive => {
        if (!playerLoadIsCurrent(seq)) return; // a newer player took over
        if (alive) {
            markDeadServerTabs('.server-tab', STREAMING_SERVERS);
            return;
        }
        const tab = document.querySelector('.server-tab[data-server="' + index + '"]');
        if (tab) { tab.classList.add('server-dead'); tab.title = 'Server unreachable right now'; }
        // An explicit click on a dead server stays put — the user insisted.
        if (opts.force || currentServerIndex !== index) return;
        firstLiveServerIndex(STREAMING_SERVERS, index).then(fallback => {
            if (!playerLoadIsCurrent(seq) || currentServerIndex !== index) return;
            if (fallback >= 0) {
                loadServer(fallback);
            } else {
                frame.style.display = 'none';
                errorMsg.style.display = 'flex';
                const p = errorMsg.querySelector('p');
                if (p) {
                    p.textContent = '⚠️ Streaming servers are unreachable right now. Check your connection or try again later.';
                    p.insertAdjacentHTML('beforeend', ' <button type="button" class="server-retry">Retry</button>');
                    p.querySelector('.server-retry').addEventListener('click', () => {
                        _hostHealth.clear();
                        loadServer(index);
                    });
                }
            }
        });
    });

    // Update active tab
    document.querySelectorAll('.server-tab').forEach((tab, i) => {
        tab.classList.toggle('active', tabServerIndex(tab, i) === index);
    });
    keepActiveTabVisible(document.querySelector('.server-tab.active'));
}

// Open a player page in a new tab. VidSrc.su is the verified-live player
// right now (the old Videasy and VidFast hosts for this button both died).
function openDownload() {
    if (!currentStreamItem) return;
    const id = currentStreamItem.id;
    let url;
    if (currentStreamItem.media_type === 'tv') {
        url = `https://vidsrc.su/embed/tv/${id}/${currentSeason}/${currentEpisode}`;
    } else {
        url = `https://vidsrc.su/embed/movie/${id}`;
    }
    window.open(url, '_blank', 'noopener');
}

// Load trailer
async function loadTrailer(item) {
    const trailerBtn = document.getElementById('trailerBtn');
    // Anime items are keyed by AniList id, not TMDB — movie/{id}/videos would
    // 404 or return some unrelated film's trailer. No anime trailer source is
    // wired, so hide the button (it may still be showing a previous title).
    if (item.media_type === 'anime') {
        if (trailerBtn) trailerBtn.style.display = 'none';
        return;
    }
    const whichPage = item.media_type === 'tv' ? 'tv' : 'movie';
    const endpoint = whichPage === 'movie' ? 'movie/' + item.id + '/videos' : 'tv/' + item.id + '/videos';
    const url = tmdbUrl(endpoint);

    try {
        const res = await fetchWithTimeout(url);
        const data = await res.json();
        const trailerBtn = document.getElementById('trailerBtn');

        if (data.results && data.results.length > 0) {
            const trailer = data.results.find(v => v.site === 'YouTube' && v.type === 'Trailer') || data.results[0];
            if (trailer && trailer.key) {
                trailerBtn.onclick = () => toggleTrailer(trailer.key);
                trailerBtn.style.display = 'inline-block';
            } else {
                trailerBtn.style.display = 'none';
            }
        } else {
            trailerBtn.style.display = 'none';
        }
    } catch (e) {
        document.getElementById('trailerBtn').style.display = 'none';
    }
}

// Toggle trailer visibility
function toggleTrailer(key) {
    const player = document.getElementById('trailerPlayer');
    const frame = document.getElementById('trailerFrame');
    const btn = document.getElementById('trailerBtn');

    if (player.style.display === 'none') {
        frame.src = `https://www.youtube.com/embed/${key}?autoplay=1`;
        player.style.display = 'block';
        btn.textContent = 'Hide Trailer';
    } else {
        frame.src = '';
        player.style.display = 'none';
        btn.textContent = 'Watch Trailer';
    }
}

// Close streaming modal
// Element focused before the stream modal opened; focus returns here on close.
let lastModalTrigger = null;

function closeStream() {
    // On the watch page "close" means "leave this title" — hand it to the
    // router. closeWatchPage() drops the route class before it calls back in
    // here, so this branch can never loop.
    if (document.body.classList.contains('watch-route')) {
        leaveWatchRoute();
        return;
    }
    const modal = document.getElementById('streamModal');
    const streamFrame = document.getElementById('streamFrame');
    const trailerFrame = document.getElementById('trailerFrame');
    const trailerPlayer = document.getElementById('trailerPlayer');
    const trailerBtn = document.getElementById('trailerBtn');
    const errorMsg = document.getElementById('serverError');
    const seasonContainer = document.getElementById('seasonSelectContainer');
    const movieTabs = document.querySelector('.server-tabs');
    const animeTabs = document.getElementById('animeServerTabs');
    if (!modal) return;

    modal.classList.remove('active');
    if (lastModalTrigger && typeof lastModalTrigger.focus === 'function') lastModalTrigger.focus();
    lastModalTrigger = null;
    renderPinnedServerTab(null);
    renderAnimePinnedServerTab(null);
    hideNativePlayer();
    streamFrame.src = '';
    streamFrame.style.display = 'block';
    trailerFrame.src = '';
    trailerPlayer.style.display = 'none';
    trailerBtn.textContent = 'Watch Trailer';
    errorMsg.style.display = 'none';
    seasonContainer.style.display = 'none';
    const hint = document.getElementById('playerHint');
    if (hint) hint.style.display = 'none';
    const dlSources = document.getElementById('downloadSources');
    if (dlSources) dlSources.style.display = 'none';
    // Reset to movie/TV tabs
    if (movieTabs) movieTabs.style.display = 'flex';
    if (animeTabs) animeTabs.style.display = 'none';
    const langSelect = document.getElementById('languageSelect');
    if (langSelect) langSelect.style.display = '';
    document.body.style.overflow = '';
}

// Close season modal
function closeSeasonModal() {
    const modal = document.getElementById('seasonModal');
    if (!modal) return;
    modal.classList.remove('active');
    document.body.style.overflow = '';
}

// Clear favorites
function clearFavorites() {
    favorites = [];
    try {
        localStorage.removeItem('pkview_favorites');
    } catch (error) {
        console.warn('Could not clear persisted favorites from browser storage:', error);
    }
    const favSection = document.getElementById('favoritesSection');
    if (favSection) favSection.style.display = 'none';
    updateFavoriteButtons();
}

/* ============================================================
   Watch route — hdplay4u-style per-title pages (#/watch/<key>)
   Keys: tt<imdb> | movie-<tmdb> | tv-<tmdb> | anime-<anilist-id>

   Entry: any card/hero/history/search click lands in openStream() or
   openAnimeStream(); both early-return into navigateToWatch() while the
   body lacks .watch-route, so every call site is routed for free. The
   router then calls them back with the class set, and the player runs
   inside #watchPlayerSlot instead of the overlay.
   ============================================================ */
const WATCH_DEFAULT_TITLE = document.title;
const WATCH_ANIME_AUDIO_CHIPS = { sub: 'Sub', dub: 'Dub', hindi: 'Hindi' };

let watchEnteredFromApp = false; // the entry behind this one is an in-app page
let watchPushed = false;         // navigateToWatch() is pushing the next entry
let watchLeaving = false;        // a history.back() exit is already in flight
let watchModalHome = null;       // where #streamModal lived before the route
let watchResolveSeq = 0;         // cancels stale resolves
let watchRecSeq = 0;             // cancels stale recommendation loads
let watchCurrentModel = null;    // the model on screen right now
let watchCurrentIdentity = null; // 'movie-603' / 'tv-1399' / 'anime-152677'

function parseWatchHash() {
    const m = /^#\/watch\/([A-Za-z0-9_-]+)$/.exec(window.location.hash || '');
    return m ? m[1] : null;
}

// Build a watch key from whatever a click handed us. Returns null when the
// item carries no usable id — openStream() then falls through to the modal.
function watchKeyFor(item, mediaType) {
    if (!item) return null;
    const type = mediaType || item.media_type
        || (item.first_air_date || item.name ? 'tv' : (item.release_date || item.title ? 'movie' : null));
    if (type === 'anime') {
        const id = item.anilist_id || item.id;
        return id ? 'anime-' + id : null;
    }
    if ((type === 'movie' || type === 'tv') && item.id != null) {
        return (type === 'movie' ? 'movie-' : 'tv-') + item.id;
    }
    return null;
}

// Card click -> hash change -> handleWatchHash() resolves and opens the page.
function navigateToWatch(item, mediaType) {
    const key = watchKeyFor(item, mediaType);
    if (!key) return false;
    watchEnteredFromApp = true;
    watchPushed = true;
    const hash = '#/watch/' + key;
    if (window.location.hash === hash) {
        handleWatchHash(); // same URL already — force the (re)open
    } else {
        window.location.hash = hash;
    }
    return true;
}

// Back button / × / Escape: step back to where the user came from. A deep
// link has no app entry behind it, so strip the hash in place instead.
function leaveWatchRoute() {
    if (!document.body.classList.contains('watch-route')) return false;
    if (watchLeaving) return true;
    if (watchEnteredFromApp) {
        watchLeaving = true;
        const hashBefore = window.location.hash;
        history.back();
        // The player iframe records its own history on every episode/server
        // switch, and history.back() walks those joint entries first — the
        // parent URL then never changes, so hashchange never fires and the
        // route would stay open forever. Step back until the parent actually
        // moves; strip in place if traversal can't reach it.
        let tries = 0;
        const step = () => {
            if (!watchLeaving) return;                      // handleWatchHash took over
            if (window.location.hash !== hashBefore) return; // parent moved — we're done
            if (++tries > 12) {
                watchLeaving = false;
                exitWatchRouteForNav(); // last resort: strip the hash and close
                return;
            }
            history.go(-1);
            setTimeout(step, 100);
        };
        setTimeout(step, 120);
    } else {
        history.replaceState(null, '', window.location.pathname + window.location.search);
        closeWatchPage();
    }
    return true;
}

// Section/search exit: never walk history — a "More like this" chain could
// put another watch entry behind us, and the user asked for a section.
function exitWatchRouteForNav() {
    if (!document.body.classList.contains('watch-route')) return false;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    closeWatchPage();
    return true;
}

async function handleWatchHash() {
    watchLeaving = false;
    const enteredFromApp = watchPushed;
    watchPushed = false;
    const key = parseWatchHash();
    if (!key) {
        watchEnteredFromApp = false;
        if (document.body.classList.contains('watch-route')) closeWatchPage();
        return;
    }
    watchEnteredFromApp = enteredFromApp;
    clearWatchRecs();

    const seq = ++watchResolveSeq;
    let model = null;
    try {
        model = await resolveWatchKey(key);
    } catch (err) {
        console.warn('pkview: watch resolve failed for', key, err);
    }
    if (seq !== watchResolveSeq) return; // a newer route took over

    if (!model) {
        console.warn('pkview: could not resolve watch key', key);
        history.replaceState(null, '', window.location.pathname + window.location.search);
        if (document.body.classList.contains('watch-route')) closeWatchPage();
        return;
    }

    // Same title reached under another key (canonicalisation, Back/Forward):
    // update the URL only — never restart a playing player.
    const identity = model.identity;
    if (document.body.classList.contains('watch-route') && watchCurrentIdentity === identity) {
        canonicalizeWatchUrl(model);
        return;
    }
    openWatchPage(model);
}

async function fetchJson(url) {
    const res = await fetchWithTimeout(url);
    if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + url);
    return res.json();
}

async function resolveWatchKey(key) {
    let m;
    if ((m = /^tt(\d+)$/.exec(key))) {
        const data = await fetchJson(tmdbUrl('find/tt' + m[1], { external_source: 'imdb_id' }));
        const hit = (data.movie_results && data.movie_results[0])
            || (data.tv_results && data.tv_results[0]);
        if (!hit) return null;
        const type = hit.media_type === 'tv' || hit.first_air_date ? 'tv' : 'movie';
        return fetchWatchDetails(type, hit.id);
    }
    if ((m = /^movie-(\d+)$/.exec(key))) return fetchWatchDetails('movie', Number(m[1]));
    if ((m = /^tv-(\d+)$/.exec(key))) return fetchWatchDetails('tv', Number(m[1]));
    if ((m = /^anime-(\d+)$/.exec(key))) return resolveWatchAnime(Number(m[1]));
    return null;
}

// One details call carries everything the page shows: genres, runtime,
// the IMDb id (for canonical URLs) and the watch providers.
async function fetchWatchDetails(type, tmdbId) {
    const data = await fetchJson(tmdbUrl(type + '/' + tmdbId, {
        append_to_response: 'external_ids,watch/providers'
    }));
    if (!data || data.success === false) return null;

    const imdb = (data.external_ids && data.external_ids.imdb_id)
        || (type === 'movie' ? data.imdb_id : '')
        || '';
    const release = data.release_date || data.first_air_date || '';
    const runtime = type === 'movie'
        ? (data.runtime || 0)
        : ((data.episode_run_time && data.episode_run_time[0]) || 0);

    const sub = [];
    if (release) sub.push(release.slice(0, 4));
    if (runtime) sub.push(formatRuntime(runtime));
    if (type === 'tv') {
        if (data.number_of_seasons) {
            sub.push(data.number_of_seasons + ' Season' + (data.number_of_seasons > 1 ? 's' : ''));
        }
        if (data.number_of_episodes) sub.push(data.number_of_episodes + ' Episodes');
    }

    return {
        identity: (type === 'movie' ? 'movie-' : 'tv-') + tmdbId,
        mediaType: type,
        typeLabel: type === 'movie' ? 'Movie' : 'TV Series',
        tmdbId: tmdbId,
        anilistId: null,
        imdb: imdb,
        title: data.title || data.name || 'Untitled',
        year: release ? release.slice(0, 4) : '',
        rating: data.vote_average || 0,
        sub: sub.join('  ·  '),
        overview: data.overview || '',
        poster: data.poster_path ? IMG_url + data.poster_path : '',
        genres: data.genres || [],
        providers: data['watch/providers'] || null,
        playerItem: {
            id: tmdbId,
            title: data.title || data.name,
            name: data.name || data.title,
            media_type: type,
            poster_path: data.poster_path || '',
            vote_average: data.vote_average || 0,
            overview: data.overview || '',
            release_date: data.release_date || '',
            first_air_date: data.first_air_date || ''
        }
    };
}

async function resolveWatchAnime(id) {
    const query = `query ($id: Int) {
        Media(id: $id, type: ANIME) {
            id
            title { english romaji native }
            description(asHtml: false)
            coverImage { large medium }
            averageScore
            episodes
            format
            status
            startDate { year }
            genres
        }
    }`;
    let a = null;
    try {
        const res = await fetchWithTimeout(ANILIST_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ query, variables: { id: Number(id) } })
        });
        if (res.ok) {
            const json = await res.json();
            a = json.data && json.data.Media;
        }
    } catch (err) {
        console.warn('pkview: AniList watch resolve failed, falling back', err);
    }
    if (!a) a = await fetchAniListMediaById(id);
    if (!a) return null;

    const title = a.title?.english || a.title?.romaji || a.title?.native || 'Untitled';
    const year = a.startDate?.year ? String(a.startDate.year) : '';
    const overview = (a.description || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    const poster = a.coverImage?.large || a.coverImage?.medium || '';
    const score = a.averageScore ? a.averageScore / 10 : 0;

    const sub = [a.format, year, a.episodes ? a.episodes + ' Episodes' : '']
        .filter(Boolean).join('  ·  ');

    return {
        identity: 'anime-' + id,
        mediaType: 'anime',
        typeLabel: a.format === 'MOVIE' ? 'Anime Movie' : 'Anime',
        tmdbId: null,
        anilistId: id,
        imdb: '',
        title: title,
        year: year,
        rating: score,
        sub: sub,
        overview: overview,
        poster: poster,
        genres: (a.genres || []).map(g => (typeof g === 'string' ? { id: 0, name: g } : g)),
        providers: null,
        playerItem: {
            id: id,
            anilist_id: id,
            media_type: 'anime',
            title: title,
            poster_path: poster,
            episodes: a.episodes,
            vote_average: score,
            overview: overview,
            format: a.format,
            status: a.status
        }
    };
}

function formatRuntime(mins) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h ? h + 'h ' + m + 'm' : m + 'm';
}

function openWatchPage(model) {
    watchCurrentModel = model;
    watchCurrentIdentity = model.identity;

    enterWatchRoute();
    setWatchInfo(model);

    document.title = model.title + ' - pkview';
    const crumb = document.getElementById('watchCrumb');
    if (crumb) crumb.textContent = [model.typeLabel, model.year].filter(Boolean).join(' · ');

    if (model.mediaType === 'anime') openAnimeStream(model.playerItem);
    else openStream(model.playerItem, model.mediaType);

    // The modal locks body scroll for the overlay — the watch page is a
    // normal document and scrolls itself.
    document.body.style.overflow = '';
    syncWatchAudioChips();

    canonicalizeWatchUrl(model);
    loadWatchRecommendations(model);
}

function enterWatchRoute() {
    const modal = document.getElementById('streamModal');
    if (!watchModalHome && modal) {
        watchModalHome = { parent: modal.parentElement, next: modal.nextSibling };
    }
    document.body.classList.add('watch-route');
    const slot = document.getElementById('watchPlayerSlot');
    if (slot && modal && modal.parentElement !== slot) slot.appendChild(modal);
    window.scrollTo(0, 0);
}

// Runs with the route class already removed, so closeStream() closes instead
// of routing straight back out. Idempotent.
function closeWatchPage() {
    watchResolveSeq++; // drop any resolve still in flight
    clearWatchRecs();
    document.body.classList.remove('watch-route');
    const modal = document.getElementById('streamModal');
    closeStream();
    if (modal && watchModalHome && modal.parentElement !== watchModalHome.parent) {
        watchModalHome.parent.insertBefore(modal, watchModalHome.next);
    }
    document.title = WATCH_DEFAULT_TITLE;
    watchCurrentModel = null;
    watchCurrentIdentity = null;
    const title = document.getElementById('watchTitleEl');
    if (title) title.textContent = '';
}

function setWatchInfo(model) {
    const poster = document.getElementById('watchPoster');
    if (poster) {
        if (model.poster) {
            poster.src = model.poster;
            poster.alt = model.title + ' poster';
            poster.style.display = '';
        } else {
            poster.removeAttribute('src');
            poster.alt = '';
            poster.style.display = 'none';
        }
    }

    const tags = document.getElementById('watchTags');
    if (tags) {
        const bits = ['<span class="watch-tag tag-type">' + escapeHtml(model.typeLabel) + '</span>'];
        if (model.year) bits.push('<span class="watch-tag">' + escapeHtml(model.year) + '</span>');
        if (model.rating) {
            bits.push('<span class="watch-tag tag-rating">★ '
                + (Math.round(model.rating * 10) / 10).toFixed(1) + '</span>');
        }
        tags.innerHTML = bits.join('');
    }

    const titleEl = document.getElementById('watchTitleEl');
    if (titleEl) titleEl.textContent = model.title;

    const sub = document.getElementById('watchSub');
    if (sub) sub.textContent = model.sub || '';

    const desc = document.getElementById('watchDesc');
    if (desc) {
        desc.textContent = model.overview || '';
        desc.style.display = model.overview ? '' : 'none';
    }

    renderWatchAudioChips(model);
    renderWatchProviderChips(model);
    renderWatchCategoryChips(model);
}

/* ---------- Audio chips: the page-level mirror of the player's selects ---------- */
function renderWatchAudioChips(model) {
    const row = document.getElementById('watchAudioRow');
    const box = document.getElementById('watchAudioChips');
    if (!row || !box) return;
    box.innerHTML = '';

    let options = [];
    if (model.mediaType === 'anime') {
        options = ANIME_AUDIO_OPTIONS.map(o => ({
            value: o.value,
            label: WATCH_ANIME_AUDIO_CHIPS[o.value] || o.label
        }));
    } else {
        const sel = document.getElementById('languageSelect');
        options = sel
            ? [...sel.options].slice(0, 4).map(o => ({ value: o.value, label: o.textContent }))
            : [];
    }

    if (!options.length) {
        row.hidden = true;
        return;
    }
    row.hidden = false;

    options.forEach(opt => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'watch-chip';
        btn.dataset.value = opt.value;
        btn.textContent = opt.label;
        btn.addEventListener('click', () => applyWatchAudio(opt.value));
        box.appendChild(btn);
    });
}

function applyWatchAudio(value) {
    if (!watchCurrentModel) return;
    const selId = watchCurrentModel.mediaType === 'anime' ? 'seasonSelect' : 'languageSelect';
    const sel = document.getElementById(selId);
    if (sel && sel.value !== value) {
        sel.value = value;
        sel.dispatchEvent(new Event('change'));
    }
    syncWatchAudioChips();
}

function syncWatchAudioChips() {
    if (!watchCurrentModel) return;
    const box = document.getElementById('watchAudioChips');
    if (!box) return;
    const selId = watchCurrentModel.mediaType === 'anime' ? 'seasonSelect' : 'languageSelect';
    const sel = document.getElementById(selId);
    const value = sel ? sel.value : '';
    box.querySelectorAll('.watch-chip').forEach(chip => {
        chip.classList.toggle('active', chip.dataset.value === value);
    });
}

/* ---------- Streaming on: where this title is officially available ---------- */
function renderWatchProviderChips(model) {
    const row = document.getElementById('watchProviderRow');
    const box = document.getElementById('watchProviderChips');
    if (!row || !box) return;
    box.innerHTML = '';

    // TMDB shape: results = { US: { link, flatrate: [...], buy: [...] }, ... }
    const results = model.providers && model.providers.results;
    const regionKey = results
        ? (results.IN ? 'IN' : (results.US ? 'US' : Object.keys(results)[0]))
        : null;
    const entry = regionKey ? results[regionKey] : null;

    // Merge every way the title is available in that region, no duplicates.
    const list = [];
    const seen = new Set();
    ['flatrate', 'free', 'buy', 'rent'].forEach(kind => {
        (entry && entry[kind] || []).forEach(prov => {
            const name = prov && prov.provider_name;
            if (!name || seen.has(name)) return;
            seen.add(name);
            list.push(prov);
        });
    });

    if (!list.length) {
        row.hidden = true;
        return;
    }
    row.hidden = false;

    list.slice(0, 8).forEach(prov => {
        const name = prov.provider_name;
        if (!name) return;
        let el;
        if (prov.link && /^https?:\/\//i.test(prov.link)) {
            el = document.createElement('a');
            el.href = prov.link;
            el.target = '_blank';
            el.rel = 'noopener nofollow';
        } else {
            el = document.createElement('span');
        }
        el.className = 'watch-chip' + (el.tagName === 'A' ? ' watch-chip-link' : ' is-static');
        el.textContent = name;
        box.appendChild(el);
    });
}

/* ---------- Categories: TMDB genres jump into the matching filtered grid ---------- */
function renderWatchCategoryChips(model) {
    const row = document.getElementById('watchCatRow');
    const box = document.getElementById('watchCatChips');
    if (!row || !box) return;
    box.innerHTML = '';

    const genres = (model.genres || []).filter(g => g && g.name).slice(0, 8);
    if (!genres.length) {
        row.hidden = true;
        return;
    }
    row.hidden = false;

    const navigable = (model.mediaType === 'movie' || model.mediaType === 'tv');
    genres.forEach(g => {
        if (navigable && g.id) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'watch-chip';
            btn.textContent = g.name;
            btn.addEventListener('click', () => gotoGenre(g.id, model.mediaType));
            box.appendChild(btn);
        } else {
            const span = document.createElement('span');
            span.className = 'watch-chip is-static';
            span.textContent = g.name;
            box.appendChild(span);
        }
    });
}

function gotoGenre(genreId, mediaType) {
    // switchSection() leaves the route first, then LoadMovieOrTv() writes
    // lastUrl synchronously — so setGenreFromStrip() sees a current URL.
    switchSection(mediaType === 'tv' ? 'shows' : 'movies');
    setGenreFromStrip(genreId);
    window.scrollTo({ top: 0 });
}

/* ---------- Shareable URL: movie-603 / tv-1399 canonicalise to tt... ---------- */
function canonicalizeWatchUrl(model) {
    if (!model.imdb) return;
    // TMDB's imdb_id already carries the "tt" prefix — never double it.
    const want = '#/watch/tt' + String(model.imdb).replace(/^tt/i, '');
    if (window.location.hash !== want) {
        history.replaceState(null, '',
            window.location.pathname + window.location.search + want);
    }
}

/* ---------- More like this ---------- */
function clearWatchRecs() {
    watchRecSeq++;
    const grid = document.getElementById('watchRecGrid');
    const wrap = document.getElementById('watchRecs');
    if (grid) grid.innerHTML = '';
    if (wrap) wrap.hidden = true;
}

async function loadWatchRecommendations(model) {
    const grid = document.getElementById('watchRecGrid');
    const wrap = document.getElementById('watchRecs');
    if (!grid || !wrap) return;
    const seq = ++watchRecSeq;

    let items = [];
    try {
        if (model.mediaType === 'anime') {
            items = await fetchAnimeRecommendations(model.anilistId);
        } else {
            const data = await fetchJson(tmdbUrl(model.mediaType + '/' + model.tmdbId + '/recommendations'));
            items = (data.results || [])
                .filter(r => r && r.id && r.id !== model.tmdbId && (r.title || r.name))
                .map(r => ({
                    id: r.id,
                    media_type: model.mediaType,
                    title: r.title || r.name,
                    poster: r.poster_path ? IMG_url + r.poster_path : '',
                    rating: r.vote_average || 0,
                    year: (r.release_date || r.first_air_date || '').slice(0, 4)
                }));
        }
    } catch (err) {
        console.warn('pkview: recommendations failed', err);
    }

    if (seq !== watchRecSeq) return; // another title took over
    renderWatchRecs(items);
}

async function fetchAnimeRecommendations(id) {
    const query = `query ($id: Int) {
        Media(id: $id, type: ANIME) {
            recommendations(perPage: 14) {
                nodes {
                    media {
                        id
                        title { english romaji native }
                        coverImage { large medium }
                        averageScore
                        startDate { year }
                    }
                }
            }
        }
    }`;
    const res = await fetchWithTimeout(ANILIST_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables: { id: Number(id) } })
    });
    if (!res.ok) return [];
    const json = await res.json();
    const nodes = (json.data && json.data.Media && json.data.Media.recommendations
        && json.data.Media.recommendations.nodes) || [];

    // AniList can echo the title itself back — dedupe and drop the self-match.
    const seen = new Set([String(id)]);
    const out = [];
    for (const entry of nodes) {
        const media = entry && entry.media;
        if (!media || seen.has(String(media.id))) continue;
        seen.add(String(media.id));
        out.push({
            id: media.id,
            media_type: 'anime',
            title: media.title?.english || media.title?.romaji || media.title?.native || 'Untitled',
            poster: media.coverImage?.large || media.coverImage?.medium || '',
            rating: media.averageScore ? media.averageScore / 10 : 0,
            year: media.startDate?.year ? String(media.startDate.year) : ''
        });
        if (out.length >= 12) break;
    }
    return out;
}

function renderWatchRecs(items) {
    const grid = document.getElementById('watchRecGrid');
    const wrap = document.getElementById('watchRecs');
    if (!grid || !wrap) return;
    grid.innerHTML = '';

    const list = (items || []).slice(0, 12);
    if (!list.length) {
        wrap.hidden = true;
        return;
    }

    list.forEach(r => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'watch-rec-card';

        const img = document.createElement('img');
        img.loading = 'lazy';
        img.alt = r.title;
        if (r.poster) img.src = r.poster;

        const name = document.createElement('span');
        name.className = 'watch-rec-title';
        name.textContent = r.title;

        const meta = document.createElement('span');
        meta.className = 'watch-rec-meta';
        meta.textContent = [r.year, r.rating ? '★ ' + (Math.round(r.rating * 10) / 10).toFixed(1) : '']
            .filter(Boolean).join(' · ');

        btn.append(img, name, meta);
        btn.addEventListener('click', () => {
            navigateToWatch({
                id: r.id,
                media_type: r.media_type,
                anilist_id: r.media_type === 'anime' ? r.id : undefined,
                title: r.title
            }, r.media_type);
        });
        grid.appendChild(btn);
    });

    wrap.hidden = false;
}

/* ---------- bootstrap ---------- */
window.addEventListener('hashchange', handleWatchHash);

window.addEventListener('DOMContentLoaded', () => {
    // Deep link: land straight on the title (runs after the main init above).
    if (parseWatchHash()) handleWatchHash();

    const back = document.getElementById('watchBackBtn');
    if (back) back.addEventListener('click', leaveWatchRoute);

    const copy = document.getElementById('watchCopyBtn');
    if (copy) {
        copy.addEventListener('click', async () => {
            const label = copy.querySelector('span');
            try {
                await navigator.clipboard.writeText(window.location.href);
                if (label) {
                    const old = label.textContent;
                    label.textContent = 'Copied!';
                    setTimeout(() => { label.textContent = old; }, 1600);
                }
            } catch (err) {
                console.warn('pkview: clipboard blocked', err);
            }
        });
    }

    // Keep the page-level Audio chips in step with the player's own selects.
    const lang = document.getElementById('languageSelect');
    if (lang) lang.addEventListener('change', syncWatchAudioChips);
    const animeAudio = document.getElementById('seasonSelect');
    if (animeAudio) animeAudio.addEventListener('change', syncWatchAudioChips);
});
