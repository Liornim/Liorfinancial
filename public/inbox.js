/* Upload page for the inbox. Reads the token and the public key from the link's #fragment (never sent to the server),
   seals each file in the browser and posts the sealed bytes. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get('t') || ''; const pub = params.get('k') || '';
  const status = (txt, bad) => { $('status').textContent = txt; $('status').className = 'notice' + (bad ? ' bad' : ''); };
  async function call(method, body) {
    const res = await fetch('/api/inbox/drop', { method, headers: { 'content-type': 'application/json', 'x-inbox-token': token }, body, cache: 'no-store' });
    let j = null; try { j = await res.json(); } catch (e) { /* ignore */ }
    if (!res.ok) throw new Error((j && j.error) || 'http_' + res.status);
    return j;
  }
  const ERR = { bad_link: 'הקישור לא תקף (אולי בוטל בהגדרות של קופה)', inbox_full: 'התיבה מלאה — צריך לפתוח את קופה כדי שהקבצים ייכנסו', too_large: 'הקובץ גדול מדי', locked: 'יותר מדי ניסיונות — לנסות שוב בעוד שעה' };
  async function upload(files) {
    for (const f of files) {
      const li = document.createElement('li'); li.textContent = f.name + ' — מצפין…'; $('list').appendChild(li);
      try {
        if (f.size > 4 * 1024 * 1024) throw new Error('too_large');
        const sealed = await KupaInbox.seal(pub, f.name, new Uint8Array(await f.arrayBuffer()));
        await call('POST', JSON.stringify(sealed));
        li.textContent = '✓ ' + f.name + ' — נשלח'; li.className = 'ok';
      } catch (e) { li.textContent = '✗ ' + f.name + ' — ' + (ERR[e.message] || e.message); li.className = 'bad'; }
    }
    try { const s = await call('GET'); status(`מוכן. ${s.waiting} ${s.waiting === 1 ? 'קובץ ממתין' : 'קבצים ממתינים'} לפתיחת הקופה.`); } catch (e) { /* ignore */ }
  }
  (async () => {
    if (!token || !pub) return status('חסר קישור מלא. צריך להעתיק את קישור ההעלאה מההגדרות של קופה.', true);
    try { const s = await call('GET'); status(`הקישור תקף. ${s.waiting ? s.waiting + ' קבצים כבר ממתינים.' : 'התיבה ריקה.'}`); $('drop').hidden = false; }
    catch (e) { return status(ERR[e.message] || 'שגיאה: ' + e.message, true); }
    $('files').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; upload(fs); });
    const d = $('drop');
    d.addEventListener('dragover', (e) => { e.preventDefault(); d.classList.add('on'); });
    d.addEventListener('dragleave', () => d.classList.remove('on'));
    d.addEventListener('drop', (e) => { e.preventDefault(); d.classList.remove('on'); upload([...e.dataTransfer.files]); });
  })();
})();
