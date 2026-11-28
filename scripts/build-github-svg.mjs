// Génère assets/github-light.svg et assets/github-dark.svg dans le style du portfolio.
// Usage : node scripts/build-github-svg.mjs                         (API GitHub, token GH_STATS_TOKEN ou GITHUB_TOKEN)
//         node scripts/build-github-svg.mjs --fixture scripts/fixture.json
// Aucune dépendance : Node 20+ (fetch natif).
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const LOGIN = process.env.GH_LOGIN || 'TonyCse';
const OUT = 'assets';
// Tuiles affichées, dans l'ordre (retire une clé pour masquer la tuile).
const TILES = ['total', 'active', 'streak', 'longest', 'best', 'avg', 'commits', 'prs', 'repos', 'stars', 'followers', 'since'];

const THEMES = {
  light: { paper: '#FFFFFF', ink: '#121212', muted: '#5E5E59', line: '#E1E1DB', tile: '#F5F5F2', levels: ['#E4E4DE', '#B8B8B8', '#7D7D7D', '#464646', '#121212'] },
  dark: { paper: '#151516', ink: '#EDEDE9', muted: '#A3A39D', line: '#29292B', tile: '#0B0B0C', levels: ['#1E1E20', '#565655', '#8C8C8A', '#BDBDBB', '#EDEDE9'] },
};
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const WEEK = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];

// ---------------------------------------------------------------- données
const QUERY = `query ($login: String!) {
  user(login: $login) {
    createdAt
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    repositories(privacy: PUBLIC, ownerAffiliations: OWNER, first: 100, orderBy: { field: PUSHED_AT, direction: DESC }) {
      totalCount
      nodes {
        name pushedAt isFork stargazerCount primaryLanguage { name }
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name } } }
      }
    }
    contributionsCollection {
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount contributionLevel } } }
    }
  }
}`;
const LEVEL = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };

async function fetchStats() {
  const token = process.env.GH_STATS_TOKEN || process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GH_STATS_TOKEN ou GITHUB_TOKEN manquant');
  const headers = { Authorization: `bearer ${token}`, 'User-Agent': 'readme-assets' };
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { login: LOGIN } }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(JSON.stringify(json.errors || json));
  const u = json.data.user;
  // nombre total de commits publics (la recherche REST couvre tout l'historique)
  const sc = await fetch(`https://api.github.com/search/commits?q=author:${LOGIN}&per_page=1`, { headers: { ...headers, Accept: 'application/vnd.github+json' } });
  const commits = sc.ok ? (await sc.json()).total_count : null;
  const repos = u.repositories.nodes.filter((r) => !r.isFork);
  const bytes = {};
  for (const r of repos) for (const e of r.languages.edges) bytes[e.node.name] = (bytes[e.node.name] || 0) + e.size;
  const cal = u.contributionsCollection.contributionCalendar;
  return {
    now: new Date().toISOString(),
    createdAt: u.createdAt,
    followers: u.followers.totalCount,
    repoCount: u.repositories.totalCount,
    stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
    prs: u.pullRequests.totalCount,
    commits,
    total: cal.totalContributions,
    days: cal.weeks.flatMap((w) => w.contributionDays).map((d) => ({ date: d.date, count: d.contributionCount, level: LEVEL[d.contributionLevel] ?? 0 })),
    langs: Object.entries(bytes).sort((a, b) => b[1] - a[1]),
    recent: repos.filter((r) => r.name.toLowerCase() !== LOGIN.toLowerCase()).slice(0, 5)
      .map((r) => ({ name: r.name, lang: r.primaryLanguage?.name || '—', pushedAt: r.pushedAt })),
  };
}

// ---------------------------------------------------------------- calculs
function derive(s) {
  const days = s.days;
  const active = days.filter((d) => d.count > 0).length;
  const best = days.reduce((b, d) => (d.count > b.count ? d : b), days[0]);
  let longest = 0, run = 0;
  for (const d of days) { run = d.count > 0 ? run + 1 : 0; longest = Math.max(longest, run); }
  let streak = 0, i = days.length - 1;
  if (days[i] && days[i].count === 0) i--; // aujourd'hui pas encore commencé
  for (; i >= 0 && days[i].count > 0; i--) streak++;
  const week = Array(7).fill(0);
  for (const d of days) week[(new Date(d.date + 'T00:00:00Z').getUTCDay() + 6) % 7] += d.count;
  const months = new Map();
  for (const d of days) { const k = d.date.slice(0, 7); months.set(k, (months.get(k) || 0) + d.count); }
  const monthly = [...months.entries()].slice(-12);
  const created = new Date(s.createdAt);
  const top = s.langs.slice(0, 6);
  const rest = s.langs.slice(6).reduce((a, [, n]) => a + n, 0);
  if (rest) top.push(['autres', rest]);
  return { ...s, active, best, longest, streak, week, monthly, langsTop: top,
    avg: active ? (s.total / active).toFixed(1).replace('.', ',') : '0',
    since: `${MONTHS[created.getUTCMonth()]} ${created.getUTCFullYear()}` };
}

// ---------------------------------------------------------------- rendu
const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const frDate = (iso) => { const d = new Date(iso); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
const frDateYear = (d) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const nf = (n) => (n == null ? '—' : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return '#' + x.map((v, i) => Math.round(v * t + y[i] * (1 - t)).toString(16).padStart(2, '0')).join('');
}

function render(s, theme) {
  const c = THEMES[theme];
  const W = 750, P = 24, CELL = 10, GAP = 3;
  const parts = [];
  const txt = (x, y, t, { size = 12, fam = MONO, fill = c.muted, anchor = 'start', weight = 400 } = {}) =>
    parts.push(`<text x="${x}" y="${y}" font-family="${fam}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${fill}">${t}</text>`);
  const panel = (x, y, w, h, title, hint) => {
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${c.tile}" stroke="${c.line}"/>`);
    txt(x + 18, y + 30, title, { size: 14, fam: SANS, fill: c.ink, weight: 600 });
    if (hint) txt(x + w - 18, y + 30, hint, { size: 10, anchor: 'end' });
  };

  // en-tête
  parts.push(`<rect x="${P}" y="28" width="7" height="7" fill="${c.muted}"/>`);
  txt(P + 16, 35, `github / ${esc(LOGIN)}`);
  txt(W - P, 35, `relevé du ${frDateYear(new Date(s.now))}`, { size: 11, anchor: 'end' });
  parts.push(`<text x="${P}" y="72" font-family="${SANS}" font-size="18" font-weight="600" fill="${c.ink}">${nf(s.total)} contributions <tspan font-weight="400" fill="${c.muted}">sur les 12 derniers mois</tspan></text>`);

  // graphe des contributions
  const gx = P + 34, gy = 104;
  const pad = new Date(s.days[0].date + 'T00:00:00Z').getUTCDay();
  let prevMonth = -1;
  s.days.forEach((d, i) => {
    const k = i + pad, col = Math.floor(k / 7), row = k % 7;
    const x = gx + col * (CELL + GAP), y = gy + row * (CELL + GAP);
    parts.push(`<rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2.5" fill="${c.levels[d.level ?? 0]}"/>`);
    const m = new Date(d.date + 'T00:00:00Z').getUTCMonth();
    if (row === 0 || i === 0) { if (m !== prevMonth && col > 0) txt(x, gy - 9, MONTHS[m], { size: 10 }); prevMonth = m; }
  });
  ['lun.', 'mer.', 'ven.'].forEach((t, i) => txt(P, gy + (1 + i * 2) * (CELL + GAP) + 10, t, { size: 9 }));
  let y = gy + 7 * (CELL + GAP) + 14;
  const lx = W - P - 5 * (CELL + 4) - 34;
  txt(lx - 8, y + 10, 'moins', { size: 10, anchor: 'end' });
  c.levels.forEach((col, i) => parts.push(`<rect x="${lx + i * (CELL + 4)}" y="${y}" width="${CELL}" height="${CELL}" rx="2.5" fill="${col}"/>`));
  txt(lx + 5 * (CELL + 4) + 4, y + 10, 'plus', { size: 10 });

  // tuiles
  const T = {
    total: [nf(s.total), 'contributions / an'], active: [s.active, 'jours actifs'],
    streak: [`${s.streak} j`, 'série en cours'], longest: [`${s.longest} j`, 'plus longue série'],
    best: [s.best.count, `record · ${frDate(s.best.date)}`], avg: [s.avg, 'par jour actif'],
    commits: [nf(s.commits), 'commits au total'], prs: [nf(s.prs), 'pull requests'],
    repos: [s.repoCount, 'dépôts publics'], stars: [s.stars, 'étoiles reçues'],
    followers: [s.followers, 'followers'], since: [s.since, 'sur GitHub depuis'],
  };
  y += 36;
  const per = 4, tg = 10, tw = (W - 2 * P - (per - 1) * tg) / per, th = 66;
  TILES.forEach((key, i) => {
    const col = i % per, row = Math.floor(i / per);
    const x = P + col * (tw + tg), yy = y + row * (th + tg);
    const [n, l] = T[key];
    const big = String(n).length > 6 ? 17 : 24;
    parts.push(`<rect x="${x}" y="${yy}" width="${tw}" height="${th}" rx="12" fill="${c.tile}" stroke="${c.line}"/>`);
    txt(x + 12, yy + 36, esc(n), { size: big, fam: SANS, fill: c.ink, weight: 600 });
    txt(x + 12, yy + 57, esc(l), { size: 9.5 });
  });
  y += Math.ceil(TILES.length / per) * (th + tg) + 6;

  // mascotte qui code et boit son café, centrée au-dessus des panneaux
  if (MASCOT) {
    parts.push(MASCOT.svg.replace('<svg xmlns="http://www.w3.org/2000/svg"', `<svg x="${((W - MASCOT.w) / 2).toFixed(0)}" y="${y}"`));
    y += MASCOT.h + 8;
  }

  // langages + dernière activité
  const cw = (W - 2 * P - 12) / 2, ch = 196;
  panel(P, y, cw, ch, 'Langages', 'volume de code, dépôts publics');
  const totalL = s.langsTop.reduce((a, [, n]) => a + n, 0);
  const ramp = [c.ink, mix(c.ink, c.paper, 0.72), mix(c.ink, c.paper, 0.52), mix(c.ink, c.paper, 0.36), mix(c.ink, c.paper, 0.24), mix(c.ink, c.paper, 0.15)];
  let ri = 0;
  const colors = s.langsTop.map(([n]) => (n === 'autres' ? c.line : ramp[ri++]));
  const bw = cw - 36; let bx = P + 18;
  parts.push(`<clipPath id="bar-${theme}"><rect x="${P + 18}" y="${y + 48}" width="${bw}" height="10" rx="5"/></clipPath><g clip-path="url(#bar-${theme})">`);
  s.langsTop.forEach(([, n], i) => { const w = (n / totalL) * bw; parts.push(`<rect x="${bx}" y="${y + 48}" width="${Math.max(0, w - 2)}" height="10" fill="${colors[i]}"/>`); bx += w; });
  parts.push('</g>');
  s.langsTop.forEach(([name, n], i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = P + 18 + col * (bw / 2), yy = y + 86 + row * 26;
    parts.push(`<rect x="${x}" y="${yy - 9}" width="9" height="9" rx="2" fill="${colors[i]}"/>`);
    txt(x + 16, yy, `${esc(name)} <tspan fill="${c.muted}">${((n / totalL) * 100).toFixed(1).replace('.', ',')} %</tspan>`, { size: 12, fill: c.ink });
  });
  const rx = P + cw + 12;
  panel(rx, y, cw, ch, 'Dernière activité', 'dépôts');
  s.recent.slice(0, 5).forEach((r, i) => {
    const yy = y + 44 + i * 30;
    parts.push(`<path d="M${rx + 18} ${yy + 0.5}H${rx + cw - 18}" stroke="${c.line}"/>`);
    txt(rx + 18, yy + 20, `${esc(r.name)} <tspan fill="${c.muted}">· ${esc(r.lang)}</tspan>`, { size: 12, fill: c.ink });
    txt(rx + cw - 18, yy + 20, frDate(r.pushedAt), { size: 12, anchor: 'end' });
  });
  y += ch + 12;

  // jours de la semaine + mois par mois
  const w1 = (W - 2 * P - 12) * 0.4, w2 = (W - 2 * P - 12) - w1, hh = 190;
  const bars = (x0, w, values, labels, title, hint, id) => {
    panel(x0, y, w, hh, title, hint);
    const max = Math.max(1, ...values), n = values.length, inner = w - 36, slot = inner / n, bwid = Math.min(26, slot * 0.62);
    const base = y + hh - 34, top = y + 56, hmax = base - top - 16;
    parts.push(`<path d="M${x0 + 18} ${base + 0.5}H${x0 + w - 18}" stroke="${c.line}"/>`);
    values.forEach((v, i) => {
      const cx = x0 + 18 + slot * i + slot / 2, h = Math.max(v ? 3 : 0, (v / max) * hmax);
      const isMax = v === max && v > 0;
      parts.push(`<rect x="${cx - bwid / 2}" y="${base - h}" width="${bwid}" height="${h}" rx="3" fill="${isMax ? c.ink : mix(c.ink, c.paper, 0.4)}"/>`);
      if (v) txt(cx, base - h - 6, v, { size: 10, anchor: 'middle', fill: isMax ? c.ink : c.muted });
      txt(cx, base + 18, labels[i], { size: 10, anchor: 'middle' });
    });
  };
  bars(P, w1, s.week, WEEK.map((d) => d.slice(0, 1).toUpperCase()), 'Jours de la semaine', 'contributions', 'w');
  bars(P + w1 + 12, w2, s.monthly.map(([, v]) => v), s.monthly.map(([k]) => MONTHS[+k.slice(5) - 1].replace('.', '')), 'Mois par mois', '12 derniers mois', 'm');
  y += hh;

  const H = y + P;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Statistiques GitHub de ${LOGIN} : ${s.total} contributions sur 12 mois, ${s.active} jours actifs, plus longue série ${s.longest} jours, ${s.commits ?? '?'} commits, ${s.repoCount} dépôts publics">
<rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="16" fill="${c.paper}" stroke="${c.line}" stroke-width="1.5"/>
${parts.join('\n')}
</svg>`;
}

// ---------------------------------------------------------------- bande pleine largeur de la grande carte du README
const FULL = 830, MARGIN = 40;
function slice(card, theme) {
  const c = THEMES[theme];
  const h = Number(card.match(/height="([\d.]+)"/)[1]);
  const H = Math.ceil((h + 20) / 20) * 20;
  const bg = theme === 'light' ? '#F5F5F2' : '#0B0B0C', dot = theme === 'light' ? '#D2D2CB' : '#252527';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${FULL}" height="${H}" viewBox="0 0 ${FULL} ${H}" role="img" aria-label="${card.match(/aria-label="([^"]*)"/)[1]}">
<defs><pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="10" cy="10" r="1.1" fill="${dot}"/></pattern></defs>
<rect width="${FULL}" height="${H}" fill="${bg}"/><rect width="${FULL}" height="${H}" fill="url(#dots)"/>
${card.replace('<svg xmlns="http://www.w3.org/2000/svg"', `<svg x="${MARGIN}" y="0"`)}
<path d="M0.75 0V${H}M${FULL - 0.75} 0V${H}" fill="none" stroke="${c.line}" stroke-width="1.5"/>
</svg>`;
}

// ---------------------------------------------------------------- main
let MASCOT = null;
try {
  const svg = (await readFile(`${OUT}/mascotte-stats.svg`, 'utf8')).trim();
  MASCOT = { svg, w: Number(svg.match(/width="([\d.]+)"/)[1]), h: Number(svg.match(/height="([\d.]+)"/)[1]) };
} catch { /* pas de mascotte : rien à insérer */ }
const fxIdx = process.argv.indexOf('--fixture');
const raw = fxIdx > -1 ? JSON.parse(await readFile(process.argv[fxIdx + 1], 'utf8')) : await fetchStats();
const stats = derive(raw);
await mkdir(OUT, { recursive: true });
for (const t of Object.keys(THEMES)) await writeFile(`${OUT}/github-${t}.svg`, slice(render(stats, t), t));
console.log(`ok — ${stats.total} contributions, ${stats.active} jours actifs, série max ${stats.longest} j`);
