import * as core from './core.js';
import { initAnalytics, popupClick, clusterClick } from './analytics.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const today = params.get('today') || core.kstToday(); // ?today= 는 화면 시험용
const RANGES = [['week', '이번 주'], ['weekend', '이번 주말'], ['ending', '종료 임박'], ['month', '월 달력']];
const TYPES = [['all', '전체'], ['popup', '팝업'], ['festival', '행사·축제']];
const SORTS = [['end', '마감 빠른순'], ['distance', '가까운순'], ['category', '분류순']];

const firstType = TYPES.some(([key]) => key === params.get('type')) ? params.get('type') : 'all';
let state = { items: [], type: firstType, region: '전체', range: 'week', sort: 'end', here: null, day: today, month: today.slice(0, 7) };
let map;
let markers;
let placedNow = [];

// 외부에서 온 글자는 textContent 로만 넣는다.
function el(tag, attrs = {}, ...children) {
  const node = Object.assign(document.createElement(tag), attrs);
  node.append(...children.filter(Boolean));
  return node;
}
const link = (href, text) => el('a', { href: /^https?:\/\//.test(href) ? href : '#', textContent: text, target: '_blank', rel: 'noopener' });
const md = (iso) => `${Number(iso.slice(5, 7))}.${Number(iso.slice(8))}`;
const dateLabel = (iso) => `${iso.slice(0, 4) === today.slice(0, 4) ? '' : iso.slice(0, 4) + '.'}${md(iso)}`;
const period = (i) => i.start === i.end ? dateLabel(i.end) : `${i.start ? dateLabel(i.start) : '시작일 미공개'} ~ ${dateLabel(i.end)}`;
const typeOf = (i) => i.kind === 'festival' ? 'festival' : 'popup';
const hasCoord = (i) => Number.isFinite(i.lat) && Number.isFinite(i.lon);

function card(i, surface) {
  const st = core.status(i, today);
  const km = state.here && hasCoord(i) ? ` · ${core.distanceKm(state.here, i).toFixed(1)}km` : '';
  const place = [i.venue, i.place_detail].filter(Boolean).join(' · ');
  const addr = i.address && i.address !== i.venue ? i.address : '';
  const festival = typeOf(i) === 'festival';
  const where = `https://map.naver.com/p/search/${encodeURIComponent(festival && i.address ? i.address : i.venue.replace(/\s*\(.*\)/, ''))}`;
  const [word, count] = st.text.startsWith('오늘') ? ['마감', '오늘'] : st.text.split(' ');
  const go = festival && !i.address ? null : link(where, '지도에서 보기');
  if (go) go.className = 'go';
  const source = link(i.source_url, `출처 ${i.source_name.replace(/^(www|m)\./, '')}`);
  for (const [node, action] of [[go, 'map_link'], [source, 'source_link']]) {
    if (festival || !node || node.getAttribute('href') === '#') continue;
    node.addEventListener('click', () => popupClick(i, action, surface));
    node.addEventListener('auxclick', (event) => { if (event.button === 1) popupClick(i, action, surface); });
  }
  const article = el('article', { className: `card ${st.key} ${typeOf(i)}` },
    el('div', { className: 'stub', ariaLabel: st.text },
      el('b', { className: count ? (/^D-/.test(count) ? '' : 'ko') : 'ko', textContent: count || word }),
      el('span', { textContent: count ? word : '' })),
    el('div', { className: 'body' },
      el('p', { className: 'cat', textContent: festival ? `행사·축제 · ${i.region}` : i.kind === '팝업' ? i.category : `${i.kind} · ${i.category}` }),
      el('h3', { textContent: i.name }),
      el('p', { className: 'brand', textContent: i.brand && i.brand !== i.name ? i.brand : '' }),
      el('p', { className: 'period', textContent: period(i) }),
      el('p', { className: 'place', textContent: place + km }),
      el('p', { className: 'addr', textContent: festival && !hasCoord(i) ? [addr, '지도 위치 확인 전'].filter(Boolean).join(' · ') : addr || (hasCoord(i) ? (i.approx ? '지도 위치는 대략(역·동네 중심)' : '') : '지도 위치 확인 전') }),
      el('p', { className: 'links' }, go, source,
        el('span', { textContent: `${dateLabel(i.checked)} 확인` }))));
  article.dataset.kind = typeOf(i);
  article.dataset.itemId = i.id;
  return article;
}

function fill(node, items, surface, empty = '이 조건에 맞는 일정이 없어요. 다른 지역이나 기간을 선택해 보세요.') {
  node.replaceChildren(...(items.length ? items.map((item) => card(item, surface)) : [el('p', { className: 'empty', textContent: empty })]));
}

function chips(node, options, current, onPick) {
  const scroll = node.scrollLeft;
  const focused = node.contains(document.activeElement);
  node.replaceChildren(...options.map(([key, label]) => {
    const button = el('button', { type: 'button', textContent: label, className: key === current ? 'on' : '', onclick: () => onPick(key) });
    button.setAttribute('aria-pressed', String(key === current));
    return button;
  }));
  node.scrollLeft = scroll;
  if (focused) node.querySelector('button.on')?.focus({ preventScroll: true });
}

const typed = () => state.items.filter((i) => state.type === 'all' || typeOf(i) === state.type);

function drawPins() {
  markers.clearLayers();
  const groups = core.cluster(placedNow, (i) => map.project([i.lat, i.lon], map.getZoom()));
  for (const { items: group } of groups) {
    const [first] = group;
    const venues = [...new Set(group.map((i) => i.venue))].join(', ');
    const festivals = group.filter((i) => typeOf(i) === 'festival').length;
    const mode = festivals === group.length ? 'festival' : festivals ? 'mixed' : 'popup';
    const label = mode === 'festival' ? '행사·축제' : mode === 'mixed' ? '팝업 및 행사·축제' : '팝업';
    const icon = L.divIcon({ className: `pin ${mode}${group.every((i) => i.approx) ? ' approx' : ''}`, html: `<b>${group.length}</b>`, iconSize: [44, 44] });
    L.marker([first.lat, first.lon], { icon, title: `${label}: ${venues} ${group.length}건`, alt: `${label} ${venues}` })
      .on('click', () => {
        if (!festivals && group.length === 1) popupClick(first, 'pin', 'map');
        else if (!festivals) clusterClick(group.length);
        fill($('map-list'), core.sortItems(group, 'end'), 'map');
        $('map-list').prepend(el('h2', { textContent: venues }));
        $('map-list').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      })
      .addTo(markers);
  }
}

function renderMap(items) {
  const placed = items.filter(hasCoord);
  const missing = items.length - placed.length;
  $('map-note').textContent = missing ? `${missing}곳은 위치를 확인하지 못해 지도에 없어요. 목록과 일정에서는 볼 수 있어요.` : '';
  if (!window.L) { $('map').textContent = '지도를 불러오지 못했습니다.'; return; }
  if (!map) {
    map = L.map('map', { zoomControl: false }).setView([37.53, 126.99], 11);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    markers = L.layerGroup().addTo(map);
    map.on('zoomend', drawPins);
  }
  map.invalidateSize();
  placedNow = placed;
  const focus = placed;
  if (!focus.length) map.setView([36.2, 127.8], 7, { animate: false });
  if (focus.length) map.fitBounds(focus.map((i) => [i.lat, i.lon]), { padding: [30, 30], maxZoom: 15, animate: false });
  drawPins();
  // 오늘 운영 중인 곳이 없는 지역은 빈 칸 대신 예정 항목을 보여 준다.
  const open = items.filter((i) => core.overlaps(i, today, today));
  fill($('map-list'), core.sortItems(open.length ? open : items, 'end'), 'map');
  $('map-list').prepend(el('h2', { textContent: open.length ? '오늘 갈 수 있는 곳' : '곧 열리는 곳' }));
}

function renderMonth(items) {
  const [y, m] = state.month.split('-').map(Number);
  const first = `${state.month}-01`;
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const move = (n) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
    state = { ...state, month: d, day: d === today.slice(0, 7) ? today : `${d}-01` };
    render();
  };
  const cells = ['일', '월', '화', '수', '목', '금', '토'].map((d) => el('span', { className: 'dow', textContent: d }));
  for (let k = 0; k < core.weekday(first); k += 1) cells.push(el('span'));
  for (let d = 1; d <= count; d += 1) {
    const iso = `${state.month}-${String(d).padStart(2, '0')}`;
    const n = iso < today ? 0 : items.filter((i) => core.overlaps(i, iso, iso)).length;
    cells.push(el('button', {
      type: 'button', disabled: iso < today,
      className: [iso === state.day ? 'on' : '', iso === today ? 'today' : ''].join(' '),
      ariaLabel: `${y}년 ${m}월 ${d}일${n ? `, ${n}건` : ''}`,
      onclick: () => { state = { ...state, day: iso }; render(); },
    }, el('b', { textContent: d }), el('small', { textContent: n ? `${n}건` : '' })));
  }
  $('month').replaceChildren(
    el('div', { className: 'month-head' },
      el('button', { type: 'button', textContent: '‹', ariaLabel: '이전 달', disabled: state.month <= today.slice(0, 7), onclick: () => move(-1) }),
      el('strong', { textContent: `${y}년 ${m}월` }),
      el('button', { type: 'button', textContent: '›', ariaLabel: '다음 달', onclick: () => move(1) })),
    el('div', { className: 'grid' }, ...cells));
}

function renderCalendar(items) {
  chips($('ranges'), RANGES, state.range, (range) => { state = { ...state, range }; render(); });
  $('month').replaceChildren();
  let title;
  let list;
  if (state.range === 'ending') {
    title = '7일 안에 끝나는 일정';
    list = core.endingSoon(items, today);
  } else if (state.range === 'month') {
    renderMonth(items);
    title = `${md(state.day)} 운영`;
    list = items.filter((i) => core.overlaps(i, state.day, state.day));
  } else {
    const [from, to] = state.range === 'week' ? core.weekRange(today) : core.weekendRange(today);
    title = from === to ? `${md(from)} 갈 수 있는 곳` : `${md(from)} ~ ${md(to)} 갈 수 있는 곳`;
    list = items.filter((i) => core.overlaps(i, from, to));
  }
  $('cal-title').textContent = `${title} (${list.length})`;
  fill($('cal-list'), core.sortItems(list, 'end'), 'calendar');
}

function renderList(items) {
  chips($('sorts'), SORTS, state.sort, (sort) => {
    state = { ...state, sort };
    if (sort === 'distance' && !state.here) locate();
    render();
  });
  if (state.sort !== 'distance') $('list-note').textContent = '';
  fill($('list'), core.sortItems(items, state.sort, state.here), 'list');
}

function locate() {
  const note = (text) => { $('list-note').textContent = text; };
  if (!navigator.geolocation) { note('이 기기에서는 위치를 쓸 수 없습니다.'); return; }
  note('현재 위치를 확인하는 중…');
  navigator.geolocation.getCurrentPosition(
    (p) => { state = { ...state, here: { lat: p.coords.latitude, lon: p.coords.longitude } }; note('위치는 이 기기 안에서만 씁니다.'); render(); },
    () => note('위치 권한을 허용하지 않아 일정이 끝나는 순서대로 보여 줍니다.'),
    { timeout: 10000 },
  );
}

function render() {
  const view = ['map', 'cal', 'list'].find((v) => location.hash === `#${v}`) || 'map';
  document.querySelectorAll('.view').forEach((s) => { s.hidden = s.id !== `view-${view}`; });
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.hash === `#${view}`));
  chips($('types'), TYPES, state.type, (type) => {
    if (type === state.type) return;
    state = { ...state, type, region: '전체' };
    render();
  });
  const subset = typed();
  const count = (r) => subset.filter((i) => i.region === r).length;
  const regions = ['전체', ...[...new Set(subset.map((i) => i.region))].sort((a, b) => count(b) - count(a) || a.localeCompare(b, 'ko'))];
  chips($('regions'), regions.map((r) => [r, r]), state.region, (region) => { state = { ...state, region }; render(); });
  const items = subset.filter((i) => state.region === '전체' || i.region === state.region);
  $('summary').textContent = `${items.length}건 · ${md(today)} 기준`;
  ({ map: renderMap, cal: renderCalendar, list: renderList })[view](items);
}

async function readFeed(name) {
  const response = await fetch(`data/${name}.json`, { cache: 'no-cache' });
  if (!response.ok) throw new Error(name + ' feed unavailable');
  const data = await response.json();
  if (!Array.isArray(data.items) || !/^\d{4}-\d{2}-\d{2}$/.test(data.built)) throw new Error(name + ' feed invalid');
  return data;
}

async function start() {
  const [popups, festivals] = await Promise.allSettled([readFeed('popups'), readFeed('festivals')]);
  if (popups.status !== 'fulfilled' && festivals.status !== 'fulfilled') throw new Error('No feed');
  const merged = [...(popups.value?.items || []), ...(festivals.value?.items || []).filter((i) => i.kind === 'festival')];
  state = { ...state, items: merged.filter((i) => i.end >= today) };
  $('built').textContent = [popups.value ? `팝업 ${popups.value.built} 갱신` : '팝업 자료를 불러오지 못했습니다.',
    festivals.value ? `행사·축제 ${festivals.value.built} 확인` : '행사·축제 자료를 불러오지 못했습니다.'].join(' · ');
  const missingFeed = $('feed-status');
  missingFeed.textContent = popups.status !== 'fulfilled' ? '팝업 자료를 불러오지 못했습니다.' : festivals.status !== 'fulfilled' ? '행사·축제 자료를 불러오지 못했습니다.' : '';
  missingFeed.hidden = !missingFeed.textContent;
  window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
  render();
}

initAnalytics();
start().catch((error) => {
  console.error(error);
  const noFeed = error && error.message === 'No feed';
  $('summary').textContent = noFeed ? '자료를 불러오지 못했습니다. 새로고침해 주세요.' : '일정을 표시하지 못했습니다. 새로고침해 주세요.';
  const note = $('feed-status');
  note.textContent = noFeed ? '지도와 일정을 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 새로고침해 주세요.' : '일부 자료를 불러오지 못해 목록이 일부만 보일 수 있습니다. 새로고침해 주세요.';
  note.hidden = false;
  if (noFeed && !map) $('map').textContent = '지도를 불러오지 못했습니다. 새로고침해 주세요.';
});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js');
