// Lets the same app code run in a normal browser (replaces the desktop-only functions).
(function () {
  if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(function () { });
  try { localStorage.setItem('di_cfg', JSON.stringify({ url: CONFIG.url, key: CONFIG.key, web: location.origin })); } catch (e) { }
  const pick = (accept, multiple) => new Promise(res => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = !!multiple;
    i.onchange = () => res([...i.files]); i.oncancel = () => res([]); i.click();
  });
  const dataUrl = f => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
  const rows = wb => XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
  const H = {
    refocus() { },
    qrm: url => new Promise((res, rej) => QRCode.toDataURL(url, { scale: 1, margin: 0, errorCorrectionLevel: 'H' }, (e, u) => e ? rej(e) : res(u))),
    qr: url => new Promise((res, rej) => QRCode.toDataURL(url, { width: 480, margin: 2, errorCorrectionLevel: 'H' }, (e, u) => e ? rej(e) : res(u))),
    async saveFile({ name, content }) {
      const type = /\.json$/i.test(name) ? 'application/json' : 'text/csv';
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type })); a.download = name; a.click(); return name;
    },
    async savePdf({ name, html }) {
      const w = window.open('', '_blank'); if (!w) throw new Error('Please allow pop-ups for this site, then try again.');
      w.document.write(html + '<script>setTimeout(function(){window.print()},600)<\/script>'); w.document.close(); return name;
    },
    async readJson() { const [f] = await pick('.json'); return f ? f.text() : null; },
    async pickFiles() {
      const fs = await pick('image/*,.pdf,.doc,.docx,.xls,.xlsx', true), out = [];
      for (const f of fs) if (f.size < 8e6) out.push({ name: f.name, mime: f.type || 'application/octet-stream', data: await dataUrl(f) });
      return out;
    },
    async takePhoto() {   // opens the phone camera (or a file picker on a PC); photo is shrunk to keep uploads small
      const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.setAttribute('capture', 'environment');
      const f = await new Promise(res => { i.onchange = () => res(i.files[0]); i.oncancel = () => res(null); i.click(); }); if (!f) return [];
      const url = await dataUrl(f), img = await new Promise(r => { const m = new Image(); m.onload = () => r(m); m.onerror = () => r(null); m.src = url; });
      if (!img) return [{ name: f.name, mime: f.type, data: url }];
      const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return [{ name: 'photo-' + Date.now() + '.jpg', mime: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.8) }];
    },
    async openFile({ data }) { window.open(data, '_blank'); },
    async pickSheet() { const [f] = await pick('.csv,.xlsx,.xls'); return f ? { name: f.name, rows: rows(XLSX.read(await f.arrayBuffer())) } : null; },
    async pickWorkbook() {
      const [f] = await pick('.xlsx,.xls'); if (!f) return null;
      const wb = XLSX.read(await f.arrayBuffer()), sheets = {};
      wb.SheetNames.forEach(n => sheets[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', raw: true }));
      return { name: f.name, sheets };
    },
    async fetchSheet(url) {
      url = url.replace(/\/edit.*$/, '/export?format=csv').replace(/\/pubhtml.*$/, '/pub?output=csv');
      let res; try { res = await fetch(url); } catch (e) { throw new Error('The browser could not read that link. In Google Sheets use File > Share > Publish to web > CSV, and paste that link. Or use the Windows app.'); }
      if (!res.ok) throw new Error('Could not open the link (' + res.status + '). Share it as "Anyone with the link can view" or publish it to the web.');
      return { name: 'Linked sheet', rows: rows(XLSX.read(await res.text(), { type: 'string' })) };
    }
  };
  window.api = { call: async (c, a) => H[c](a) };
})();
