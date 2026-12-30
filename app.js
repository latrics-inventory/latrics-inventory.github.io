const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Electron/Windows bug: text boxes stop accepting typing after alert()/confirm(). Re-focus the window after each.
{
  const nA = window.alert.bind(window), nC = window.confirm.bind(window);
  const fix = () => setTimeout(() => api.call('refocus').catch(() => { }), 50);
  window.alert = m => { nA(m); fix(); };
  window.confirm = m => { const r = nC(m); fix(); return r; };
}
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { } };
const cfgGet = () => { try { return JSON.parse(lsGet('di_cfg')) || {}; } catch { return {}; } };
let ROLE = null;
let MYWORK = null, WORK = null;
let MYGROUPS = [], REQUESTS = [];
const stripLogs = a => { const { logs, ...rest } = a; return rest; };
const LOCAL = {
  uid: () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('')).slice(0, 16),
  saveAsset: a => Cloud.upsert('assets', { id: a.id, data: stripLogs(a) }),
  deleteAsset: id => Cloud.del('assets', id),
  saveProject: p => Cloud.upsert('projects', { id: p.id, data: p }),
  deleteProject: id => Cloud.del('projects', id),
  addLog: ([a, l]) => Cloud.insert('logs', { id: l.id, asset_id: a.id, data: l, created_by: Cloud.email() }),
  upsertLog: ([a, l]) => Cloud.upsert('logs', { id: l.id, asset_id: a.id, data: l, created_by: Cloud.email() }),
  delLog: id => Cloud.del('logs', id),
  async addLogs(rows) { for (let i = 0; i < rows.length; i += 200) await Cloud.insert('logs', rows.slice(i, i + 200)); },
  qr: ({ kind, id }) => api.call('qr', `${S.base}/#/${kind}/${id}`),
  async upload(f) { return { ...f, data: await Cloud.upload(f.data, f.name) }; },
  async getState() {
    const d = await Cloud.loadAll(), by = {};
    d.logs.forEach(l => (by[l.asset_id] ||= []).push(l));
    d.assets.forEach(a => { a.logs = by[a.id] || []; if (a.type === 'laptop' && a.pcType === 'Desktop PC') a.type = 'pc'; else if (a.type === 'laptop' && a.pcType === 'Monitor') { a.type = 'pcpart'; a.partKind = 'Monitor'; } });
    const checks = d.assets.filter(a => a.type === 'checklist'); d.assets = d.assets.filter(a => a.type !== 'checklist');
    const stats = Object.fromEntries(d.assets.map(a => [a.id, calcStats(a)]));
    return { assets: d.assets, checks, projects: d.projects, logs: d.logs, settings: cfgGet(), stats, base: (cfgGet().web || '').replace(/\/+$/, '') };
  }
};
const call = async (c, a) => {
  try { return LOCAL[c] ? await LOCAL[c](a) : await api.call(c, a); } catch (e) { alert(e.message); throw e; }
};
function calcStats(a) {
  const logs = a.logs || [], fl = logs.filter(l => l.kind === 'flight');
  return {
    flights: fl.length, hours: Math.round(fl.reduce((s, l) => s + (parseFloat(l.hours) || 0), 0) * 100) / 100,
    out: logs.filter(l => l.kind === 'out').length,
    crashes: fl.filter(l => l.crashed).length + logs.filter(l => l.kind === 'damage' && /crash/i.test(l.notes || '')).length,
    cycles: (parseInt(a.baseCycles) || 0) + logs.filter(l => l.kind === 'cycle').length,
    issues: (a.checklist || []).filter(c => c.state === 'missing' || c.state === 'damaged')
  };
}
const now = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16);

let S = { assets: [], projects: [], settings: {}, stats: {}, base: '' };
let view = { page: 'dash', id: null, tab: 'details', q: '', cat: '', st: '' };

const STATUSES = ['Available', 'In use', 'Allocated', 'Under service', 'Damaged', 'Lost'];
const TYPES = {
  drone: { label: 'Drone', page: 'drones' }, dronepart: { label: 'Drone component', page: 'drones' }, battery: { label: 'Battery', page: 'batteries' },
  sensor: { label: 'Sensor / Camera', page: 'sensors' }, dgps: { label: 'DGPS equipment', page: 'sensors' },
  pc: { label: 'Desktop PC', page: 'pcs' }, pcpart: { label: 'PC part / accessory', page: 'pcs' },
  laptop: { label: 'Laptop / Tablet', page: 'laptops' }, accessory: { label: 'Laptop / Tablet accessory', page: 'laptops' },
  box: { label: 'Drone Box (QR)', page: 'boxes' }, case: { label: 'Equipment case / box', page: 'others' },
  gcp: { label: 'Mats / GCP', page: 'others' }, storage: { label: 'Hard disk / SSD', page: 'storage' }, stock: { label: 'Stock item', page: 'stock' }, checklist: { label: 'Checklist', page: 'checks' },
  bag: { label: 'Bag', page: 'others' }, survey: { label: 'General survey equipment', page: 'others' }, other: { label: 'Other', page: 'others' }
};
const PAGES = [['dash', 'Dashboard'], ['drones', 'Drones'], ['batteries', 'Batteries'], ['sensors', 'Sensors & DGPS'], ['storage', 'Hard Disks & Storage'], ['pcs', 'PCs & Components'], ['laptops', 'Laptops & Tablets'], ['stock', 'Parts & Stock'], ['others', 'Other Assets'], ['boxes', 'Drone Boxes'], ['monitor', 'Monitoring'], ['checks', 'Checklists'], ['maint', 'Maintenance'], ['pilots', 'Pilot Logbook'], ['projects', 'Projects'], ['reports', 'Reports & Settings'], ['team', 'Team & Clients'], ['help', 'Help / Manual']];
const PAGE_TYPES = { drones: ['drone'], batteries: ['battery'], sensors: ['sensor', 'dgps'], storage: ['storage'], pcs: ['pc', 'pcpart'], laptops: ['laptop', 'accessory'], stock: ['stock'], others: ['case', 'gcp', 'bag', 'survey', 'other'], boxes: ['box'] };
const STORAGE_STATUS = ['Active', 'In use', 'Spare', 'Available', 'Under service', 'Damaged', 'Lost'];
const STORAGE_KINDS = ['HDD', 'SSD', 'External HDD', 'External SSD', 'NVMe', 'Pen drive', 'SD card', 'Micro SD card', 'Card reader', 'Other'];
const PC_PARTS = { Monitor: 'MON', Keyboard: 'KBD', Mouse: 'MOU', 'CPU / Processor': 'CPU', RAM: 'RAM', SSD: 'SSD', 'Hard disk': 'HDD', 'Graphics card': 'GPU', Motherboard: 'MBD', 'Power supply (SMPS)': 'PSU', Cabinet: 'CAB', 'Cooler / fan': 'FAN', 'Network / Wi-Fi card': 'NET', UPS: 'UPS', Webcam: 'CAM', Speaker: 'SPK', Headset: 'HDS', 'Cable / adapter': 'CBL', Other: 'OTH' };
const LAP_PARTS = { Charger: 'CHG', Bag: 'BAG', 'Casing / cover': 'CSE', Mouse: 'MOU', Keyboard: 'KBD', 'Stylus / pen': 'PEN', 'Adapter / dongle': 'ADP', Cable: 'CBL', 'Screen guard': 'SGD', Stand: 'STD', Other: 'OTH' };
const DRONE_PARTS = { Camera: 'CAM', LiDAR: 'LDR', 'Thermal sensor': 'THM', 'Other sensor': 'SEN', Payload: 'PL', Gimbal: 'GMB', 'SD card': 'SD', 'Card reader': 'CR', Charger: 'CHG', 'Charger connecting box': 'CBOX', 'Charger box wires': 'CBW', 'Remote controller': 'RC', 'Transmitter antenna': 'ANT', Tablet: 'TAB', 'GPS module': 'GPS', 'Payload antenna': 'PANT', 'Power & GNSS wire': 'PGW', Propellers: 'PROP', Motor: 'MTR', ESC: 'ESC', 'Flight controller': 'FC', Telemetry: 'TEL', 'Landing gear': 'LG', 'Carrying case': 'CASE', 'USB-C cable': 'USBC', 'USB-B cable': 'USBB', Cable: 'CBL', 'Screwdriver kit': 'TOOL', 'Fasteners (spare set)': 'FAS', 'Insulation tape': 'TAPE', 'Lens cloth': 'LCL', Other: 'OTH' };
// every component of a computer or drone also sits on its checklist, with the same serial number
async function syncHost(p) {
  const h = p.linked && A(p.linked); if (!h) return;
  attachRow(h, p); await persist(h);
}
// the parts on the LATRICS drone checklist sheet: [part, quantity note]
const STD_P720 = [['Remote controller'], ['Transmitter antenna', 'Qty 4'], ['Propellers', '1 set'], ...Array(4).fill(['Motor']), ['Landing gear', '1 set'], ['Tablet'], ['Charger'], ['Charger connecting box'], ['Charger box wires'], ['Payload'], ['Payload antenna'], ['SD card'], ['Power & GNSS wire'], ['Lens cloth'], ['Card reader'], ['Insulation tape'], ['Screwdriver kit'], ['USB-C cable'], ['USB-B cable'], ['Fasteners (spare set)', '1 set'], ['Carrying case']];
const STD_DRONE = [['Propellers', '1 set'], ...Array(4).fill(['Motor']), ['Landing gear'], ['Remote controller'], ['Tablet'], ['GPS module'], ['Charger'], ['Cable'], ['Camera'], ['Gimbal'], ['SD card'], ['Carrying case'], ['USB-C cable'], ['Screwdriver kit']];
const ROW_ALIAS = { Motor: 'motors', Gimbal: 'gimbal & camera' };
// put a part on its computer's / drone's checklist (same row if the checklist already has that item)
function attachRow(h, p) {
  h.checklist ||= [];
  let row = h.checklist.find(c => c.part === p.id);
  if (!row) {
    const k = String(p.partKind).toLowerCase(), alias = ROW_ALIAS[p.partKind];
    row = h.checklist.find(c => !c.part && [k, alias].includes(String(c.name).toLowerCase()));
    if (!row) { row = { name: p.partKind, state: 'pending', note: '' }; h.checklist.push(row); }
    row.part = p.id;
  }
  row.partName = p.name; row.serial = p.serial || '';
}
async function addStandardParts(id) {
  const h = A(id); if (!h) return;
  const std = (h.model || '').trim() && !/p720/i.test(h.model + h.name) ? STD_DRONE : STD_P720;
  const have = {}; S.assets.filter(x => x.type === 'dronepart' && x.linked === h.id).forEach(x => have[x.partKind] = (have[x.partKind] || 0) + 1);
  const todo = std.filter(([k]) => { if (have[k]) { have[k]--; return false; } return true; });
  if (!todo.length) return alert('All standard parts are already added to this drone.');
  if (!confirm('Add ' + todo.length + ' standard parts from the checklist to ' + h.name + '?\nYou can type the serial numbers afterwards, and delete any part this drone does not have.')) return;
  document.body.style.cursor = 'wait';
  for (const [kind, qty] of todo) {
    const p = { id: await call('uid'), fitted: now(), type: 'dronepart', linked: h.id, partKind: kind, capacity: qty || '', model: '', serial: '', group: h.group || '', status: 'Available', location: h.location || '', logs: [], files: [], checklist: [] };
    p.name = partName(p); await persist(p); S.assets.push(p); attachRow(h, p);
  }
  await persist(h); document.body.style.cursor = ''; await reload(); render();
}
// flight hours a drone part has flown since it was fitted
function partHours(p) {
  const h = A(p.linked); if (!h || h.type !== 'drone') return 0;
  return Math.round((h.logs || []).filter(l => l.kind === 'flight' && (l.ts || '') >= (p.fitted || '')).reduce((s, l) => s + (parseFloat(l.hours) || 0), 0) * 100) / 100;
}
function monitorData() {
  const by = t => S.assets.filter(a => a.type === t).sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  const broken = S.assets.filter(a => a.wasOn).sort((a, b) => String(b.removedOn).localeCompare(String(a.removedOn)));
  const drones = by('drone').map(d => ({ d, s: st(d), broken: broken.filter(x => x.wasOn === d.id).length, open: st(d).issues.length }));
  const batts = by('battery').map(b => ({ b, cycles: st(b).cycles, info: battInfo(b), damage: (b.logs || []).filter(l => l.kind === 'damage').length }));
  const issues = S.assets.flatMap(a => (a.checklist || []).filter(c => c.state === 'missing' || c.state === 'damaged').map(c => ({ a, c })));
  const low = by('stock').filter(s => (parseFloat(s.qty) || 0) <= (parseFloat(s.minQty) || 0) && (parseFloat(s.minQty) || 0) > 0);
  return { drones, batts, broken, issues, low };
}
function monitorPage() {
  const m = monitorData(), stat = (n, l) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`, hrs = Math.round(m.drones.reduce((s, x) => s + x.s.hours, 0) * 100) / 100;
  const row = (id, cells) => `<tr class="row" data-open="${id}">${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
  const table = (title, heads, rows, empty) => `<h3>${title}</h3><div class="card" style="overflow:auto"><table><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr>${rows.join('') || `<tr><td colspan="${heads.length}" class="muted">${empty}</td></tr>`}</table></div>`;
  return `<div class="grid" style="margin-bottom:14px">${['Inhouse', 'Client', 'Operational'].map(c => stat(m.drones.filter(x => x.d.category === c).length, c + ' drones')).join('')}${stat(hrs, 'Flight hours (all drones)')}${stat(m.drones.reduce((s, x) => s + x.s.flights, 0), 'Flights')}${stat(m.batts.reduce((s, x) => s + x.cycles, 0), 'Battery cycles')}${stat(m.batts.filter(x => x.cycles >= BATT_WARN).length, 'Batteries to watch')}${stat(m.broken.length, 'Broken / replaced parts')}${stat(m.issues.length, 'Open missing / damaged')}</div>
<div class="bar"><button data-rep="monitor-csv">Export Excel (CSV)</button></div>
${table('Drones', ['', 'Drone', 'Type', 'Flights', 'Hours', 'Out / returned', 'Last flight (date · place · pilot)', 'Last service', 'Delivered', 'Crashes', 'Parts broken', 'Open issues', 'Status'], m.drones.map(x => row(x.d.id, [thumb(x.d), `<b>${esc(x.d.name)}</b>`, esc(x.d.category), x.s.flights, x.s.hours, x.s.out + ' / ' + (x.d.logs || []).filter(l => l.kind === 'in').length, lastText(lastLog(x.d, ['flight'])), lastText(lastLog(x.d, ['service'])), lastText(lastLog(x.d, ['delivery', 'handover'])), x.s.crashes, x.broken, x.open ? `<span class="b bad">${x.open}</span>` : '0', badge(x.d.status)])), 'No drones yet')}
${table('Batteries', ['Battery', 'Cycles', 'Last used', 'Used with drone', 'Damage records', 'Status'], m.batts.map(x => row(x.b.id, [thumb(x.b) + ' <b>' + esc(x.b.name) + '</b>', `<span class="b ${x.cycles >= BATT_MAX ? 'bad' : x.cycles >= BATT_WARN ? 'warn' : 'ok'}">${x.cycles}</span>`, esc(x.info.last || '-'), battDrones(x.info) || '-', x.damage, badge(x.b.status)])), 'No batteries yet')}
${table('Broken, lost and replaced parts', ['Date', 'Part', 'Was on', 'Serial No.', 'What happened', 'Hours flown', 'Note'], m.broken.map(x => row(x.id, [esc(x.removedOn), esc(x.name), esc((A(x.wasOn) || {}).name), esc(x.serial), esc(x.why), esc(x.hoursUsed ?? ''), esc(x.note)])), 'Nothing broken or replaced yet')}
${table('Missing / damaged right now', ['Item', 'Part', 'Serial No.', 'Condition', 'Note'], m.issues.map(x => row(x.a.id, [`<b>${esc(x.a.name)}</b>`, esc(x.c.partName || x.c.name), esc(x.c.serial), `<span class="b bad">${esc(x.c.state)}</span>`, esc(x.c.note)])), 'Nothing missing or damaged')}
${table('Spares running low', ['Spare', 'In stock', 'Alert at'], m.low.map(x => row(x.id, [esc(x.name), esc(x.qty), esc(x.minQty)])), 'No spare is low')}`;
}
function monitorCsv() {
  const m = monitorData();
  return toCsv([['DRONES'], ['Drone', 'Flights', 'Flight hours', 'Crashes', 'Parts broken / replaced', 'Open issues'], ...m.drones.map(x => [x.d.name, x.s.flights, x.s.hours, x.s.crashes, x.broken, x.open]), [],
    ['BATTERIES'], ['Battery', 'Cycles', 'Last used', 'Damage records'], ...m.batts.map(x => [x.b.name, x.cycles, x.info.last, x.damage]), [],
    ['BROKEN / REPLACED'], ['Date', 'Part', 'Was on', 'Serial No.', 'What happened', 'Hours flown', 'Note'], ...m.broken.map(x => [x.removedOn, x.name, (A(x.wasOn) || {}).name, x.serial, x.why, x.hoursUsed, x.note])]);
}
// photos: take or pick one for a part; it shows in the lists, the checklist, Monitoring and on the scan page
async function addPhoto(id) {
  const a = A(id); if (!a) return;
  const f = (await call('pickFiles')).find(x => x.mime.startsWith('image/')); if (!f) return;
  (a.files ||= []).unshift(await call('upload', f)); await persist(a); await reload(); render();
}
// many photos at once: each file is named after its item (name, serial or UIN), e.g. "LAT-PC-01-MON.jpg"
async function bulkPhotos() {
  const f = (await call('pickFiles')).filter(x => x.mime.startsWith('image/')); if (!f.length) return;
  const key = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''), idx = {};
  S.assets.forEach(a => [a.serial, a.uin, a.name].forEach(k => { if (key(k)) idx[key(k)] = a.id; }));
  const hits = {}, missed = [];
  document.body.style.cursor = 'wait';
  for (const x of f) {
    const base = x.name.replace(/\.[^.]+$/, ''), id = idx[key(base)] || idx[key(base.replace(/[ _]*\(?\d\)?$/, ''))];
    if (!id) { missed.push(x.name); continue; }
    (hits[id] ||= []).push(await call('upload', x));
  }
  for (const id in hits) { const a = A(id); a.files = [...hits[id], ...(a.files || [])]; await persist(a); }
  document.body.style.cursor = ''; await reload(); render();
  alert(Object.values(hits).reduce((n, l) => n + l.length, 0) + ' photo(s) added.' + (missed.length ? '\n\nNo item with this name, serial or UIN:\n' + missed.slice(0, 20).join('\n') : ''));
}
// last time something happened to a drone
const lastLog = (a, kinds) => [...(a.logs || [])].filter(l => kinds.includes(l.kind)).sort((x, y) => String(y.ts).localeCompare(String(x.ts)))[0];
const lastText = l => l ? esc([String(l.ts || '').slice(0, 10), l.location, l.pilot].filter(Boolean).join(' · ')) : '-';
// spares: a stock item with the same name as the part (e.g. "SD card") is its spare
const simple = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/s$/, '');
const spareFor = kind => kind === 'Other' ? null : S.assets.find(x => x.type === 'stock' && simple(x.name) === simple(kind));
function spareCell(kind) {
  const s = spareFor(kind); if (!s) return '<span class="muted">not tracked</span>';
  const n = parseFloat(s.qty) || 0;
  return `<span class="b ${n <= 0 ? 'bad' : n <= (parseFloat(s.minQty) || 0) ? 'warn' : 'ok'}">${n} ${esc(s.unit || 'pcs')}</span>`;
}
async function takeStock(id, note) {
  const s = A(id); if (!s) return;
  s.qty = Math.max(0, (parseFloat(s.qty) || 0) - 1); await persist(s);
  await call('addLog', [s, { id: await call('uid'), ts: now(), kind: 'stockout', notes: note }]);
}
async function makeSpareList(id) {
  const kinds = [...new Set(S.assets.filter(x => x.linked === id && KITS[x.type]).map(x => x.partKind))].filter(k => k !== 'Other' && !spareFor(k));
  if (!kinds.length) return alert('Every part here already has a stock line (or no parts are added yet).');
  if (!confirm('Add ' + kinds.length + ' spare lines to Parts & Stock? Then type how many spares you have of each.')) return;
  for (const k of kinds) { const s = { id: await call('uid'), type: 'stock', name: k, category: 'Other', qty: 0, unit: 'pcs', minQty: 1, group: '', logs: [], files: [], checklist: [] }; await persist(s); }
  await reload(); view = { page: 'stock', id: null, tab: 'details', q: '', cat: '', st: '' }; render();
}
// broken / lost part: keep the history, and optionally put the spare or new one in its place
function replaceDialog(id) {
  const p = A(id); if (!p) return;
  const stock = S.assets.filter(x => x.type === 'stock');
  document.getElementById('tplmodal')?.remove();
  const m = document.createElement('div'); m.id = 'tplmodal';
  m.innerHTML = `<div class="mbox" style="max-width:460px"><div class="mhead"><b style="font-size:17px">Broken / replace: ${esc(p.name)}</b><button data-tplclose="1">✕</button></div>
<div style="padding:14px 18px" class="form" id="rp"><div><label>What happened</label><select id="rp_why"><option>Broken</option><option>Damaged</option><option>Lost</option><option>Worn out</option></select></div>
<div><label>Replacement</label><select id="rp_from"><option value="new">New one / spare in hand</option>${stock.map(x => `<option value="${x.id}" ${spareFor(p.partKind)?.id === x.id && parseFloat(x.qty) > 0 ? 'selected' : ''}>From stock: ${esc(x.name)} (${esc(x.qty)} left)</option>`).join('')}<option value="none">No replacement yet</option></select></div>
<div><label>Serial No. of replacement</label><input id="rp_serial"></div><div><label>Brand / model</label><input id="rp_model" value="${esc(p.model || '')}"></div>
<div class="w"><label>Note</label><input id="rp_note" placeholder="Where / how it happened"></div><div class="w"><button class="p" id="rp_save">Save</button></div></div></div>`;
  document.body.appendChild(m);
  m.querySelector('#rp_save').onclick = () => saveReplace(p, { why: $('#rp_why').value, from: $('#rp_from').value, serial: $('#rp_serial').value.trim(), model: $('#rp_model').value.trim(), note: $('#rp_note').value.trim() });
}
async function saveReplace(p, r) {
  const h = A(p.linked); if (!h) return;
  document.getElementById('tplmodal')?.remove();
  const name = p.name, day = now().slice(0, 10), type = p.type;
  const old = { ...p, name: name + ' (old ' + day + ')', status: r.why === 'Lost' ? 'Lost' : 'Damaged', linked: '', wasOn: h.id, removedOn: day, why: r.why, note: r.note, hoursUsed: partHours(p) };
  delete old.logs; await persist(old);
  let np = null;
  if (r.from !== 'none') {
    np = { id: await call('uid'), fitted: now(), type, linked: h.id, name, partKind: p.partKind, capacity: p.capacity || '', brand: p.brand || '', model: r.model, serial: r.serial, group: h.group || '', status: 'In use', location: h.location || '', replaced: p.id, logs: [], files: [], checklist: [] };
    await persist(np);
  }
  h.checklist ||= [];
  const row = h.checklist.find(c => c.part === p.id);
  if (row) { if (np) { row.part = np.id; row.serial = np.serial; row.state = 'ok'; row.note = r.why + ' - replaced ' + day; } else { row.state = r.why === 'Lost' ? 'missing' : 'damaged'; row.note = r.note || r.why; } }
  await persist(h);
  const spare = r.from !== 'new' && r.from !== 'none' ? A(r.from) : null;
  if (spare) await takeStock(spare.id, 'Used as replacement for ' + name);
  const text = p.partKind + ' ' + r.why.toLowerCase() + ' (S/N ' + (p.serial || '-') + ')' + (np ? ', replaced with S/N ' + (r.serial || '-') + (spare ? ' from stock' : '') : ', not replaced yet') + (r.note ? '. ' + r.note : '');
  await call('addLog', [h, { id: await call('uid'), ts: now(), kind: 'damage', notes: text }]);
  view.id = h.id; view.tab = 'parts'; await reload(); render();
}
function oldParts(h) {
  const list = S.assets.filter(x => x.wasOn === h.id);
  return list.length ? `<h3>Broken / replaced parts</h3><table><tr><th>Part</th><th>Serial No.</th><th>What happened</th><th>Date</th><th>Note</th></tr>${list.map(x => `<tr class="row" data-open="${x.id}"><td>${esc(x.name)}</td><td>${esc(x.serial)}</td><td>${esc(x.why)}</td><td>${esc(x.removedOn)}</td><td>${esc(x.note)}</td></tr>`).join('')}</table>` : '';
}
// stickers: QR labels for things big enough to take one, short text strips for tiny things
const TINY = ['SD card', 'Propellers', 'Motor', 'Fasteners (spare set)', 'Insulation tape', 'Lens cloth', 'USB-C cable', 'USB-B cable', 'Cable', 'Power & GNSS wire', 'Charger box wires', 'Transmitter antenna', 'Payload antenna', 'RAM', 'SSD'];
async function printStickers(id) {
  const h = A(id); if (!h) return;
  const parts = S.assets.filter(x => x.linked === h.id && KITS[x.type]).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const big = [h, ...parts.filter(x => !TINY.includes(x.partKind))], tiny = parts.filter(x => TINY.includes(x.partKind));
  const cards = [];
  for (const x of big) cards.push(`<div class="s"><img src="${await api.call('qr', `${S.base}/#/a/${x.id}`)}"><div><b>${esc(x.name)}</b><br>${esc(x.partKind || TYPES[x.type].label)}${x.serial ? '<br>S/N ' + esc(x.serial) : ''}<br><i>LATRICS</i></div></div>`);
  const html = `<html><head><meta charset="utf-8"><style>@page{size:A4;margin:10mm}body{font:9pt "Segoe UI",Arial,sans-serif;margin:0}h3{font-size:11pt;margin:4mm 0 2mm}p{margin:0 0 2mm;color:#555}
.g{display:flex;flex-wrap:wrap;gap:2mm}.s{width:60mm;height:28mm;border:0.3mm dashed #888;display:flex;align-items:center;gap:2mm;padding:1mm;box-sizing:border-box;break-inside:avoid;overflow:hidden}.s img{width:25mm;height:25mm}.s i{color:#c8231a;font-style:normal;font-weight:700}
.t{width:32mm;height:9mm;border:0.3mm dashed #888;display:flex;flex-direction:column;justify-content:center;align-items:center;font-size:6.5pt;break-inside:avoid;overflow:hidden;white-space:nowrap}</style></head><body>
<h3>QR stickers - ${esc(h.name)}</h3><p>Cut on the dotted lines. Print at 100% size (no "fit to page").</p><div class="g">${cards.join('')}</div>
${tiny.length ? `<h3>Small code strips</h3><p>For tiny items: stick on the pouch, cable or SD card case. Motors: stick on the arm under the motor, never on the motor or propeller blade.</p><div class="g">${tiny.map(x => `<div class="t"><b>${esc(x.name)}</b>${x.serial ? 'S/N ' + esc(x.serial) : esc(x.partKind)}</div>`).join('')}</div>` : ''}</body></html>`;
  await call('savePdf', { name: 'stickers-' + String(h.name).replace(/[^\w-]+/g, '_') + '.pdf', html });
}
// dispatch checklist: one row per component / battery / sensor of the drone, with its serial number
function addCompRows(chk, drone) {
  if (!drone || drone.type !== 'drone') return;
  S.assets.filter(x => x.linked === drone.id && ['dronepart', 'battery', 'sensor', 'dgps'].includes(x.type)).sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true })).forEach(x => {
    if (chk.items.some(i => i.id === x.name)) return;
    chk.items.push({ id: x.name, cat: 'Components & Serial Numbers', name: x.partKind || TYPES[x.type].label, req: '1', have: '', state: '', cond: '', remarks: x.serial ? 'S/N ' + x.serial : '' });
  });
}
const KITS = { dronepart: { host: 'drone', kinds: DRONE_PARTS }, pcpart: { host: 'pc', kinds: PC_PARTS }, accessory: { host: 'laptop', kinds: LAP_PARTS } };
const partType = hostType => hostType === 'drone' ? 'dronepart' : hostType === 'pc' ? 'pcpart' : 'accessory';
// a part is named after its computer: LAT-PC-01-MON, LAT-PC-01-RAM, LAT-PC-01-RAM2 ...
function partName(p) {
  const host = p.linked && A(p.linked); if (!host) return null;
  const base = host.name + '-' + (KITS[p.type].kinds[p.partKind] || 'OTH'), taken = new Set(S.assets.filter(x => x.id !== p.id).map(x => x.name));
  let n = base, i = 2; while (taken.has(n)) n = base + i++;
  return n;
}
const DISK_CODE = { HDD: 'HDD', SSD: 'SSD', 'External HDD': 'HDD', 'External SSD': 'SSD', NVMe: 'NVM', 'Pen drive': 'PD', 'SD card': 'SD', 'Micro SD card': 'MSD', 'Card reader': 'CR', Other: 'STG' };
// next free number, e.g. nextId('LIPL-SD-26-', 3) -> LIPL-SD-26-004
function nextId(prefix, width) {
  const used = S.assets.map(a => String(a.name || '')).filter(n => n.startsWith(prefix)).map(n => n.slice(prefix.length)).filter(n => /^\d+$/.test(n)).map(Number);
  return prefix + String(Math.max(0, ...used) + 1).padStart(width, '0');
}
const diskId = kind => nextId('LIPL-' + (DISK_CODE[kind] || 'STG') + '-' + String(new Date().getFullYear()).slice(2) + '-', 3);
function tabParts(h) {
  const t = partType(h.type), list = S.assets.filter(x => x.type === t && x.linked === h.id).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return `<div class="bar noprint"><select id="pk_kind" style="max-width:220px">${Object.keys(KITS[t].kinds).map(k => `<option>${k}</option>`).join('')}</select><input id="pk_model" placeholder="Brand / model" style="max-width:220px"><input id="pk_serial" placeholder="Serial number" style="max-width:220px"><select id="pk_from" style="max-width:240px" title="Take it out of stock"><option value="">Not from stock</option>${S.assets.filter(x => x.type === 'stock').map(x => `<option value="${x.id}">From stock: ${esc(x.name)} (${esc(x.qty)})</option>`).join('')}</select><button class="p" data-addpart="${h.id}">+ Add</button></div>
<div class="bar noprint">${h.type === 'drone' ? `<button data-stdparts="${h.id}">+ Add standard parts from checklist</button>` : ''}<button data-stickers="${h.id}">Print stickers (PDF)</button><button data-mkspares="${h.id}">Make spare stock list</button></div>
<p class="muted">The name is made from this item’s name, for example <b>${esc(h.name)}-${Object.values(KITS[t].kinds)[0]}</b>. Click a row to open it.</p>
<table><tr><th>Photo</th><th>Name</th><th>Item</th><th>Brand / model</th><th>Serial No.</th><th>Status</th><th>Spare in stock</th>${h.type === 'drone' ? '<th>Hours flown</th>' : ''}<th></th></tr>${list.map(x => `<tr class="row" data-open="${x.id}"><td>${(x.files || []).some(f => f.mime.startsWith('image/')) ? thumb(x) : `<button class="s" data-addphoto="${x.id}">Add photo</button>`}</td><td><b>${esc(x.name)}</b></td><td>${esc(x.partKind)}</td><td>${esc([x.brand, x.model].filter(Boolean).join(' '))}</td><td>${esc(x.serial)}</td><td>${badge(x.status)}</td><td>${spareCell(x.partKind)}</td>${h.type === 'drone' ? `<td>${partHours(x)}</td>` : ''}<td><button class="s" data-replace="${x.id}">Broken / replace</button></td></tr>`).join('') || '<tr><td colspan="10" class="muted">Nothing added yet</td></tr>'}</table>${oldParts(h)}${h.type === 'drone' ? linkedTable(h) : ''}`;
}
function linkedTable(h) {
  const list = S.assets.filter(x => x.linked === h.id && ['battery', 'sensor', 'dgps'].includes(x.type)).sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  return list.length ? `<h3>Batteries and sensors linked to this drone</h3><table><tr><th>Name</th><th>Item</th><th>Serial No.</th><th>Status</th></tr>${list.map(x => `<tr class="row" data-open="${x.id}"><td><b>${esc(x.name)}</b></td><td>${esc(TYPES[x.type].label)}</td><td>${esc(x.serial)}</td><td>${badge(x.status)}</td></tr>`).join('')}</table>` : '';
}
async function addPart(hostId) {
  const h = A(hostId); if (!h) return;
  const type = partType(h.type);
  const p = { id: await call('uid'), fitted: now(), type, linked: h.id, partKind: $('#pk_kind').value, model: $('#pk_model').value.trim(), serial: $('#pk_serial').value.trim(), group: h.group || '', status: h.status || 'In use', location: h.location || '', logs: [], files: [], checklist: [] };
  p.name = partName(p);
  const from = $('#pk_from').value;
  await persist(p); S.assets.push(p); await syncHost(p); if (from) await takeStock(from, 'Issued to ' + p.name); await reload(); render();
}
const STOCK_CATS = ['Electronics', 'PCB Board', 'Frame', '3D print Parts', 'Connectors', 'Screws', 'Wires & Cables', 'Other'];
const CHECK = {
  laptop: ['Body / screen', 'Keyboard & touchpad', 'Charger', 'Battery', 'Bag', 'Casing / cover', 'Mouse', 'Ports', 'Data backed up'],
  pc: ['Cabinet', 'Monitor', 'Keyboard', 'Mouse', 'Power cables', 'Ports', 'Data backed up'],
  drone: ['Airframe / body', 'Propellers', 'Motors', 'Gimbal & camera', 'Remote controller', 'Flight batteries', 'Charger', 'Landing gear', 'SD card', 'GPS module', 'Carrying case', 'Manuals / documents'],
  battery: ['Body (no swelling)', 'Connector', 'Label / ID'], sensor: ['Sensor body', 'Lens / cap', 'Cables', 'Mount', 'Case'],
  dgps: ['Base unit', 'Rover unit', 'Antenna', 'Tripod / pole', 'Cables', 'Battery', 'Case']
};
const F = (k, l, t = 'text', o) => ({ k, l, t, o });
const GRP = F('group', 'Group – client or team (only they can see this)');
const COMMON_END = [GRP, F('status', 'Status', 'select', STATUSES), F('location', 'Current location'), F('notes', 'Notes', 'area')];
const FIELDS = {
  pc: [F('name', 'PC name'), F('brand', 'Brand'), F('model', 'Model'), F('serial', 'Serial No.'), F('cpu', 'Processor'), F('ram', 'RAM'), F('disk', 'Storage size'), F('os', 'Operating system / software'), F('custodian', 'Used by'), ...COMMON_END],
  dronepart: [F('linked', 'Belongs to drone', 'host', 'drone'), F('partKind', 'Component', 'select', Object.keys(DRONE_PARTS)), F('name', 'Name'), F('brand', 'Brand'), F('model', 'Model'), F('serial', 'Serial No.'), F('capacity', 'Size / specs'), ...COMMON_END],
  pcpart: [F('linked', 'Belongs to PC', 'host', 'pc'), F('partKind', 'Part', 'select', Object.keys(PC_PARTS)), F('name', 'Name'), F('brand', 'Brand'), F('model', 'Model'), F('serial', 'Serial No.'), F('capacity', 'Size / specs'), ...COMMON_END],
  laptop: [F('name', 'Asset ID / name'), F('pcType', 'Type', 'select', ['Laptop', 'Tablet']), F('brand', 'Brand'), F('model', 'Model'), F('serial', 'Serial No.'), F('cpu', 'Processor'), F('ram', 'RAM'), F('disk', 'Storage size'), F('os', 'Operating system / software'), F('custodian', 'Used by'), ...COMMON_END],
  accessory: [F('linked', 'Belongs to laptop / tablet', 'host', 'laptop'), F('partKind', 'Accessory', 'select', Object.keys(LAP_PARTS)), F('name', 'Name'), F('brand', 'Brand'), F('model', 'Model'), F('serial', 'Serial No.'), F('capacity', 'Size / specs'), ...COMMON_END],
  drone: [F('name', 'Drone name'), F('category', 'Drone type', 'select', ['Inhouse', 'Client', 'Operational']), F('uin', 'UIN'), F('serial', 'Serial No'), F('model', 'Model'), F('owner', 'Client / owner'), F('date', 'Purchase / handover date', 'date'), F('extra', 'Payload / specs'), F('svcHours', 'Service every (flight hours)', 'number'), F('svcDays', 'Service every (days)', 'number'), F('uinExp', 'UIN / registration valid until', 'date'), F('insExp', 'Insurance valid until', 'date'), F('permExp', 'Flight permission valid until', 'date'), ...COMMON_END],
  battery: [F('name', 'Battery ID / name'), F('serial', 'Serial No'), F('model', 'Model'), F('extra', 'Capacity'), F('baseCycles', 'Existing cycle count', 'number'), F('linked', 'Linked drone', 'drone'), ...COMMON_END],
  sensor: [F('name', 'Name'), F('serial', 'Serial No'), F('model', 'Model'), F('linked', 'Linked drone', 'drone'), F('extra', 'Specs'), F('calExp', 'Calibration due on', 'date'), F('warExp', 'Warranty valid until', 'date'), ...COMMON_END],
  dgps: [F('name', 'Name'), F('serial', 'Serial No'), F('model', 'Model'), F('linked', 'Linked drone', 'drone'), F('extra', 'Specs'), F('calExp', 'Calibration due on', 'date'), F('warExp', 'Warranty valid until', 'date'), ...COMMON_END],
  box: [F('name', 'Box name / label'), GRP, F('location', 'Location'), F('notes', 'Notes', 'area')],
  storage: [F('name', 'Device ID'), F('driveType', 'Type', 'select', STORAGE_KINDS), F('brand', 'Brand'), F('capacity', 'Capacity'), F('serial', 'Serial No.'), F('casePouch', 'Case / pouch', 'select', ['None', 'Case', 'Pouch']), F('caseNote', 'Case / pouch ID or remark'), F('custodian', 'Project / Custodian'), F('status', 'Status', 'select', STORAGE_STATUS), F('dateTaken', 'Date taken', 'date'), F('dateReturn', 'Date of return', 'date'), F('location', 'Location / Remarks'), GRP, F('notes', 'Notes', 'area')],
  stock: [F('category', 'Category', 'select', STOCK_CATS), F('name', 'Item name'), F('qty', 'Quantity in stock', 'number'), F('unit', 'Unit (pcs, m …)'), F('minQty', 'Low-stock alert at', 'number'), F('qtyNote', 'Original quantity note (from sheet)'), F('location', 'Location / shelf'), GRP, F('notes', 'Notes', 'area')],
};
const fieldsOf = t => FIELDS[t] || [F('name', 'Name'), F('serial', 'Serial / ID'), F('model', 'Model'), F('qty', 'Quantity', 'number'), ...COMMON_END];

const A = id => S.assets.find(a => a.id === id) || (S.checks || []).find(a => a.id === id);
const P = id => S.projects.find(p => p.id === id);
const st = a => S.stats[a.id] || { flights: 0, hours: 0, out: 0, crashes: 0, cycles: 0, issues: [] };
const badge = s => `<span class="b ${s === 'Available' ? 'ok' : s === 'Damaged' || s === 'Lost' ? 'bad' : s ? 'warn' : ''}">${esc(s || '-')}</span>`;
const sevBadge = s => `<span class="b ${s === 'Critical' || s === 'High' ? 'bad' : s === 'Medium' ? 'warn' : ''}">${esc(s)}</span>`;
const IC = {
  monitor: '<path d="M3 12h4l2.5-7 4 14 2.5-7h5"/>',
  pcs: '<rect x="3" y="4" width="13" height="10" rx="1.5"/><path d="M9.500 14v4M6 19h7"/><rect x="18" y="4" width="3.500" height="15" rx="1"/>',
  laptops: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
  dash: '<path d="M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z"/>',
  drones: '<circle cx="5" cy="6" r="2.5"/><circle cx="19" cy="6" r="2.5"/><circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="18" r="2.5"/><rect x="9" y="9" width="6" height="6" rx="1.5"/><path d="M7 7.5l2 2M17 7.5l-2 2M7 16.5l2-2M17 16.5l-2-2"/>',
  batteries: '<rect x="2" y="8" width="17" height="9" rx="2"/><path d="M21 11v3M7 11.5v2M11 11.5v2"/>',
  sensors: '<path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  storage: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8" cy="12" r="2.5"/><path d="M14 10h5M14 14h5"/>',
  stock: '<path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10"/>',
  others: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  maint: '<path d="M14.7 6.3a4 4 0 00-5.4 5.1L3 17.7 6.3 21l6.3-6.3a4 4 0 005.1-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  pilots: '<circle cx="12" cy="7.5" r="3.5"/><path d="M5 21a7 7 0 0114 0M9.5 14.5L12 17l2.5-2.5"/>',
  checks: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M8.5 11l2 2 3.5-4M8.5 17h7"/>',
  boxes: '<path d="M3 8l9-5 9 5v9l-9 5-9-5zM3 8l9 5 9-5M12 13v9"/>',
  projects: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
  reports: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7"/>',
  team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0113 0M16 5a3.5 3.5 0 010 7M18 20a6.5 6.5 0 00-3-5.4"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 115 .3c0 1.7-2.5 2-2.5 3.7M12 17.5v.1"/>',
  out: '<path d="M10 17l5-5-5-5M15 12H3M13 4h7v16h-7"/>'
};
const svgI = (k, w) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"${w ? ` width="${w}" height="${w}"` : ''}>${IC[k] || IC.others}</svg>`;
const TYPE_IC = { checklist: 'checks', drone: 'drones', battery: 'batteries', sensor: 'sensors', dgps: 'sensors', storage: 'storage', stock: 'stock', box: 'boxes', pc: 'pcs', pcpart: 'pcs', laptop: 'laptops', accessory: 'laptops', dronepart: 'drones' };
const droneArt = (cls = '') => `<svg class="${cls}" viewBox="0 0 260 150" fill="none"><g stroke="#cfe8ff" stroke-width="5" stroke-linecap="round"><path d="M70 62L108 78M190 62L152 78M70 100L108 86M190 100L152 86"/></g>
<rect x="100" y="68" width="60" height="28" rx="12" fill="#eaf4ff"/><rect x="112" y="74" width="36" height="16" rx="8" fill="#d9291c"/><circle cx="130" cy="82" r="5" fill="#ff8a80"/><path d="M118 98l-6 14M142 98l6 14M108 112h14M138 112h14" stroke="#cfe8ff" stroke-width="4" stroke-linecap="round"/>
${[[56, 52], [204, 52], [56, 108], [204, 108]].map(([x, y]) => `<g><circle cx="${x}" cy="${y}" r="5" fill="#eaf4ff"/><ellipse class="rot" cx="${x}" cy="${y - 5}" rx="30" ry="4.5" fill="#ffffffcc"/></g>`).join('')}</svg>`;
const BRAND = `<div class="brand"><div class="bx"><img src="app-icon.png" alt="LATRICS"><div><b>Asset Tracker</b><small>BY LATRICS</small></div></div></div>`;
const thumb = a => { const f = (a.files || []).find(f => f.mime.startsWith('image/')); return f ? `<img class="photo" src="${f.data}">` : `<span class="timg">${svgI(TYPE_IC[a.type])}</span>`; };

async function reload() { S = await call('getState'); }
const ADMIN_ONLY = ['reports', 'team'];
function nav() {
  const pages = PAGES.filter(p => ROLE === 'admin' || (!ADMIN_ONLY.includes(p[0]) && !(ROLE === 'client' && ['monitor', 'checks', 'maint', 'pilots'].includes(p[0]))));
  $('#nav').innerHTML = BRAND + pages.map(([k, l]) => `${({ dash: '<div class="navh">Overview</div>', drones: '<div class="navh">Equipment</div>', monitor: '<div class="navh">Operations</div>', reports: '<div class="navh">Administration</div>', help: ROLE === 'admin' ? '' : '<div class="navh">Support</div>' })[k] || ''}<a data-nav="${k}" class="${view.page === k ? 'on' : ''}">${svgI(k)}<span>${l}${k === 'team' && REQUESTS && REQUESTS.length ? ' (' + REQUESTS.length + ')' : ''}</span></a>`).join('') + `<div class="sp"></div><a data-rep="signout">${svgI('out')}<span>Log out</span></a><div style="padding:8px 16px 0;font-size:11px;opacity:.6;position:relative">www.latrics.com · sales@latrics.com</div><div style="padding:6px 16px 4px;font-size:11px;opacity:.7">${esc(Cloud.email() || '')}<br>${esc(ROLE || '')}</div>`;
}
let lastKey = '';
function render() {
  nav();
  const m = $('#main'), key = view.page + '|' + view.id + '|' + view.tab, same = key === lastKey; lastKey = key;
  let html, bn = '';
  if (view.id && view.page === 'projects') { const p = P(view.id); html = projectDetail(p); bn = p ? banner(p.name, 'Project', 'drone') : ''; }
  else if (view.id) { const a = A(view.id); html = detail(a); bn = a ? banner(a.name, (TYPES[a.type] || {}).label || 'Item', ({ battery: 'battery', storage: 'disk', stock: 'stock', box: 'box', case: 'box', bag: 'box', gcp: 'box', survey: 'box', other: 'box', sensor: 'sensor', dgps: 'sensor', checklist: 'check' })[a.type] || 'drone') : ''; }
  else if (view.page === 'dash') html = myWork() + dash();
  else { html = ({ projects, reports, team, monitor: monitorPage, checks: checksPage, maint: maintPage, pilots: pilotsPage, storage: storagePage, stock: stockPage, help: () => helpPage() }[view.page]?.() || list(view.page)); const b = BANNER[view.page]; bn = b ? banner(b[0], b[1], b[2]) : ''; }
  m.classList.toggle('still', same); m.innerHTML = bn + html; if (!same) pageWipe();
  if (view.id && view.tab === 'qr') loadQR();
  applyRole();
  if (document.getElementById('herocv')) startHero();
  if (!same) document.querySelectorAll('.stat b[data-n]').forEach(b => { const t = parseFloat(b.dataset.n); if (!isFinite(t) || t === 0 || window.matchMedia('(prefers-reduced-motion:reduce)').matches) return; const dec = (b.dataset.n.split('.')[1] || '').length, t0 = performance.now(); (function f(now) { const k = Math.min(1, (now - t0) / 700), e = 1 - Math.pow(1 - k, 3); b.textContent = (t * e).toFixed(dec); if (k < 1) requestAnimationFrame(f); else b.textContent = b.dataset.n; })(t0); });
}
// Non-admins: read-only view. 'site' people may add history entries; 'client' people only view.
function chkZone() { if (ROLE !== 'site') return false; const a = view.id ? A(view.id) : null; if (a && a.type === 'checklist') return canWork(a.linked); return view.page === 'checks' && !view.id; }
function applyRole() {
  if (ROLE === 'admin') return;
  if (chkZone()) { document.querySelectorAll('#main [data-del],#main [data-delproj]').forEach(b => b.style.display = 'none'); if (MYWORK && !view.id) document.querySelectorAll('#main [data-chk^="new:"]').forEach(b => b.style.display = 'none'); return; }   // team members can fill checklists (not delete them)
  const keep = '[data-chk="newfor"],[data-pilot],[data-pl],[data-nav],[data-back],[data-tab],[data-open],[data-csv],[data-report],[data-qr-pdf],[data-seen],[data-helppdf],[data-proj],[data-log-add],[data-log-photo],[data-rep="storage-csv"],[data-rep="stock-csv"],[data-rep="monitor-csv"]';
  document.querySelectorAll('#main button').forEach(b => { if (!b.matches(keep)) b.style.display = 'none'; });
  if (ROLE !== 'site') document.querySelectorAll('#logform').forEach(f => f.style.display = 'none');
  document.querySelectorAll('#main input,#main select,#main textarea').forEach(el => {
    if (el.closest('#logform') || ['q', 'cat', 'stf', 'grpf'].includes(el.id)) return; el.disabled = true;
  });
  const cur = ROLE === 'site' && MYWORK && view.id && view.page !== 'projects' ? A(view.id) : null;
  if (cur && cur.type !== 'checklist') {
    const ok = canWork(cur.id);
    if (!ok) document.querySelectorAll('#main #logform,#main [data-chk="newfor"]').forEach(e => e.style.display = 'none');
    const bar = document.querySelector('#main .tabs');
    if (bar && !document.getElementById('wk_note')) bar.insertAdjacentHTML('beforebegin', '<p id="wk_note" class="muted">' + (ok ? 'You have work access to this item. It ends when you add a <b>Returned</b> entry.' : 'View only. Ask your admin for work access to add entries.') + '</p>');
  }
}
// ---------- team & clients (admin) ----------
let STAFF = [];
async function loadStaff() {
  if (ROLE === 'admin') {
    STAFF = (await Cloud.get('staff', '?select=email,role,groups&order=email')) || [];
    try { REQUESTS = (await Cloud.get('access_requests', '?select=email,name,team&order=created_at')) || []; } catch { REQUESTS = null; }
    try { WORK = (await Cloud.get('work_access', '?select=id,email,asset_id,given_at&closed_at=is.null&order=given_at')) || []; } catch { WORK = null; }
  } else { const r = (await Cloud.get('staff', '?select=groups')) || []; if (r.length) MYGROUPS = r[0].groups || [];
    try { MYWORK = new Set(((await Cloud.get('work_access', '?select=asset_id&closed_at=is.null')) || []).map(w => w.asset_id)); } catch { MYWORK = null; } }
}
const canWork = id => ROLE === 'admin' || !MYWORK || MYWORK.has(id);
function myWork() {
  if (ROLE !== 'site' || !MYWORK) return '';
  const items = S.assets.filter(a => MYWORK.has(a.id));
  return `<h3>My work (${items.length})</h3><div class="card">${items.length ? '<p class="muted">You can add entries for these. Add <b>Returned</b> when you finish each one.</p>' + tbl(items) : '<span class="muted">No work given to you now. You can view everything.</span>'}</div>`;
}
function workCard() {
  if (!WORK) return '<div class="card"><b>Work access is not set up yet.</b><p class="muted">Run sql/update_work_access.sql once in Supabase &gt; SQL Editor.</p></div>';
  const people = STAFF.filter(s => s.role === 'site');
  const items = S.assets.filter(a => a.type !== 'checklist' && a.type !== 'stock').sort((x, y) => (x.type + x.name).localeCompare(y.type + y.name));
  const types = [...new Set(items.map(a => a.type))];
  const nameOf = id => (S.assets.find(a => a.id === id) || {}).name || id;
  return `<div class="card"><h3 style="margin-top:0">Give work access</h3><p class="muted">The person can add entries only for the items you tick. Everything else is view only. Access to an item ends when a <b>Returned</b> entry is saved for it.</p>
<div class="form" style="grid-template-columns:1fr"><div><label>Person</label><select id="wk_who">${people.map(s => `<option>${esc(s.email)}</option>`).join('') || '<option value="">Add or approve a team member first</option>'}</select></div></div>
${types.map(t => `<details><summary><b>${esc((TYPES[t] || {}).label || t)}</b> (${items.filter(a => a.type === t).length})</summary><p><label><input type="checkbox" style="width:auto" data-wkall="${t}"> Select all</label></p>${items.filter(a => a.type === t).map(a => `<label style="display:block"><input type="checkbox" style="width:auto" data-wk="${a.id}" data-wkt="${t}"> ${esc(a.name)}</label>`).join('')}</details>`).join('')}
<div class="bar"><button class="p" data-team="give">Give access</button></div></div>
<div class="card"><h3 style="margin-top:0">Open work access (${WORK.length})</h3><table><tr><th>Person</th><th>Item</th><th>Given</th><th></th></tr>${WORK.map((w, i) => `<tr><td>${esc(w.email)}</td><td>${esc(nameOf(w.asset_id))}</td><td>${esc((w.given_at || '').slice(0, 10))}</td><td><button class="s d" data-team="end:${i}">Stop</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nobody has open access</td></tr>'}</table></div>`;
}
document.addEventListener('change', e => { const t = e.target.dataset && e.target.dataset.wkall; if (t) document.querySelectorAll('[data-wkt="' + t + '"]').forEach(c => c.checked = e.target.checked); });
function requestCard(roleSel) {
  if (!REQUESTS) return '<div class="card"><b>Access requests are not set up yet.</b><p class="muted">Run sql/update_access_requests.sql once in Supabase &gt; SQL Editor.</p></div>';
  return `<div class="card"><div class="bar"><b>Waiting for your approval (${REQUESTS.length})</b> <button class="s" data-team="ref">Refresh</button></div><table><tr><th>Name</th><th>Email</th><th>Role</th><th>Group</th><th></th></tr>
${REQUESTS.map((r, i) => `<tr><td>${esc(r.name)}</td><td>${esc(r.email)}</td><td>${roleSel('site', `data-rrole="${i}"`)}</td><td><input list="grps" data-rgroups="${i}" value="${esc(r.team)}"></td>
<td><button class="s p" data-team="ok:${i}">Approve</button> <button class="s d" data-team="no:${i}">Reject</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">No new requests</td></tr>'}</table></div>`;
}
let waitT;
async function waitingScreen() {
  const me = (Cloud.email() || '').toLowerCase();
  let req = null;
  try { req = ((await Cloud.get('access_requests', '?select=name,team&email=eq.' + encodeURIComponent(me))) || [])[0]; } catch { }
  const out = '<button id="w_out">Log out</button>';
  if (req) gate('Waiting for approval', `<p>Thank you, <b>${esc(req.name)}</b>. Your request for <b>${esc(req.team)}</b> was sent. You can start as soon as the admin approves it.</p><button class="p" id="w_re">Check again</button> ${out}`);
  else gate('Request access', `<p>You are logged in as <b>${esc(me)}</b>. Tell the admin who you are.</p><div class="form" style="grid-template-columns:1fr"><div><label>Your name</label><input id="w_name" maxlength="80"></div><div><label>Group / team / client name</label><input id="w_team" maxlength="80" placeholder="Latrics"></div><div><button class="p" id="w_send">Send request</button> ${out}</div></div>`);
  $('#w_out').onclick = () => { Cloud.signOut(); location.reload(); };
  if ($('#w_re')) $('#w_re').onclick = boot;
  if ($('#w_send')) $('#w_send').onclick = async () => {
    const name = $('#w_name').value.trim(), team = $('#w_team').value.trim();
    if (!name || !team) return alert('Enter your name and your group.');
    try { await Cloud.insert('access_requests', { email: me, name, team }); boot(); }
    catch (e) { alert('Could not send the request: ' + e.message + '\nPlease tell your admin.'); }
  };
  clearTimeout(waitT);
  const check = async () => { if (!Cloud.loggedIn()) return; if (await Cloud.role()) return boot(); waitT = setTimeout(check, 15000); };
  waitT = setTimeout(check, 15000);
}
const parseGroups = s => [...new Set(String(s || '').split(/[,;]/).map(x => x.trim()).filter(Boolean))];
function team() {
  const groups = [...new Set([...S.assets.map(a => a.group), ...S.projects.map(p => p.group)].filter(Boolean))].sort();
  const roleSel = (v, attr) => `<select ${attr}>${[['admin', 'Admin – full control'], ['site', 'Team member – view + add entries'], ['client', 'Client – view only']].map(([k, l]) => `<option value="${k}" ${v === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  return `<h2>Team &amp; Clients</h2>
<div class="card"><p>1. Add the person below (email + which <b>group</b> they can see). 2. Ask them to open <b>${esc(S.base)}/portal.html</b>, choose <b>Create account</b> with the same email, then log in. <b>Team members</b> see all items (view only) and change only the items you give them below. <b>Clients</b> see only items in their <b>Group</b>.</p>
<datalist id="grps">${groups.map(g => `<option value="${esc(g)}">`).join('')}</datalist></div>
${requestCard(roleSel)}
${workCard()}
<div class="card">
<div class="form"><div><label>Email</label><input id="t_email" type="email" placeholder="person@example.com"></div><div><label>Role</label>${roleSel('site', 'id="t_role"')}</div>
<div><label>Groups (comma separated)</label><input id="t_groups" list="grps" placeholder="Team Ravi, Client Sample Infra"></div><div><label>&nbsp;</label><button class="p" data-team="add">Add person</button></div></div></div>
<div class="card"><table><tr><th>Email</th><th>Role</th><th>Groups they can see</th><th></th></tr>
${STAFF.map((s, i) => `<tr><td>${esc(s.email)}</td><td>${roleSel(s.role, `data-trole="${i}"`)}</td><td><input list="grps" data-tgroups="${i}" value="${esc((s.groups || []).join(', '))}"></td>
<td><button class="s p" data-team="save:${i}">Save</button> ${s.email.toLowerCase() === (Cloud.email() || '').toLowerCase() ? '' : `<button class="s d" data-team="del:${i}">Remove</button>`}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No one yet</td></tr>'}</table></div>`;
}
async function teamAction(spec) {
  const [k, i] = spec.split(':');
  if (k === 'add') {
    const email = $('#t_email').value.trim().toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(email)) return alert('Enter a valid email.');
    const role = $('#t_role').value, groups = parseGroups($('#t_groups').value);
    if (role !== 'admin' && !groups.length) return alert('Enter at least one group, otherwise this person will see nothing.');
    await Cloud.upsert('staff', { email, role, groups });
  }
  if (k === 'ok') {
    const r = REQUESTS[+i], role = document.querySelector(`[data-rrole="${i}"]`).value, groups = parseGroups(document.querySelector(`[data-rgroups="${i}"]`).value);
    if (role !== 'admin' && !groups.length) return alert('Enter at least one group.');
    if (role === 'admin' && !confirm(r.email + ' will get FULL control. Continue?')) return;
    await Cloud.upsert('staff', { email: r.email, role, groups });
    await Cloud.delBy('access_requests', 'email', r.email);
  }
  if (k === 'no') { if (!confirm('Reject the request from ' + REQUESTS[+i].email + '?')) return; await Cloud.delBy('access_requests', 'email', REQUESTS[+i].email); }
  if (k === 'give') {
    const email = ($('#wk_who').value || '').toLowerCase(), ids = [...document.querySelectorAll('[data-wk]:checked')].map(c => c.dataset.wk);
    if (!email) return alert('Choose a person.');
    if (!ids.length) return alert('Tick at least one item.');
    const have = new Set((WORK || []).filter(w => w.email === email).map(w => w.asset_id));
    for (const asset_id of ids) if (!have.has(asset_id)) await Cloud.insert('work_access', { email, asset_id });
    alert('Access given.');
  }
  if (k === 'end') { const w = WORK[+i]; if (!confirm('Stop access for ' + w.email + '?')) return; await Cloud.delBy('work_access', 'id', w.id); }
  if (k === 'save') { const s = STAFF[+i]; await Cloud.upsert('staff', { email: s.email, role: document.querySelector(`[data-trole="${i}"]`).value, groups: parseGroups(document.querySelector(`[data-tgroups="${i}"]`).value) }); }
  if (k === 'del') { if (!confirm('Remove ' + STAFF[+i].email + '? They will lose access.')) return; await Cloud.delBy('staff', 'email', STAFF[+i].email); }
  await loadStaff(); render();
}

// ---------- dashboard ----------
function dash() {
  const ds = S.assets.filter(a => a.type === 'drone');
  const eq = S.assets.filter(a => a.type !== 'stock' && a.type !== 'checklist');
  const cnt = t => S.assets.filter(a => t.includes(a.type)).length;
  const hrs = ds.reduce((s, a) => s + st(a).hours, 0), fl = ds.reduce((s, a) => s + st(a).flights, 0);
  const out = eq.filter(a => a.status === 'In use' || a.status === 'Allocated');
  const iss = eq.filter(a => st(a).issues.length || a.status === 'Damaged' || a.status === 'Under service');
  const kpi = (c, l, n, s) => `<div class="kpi ${c}"><span>${l}</span><b>${n}</b><small>${s}</small></div>`;
  const cat = (page, l, n, sub) => `<div class="cat" data-nav="${page}"><i>${svgI(page)}</i><div><b>${n}</b><span>${l}${sub ? ' · ' + sub : ''}</span></div></div>`;
  const low = S.assets.filter(a => a.type === 'stock' && ['Low stock', 'Out of stock'].includes(stockState(a))).length;
  return pageHead('Dashboard', 'Where your equipment is and what needs attention.') + `<div class="kpis">
${kpi('n', 'Total equipment', eq.length, 'all categories')}${kpi('g', 'Available', eq.filter(a => a.status === 'Available').length, 'ready to use')}${kpi('a', 'Out / in use', out.length, 'with a person or site')}${kpi('r', 'Needs attention', iss.length, 'damaged, missing or in service')}</div>
<h3>Equipment</h3><div class="cats">${cat('drones', 'Drones', ds.length)}${cat('batteries', 'Batteries', cnt(['battery']))}${cat('sensors', 'Sensors & DGPS', cnt(['sensor', 'dgps']))}${cat('storage', 'Hard disks', cnt(['storage']))}${cat('pcs', 'PCs', cnt(['pc']))}${cat('laptops', 'Laptops & tablets', cnt(['laptop']))}${cat('boxes', 'Drone boxes', cnt(['box']))}${cat('others', 'Other assets', cnt(['case', 'gcp', 'bag', 'survey', 'other']))}${cat('stock', 'Parts & stock', cnt(['stock']), low ? low + ' low' : '')}</div>
<h3>Flight activity</h3><div class="strip"><div><b>${fl}</b><span>Flights</span></div><div><b>${hrs.toFixed(1)}</b><span>Flight hours</span></div><div><b>${ds.reduce((s, a) => s + st(a).out, 0)}</b><span>Times taken outside</span></div><div><b>${ds.reduce((s, a) => s + st(a).crashes, 0)}</b><span>Crashes</span></div><div><b>${S.assets.reduce((s, a) => s + st(a).issues.filter(i => i.sev === 'High' || i.sev === 'Critical').length, 0)}</b><span>High / critical issues</span></div></div>
${alertsCard()}<h3>Currently out / allocated (${out.length})</h3><div class="card">${tbl(out)}</div>
<h3>Needs attention (${iss.length})</h3><div class="card">${tbl(iss, true)}</div>
<h3>Recent activity ${seenCount() ? `<span class="b warn">${seenCount()} new since your last visit</span>` : ''}</h3><div class="card">${activity()}</div>
<h3>Projects</h3><div class="card">${S.projects.length ? S.projects.map(p => `<a style="cursor:pointer;color:var(--pri)" data-proj="${p.id}">${esc(p.name)}</a> – ${(p.assets || []).length} assets`).join('<br>') : '<span class="muted">No projects yet</span>'}</div>`;
}
const lastSeen = () => lsGet('di_seen') || '1970-01-01T00:00:00Z';
const seenCount = () => (S.logs || []).filter(l => l.created_at > lastSeen()).length;
function activity() {
  const rows = [...(S.logs || [])].sort((x, y) => (y.created_at || '').localeCompare(x.created_at || '')).slice(0, 20);
  if (!rows.length) return '<span class="muted">No activity yet</span>';
  return `<table><tr><th>When</th><th>Asset</th><th>Entry</th><th>By</th><th>Details</th></tr>${rows.map(l => { const a = A(l.asset_id); return `<tr class="row" data-open="${l.asset_id}" ${l.created_at > lastSeen() ? 'style="background:#fff8e6"' : ''}><td>${esc((l.created_at || '').slice(0, 16).replace('T', ' '))}</td><td>${esc(a?.name || '?')}</td><td>${KINDS[l.kind] || l.kind}${l.crashed ? ' <span class="b bad">crashed</span>' : ''}</td><td>${esc(l.created_by || 'public')}</td><td>${esc([l.hours && l.hours + ' h', l.severity && 'Severity: ' + l.severity, l.location, l.pilot, l.notes].filter(Boolean).join(' · '))}</td></tr>`; }).join('')}</table>
<p><button class="s" data-seen="1">Mark all as seen</button></p>`;
}
function tbl(items, issues) {
  if (!items.length) return '<span class="muted">Nothing</span>';
  return `<table><tr><th></th><th>Name</th><th>Type</th><th>Status</th><th>${issues ? 'Issues' : 'Location'}</th></tr>${items.map(a => `<tr class="row" data-open="${a.id}"><td>${thumb(a)}</td><td>${esc(a.name)}</td><td>${TYPES[a.type].label}</td><td>${badge(a.status)}</td><td>${issues ? esc(st(a).issues.map(i => i.name + ' (' + i.state + (i.sev ? ', ' + i.sev : '') + ')').join(', ')) : esc(a.location || '')}</td></tr>`).join('')}</table>`;
}

// battery summary: cycles, last used, which drone(s)
function battInfo(a) {
  const cy = (a.logs || []).filter(l => l.kind === 'cycle');
  const last = cy.reduce((m, l) => (l.ts || '') > m ? (l.ts || '') : m, '');
  const by = {};
  cy.forEach(l => { const m = /\bon (.+)$/.exec(l.notes || ''); if (m) by[m[1].trim()] = (by[m[1].trim()] || 0) + 1; });
  const lk = a.linked && S.assets.find(x => x.id === a.linked);
  if (lk && !Object.keys(by).length) by[lk.name] = 0;
  const drones = Object.entries(by).sort((x, y) => y[1] - x[1]);
  return { cycles: st(a).cycles, last: last ? last.slice(0, 10) : '', drones, main: drones[0] ? drones[0][0] : '' };
}
const battDrones = b => b.drones.map(([n, c]) => esc(n) + (c ? ' (' + c + ')' : '')).join(', ');

// ---------- list ----------
function list(page) {
  const types = PAGE_TYPES[page]; if (!types) return '';
  let items = S.assets.filter(a => types.includes(a.type));
  const q = view.q.toLowerCase();
  if (q) items = items.filter(a => JSON.stringify([a.name, a.uin, a.serial, a.model, a.brand, a.partKind, a.custodian, a.owner, a.location, a.notes]).toLowerCase().includes(q));
  if (view.cat) items = items.filter(a => a.category === view.cat);
  if (view.st) items = items.filter(a => a.status === view.st);
  if (view.grp) items = items.filter(a => (a.group || '') === (view.grp === '(none)' ? '' : view.grp));
  const groups = [...new Set(S.assets.map(a => a.group).filter(Boolean))].sort();
  if (page === 'pcs' || page === 'laptops') items = [...items].sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  const isD = page === 'drones', isB = page === 'batteries';
  const label = PAGES.find(p => p[0] === page)[1];
  return `<h2>${label}</h2><div class="bar"><input type="search" id="q" placeholder="Search…" value="${esc(view.q)}">
${isD ? `<select id="cat"><option value="">All types</option>${['Inhouse', 'Client', 'Operational'].map(c => `<option ${view.cat === c ? 'selected' : ''}>${c}</option>`).join('')}</select>` : ''}
<select id="grpf"><option value="">All groups</option>${[...groups, '(none)'].map(g => `<option ${view.grp === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>
<select id="stf"><option value="">All status</option>${STATUSES.map(c => `<option ${view.st === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
${types.length > 1 ? `<select id="newtype">${types.map(t => `<option value="${t}">${TYPES[t].label}</option>`).join('')}</select>` : `<input type="hidden" id="newtype" value="${types[0]}">`}
<button class="p" data-new="1">+ Add</button><span class="muted">${items.length} item(s)</span></div>
<div class="card"><table><tr><th></th><th>Name</th>${isD ? '<th>Type</th><th>UIN</th>' : ''}<th>Serial</th><th>${isB ? 'Cycles' : isD ? 'Flights / Hrs' : 'Model'}</th>${isB ? '<th>Last used</th><th>Drone (cycles)</th>' : ''}<th>Status</th><th>Issues</th></tr>
${items.map(a => `<tr class="row" data-open="${a.id}"><td>${thumb(a)}</td><td><b>${esc(a.name)}</b>${['sensors', 'others', 'pcs', 'laptops'].includes(page) ? `<br><span class="muted">${esc(a.partKind || (a.type === 'laptop' && a.pcType) || TYPES[a.type].label)}</span>` : ''}</td>${isD ? `<td>${esc(a.category)}</td><td>${esc(a.uin)}</td>` : ''}<td>${esc(a.serial)}</td>
<td>${isB ? `<span class="b ${st(a).cycles >= BATT_MAX ? 'bad' : st(a).cycles >= BATT_WARN ? 'warn' : ''}">${st(a).cycles}</span>` : isD ? st(a).flights + ' / ' + st(a).hours + ' h' : esc(a.model)}</td>${isB ? (b => `<td>${b.last}</td><td>${battDrones(b)}</td>`)(battInfo(a)) : ''}<td>${badge(a.status)}</td><td>${st(a).issues.length ? `<span class="b bad">${st(a).issues.length}</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">No items. Click “+ Add”.</td></tr>'}</table></div>`;
}

// ---------- detail ----------
function detail(a) {
  if (!a) { view.id = null; return view.page === 'checks' ? checksPage() : list(view.page); }
  if (a.type === 'checklist') return checkDetail(a);
  const tabs = [['details', 'Details'], ['checklist', 'Checklist'], ['logs', 'History / Logs'], ['files', 'Photos & Docs'], ['qr', 'QR code']];
  if (a.type === 'box') tabs.splice(1, 2, ['contents', 'Box contents'], ['logs', 'History / Logs']);
  if (a.type === 'stock') tabs.splice(1, 1);
  if (a.type === 'pc') tabs.splice(1, 0, ['parts', 'Components & accessories']);
  if (a.type === 'laptop') tabs.splice(1, 0, ['parts', 'Accessories']);
  if (a.type === 'drone') tabs.splice(1, 0, ['parts', 'Components & serial numbers']);
  if (view.tab === 'parts' && !['pc', 'laptop', 'drone'].includes(a.type)) view.tab = 'details';
  if (a.type === 'stock' && view.tab === 'checklist') view.tab = 'details';
  const s = st(a);
  return `<div class="bar"><button data-back="1">← Back</button><h2 style="margin:0">${esc(a.name)}</h2>${a.type === 'stock' ? stockBadge(a) : a.type === 'storage' ? storageBadge(a.status) : badge(a.status)}<span style="flex:1"></span>
${['drone', 'battery', 'storage', 'box', 'sensor', 'dgps'].includes(a.type) ? `<button data-chk="newfor">+ Dispatch checklist</button>` : ''}<button data-csv="${a.id}">Excel (CSV)</button><button data-report="${a.id}">PDF report</button><button class="d" data-del="${a.id}">Delete</button></div>
${a.type === 'drone' ? `<div class="grid" style="margin-bottom:14px"><div class="stat"><b>${s.flights}</b><span>Flights</span></div><div class="stat"><b>${s.hours}</b><span>Flight hours</span></div><div class="stat"><b>${s.out}</b><span>Times outside</span></div><div class="stat"><b>${s.crashes}</b><span>Crashes</span></div><div class="stat"><b>${s.issues.length}</b><span>Missing / damaged</span></div></div>` : ''}
${a.type === 'stock' ? `<div class="card noprint"><div class="bar" style="margin:0"><div class="stat" style="min-width:120px"><b>${qn(a) === null ? '?' : qn(a)}</b><span>${esc(a.unit || 'pcs')} in stock</span></div><input id="stkamt" type="number" min="0" step="any" value="1" style="width:90px"><input id="stknote" placeholder="Note (project / reason)" style="max-width:260px"><button class="p" data-stk="in">+ Add stock</button><button data-stk="out">− Use / remove</button></div></div>` : ''}
${a.type === 'battery' ? `<div class="grid" style="margin-bottom:14px"><div class="stat"><b>${s.cycles}</b><span>Charge cycles</span></div><div class="stat"><b>${battInfo(a).last || '–'}</b><span>Last used</span></div><div class="stat"><b style="font-size:15px">${battDrones(battInfo(a)) || '–'}</b><span>Used with drone (cycles)</span></div><div class="stat"><b>${s.issues.length + (a.logs || []).filter(l => l.kind === 'damage').length}</b><span>Damage records</span></div></div>` : ''}
<div class="tabs">${tabs.map(([k, l]) => `<a data-tab="${k}" class="${view.tab === k ? 'on' : ''}">${l}</a>`).join('')}</div>
<div class="card">${{ details: tabDetails, checklist: tabCheck, logs: tabLogs, files: tabFiles, qr: tabQR, contents: tabContents, parts: tabParts }[view.tab](a)}</div>`;
}
function tabDetails(a) {
  return `<div class="form">${fieldsOf(a.type).map(f => {
    const v = a[f.k] ?? '', id = `data-f="${f.k}"`;
    if (f.t === 'select') return `<div><label>${f.l}</label><select ${id}>${[...new Set(['', ...f.o, v])].map(o => `<option ${o === v ? 'selected' : ''}>${o}</option>`).join('')}</select></div>`;
    if (f.t === 'drone') return `<div><label>${f.l}</label><select ${id}><option value=""></option>${S.assets.filter(x => x.type === 'drone').map(d => `<option value="${d.id}" ${d.id === v ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div>`;
    if (f.t === 'host') return `<div><label>${f.l}</label><select ${id}><option value=""></option>${S.assets.filter(x => x.type === f.o).map(h => `<option value="${h.id}" ${h.id === v ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}</select></div>`;
    if (f.t === 'area') return `<div class="w"><label>${f.l}</label><textarea rows="3" ${id}>${esc(v)}</textarea></div>`;
    return `<div><label>${f.l}</label><input type="${f.t}" value="${esc(v)}" ${id}></div>`;
  }).join('')}</div><p class="muted">Changes save automatically.</p>`;
}
function tabCheck(a) {
  const c = a.checklist || [];
  return `<div class="bar noprint"><button data-ck-add="1">+ Add item</button><button data-ck-allok="1">Mark all OK</button><button class="p" data-ck-record="1">Record inspection in history</button></div>
<table><tr><th>Item</th><th style="width:170px">Serial No.</th><th style="width:150px">Condition</th><th style="width:110px">Severity</th><th>Note</th><th style="width:130px">Photo</th><th></th></tr>
${c.map((x, i) => `<tr><td><input data-ck="${i}:name" value="${esc(x.name)}">${x.partName ? `<br><span class="muted">${esc(x.partName)}</span>` : ''}</td><td><input data-ck="${i}:serial" value="${esc(x.serial || '')}" placeholder="Serial number"></td>
<td><select data-ck="${i}:state">${['pending', 'ok', 'missing', 'damaged'].map(o => `<option ${o === x.state ? 'selected' : ''}>${o}</option>`).join('')}</select></td>
<td><select data-ck="${i}:sev">${['', 'Low', 'Medium', 'High', 'Critical'].map(o => `<option ${o === (x.sev || '') ? 'selected' : ''}>${o}</option>`).join('')}</select></td>
<td><input data-ck="${i}:note" value="${esc(x.note || '')}" placeholder="Details"></td>
<td>${x.photo ? `<img class="photo" src="${x.photo}" data-ck-view="${i}"> <button class="s" data-ck-photo-del="${i}">✕</button>` : x.part && A(x.part) && (A(x.part).files || []).some(f => f.mime.startsWith('image/')) ? thumb(A(x.part)) : `<button class="s" data-ck-photo="${i}">Add photo</button>`}</td>
<td><button class="s d" data-ck-del="${i}">✕</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No checklist items</td></tr>'}</table>`;
}
const KINDS = { flight: 'Flight', out: 'Taken outside', in: 'Returned', service: 'Service', delivery: 'Delivered to client', handover: 'Handover', damage: 'Damage / missing', cycle: 'Battery charge cycle', inspection: 'Inspection', note: 'Note', stockin: 'Stock added', stockout: 'Stock used / removed' };
let PENDING_PHOTO = '';
function tabLogs(a) {
  const kinds = a.type === 'stock' ? ['note'] : a.type === 'battery' ? ['cycle', 'out', 'in', 'damage', 'note'] : a.type === 'drone' ? ['flight', 'out', 'in', 'service', 'delivery', 'handover', 'damage', 'note'] : ['out', 'in', 'service', 'damage', 'note'];
  const logs = [...(a.logs || [])].reverse();
  const fno = {}; let fn = 0, cum = 0;
  [...(a.logs || [])].sort((x, y) => (x.ts || '').localeCompare(y.ts || '')).forEach(l => { if (l.kind === 'flight') { fn++; cum += parseFloat(l.hours) || 0; fno[l.id] = { n: fn, cum: cum.toFixed(2) }; } });
  return `<div class="form noprint" id="logform"><div><label>Date / time</label><input type="datetime-local" id="l_ts" value="${now()}"></div>
<div><label>Type</label><select id="l_kind">${kinds.map(k => `<option value="${k}">${KINDS[k]}</option>`).join('')}</select></div>
<div><label>Flight hours</label><input id="l_hours" type="number" step="0.01"></div><div><label>Place / site</label><input id="l_location"></div>
<div><label>Pilot / person</label><input id="l_pilot"></div><div><label>Project</label><select id="l_project"><option value=""></option>${S.projects.map(p => `<option>${esc(p.name)}</option>`).join('')}</select></div>
<div><label>Issue severity (for damage / missing)</label><select id="l_sev"><option value=""></option><option>Low</option><option>Medium</option><option>High</option><option>Critical</option></select></div>
<div><label>&nbsp;</label><label style="color:var(--ink)"><input type="checkbox" id="l_crashed" style="width:auto"> Crashed</label></div>
<div class="w"><label>Notes (service time, delivery time, missing/damaged items…)</label><textarea id="l_notes" rows="2"></textarea></div>
<div><label>Photo (condition / damage)</label><button data-log-photo="1" id="l_photobtn">&#128247; Take / choose photo</button> <span id="l_photoname" class="muted"></span></div>
<div><button class="p" data-log-add="1">Add entry</button></div></div>
<h3>History (${logs.length})</h3><table><tr><th>When</th><th>Type</th><th>Flight No</th><th>Hours</th><th>Total hrs</th><th>Severity</th><th>Place</th><th>Pilot</th><th>Project</th><th>Notes</th><th>By</th><th></th></tr>
${logs.map(l => `<tr><td>${esc((l.ts || '').replace('T', ' '))}</td><td>${KINDS[l.kind] || l.kind}${l.via ? ' <span class="b">phone</span>' : ''}${l.crashed ? ' <span class="b bad">crashed</span>' : ''}</td><td>${fno[l.id] ? '#' + fno[l.id].n : ''}</td><td>${esc(l.hours || '')}</td><td>${fno[l.id]?.cum ?? ''}</td><td>${l.severity ? sevBadge(l.severity) : ''}</td><td>${esc(l.location || '')}</td><td>${esc(l.pilot || '')}</td><td>${esc(l.project || '')}</td><td>${esc(l.notes || '')}${l.photo ? ` <a href="${esc(l.photo)}" target="_blank" rel="noopener"><img src="${esc(l.photo)}" style="height:44px;border-radius:6px;vertical-align:middle;margin-left:4px"></a>` : ''}</td><td>${esc(l.created_by || '')}</td><td><button class="s d" data-log-del="${l.id}">✕</button></td></tr>`).join('') || '<tr><td colspan="12" class="muted">No history yet</td></tr>'}</table>`;
}
function tabFiles(a) {
  const f = a.files || [];
  return `<div class="bar"><button class="p" data-file-add="1">+ Add photos / documents</button></div><div class="thumbs">${f.map((x, i) => `<div>${x.mime.startsWith('image/') ? `<img src="${x.data}" data-file-open="${i}" style="cursor:pointer">` : `<div style="font-size:34px">📄</div>`}<br>${esc(x.name)}<br><button class="s" data-file-open="${i}">Open</button> <button class="s d" data-file-del="${i}">✕</button></div>`).join('') || '<span class="muted">No files attached</span>'}</div>`;
}
function tabContents(a) {
  const c = new Set(a.contents || []);
  const others = S.assets.filter(x => x.id !== a.id && x.type !== 'box');
  return `<p class="muted">Tick everything that sits in this box. Scanning the box QR shows all of it live.</p><div class="pick">${others.map(x => `<label><input type="checkbox" data-content="${x.id}" ${c.has(x.id) ? 'checked' : ''}> ${esc(x.name)} <span class="muted">(${TYPES[x.type].label})</span></label>`).join('') || '<span class="muted">Add assets first</span>'}</div>`;
}
// QR with the LATRICS logo in the centre (QR uses the highest error correction so it still scans).
// To use your real logo: save it as  src/latrics-logo.png  (square, transparent or white background) and rebuild.
const LOGO_SVG = 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="22" fill="#0b2a4a"/><g stroke="#38b6ff" stroke-width="5" fill="none" stroke-linecap="round"><circle cx="30" cy="30" r="13"/><circle cx="90" cy="30" r="13"/><path d="M40 40l14 14M80 40L66 54"/></g><rect x="48" y="50" width="24" height="14" rx="6" fill="#fff"/><text x="60" y="94" text-anchor="middle" font-family="Segoe UI,Arial" font-weight="800" font-size="19" fill="#fff" letter-spacing="1">LATRICS</text></svg>`);
const loadImg = src => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
// Centre badge icons per item type (drawn in LATRICS red)
const QR_ICON = { drone: ['drones', 'DRONE'], battery: ['batteries', 'BATTERY'], sensor: ['sensors', 'SENSOR'], dgps: ['sensors', 'DGPS'], storage: ['storage', 'DISK'], stock: ['stock', 'STOCK'], box: ['boxes', 'BOX'], project: ['projects', 'PROJECT'], pc: ['pcs', 'PC'], pcpart: ['pcs', 'PC PART'], laptop: ['laptops', 'LAPTOP'], accessory: ['laptops', 'ACCESSORY'], dronepart: ['drones', 'DRONE PART'] };
const iconImg = (k) => loadImg('data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="240" height="240" fill="none" stroke="#DA291C" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${IC[k] || IC.others}</svg>`));
// QR label: a dark LATRICS badge with a gradient QR (rounded dots), round centre badge showing the item's icon,
// logo, item name and "scan for live details". The QR itself only holds the item's address, so it never goes out of date.
async function brandQR(modUrl, fallback, type, info) {
  try {
    info = info || {};
    const q = await loadImg(modUrl); if (!q) return fallback;
    const W = 800, H = 1000, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    const RED = '#c8231a', INK = '#0f172a', GREY = '#64748b', FONT = '"Segoe UI",Arial,sans-serif';
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
    x.strokeStyle = INK; x.lineWidth = 4; x.strokeRect(2, 2, W - 4, H - 4);
    x.fillStyle = RED; x.fillRect(4, 4, W - 8, 16);
    const full = await loadImg('latrics-logo-full.png');
    if (full) { const lh = 58, lw = Math.min(330, full.width * lh / full.height); x.drawImage(full, 48, 52, lw, lw * full.height / full.width); }
    const lab = (QR_ICON[type] || [0, String(type || 'ITEM').toUpperCase()])[1];
    x.font = '700 24px ' + FONT; x.textBaseline = 'middle'; x.textAlign = 'center';
    const cw = x.measureText(lab).width + 36; x.strokeStyle = INK; x.lineWidth = 3; x.strokeRect(W - 48 - cw, 58, cw, 46); x.fillStyle = INK; x.fillText(lab, W - 48 - cw / 2, 82);
    x.fillStyle = '#e2e8f0'; x.fillRect(48, 136, W - 96, 2);
    // plain black modules with a wide white margin: scans reliably and prints well
    const cell = Math.floor(600 / q.width), QS = cell * q.width;
    x.imageSmoothingEnabled = false; x.drawImage(q, (W - QS) / 2, 164 + (600 - QS) / 2, QS, QS); x.imageSmoothingEnabled = true;
    const line = (t, y, size, weight, color) => { let z = size; do { x.font = weight + ' ' + z + 'px ' + FONT; z -= 2; } while (x.measureText(t).width > W - 110 && z > 18); x.fillStyle = color; x.fillText(t, W / 2, y); };
    line(String(info.name || ''), 822, 54, '700', INK);
    if (info.sub) line(String(info.sub), 874, 28, '400', GREY);
    x.fillStyle = INK; x.fillRect(4, 916, W - 8, 80);
    line('Scan to view live details  ·  LATRICS Asset Tracker', 956, 26, '600', '#fff');
    return c.toDataURL('image/png');
  } catch (e) { return fallback; }
}
const qrImg = async (kind, id) => {
  const url = `${S.base}/#/${kind}/${id}`, o = kind === 'a' ? A(id) : P(id), type = kind === 'p' ? 'project' : o && o.type;
  return brandQR(await api.call('qrm', url), await api.call('qr', url), type, { name: o && o.name, sub: o ? (o.uin || o.serial || o.client || id) : id });
};
function tabQR(a) {
  return `<div class="qr"><img id="qrimg" alt="QR"><h3>${esc(a.name)}</h3><p class="muted" id="qrurl"></p>
<p class="muted">Scan with any phone camera, from anywhere, to see live details. Staff can log in on that page to add entries.</p>
<button class="p" data-qr-pdf="1">Save printable label (PDF)</button></div>`;
}
async function loadQR() {
  const kind = view.page === 'projects' ? 'p' : 'a';
  const img = await qrImg(kind, view.id); const el = $('#qrimg'); if (!el) return;
  el.src = img; $('#qrurl').textContent = 'ID: ' + view.id;
}

// ---------- projects ----------
function projects() {
  return `<h2>Projects</h2><div class="bar"><button class="p" data-newproj="1">+ New project</button></div><div class="card"><table><tr><th>Project</th><th>Client</th><th>Dates</th><th>Assets</th></tr>
${S.projects.map(p => `<tr class="row" data-proj="${p.id}"><td><b>${esc(p.name)}</b></td><td>${esc(p.client)}</td><td>${esc(p.start || '')} → ${esc(p.end || '')}</td><td>${(p.assets || []).length}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No projects yet</td></tr>'}</table></div>`;
}
function projectDetail(p) {
  if (!p) { view.id = null; return projects(); }
  const set = new Set(p.assets || []);
  const fl = (k, l, t = 'text') => `<div><label>${l}</label><input type="${t}" data-pf="${k}" value="${esc(p[k] ?? '')}"></div>`;
  const tabs = [['details', 'Details & allocation'], ['qr', 'Project QR']];
  return `<div class="bar"><button data-back="1">← Back</button><h2 style="margin:0">${esc(p.name)}</h2><span style="flex:1"></span><button class="d" data-delproj="${p.id}">Delete</button></div>
<div class="tabs">${tabs.map(([k, l]) => `<a data-tab="${k}" class="${view.tab === k ? 'on' : ''}">${l}</a>`).join('')}</div>
<div class="card">${view.tab === 'qr' ? tabQR(p) : `<div class="form">${fl('name', 'Project name')}${fl('client', 'Client')}${fl('group', 'Group – client or team (only they can see this)')}${fl('start', 'Start', 'date')}${fl('end', 'End', 'date')}${fl('payload', 'Payload (differs per project)')}${fl('batteries', 'Battery count needed', 'number')}
<div class="w"><label>Notes</label><textarea rows="3" data-pf="notes">${esc(p.notes || '')}</textarea></div></div>
<h3>Allocated drones &amp; assets</h3><div class="pick">${S.assets.filter(a => a.type !== 'box' && a.type !== 'stock').map(a => `<label><input type="checkbox" data-palloc="${a.id}" ${set.has(a.id) ? 'checked' : ''}> ${esc(a.name)} <span class="muted">(${TYPES[a.type].label})</span></label>`).join('')}</div>`}</div>`;
}

// ---------- hard disks & storage (register) ----------
const capTB = c => { const m = /([\d.]+)\s*(tb|gb)/i.exec(String(c || '')); return m ? (/tb/i.test(m[2]) ? +m[1] : +m[1] / 1000) : 0; };
const storageBadge = s => `<span class="b ${s === 'Available' || s === 'Spare' ? 'ok' : s === 'Damaged' || s === 'Lost' ? 'bad' : s ? 'warn' : ''}">${esc(s || '-')}</span>`;
function storagePage() {
  const all = S.assets.filter(a => a.type === 'storage'), q = view.q.toLowerCase();
  let items = all;
  if (q) items = items.filter(a => JSON.stringify([a.name, a.driveType, a.brand, a.capacity, a.serial, a.custodian, a.location, a.notes]).toLowerCase().includes(q));
  if (view.cat) items = items.filter(a => a.driveType === view.cat);
  if (view.st) items = items.filter(a => a.status === view.st);
  const stat = (n, l) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`;
  const kinds = [...new Set([...STORAGE_KINDS, ...all.map(a => a.driveType).filter(Boolean)])];
  const sts = [...new Set([...STORAGE_STATUS, ...all.map(a => a.status).filter(Boolean)])];
  const tb = all.reduce((s, a) => s + capTB(a.capacity), 0);
  return `<h2>Hard Disks &amp; Storage</h2><div class="grid" style="margin-bottom:14px">${stat(all.length, 'Total devices')}${stat(all.filter(a => /HDD$/i.test(a.driveType || '')).length, 'HDD')}${stat(all.filter(a => /SSD$|NVMe/i.test(a.driveType || '')).length, 'SSD')}${stat(all.filter(a => /pen|sd card|memory/i.test(a.driveType || '')).length, 'Pen drive / SD')}${stat(tb.toFixed(1) + ' TB', 'Total capacity')}${stat(all.filter(a => a.status === 'In use' || a.status === 'Active').length, 'In use / active')}${stat(all.filter(a => a.status === 'Spare').length, 'Spare')}${stat(all.filter(a => /site/i.test(a.location || '')).length, 'On site')}</div>
<div class="bar"><input type="search" id="q" placeholder="Search ID, brand, serial, custodian…" value="${esc(view.q)}">
<select id="cat"><option value="">All types</option>${kinds.map(c => `<option ${view.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
<select id="stf"><option value="">All status</option>${sts.map(c => `<option ${view.st === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
<input type="hidden" id="newtype" value="storage"><select id="newkind" title="Type of the new device">${STORAGE_KINDS.map(k => `<option>${k}</option>`).join('')}</select><button class="p" data-new="1">+ Add device</button><button data-rep="storage-csv">Export Excel (CSV)</button><span class="muted">${items.length} device(s)</span></div>
<div class="card"><table><tr><th>Device ID</th><th>Type</th><th>Brand</th><th>Capacity</th><th>Serial No.</th><th>Case / pouch</th><th>Project / Custodian</th><th>Status</th><th>Taken</th><th>Return</th><th>Remarks</th></tr>
${items.map(a => `<tr class="row" data-open="${a.id}"><td><b>${esc(a.name)}</b></td><td>${esc(a.driveType)}</td><td>${esc(a.brand)}</td><td>${esc(a.capacity)}</td><td>${esc(a.serial)}</td><td>${esc([a.casePouch, a.caseNote].filter(Boolean).join(' - '))}</td><td>${esc(a.custodian)}</td><td>${storageBadge(a.status)}</td><td>${esc(a.dateTaken)}</td><td>${esc(a.dateReturn)}</td><td>${esc(a.location)}</td></tr>`).join('') || '<tr><td colspan="11" class="muted">No devices. Click “+ Add device” or import your register from Reports &amp; Settings.</td></tr>'}</table></div>`;
}

// ---------- parts & stock ----------
const qn = a => a.qty === '' || a.qty == null || isNaN(parseFloat(a.qty)) ? null : parseFloat(a.qty);
const stockState = a => { const n = qn(a), m = parseFloat(a.minQty); return n === null ? 'Not counted' : n <= 0 ? 'Out of stock' : (!isNaN(m) && m > 0 && n <= m) ? 'Low stock' : 'In stock'; };
const stockBadge = a => { const s = stockState(a); return `<span class="b ${s === 'In stock' ? 'ok' : s === 'Out of stock' ? 'bad' : s === 'Low stock' ? 'warn' : ''}">${s}</span>`; };
const STOCK_STATES = ['In stock', 'Low stock', 'Out of stock', 'Not counted'];
function stockPage() {
  const all = S.assets.filter(a => a.type === 'stock'), q = view.q.toLowerCase();
  let items = all;
  if (q) items = items.filter(a => JSON.stringify([a.name, a.category, a.location, a.notes, a.qtyNote]).toLowerCase().includes(q));
  if (view.cat) items = items.filter(a => a.category === view.cat);
  if (view.st) items = items.filter(a => stockState(a) === view.st);
  const cats = [...new Set([...STOCK_CATS, ...all.map(a => a.category).filter(Boolean)])];
  const cnt = s => all.filter(a => stockState(a) === s).length;
  const stat = (n, l) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`;
  const byCat = {}; items.forEach(a => (byCat[a.category || 'Uncategorised'] ||= []).push(a));
  const row = a => `<tr class="row" data-open="${a.id}"><td><b>${esc(a.name)}</b>${a.qtyNote ? `<br><span class="muted">${esc(a.qtyNote)}</span>` : ''}</td>
<td style="white-space:nowrap"><button class="s" data-qty="${a.id}:-1">−</button> <b style="display:inline-block;min-width:34px;text-align:center">${qn(a) === null ? '?' : qn(a)}</b> <button class="s" data-qty="${a.id}:1">+</button> <span class="muted">${esc(a.unit || '')}</span></td>
<td>${stockBadge(a)}</td><td>${esc(a.minQty || '')}</td><td>${esc(a.location || '')}</td></tr>`;
  return `<h2>Parts &amp; Stock</h2><div class="grid" style="margin-bottom:14px">${stat(all.length, 'Stock items')}${stat(cats.filter(c => all.some(a => a.category === c)).length, 'Categories')}${stat(cnt('In stock'), 'In stock')}${stat(cnt('Low stock'), 'Low stock')}${stat(cnt('Out of stock'), 'Out of stock')}${stat(cnt('Not counted'), 'Not counted yet')}</div>
<div class="bar"><input type="search" id="q" placeholder="Search parts, connectors, screws…" value="${esc(view.q)}">
<select id="cat"><option value="">All categories</option>${cats.map(c => `<option ${view.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
<select id="stf"><option value="">All stock levels</option>${STOCK_STATES.map(c => `<option ${view.st === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
<input type="hidden" id="newtype" value="stock"><button class="p" data-new="1">+ Add item</button><button data-rep="stock-csv">Export Excel (CSV)</button><span class="muted">${items.length} item(s)</span></div>
${Object.keys(byCat).map(c => `<div class="card"><h3 style="margin-top:0">${esc(c)} <span class="muted">(${byCat[c].length})</span></h3><table><tr><th>Item</th><th style="width:190px">Quantity</th><th style="width:120px">Level</th><th style="width:90px">Alert at</th><th>Location</th></tr>${byCat[c].map(row).join('')}</table></div>`).join('') || '<div class="card muted">No stock items. Click “+ Add item” or import your inventory Excel from Reports &amp; Settings.</div>'}`;
}
async function stockAdjust(a, delta, note) {
  const before = qn(a) || 0, after = Math.max(0, Math.round((before + delta) * 1000) / 1000);
  a.qty = after; await persist(a);
  await call('addLog', [a, { id: await call('uid'), ts: now(), kind: delta >= 0 ? 'stockin' : 'stockout', notes: `${delta >= 0 ? '+' : ''}${delta} → ${after}${note ? ' · ' + note : ''}` }]);
  await reload();
}

// ---------- import: hard-disk register + parts stock (Excel) ----------
const xl = v => String(v ?? '').replace(/\s+/g, ' ').trim();
const xlDate = v => { if (typeof v === 'number' && v > 20000) return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10); const s = xl(v); const d = /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : ''; return d; };
function xlQty(v) {
  if (typeof v === 'number') return { qty: v, note: '', unit: '' };
  const s = xl(v); if (!s) return { qty: '', note: '', unit: '' };
  const nums = (s.match(/\d+(\.\d+)?/g) || []).map(Number);
  const unit = /met|meer/i.test(s) ? 'm' : '';
  if (!nums.length) return { qty: '', note: s, unit };
  const qty = /\+/.test(s) ? nums.reduce((x, y) => x + y, 0) : nums[0];
  return { qty, note: s, unit };
}
function readStorage(rows, hi) {
  const H = rows[hi].map(h => normH(h)), col = (...k) => H.findIndex(h => k.some(x => h.includes(x)));
  const c = { id: col('device id'), type: col('type'), brand: col('brand'), cap: col('capacity'), sn: col('serial'), cust: col('custodian', 'project'), st: col('status'), tk: col('taken'), rt: col('return'), rem: col('remark') };
  const out = [];
  for (const r of rows.slice(hi + 1)) {
    const id = xl(r[c.id]); if (!id) continue;
    out.push({ id: 'sto-' + hash(id.toLowerCase()), type: 'storage', name: id, driveType: xl(r[c.type]).toUpperCase(), brand: xl(r[c.brand]), capacity: xl(r[c.cap]), serial: xl(r[c.sn]).replace(/^S\/N\s*/i, ''),
      custodian: xl(r[c.cust]), status: xl(r[c.st]) || 'Available', dateTaken: xlDate(r[c.tk]), dateReturn: xlDate(r[c.rt]), location: xl(r[c.rem]) });
  }
  return out;
}
function readStock(rows, hi, sheet) {
  const H = rows[hi].map(h => normH(h)), col = (...k) => H.findIndex(h => k.some(x => h === x || h.includes(x)));
  const cc = col('category'), cn = col('name', 'item'), cq = col('qty', 'quantity');
  const out = [], seen = {}; let cat = cc >= 0 ? '' : sheet;
  for (const r of rows.slice(hi + 1)) {
    if (cc >= 0 && xl(r[cc])) cat = xl(r[cc]);
    const name = xl(r[cn]); if (!name) continue;
    const q = xlQty(r[cq]);
    let c = cat;
    if (/awg/i.test(name)) c = 'Wires & Cables'; else if (cc >= 0 && /connector|^jr /i.test(name)) c = 'Connectors';
    if (cc >= 0 && c === 'Connectors' && q.qty === '' && !q.note) continue; // empty placeholders – real list is on the Connectors sheet
    const key = c + '|' + name.toLowerCase(); seen[key] = (seen[key] || 0) + 1;
    out.push({ id: 'stk-' + hash(key + '|' + seen[key]), type: 'stock', category: c || 'Other', name: seen[key] > 1 ? `${name} (${seen[key]})` : name, qty: q.qty, qtyNote: q.note && String(q.note) !== String(q.qty) ? q.note : '', unit: q.unit || 'pcs' });
  }
  return out;
}
// ---- project workbook (e.g. "Mumbai Oblique Status.xlsx"): drones, batteries, flights, charge cycles, project ----
const NOT_OURS = /trinity|^qqb81285|^ua00h5gs0tc/i; // other company's drone – never imported
const xlAnyDate = v => { if (typeof v === 'number' && v > 20000) return xlDate(v); const m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/.exec(xl(v)); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
const xlClock = v => { if (typeof v !== 'number') return '09:00'; const m = Math.round((v % 1) * 1440); return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const cap = s => xl(s).toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
function missionHours(dur, st, et) {
  const s = xl(dur);
  if (/hr|hour/i.test(s)) return (parseFloat(s) || 0).toFixed(2);
  if (/\d/.test(s)) return ((parseFloat(s.match(/\d+(\.\d+)?/)[0]) || 0) / 60).toFixed(2);
  return typeof st === 'number' && typeof et === 'number' && et > st ? ((et - st) * 24).toFixed(2) : '';
}
function readMission(wb) {
  const sheet = Object.keys(wb.sheets).find(n => !/trinity/i.test(n) && wb.sheets[n].some(r => r.some(x => /^mission id$/i.test(xl(x))) && r.some(x => /^uav-id$/i.test(xl(x)))));
  if (!sheet) return null;
  const rows = wb.sheets[sheet], hi = rows.findIndex(r => r.some(x => /^mission id$/i.test(xl(x))));
  const H = rows[hi].map(h => xl(h).toLowerCase()), col = n => H.indexOf(n);
  const c = { uav: col('uav-id'), uin: col('uin'), mid: col('mission id'), date: col('date'), mno: col('mission no.'), st: col('st'), et: col('et'), dur: col('duration'), fresh: col('fresh/refly'), area: col('actual area (sq. km)'), pilot: col('pilot'), copilot: col('co-pilot'), batt: col('battery'), status: H.findIndex(h => /^status/.test(h)), rem: col('remarks'), town: col('town'), zone: col('zone'), dist: col('district') };
  const base = wb.name.replace(/\.[^.]+$/, '').replace(/\bstatus\b/i, '').trim() || 'Project';
  const pid = 'prj-' + hash(base.toLowerCase());
  const flights = [], skipped = { notOurs: 0, noDate: 0 };
  rows.slice(hi + 1).forEach((r, i) => {
    const uav = xl(r[c.uav]); if (!uav) return;
    if (NOT_OURS.test(uav) || NOT_OURS.test(xl(r[c.uin]))) { skipped.notOurs++; return; }
    const date = xlAnyDate(r[c.date]); if (!date) { skipped.noDate++; return; }
    flights.push({ txt: typeof r[c.date] === 'string', uav, uin: xl(r[c.uin]), mid: xl(r[c.mid]), date, ts: `${date}T${xlClock(r[c.st])}`, mno: xl(r[c.mno]), hours: missionHours(r[c.dur], r[c.st], r[c.et]), fresh: /re-?f/i.test(r[c.fresh]) ? 'Re-fly' : /waste/i.test(r[c.fresh]) ? 'Waste' : /rtl/i.test(r[c.fresh]) ? 'RTL' : 'Fresh', area: parseFloat(r[c.area]) || 0, pilot: [cap(r[c.pilot]), cap(r[c.copilot])].filter(Boolean).join(' / '), batt: xl(r[c.batt]).toUpperCase(), status: xl(r[c.status]), rem: xl(r[c.rem]), loc: [cap(r[c.town]), xl(r[c.zone])].filter(Boolean).join(' – '), dist: cap(r[c.dist]), n: i });
  });
  if (!flights.length) return null;
  // Excel sometimes stores 1 Oct typed as "10-01" as 10 Jan. Dates typed as text (dd-mm-yyyy) are reliable and mark when the job began;
  // a real date from before that, whose day/month swap lands inside the job, is a swapped date – fix it.
  const anchor = flights.filter(f => f.txt).map(f => f.date).sort()[0]; let fixed = 0;
  if (anchor) flights.forEach(f => {
    if (f.txt || f.date >= anchor) return;
    const [y, mo, d] = f.date.split('-'); if (+d > 12) return;
    const sw = `${y}-${d}-${mo}`; if (sw >= anchor) { f.ts = sw + f.ts.slice(10); f.date = sw; fixed++; }
  });
  const mostCommon = a => Object.entries(a.reduce((o, x) => (x && (o[x] = (o[x] || 0) + 1), o), {})).sort((x, y) => y[1] - x[1])[0]?.[0] || '';
  const droneIds = [...new Set(flights.map(f => f.uav))];
  const assets = [], logs = [];
  const existing = (type, ...keys) => S.assets.find(a => a.type === type && keys.some(k => k && [a.name, a.uin, a.serial].some(v => String(v || '').toLowerCase() === k.toLowerCase())));
  const dMap = {}; // uav -> id
  droneIds.forEach(u => { const ex = existing('drone', u); const uin = mostCommon(flights.filter(f => f.uav === u).map(f => f.uin)); dMap[u] = ex?.id || 'drn-' + hash(u.toLowerCase()); if (!ex) assets.push({ id: dMap[u], type: 'drone', name: u, category: 'Inhouse', uin, serial: '', model: '', owner: '', status: 'In use', location: flights.find(f => f.uav === u).loc, extra: 'Oblique survey – ' + base, notes: 'Imported from ' + wb.name + '. Add model / serial / payload.', logs: [], files: [], checklist: CHECK.drone.map(name => ({ name, state: 'pending', note: '' })) }); });
  // battery packs: "A-LAP12/B-LAP12" = pack A-LAP12 + pack B-LAP12
  const packs = {}; // pack -> {drones:[]}
  flights.forEach(f => f.batt.split('/').map(x => x.trim()).filter(Boolean).forEach(p => (packs[p] ||= []).push(f.uav)));
  const charging = {}; const cs = Object.keys(wb.sheets).find(n => /battery/i.test(n) && !/trinity/i.test(n));
  if (cs) wb.sheets[cs].forEach(r => { const k = xl(r[0]).toUpperCase(); if (/^[AB]-/.test(k)) k.split('/').forEach(p => charging[p.trim()] = (charging[p.trim()] || 0) + 1); });
  const bMap = {};
  Object.keys(packs).forEach(p => { const ex = existing('battery', p); bMap[p] = ex?.id || 'bat-' + hash(p.toLowerCase()); if (!ex) assets.push({ id: bMap[p], type: 'battery', name: p, serial: '', model: '', extra: '', baseCycles: 0, linked: dMap[mostCommon(packs[p])] || '', status: 'Available', notes: `Imported from ${wb.name}. Charging-sheet entries: ${charging[p] || 0}. Add model / capacity / serial.`, logs: [], files: [], checklist: CHECK.battery.map(name => ({ name, state: 'pending', note: '' })) }); });
  const lg = (asset, data) => logs.push({ id: data.id, asset_id: asset, data, created_by: Cloud.email() });
  flights.forEach(f => {
    const key = [f.uav, f.date, f.mno, f.mid, f.n].join('|');
    lg(dMap[f.uav], { id: 'mf-' + hash(key), ts: f.ts, kind: 'flight', hours: f.hours, location: f.loc, pilot: f.pilot, project: base, crashed: false, severity: '', notes: [f.mid, f.fresh, f.area && f.area + ' km²', f.status, f.batt && 'Battery ' + f.batt, f.rem].filter(Boolean).join(' · ').slice(0, 300) });
    f.batt.split('/').map(x => x.trim()).filter(Boolean).forEach(p => lg(bMap[p], { id: 'mc-' + hash(key + '|' + p), ts: f.ts, kind: 'cycle', notes: `Flight ${f.mid || f.mno} on ${f.uav}` }));
  });
  // project record + summary notes
  const sum = wb.sheets[Object.keys(wb.sheets).find(n => /summ?ery|summary/i.test(n))] || [];
  const freshKm = flights.filter(f => f.fresh === 'Fresh').reduce((s, f) => s + f.area, 0);
  const per = droneIds.map(u => `${u}: ${flights.filter(f => f.uav === u).length} flights`).join(', ');
  const dates = flights.map(f => f.date).sort();
  const notes = [`Imported from ${wb.name}.`, `Flights: ${flights.length} (${per}). Fresh area flown: ${freshKm.toFixed(1)} km².`].filter(Boolean).join('\n');
  const old = P(pid);
  const project = old ? { ...old, assets: [...new Set([...(old.assets || []), ...Object.values(dMap), ...Object.values(bMap)])] }
    : { id: pid, name: base, client: xl(flights[0].mid).split(/[-\s]/)[0] || '', start: dates[0], end: dates[dates.length - 1], payload: 'Oblique camera', batteries: Object.keys(packs).length, notes, assets: [...Object.values(dMap), ...Object.values(bMap)] };
  return { sheet, base, assets, logs, project, flights: flights.length, drones: droneIds, packs: Object.keys(packs).length, newAssets: assets.length, skipped, fixed };
}
// ---------- animated hero (reference: LATRICS video - LiDAR point-cloud scan, survey route, live flight readout) ----------

// ---------- themed banner scenes (one per kind of asset) ----------
const SC = (() => {
  const TAU = Math.PI * 2, RED = '#d9291c', RED2 = '#ff5a4d';
  const rr = (x, a, b, w, h, r) => { x.beginPath(); x.roundRect ? x.roundRect(a, b, w, h, r) : x.rect(a, b, w, h); };
  const glow = (x, px, py, r, c) => { const g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, c); g.addColorStop(1, 'rgba(255,90,70,0)'); x.fillStyle = g; x.beginPath(); x.arc(px, py, r, 0, 7); x.fill(); };
  const floor = (x, W, H, t) => { x.strokeStyle = 'rgba(255,255,255,.07)'; x.lineWidth = 1; const hy = H * .72; for (let i = 0; i < 9; i++) { const f = ((i + t * .35) % 9) / 9, y = hy + (H - hy) * f * f; x.beginPath(); x.moveTo(W * .3, y); x.lineTo(W, y); x.stroke(); } for (let i = -6; i <= 6; i++) { x.beginPath(); x.moveTo(W * .66 + i * 8, hy); x.lineTo(W * .66 + i * 90, H); x.stroke(); } };
  return {
    battery(x, W, H, t, now, mini) {
      floor(x, W, H, t);
      const bw = Math.min(W * .36, mini ? 200 : 330), bh = bw * .4, cx = W * .6, cy = H * (mini ? .52 : .5), L = (t * .16) % 1.15, lv = Math.min(1, L);
      glow(x, cx, cy, bw * .8, 'rgba(255,90,70,' + (.14 + .08 * Math.sin(t * 3)) + ')');
      // charging cable + energy dots
      x.strokeStyle = '#9aa6b8'; x.lineWidth = 5; x.lineCap = 'round'; x.beginPath(); x.moveTo(W * .3, cy); x.lineTo(cx - bw / 2 - 14, cy); x.stroke();
      for (let i = 0; i < 7; i++) { const f = ((t * .6 + i / 7) % 1); x.fillStyle = 'rgba(255,214,0,' + (1 - Math.abs(f - .5) * 1.4) + ')'; x.beginPath(); x.arc(W * .3 + (cx - bw / 2 - 14 - W * .3) * f, cy, 3.2, 0, 7); x.fill(); }
      // body
      const g = x.createLinearGradient(0, cy - bh / 2, 0, cy + bh / 2); g.addColorStop(0, '#2c3646'); g.addColorStop(1, '#1b2230');
      x.fillStyle = g; rr(x, cx - bw / 2, cy - bh / 2, bw, bh, bh * .16); x.fill(); x.strokeStyle = '#e8edf5'; x.lineWidth = 3; x.stroke();
      x.fillStyle = '#e8edf5'; rr(x, cx + bw / 2, cy - bh * .17, bw * .035, bh * .34, 3); x.fill();
      const n = 6, pad = bh * .13, cw = (bw - pad * 2 - (n - 1) * 6) / n;
      for (let i = 0; i < n; i++) { const fill = Math.max(0, Math.min(1, lv * n - i)), px = cx - bw / 2 + pad + i * (cw + 6); x.fillStyle = '#ffffff12'; rr(x, px, cy - bh / 2 + pad, cw, bh - pad * 2, 4); x.fill(); if (fill > 0) { const hue = 8 + 112 * lv; x.fillStyle = 'hsl(' + hue + ',78%,52%)'; rr(x, px, cy - bh / 2 + pad + (bh - pad * 2) * (1 - fill), cw, (bh - pad * 2) * fill, 4); x.fill(); } }
      // bolt
      const pu = 1 + .08 * Math.sin(t * 6), bs = bh * .3 * pu; x.save(); x.translate(cx, cy); x.fillStyle = '#ffd400'; x.shadowColor = '#ffd400'; x.shadowBlur = 14; x.beginPath(); x.moveTo(bs * .2, -bs); x.lineTo(-bs * .55, bs * .12); x.lineTo(-bs * .05, bs * .12); x.lineTo(-bs * .25, bs); x.lineTo(bs * .6, -bs * .18); x.lineTo(bs * .08, -bs * .18); x.closePath(); x.fill(); x.restore();
      x.font = '700 ' + (mini ? 15 : 20) + 'px Segoe UI,sans-serif'; x.textAlign = 'center'; x.fillStyle = '#fff'; x.fillText(Math.round(lv * 100) + '%', cx, cy + bh / 2 + (mini ? 20 : 28));
      // voltage trace
      x.strokeStyle = 'rgba(120,255,160,.55)'; x.lineWidth = 1.4; x.beginPath(); for (let i = 0; i <= 60; i++) { const px = cx - bw / 2 + bw * i / 60, py = cy - bh / 2 - (mini ? 12 : 18) + Math.sin(i * .5 + t * 5) * 4 * Math.sin(i / 60 * 3.14); i ? x.lineTo(px, py) : x.moveTo(px, py); } x.stroke();
    },
    disk(x, W, H, t, now, mini) {
      floor(x, W, H, t);
      const R = Math.min(H * (mini ? .4 : .38), 110), cx = W * .58, cy = H * .52, ang = t * 5;
      glow(x, cx, cy, R * 1.9, 'rgba(255,90,70,.16)');
      // data blocks streaming in
      for (let i = 0; i < 9; i++) { const f = (t * .5 + i / 9) % 1, px = W * .3 + (cx - R - W * .3) * f, py = cy + Math.sin(i * 2.3) * R * .75; x.fillStyle = 'rgba(255,255,255,' + (.7 * (1 - f)) + ')'; rr(x, px, py - 3, 12, 6, 2); x.fill(); }
      const body = x.createLinearGradient(cx - R, cy - R, cx + R, cy + R); body.addColorStop(0, '#3a4556'); body.addColorStop(1, '#1b2230'); x.fillStyle = body; x.beginPath(); x.arc(cx, cy, R * 1.12, 0, 7); x.fill(); x.strokeStyle = '#e8edf5'; x.lineWidth = 2.5; x.stroke();
      for (let k = 0; k < 6; k++) { x.strokeStyle = 'rgba(255,255,255,' + (.09 + .02 * k) + ')'; x.lineWidth = 1; x.beginPath(); x.arc(cx, cy, R * (.3 + k * .11), 0, 7); x.stroke(); }
      for (let k = 0; k < 4; k++) { const a0 = ang + k * TAU / 4; x.strokeStyle = 'rgba(255,255,255,' + (k ? .1 : .5) + ')'; x.lineWidth = R * .5; x.beginPath(); x.arc(cx, cy, R * .62, a0, a0 + .5); x.stroke(); }
      x.strokeStyle = RED2; x.lineWidth = 3; x.beginPath(); x.arc(cx, cy, R * .86, ang * 1.3, ang * 1.3 + 1.2); x.stroke();
      x.fillStyle = '#cfd6e2'; x.beginPath(); x.arc(cx, cy, R * .16, 0, 7); x.fill(); x.fillStyle = '#2a3340'; x.beginPath(); x.arc(cx, cy, R * .06, 0, 7); x.fill();
      // actuator arm sweeping
      const sw = -2.2 + .42 * Math.sin(t * 1.6), px = cx + R * 1.05, py = cy - R * 1.0, ex = px + Math.cos(sw + 3.14) * R * 1.25, ey = py + Math.sin(sw + 3.14) * R * 1.25 + R * .9;
      x.strokeStyle = '#cfd6e2'; x.lineWidth = R * .075; x.lineCap = 'round'; x.beginPath(); x.moveTo(px, py); x.lineTo(ex, ey); x.stroke(); x.fillStyle = '#9aa6b8'; x.beginPath(); x.arc(px, py, R * .1, 0, 7); x.fill();
      glow(x, ex, ey, R * .35, 'rgba(255,214,0,.7)');
    },
    stock(x, W, H, t, now, mini) {
      floor(x, W, H, t);
      const sx = W * .36, sw = W * .6, rows = mini ? 2 : 3, rh = (H - 40) / rows, cols = 7, cwid = sw / cols;
      const pal = ['#e9c48a', '#d6a95f', '#c99a58', '#f0cf98'];
      for (let r = 0; r < rows; r++) {
        const by = 18 + (r + 1) * rh - 6; x.fillStyle = '#ffffff22'; x.fillRect(sx - 6, by, sw + 12, 3);
        for (let c = 0; c < cols; c++) { const seed = (r * 7 + c * 3) % 5, ap = (t * 1.2 - (r * cols + c) * .12) % 8, vis = Math.min(1, Math.max(0, ap * 3)); if (vis <= 0) continue; const bw = cwid * (.55 + seed * .06), bh = rh * (.42 + ((c + r) % 3) * .13) * vis, bx = sx + c * cwid + (cwid - bw) / 2; x.fillStyle = pal[(r + c) % 4]; x.fillRect(bx, by - bh, bw, bh); x.fillStyle = '#00000022'; x.fillRect(bx, by - bh, bw, 4); x.fillStyle = '#ffffffaa'; x.fillRect(bx + bw * .42, by - bh, bw * .16, bh); x.fillStyle = '#1f2937'; x.fillRect(bx + bw * .15, by - bh * .35, bw * .3, 2); x.fillRect(bx + bw * .15, by - bh * .25, bw * .22, 2); }
      }
      // barcode laser sweeping up/down
      const ly = 18 + (H - 40) * (.5 + .5 * Math.sin(t * 1.3)); const g = x.createLinearGradient(sx - 20, 0, sx + sw + 20, 0); g.addColorStop(0, 'rgba(255,60,50,0)'); g.addColorStop(.2, 'rgba(255,60,50,.95)'); g.addColorStop(.8, 'rgba(255,60,50,.95)'); g.addColorStop(1, 'rgba(255,60,50,0)');
      x.strokeStyle = g; x.lineWidth = 2.5; x.shadowColor = RED2; x.shadowBlur = 12; x.beginPath(); x.moveTo(sx - 20, ly); x.lineTo(sx + sw + 20, ly); x.stroke(); x.shadowBlur = 0;
      x.fillStyle = 'rgba(255,60,50,.08)'; x.fillRect(sx - 20, ly - 14, sw + 40, 28);
      const pops = Math.floor(t * 1.4); x.font = '700 14px Consolas,monospace'; x.textAlign = 'left'; x.fillStyle = '#7dffa0'; const pf = (t * 1.4) % 1; x.globalAlpha = 1 - pf; x.fillText('+1', sx + ((pops * 53) % sw), ly - 8 - pf * 22); x.globalAlpha = 1;
    },
    sensor(x, W, H, t, now, mini) {
      floor(x, W, H, t);
      const cx = W * .5, cy = H * .56, R = Math.min(H * (mini ? .26 : .24), 62);
      // satellites orbiting + links
      const ox = W * .78, oy = H * .34, orx = W * .17, ory = H * (mini ? .2 : .22); x.strokeStyle = 'rgba(255,255,255,.12)'; x.setLineDash([4, 6]); x.beginPath(); x.ellipse(ox, oy, orx, ory, -.25, 0, TAU); x.stroke(); x.setLineDash([]);
      for (let i = 0; i < 3; i++) { const a = t * .5 + i * TAU / 3, sx2 = ox + Math.cos(a) * orx * Math.cos(-.25) - Math.sin(a) * ory * Math.sin(-.25), sy2 = oy + Math.cos(a) * orx * Math.sin(-.25) + Math.sin(a) * ory * Math.cos(-.25); x.strokeStyle = 'rgba(120,200,255,' + (.25 + .2 * Math.sin(t * 3 + i)) + ')'; x.lineWidth = 1; x.beginPath(); x.moveTo(sx2, sy2); x.lineTo(cx, cy - R * .2); x.stroke(); x.fillStyle = '#e8edf5'; x.fillRect(sx2 - 7, sy2 - 2.5, 14, 5); x.fillStyle = '#4fb3ff'; x.fillRect(sx2 - 12, sy2 - 3, 4, 6); x.fillRect(sx2 + 8, sy2 - 3, 4, 6); x.fillStyle = RED2; x.beginPath(); x.arc(sx2, sy2, 2.2, 0, 7); x.fill(); }
      // expanding scan rings
      for (let k = 0; k < 4; k++) { const f = (t * .5 + k / 4) % 1; x.strokeStyle = 'rgba(255,90,70,' + (.5 * (1 - f)) + ')'; x.lineWidth = 2; x.beginPath(); x.ellipse(cx, cy + R * .55, R * (1 + f * 3.2), R * (.32 + f * .9), 0, 0, TAU); x.stroke(); }
      // rotating beams
      for (let i = 0; i < 16; i++) { const a = t * 4 + i * TAU / 16; x.strokeStyle = 'rgba(255,255,255,' + (.07 + .1 * Math.max(0, Math.cos(a))) + ')'; x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * R * 3.4, cy + Math.sin(a) * R * 1.05 + R * .5); x.stroke(); }
      // LiDAR puck
      const body = x.createLinearGradient(cx - R, 0, cx + R, 0); body.addColorStop(0, '#2a3340'); body.addColorStop(.5, '#5c6a80'); body.addColorStop(1, '#222a36'); x.fillStyle = body; rr(x, cx - R, cy - R * .5, R * 2, R * 1.2, R * .25); x.fill(); x.strokeStyle = '#e8edf5'; x.lineWidth = 2; x.stroke();
      x.fillStyle = '#12161d'; rr(x, cx - R * .85, cy - R * .22, R * 1.7, R * .38, R * .12); x.fill(); x.fillStyle = RED2; for (let i = 0; i < 6; i++) { const lit = (Math.floor(t * 8) % 6) === i; x.globalAlpha = lit ? 1 : .35; x.fillRect(cx - R * .72 + i * R * .27, cy - R * .08, R * .16, R * .1); } x.globalAlpha = 1;
      x.fillStyle = '#1b2230'; x.beginPath(); x.arc(cx, cy + R * .45, R * .2, 0, 7); x.fill(); x.fillStyle = '#4fb3ff'; x.beginPath(); x.arc(cx + R * .05, cy + R * .43, R * .08, 0, 7); x.fill();
    },
    box(x, W, H, t, now, mini) {
      floor(x, W, H, t);
      const cx = W * .6, cy = H * (mini ? .62 : .64), bw = Math.min(W * .34, mini ? 190 : 300), bh = bw * .4, open = .5 + .5 * Math.sin(t * 1.1), lidH = bh * .8 * open;
      glow(x, cx, cy - bh * .4, bw * .7, 'rgba(255,90,70,' + (.1 + .12 * open) + ')');
      // items rising
      const items = ['drone', 'battery', 'disk', 'box']; items.forEach((k, i) => { const f = Math.max(0, open - .35) / .65, px = cx - bw * .33 + i * bw * .22, py = cy - bh * .15 - f * bh * (.9 + .15 * Math.sin(t * 2 + i)); x.globalAlpha = Math.min(1, f * 1.5); x.fillStyle = '#fff'; if (k === 'drone') { x.fillRect(px - 9, py - 2, 18, 5); x.strokeStyle = '#fff'; x.lineWidth = 2; x.beginPath(); x.moveTo(px - 15, py - 5); x.lineTo(px + 15, py + 7); x.moveTo(px + 15, py - 5); x.lineTo(px - 15, py + 7); x.stroke(); } else if (k === 'battery') { rr(x, px - 13, py - 7, 24, 14, 3); x.fill(); x.fillRect(px + 11, py - 3, 3, 6); x.fillStyle = '#1fae4b'; x.fillRect(px - 10, py - 4, 16, 8); } else if (k === 'disk') { rr(x, px - 12, py - 9, 24, 18, 3); x.fill(); x.strokeStyle = RED; x.lineWidth = 2; x.beginPath(); x.arc(px - 2, py, 5, 0, 5); x.stroke(); } else { x.fillStyle = '#e9c48a'; x.fillRect(px - 11, py - 9, 22, 18); x.fillStyle = '#ffffffaa'; x.fillRect(px - 2, py - 9, 4, 18); } if (f > .8) { x.fillStyle = '#7dffa0'; x.font = '700 12px Segoe UI'; x.textAlign = 'center'; x.fillText('✓', px, py - 14); } x.globalAlpha = 1; });
      // case body + lid
      const g = x.createLinearGradient(0, cy - bh, 0, cy); g.addColorStop(0, '#3a4556'); g.addColorStop(1, '#1b2230'); x.fillStyle = g; rr(x, cx - bw / 2, cy - bh * .45, bw, bh * .8, 8); x.fill(); x.strokeStyle = '#e8edf5'; x.lineWidth = 2.5; x.stroke();
      x.fillStyle = RED; rr(x, cx - bw * .06, cy - bh * .28, bw * .12, bh * .22, 3); x.fill();
      x.fillStyle = '#2a3340'; x.beginPath(); x.moveTo(cx - bw / 2, cy - bh * .45); x.lineTo(cx - bw / 2 + 10, cy - bh * .45 - lidH); x.lineTo(cx + bw / 2 - 10, cy - bh * .45 - lidH); x.lineTo(cx + bw / 2, cy - bh * .45); x.closePath(); x.fill(); x.strokeStyle = '#e8edf5'; x.stroke();
      x.fillStyle = '#e8edf5'; x.fillRect(cx - bw * .28, cy - bh * .45 - lidH * .55, bw * .56, 3);
    },
    gear(x, W, H, t, now, mini) {
      floor(x, W, H, t);
      const R = Math.min(H * (mini ? .3 : .3), 78), cx = W * .56, cy = H * .52, r2 = R * .64, n1 = 14, n2 = 9, cx2 = cx + R + r2 - 3, cy2 = cy - R * .1;
      const gear = (gx, gy, rad, n, rot, col) => { x.beginPath(); for (let i = 0; i < n * 2; i++) { const a = rot + i * Math.PI / n, rr2 = (i % 2 ? rad * .82 : rad); const k = Math.floor(i / 1); x.lineTo(gx + Math.cos(a - Math.PI / (n * 2) * .0) * rr2, gy + Math.sin(a) * rr2); } x.closePath(); const g = x.createLinearGradient(gx - rad, gy - rad, gx + rad, gy + rad); g.addColorStop(0, col[0]); g.addColorStop(1, col[1]); x.fillStyle = g; x.fill(); x.strokeStyle = '#e8edf5'; x.lineWidth = 2; x.stroke(); x.fillStyle = '#12161d'; x.beginPath(); x.arc(gx, gy, rad * .3, 0, 7); x.fill(); x.strokeStyle = RED2; x.lineWidth = 2; x.beginPath(); x.arc(gx, gy, rad * .5, rot, rot + 1.6); x.stroke(); };
      glow(x, cx, cy, R * 1.8, 'rgba(255,90,70,.14)');
      gear(cx, cy, R, n1, t * .7, ['#4a566a', '#262e3b']); gear(cx2, cy2, r2, n2, -t * .7 * n1 / n2 + .2, ['#d9291c', '#8d1a12']);
      // wrench swinging
      const wa = -.9 + .35 * Math.sin(t * 1.8), wx = cx - R * 1.35, wy = cy + R * .9; x.save(); x.translate(wx, wy); x.rotate(wa); x.fillStyle = '#cfd6e2'; rr(x, -4, -R * .9, 8, R * 1.5, 4); x.fill(); x.strokeStyle = '#cfd6e2'; x.lineWidth = 7; x.beginPath(); x.arc(0, -R * .95, 11, .6, 5.7); x.stroke(); x.restore();
      // service tick popping
      const f = (t * .5) % 1; x.globalAlpha = Math.max(0, 1 - f); x.fillStyle = '#7dffa0'; x.font = '700 ' + (mini ? 15 : 20) + 'px Segoe UI'; x.textAlign = 'center'; x.fillText('✓ service', cx2 + r2 * .2, cy2 - r2 - 8 - f * 18); x.globalAlpha = 1;
    },
    check(x, W, H, t, now, mini) {
      floor(x, W, H, t);
      const cw = Math.min(W * .26, mini ? 150 : 210), ch = H * (mini ? .82 : .86), cx = W * .6, cy = H * .5, p = (t % 8) / 8, rows = mini ? 5 : 7;
      glow(x, cx, cy, cw * 1.3, 'rgba(255,90,70,.13)');
      x.fillStyle = '#2f3947'; rr(x, cx - cw / 2 - 5, cy - ch / 2 - 5, cw + 10, ch + 10, 12); x.fill(); x.fillStyle = '#f6f8fb'; rr(x, cx - cw / 2, cy - ch / 2 + 8, cw, ch - 8, 8); x.fill();
      x.fillStyle = RED; rr(x, cx - cw * .22, cy - ch / 2 - 2, cw * .44, 16, 6); x.fill();
      for (let i = 0; i < rows; i++) { const ry = cy - ch / 2 + 28 + i * ((ch - 48) / rows), done = Math.min(1, Math.max(0, p * (rows + 1.5) - i)); x.strokeStyle = '#98a3b3'; x.lineWidth = 1.6; rr(x, cx - cw * .4, ry, 12, 12, 3); x.stroke(); x.fillStyle = '#c9d1dc'; x.fillRect(cx - cw * .4 + 20, ry + 3, (cw * .58) * (.55 + ((i * 37) % 30) / 100), 5); if (done > 0) { x.strokeStyle = '#1fae4b'; x.lineWidth = 3; x.lineCap = 'round'; x.beginPath(); x.moveTo(cx - cw * .4 + 2, ry + 6); x.lineTo(cx - cw * .4 + 2 + 4 * Math.min(1, done * 2), ry + 6 + 4 * Math.min(1, done * 2)); if (done > .5) x.lineTo(cx - cw * .4 + 6 + 8 * (done - .5) * 2, ry + 10 - 12 * (done - .5) * 2); x.stroke(); } }
      x.fillStyle = '#e5e9f0'; rr(x, cx - cw * .4, cy + ch / 2 - 18, cw * .8, 7, 3); x.fill(); x.fillStyle = '#1fae4b'; rr(x, cx - cw * .4, cy + ch / 2 - 18, cw * .8 * Math.min(1, p * 1.15), 7, 3); x.fill();
    }
  };
})();
let heroRAF = 0, heroMX = 0, heroMY = 0;
document.addEventListener('mousemove', e => { heroMX = e.clientX / innerWidth - .5; heroMY = e.clientY / innerHeight - .5; });
// Scene: a hovering drone / battery / disk / box scans a moving LiDAR point-cloud terrain with a fan of laser beams.
function startHero() {
  cancelAnimationFrame(heroRAF);
  const cv = document.getElementById('herocv'); if (!cv) return;
  const par = cv.parentElement, dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(240, par.clientWidth), H = Math.max(100, par.clientHeight);
  cv.width = W * dpr; cv.height = H * dpr; const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const V = cv.dataset.v || 'drone', T0 = (window.__heroT0 ||= performance.now());
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion:reduce)').matches;
  const mini = H < 160, horizon = H * (mini ? .5 : .46), floorY = H * 1.04, COLS = mini ? 46 : 70, ROWS = mini ? 20 : 30;
  const ST = [[30, 70, 255], [0, 200, 255], [40, 220, 120], [250, 220, 40], [230, 50, 40]];
  const ramp = t => { t = Math.max(0, Math.min(.999, t)) * 4; const k = Math.floor(t), f = t - k, A = ST[k], B = ST[k + 1]; return [(A[0] + (B[0] - A[0]) * f) | 0, (A[1] + (B[1] - A[1]) * f) | 0, (A[2] + (B[2] - A[2]) * f) | 0]; };
  const noise = (u, w) => Math.max(0, Math.min(1, .5 + .27 * Math.sin(u * 3.4 + w * .45) + .2 * Math.sin(u * 6.2 - w * .6 + 1.7) + .13 * Math.cos(w * .95 + u * 1.3)));
  const motes = Array.from({ length: mini ? 18 : 34 }, () => ({ x: Math.random() * W, y: Math.random() * H, v: .1 + Math.random() * .35, r: .6 + Math.random() * 1.6, p: Math.random() * 6 }));
  const cxT = W * .5;
  // terrain point -> screen
  const proj = (u, dd, h, par2) => { const p = Math.pow(Math.max(0, dd), 1.75), sc = .14 + .86 * p; return [cxT + u * W * .66 * sc + par2 * p * 26, horizon + (floorY - horizon) * p - h * H * .24 * sc, sc, p]; };
  const sprite = (px, py, S, ang, now) => {
    x.save(); x.translate(px, py);
    const gl = x.createRadialGradient(0, 0, 0, 0, 0, S * 3.2); gl.addColorStop(0, 'rgba(255,90,70,.30)'); gl.addColorStop(1, 'rgba(255,90,70,0)'); x.fillStyle = gl; x.beginPath(); x.arc(0, 0, S * 3.2, 0, 7); x.fill();
    if (V === 'battery') {
      const c = (Math.sin(now / 500) + 1) / 2, w = S * 2.4, h = S * 1.3, g = x.createLinearGradient(0, -h / 2, 0, h / 2); g.addColorStop(0, '#fff'); g.addColorStop(1, '#c9d1dc');
      x.fillStyle = g; x.beginPath(); x.roundRect ? x.roundRect(-w / 2, -h / 2, w, h, S * .3) : x.rect(-w / 2, -h / 2, w, h); x.fill(); x.fillRect(w / 2, -h * .2, S * .16, h * .4);
      x.fillStyle = '#e8ebf0'; x.fillRect(-w / 2 + S * .2, -h / 2 + S * .2, w - S * .4, h - S * .4); x.fillStyle = '#1fae4b'; x.fillRect(-w / 2 + S * .2, -h / 2 + S * .2, (w - S * .4) * (.35 + .6 * c), h - S * .4);
      x.fillStyle = '#ffd400'; x.beginPath(); x.moveTo(S * .1, -h * .42); x.lineTo(-S * .4, S * .1); x.lineTo(-S * .05, S * .1); x.lineTo(-S * .15, h * .42); x.lineTo(S * .45, -S * .15); x.lineTo(S * .08, -S * .15); x.closePath(); x.fill();
    } else if (V === 'disk') {
      const w = S * 2.1, h = S * 1.5, g = x.createLinearGradient(0, -h / 2, 0, h / 2); g.addColorStop(0, '#f4f6f9'); g.addColorStop(1, '#b8c1cf');
      x.fillStyle = g; x.beginPath(); x.roundRect ? x.roundRect(-w / 2, -h / 2, w, h, S * .25) : x.rect(-w / 2, -h / 2, w, h); x.fill();
      x.fillStyle = '#2a3340'; x.beginPath(); x.arc(-S * .25, 0, S * .52, 0, 7); x.fill(); x.strokeStyle = '#ff5a4d'; x.lineWidth = 2.2; x.beginPath(); x.arc(-S * .25, 0, S * .38, ang, ang + 3.6); x.stroke(); x.fillStyle = '#ccc'; x.beginPath(); x.arc(-S * .25, 0, S * .1, 0, 7); x.fill();
      x.strokeStyle = '#555'; x.lineWidth = 2; x.beginPath(); x.moveTo(S * .45, -S * .5); x.lineTo(-S * .05, -S * .05); x.stroke(); x.fillStyle = '#1fae4b'; x.fillRect(w / 2 - S * .35, h / 2 - S * .3, S * .18, S * .14);
    } else if (V === 'box') {
      const k = S * 1.05; x.fillStyle = '#f0cf98'; x.beginPath(); x.moveTo(0, -k); x.lineTo(k * 1.2, -k * .45); x.lineTo(0, k * .1); x.lineTo(-k * 1.2, -k * .45); x.closePath(); x.fill();
      x.fillStyle = '#d6a95f'; x.beginPath(); x.moveTo(-k * 1.2, -k * .45); x.lineTo(0, k * .1); x.lineTo(0, k * 1.25); x.lineTo(-k * 1.2, k * .7); x.closePath(); x.fill();
      x.fillStyle = '#b98a42'; x.beginPath(); x.moveTo(k * 1.2, -k * .45); x.lineTo(0, k * .1); x.lineTo(0, k * 1.25); x.lineTo(k * 1.2, k * .7); x.closePath(); x.fill();
      x.fillStyle = '#ffffffaa'; x.beginPath(); x.moveTo(-k * .15, -k * .72); x.lineTo(k * .15, -k * .72 + k * .08); x.lineTo(k * .15, k * .2); x.lineTo(-k * .15, k * .12); x.closePath(); x.fill();
      x.fillStyle = '#d9291c'; x.fillRect(-k * .1, k * .35, k * .2, k * .12);
    } else {
      const arm = [[-1.35, -.1], [1.35, -.1], [-1.05, .42], [1.05, .42]];
      x.strokeStyle = '#2f3947'; x.lineWidth = S * .12; x.lineCap = 'round'; arm.forEach(([ax, ay]) => { x.beginPath(); x.moveTo(0, 0); x.lineTo(ax * S, ay * S); x.stroke(); });
      x.strokeStyle = '#9aa6b8'; x.lineWidth = S * .06; x.beginPath(); x.moveTo(-S * .5, S * .55); x.lineTo(-S * .7, S * .95); x.moveTo(S * .5, S * .55); x.lineTo(S * .7, S * .95); x.moveTo(-S * .8, S * .95); x.lineTo(-S * .58, S * .95); x.moveTo(S * .58, S * .95); x.lineTo(S * .8, S * .95); x.stroke();
      arm.forEach(([ax, ay], k) => { const rx = ax * S, ry = ay * S - S * .08; x.save(); x.translate(rx, ry); x.fillStyle = '#ffffff26'; x.beginPath(); x.ellipse(0, 0, S * .95, S * .2, 0, 0, 7); x.fill(); x.strokeStyle = '#ffffff55'; x.lineWidth = 1; x.beginPath(); x.ellipse(0, 0, S * .95, S * .2, 0, 0, 7); x.stroke(); x.strokeStyle = '#ffffffdd'; x.lineWidth = S * .07; const aa = ang * 1.7 + k; x.beginPath(); x.moveTo(-Math.cos(aa) * S * .95, -Math.sin(aa) * S * .2); x.lineTo(Math.cos(aa) * S * .95, Math.sin(aa) * S * .2); x.stroke(); x.fillStyle = '#2f3947'; x.beginPath(); x.arc(0, 0, S * .12, 0, 7); x.fill(); x.restore(); });
      const g = x.createLinearGradient(0, -S * .4, 0, S * .45); g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#b9c2d0'); x.fillStyle = g; x.beginPath(); x.roundRect ? x.roundRect(-S * .62, -S * .38, S * 1.24, S * .8, S * .3) : x.rect(-S * .62, -S * .38, S * 1.24, S * .8); x.fill();
      x.fillStyle = '#2f3947'; x.beginPath(); x.roundRect ? x.roundRect(-S * .3, -S * .26, S * .6, S * .22, S * .1) : x.rect(-S * .3, -S * .26, S * .6, S * .22); x.fill();
      x.fillStyle = '#ff3b2f'; x.beginPath(); x.arc(0, -S * .15, S * .05 + Math.abs(Math.sin(now / 250)) * S * .03, 0, 7); x.fill();
      x.fillStyle = '#1b2230'; x.beginPath(); x.arc(0, S * .52, S * .2, 0, 7); x.fill(); x.fillStyle = '#4fb3ff'; x.beginPath(); x.arc(0, S * .54, S * .09, 0, 7); x.fill();
    }
    x.restore();
  };
  const overlay = (t, now) => {
    const sweepU = Math.sin(t * .85) * .62;
    // floating dust
    motes.forEach(m => { m.y -= m.v; m.x += Math.sin(t + m.p) * .15; if (m.y < -4) { m.y = H + 4; m.x = Math.random() * W; } x.globalAlpha = .25 + .25 * Math.sin(t * 2 + m.p); x.fillStyle = '#fff'; x.beginPath(); x.arc(m.x, m.y, m.r, 0, 7); x.fill(); }); x.globalAlpha = 1;
    // HUD
    const p = (t % 16) / 16, alt = (100 + Math.sin(now / 900) * .4).toFixed(1), spd = (2.7 + Math.sin(now / 700) * .15).toFixed(1), bat = (12.6 - .9 * p).toFixed(2), sc = Math.round(((sweepU + .62) / 1.24) * 100);
    const L = V === 'battery' ? ['CELL ' + (3.7 + .25 * Math.sin(now / 800)).toFixed(2) + ' V', 'TEMP ' + (31 + Math.sin(now / 1500)).toFixed(0) + ' C', 'CHG ' + Math.round(40 + 55 * p) + '%', 'HEALTH OK', 'SCAN ' + sc + '%'] : V === 'disk' ? ['READ ' + (140 + 8 * Math.sin(now / 500)).toFixed(0) + ' MB/s', 'TEMP ' + (34 + Math.sin(now / 1500)).toFixed(0) + ' C', 'SMART OK', 'SPIN 7200', 'SCAN ' + sc + '%'] : V === 'box' || V === 'stock' ? ['BIN A-' + (1 + Math.floor(p * 6)), 'COUNT ' + Math.round(40 + 58 * p), 'LOW 0', 'SYNC OK', 'SCAN ' + sc + '%'] : V === 'gear' ? ['SERVICE 50 h', 'PROPS OK', 'MOTORS OK', 'FIRMWARE OK', 'CHECK ' + Math.min(100, Math.round(p * 120)) + '%'] : V === 'sensor' ? ['RANGE ' + (62 + 6 * Math.sin(now / 700)).toFixed(0) + ' m', 'PTS ' + (240 + 12 * Math.sin(now / 500)).toFixed(0) + ' k/s', 'GNSS 18 sats', 'FIX RTK', 'SCAN ' + sc + '%'] : V === 'check' ? ['ITEMS 21', 'OK ' + Math.min(21, Math.floor(p * 24)), 'MISSING 0', 'READY', 'CHECK ' + Math.min(100, Math.round(p * 120)) + '%'] : ['ALT ' + alt + ' m', 'SPD ' + spd + ' m/s', 'GPS 10 sats', 'BAT ' + bat + ' V', 'SCAN ' + sc + '%'];
    x.fillStyle = 'rgba(11,14,18,.72)'; x.beginPath(); x.roundRect ? x.roundRect(W - 112, 6, 104, 82, 8) : x.rect(W - 112, 6, 104, 82); x.fill();
    x.font = '600 11px Consolas,"Courier New",monospace'; x.textAlign = 'right'; x.fillStyle = '#fff'; L.forEach((tx, k) => { if (k === 4) x.fillStyle = '#ff8a80'; x.fillText(tx, W - 14, 22 + k * 14); });
  };
  function frame(now) {
    if (!document.body.contains(cv)) return;
    const t = reduce ? 4 : (now - T0) / 1000, scroll = t * .9, frac = scroll % 1, base = Math.floor(scroll), par2 = heroMX;
    x.clearRect(0, 0, W, H);
    if (SC[V]) { SC[V](x, W, H, t, now, mini); overlay(t, now); if (!reduce) heroRAF = requestAnimationFrame(frame); return; }
    // horizon glow
    const hg = x.createLinearGradient(0, horizon - H * .3, 0, horizon + 8); hg.addColorStop(0, 'rgba(217,41,28,0)'); hg.addColorStop(1, 'rgba(255,90,70,.28)'); x.fillStyle = hg; x.fillRect(0, horizon - H * .3, W, H * .3 + 8);
    // scan beam position (in terrain u-space)
    const sweepU = Math.sin(t * .85) * .62;
    // terrain rows far -> near
    for (let i = 0; i < ROWS; i++) {
      const dd = (i - frac) / ROWS; if (dd <= 0) continue; const w = i + base, pts = [];
      for (let c = 0; c < COLS; c++) { const u = c / (COLS - 1) * 2 - 1, h = noise(u, w), P = proj(u, dd, h, par2); pts.push([P[0], P[1], P[2], P[3], h, u]); }
      x.beginPath(); pts.forEach((q, c) => c ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1])); x.strokeStyle = 'rgba(255,255,255,' + (.05 + .12 * pts[0][3]) + ')'; x.lineWidth = .7; x.stroke();
      for (const q of pts) {
        const rgb = ramp(q[4]), glow = Math.exp(-Math.pow(q[5] - sweepU, 2) / .018), a = Math.min(1, (.35 + .65 * q[3]) * (.7 + .3 * q[4]) + glow * .6), s2 = (1.1 + 3.1 * q[3]) * (mini ? .85 : 1) * (1 + glow * .3);
        x.fillStyle = 'rgba(' + Math.min(255, rgb[0] + glow * 150 | 0) + ',' + Math.min(255, rgb[1] + glow * 150 | 0) + ',' + Math.min(255, rgb[2] + glow * 150 | 0) + ',' + Math.min(1, a) + ')'; x.fillRect(q[0] - s2 / 2, q[1] - s2 / 2, s2, s2);
      }
    }
    // floor fade
    const ff = x.createLinearGradient(0, H * .8, 0, H); ff.addColorStop(0, 'rgba(18,22,28,0)'); ff.addColorStop(1, 'rgba(18,22,28,.55)'); x.fillStyle = ff; x.fillRect(0, H * .8, W, H * .2);
    // hovering object + laser fan
    const S = mini ? 15 : 27, ox = W * (mini ? .74 : .7) + heroMX * 18, oy = H * (mini ? .3 : .27) + Math.sin(t * 1.4) * (mini ? 3 : 5) + heroMY * 8, ang = t * 38;
    const tgt = []; for (let k = -5; k <= 5; k++) { const u = sweepU + k * .075, dd = .52 + .05 * Math.abs(k) + .03 * Math.sin(t * 2 + k), P = proj(u, dd, noise(u, 9 + base), par2); tgt.push(P); }
    const ly = oy + S * (V === 'drone' ? .6 : .9);
    tgt.forEach((P, k) => { const g = x.createLinearGradient(ox, ly, P[0], P[1]); g.addColorStop(0, 'rgba(255,90,70,.75)'); g.addColorStop(1, 'rgba(255,255,255,.12)'); x.strokeStyle = g; x.lineWidth = k === 5 ? 1.6 : 1; x.beginPath(); x.moveTo(ox, ly); x.lineTo(P[0], P[1]); x.stroke(); x.fillStyle = 'rgba(255,255,255,.9)'; x.beginPath(); x.arc(P[0], P[1], 1.6 + P[2], 0, 7); x.fill(); });
    x.fillStyle = 'rgba(255,90,70,.16)'; x.beginPath(); x.moveTo(ox, ly); x.lineTo(tgt[0][0], tgt[0][1]); x.lineTo(tgt[10][0], tgt[10][1]); x.closePath(); x.fill();
    sprite(ox, oy, S, ang, now);
    overlay(t, now);
    if (!reduce) heroRAF = requestAnimationFrame(frame);
  }
  heroRAF = requestAnimationFrame(frame);
}
// page-change line, card tilt, button ripple
(function () {
  document.addEventListener('mousemove', e => { const c = e.target.closest && e.target.closest('.stat,.tcard'); if (!c) return; const r = c.getBoundingClientRect(), px = (e.clientX - r.left) / r.width - .5, py = (e.clientY - r.top) / r.height - .5; c.style.transform = 'perspective(700px) rotateX(' + (-py * 9) + 'deg) rotateY(' + (px * 11) + 'deg) translateY(-4px)'; });
  document.addEventListener('mouseout', e => { const c = e.target.closest && e.target.closest('.stat,.tcard'); if (c) c.style.transform = ''; });
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('button.p,nav a'); if (!b) return; const r = b.getBoundingClientRect(), i = document.createElement('i'); i.className = 'rip'; i.style.left = (e.clientX - r.left) + 'px'; i.style.top = (e.clientY - r.top) + 'px'; b.appendChild(i); setTimeout(() => i.remove(), 650); });
})();
(function () {
  const b = document.body, mb = document.getElementById('menubtn'), bg = document.getElementById('navbg');
  if (mb) mb.addEventListener('click', () => b.classList.toggle('navopen'));
  if (bg) bg.addEventListener('click', () => b.classList.remove('navopen'));
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('nav a')) b.classList.remove('navopen'); });
})();
// ---------- offline status bar ----------
(function () {
  let bar; const el = () => bar ||= (() => { const d = document.createElement('div'); d.id = 'offbar'; document.body.appendChild(d); return d; })();
  const upd = () => {
    if (typeof Cloud === 'undefined' || !Cloud.pending) return;
    const n = Cloud.pending(), off = Cloud.isOffline(), f = Cloud.failed(), b = el();
    if (!n && !off && !f) { b.style.display = 'none'; return; }
    b.style.display = 'block'; b.className = off ? 'off' : f && !n ? 'bad' : 'sync';
    b.innerHTML = off ? 'Offline - you can keep working. ' + n + ' change(s) will sync when you have signal.' : n ? 'Syncing ' + n + ' change(s)...' : f + ' offline change(s) were refused by the server (no permission). <u data-offclr="1" style="cursor:pointer">OK</u>';
  };
  addEventListener('di-queue', upd); addEventListener('online', () => { upd(); setTimeout(upd, 1500); }); addEventListener('offline', upd);
  addEventListener('di-sync', async () => { try { if (view.page === 'team') return; await reload(); await loadStaff(); render(); } catch { } upd(); });
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-offclr]')) { Cloud.clearFailed(); upd(); } });
  setInterval(upd, 4000); setTimeout(upd, 500);
})();
function pageWipe() { let w = document.getElementById('wipe'); if (!w) { w = document.createElement('div'); w.id = 'wipe'; document.body.appendChild(w); } w.classList.remove('go'); void w.offsetWidth; w.classList.add('go'); }
// ---------- opening animation (reference: video intro - bold headline reveal, then the red LATRICS end card) ----------
function showIntro() {
  return; // intro splash turned off
  try { if (sessionStorage.getItem('di_intro') || (window.matchMedia && window.matchMedia('(prefers-reduced-motion:reduce)').matches)) return; sessionStorage.setItem('di_intro', '1'); } catch { }
  const d = document.createElement('div'); d.id = 'intro';
  d.innerHTML = '<div class="i1"><i class="ln"></i><small>LATRICS INNOVATION GROUP</small><h1>Every great inventory<br>begins with <span>order.</span></h1></div><div class="i2"><img src="latrics-logo-full.png" alt="LATRICS"><p>Asset Tracker &middot; Building Better Tomorrow</p></div>';
  d.onclick = () => d.remove(); document.body.appendChild(d);
  setTimeout(() => d.classList.add('out'), 3600); setTimeout(() => d.remove(), 4200);
}

// ---------- animated banner on every page ----------
const BANNER = { monitor: ['Monitoring', 'Flight hours, battery cycles, broken and replaced parts in one place.', 'drone'], pcs: ['PCs & Components', 'Every desktop with its monitor, keyboard, mouse and internal parts.', 'disk'], laptops: ['Laptops & Tablets', 'Who has each laptop or tablet, with charger, bag and other accessories.', 'disk'], drones: ['Drones', 'Every airframe, its flights, hours and condition.', 'drone'], batteries: ['Batteries', 'Charge cycles, last use and health of every pack.', 'battery'], sensors: ['Sensors & DGPS', 'Payloads, cameras, receivers and accessories.', 'sensor'], storage: ['Hard Disks & Storage', 'Who has each disk, what is on it and when it returns.', 'disk'], stock: ['Parts & Stock', 'Quantities, low-stock alerts and usage history.', 'stock'], others: ['Other Assets', 'Cases, bags, GCP mats and survey tools.', 'box'], boxes: ['Drone Boxes', 'What is packed in each box - scan to see it live.', 'box'], maint: ['Maintenance', 'Service intervals by flight hours and days - never miss a drone service.', 'gear'], pilots: ['Pilot Logbook', 'Flights and hours for every pilot, ready to export.', 'drone'], checks: ['Checklists', 'Dispatch, handover and return checks with sign-off.', 'check'], projects: ['Projects', 'Allocate drones and batteries, track every site.', 'drone'], reports: ['Reports & Settings', 'Export, import, back up and load your Excel data.', 'drone'], team: ['Team & Clients', 'Who can see and add what.', 'drone'], help: ['Help & Manual', 'How to use every part of the app.', 'drone'] };
function pageHead(title, sub) { return `<div class="pghead"><div><h1>${esc(title)}</h1><p>${esc(sub)}</p></div><div class="dt">${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div></div>`; }
function banner(title, sub) { return pageHead(title, sub); }


// ---------- dispatch checklists (modelled on the LiCopter P720 sheet) ----------
const R_ = (cat, pre, rows) => rows.map((r, i) => [pre + '-' + String(i + 1).padStart(3, '0'), cat, r[0], r[1] || '1']);
const CHK_TPL = {
  p720: {
    label: 'LiCopter P720 Drone Checklist', sub: 'Drone, payload, power system, accessories, and deployment inventory verification', doc: 'LAT/P720/CHK/001', model: 'LiCopter P720', link: 'drone', icon: 'drones',
    desc: 'Your actual LATRICS sheet: 21 items - drone, power, payload and accessories.',
    items: [...R_('Drone System', 'P720-DR', [['Drone Body'], ['Transmitter / RC'], ['Transmitter Antenna', '4'], ['Extra Propellers', '1 Set'], ['Landing Gear', '1 Set'], ['Tablet (Flying)']]),
      ...R_('Power System', 'P720-PW', [['Drone Batteries', '1 Set'], ['Drone Battery Charger'], ['Charger Connecting Box'], ['Charger Connecting Box Wires']]),
      ...R_('Payload System', 'P720-PD', [['Payload fitted (LiDAR / 61MP Camera / Oblique)'], ['Antenna'], ['Memory Card'], ['Power & GNSS Wire']]),
      ...R_('Accessories', 'P720-AC', [['Lens Cleaning Cloth'], ['Memory Card Reader'], ['Insulation Tapes'], ['Screwdriver Kit'], ['Type-C USB Cable'], ['Type-B USB Cable'], ['Extra Fasteners', '1 Set']])],
    extra: [['P720-DR-007', 'Drone System', 'UIN / serial plate legible on drone body', '1'], ['P720-DR-008', 'Drone System', 'Tablet charger and cable', '1'], ['P720-PW-005', 'Power System', 'LiPo fireproof / safety bag', '1'], ['P720-PW-006', 'Power System', 'Battery IDs and cycle counts recorded in Asset Tracker', '1 Set'],
      ['P720-PD-005', 'Payload System', 'Lens cap / sensor protective cover', '1'], ['P720-PD-006', 'Payload System', 'Payload mount locked and calibrated', '1'],
      ['P720-AC-008', 'Accessories', 'Hard disk / SSD for data backup (note Device ID)', '1'], ['P720-AC-009', 'Accessories', 'Documents: UIN, insurance, airspace permission, manual', '1 Set'], ['P720-AC-010', 'Accessories', 'Carrying / hard case - latches and foam OK', '1'], ['P720-AC-011', 'Accessories', 'Cable ties, pliers and spare screws pouch', '1'], ['P720-AC-012', 'Accessories', 'First-aid kit and fire safety (sand / extinguisher)', '1'], ['P720-AC-013', 'Accessories', 'GCP mats / DGPS (if the project needs them)', '1 Set'],
      ['P720-TS-001', 'Pre-flight Test', 'Power-on done, firmware version noted', '1'], ['P720-TS-002', 'Pre-flight Test', 'Compass / IMU calibration done', '1'], ['P720-TS-003', 'Pre-flight Test', 'GNSS lock / RTK fix confirmed', '1'], ['P720-TS-004', 'Pre-flight Test', 'RC link and failsafe tested', '1'], ['P720-TS-005', 'Pre-flight Test', 'Payload trigger / LiDAR spin test', '1'], ['P720-TS-006', 'Pre-flight Test', 'All batteries charged to 90% or more', '1 Set']]
  },
  drone: {
    label: 'Drone Checklist (other models)', sub: 'Drone, power system, payload and accessories verification', doc: 'LAT/DRN/CHK/001', model: '', link: 'drone', icon: 'drones', desc: 'Same layout for any other drone model.',
    items: [...R_('Drone System', 'DRN-DR', [['Drone body / airframe'], ['Propellers', '1 Set'], ['Motors'], ['Landing gear'], ['Remote controller / transmitter'], ['Tablet / display'], ['GPS module']]),
      ...R_('Power System', 'DRN-PW', [['Flight batteries', '1 Set'], ['Charger'], ['Charger cable']]),
      ...R_('Payload System', 'DRN-PD', [['Camera / sensor'], ['Gimbal'], ['Memory card']]),
      ...R_('Accessories', 'DRN-AC', [['Carrying case'], ['USB cables'], ['Tools / screwdriver kit'], ['Manuals / documents']])],
    extra: [['DRN-TS-001', 'Pre-flight Test', 'Compass / IMU calibration done', '1'], ['DRN-TS-002', 'Pre-flight Test', 'GNSS lock confirmed', '1'], ['DRN-TS-003', 'Pre-flight Test', 'RC link and failsafe tested', '1'], ['DRN-AC-005', 'Accessories', 'UIN, insurance and airspace permission copies', '1 Set']]
  },
  disk: {
    label: 'Hard Disk / SSD Data Kit Checklist', sub: 'Storage device, data and accessories verification at issue and return', doc: 'LAT/DSK/CHK/001', model: 'Hard disk / SSD', link: 'storage', icon: 'storage', desc: 'Issue / return check for a disk or SSD going to a project.',
    items: [...R_('Storage Device', 'DSK-SD', [['Hard disk / SSD (Device ID noted)'], ['Device ID label readable'], ['Disk health (SMART) checked']]),
      ...R_('Data', 'DSK-DT', [['Data copied and verified (2 copies)'], ['Previous project data removed / disk formatted']]),
      ...R_('Accessories', 'DSK-AC', [['USB 3.0 / Type-C cable'], ['Power adapter (if the disk needs one)'], ['Protective case / pouch']]),
      ...R_('Handover', 'DSK-HO', [['Custodian, project and return date written down']])],
    extra: [['DSK-DT-003', 'Data', 'Checksum / file count recorded', '1'], ['DSK-HO-002', 'Handover', 'Return condition photographed', '1']]
  },
  battery: {
    label: 'Battery and Charging Set Checklist', sub: 'Flight batteries, charger and safety items verification', doc: 'LAT/BAT/CHK/001', model: 'Battery set', link: 'battery', icon: 'batteries', desc: 'Check batteries, charger and LiPo safety before dispatch.',
    items: [...R_('Battery', 'BAT-BT', [['Flight batteries - IDs recorded', '1 Set'], ['Body: no swelling, dents or damage', '1 Set'], ['Connectors and terminals clean', '1 Set'], ['Cell voltage balanced', '1 Set'], ['Charged (90% or more) or at storage voltage', '1 Set'], ['Cycle count recorded', '1 Set']]),
      ...R_('Charging', 'BAT-CH', [['Battery charger'], ['Charger power cable'], ['Charger connecting box / wires']]),
      ...R_('Safety', 'BAT-SF', [['LiPo safety bag'], ['Battery labels / IDs readable']])],
    extra: [['BAT-SF-003', 'Safety', 'Fire safety (sand bucket / extinguisher) available', '1']]
  },
  kit: {
    label: 'Survey Field Kit Checklist', sub: 'DGPS, GCP and field-support equipment verification', doc: 'LAT/KIT/CHK/001', model: 'Survey field kit', link: '', icon: 'boxes', desc: 'DGPS, GCP mats and everything else that goes to site.',
    items: [...R_('DGPS', 'KIT-GP', [['DGPS base unit'], ['DGPS rover unit'], ['Antenna and cables'], ['Tripod / pole'], ['DGPS batteries and charger']]),
      ...R_('Ground Control', 'KIT-GC', [['GCP mats', '1 Set'], ['Measuring tape'], ['Markers / spray paint']]),
      ...R_('Support', 'KIT-SP', [['Laptop / tablet'], ['Power bank / extension cord'], ['First-aid kit'], ['Documents and permissions', '1 Set'], ['Hi-vis jackets / safety cones', '1 Set']])],
    extra: [['KIT-SP-006', 'Support', 'Weather meter (wind / anemometer)', '1'], ['KIT-SP-007', 'Support', 'Site contact numbers noted', '1']]
  }
};
const CHK_CLR = { 'Drone System': '#eef2fa', 'Power System': '#fff3e0', 'Payload System': '#fdeaea', 'Accessories': '#eef1f6', 'Pre-flight Test': '#e8f6ee', 'Storage Device': '#eef2fa', 'Data': '#e8f6ee', 'Handover': '#fff3e0', 'Battery': '#fff3e0', 'Charging': '#eef2fa', 'Safety': '#fdeaea', 'DGPS': '#eef2fa', 'Ground Control': '#e8f6ee', 'Support': '#eef1f6' };
const chkItem = r => ({ id: r[0], cat: r[1], name: r[2], req: r[3], have: '', state: '', cond: '', remarks: '' });
const chkStat = a => { const it = a.items || [], ok = it.filter(i => i.state === 'OK').length; return { total: it.length, ok, pend: it.filter(i => !i.state).length, bad: it.filter(i => i.state === 'Missing' || i.cond === 'Damage').length }; };
function chkMake(key, link) {
  const T = CHK_TPL[key], today = now().slice(0, 10);
  const a = { id: '', type: 'checklist', tpl: key, name: T.label + ' - ' + today, doc: T.doc, rev: '1.0', date: today, model: T.model, uas: '', client: '', checkedBy: Cloud.email() || '', linked: '', items: T.items.map(chkItem), overall: '', packedBy: '', verifiedDate: '', general: '', so: { issued: { n: '', d: '' }, received: { n: '', d: '' }, verified: { n: '', d: '' } }, status: 'Draft', logs: [], files: [], checklist: [] };
  a.group = (link && link.group) || ((S.assets.find(x => x.group) || {}).group) || '';   // so team members (who only see their own group) can see it
  if (link) { a.linked = link.id; a.uas = link.uin || link.serial || link.name || ''; a.model = link.model || a.model; a.client = link.owner || link.custodian || ''; a.name = T.label + ' - ' + link.name + ' - ' + today; addCompRows(a, link); }
  return a;
}
async function chkNew(key, link) { const a = chkMake(key, link); a.group = ROLE === 'site' ? (MYGROUPS.includes(link && link.group) ? link.group : MYGROUPS[0] || '') : ((link && link.group) || ''); a.id = await call('uid'); await persist(a); await reload(); view = { page: 'checks', id: a.id, tab: 'details', q: '', cat: '', st: '' }; render(); }
function chkBadge(a) { const k = chkStat(a); return a.status === 'Completed' ? (k.bad ? '<span class="b bad">Not ready</span>' : '<span class="b ok">Ready</span>') : '<span class="b warn">Draft</span>'; }
function checksPage() {
  const L = [...(S.checks || [])].sort((x, y) => (y.date || '').localeCompare(x.date || '') || (y.name || '').localeCompare(x.name || ''));
  return `<h2>Checklists</h2><p class="muted">Start a dispatch / handover / return check. Every form has Qty, OK / Missing, Good / Damage, remarks, summary and sign-off - like your paper sheet - and the result is saved into the history of the drone, battery or disk.</p>
<div class="grid" style="margin-bottom:16px">${Object.entries(CHK_TPL).map(([k, T]) => `<div class="card" style="margin:0"><div style="display:flex;gap:10px;align-items:center"><span class="timg">${svgI(T.icon)}</span><b>${esc(T.label)}</b></div><p class="muted" style="margin:8px 0">${esc(T.desc)} (${T.items.length} items)</p><button class="p" data-chk="new:${k}">Start</button> <button data-chk="blank:${k}">Blank PDF</button></div>`).join('')}</div>
<h3>Saved checklists (${L.length})</h3><div class="card"><table><tr><th>Date</th><th>Checklist</th><th>Client / project</th><th>Checked by</th><th>Items OK</th><th>Result</th></tr>${L.map(c => { const k = chkStat(c); return `<tr class="row" data-open="${c.id}"><td>${esc(c.date)}</td><td><b>${esc(c.name)}</b></td><td>${esc(c.client)}</td><td>${esc(c.checkedBy)}</td><td>${k.ok} / ${k.total}</td><td>${chkBadge(c)}</td></tr>`; }).join('') || '<tr><td colspan="6" class="muted">No checklists yet - click Start on a form above.</td></tr>'}</table></div>`;
}
function chkSumHtml(a) {
  const k = chkStat(a), bad = k.bad > 0, ready = !bad && !k.pend, col = bad ? '#d9291c' : ready ? '#1b8a3e' : '#e0a100';
  return `<div class="grid"><div class="stat"><b>${k.total}</b><span>Total items</span></div><div class="stat"><b>${k.ok}</b><span>Items available (OK)</span></div><div class="stat"><b style="color:${bad ? '#d9291c' : 'inherit'}">${k.bad}</b><span>Missing / damaged</span></div><div class="stat"><b>${k.pend}</b><span>Still to check</span></div></div>
<div class="alrt" style="margin-top:12px;cursor:default;border-left:5px solid ${col}"><div><b>${bad ? 'NOT READY - do not deploy' : ready ? 'Ready for dispatch' : 'Checklist in progress'}</b><br><span class="muted">${bad ? 'Fix or replace the missing / damaged items, or record them in Remarks and get them acknowledged before operation.' : ready ? 'All items are available and in good condition.' : k.pend + ' item(s) still need a status.'}</span></div></div>`;
}
function checkDetail(a) {
  const T = CHK_TPL[a.tpl] || CHK_TPL.p720, links = T.link ? S.assets.filter(x => x.type === T.link) : [], done = a.status === 'Completed', hasSug = (T.extra || []).some(r => !(a.items || []).some(i => i.id === r[0]));
  const inp = (k, v, ph = '', ty = 'text') => `<input type="${ty}" data-cf="${k}" value="${esc(v)}" placeholder="${ph}">`;
  const so = (r, l) => `<tr><td><b>${l}</b></td><td><input data-cs="${r}:n" value="${esc(a.so?.[r]?.n)}" placeholder="Name"></td><td style="color:#999">signature on the printed copy</td><td><input type="date" data-cs="${r}:d" value="${esc(a.so?.[r]?.d)}"></td></tr>`;
  const opts = (list, cur) => list.map(o => `<option ${o === cur ? 'selected' : ''}>${o}</option>`).join('');
  return `<div class="bar"><button data-back="1">← Back</button><h2 style="margin:0">${esc(a.name)}</h2>${chkBadge(a)}<span style="flex:1"></span><button data-chk="allok">All OK / Good</button>${hasSug ? '<button data-chk="sugg">+ Suggested items</button>' : ''}<button data-chk="addrow">+ Add row</button><button data-chk="pdf">PDF (print / sign)</button><button data-chk="dup">Duplicate</button>${done ? '<button data-chk="reopen">Re-open</button>' : '<button class="p" data-chk="complete">Mark completed</button>'}<button class="d" data-del="${a.id}">Delete</button></div>
<div class="card"><div class="form">
<div><label>Checklist title</label>${inp('name', a.name)}</div><div><label>Document No.</label>${inp('doc', a.doc)}</div><div><label>Revision</label>${inp('rev', a.rev)}</div>
<div><label>Checklist date</label>${inp('date', a.date, '', 'date')}</div><div><label>Drone / item model</label>${inp('model', a.model)}</div><div><label>UAS serial no. / device ID</label>${inp('uas', a.uas)}</div>
<div><label>Client / project</label>${inp('client', a.client)}</div><div><label>Checked by</label>${inp('checkedBy', a.checkedBy)}</div>
${T.link ? `<div><label>Linked ${T.link === 'storage' ? 'disk' : T.link} (fills the fields and logs the result)</label><select data-cf="linked"><option value=""></option>${links.map(x => `<option value="${x.id}" ${x.id === a.linked ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>` : ''}</div></div>
<div class="card" style="overflow:auto"><table class="chk"><tr><th>#</th><th>Asset ID</th><th>Category</th><th>Item</th><th>Qty req.</th><th>Qty avail.</th><th>Status</th><th>Condition</th><th>Remarks</th><th></th></tr>
${(a.items || []).map((i, n) => `<tr style="border-left:5px solid ${i.state === 'Missing' || i.cond === 'Damage' ? '#d9291c' : i.state === 'OK' ? '#1b8a3e' : 'transparent'}"><td>${n + 1}</td><td><input style="width:105px" data-ci="${n}:id" value="${esc(i.id)}"></td><td style="background:${CHK_CLR[i.cat] || '#eef1f6'}"><input data-ci="${n}:cat" value="${esc(i.cat)}" style="width:120px;font-weight:600"></td><td><input data-ci="${n}:name" value="${esc(i.name)}"${i.sug ? ' title="Suggested addition"' : ''}></td><td><input style="width:60px" data-ci="${n}:req" value="${esc(i.req)}"></td><td><input style="width:60px" data-ci="${n}:have" value="${esc(i.have)}"></td><td><select data-ci="${n}:state">${opts(['', 'OK', 'Missing'], i.state)}</select></td><td><select data-ci="${n}:cond">${opts(['', 'Good', 'Damage'], i.cond)}</select></td><td><input data-ci="${n}:remarks" value="${esc(i.remarks)}" placeholder="Remarks"></td><td><button class="s d" data-chk="delrow:${n}">✕</button></td></tr>`).join('')}</table></div>
<h3>Checklist completion summary</h3><div class="card"><div id="chksum">${chkSumHtml(a)}</div><div class="form" style="margin-top:12px"><div><label>Overall condition</label><select data-cf="overall">${opts(['', 'Acceptable', 'Not acceptable'], a.overall)}</select></div><div><label>Packed / stored by</label>${inp('packedBy', a.packedBy)}</div><div><label>Verified date</label>${inp('verifiedDate', a.verifiedDate, '', 'date')}</div><div class="w"><label>General remarks</label><textarea rows="3" data-cf="general">${esc(a.general)}</textarea></div></div></div>
<h3>Authorization and sign-off</h3><div class="card"><table><tr><th>Role</th><th>Name</th><th>Signature</th><th>Date</th></tr>${so('issued', 'Issued By')}${so('received', 'Received By')}${so('verified', 'Verified By')}</table><p class="muted">Any missing, damaged or substituted item must be written in Remarks and acknowledged before operation. Changes save automatically.</p></div>`;
}
function chkChange(a, t) {
  const d = t.dataset; let redraw = false;
  if (d.cf !== undefined) {
    a[d.cf] = t.value;
    if (d.cf === 'linked') { const x = A(t.value); if (x) { a.uas = x.uin || x.serial || x.name || a.uas; a.model = x.model || a.model; a.client = x.owner || x.custodian || a.client; addCompRows(a, x); } redraw = true; }
  } else if (d.ci !== undefined) {
    const [i, k] = d.ci.split(':'), it = a.items[+i]; it[k] = t.value;
    if (k === 'state') { if (t.value === 'OK') { if (!it.cond) it.cond = 'Good'; if (it.have === '') it.have = (String(it.req).match(/^\d+/) || ['1'])[0]; } if (t.value === 'Missing') it.have = '0'; redraw = true; }
    if (k === 'cond') redraw = true;
  } else { const [r, k] = d.cs.split(':'); (a.so[r] ||= { n: '', d: '' })[k] = t.value; }
  persist(a);
  if (redraw) render(); else { const el = document.getElementById('chksum'); if (el) el.innerHTML = chkSumHtml(a); }
}
async function chkAction(v) {
  const [k, arg] = v.split(':'), a = view.id ? A(view.id) : null;
  if (k === 'new') return chkNew(arg);
  if (k === 'blank') return chkPdf(chkMake(arg), true);
  if (k === 'newfor') { const x = A(view.id); if (!x) return; const key = x.type === 'drone' ? ((x.model || '').trim() && !/p720/i.test(x.model + x.name) ? 'drone' : 'p720') : x.type === 'storage' ? 'disk' : x.type === 'battery' ? 'battery' : x.type === 'box' ? 'kit' : 'drone'; return chkNew(key, x); }
  if (!a || a.type !== 'checklist') return;
  if (k === 'pdf') return chkPdf(a);
  if (k === 'addrow') a.items.push({ id: '', cat: a.items.length ? a.items[a.items.length - 1].cat : 'Accessories', name: 'New item', req: '1', have: '', state: '', cond: '', remarks: '' });
  else if (k === 'delrow') a.items.splice(+arg, 1);
  else if (k === 'allok') a.items.forEach(i => { i.state = 'OK'; i.cond = 'Good'; i.have = (String(i.req).match(/^\d+/) || ['1'])[0]; });
  else if (k === 'sugg') { const T = CHK_TPL[a.tpl]; (T.extra || []).forEach(r => { if (!a.items.some(i => i.id === r[0])) a.items.push({ ...chkItem(r), sug: true }); }); }
  else if (k === 'dup') { const b = JSON.parse(JSON.stringify(a)); b.id = await call('uid'); b.name = a.name + ' (copy)'; b.date = now().slice(0, 10); b.status = 'Draft'; b.overall = ''; b.general = ''; b.verifiedDate = ''; b.items.forEach(i => { i.have = ''; i.state = ''; i.cond = ''; i.remarks = ''; }); b.so = { issued: { n: '', d: '' }, received: { n: '', d: '' }, verified: { n: '', d: '' } }; await persist(b); await reload(); view.id = b.id; return render(); }
  else if (k === 'reopen') a.status = 'Draft';
  else if (k === 'complete') {
    const c = chkStat(a); if (c.pend && !confirm(c.pend + ' item(s) have no status yet. Mark the checklist completed anyway?')) return;
    a.status = 'Completed'; a.verifiedDate ||= now().slice(0, 10); if (!a.overall) a.overall = c.bad ? 'Not acceptable' : 'Acceptable';
    const x = a.linked ? A(a.linked) : null;
    if (x) { const bad = a.items.filter(i => i.state === 'Missing' || i.cond === 'Damage').map(i => i.name + ' (' + (i.state === 'Missing' ? 'missing' : 'damage') + (i.remarks ? ': ' + i.remarks : '') + ')'); await call('addLog', [x, { id: await call('uid'), ts: now(), kind: 'inspection', notes: 'Checklist ' + a.doc + ' (' + a.date + '): ' + c.ok + '/' + c.total + ' OK' + (bad.length ? '. Issues: ' + bad.join('; ') : '. No issues.') }]); }
  }
  await persist(a); await reload(); render();
}
let _logoP; const logoData = () => _logoP ||= new Promise(r => { const i = new Image(); i.onload = () => { try { const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext('2d').drawImage(i, 0, 0); r(c.toDataURL('image/png')); } catch { r(''); } }; i.onerror = () => r(''); i.src = 'latrics-logo-full.png'; });
async function chkPdf(a, blank) {
  const T = CHK_TPL[a.tpl] || CHK_TPL.p720, logo = await logoData(), k = chkStat(a), U = '<span style="color:#888">______________</span>';
  const cell = (v, ph, col) => v ? `<b style="color:${col}">${esc(v)}</b>` : `<span style="color:#9aa3b0">${ph}</span>`;
  const hdr = (l, v) => `<td class="h">${l}</td><td>${v ? esc(v) : U}</td>`;
  const rows = (a.items || []).map((i, n) => `<tr><td class="c">${n + 1}</td><td>${esc(i.id)}</td><td style="background:${CHK_CLR[i.cat] || '#eef1f6'};font-weight:700">${esc(i.cat)}</td><td>${esc(i.name)}</td><td class="c">${esc(i.req)}</td><td class="c">${i.have !== '' ? esc(i.have) : '______'}</td><td class="c">${cell(i.state, 'OK / Missing', i.state === 'Missing' ? '#d9291c' : '#1b8a3e')}</td><td class="c">${cell(i.cond, 'Good / Damage', i.cond === 'Damage' ? '#d9291c' : '#1b8a3e')}</td><td>${i.remarks ? esc(i.remarks) : '__________'}</td></tr>`).join('');
  const sg = (r, l) => `<tr><td class="h">${l}</td><td>${a.so?.[r]?.n ? esc(a.so[r].n) : '__________________'}</td><td>__________________</td><td>${a.so?.[r]?.d ? esc(a.so[r].d) : '____/____/____'}</td></tr>`;
  const body = `<style>@page{size:A4 landscape;margin:10mm}body{font-family:Segoe UI,Arial,sans-serif;font-size:11px;color:#222;margin:0}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d5dbe5;padding:5px 7px;vertical-align:middle}th{background:#2b2f36;color:#fff;font-size:10.5px}th.s{background:#d9291c}td.h{background:#f3f5f9;font-weight:700;width:14%}td.c{text-align:center}tr{page-break-inside:avoid}h1{color:#d9291c;text-align:center;margin:6px 0 2px;font-size:22px}h2{color:#d9291c;text-align:center;margin:14px 0 6px;font-size:16px;letter-spacing:1px}.sub{text-align:center;color:#555;font-size:13px;margin-bottom:8px}.note{background:#fff6e6;border:1px solid #f1dfb8;padding:7px 10px;margin:8px 0}.ft{text-align:center;color:#8a93a1;font-size:10px;margin-top:8px}</style>
<div>${logo ? `<img src="${logo}" style="height:34px">` : '<b style="color:#d9291c;font-size:20px">LATRICS</b> <span style="color:#666">Building Better Tomorrow</span>'}</div>
<h1>${esc(T.label)}</h1><div class="sub">${esc(T.sub)}</div>
<table><tr>${hdr('Document No.', a.doc)}${hdr('Revision / Issue Date', 'Rev. ' + (a.rev || '1.0'))}</tr><tr>${hdr('Checklist Type', T.label.replace(/ Checklist.*/, '') + ' Inventory')}${hdr('Checklist Date', blank ? '' : a.date)}</tr><tr>${hdr('Drone / Item Model', a.model)}${hdr('UAS Serial No. / Device ID', a.uas)}</tr><tr>${hdr('Client / Project', a.client)}${hdr('Checked By', blank ? '' : a.checkedBy)}</tr></table>
<div class="note"><b>Instruction</b><br>Check each item physically before dispatch, handover, and return. Mark quantity available, status, condition, storage location, and remarks. Do not deploy the drone if any critical flight item is missing, damaged, loose, or unsuitable for operation.</div>
<h2>ITEM CHECKLIST</h2><table><tr><th>S. No.</th><th>Asset ID</th><th>Category</th><th>Item Name</th><th>Qty Req.</th><th>Qty Avail.</th><th class="s">Status</th><th>Condition</th><th>Remarks</th></tr>${rows}</table>
<h2>CHECKLIST COMPLETION SUMMARY</h2><table><tr><td class="h">Total Items</td><td>${k.total}</td><td class="h">Items Available</td><td>${blank ? U : k.ok}</td><td class="h">Missing / Damaged Items</td><td>${blank ? U : k.bad}</td></tr><tr><td class="h">Overall Condition</td><td>${a.overall ? `<b>${esc(a.overall)}</b>` : '&#9744; Acceptable &nbsp; &#9744; Not Acceptable'}</td><td class="h">Packed / Stored By</td><td>${a.packedBy ? esc(a.packedBy) : U}</td><td class="h">Verified Date</td><td>${a.verifiedDate ? esc(a.verifiedDate) : '____/____/____'}</td></tr><tr><td class="h">General Remarks</td><td colspan="5" style="height:46px">${esc(a.general)}</td></tr></table>
<div class="note"><b>Checklist Use</b><br>This checklist must be completed during packing, delivery, receipt, or field deployment verification. Any missing, damaged, or substituted item must be recorded in the Remarks column and acknowledged before operation.</div>
<h2>AUTHORIZATION AND SIGN-OFF</h2><table><tr><th>Role</th><th>Name</th><th>Signature</th><th>Date</th></tr>${sg('issued', 'Issued By')}${sg('received', 'Received By')}${sg('verified', 'Verified By')}</table>
<div class="ft">Latrics Aerospace Private Limited | ${esc(T.label)} | www.latrics.com</div>`;
  await call('savePdf', { name: (T.label + (blank ? '-blank' : '-' + a.date)).replace(/[^\w-]+/g, '_') + '.pdf', html: '<html><body>' + body + '</body></html>', landscape: true });
}


// ---------- maintenance schedule ----------
function svcInfo(a) {
  const logs = [...(a.logs || [])].sort((x, y) => (x.ts || '').localeCompare(y.ts || '')), last = [...logs].reverse().find(l => l.kind === 'service');
  const fl = logs.filter(l => l.kind === 'flight'), hrs = arr => arr.reduce((s, l) => s + (parseFloat(l.hours) || 0), 0);
  const tot = hrs(fl), at = last ? hrs(fl.filter(l => (l.ts || '') <= (last.ts || ''))) : 0, since = Math.round((tot - at) * 10) / 10;
  const base = last ? (last.ts || '').slice(0, 10) : (a.date || ''), dsince = base ? Math.floor((Date.now() - new Date(base).getTime()) / 864e5) : null;
  const H = parseFloat(a.svcHours) || 0, D = parseFloat(a.svcDays) || 0;
  const hl = H ? Math.round((H - since) * 10) / 10 : null, dl = D && dsince != null && !isNaN(dsince) ? D - dsince : null;
  let state = 'none';
  if (H || D) { state = 'ok'; if ((hl != null && hl <= 0) || (dl != null && dl <= 0)) state = 'due'; else if ((hl != null && hl <= H * .15) || (dl != null && dl <= Math.max(7, D * .1))) state = 'soon'; }
  const parts = []; if (hl != null) parts.push(hl <= 0 ? Math.abs(hl) + ' h over' : hl + ' h left'); if (dl != null) parts.push(dl <= 0 ? Math.abs(dl) + ' days over' : dl + ' days left');
  return { last, lastDate: last ? (last.ts || '').slice(0, 10) : '', tot: Math.round(tot * 10) / 10, since, dsince, hl, dl, state, note: parts.join(', ') };
}
const svcBadge = s => s === 'due' ? '<span class="b bad">Service due</span>' : s === 'soon' ? '<span class="b warn">Due soon</span>' : s === 'ok' ? '<span class="b ok">OK</span>' : '<span class="b">Not set</span>';
function expCard() {
  const E = expiries(); if (!E.length) return '<div class="card"><b>Document &amp; calibration dates</b><p class="muted" style="margin:6px 0 0">Open a drone, sensor or DGPS and fill <b>UIN / Insurance / Flight permission valid until</b> or <b>Calibration due / Warranty valid until</b>. The app then warns you 30 days before they run out.</p></div>';
  return '<div class="card" style="overflow:auto"><b>Document &amp; calibration dates</b><table><tr><th>Item</th><th>What</th><th>Valid until</th><th>Left</th><th></th></tr>' + E.map(e => '<tr data-open="' + e.a.id + '" style="cursor:pointer"><td><b>' + esc(e.a.name) + '</b></td><td>' + e.label + '</td><td>' + e.date + '</td><td>' + (e.left < 0 ? -e.left + ' d over' : e.left + ' d') + '</td><td><span class="b ' + (e.state === 'ok' ? 'ok' : e.state) + '">' + (e.state === 'bad' ? 'Expired' : e.state === 'warn' ? 'Renew soon' : 'OK') + '</span></td></tr>').join('') + '</table></div>';
}
function maintPage() {
  const D = S.assets.filter(a => a.type === 'drone'), ord = { due: 0, soon: 1, ok: 2, none: 3 };
  const rows = D.map(a => ({ a, m: svcInfo(a) })).sort((x, y) => ord[x.m.state] - ord[y.m.state]);
  const due = rows.filter(r => r.m.state === 'due').length, soon = rows.filter(r => r.m.state === 'soon').length;
  return `<p class="muted">Set how often each drone needs service - by flight hours, by days, or both. The app counts the hours flown since the last <b>Service</b> entry in its history and warns you on the Dashboard.</p>
<div class="grid" style="margin-bottom:14px"><div class="stat"><b>${D.length}</b><span>Drones</span></div><div class="stat"><b style="color:${due ? '#d9291c' : 'inherit'}">${due}</b><span>Service due</span></div><div class="stat"><b>${soon}</b><span>Due soon</span></div><div class="stat"><b>${rows.filter(r => r.m.state === 'none').length}</b><span>No interval set</span></div></div>
<div class="card noprint"><div class="bar" style="margin:0"><select id="m_drone">${D.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select><input type="date" id="m_ts" value="${now().slice(0, 10)}"><input id="m_notes" placeholder="What was done (props, motors, firmware, gimbal...)" style="max-width:340px"><input id="m_by" placeholder="Done by" style="max-width:150px"><button class="p" data-mnt="log">Record service</button><button data-mnt="defaults">Set 50 h / 180 days where empty</button></div></div>
${expCard()}
<div class="card"><table><tr><th>Drone</th><th>Total hrs</th><th>Last service</th><th>Hrs since</th><th>Every (hrs)</th><th>Every (days)</th><th>Left</th><th>Status</th></tr>${rows.map(({ a, m }) => `<tr><td data-open="${a.id}" style="cursor:pointer"><b>${esc(a.name)}</b><br><span class="muted">${esc(a.model || a.uin || '')}</span></td><td>${m.tot}</td><td>${m.lastDate || '<span class="muted">never</span>'}</td><td>${m.since}</td><td><input type="number" min="0" style="width:80px" data-mint="${a.id}:svcHours" value="${esc(a.svcHours ?? '')}"></td><td><input type="number" min="0" style="width:80px" data-mint="${a.id}:svcDays" value="${esc(a.svcDays ?? '')}"></td><td>${esc(m.note) || '-'}</td><td>${svcBadge(m.state)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No drones yet.</td></tr>'}</table></div>`;
}
async function mntAction(v) {
  if (v === 'log') {
    const x = A($('#m_drone').value), ts = $('#m_ts').value, notes = $('#m_notes').value.trim(), by = $('#m_by').value.trim();
    if (!x) return alert('Choose a drone first.'); if (!ts) return alert('Choose the service date.');
    await call('addLog', [x, { id: await call('uid'), ts: ts + 'T' + now().slice(11), kind: 'service', notes: (notes || 'Service done') + (by ? ' (by ' + by + ')' : ''), pilot: by }]);
  } else if (v === 'defaults') {
    const t = S.assets.filter(a => a.type === 'drone' && !(parseFloat(a.svcHours) || parseFloat(a.svcDays)));
    if (!t.length) return alert('Every drone already has an interval.'); if (!confirm('Set service every 50 flight hours / 180 days on ' + t.length + ' drone(s)? You can change each one afterwards.')) return;
    for (const a of t) { a.svcHours = 50; a.svcDays = 180; await persist(a); }
  }
  await reload(); render();
}

// ---------- pilot logbook ----------
const PP = { all: ['All time', 0], 30: ['Last 30 days', 30], 90: ['Last 90 days', 90], 365: ['Last 12 months', 365] };
function pilotData() {
  const per = PP[view.pp] ? view.pp : 'all', cut = PP[per][1] ? new Date(Date.now() - PP[per][1] * 864e5).toISOString().slice(0, 10) : '', out = [];
  S.assets.filter(a => a.type === 'drone').forEach(a => (a.logs || []).filter(l => l.kind === 'flight').forEach(l => { const ts = l.ts || ''; if (cut && ts.slice(0, 10) < cut) return; ((view.ps === 'each' ? String(l.pilot || '').split(/\s*[\/,&]\s*/).map(x => x.trim()).filter(Boolean) : [String(l.pilot || '').trim()]).concat([]).slice(0, 8)).forEach(nm => out.push({ pilot: nm || '(none)', ts, drone: a.name, hours: parseFloat(l.hours) || 0, loc: l.location || '', proj: l.project || '', crashed: !!l.crashed, notes: l.notes || '' })); }));
  out.sort((x, y) => y.ts.localeCompare(x.ts)); const by = {};
  out.forEach(f => { const p = by[f.pilot] ||= { name: f.pilot, flights: 0, hours: 0, last: '', drones: new Set(), projs: new Set(), crashes: 0 }; p.flights++; p.hours += f.hours; if (f.ts > p.last) p.last = f.ts; p.drones.add(f.drone); if (f.proj) p.projs.add(f.proj); if (f.crashed) p.crashes++; });
  return { per, F: out, P: Object.values(by).sort((x, y) => y.hours - x.hours) };
}
const r1 = n => Math.round(n * 10) / 10;
function pilotsPage() {
  const { per, F, P } = pilotData(), sel = `<select id="ps"><option value="">Crews as written (A / B)</option><option value="each" ${view.ps === 'each' ? 'selected' : ''}>Count each person separately</option></select><select id="pf">${Object.entries(PP).map(([k, [l]]) => `<option value="${k}" ${k === per ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  if (view.pilot) {
    const mine = F.filter(f => f.pilot === view.pilot), p = P.find(x => x.name === view.pilot) || { flights: 0, hours: 0, drones: new Set(), projs: new Set(), crashes: 0 };
    return `<div class="bar"><button data-pilot="">← All pilots</button><h2 style="margin:0">${esc(view.pilot === '(none)' ? 'Flights with no pilot name' : view.pilot)}</h2><span style="flex:1"></span>${sel}<button data-pl="csv">Excel (CSV)</button><button data-pl="pdf">PDF logbook</button></div>
<div class="grid" style="margin-bottom:14px"><div class="stat"><b>${p.flights}</b><span>Flights</span></div><div class="stat"><b>${r1(p.hours)}</b><span>Flight hours</span></div><div class="stat"><b>${p.drones.size}</b><span>Drones flown</span></div><div class="stat"><b>${p.projs.size}</b><span>Projects</span></div><div class="stat"><b>${p.crashes}</b><span>Crashes</span></div></div>
<div class="card"><table><tr><th>Date</th><th>Drone</th><th>Hours</th><th>Place</th><th>Project</th><th>Crash</th><th>Notes</th></tr>${mine.map(f => `<tr><td>${esc(f.ts.replace('T', ' '))}</td><td>${esc(f.drone)}</td><td>${f.hours || ''}</td><td>${esc(f.loc)}</td><td>${esc(f.proj)}</td><td>${f.crashed ? '<span class="b bad">Crash</span>' : ''}</td><td>${esc(f.notes)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No flights in this period.</td></tr>'}</table></div>`;
  }
  const q = (view.q || '').toLowerCase(), L = P.filter(p => !q || p.name.toLowerCase().includes(q)), none = P.find(p => p.name === '(none)');
  return `<p class="muted">Every flight you record in a drone's History is added here automatically, grouped by the <b>Pilot</b> name. Click a pilot for the full logbook, Excel and PDF.</p>
<div class="bar"><input type="search" id="q" placeholder="Search pilot..." value="${esc(view.q || '')}">${sel}<span class="muted">${L.length} pilot(s)${view.ps === 'each' ? '' : `, ${F.length} flight(s), ${r1(F.reduce((s, f) => s + f.hours, 0))} h`}</span><span style="flex:1"></span><button data-pl="all-csv">All pilots (Excel)</button></div>
${none ? `<div class="alrt" style="cursor:default;border-left:5px solid #e0a100"><div><b>${none.flights} flight(s) have no pilot name</b><br><span class="muted">Type the pilot's name when you record a flight (drone → History / Logs) so it counts in the logbook.</span></div></div>` : ''}
<div class="card"><table><tr><th>Pilot</th><th>Flights</th><th>Hours</th><th>Last flight</th><th>Drones flown</th><th>Projects</th><th>Crashes</th></tr>${L.map(p => `<tr class="row" data-pilot="${esc(p.name)}"><td><b>${esc(p.name === '(none)' ? '(no pilot name)' : p.name)}</b></td><td>${p.flights}</td><td>${r1(p.hours)}</td><td>${esc(p.last.slice(0, 10))}</td><td>${esc([...p.drones].join(', '))}</td><td>${p.projs.size}</td><td>${p.crashes ? `<span class="b bad">${p.crashes}</span>` : 0}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No flights recorded yet.</td></tr>'}</table></div>`;
}
async function pilotExport(kind) {
  const { F, P } = pilotData(), head = ['Date', 'Pilot', 'Drone', 'Hours', 'Place', 'Project', 'Crashed', 'Notes'], row = f => [f.ts.replace('T', ' '), f.pilot === '(none)' ? '' : f.pilot, f.drone, f.hours, f.loc, f.proj, f.crashed ? 'Yes' : '', f.notes];
  if (kind === 'all-csv') return call('saveFile', { name: 'pilot-logbook.csv', filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }], content: toCsv([['Pilot summary'], ['Pilot', 'Flights', 'Hours', 'Last flight', 'Drones', 'Projects', 'Crashes'], ...P.map(p => [p.name === '(none)' ? '' : p.name, p.flights, r1(p.hours), p.last.slice(0, 10), [...p.drones].join('; '), p.projs.size, p.crashes]), [], ['All flights'], head, ...F.map(row)]) });
  const mine = F.filter(f => f.pilot === view.pilot), nm = view.pilot === '(none)' ? 'no-pilot' : view.pilot, file = nm.replace(/[^\w-]+/g, '_');
  if (kind === 'csv') return call('saveFile', { name: 'logbook-' + file + '.csv', filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }], content: toCsv([['Pilot logbook', nm], head, ...mine.map(row)]) });
  const tot = r1(mine.reduce((s, f) => s + f.hours, 0)), td = 'border:1px solid #cfd6e2;padding:5px 7px';
  const body = `<p><b>Pilot:</b> ${esc(nm)} &nbsp; <b>Flights:</b> ${mine.length} &nbsp; <b>Total hours:</b> ${tot}</p><table style="border-collapse:collapse;width:100%;font-size:12px"><tr style="background:#2b2f36;color:#fff">${['Date', 'Drone', 'Hours', 'Place', 'Project', 'Crash', 'Notes'].map(h => `<th style="${td}">${h}</th>`).join('')}</tr>${mine.map(f => `<tr><td style="${td}">${esc(f.ts.replace('T', ' '))}</td><td style="${td}">${esc(f.drone)}</td><td style="${td}">${f.hours || ''}</td><td style="${td}">${esc(f.loc)}</td><td style="${td}">${esc(f.proj)}</td><td style="${td}">${f.crashed ? 'Yes' : ''}</td><td style="${td}">${esc(f.notes)}</td></tr>`).join('')}</table><p style="margin-top:40px">Pilot signature: ____________________ &nbsp;&nbsp; Verified by: ____________________</p>`;
  return call('savePdf', { name: 'logbook-' + file + '.pdf', html: docHtml('Pilot Logbook - ' + esc(nm), body), landscape: true });
}

// ---------- expiry dates (UIN, insurance, permission, calibration, warranty) ----------
const EXP_KEYS = [['uinExp', 'UIN / registration'], ['insExp', 'Insurance'], ['permExp', 'Flight permission'], ['calExp', 'Calibration'], ['warExp', 'Warranty']];
const EXP_WARN_DAYS = 30;
function expiries() {
  const t0 = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z').getTime(), out = [];
  S.assets.forEach(a => EXP_KEYS.forEach(([k, l]) => { const d = a[k]; if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return; const left = Math.round((new Date(d + 'T00:00:00Z').getTime() - t0) / 864e5); out.push({ a, k, label: l, date: d, left, state: left < 0 ? 'bad' : left <= EXP_WARN_DAYS ? 'warn' : 'ok' }); }));
  return out.sort((x, y) => x.left - y.left);
}
function expNote(e) { return e.left < 0 ? 'expired ' + (-e.left) + ' day(s) ago (' + e.date + ')' : e.left === 0 ? 'expires today' : 'expires in ' + e.left + ' day(s) (' + e.date + ')'; }
// ---------- alerts: low stock, battery health, overdue disks ----------
const BATT_WARN = 200, BATT_MAX = 300;
function alertList() {
  const L = [], today = new Date().toISOString().slice(0, 10);
  S.assets.filter(a => a.type === 'stock').forEach(a => { const s2 = stockState(a); if (s2 === 'Out of stock' || s2 === 'Low stock') L.push({ id: a.id, sev: s2 === 'Out of stock' ? 'bad' : 'warn', icon: 'stock', t: a.name, d: s2 + ' - ' + (qn(a) ?? '?') + ' ' + (a.unit || 'pcs') + (a.minQty ? ' (alert at ' + a.minQty + ')' : '') }); });
  S.assets.filter(a => a.type === 'battery').forEach(a => { const c = st(a).cycles; if (c >= BATT_WARN) L.push({ id: a.id, sev: c >= BATT_MAX ? 'bad' : 'warn', icon: 'batteries', t: a.name, d: c + ' charge cycles - ' + (c >= BATT_MAX ? 'replace now' : 'plan replacement') }); });
  S.assets.filter(a => a.type === 'storage' && a.dateReturn && a.dateReturn < today && !['Available', 'Spare', 'Lost'].includes(a.status)).forEach(a => L.push({ id: a.id, sev: 'warn', icon: 'storage', t: a.name, d: 'Return was due ' + a.dateReturn + (a.custodian ? ' - with ' + a.custodian : '') }));
  S.assets.filter(a => a.type === 'drone').forEach(a => { const m = svcInfo(a); if (m.state === 'due' || m.state === 'soon') L.push({ id: a.id, sev: m.state === 'due' ? 'bad' : 'warn', icon: 'drones', t: a.name, d: 'Service ' + (m.state === 'due' ? 'overdue' : 'due soon') + ' - ' + m.note }); });
  expiries().filter(e => e.state !== 'ok').forEach(e => L.push({ id: e.a.id, sev: e.state, icon: e.a.type === 'drone' ? 'drones' : e.a.type === 'sensor' || e.a.type === 'dgps' ? 'sensors' : 'checks', t: e.a.name, d: e.label + ' ' + expNote(e) }));
  (S.checks || []).forEach(c => { const k = chkStat(c); if (c.status === 'Completed' && k.bad) L.push({ id: c.id, sev: 'bad', icon: 'checks', t: c.name, d: k.bad + ' item(s) missing or damaged - not ready for dispatch' }); else if (c.status !== 'Completed' && (c.date || '') < today) L.push({ id: c.id, sev: 'warn', icon: 'checks', t: c.name, d: 'Checklist not completed (' + k.pend + ' item(s) unchecked)' }); });
  return L.sort((x, y) => (x.sev === 'bad' ? 0 : 1) - (y.sev === 'bad' ? 0 : 1));
}
function alertsCard() {
  const L = alertList(); if (!L.length) return '';
  return `<h3>Alerts (${L.length})</h3><div class="card">${L.slice(0, 12).map(x => `<div class="alrt" data-open="${x.id}"><span class="timg">${svgI(x.icon)}</span><div><b>${esc(x.t)}</b><br><span class="muted">${esc(x.d)}</span></div><span class="b ${x.sev}">${x.sev === 'bad' ? 'Urgent' : 'Soon'}</span></div>`).join('')}${L.length > 12 ? `<p class="muted">+ ${L.length - 12} more</p>` : ''}</div>`;
}
// ---------- load the three bundled Excel files in one click ----------
async function importSeed(auto) {
  if (typeof SEED === 'undefined') return alert('No bundled data in this build.');
  const have = S.assets.filter(a => SEED.assets.some(x => x.id === a.id)).length, fresh = SEED.assets.length - have;
  if (!fresh && !SEED.logs.length) return alert('Everything from your Excel files is already in the app.');
  const c = SEED.counts;
  if (!confirm((auto ? 'Your database has none of your Excel data yet.\n\n' : '') + 'Load your Excel data into the app?\n\n- ' + c.storage + ' hard disks / SSDs (TRACKING.xlsx)\n- ' + c.stock + ' stock items (Inventory stock.xlsx)\n- Mumbai Oblique: ' + c.drones + ' drones, ' + c.batteries + ' battery packs, ' + c.flights + ' flights with charge cycles\n\n' + fresh + ' new items will be added. Items already in the app are never overwritten.')) { if (auto) lsSet('di_seed_asked', '1'); return; }
  document.body.style.cursor = 'wait';
  try {
    const rows = SEED.assets.filter(a => !A(a.id)).map(a => ({ id: a.id, data: { ...a, status: a.status, logs: undefined, files: a.files || [], checklist: a.checklist || [] } }));
    for (let i = 0; i < rows.length; i += 100) await Cloud.upsert('assets', rows.slice(i, i + 100));
    const logs = SEED.logs.map(l => ({ id: l.id, asset_id: l.asset_id, data: l.data, created_by: Cloud.email() }));
    for (let i = 0; i < logs.length; i += 100) await Cloud.upsert('logs', logs.slice(i, i + 100));
    if (!P(SEED.project.id)) await persistP(SEED.project);
    await reload(); view = { page: 'dash', id: null, tab: 'details', q: '', cat: '', st: '' }; render();
    alert('Done. Added ' + rows.length + ' items, ' + logs.length + ' history entries and the Mumbai Oblique project.');
  } finally { document.body.style.cursor = ''; }
}

async function importWorkbook() {
  const wb = await call('pickWorkbook'); if (!wb) return;
  const items = []; const info = [];
  const mis = readMission(wb);
  if (mis) info.push(`${mis.sheet}: project “${mis.base}” – ${mis.flights} flights, drones ${mis.drones.join(', ')}, ${mis.packs} battery packs (${mis.newAssets} new items; ${mis.skipped.notOurs} other-company rows and the Trinity sheet skipped${mis.fixed ? '; ' + mis.fixed + ' day/month-swapped dates corrected' : ''})`);
  for (const [sheet, rows] of Object.entries(wb.sheets)) {
    if (/trinity/i.test(sheet)) continue;
    const hi = rows.findIndex(r => r.some(x => /device id/i.test(String(x))));
    if (hi >= 0) { const l = readStorage(rows, hi); items.push(...l); info.push(`${sheet}: ${l.length} storage devices`); continue; }
    const si = rows.findIndex(r => r.some(x => /^(name|item)/i.test(String(x).trim())) && r.some(x => /^(qty|quantity)/i.test(String(x).trim())));
    if (si >= 0) { const l = readStock(rows, si, sheet); items.push(...l); info.push(`${sheet}: ${l.length} stock items`); }
  }
  if (!items.length && !mis) { if (confirm('This file is not a disk register, stock sheet or mission log.\n\nImport it as a general inventory list instead (drones, batteries, sensors, DGPS, bags, etc.)?\nYou will pick the same file again.')) return importFrom('file:assets'); return; }
  if (!confirm(`Import from ${wb.name}?\n\n${info.join('\n')}\n\nExisting items are updated (never duplicated); history and photos are kept.`)) return;
  document.body.style.cursor = 'wait';
  try {
    const rows = items.map(n => { const old = A(n.id); const m = old ? { ...old, ...n, logs: undefined } : { ...n, status: n.status, logs: [], files: [], checklist: [] }; if (old && n.type === 'stock') { m.minQty = old.minQty; m.location = old.location; m.unit = old.unit || n.unit; } if (old && n.type === 'storage') { m.group = old.group; m.notes = old.notes; } return { id: n.id, data: stripLogs(m) }; });
    if (mis) mis.assets.forEach(a => rows.push({ id: a.id, data: stripLogs(a) }));
    for (let i = 0; i < rows.length; i += 100) await Cloud.upsert('assets', rows.slice(i, i + 100));
    if (mis) {
      for (let i = 0; i < mis.logs.length; i += 100) await Cloud.upsert('logs', mis.logs.slice(i, i + 100));
      await persistP(mis.project);
    }
    await reload(); if (mis) view = { page: 'projects', id: mis.project.id, tab: 'details', q: '', cat: '', st: '' }; render(); alert(`Imported:\n${info.join('\n')}`);
  } finally { document.body.style.cursor = ''; }
}

// ---------- reports ----------
function reports() {
  return `<h2>Reports &amp; Settings</h2><div class="card"><h3 style="margin-top:0">Reports</h3><div class="bar">
<button class="p" data-rep="inv-pdf">Full inventory (PDF)</button><button data-rep="issues-pdf">Missing / damaged report (PDF)</button>
<button data-rep="inv-csv">Inventory (CSV / Excel)</button><button data-rep="logs-csv">All history & flight logs (CSV)</button></div>
<div class="bar" style="margin-top:6px"><b>Monthly summary:</b> <input type="month" id="mr_month" value="${now().slice(0, 7)}" style="width:auto"><button class="p" data-rep="month-pdf">Monthly summary (PDF)</button><span class="muted">flights, hours, pilots, services, stock used, damage and what needs attention</span></div></div>
<div class="card"><h3 style="margin-top:0">Backup</h3><div class="bar"><button data-rep="backup">Save backup file</button><button data-rep="restore">Restore from backup</button></div>
<p class="muted">Data is stored locally on this PC. Use backup to move it to another PC.</p></div>
<div class="card"><h3 style="margin-top:0">Import inventory &amp; damages (Excel / CSV / link)</h3>
<p>Send one Excel sheet with all your drones, batteries, sensors, DGPS, mats, bags… plus components that are <b>missing or damaged</b>. Existing items (matched by serial / UIN / name) are updated, new ones are created, checklist items are marked, and damage records are added to the history. Re-importing never duplicates.</p>
<div class="bar"><button class="p" data-impsrc="file:assets">Import Excel / CSV file</button><button data-impsrc="link:assets">Link a Google Sheet / CSV link</button><button data-impsrc="template:assets">Download template</button></div></div>
<div class="card"><h3 style="margin-top:0">Import hard-disk register, parts stock &amp; project workbooks (Excel)</h3>
<p><b>Project workbook</b> (e.g. <i>Mumbai Oblique Status.xlsx</i>): reads the <b>MISSION LOGS</b> sheet and creates the project, its drones (LAT-006, LAT-003 …), every battery pack, each flight with hours / pilot / area / pass-fail, and a charge cycle per pack per flight. The Trinity sheet and Trinity drone rows are skipped. Model, serial and capacity are left blank for you to add; re-importing never overwrites what you typed.</p>
<p>Pick your <b>TRACKING.xlsx</b> (Device ID, Type, Brand, Capacity, Serial No., Project / Custodian, Status, Date of taken / return, Remarks) and/or your <b>Inventory stock .xlsx</b> (sheets Parts, Connectors, Screws – Category / Name / Qty). The sheets are detected automatically. Quantities like “10+8” are added up (the original text is kept as a note). Re-importing updates items and never duplicates.</p>
<div class="bar"><button data-rep="bulk-photos">Add many photos</button><button class="p" data-rep="load-seed">Load my Excel data (disks, stock, Mumbai Oblique)</button><button data-rep="imp-wb">Import another Excel file</button><button data-rep="storage-csv">Export hard disks (CSV)</button><button data-rep="stock-csv">Export stock (CSV)</button></div></div>
<div class="card"><h3 style="margin-top:0">Import flight data from your flying software</h3>
<p>Export the flight log (flight time, battery, pilot, place) from your flying software as <b>Excel or CSV</b>, then import it here. Each flight is added to the right drone (matched by serial / UIN / name), flight hours and counts update automatically, and the battery gets a charge cycle. Importing the same file twice does not duplicate anything.</p>
<div class="bar"><button class="p" data-impsrc="file">Import Excel / CSV file</button><button data-impsrc="link">Link a Google Sheet / CSV link</button><button data-impsrc="sync">Sync linked sheet now</button><button data-impsrc="template">Download template</button></div>
<p class="muted">Linked sheets re-sync automatically every time you open the app, so new flights appear without any manual work.</p></div>
<div class="card"><h3 style="margin-top:0">Sample data</h3><p>Fills the app with one complete working example (3 drones, batteries, sensor, DGPS, mats, a bag, a drone box, a project and history) so you can learn it. Everything is named “DEMO” and can be removed in one click.</p>
<div class="bar"><button class="p" data-rep="sample-load">Load sample data</button><button class="d" data-rep="sample-remove">Remove sample data</button></div></div>
<div class="card"><h3 style="margin-top:0">Cloud connection</h3><p>Signed in as <b>${esc(Cloud.email())}</b> (${esc(ROLE || 'no role')}).<br>QR codes open <b>${esc(S.base)}</b> – works from anywhere, even when this PC is off.</p>
<div class="bar"><button data-rep="signout">Sign out</button><button data-rep="reset">Change server settings</button></div>
<p class="muted">Admin edits everything. Site people (role “site”) can log in on the phone page and add entries. Anyone else who scans a QR can only view.</p></div>`;
}
const sectionTable = (items) => `<table border="1" cellspacing="0" cellpadding="5" style="border-collapse:collapse;width:100%;font-size:11px;margin-bottom:14px"><tr style="background:#e8ebf0"><th>Name</th><th>UIN</th><th>Serial</th><th>Model</th><th>Status</th><th>Flights/Hrs/Cycles</th><th>Issues</th></tr>
${items.map(a => `<tr><td>${esc(a.name)}</td><td>${esc(a.uin || '')}</td><td>${esc(a.serial || '')}</td><td>${esc(a.model || '')}</td><td>${esc(a.status || '')}</td><td>${a.type === 'battery' ? st(a).cycles + ' cycles' : a.type === 'drone' ? st(a).flights + ' / ' + st(a).hours + ' h' : ''}</td><td>${esc(st(a).issues.map(i => i.name + ' (' + i.state + ')').join(', '))}</td></tr>`).join('')}</table>`;
const docHtml = (title, body) => `<html><body style="font-family:Segoe UI,sans-serif;padding:20px"><h1 style="color:#2f3947">${title}</h1><p style="color:#666">Generated ${new Date().toLocaleString()}</p>${body}</body></html>`;
const csvCell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
const toCsv = rows => 'ï»¿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');

function monthSummary(ym) {
  const L = []; S.assets.forEach(a => (a.logs || []).forEach(l => { if ((l.ts || '').startsWith(ym)) L.push({ a, l }); }));
  const by = (arr, key) => { const m = {}; arr.forEach(x => { const k = key(x) || '(not entered)'; (m[k] ||= []).push(x); }); return Object.entries(m).sort((p, q) => q[1].length - p[1].length); };
  const fl = L.filter(x => x.l.kind === 'flight'), hrs = fl.reduce((t, x) => t + (parseFloat(x.l.hours) || 0), 0);
  const tbl = (head, rows) => rows.length ? '<table border="1" cellspacing="0" cellpadding="5" style="border-collapse:collapse;width:100%;font-size:11px;margin-bottom:12px"><tr style="background:#e8ebf0">' + head.map(h => '<th align="left">' + h + '</th>').join('') + '</tr>' + rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</table>' : '<p style="color:#888">None this month.</p>';
  const drones = by(fl, x => x.a.name).map(([n, v]) => [esc(n), v.length, v.reduce((t, x) => t + (parseFloat(x.l.hours) || 0), 0).toFixed(2)]);
  const pilots = by(fl, x => x.l.pilot).map(([n, v]) => [esc(n), v.length, v.reduce((t, x) => t + (parseFloat(x.l.hours) || 0), 0).toFixed(2)]);
  const projs = by(fl, x => x.l.project).map(([n, v]) => [esc(n), v.length, v.reduce((t, x) => t + (parseFloat(x.l.hours) || 0), 0).toFixed(2)]);
  const cyc = by(L.filter(x => x.l.kind === 'cycle'), x => x.a.name).map(([n, v]) => [esc(n), v.length]);
  const svc = L.filter(x => x.l.kind === 'service').map(x => [esc((x.l.ts || '').slice(0, 10)), esc(x.a.name), esc(x.l.notes || ''), esc(x.l.pilot || x.l.created_by || '')]);
  const dmg = L.filter(x => x.l.kind === 'damage' || x.l.crashed).map(x => [esc((x.l.ts || '').slice(0, 10)), esc(x.a.name), esc(x.l.severity || ''), esc(x.l.notes || '') + (x.l.crashed ? ' <b>(crashed)</b>' : '')]);
  const stk = by(L.filter(x => x.l.kind === 'stockin' || x.l.kind === 'stockout'), x => x.a.name).map(([n, v]) => [esc(n), v.filter(x => x.l.kind === 'stockin').length, v.filter(x => x.l.kind === 'stockout').length, esc(v.map(x => x.l.notes).join('; ').slice(0, 120))]);
  const low = S.assets.filter(a => a.type === 'stock' && ['Out of stock', 'Low stock'].includes(stockState(a))).map(a => [esc(a.name), esc(stockState(a)), (qn(a) ?? '?') + ' ' + esc(a.unit || '')]);
  const chk = (S.checks || []).filter(c => (c.date || '').startsWith(ym)).map(c => [esc(c.date), esc(c.name), esc(c.status || ''), esc(c.overall || '')]);
  const al = alertList().map(x => [x.sev === 'bad' ? '<b style="color:#d9291c">Urgent</b>' : 'Soon', esc(x.t), esc(x.d)]);
  const kpi = (n, l) => '<td style="border:1px solid #d5dbe5;padding:10px;text-align:center"><div style="font-size:24px;font-weight:700;color:#d9291c">' + n + '</div>' + l + '</td>';
  return '<table style="width:100%;border-collapse:collapse;margin-bottom:12px"><tr>' + kpi(fl.length, 'Flights') + kpi(hrs.toFixed(1), 'Flight hours') + kpi(L.filter(x => x.l.kind === 'cycle').length, 'Battery cycles') + kpi(svc.length, 'Services') + kpi(dmg.length, 'Damage / crash entries') + '</tr></table>'
    + '<h2>Flights by drone</h2>' + tbl(['Drone', 'Flights', 'Hours'], drones) + '<h2>Flights by pilot</h2>' + tbl(['Pilot / crew', 'Flights', 'Hours'], pilots) + '<h2>By project</h2>' + tbl(['Project', 'Flights', 'Hours'], projs)
    + '<h2>Battery charge cycles added</h2>' + tbl(['Battery', 'Cycles'], cyc) + '<h2>Services done</h2>' + tbl(['Date', 'Drone', 'What was done', 'By'], svc)
    + '<h2>Damage / missing / crashes</h2>' + tbl(['Date', 'Item', 'Severity', 'Notes'], dmg) + '<h2>Stock movement</h2>' + tbl(['Item', 'Times added', 'Times used', 'Details'], stk)
    + '<h2>Checklists this month</h2>' + tbl(['Date', 'Checklist', 'Status', 'Result'], chk)
    + '<h2>Needs attention now</h2>' + tbl(['Level', 'Item', 'Why'], al) + '<h2>Low / out of stock now</h2>' + tbl(['Item', 'State', 'Left'], low);
}
async function runReport(k) {
  const types = Object.keys(TYPES);
  if (k === 'month-pdf') { const ym = (document.getElementById('mr_month') || {}).value || now().slice(0, 7); await call('savePdf', { name: 'monthly-summary-' + ym + '.pdf', html: docHtml('LATRICS Asset Tracker - Monthly Summary ' + ym, monthSummary(ym)) }); return; }
  if (k === 'inv-pdf') await call('savePdf', { name: 'inventory-report.pdf', html: docHtml('Asset Tracker Report', types.map(t => { const it = S.assets.filter(a => a.type === t); return it.length ? `<h2>${TYPES[t].label} (${it.length})</h2>` + sectionTable(it) : ''; }).join('')) });
  if (k === 'issues-pdf') { const it = S.assets.filter(a => st(a).issues.length || a.status === 'Damaged'); await call('savePdf', { name: 'missing-damaged-report.pdf', html: docHtml('Missing / Damaged Report', it.length ? sectionTable(it) : '<p>No issues recorded.</p>') }); }
  if (k === 'inv-csv') await call('saveFile', { name: 'inventory.csv', filters: [{ name: 'CSV', extensions: ['csv'] }], content: toCsv([['Type', 'Category', 'Name', 'UIN', 'Serial', 'Model', 'Owner/Client', 'Status', 'Location', 'Date', 'Flights', 'Hours', 'Times outside', 'Crashes', 'Cycles', 'Issues', 'Notes'], ...S.assets.map(a => [TYPES[a.type].label, a.category, a.name, a.uin, a.serial, a.model, a.owner, a.status, a.location, a.date, st(a).flights, st(a).hours, st(a).out, st(a).crashes, st(a).cycles, st(a).issues.map(i => i.name + ' (' + i.state + ')').join('; '), a.notes])]) });
  if (k === 'load-seed') return importSeed();
  if (k === 'bulk-photos') return bulkPhotos();
  if (k === 'imp-wb') return importWorkbook();
  if (k === 'monitor-csv') await call('saveFile', { name: 'monitoring.csv', filters: [{ name: 'CSV', extensions: ['csv'] }], content: monitorCsv() });
  if (k === 'storage-csv') await call('saveFile', { name: 'hard-disk-register.csv', filters: [{ name: 'CSV', extensions: ['csv'] }], content: toCsv([['Device ID', 'Type', 'Brand', 'Capacity', 'Serial No.', 'Project / Custodian', 'Status', 'Date of taken', 'Date of Return', 'Remarks', 'Case / pouch', 'Case ID / remark'], ...S.assets.filter(a => a.type === 'storage').map(a => [a.name, a.driveType, a.brand, a.capacity, a.serial, a.custodian, a.status, a.dateTaken, a.dateReturn, a.location, a.casePouch, a.caseNote])]) });
  if (k === 'stock-csv') await call('saveFile', { name: 'parts-stock.csv', filters: [{ name: 'CSV', extensions: ['csv'] }], content: toCsv([['Category', 'Name', 'Qty', 'Unit', 'Level', 'Alert at', 'Location', 'Note'], ...S.assets.filter(a => a.type === 'stock').sort((x, y) => (x.category || '').localeCompare(y.category || '')).map(a => [a.category, a.name, qn(a) ?? '', a.unit, stockState(a), a.minQty, a.location, a.qtyNote])]) });
  if (k === 'logs-csv') await call('saveFile', { name: 'history-logs.csv', filters: [{ name: 'CSV', extensions: ['csv'] }], content: toCsv([['Asset', 'Type', 'When', 'Entry', 'Hours', 'Place', 'Pilot', 'Project', 'Crashed', 'Notes'], ...S.assets.flatMap(a => (a.logs || []).map(l => [a.name, TYPES[a.type].label, l.ts, KINDS[l.kind] || l.kind, l.hours, l.location, l.pilot, l.project, l.crashed ? 'Yes' : '', l.notes]))]) });
  if (k === 'backup') { const p = await call('saveFile', { name: `drone-inventory-backup-${now().slice(0, 10)}.json`, filters: [{ name: 'JSON', extensions: ['json'] }], content: JSON.stringify({ assets: S.assets, checks: S.checks || [], projects: S.projects }) }); if (p) alert('Saved: ' + p); }
  if (k === 'restore') {
    const txt = await call('readJson'); if (!txt) return;
    if (!confirm('Add/overwrite items from this backup into the cloud?')) return;
    const d = JSON.parse(txt); if (!Array.isArray(d.assets)) return alert('Not a valid backup');
    for (const a of [...d.assets, ...(d.checks || [])]) { await call('saveAsset', a); for (const l of a.logs || []) await call('upsertLog', [a, l]); }
    for (const p of d.projects || []) await call('saveProject', p);
    await reload(); render(); alert('Restored');
  }
  if (k === 'sample-load') {
    if (S.assets.some(a => a.id.startsWith('demo-'))) return alert('Sample data is already loaded.');
    if (!confirm('Add the DEMO sample data?')) return;
    document.body.style.cursor = 'wait';
    try { await loadSample(); await reload(); view = { page: 'dash', id: null, tab: 'details', q: '', cat: '', st: '' }; render(); alert('Sample data added. Explore Drones, Drone Boxes and Projects.'); }
    finally { document.body.style.cursor = ''; }
  }
  if (k === 'sample-remove') {
    if (!confirm('Delete all DEMO sample items?')) return;
    for (const a of S.assets.filter(a => a.id.startsWith('demo-'))) await Cloud.del('assets', a.id);
    for (const p of S.projects.filter(p => p.id.startsWith('demo-'))) await Cloud.del('projects', p.id);
    await reload(); render();
  }
  if (k === 'signout') { Cloud.signOut(); location.reload(); }
  if (k === 'reset') { if (confirm('Change server settings?')) { try { localStorage.removeItem('di_cfg'); } catch { } Cloud.signOut(); location.reload(); } }
}
async function assetReport(a) {
  const qr = await call('qr', { kind: 'a', id: a.id }), s = st(a);
  const rows = o => Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(v)}</td></tr>`).join('');
  const body = `<img src="${qr}" style="float:right;width:130px"><h2>${esc(a.name)} <small>(${TYPES[a.type].label})</small></h2><table border="1" cellspacing="0" cellpadding="5" style="border-collapse:collapse;font-size:12px">${rows({ Category: a.category, UIN: a.uin, Serial: a.serial, Model: a.model, Client: a.owner, Status: a.status, Location: a.location, Date: a.date, Specs: a.extra, Flights: a.type === 'drone' ? s.flights : '', Hours: a.type === 'drone' ? s.hours : '', 'Times outside': a.type === 'drone' ? s.out : '', Crashes: a.type === 'drone' ? s.crashes : '', Cycles: a.type === 'battery' ? s.cycles : '', Notes: a.notes })}</table>
<h3>Checklist</h3><table border="1" cellspacing="0" cellpadding="5" style="border-collapse:collapse;width:100%;font-size:12px">${(a.checklist || []).map(c => `<tr><td>${esc(c.name)}${c.partName ? ' (' + esc(c.partName) + ')' : ''}</td><td>${esc(c.serial || '')}</td><td>${esc(c.state)}</td><td>${esc(c.note || '')}</td></tr>`).join('')}</table>
<h3>History</h3><table border="1" cellspacing="0" cellpadding="5" style="border-collapse:collapse;width:100%;font-size:11px">${[...(a.logs || [])].reverse().map(l => `<tr><td>${esc((l.ts || '').replace('T', ' '))}</td><td>${KINDS[l.kind] || l.kind}${l.crashed ? ' (CRASHED)' : ''}</td><td>${esc(l.hours || '')}</td><td>${esc(l.location || '')}</td><td>${esc(l.pilot || '')}</td><td>${esc(l.notes || '')}</td></tr>`).join('')}</table>`;
  await call('savePdf', { name: `${a.name.replace(/[^\w-]+/g, '_')}-report.pdf`, html: docHtml('Asset Report', body) });
}

// ---------- actions ----------
async function persist(a) { await call('saveAsset', a); }
async function persistP(p) { await call('saveProject', p); }
async function newAsset(type) {
  const a = { id: await call('uid'), type, name: 'New ' + TYPES[type].label, status: 'Available', logs: [], files: [], checklist: (CHECK[type] || []).map(name => ({ name, state: 'pending', note: '' })) };
  if (type === 'drone') a.category = 'Inhouse';
  if (type === 'box') a.contents = [];
  if (type === 'storage') { a.driveType = ($('#newkind') || {}).value || 'HDD'; a.name = diskId(a.driveType); a.autoName = true; a.casePouch = 'None'; a.status = 'Spare'; }
  if (type === 'pc') a.name = nextId('LAT-PC-', 2);
  if (type === 'laptop') { a.name = nextId('LAT-LAP-', 2); a.pcType = 'Laptop'; }
  if (KITS[type]) a.partKind = Object.keys(KITS[type].kinds)[0];
  if (type === 'stock') { a.name = 'New item'; a.category = view.cat || 'Other'; a.qty = 0; a.unit = 'pcs'; delete a.status; }
  await persist(a); await reload(); view.id = a.id; view.tab = 'details'; render();
}
async function addFilesTo(a) {
  const f = await call('pickFiles'); if (!f.length) return;
  document.body.style.cursor = 'wait';
  try { for (const x of f) (a.files ||= []).push(await call('upload', x)); } finally { document.body.style.cursor = ''; } await persist(a); await reload(); render();
}

document.addEventListener('click', async e => {
  const t = e.target.closest('[data-addphoto],[data-mkspares],[data-stdparts],[data-stickers],[data-replace],[data-nav],[data-open],[data-back],[data-new],[data-addpart],[data-tab],[data-del],[data-report],[data-ck-add],[data-ck-allok],[data-ck-record],[data-ck-del],[data-ck-photo],[data-ck-photo-del],[data-ck-view],[data-log-add],[data-log-del],[data-file-add],[data-file-open],[data-file-del],[data-qr-pdf],[data-newproj],[data-proj],[data-delproj],[data-rep],[data-seen],[data-csv],[data-impsrc],[data-team],[data-tpl],[data-helppdf],[data-tplclose],[data-qty],[data-stk],[data-chk],[data-mnt],[data-pilot],[data-pl],[data-log-photo]');
  if (!t) return; const d = t.dataset;
  if (d.chk) return chkAction(d.chk).catch(e => alert(e.message));
  if (d.mnt) return mntAction(d.mnt).catch(e => alert(e.message));
  if (d.pl) return pilotExport(d.pl).catch(e => alert(e.message));
  if (d.pilot !== undefined) { view.pilot = d.pilot; return render(); }
  if (d.qty) { e.stopPropagation(); const [id, dl] = d.qty.split(':'); const x = A(id); if (x) { await stockAdjust(x, +dl); render(); } return; }
  if (d.stk) { const x = A(view.id), n = parseFloat($('#stkamt').value); if (!x || !(n > 0)) return alert('Enter an amount greater than 0.'); if (d.stk === 'out' && n > (qn(x) || 0) && !confirm(`Only ${qn(x) || 0} in stock. Remove ${n} anyway (stock will go to 0)?`)) return; await stockAdjust(x, d.stk === 'in' ? n : -n, $('#stknote').value.trim()); render(); return; }
  if (d.impsrc) return importFrom(d.impsrc);
  if (d.team) return teamAction(d.team).catch(e => alert(e.message));
  if (d.csv) {
    const x = A(d.csv), s = st(x);
    const rows = [['Asset report'], ['Name', x.name], ['Type', TYPES[x.type].label], ['Category', x.category], ['UIN', x.uin], ['Serial', x.serial], ['Model', x.model], ['Client', x.owner], ['Status', x.status], ['Flights', s.flights], ['Flight hours', s.hours], ['Times outside', s.out], ['Crashes', s.crashes], ['Charge cycles', s.cycles], [],
      ['History'], ['When', 'Entry', 'Hours', 'Severity', 'Place', 'Pilot', 'Project', 'Crashed', 'Notes', 'Added by'], ...(x.logs || []).map(l => [l.ts, KINDS[l.kind] || l.kind, l.hours, l.severity, l.location, l.pilot, l.project, l.crashed ? 'Yes' : '', l.notes, l.created_by]),
      [], ['Checklist'], ['Item', 'Serial No.', 'Condition', 'Note'], ...(x.checklist || []).map(c => [c.partName ? c.name + ' (' + c.partName + ')' : c.name, c.serial, c.state, c.note])];
    return call('saveFile', { name: x.name.replace(/[^\w-]+/g, '_') + '.csv', filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }], content: toCsv(rows) });
  }
  if (d.seen) { lsSet('di_seen', new Date().toISOString()); return render(); } const a = view.id && view.page !== 'projects' ? A(view.id) : null;
  if (d.nav) { view = { page: d.nav, id: null, tab: 'details', q: '', cat: '', st: '' }; }
  else if (d.open) { view.id = d.open; view.tab = 'details'; view.page = A(d.open) ? TYPES[A(d.open).type].page : view.page; }
  else if (d.back !== undefined) { view.id = null; view.tab = 'details'; }
  else if (d.new) { return newAsset($('#newtype').value); }
  else if (d.addpart) { return addPart(d.addpart); }
  else if (d.stdparts) { return addStandardParts(d.stdparts); }
  else if (d.stickers) { return printStickers(d.stickers); }
  else if (d.replace) { return replaceDialog(d.replace); }
  else if (d.mkspares) { return makeSpareList(d.mkspares); }
  else if (d.addphoto) { return addPhoto(d.addphoto); }
  else if (d.tab) view.tab = d.tab;
  else if (d.del !== undefined) { if (!confirm('Delete this item permanently?')) return; await call('deleteAsset', d.del); view.id = null; await reload(); }
  else if (d.report) return assetReport(A(d.report));
  else if (d.ckAdd) { a.checklist.push({ name: 'New item', state: 'pending', note: '' }); await persist(a); await reload(); }
  else if (d.ckAllok) { (a.checklist ||= []).forEach(c => c.state = 'ok'); await persist(a); await reload(); }
  else if (d.ckRecord) {
    const bad = a.checklist.filter(c => c.state === 'missing' || c.state === 'damaged');
    await call('addLog', [a, { id: await call('uid'), ts: now(), kind: 'inspection', notes: bad.length ? 'Issues: ' + bad.map(c => `${c.name} (${c.state}${c.note ? ': ' + c.note : ''})`).join('; ') : 'All items OK' }]);
    await reload(); alert('Inspection recorded in history');
  }
  else if (d.ckDel !== undefined) { a.checklist.splice(+d.ckDel, 1); await persist(a); await reload(); }
  else if (d.ckPhoto !== undefined) { const f = (await call('pickFiles')).find(x => x.mime.startsWith('image/')); if (!f) return; a.checklist[+d.ckPhoto].photo = (await call('upload', f)).data; await persist(a); await reload(); }
  else if (d.ckPhotoDel !== undefined) { delete a.checklist[+d.ckPhotoDel].photo; await persist(a); await reload(); }
  else if (d.ckView !== undefined) { call('openFile', { name: 'photo.jpg', data: a.checklist[+d.ckView].photo }); return; }
  else if (d.logPhoto) {
    const f = typeof CONFIG !== 'undefined' ? await call('takePhoto') : (await call('pickFiles')).filter(x => x.mime.startsWith('image/'));
    if (!f || !f[0]) return; document.body.style.cursor = 'wait';
    try { PENDING_PHOTO = (await call('upload', f[0])).data; $('#l_photoname').textContent = 'Photo ready - now press Add entry'; } finally { document.body.style.cursor = ''; }
    return;
  }
  else if (d.logAdd) {
    const g = i => $('#l_' + i).value.trim(), kind = g('kind');
    const l = { id: await call('uid'), ts: g('ts') || now(), kind, hours: g('hours'), location: g('location'), pilot: g('pilot'), project: g('project'), crashed: $('#l_crashed').checked, severity: g('sev'), notes: g('notes') };
    if (PENDING_PHOTO) { l.photo = PENDING_PHOTO; PENDING_PHOTO = ''; }
    await call('addLog', [a, l]); await reload(); await loadStaff(); render();
  }
  else if (d.logDel) { await call('delLog', d.logDel); await reload(); }
  else if (d.fileAdd) return addFilesTo(a);
  else if (d.fileOpen !== undefined) { const f = a.files[+d.fileOpen]; call('openFile', { name: f.name, data: f.data }); return; }
  else if (d.fileDel !== undefined) { a.files.splice(+d.fileDel, 1); await persist(a); await reload(); }
  else if (d.qrPdf) {
    const isP = view.page === 'projects', o = isP ? P(view.id) : a, img = await qrImg(isP ? 'p' : 'a', view.id);
    return call('savePdf', { name: 'qr-label.pdf', html: `<html><body style="margin:0;text-align:center"><img src="${img}" style="width:340px;margin:20px auto;display:block"></body></html>` });
  }
  else if (d.newproj) return templateDialog();
  else if (d.tpl !== undefined) {
    const T = TEMPLATES[+d.tpl]; document.getElementById('tplmodal')?.remove();
    const p = { id: await call('uid'), name: T.title === 'Blank project' ? 'New project' : T.title, assets: [], payload: T.payload, batteries: T.batteries, notes: T.notes };
    await persistP(p); await reload(); view.id = p.id; view.page = 'projects'; view.tab = 'details';
  }
  else if (d.helppdf) return call('savePdf', { name: 'Drone-Inventory-Manual.pdf', html: docHtml('Asset Tracker – Working Manual', MANUAL) });
  else if (d.tplclose) { document.getElementById('tplmodal')?.remove(); return; }
  else if (d.proj) { view.page = 'projects'; view.id = d.proj; view.tab = 'details'; }
  else if (d.delproj) { if (!confirm('Delete this project?')) return; await call('deleteProject', d.delproj); view.id = null; await reload(); }
  else if (d.rep) return runReport(d.rep);
  render();
});

document.addEventListener('change', async e => {
  const t = e.target, d = t.dataset, a = view.id && view.page !== 'projects' ? A(view.id) : null;
  if (t.id === 'cat') { view.cat = t.value; return render(); }
  if (t.id === 'grpf') { view.grp = t.value; return render(); }
  if (t.id === 'stf') { view.st = t.value; return render(); }
  if (t.id === 'pf') { view.pp = t.value; return render(); }
  if (t.id === 'ps') { view.ps = t.value; view.pilot = ''; return render(); }
  if (d.mint !== undefined) { const [id, k] = d.mint.split(':'), x = A(id); if (x) { x[k] = t.value; await persist(x); await reload(); render(); } return; }
  if (a && a.type === 'checklist' && (d.cf !== undefined || d.ci !== undefined || d.cs !== undefined)) return chkChange(a, t);
  if (d.f !== undefined && a) {
    const before = a.name; a[d.f] = t.value;
    if (d.f === 'name') delete a.autoName;
    if (d.f === 'driveType' && a.autoName) a.name = diskId(a.driveType);
    if (KITS[a.type] && (d.f === 'linked' || d.f === 'partKind')) a.name = partName(a) || a.name;
    await persist(a);
    if (d.f === 'name' && ['pc', 'laptop', 'drone'].includes(a.type)) for (const p of S.assets.filter(x => x.type === partType(a.type) && x.linked === a.id && String(x.name).startsWith(before + '-'))) { p.name = a.name + p.name.slice(before.length); await persist(p); await syncHost(p); }
    if (KITS[a.type] && ['linked', 'partKind', 'name', 'serial'].includes(d.f)) await syncHost(a);
    if (['name', 'status', 'driveType', 'linked', 'partKind'].includes(d.f)) { await reload(); if (a.name !== before && d.f !== 'name') render(); else nav(); }
  }
  else if (d.ck !== undefined && a) { const [i, k] = d.ck.split(':'); a.checklist[+i][k] = t.value; await persist(a); const part = k === 'serial' && a.checklist[+i].part && A(a.checklist[+i].part); if (part) { part.serial = t.value; await persist(part); } if (k === 'state') { await reload(); render(); } }
  else if (d.content && a) { const s = new Set(a.contents || []); t.checked ? s.add(d.content) : s.delete(d.content); a.contents = [...s]; await persist(a); }
  else if (d.pf !== undefined) { const p = P(view.id); p[d.pf] = t.value; await persistP(p); if (d.pf === 'name') await reload(); }
  else if (d.palloc) { const p = P(view.id), s = new Set(p.assets || []); t.checked ? s.add(d.palloc) : s.delete(d.palloc); p.assets = [...s]; await persistP(p); }
});
document.addEventListener('input', e => { if (e.target.id === 'q') { view.q = e.target.value; const pos = e.target.selectionStart; render(); const q = $('#q'); q.focus(); q.setSelectionRange(pos, pos); } });

// ---------- project templates ----------
const TEMPLATES = [
  { title: 'Survey / Mapping project', desc: 'Photogrammetry or LiDAR survey with DGPS, GCP mats and extra batteries.', payload: 'RGB camera / LiDAR', batteries: 6, notes: 'Allocate: 1 survey drone, 6 batteries, DGPS base + rover, GCP mats, data storage, bag.\nPre-flight: check GCP, weather, permissions.' },
  { title: 'Inspection project', desc: 'Tower, solar or building inspection with thermal / zoom payload.', payload: 'Thermal / Zoom camera', batteries: 4, notes: 'Allocate: 1 inspection drone, 4 batteries, spare props.\nRecord crashes or damage after every site visit.' },
  { title: 'Client delivery', desc: 'Drone handed over to a client with documents and handover time.', payload: 'As per client order', batteries: 2, notes: 'Add handover date/time, documents (invoice, manual, UIN), and run the checklist before delivery.' },
  { title: 'Operational / Training', desc: 'Own drones used for operations, training or demos.', payload: 'Standard', batteries: 3, notes: 'Operational use of own drones only. Log every flight and battery cycle.' },
  { title: 'Blank project', desc: 'Start from scratch.', payload: '', batteries: '', notes: '' }
];
function templateDialog() {
  const m = document.createElement('div'); m.id = 'tplmodal';
  m.innerHTML = `<div class="mbox"><div class="mhead"><b style="font-size:17px">Create project</b><button data-tplclose="1">✕</button></div>
<div style="padding:14px 18px"><input id="tplq" placeholder="Search templates"><h3>Templates</h3><div class="tgrid">${TEMPLATES.map((t, i) => `<div class="tcard" data-tpl="${i}" data-s="${esc((t.title + t.desc).toLowerCase())}"><b>${esc(t.title)}</b><p>${esc(t.desc)}</p><span class="muted">${t.payload ? 'Payload: ' + esc(t.payload) : ''}${t.batteries ? ' · ' + t.batteries + ' batteries' : ''}</span></div>`).join('')}</div></div></div>`;
  document.body.appendChild(m);
  const q = m.querySelector('#tplq'); q.focus();
  q.oninput = () => m.querySelectorAll('.tcard').forEach(c => c.style.display = c.dataset.s.includes(q.value.toLowerCase()) ? '' : 'none');
}

// ---------- sample data ----------
async function loadSample() {
  const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10), ts = (n, h = 10) => `${day(n)}T${String(h).padStart(2, '0')}:00`;
  const sevOf = { Propellers: 'High', 'Carrying case': 'Medium' };
  const ck = (t, over = {}) => (CHECK[t] || []).map(name => ({ name, state: over[name] || 'ok', note: over[name] ? 'Seen during sample inspection' : '', ...(over[name] ? { sev: sevOf[name] || 'Low' } : {}) }));
  const A_ = [
    { id: 'demo-d1', type: 'drone', name: 'DEMO Matrice 300 – Inhouse 01', category: 'Inhouse', group: 'Team Ravi', uin: 'UA-DEMO-0001', serial: 'M300-SN-48211', model: 'DJI Matrice 300 RTK', date: day(400), extra: 'Payload: Zenmuse P1', status: 'Available', location: 'Head office', notes: 'Main survey drone', checklist: ck('drone') },
    { id: 'demo-d2', type: 'drone', name: 'DEMO Mavic 3E – Client Delivery', category: 'Client', uin: 'UA-DEMO-0002', serial: 'M3E-SN-77120', model: 'DJI Mavic 3 Enterprise', owner: 'Sample Infra Pvt Ltd', group: 'Client Sample Infra', date: day(20), extra: 'Delivered with 3 batteries', status: 'In use', location: 'Client site – Pune', checklist: ck('drone', { 'Carrying case': 'missing', 'Propellers': 'damaged' }) },
    { id: 'demo-d3', type: 'drone', name: 'DEMO Phantom 4 RTK – Operational', category: 'Operational', uin: 'UA-DEMO-0003', serial: 'P4R-SN-30984', model: 'DJI Phantom 4 RTK', date: day(900), status: 'Available', location: 'Store room', checklist: ck('drone') },
    { id: 'demo-b1', type: 'battery', name: 'DEMO Battery B-01', serial: 'TB60-1001', model: 'TB60', extra: '5935 mAh', baseCycles: 12, linked: 'demo-d1', status: 'Available', checklist: ck('battery') },
    { id: 'demo-b2', type: 'battery', name: 'DEMO Battery B-02', serial: 'TB60-1002', model: 'TB60', extra: '5935 mAh', baseCycles: 40, linked: 'demo-d1', status: 'Available', checklist: ck('battery') },
    { id: 'demo-s1', type: 'sensor', name: 'DEMO Zenmuse P1 Camera', serial: 'P1-SN-5521', model: 'Zenmuse P1', linked: 'demo-d1', extra: '45 MP full frame', status: 'Available', checklist: ck('sensor') },
    { id: 'demo-g1', type: 'dgps', name: 'DEMO DGPS Base + Rover Kit', serial: 'DGPS-0042', model: 'Emlid RS2+', status: 'Available', checklist: ck('dgps') },
    { id: 'demo-m1', type: 'gcp', name: 'DEMO GCP Mats (set of 10)', qty: 10, status: 'Available', location: 'Store room', checklist: [] },
    { id: 'demo-c1', type: 'case', name: 'DEMO Equipment Case', status: 'Available', checklist: [] },
    { id: 'demo-st', type: 'storage', name: 'DEMO Data Storage 2TB', serial: 'HDD-2TB-77', status: 'Available', checklist: [] },
    { id: 'demo-bg', type: 'bag', name: 'DEMO Field Bag', status: 'Available', checklist: [] },
    { id: 'demo-box', type: 'box', name: 'DEMO Drone Box – M300', location: 'Head office', contents: ['demo-d1', 'demo-b1', 'demo-b2', 'demo-s1', 'demo-g1', 'demo-m1', 'demo-bg'], status: 'Available', checklist: [] }
  ];
  for (const a of A_) { a.files = []; await call('saveAsset', a); }
  const L = (aid, n, h, o) => call('addLog', [{ id: aid }, { id: 'demo-l-' + aid.slice(5) + '-' + Math.random().toString(36).slice(2, 6), ts: ts(n, h), ...o }]);
  await L('demo-d1', 30, 9, { kind: 'flight', hours: '1.2', location: 'Hyderabad site A', pilot: 'Ravi', notes: 'Corridor mapping' });
  await L('demo-d1', 25, 10, { kind: 'out', location: 'Hyderabad', pilot: 'Ravi' });
  await L('demo-d1', 24, 15, { kind: 'flight', hours: '2.0', location: 'Hyderabad site B', pilot: 'Ravi', notes: 'Full survey' });
  await L('demo-d1', 23, 18, { kind: 'in', notes: 'Returned, all components OK' });
  await L('demo-d1', 5, 11, { kind: 'service', notes: 'Annual service, 3 hours' });
  await L('demo-d2', 20, 12, { kind: 'delivery', location: 'Pune', notes: 'Delivered with invoice + manual, 12:00' });
  await L('demo-d2', 10, 9, { kind: 'flight', hours: '0.6', location: 'Pune', pilot: 'Client pilot' });
  await L('demo-d2', 9, 14, { kind: 'flight', hours: '0.3', location: 'Pune', pilot: 'Client pilot', crashed: true, severity: 'High', notes: 'Hard landing, propeller damaged' });
  await L('demo-d2', 9, 15, { kind: 'damage', severity: 'High', notes: 'Propellers: damaged after hard landing' });
  await L('demo-d2', 8, 9, { kind: 'damage', severity: 'Medium', notes: 'Carrying case: missing at return' });
  await L('demo-d1', 22, 9, { kind: 'flight', hours: '0.9', location: 'Hyderabad site C', pilot: 'Ravi', notes: 'Follow-up' });
  await L('demo-d1', 15, 9, { kind: 'flight', hours: '1.7', location: 'Warangal', pilot: 'Anil', notes: 'Survey block 2' });
  await L('demo-d3', 40, 9, { kind: 'flight', hours: '0.5', location: 'Training ground', pilot: 'Anil', notes: 'Training' });
  await L('demo-d3', 60, 10, { kind: 'flight', hours: '0.8', location: 'Training ground', pilot: 'Anil', notes: 'Operational training' });
  for (let i = 0; i < 3; i++) await L('demo-b1', 8 - i, 8, { kind: 'cycle', notes: 'Charged' });
  await call('saveProject', { id: 'demo-p1', name: 'DEMO Road Survey – Phase 1', client: 'Sample Infra Pvt Ltd', start: day(7), end: day(-14), payload: 'Zenmuse P1 (RGB)', batteries: 6, notes: 'Sample project created from the Survey template', assets: ['demo-d1', 'demo-b1', 'demo-b2', 'demo-g1', 'demo-m1', 'demo-st', 'demo-bg'] });
}

// ---------- import flight data from flying software (Excel / CSV / link) ----------
const IMP_FIELDS = [
  ['drone', 'Drone (serial / UIN / name)', ['drone serial', 'aircraft serial', 'serial', 'uin', 'drone', 'aircraft', 'uav', 'drone name']],
  ['date', 'Date / time', ['takeoff', 'take off', 'start time', 'date time', 'datetime', 'date']],
  ['hours', 'Flight time (hours / minutes / hh:mm)', ['flight hours', 'hours', 'flight time', 'duration', 'airtime', 'minutes']],
  ['pilot', 'Pilot', ['pilot', 'operator', 'flown by']],
  ['location', 'Place / site', ['location', 'site', 'place', 'area']],
  ['battery', 'Battery (serial / name)', ['battery serial', 'battery sn', 'battery', 'batt']],
  ['crashed', 'Crashed (yes/no)', ['crash']],
  ['project', 'Project', ['project']],
  ['notes', 'Notes', ['notes', 'remarks', 'comment']]
];
const normH = s => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const ASSET_FIELDS = [
  ['name', 'Name', ['asset name', 'item name', 'drone name', 'name']],
  ['category', 'Drone type (Inhouse / Client / Operational)', ['drone type', 'ownership', 'category']],
  ['type', 'Asset type (drone, battery, sensor, dgps, box, gcp, bag, storage, case, survey, other)', ['asset type', 'item type', 'type']],
  ['uin', 'UIN', ['uin']], ['serial', 'Serial No', ['serial', 'sn']], ['model', 'Model', ['model']],
  ['owner', 'Client / owner', ['client', 'owner', 'customer']], ['group', 'Group (who may see it)', ['group', 'team']],
  ['status', 'Status', ['status']], ['location', 'Location', ['location']], ['date', 'Purchase / handover date', ['purchase', 'handover', 'date']],
  ['extra', 'Specs / payload / capacity', ['spec', 'payload', 'capacity']], ['qty', 'Quantity', ['qty', 'quantity']], ['notes', 'Notes', ['notes', 'remarks']],
  ['component', 'Component checked (for missing / damaged)', ['component', 'part', 'item checked', 'item']],
  ['condition', 'Condition (ok / missing / damaged)', ['condition', 'state', 'damage status']],
  ['damage', 'Damage / missing details', ['damage', 'issue', 'defect', 'detail']],
  ['severity', 'Severity rating (Low / Medium / High / Critical)', ['severity', 'rating', 'priority']]
];
const normSev = v => { v = String(v || '').toLowerCase(); return /crit|urgent|5/.test(v) ? 'Critical' : /high|4|3/.test(v) ? 'High' : /med|2/.test(v) ? 'Medium' : /low|1/.test(v) ? 'Low' : ''; };
const normType = v => { v = String(v || '').toLowerCase(); if (/laptop|tablet/.test(v)) return 'laptop'; if (/desktop|computer|\bpc\b/.test(v)) return 'pc'; if (/monitor|keyboard|mouse/.test(v)) return 'pcpart'; if (/pen ?drive|sd card|memory card|\bssd\b/.test(v)) return 'storage'; return /drone|uav|aircraft|copter/.test(v) ? 'drone' : /batt/.test(v) ? 'battery' : /dgps|gps|rtk|gnss/.test(v) ? 'dgps' : /sensor|camera|lidar|payload/.test(v) ? 'sensor' : /box/.test(v) ? 'box' : /case/.test(v) ? 'case' : /gcp|mat/.test(v) ? 'gcp' : /storage|hdd|drive|disk/.test(v) ? 'storage' : /bag/.test(v) ? 'bag' : /survey/.test(v) ? 'survey' : v ? 'other' : ''; };
const normState = v => { v = String(v || '').toLowerCase(); return /miss|lost|not found/.test(v) ? 'missing' : /damag|broken|crack|crash|fault|bad/.test(v) ? 'damaged' : /^(ok|good|working|fine|yes)/.test(v) ? 'ok' : v ? 'pending' : ''; };
function buildAssetsImport(rows, map) {
  const idx = {}; S.assets.forEach(a => [a.serial, a.uin, a.name].forEach(k => k && (idx[String(k).toLowerCase().trim()] ||= a)));
  const work = new Map(), logs = [], skipped = []; let created = 0, updated = 0, comps = 0;
  rows.forEach((r, i) => {
    const g = k => String(map[k] ? r[map[k]] ?? '' : '').trim();
    if (!g('name') && !g('serial') && !g('uin')) { if (Object.values(r).some(Boolean)) skipped.push(i + 2); return; }
    const keys = [g('serial'), g('uin'), g('name')].filter(Boolean).map(s => s.toLowerCase());
    let ex = keys.map(k => idx[k]).find(Boolean), a;
    if (ex) a = work.get(ex.id) || { ...ex, logs: undefined };
    else {
      const type = normType(g('type')) || (g('uin') || g('category') ? 'drone' : 'other');
      const id = 'imp-a-' + hash([type, g('serial'), g('uin'), g('name')].join('|'));
      a = work.get(id) || { id, type, name: g('name') || g('serial') || g('uin'), status: 'Available', files: [], logs: undefined, checklist: (CHECK[type] || []).map(name => ({ name, state: 'pending', note: '' })), ...(type === 'box' ? { contents: [] } : {}), ...(type === 'drone' ? { category: 'Inhouse' } : {}) };
      a.__new = !work.has(id); keys.forEach(k => idx[k] = a);
    }
    for (const k of ['name', 'category', 'uin', 'serial', 'model', 'owner', 'group', 'status', 'location', 'date', 'extra', 'qty', 'notes']) {
      let v = g(k); if (!v) continue;
      if (k === 'category') v = /client/i.test(v) ? 'Client' : /oper/i.test(v) ? 'Operational' : 'Inhouse';
      if (k === 'status') v = STATUSES.find(s => s.toLowerCase() === v.toLowerCase()) || v;
      if (k === 'date') v = parseDate(v).slice(0, 10);
      a[k] = v;
    }
    const comp = g('component'), state = normState(g('condition')) || (g('damage') ? 'damaged' : '');
    if (comp && state) {
      a.checklist = [...(a.checklist || [])]; let c = a.checklist.find(x => x.name.toLowerCase() === comp.toLowerCase());
      if (!c) { c = { name: comp, state: 'pending', note: '' }; a.checklist.push(c); }
      c.state = state; c.note = g('damage') || c.note; c.sev = normSev(g('severity')) || c.sev; comps++;
      if (state === 'missing' || state === 'damaged') {
        const lid = 'imp-dmg-' + hash([a.id, comp, state, g('damage')].join('|'));
        logs.push({ id: lid, asset_id: a.id, data: { id: lid, ts: now(), kind: 'damage', severity: normSev(g('severity')), notes: `${comp}: ${state}${g('damage') ? ' – ' + g('damage') : ''}`, via: 'import' }, created_by: Cloud.email() });
      }
    }
    work.set(a.id, a);
  });
  work.forEach(a => { if (a.__new) created++; else updated++; });
  return { assets: [...work.values()].map(({ __new, ...a }) => a), logs, created, updated, comps, skipped };
}
async function runAssetImport(rows, map) {
  const r = buildAssetsImport(rows, map);
  for (const a of r.assets) await call('saveAsset', a);
  const have = new Set((S.logs || []).map(l => l.id)), fresh = r.logs.filter(l => !have.has(l.id));
  if (fresh.length) await call('addLogs', fresh);
  return { ...r, damageLogs: fresh.length };
}
function autoMap(headers, fields = IMP_FIELDS) {
  const map = {}, used = new Set();
  for (const [k, , syn] of fields) for (const s of syn) {
    const h = headers.find(h => !used.has(h) && normH(h).includes(s)); if (h) { map[k] = h; used.add(h); break; }
  }
  return map;
}
function parseHours(v, header) {
  v = String(v ?? '').trim(); if (!v) return '';
  let m = v.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/); if (m) return ((+m[1]) + (+m[2]) / 60 + (+(m[3] || 0)) / 3600).toFixed(2);
  m = v.match(/^([\d.]+)\s*(h|hr|hrs|hours|m|min|mins|minutes|s|sec)?$/i); if (!m) return '';
  let n = parseFloat(m[1]); const u = (m[2] || '').toLowerCase();
  if (u.startsWith('m') || (!u && /min/i.test(header))) n /= 60; else if (u.startsWith('s')) n /= 3600;
  return n.toFixed(2);
}
function parseDate(v) {
  v = String(v ?? '').trim(); if (!v) return now();
  let d; const m = v.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})[ T]?(.*)$/); // dd/mm/yyyy (Indian format)
  if (m) d = new Date(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T${(m[4] || '00:00').padEnd(5, '0').slice(0, 8)}`); else d = new Date(v);
  return isNaN(d) ? v : new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
}
const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
function buildImport(rows, map) {
  const idx = {}; S.assets.forEach(a => [a.serial, a.uin, a.name].forEach(k => k && (idx[String(k).toLowerCase().trim()] ||= a)));
  const find = (v, types) => { const a = idx[String(v || '').toLowerCase().trim()]; return a && (!types || types.includes(a.type)) ? a : null; };
  const out = [], bad = [];
  rows.forEach((r, i) => {
    const g = k => map[k] ? r[map[k]] : '';
    if (!String(g('drone')).trim()) return;
    const d = find(g('drone'), ['drone']);
    if (!d) { bad.push(String(g('drone')).trim()); return; }
    const hours = parseHours(g('hours'), map.hours || ''), ts = parseDate(g('date'));
    const crashed = /^(y|yes|true|1|crash)/i.test(String(g('crashed')).trim());
    const key = [d.id, ts, hours, g('battery')].join('|');
    out.push({ id: 'imp-' + hash(key) + '-' + i.toString(36), asset_id: d.id, data: { id: 'imp-' + hash(key), ts, kind: 'flight', hours, location: String(g('location')).trim(), pilot: String(g('pilot')).trim(), project: String(g('project')).trim(), crashed, notes: String(g('notes')).trim(), via: 'import' }, created_by: Cloud.email() });
    const b = g('battery') && find(g('battery'), ['battery']);
    if (b) out.push({ id: 'imp-c-' + hash(key + 'b'), asset_id: b.id, data: { id: 'imp-c-' + hash(key + 'b'), ts, kind: 'cycle', notes: 'Auto from flight ' + d.name, via: 'import' }, created_by: Cloud.email() });
  });
  // row index in id would break re-import de-dup if rows move; use content-only ids
  out.forEach(o => o.id = o.data.id + (o.asset_id));
  const uniq = new Map(); out.forEach(o => uniq.set(o.id, o));
  return { entries: [...uniq.values()], bad: [...new Set(bad)] };
}
async function runImport(rows, map) {
  const { entries, bad } = buildImport(rows, map);
  const have = new Set((S.logs || []).map(l => l.id));
  const fresh = entries.filter(e => !have.has(e.id));
  if (fresh.length) await call('addLogs', fresh);
  return { total: entries.length, added: fresh.length, bad };
}
function importDialog(src) {
  const mode = src.mode || 'flights', FLD = mode === 'assets' ? ASSET_FIELDS : IMP_FIELDS;
  const headers = Object.keys(src.rows[0] || {}); let map = autoMap(headers, FLD);
  const m = document.createElement('div'); m.id = 'impmodal'; m.className = 'modal';
  const draw = () => {
    let ready, previewHtml;
    if (mode === 'assets') {
      const r = buildAssetsImport(src.rows, map); ready = r.assets.length;
      previewHtml = `<p><b>${r.created}</b> new items, <b>${r.updated}</b> existing items updated, <b>${r.comps}</b> component checks, <b>${r.logs.length}</b> damage / missing records.</p>${r.skipped.length ? `<p style="color:var(--bad)">Rows skipped (no name / serial / UIN): ${r.skipped.slice(0, 15).join(', ')}</p>` : ''}`;
    } else {
      const { entries, bad } = buildImport(src.rows, map); ready = entries.filter(e => e.data.kind === 'flight').length;
      previewHtml = `<p><b>${ready}</b> flights ready to import${entries.length - ready ? `, <b>${entries.length - ready}</b> battery cycles` : ''}.</p>${bad.length ? `<p style="color:var(--bad)">Not found in your inventory (add the drone or fix its serial): ${esc(bad.slice(0, 15).join(', '))}${bad.length > 15 ? '…' : ''}</p>` : ''}`;
    }
    m.innerHTML = `<div class="mbox"><div class="mhead"><b style="font-size:17px">${mode === 'assets' ? 'Import inventory &amp; damages' : 'Import flight data'} – ${esc(src.name)}</b><button data-imp="close">✕</button></div><div style="padding:14px 18px">
<p class="muted">${src.rows.length} rows found. Match each column of your file to a field (auto-detected below). Re-importing the same file never creates duplicates.</p>
<div class="form">${FLD.map(([k, l]) => `<div><label>${l}</label><select data-map="${k}"><option value="">(none)</option>${headers.map(h => `<option ${map[k] === h ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></div>`).join('')}</div>
<h3>Preview</h3>${previewHtml}
<div class="bar"><button class="p" data-imp="go" ${ready ? '' : 'disabled'}>Import now</button>
<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="imp_save" style="width:auto"> Remember this mapping (for auto-sync of a linked sheet)</label></div></div></div>`;
    m.querySelectorAll('[data-map]').forEach(s => s.onchange = () => { map[s.dataset.map] = s.value; if (!s.value) delete map[s.dataset.map]; draw(); });
  };
  m.onclick = async e => {
    const b = e.target.closest('[data-imp]'); if (!b) return;
    if (b.dataset.imp === 'close') return m.remove();
    if (b.dataset.imp === 'go') {
      if (src.link && m.querySelector('#imp_save')?.checked) lsSet('di_sync_' + mode, JSON.stringify({ url: src.link, map }));
      b.disabled = true; b.textContent = 'Importing…';
      try {
        let msg;
        if (mode === 'assets') { const r = await runAssetImport(src.rows, map); msg = `Done. ${r.created} new items, ${r.updated} updated, ${r.comps} component checks, ${r.damageLogs} new damage records.`; }
        else { const r = await runImport(src.rows, map); msg = `Done. ${r.added} new entries added (${r.total - r.added} were already imported).`; }
        await reload(); m.remove(); render(); alert(msg);
      }
      catch (er) { alert(er.message); b.disabled = false; b.textContent = 'Import now'; }
    }
  };
  document.body.appendChild(m); draw();
}
async function importFrom(spec) {
  const [kind, mode = 'flights'] = spec.split(':');
  if (kind === 'file') { const s = await call('pickSheet'); if (!s) return; if (!s.rows.length) return alert('The file has no rows.'); s.mode = mode; return importDialog(s); }
  if (kind === 'link') {
    const url = prompt('Paste the link of your Google Sheet (shared as "Anyone with the link can view") or a direct CSV link:'); if (!url) return;
    const s = await call('fetchSheet', url.trim()); if (!s.rows.length) return alert('No rows found.'); s.link = url.trim(); s.mode = mode; return importDialog(s);
  }
  if (kind === 'sync') await autoSync(false);
  if (kind === 'template' && mode === 'assets') return call('saveFile', { name: 'inventory-import-template.csv', filters: [{ name: 'CSV', extensions: ['csv'] }], content: toCsv([['Type', 'Name', 'Drone Type', 'UIN', 'Serial', 'Model', 'Client', 'Group', 'Status', 'Location', 'Date', 'Specs', 'Qty', 'Notes', 'Component', 'Condition', 'Damage Details'],
    ['drone', 'Matrice 300 – 01', 'Inhouse', 'UA-0001', 'M300-SN-48211', 'DJI Matrice 300', '', 'Team Ravi', 'Available', 'Head office', '2025-01-10', 'Zenmuse P1', '', 'Main survey drone', 'Propellers', 'damaged', 'Two props cracked'],
    ['battery', 'Battery B-01', '', '', 'TB60-1001', 'TB60', '', 'Team Ravi', 'Available', '', '', '5935 mAh', '', '', '', '', ''],
    ['drone', 'Mavic 3E – Client', 'Client', 'UA-0002', 'M3E-SN-77120', 'DJI Mavic 3E', 'Sample Infra', 'Client Sample Infra', 'In use', 'Pune', '2026-10-20', '', '', '', 'Carrying case', 'missing', 'Not returned']]) });
  if (kind === 'template') return call('saveFile', { name: 'flight-import-template.csv', filters: [{ name: 'CSV', extensions: ['csv'] }], content: toCsv([['Drone Serial', 'Date', 'Flight Hours', 'Pilot', 'Location', 'Battery Serial', 'Crashed', 'Project', 'Notes'], ['M300-SN-48211', '2026-11-10 09:30', '1.5', 'Ravi', 'Hyderabad', 'TB60-1001', 'No', 'Road Survey', 'Mapping']]) });
}
async function autoSync(silent = true) {
  let any = false;
  for (const mode of ['assets', 'flights']) { // inventory first so new drones exist before their flights
    let cfg; try { cfg = JSON.parse(lsGet('di_sync_' + mode)); } catch { }
    if (!cfg) continue; any = true;
    try {
      const s = await call('fetchSheet', cfg.url);
      let n, extra = '';
      if (mode === 'assets') { const r = await runAssetImport(s.rows, cfg.map); n = r.created + r.damageLogs; }
      else { const r = await runImport(s.rows, cfg.map); n = r.added; if (r.bad.length) extra = ' Not found: ' + r.bad.slice(0, 8).join(', '); }
      if (n) { await reload(); render(); }
      if (!silent || n) alert(`Auto-sync (${mode}): ${n} new entries.${extra}`);
    } catch (e) { if (!silent) alert(e.message); }
  }
  if (!any && !silent) alert('No linked sheet saved yet. Use “Link a Google Sheet”, tick “Remember this mapping”, and import once.');
}

// ---------- help / manual ----------
const MANUAL = `
<h2>0. Quick start (web portal)</h2>
<p>Everyone uses the same <b>web portal</b> – on a phone, laptop or the Windows app. Open <b>your-site/portal.html</b>, log in, and you see only what your role allows.</p>
<table border="1" cellspacing="0" cellpadding="5" style="border-collapse:collapse;font-size:13px"><tr><th>Role</th><th>Can do</th></tr>
<tr><td><b>Admin</b> (you)</td><td>Everything: add / edit items, imports, reports, team, QR labels</td></tr>
<tr><td><b>Team member</b> (site)</td><td>See their group's items, add flights / cycles / damage entries, download CSV</td></tr>
<tr><td><b>Client</b></td><td>See only their group's items; view only</td></tr>
<tr><td>Anyone with a QR link</td><td>Sees only that one item (no login)</td></tr></table>
<p><b>Add a team member or client:</b> admin opens <b>Team &amp; Clients</b>, types their email, chooses role and group (for example “Client Sample Infra”), clicks <b>Add person</b>. Then that person opens the portal, clicks <b>Create account</b> with the same email, confirms the email if asked, and logs in. Set the same group name on the items they should see (field <b>Group</b>).</p>
<p><b>Issue severity:</b> every damage / missing entry and every checklist item can be rated <b>Low, Medium, High or Critical</b>. High / Critical issues are counted on the Dashboard.</p>
<p><b>Flight number and hours:</b> each flight gets an automatic number (#1, #2 …) and a running total of flight hours on the drone's History tab; the top of the drone page shows total flights and hours.</p>
<h2>1. What this app does</h2><p>One place to track every drone, battery, sensor, DGPS kit and field asset – inhouse, client delivery and operational – with a live QR code on each. Scan a QR on a phone from anywhere to see details and add flights, charge cycles or damage notes.</p>
<h2>2. First-time setup (once)</h2><ol><li>Create a free Supabase project and run <b>sql/schema.sql</b> in its SQL Editor.</li><li>Add your admin user and run the <b>insert into staff</b> line.</li><li>Put the Project URL + anon key in <b>web/config.js</b> and drag the <b>web</b> folder to app.netlify.com/drop.</li><li>Open the .exe, enter URL, key and Netlify address, log in.</li></ol><p>Full detail is in SETUP.md.</p>
<h2>3. Try it with sample data</h2><p>Go to <b>Reports &amp; Settings → Load sample data</b>. You get 3 drones (inhouse, client, operational), batteries, a camera, DGPS, mats, a bag, a drone box, a project and flight history. Click around, then <b>Remove sample data</b> when done.</p>
<h2>4. Add a drone</h2><ol><li><b>Drones → + Add</b>.</li><li>Fill name, <b>Drone type</b> (Inhouse / Client / Operational), UIN, serial number, model, client, date.</li><li>Changes save automatically.</li></ol>
<h2>5. Checklist (components, missing, damaged, photos)</h2><ol><li>Open the drone → <b>Checklist</b>.</li><li>For each item choose <b>ok / missing / damaged</b>, add a note and a photo.</li><li>Add or rename items to fit that drone (extra components for inhouse drones).</li><li>Click <b>Record inspection in history</b> to save the result with date and your name.</li></ol>
<h2>6. History: flights, service, delivery, outside trips</h2><p>Open the drone → <b>History / Logs</b>. Add: <b>Flight</b> (hours, place, pilot, project, crashed), <b>Taken outside / Returned</b>, <b>Service</b> (time in notes), <b>Delivered to client</b> (handover time and documents in notes), <b>Damage / missing</b>. The top of the drone page totals flights, flight hours, times outside and crashes automatically.</p>
<h2>7. Client and operational drones</h2><p>Same as inhouse. Client drones: record the handover entry and attach documents in <b>Photos &amp; Docs</b>. Operational drones: used only for own operations; log flights as usual.</p>
<h2>8. Batteries</h2><p>Add each battery with its own record. Every charge is a <b>Charge cycle</b> entry; the cycle count rises automatically. Record damage in History. Link the battery to a drone in Details. Each battery has its own QR (small label).</p>
<h2>8b. Dispatch checklists (new)</h2><ol><li>Open <b>Checklists</b>, pick a form (LiCopter P720, other drone, hard disk, battery set or survey kit) and click <b>Start</b> - or open a drone/battery/disk and click <b>+ Dispatch checklist</b> to start it already filled with that item.</li><li>For every row type the quantity found, choose <b>OK / Missing</b> and <b>Good / Damage</b>, and add remarks.</li><li>The summary counts available, missing and damaged items and shows <b>Ready</b> or <b>NOT READY - do not deploy</b>.</li><li>Fill Issued / Received / Verified by, click <b>Mark completed</b> (the result is written into the item's history), then <b>PDF</b> to print and sign.</li><li><b>Blank PDF</b> prints an empty form for paper use.</li></ol><h2>8c. Maintenance schedule (new)</h2><ol><li>Open <b>Maintenance</b>. For each drone type how often it needs service - in <b>flight hours</b>, in <b>days</b>, or both (or click <b>Set 50 h / 180 days where empty</b>).</li><li>After a service, choose the drone, the date, what was done and who did it, then click <b>Record service</b>. The counters restart from that date.</li><li>Drones that are <b>due</b> or <b>due soon</b> appear in the Dashboard alerts.</li></ol><h2>8d. Pilot logbook (new)</h2><ol><li>When you record a flight (drone &rarr; History / Logs) always type the <b>Pilot</b> name.</li><li>Open <b>Pilot Logbook</b> to see flights, hours, last flight, drones and projects for every pilot. Choose a period (30 / 90 days, 12 months or all time).</li><li>Click a pilot for the full list and export <b>Excel</b> or a <b>PDF logbook</b> with a signature line.</li></ol><h2>9. Sensors, DGPS and other assets</h2><p><b>Sensors &amp; DGPS</b> and <b>Other Assets</b> (mats/GCP, equipment cases, storage, bags, survey equipment) work the same way: details, checklist, history, files, QR.</p>
<h2>9b. Hard disks &amp; storage register</h2><p><b>Hard Disks &amp; Storage</b> is your TRACKING register: Device ID (e.g. LIPL-HDD-26-001), type (HDD/SSD), brand, capacity, serial, project / custodian, status (Active / In use / Spare …), date taken / returned and remarks (“in office”, “On site”). Use the History tab for taken / returned / damage entries. Search by custodian to see which disks are with whom.</p>
<h2>9c. Parts &amp; stock</h2><p><b>Parts &amp; Stock</b> lists motors, ESCs, PCBs, frames, 3D-printed parts, connectors, screws and wires by category with live quantities. Use <b>−</b> / <b>+</b> for quick changes, or open an item and use <b>Add stock</b> / <b>Use / remove</b> with a note; every change is saved in its History. Set “Low-stock alert at” on an item to see it flagged as Low stock. Import both Excel files from <b>Reports &amp; Settings</b>.</p>
<h2>10. Drone Box QR</h2><ol><li><b>Drone Boxes → + Add</b>.</li><li><b>Box contents</b>: tick every item inside.</li><li>Open <b>QR code</b> → <b>Save printable label (PDF)</b> and stick it on the box.</li></ol><p>Scanning it shows everything in that box with live status.</p>
<h2>11. Projects and templates</h2><ol><li><b>Projects → + New project</b> and pick a template (Survey, Inspection, Client delivery, Operational, Blank).</li><li>Edit payload and battery count (these differ per project).</li><li>Tick the drones, batteries and equipment allocated.</li><li>Print the <b>Project QR</b>.</li></ol>
<h2>12. QR labels</h2><p>Open any item → <b>QR code</b> → save the label PDF → print and stick it. QR codes open your public web page, so they work anywhere.</p>
<h2>13. Site people and clients</h2><p><b>Site people:</b> scan the QR → <b>Staff login</b> → add flight / cycle / damage entries. <b>Clients:</b> scan the QR and view only; no login needed.</p>
<h2>14. When you come back after being away</h2><p>Dashboard → <b>Recent activity</b>: everything added while away (who, when, what), new entries highlighted. <b>Needs attention</b> lists missing/damaged/in-service items. Use <b>Mark all as seen</b> to reset.</p>
<h2>15. Reports and backup</h2><p><b>Reports &amp; Settings</b>: full inventory PDF, missing/damaged PDF, inventory CSV, all history CSV, backup/restore. Each item also has a <b>PDF report</b> button.</p>
<h2>16. Import from Excel / CSV / link</h2><p><b>Reports &amp; Settings</b> has two importers. <b>Inventory &amp; damages</b>: one sheet with drones, batteries, sensors, DGPS, mats, bags and any missing/damaged component (columns Component, Condition, Damage Details). <b>Flight data</b>: export from your flying software (drone serial, date, flight time, pilot, place, battery) and import – flights, hours and battery cycles are added automatically. Use <b>Download template</b> to see the columns. Choose a file, or paste a Google Sheet link (share it as “Anyone with the link can view”). Tick “Remember this mapping” and the linked sheet re-syncs every time you open the app. Re-importing never duplicates.</p>
<h2>17. Troubleshooting</h2><ul><li><b>“Not allowed”</b>: your account is not in the staff table or is a viewer. Add the email with role admin/site.</li><li><b>QR shows “not found”</b>: the item was deleted, or the Netlify address changed after printing.</li><li><b>Phone page empty</b>: check web/config.js has the right URL and key.</li><li><b>Photos not uploading</b>: file larger than 8 MB or not logged in as admin/site.</li></ul>
<h2>Drone, PC and laptop parts</h2><p>Open a drone, PC or laptop and go to <b>Components</b> / <b>Accessories</b>. Each part gets its own name (for example <b>DroneName-SD</b> or <b>LAT-PC-01-MON</b>) and serial number. For a drone, <b>+ Add standard parts from checklist</b> adds the whole list at once; then type the serial numbers and delete what that drone does not have. The serial numbers also show in the <b>Checklist</b> tab and in a new dispatch checklist.</p>
<h2>Broken, lost or replaced parts</h2><p>Press <b>Broken / replace</b> on the part. Choose what happened and where the replacement comes from. From stock, the spare count goes down by one. The old part and its serial number stay in the history.</p>
<h2>Spares</h2><p><b>Make spare stock list</b> adds a line in <b>Parts &amp; Stock</b> for each kind of part. Type how many spares you have. The part list then shows how many are left.</p>
<h2>Stickers</h2><p><b>Print stickers (PDF)</b> makes QR stickers for larger items and small text strips for tiny ones. Never put a sticker on a propeller blade or motor bell; use the pouch or the arm.</p>
<h2>Monitoring</h2><p>One page for flight hours, flights, times out and returned, last place and pilot, service and delivery, battery cycles, broken and replaced parts, missing or damaged items and low spares. It is correct only if every flight, charge and return is entered.</p>
<h2>Photos</h2><p>Add a photo in the part list or in <b>Photos &amp; Docs</b>. To add many at once, name each file after the item (name, serial or UIN) and use <b>Reports &amp; Settings → Add many photos</b>.</p>
<h2>PCs, laptops and storage</h2><p>Desktop PCs and their parts are under <b>PCs &amp; Components</b>; laptops, tablets, chargers, bags and covers are under <b>Laptops &amp; Tablets</b>. Storage devices (HDD, SSD, pen drive, SD card) have a <b>Case / pouch</b> choice.</p>
<h2>Giving work access</h2><p>Admin: <b>Team &amp; Clients → Give work access</b>, choose the person and the items, then <b>Give access</b>. They can add entries for those items only, until a <b>Returned</b> entry is saved. Everything else is view only.</p>`;
function helpPage() {
  return `<div class="bar"><h2 style="margin:0">Help / Working Manual</h2><span style="flex:1"></span><button class="p" data-helppdf="1">Save manual as PDF</button></div><div class="card manual">${MANUAL}</div>`;
}

// ---------- startup: setup -> login -> app ----------
function gate(title, html) { $('#nav').innerHTML = ''; $('#main').innerHTML = `<div class="card" style="max-width:480px;margin:60px auto"><h2>${title}</h2>${html}</div>`; }
function setupScreen() {
  const c = { url: 'https://qskkhswftndtjsavygsw.supabase.co', key: 'sb_publishable_FT5_mq8AkwgLhY155Tj4Hg_2ZjjeuZ4', ...cfgGet() };
  gate('Connect to cloud', `<p class="muted">Enter the details from your Supabase project and your phone web page address.</p>
<div class="form" style="grid-template-columns:1fr">
<div><label>Supabase project URL</label><input id="s_url" placeholder="https://xxxx.supabase.co" value="${esc(c.url || '')}"></div>
<div><label>Supabase anon (public) key</label><input id="s_key" value="${esc(c.key || '')}"></div>
<div><label>Public web page address (used in QR codes)</label><input id="s_web" placeholder="https://your-site.netlify.app" value="${esc(c.web || '')}"></div>
<div><button class="p" id="s_go">Save &amp; continue</button></div></div>`);
  $('#s_go').onclick = () => {
    const v = id => $(id).value.trim();
    if (!/^https:\/\//.test(v('#s_url')) || !v('#s_key') || !/^https?:\/\//.test(v('#s_web'))) return alert('Please fill all three fields correctly (URLs start with https://).');
    lsSet('di_cfg', JSON.stringify({ url: v('#s_url'), key: v('#s_key'), web: v('#s_web') })); boot();
  };
}
function loginScreen() {
  const IS_WEB = typeof CONFIG !== 'undefined';
  gate('Asset Tracker – Login', `<div class="form" style="grid-template-columns:1fr"><div><label>Email</label><input id="l_email" type="email"></div><div><label>Password</label><input id="l_pw" type="password"></div>
<div><button class="p" id="l_go">Log in</button> <button id="l_su">Create account</button> ${IS_WEB ? '' : '<button id="l_cfg">Server settings</button>'}</div>
<p class="muted">New here? Type your email, make a password and choose <b>Create account</b>. Then send your request and wait for the admin to approve it.</p></div>`);
  $('#l_su').onclick = async () => {
    const e = $('#l_email').value.trim(), p = $('#l_pw').value;
    if (!/^\S+@\S+\.\S+$/.test(e) || p.length < 6) return alert('Enter your email and a password of at least 6 characters, then click Create account.');
    try { if (await Cloud.signUp(e, p)) boot(); else alert('Account created. Check your email and click the confirmation link, then log in. After logging in, send your access request.'); } catch (er) { alert(er.message); }
  };
  const go = async () => {
    try { await Cloud.signIn($('#l_email').value.trim(), $('#l_pw').value); boot(); } catch (e) { alert(e.message); }
  };
  $('#l_go').onclick = go; $('#l_pw').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  if ($('#l_cfg')) $('#l_cfg').onclick = setupScreen;
}
let timer;
async function boot() {
  showIntro();
  const c = cfgGet();
  if (!c.url || !c.key || !c.web) return setupScreen();
  Cloud.init(c);
  if (!Cloud.loggedIn()) return loginScreen();
  try { ROLE = await Cloud.role(); }
  catch (e) { alert('Could not connect: ' + e.message); return loginScreen(); }
  if (!ROLE) return waitingScreen();
  try { await reload(); await loadStaff(); }
  catch (e) { alert('Could not load data: ' + e.message); return loginScreen(); }
  render();
  if (ROLE === 'admin') autoSync(true);
  if (ROLE === 'admin' && typeof SEED !== 'undefined' && !lsGet('di_seed_asked') && !S.assets.some(a => SEED.assets.some(x => x.id === a.id))) setTimeout(() => importSeed(true), 400);
  clearInterval(timer);
  timer = setInterval(async () => {
    const ae = document.activeElement;
    if (ae && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName)) return;
    try { await reload(); render(); } catch { }
  }, 30000);
}
boot();
