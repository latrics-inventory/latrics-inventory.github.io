// Tiny Supabase REST client (no dependencies). Shared by desktop app and phone web page.
// Offline mode: reads fall back to the last downloaded copy; writes are queued on the device and sent when the network is back.
const Cloud = (() => {
  let cfg = null, sess = null, flushing = null;
  const LS = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } }, del: k => { try { localStorage.removeItem(k); } catch { } } };
  const J = (k, d) => { try { return JSON.parse(LS.get(k)) ?? d; } catch { return d; } };
  const isNet = e => e instanceof TypeError || /failed to fetch|network|load failed/i.test(String(e && e.message));
  const init = c => { cfg = { url: (/^https?:\/\/[^/]+/i.exec(String(c.url).trim()) || [String(c.url).trim().replace(/\/+$/, '')])[0], key: c.key }; try { sess = JSON.parse(LS.get('di_session')); } catch { sess = null; } };
  const saveSess = s => { sess = s; s ? LS.set('di_session', JSON.stringify(s)) : LS.del('di_session'); };
  const hdr = tok => tok ? { apikey: cfg.key, Authorization: 'Bearer ' + tok } : { apikey: cfg.key };
  const notify = () => { try { window.dispatchEvent(new Event('di-queue')); } catch { } };

  // ---- offline queue + cache
  let Q = J('di_queue', []), cache = J('di_cache', null);
  const saveQ = () => { LS.set('di_queue', JSON.stringify(Q)); notify(); };
  const saveCache = () => { if (cache) LS.set('di_cache', JSON.stringify(cache)); };
  const rows = b => Array.isArray(b) ? b : b ? [b] : [];
  function applyToCache(op) {
    if (!cache) return;
    const id = /[?&]id=eq\.([^&]+)/.exec(op.q || ''), byA = /[?&]asset_id=eq\.([^&]+)/.exec(op.q || '');
    if (op.t === 'assets' || op.t === 'projects') {
      const arr = cache[op.t];
      if (op.m === 'POST') rows(op.b).forEach(r => { const o = { ...(r.data || {}), id: r.id }, i = arr.findIndex(x => x.id === r.id); i >= 0 ? arr[i] = o : arr.push(o); });
      else if (op.m === 'DELETE' && id) { const k = decodeURIComponent(id[1]), i = arr.findIndex(x => x.id === k); if (i >= 0) arr.splice(i, 1); }
    } else if (op.t === 'logs') {
      if (op.m === 'POST') rows(op.b).forEach(r => { const o = { ...(r.data || {}), id: r.id, asset_id: r.asset_id, created_by: r.created_by }, i = cache.logs.findIndex(x => x.id === r.id); i >= 0 ? cache.logs[i] = o : cache.logs.push(o); });
      else if (op.m === 'DELETE') { if (id) cache.logs = cache.logs.filter(x => x.id !== decodeURIComponent(id[1])); else if (byA) cache.logs = cache.logs.filter(x => x.asset_id !== decodeURIComponent(byA[1])); }
    }
  }
  function enqueue(op) { Q.push(op); applyToCache(op); saveCache(); saveQ(); return null; }

  async function auth(path, body) {
    const r = await fetch(cfg.url + '/auth/v1/' + path, { method: 'POST', headers: { ...hdr(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error_description || j.msg || j.message || 'Login failed');
    return j;
  }
  const fromAuth = j => ({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600), email: j.user?.email || sess?.email });
  async function token() {
    if (!sess) return null;
    if (sess.expires_at - 60 < Date.now() / 1000) {
      try { saveSess(fromAuth(await auth('token?grant_type=refresh_token', { refresh_token: sess.refresh_token }))); }
      catch (e) { if (isNet(e)) return sess.access_token; saveSess(null); return null; }   // offline: keep the user logged in
    }
    return sess.access_token;
  }
  async function send(op) {
    const h = { ...hdr(await token()), 'Content-Type': 'application/json' };
    if (op.p) h.Prefer = op.p;
    const r = await fetch(`${cfg.url}/rest/v1/${op.t}${op.q || ''}`, { method: op.m, headers: h, body: op.b ? JSON.stringify(op.b) : undefined });
    if (!r.ok) { let m = r.statusText; try { const j = await r.json(); m = j.message || m; } catch { } throw new Error(r.status === 401 || r.status === 403 || /row-level/.test(m) ? 'Not allowed – please log in with an account that has permission.' : m); }
    return r.status === 204 ? null : r.json().catch(() => null);
  }
  async function flush() {
    if (flushing) return flushing;
    return flushing = (async () => {
      let sent = 0;
      while (Q.length) {
        try { await send(Q[0]); Q.shift(); sent++; saveQ(); }
        catch (e) { if (isNet(e)) break; const bad = Q.shift(); saveQ(); LS.set('di_failed', String((parseInt(LS.get('di_failed')) || 0) + 1)); console.warn('Dropped queued change:', bad && bad.t, e.message); }
      }
      return sent;
    })().finally(() => { flushing = null; notify(); });
  }
  async function rest(method, table, { query = '', body, prefer } = {}) {
    const op = { m: method, t: table, q: query, b: body, p: prefer };
    if (method === 'GET' || !/^(assets|projects|logs)$/.test(table)) return send(op);   // only data changes can wait offline
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return enqueue(op);
    if (Q.length) { await flush(); if (Q.length) return enqueue(op); }
    try { return await send(op); } catch (e) { if (isNet(e)) return enqueue(op); throw e; }
  }
  async function all(table, query = '') { // page through >1000 rows
    let out = [], from = 0; for (; ;) {
      const h = { ...hdr(await token()), Range: `${from}-${from + 999}` };
      const r = await fetch(`${cfg.url}/rest/v1/${table}${query}`, { headers: h });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || 'Load failed');
      const rws = await r.json(); out = out.concat(rws); if (rws.length < 1000) return out; from += 1000;
    }
  }
  async function upload(dataUrl, name) {
    const m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl); if (!m) return dataUrl;
    const bin = atob(m[2]), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const p = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${name.replace(/[^\w.\-]/g, '_')}`;
    let r; try { r = await fetch(`${cfg.url}/storage/v1/object/files/${p}`, { method: 'POST', headers: { ...hdr(await token()), 'Content-Type': m[1] }, body: u8 }); }
    catch (e) { if (isNet(e)) throw new Error('You are offline - photos and files can be added once you have signal again.'); throw e; }
    if (!r.ok) throw new Error('Upload failed – ' + ((await r.json().catch(() => ({}))).message || r.status));
    return `${cfg.url}/storage/v1/object/public/files/${p}`;
  }
  if (typeof window !== 'undefined') window.addEventListener('online', () => { flush().then(n => { if (n) try { window.dispatchEvent(new Event('di-sync')); } catch { } }); });
  return {
    init, configured: () => !!cfg, email: () => sess?.email || null, loggedIn: () => !!sess,
    pending: () => Q.length, failed: () => parseInt(LS.get('di_failed')) || 0, clearFailed: () => LS.del('di_failed'), flush, isOffline: () => typeof navigator !== 'undefined' && navigator.onLine === false,
    async signUp(email, pw) { const j = await auth('signup', { email, password: pw }); if (j.access_token) { saveSess(fromAuth(j)); return true; } return false; },
    insert: (table, row) => rest('POST', table, { body: row, prefer: 'return=minimal' }),
    delBy: (table, col, val) => rest('DELETE', table, { query: `?${col}=eq.${encodeURIComponent(val)}`, prefer: 'return=minimal' }),
    async signIn(email, pw) { saveSess(fromAuth(await auth('token?grant_type=password', { email, password: pw }))); },
    signOut() { saveSess(null); LS.del('di_cache'); LS.del('di_queue'); LS.del('di_role'); Q = []; cache = null; },
    async role() {
      if (!sess) return null;
      try { const r = await send({ m: 'GET', t: 'staff', q: '?select=role' }); const v = r?.[0]?.role || null; if (v) LS.set('di_role', v); return v; }
      catch (e) { return isNet(e) ? (LS.get('di_role') || null) : null; }
    },
    async loadAll() {
      if (Q.length) { try { await flush(); } catch { } }
      try {
        const [a, p, l] = await Promise.all([all('assets', '?select=id,data'), all('projects', '?select=id,data'), all('logs', '?select=id,asset_id,data,created_by,created_at&order=created_at.asc')]);
        cache = { assets: a.map(r => ({ ...r.data, id: r.id })), projects: p.map(r => ({ ...r.data, id: r.id })), logs: l.map(r => ({ ...r.data, id: r.id, asset_id: r.asset_id, created_by: r.created_by, created_at: r.created_at })) };
        Q.forEach(applyToCache); saveCache();   // keep changes that are still waiting to be sent
        return JSON.parse(JSON.stringify(cache));
      } catch (e) {
        if (isNet(e) && cache) return JSON.parse(JSON.stringify(cache));
        if (isNet(e)) throw new Error('No signal and nothing saved on this device yet - open the app once with internet first.');
        throw e;
      }
    },
    get: async (table, query) => { try { return await send({ m: 'GET', t: table, q: query }); } catch (e) { if (isNet(e)) return []; throw e; } },
    rpc: (fn, args) => rest('POST', 'rpc/' + fn, { body: args }),
    upsert: (table, row) => rest('POST', table, { body: row, prefer: 'resolution=merge-duplicates,return=minimal' }),
    del: (table, id) => rest('DELETE', table, { query: `?id=eq.${encodeURIComponent(id)}`, prefer: 'return=minimal' }),
    upload
  };
})();
