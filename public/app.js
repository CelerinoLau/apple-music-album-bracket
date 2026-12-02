const $ = (selector) => document.querySelector(selector);
const STORE_KEY = 'album-bracket-tournament-v1';
const yearInput = $('#yearInput');
const favoritesOnlyInput = $('#favoritesOnly');
const connectButton = $('#connectButton');
const importButton = $('#importButton');
const libraryFileInput = $('#libraryFileInput');
const startButton = $('#startButton');
const notice = $('#notice');
const preview = $('#preview');
const setupPanel = $('#setupPanel');
const tournamentPanel = $('#tournamentPanel');
const resultsPanel = $('#resultsPanel');
const toast = $('#toast');

let music = null;
let eligibleAlbums = [];
let automaticAuthAvailable = false;
let tournament = loadTournament();
let toastTimer = null;

$('#heroYear').textContent = String(new Date().getFullYear());
yearInput.value = String(new Date().getFullYear());

function loadTournament() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.warn('Could not restore tournament:', error);
    return null;
  }
}

function saveTournament() {
  if (!tournament) return;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(tournament));
  } catch (error) {
    console.warn('Could not save tournament:', error);
    showToast('本地存储空间不足，当前进度可能无法在刷新后恢复。');
  }
}

function setNotice(message, type = '') {
  notice.textContent = message;
  notice.className = `notice ${type}`.trim();
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function artworkUrl(album) {
  const raw = album?.attributes?.artwork?.url;
  if (!raw) return '';
  return raw.replace('{w}', '640').replace('{h}', '640').replace('{f}', 'jpg');
}

function albumCard(album, button = true, rank = null) {
  const attrs = album.attributes || {};
  const cover = artworkUrl(album);
  const title = escapeHtml(attrs.name || '未知专辑');
  const artist = escapeHtml(attrs.artistName || '未知艺人');
  const release = escapeHtml(attrs.releaseDate || '发行日期未知');
  const coverHTML = cover
    ? `<img src="${escapeHtml(cover)}" alt="${title} 封面" loading="lazy" referrerpolicy="no-referrer">`
    : `<div class="${rank ? 'rank-cover-placeholder' : 'album-placeholder'}">♪</div>`;
  if (rank) {
    return `<article class="rank-card ${rank === 1 ? 'rank-1' : ''}">
      <div class="rank-number">NO. 0${rank}</div>${coverHTML}
      <div class="rank-name">${title}</div><div class="rank-artist">${artist}</div>
      <div class="rank-caption">${rank === 1 ? 'ALBUM OF THE YEAR' : rank === 2 ? 'RUNNER-UP' : rank === 3 ? 'TOP FOUR' : 'TOP FOUR'}</div>
    </article>`;
  }
  return `<button class="album-choice" type="button" data-album-id="${escapeHtml(album.id)}">
    ${coverHTML}<span class="album-name">${title}</span><span class="album-artist">${artist}</span>
    <span class="album-meta">${release}</span><span class="choose-label"><span>CHOOSE THIS ALBUM</span><span>↗</span></span>
  </button>`;
}

async function initializeAuthAvailability() {
  try {
    const response = await fetch('/api/config', { cache: 'no-store' });
    if (!response.ok) throw new Error('config unavailable');
    const config = await response.json();
    automaticAuthAvailable = config.automaticMusicKitAvailable === true;
  } catch (_error) {
    automaticAuthAvailable = false;
  }

  if (!automaticAuthAvailable) {
    connectButton.disabled = true;
    connectButton.innerHTML = '<span class="apple-mark">●</span> Apple Music 自动授权暂未配置';
    $('#autoAuthHint').textContent = '此功能需要网站运营方配置 Apple Music 开发者凭证；你现在可以直接使用下方 XML 导入。';
  } else {
    connectButton.disabled = false;
    connectButton.innerHTML = '<span class="apple-mark">●</span> Apple Music 自动授权读取 <span class="arrow">↗</span>';
    $('#autoAuthHint').textContent = '通过 Apple 官方授权 · 不会读取或保存你的 Apple ID 密码';
  }
}

function parsePlistNode(node) {
  if (!node) return null;
  const tag = node.localName || node.nodeName;
  if (tag === 'dict') {
    const result = {};
    const children = Array.from(node.children);
    for (let index = 0; index < children.length;) {
      const keyNode = children[index];
      const valueNode = children[index + 1];
      if (!keyNode || (keyNode.localName || keyNode.nodeName) !== 'key') {
        index += 1;
        continue;
      }
      const key = keyNode.textContent || '';
      result[key] = parsePlistNode(valueNode);
      index += 2;
    }
    return result;
  }
  if (tag === 'array') return Array.from(node.children).map(parsePlistNode);
  if (tag === 'string' || tag === 'date' || tag === 'data') return node.textContent || '';
  if (tag === 'integer') return Number.parseInt(node.textContent || '0', 10);
  if (tag === 'real') return Number.parseFloat(node.textContent || '0');
  if (tag === 'true') return true;
  if (tag === 'false') return false;
  return node.textContent || '';
}

function normalizeAlbumPart(value) {
  return String(value || '').trim().normalize('NFKC').toLocaleLowerCase();
}

function parseTrackYear(track) {
  const numericYear = Number(track.Year);
  if (Number.isInteger(numericYear) && numericYear >= 1000 && numericYear <= 2100) return numericYear;
  const dateValue = String(track['Release Date'] || track['Original Release Date'] || '');
  const match = dateValue.match(/(?:^|\D)(19\d{2}|20\d{2}|2100)(?:\D|$)/);
  return match ? Number(match[1]) : null;
}

function stableHash(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

async function importLibraryXml(file) {
  if (!file) return;
  if (file.size > 100 * 1024 * 1024) {
    throw new Error('文件超过 100 MB。请确认选择的是资料库 XML 文件，而不是音乐文件夹或媒体文件。');
  }
  if (!/\.xml$/i.test(file.name)) {
    throw new Error('请选择 Apple Music 或 iTunes 导出的 .xml 资料库文件。');
  }

  const xmlText = await file.text();
  const xml = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (xml.getElementsByTagName('parsererror').length) {
    throw new Error('XML 文件无法解析。请在音乐 App/iTunes 中重新选择「导出资料库」，不要选择单个播放列表或文本文件。');
  }

  const plistRoot = xml.documentElement?.localName === 'plist'
    ? xml.documentElement.firstElementChild
    : xml.documentElement;
  const library = parsePlistNode(plistRoot);
  const rawTracks = library?.Tracks;
  if (!rawTracks || typeof rawTracks !== 'object') {
    throw new Error('文件中没有找到完整资料库的 Tracks 数据。请使用「导出资料库」，而不是只导出某一张播放列表。');
  }

  const tracks = Array.isArray(rawTracks) ? rawTracks : Object.values(rawTracks);
  const usableTracks = tracks.filter((track) => track && typeof track === 'object' && track.Album && (track['Album Artist'] || track.Artist));
  if (!usableTracks.length) {
    throw new Error('找到了 XML，但没有识别到带专辑和艺人信息的曲目。');
  }

  const favoritesAvailable = usableTracks.some((track) =>
    Object.prototype.hasOwnProperty.call(track, 'Loved') ||
    Object.prototype.hasOwnProperty.call(track, 'Favorite')
  );
  const groups = new Map();

  for (const track of usableTracks) {
    const name = String(track.Album || '').trim();
    const artist = String(track['Album Artist'] || track.Artist || '').trim();
    if (!name || !artist) continue;
    const key = `${normalizeAlbumPart(name)}::${normalizeAlbumPart(artist)}`;
    if (!groups.has(key)) {
      groups.set(key, { key, name, artist, years: new Map(), trackCount: 0, loved: false });
    }
    const group = groups.get(key);
    group.trackCount += 1;
    const year = parseTrackYear(track);
    if (year) group.years.set(year, (group.years.get(year) || 0) + 1);
    group.loved = group.loved || track.Loved === true || track.Favorite === true;
  }

  const albums = Array.from(groups.values()).map((group) => {
    const sortedYears = Array.from(group.years.entries()).sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    const releaseYear = sortedYears.length ? sortedYears[0][0] : null;
    return {
      id: `xml-${stableHash(group.key)}`,
      source: 'library-xml',
      attributes: {
        name: group.name,
        artistName: group.artist,
        releaseDate: releaseYear ? `${releaseYear}-01-01` : '',
        inFavorites: favoritesAvailable ? group.loved : undefined,
        artwork: null,
        trackCount: group.trackCount
      }
    };
  });

  return { albums, trackCount: usableTracks.length, favoritesAvailable };
}

function showAlbumPreview(albums, year, description, sourceLabel) {
  eligibleAlbums = albums;
  $('#heroYear').textContent = String(year);
  $('#albumCount').textContent = String(albums.length);
  $('#previewCopy').textContent = description;
  preview.classList.remove('hidden');
  startButton.disabled = albums.length < 2;
  if (albums.length >= 2) {
    setNotice(`${sourceLabel}完成！找到 ${albums.length} 张符合条件的专辑，可以开始对决。`, 'success');
  } else if (albums.length === 1) {
    setNotice('目前只有 1 张符合条件的专辑，至少需要 2 张才能开始对决。', 'error');
  } else {
    setNotice(`没有找到符合条件的专辑。请检查年份，或调整「仅筛选已标记为收藏的专辑」选项。`, 'error');
  }
}

async function handleLibraryFile(file) {
  const year = Number(yearInput.value);
  if (!Number.isInteger(year) || year < 1900 || year > 2100) {
    setNotice('请输入有效的发行年份，再导入资料库。', 'error');
    return;
  }

  importButton.disabled = true;
  importButton.textContent = '正在本地读取 XML…';
  preview.classList.add('hidden');
  setNotice('正在浏览器本地解析资料库文件。文件不会上传到网站服务器。');
  try {
    const imported = await importLibraryXml(file);
    const deduplicated = uniqueAlbums(imported.albums);
    const onlyFavorites = favoritesOnlyInput.checked && imported.favoritesAvailable;
    const matchingAlbums = deduplicated.filter((album) => {
      const releaseDate = String(album.attributes.releaseDate || '');
      return releaseDate.slice(0, 4) === String(year) && (!onlyFavorites || album.attributes.inFavorites === true);
    });
    matchingAlbums.sort((a, b) =>
      String(a.attributes.artistName || '').localeCompare(String(b.attributes.artistName || ''), 'zh') ||
      String(a.attributes.name || '').localeCompare(String(b.attributes.name || ''), 'zh')
    );

    const favoriteNote = imported.favoritesAvailable
      ? (onlyFavorites ? '已按 XML 中的 Loved/Favorite 标记筛选。' : '已包含该年份的全部专辑。')
      : '此 XML 未包含明确的 Loved/Favorite 字段，因此无法可靠筛选收藏；本次按该年份的全部专辑处理。';
    const description = `已从 ${imported.trackCount} 首曲目整理出 ${deduplicated.length} 张专辑。${favoriteNote}发行年份依据曲目元数据中的 Year 字段归类，可能与专辑官方发行日期有出入。`;
    showAlbumPreview(matchingAlbums, year, description, 'XML 导入');
    if (!imported.favoritesAvailable && favoritesOnlyInput.checked) {
      setNotice(`导入成功，但该 XML 未提供收藏标记：已暂时忽略「仅收藏」筛选。${matchingAlbums.length} 张专辑符合年份条件。`, matchingAlbums.length >= 2 ? 'success' : 'error');
    }
  } catch (error) {
    console.error(error);
    setNotice(error.message || '导入失败，请重新选择 Apple Music 资料库 XML。', 'error');
  } finally {
    importButton.disabled = false;
    importButton.innerHTML = '选择 XML 文件 <span class="arrow">↥</span>';
    libraryFileInput.value = '';
  }
}

async function getDeveloperToken() {
  const response = await fetch('/api/developer-token', { cache: 'no-store' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || '无法获取 Apple Music 开发者令牌。');
  if (!payload.developerToken) throw new Error('服务器没有返回开发者令牌。');
  return payload.developerToken;
}

async function ensureMusicKit() {
  if (!window.MusicKit) throw new Error('MusicKit JS 未能加载，请检查网络后刷新页面。');
  if (music) return music;
  const developerToken = await getDeveloperToken();
  await MusicKit.configure({
    developerToken,
    app: { name: 'Album Bracket', build: '1.0.0' },
    suppressErrorDialog: false
  });
  music = MusicKit.getInstance();
  return music;
}

async function fetchAllLibraryAlbums(instance) {
  const all = [];
  const limit = 100;
  let offset = 0;
  while (true) {
    const response = await instance.api.library.albums({ limit, offset });
    const page = response?.data || [];
    all.push(...page);
    if (page.length < limit) break;
    offset += page.length;
  }
  return all;
}

function uniqueAlbums(albums) {
  const seen = new Set();
  return albums.filter((album) => {
    const key = album.id || `${album.attributes?.name}|${album.attributes?.artistName}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function connectAndFetch() {
  if (!automaticAuthAvailable) {
    setNotice('当前网站尚未配置 Apple Music 开发者凭证。请使用 XML 文件导入方式，或由网站运营方完成 MusicKit 配置。', 'error');
    return;
  }
  const year = Number(yearInput.value);
  if (!Number.isInteger(year) || year < 1900 || year > 2100) {
    setNotice('请输入有效的发行年份。', 'error');
    return;
  }

  connectButton.disabled = true;
  connectButton.textContent = '正在连接 Apple Music…';
  preview.classList.add('hidden');
  setNotice('请在 Apple 官方授权窗口中登录并允许访问资料库。');
  try {
    const instance = await ensureMusicKit();
    await instance.authorize();
    setNotice('授权成功，正在读取你的资料库专辑…');
    const libraryAlbums = await fetchAllLibraryAlbums(instance);
    const onlyFavorites = favoritesOnlyInput.checked;
    const matchingAlbums = uniqueAlbums(libraryAlbums.filter((album) => {
      const attrs = album.attributes || {};
      const releaseDate = String(attrs.releaseDate || '');
      const correctYear = releaseDate.slice(0, 4) === String(year);
      const isFavorite = attrs.inFavorites === true;
      return correctYear && (!onlyFavorites || isFavorite);
    }));
    matchingAlbums.sort((a, b) => {
      const aa = a.attributes || {}, bb = b.attributes || {};
      return String(aa.artistName || '').localeCompare(String(bb.artistName || ''), 'zh') ||
        String(aa.name || '').localeCompare(String(bb.name || ''), 'zh');
    });
    showAlbumPreview(matchingAlbums, year,
      `已检查资料库中的 ${libraryAlbums.length} 张专辑。${onlyFavorites ? '当前仅纳入 Apple Music 标记为收藏的专辑。' : '当前纳入该年份的全部资料库专辑。'}`,
      '筛选');
  } catch (error) {
    console.error(error);
    setNotice(error.message || '连接失败，请重试。', 'error');
  } finally {
    connectButton.disabled = !automaticAuthAvailable;
    connectButton.innerHTML = automaticAuthAvailable
      ? '<span class="apple-mark">●</span> Apple Music 自动授权读取 <span class="arrow">↗</span>'
      : '<span class="apple-mark">●</span> Apple Music 自动授权暂未配置';
  }
}

function shuffle(items) {
  const array = [...items];
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

function startTournament(albums) {
  if (!Array.isArray(albums) || albums.length < 2) return;
  const bracketSize = 2 ** Math.ceil(Math.log2(albums.length));
  const slots = shuffle([...albums, ...Array(bracketSize - albums.length).fill(null)]);
  tournament = {
    year: Number(yearInput.value),
    participants: albums,
    originalCount: albums.length,
    round: 1,
    stage: 'playing',
    roundEntrants: [],
    matches: [],
    matchIndex: 0,
    roundWinners: [],
    roundLosers: [],
    semifinalLosers: [],
    thirdPlaceCandidate: null,
    thirdMatch: null,
    champion: null,
    runnerUp: null,
    third: null,
    fourth: null,
    history: []
  };
  setupPanel.classList.add('hidden');
  resultsPanel.classList.add('hidden');
  tournamentPanel.classList.remove('hidden');
  prepareRound(slots);
}

function prepareRound(entrants) {
  if (!tournament) return;
  tournament.roundEntrants = entrants;
  tournament.matches = [];
  tournament.roundWinners = [];
  tournament.roundLosers = [];
  tournament.matchIndex = 0;

  for (let i = 0; i < entrants.length; i += 2) {
    const a = entrants[i] || null;
    const b = entrants[i + 1] || null;
    if (a && b) tournament.matches.push({ aId: a.id, bId: b.id });
    else if (a || b) tournament.roundWinners.push(a || b);
  }
  saveTournament();
  if (tournament.matches.length === 0) finishRound();
  else renderTournament();
}

function currentAlbumById(id) {
  return tournament?.participants.find((album) => album.id === id) || null;
}

function chooseAlbum(id) {
  if (!tournament || tournament.stage !== 'playing') return;
  const match = tournament.matches[tournament.matchIndex];
  if (!match || (id !== match.aId && id !== match.bId)) return;
  const winner = currentAlbumById(id);
  const loser = currentAlbumById(id === match.aId ? match.bId : match.aId);
  if (!winner || !loser) return;
  tournament.roundWinners.push(winner);
  tournament.roundLosers.push(loser);
  tournament.history.push({ round: tournament.round, winnerId: winner.id, loserId: loser.id });
  tournament.matchIndex += 1;
  saveTournament();
  if (tournament.matchIndex >= tournament.matches.length) finishRound();
  else renderTournament();
}

function finishRound() {
  if (!tournament) return;
  if (tournament.originalCount === 3 && tournament.roundEntrants.length === 4 && tournament.roundLosers.length === 1) {
    tournament.thirdPlaceCandidate = tournament.roundLosers[0];
  }
  if (tournament.roundEntrants.length === 4 && tournament.roundLosers.length === 2) {
    tournament.semifinalLosers = [...tournament.roundLosers];
  }

  const nextEntrants = [...tournament.roundWinners];
  if (nextEntrants.length === 1) {
    tournament.champion = nextEntrants[0];
    tournament.runnerUp = tournament.roundLosers[0] || null;
    if (tournament.semifinalLosers.length === 2) {
      tournament.stage = 'third';
      tournament.thirdMatch = tournament.semifinalLosers.map((album) => album.id);
      saveTournament();
      renderThirdPlaceMatch();
    } else {
      tournament.third = tournament.thirdPlaceCandidate;
      finishTournament();
    }
    return;
  }
  tournament.round += 1;
  prepareRound(nextEntrants);
}

function finishTournament() {
  tournament.stage = 'complete';
  saveTournament();
  tournamentPanel.classList.add('hidden');
  setupPanel.classList.add('hidden');
  resultsPanel.classList.remove('hidden');
  renderResults();
}

function renderTournament() {
  if (!tournament || tournament.stage !== 'playing') return;
  setupPanel.classList.add('hidden');
  resultsPanel.classList.add('hidden');
  tournamentPanel.classList.remove('hidden');
  const match = tournament.matches[tournament.matchIndex];
  if (!match) return;
  const totalMatches = tournament.matches.length;
  const completed = tournament.matchIndex;
  const percentage = Math.round((tournament.history.length / Math.max(1, tournament.originalCount - 1 + Math.max(0, tournament.semifinalLosers.length ? 1 : 0))) * 100);
  $('#tournamentEyebrow').textContent = `02 / THE TOURNAMENT · ${tournament.year}`;
  $('#tournamentTitle').textContent = `第 ${tournament.round} 轮 · 选择你更喜欢的专辑`;
  $('#roundTag').textContent = `ROUND ${String(tournament.round).padStart(2, '0')}`;
  $('#matchLabel').textContent = `MATCH ${String(completed + 1).padStart(2, '0')} / ${String(totalMatches).padStart(2, '0')}`;
  $('#progressLabel').textContent = `${Math.min(99, percentage)}% COMPLETE`;
  $('#progressFill').style.width = `${Math.min(99, percentage)}%`;
  $('#matchHint').textContent = tournament.originalCount > 16
    ? '凭直觉选择更喜欢的一张。每场只需做一个决定。'
    : '不用想太久，凭第一直觉选出更喜欢的一张。';
  const a = currentAlbumById(match.aId);
  const b = currentAlbumById(match.bId);
  $('#matchArea').innerHTML = `${albumCard(a)}<div class="versus-divider">VS</div>${albumCard(b)}`;
  $('#matchArea').querySelectorAll('[data-album-id]').forEach((button) => {
    button.addEventListener('click', () => chooseAlbum(button.dataset.albumId));
  });
}

function renderThirdPlaceMatch() {
  const first = currentAlbumById(tournament.thirdMatch[0]);
  const second = currentAlbumById(tournament.thirdMatch[1]);
  $('#tournamentEyebrow').textContent = `02 / THE TOURNAMENT · ${tournament.year}`;
  $('#tournamentTitle').textContent = '季军赛 · 决定第三与第四名';
  $('#roundTag').textContent = '3RD PLACE';
  $('#matchLabel').textContent = 'FINAL PLACEMENT';
  $('#progressLabel').textContent = 'ALMOST THERE';
  $('#progressFill').style.width = '100%';
  $('#matchHint').textContent = '最后一次选择：哪张专辑更值得排在第三位？';
  $('#matchArea').innerHTML = `${albumCard(first)}<div class="versus-divider">VS</div>${albumCard(second)}`;
  $('#matchArea').querySelectorAll('[data-album-id]').forEach((button) => {
    button.addEventListener('click', () => {
      const winner = currentAlbumById(button.dataset.albumId);
      const loser = currentAlbumById(button.dataset.albumId === first.id ? second.id : first.id);
      tournament.third = winner;
      tournament.fourth = loser;
      finishTournament();
    });
  });
}

function renderResults() {
  const rankings = [tournament.champion, tournament.runnerUp, tournament.third, tournament.fourth].filter(Boolean);
  $('#resultSubhead').textContent = `${tournament.year} 年 · ${tournament.originalCount} 张专辑参赛 · ${tournament.history.length + (tournament.third ? 1 : 0)} 次选择`;
  $('#podium').innerHTML = rankings.map((album, index) => albumCard(album, false, index + 1)).join('');
  $('#progressFill').style.width = '100%';
}

function restoreView() {
  if (!tournament) return;
  if (tournament.stage === 'complete') {
    finishTournament();
  } else if (tournament.stage === 'third') {
    setupPanel.classList.add('hidden');
    resultsPanel.classList.add('hidden');
    tournamentPanel.classList.remove('hidden');
    renderThirdPlaceMatch();
  } else if (tournament.stage === 'playing') {
    renderTournament();
  }
}

function resetTournament() {
  tournament = null;
  localStorage.removeItem(STORE_KEY);
  eligibleAlbums = [];
  preview.classList.add('hidden');
  tournamentPanel.classList.add('hidden');
  resultsPanel.classList.add('hidden');
  setupPanel.classList.remove('hidden');
  setNotice('已清除本次对决进度。连接 Apple Music 后可以重新开始。');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function exportResults() {
  if (!tournament) return;
  const rows = [
    ['排名', '专辑', '艺人', '发行日期'],
    ...[tournament.champion, tournament.runnerUp, tournament.third, tournament.fourth]
      .filter(Boolean)
      .map((album, index) => [index + 1, album.attributes?.name || '', album.attributes?.artistName || '', album.attributes?.releaseDate || ''])
  ];
  const csv = '\uFEFF' + rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Apple-Music-${tournament.year}-Album-Ranking.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

connectButton.addEventListener('click', connectAndFetch);
importButton.addEventListener('click', () => libraryFileInput.click());
libraryFileInput.addEventListener('change', () => handleLibraryFile(libraryFileInput.files?.[0]));
startButton.addEventListener('click', () => startTournament(eligibleAlbums));
$('#restartButton').addEventListener('click', () => {
  if (confirm('确定放弃当前对决并重新开始吗？本次选择记录将被清除。')) resetTournament();
});
$('#newTournamentButton').addEventListener('click', resetTournament);
$('#exportButton').addEventListener('click', exportResults);
yearInput.addEventListener('input', () => { $('#heroYear').textContent = yearInput.value || '—'; });

restoreView();
initializeAuthAvailability();
