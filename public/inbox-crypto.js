/* Inbox sealing. The upload page seals a file with the vault's PUBLIC key (ECDH P-256, ephemeral key per file,
   HKDF-SHA256 -> AES-GCM-256). Only the vault, which keeps the private key inside its encrypted data, can open it.
   The server stores the sealed bytes and can read neither the file nor its name. */
(function (root) {
  'use strict';
  const C = crypto.subtle; const enc = new TextEncoder(); const dec = new TextDecoder();
  const b64u = {
    from(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
    to(str) { const s = str.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(s + '==='.slice((s.length + 3) % 4)); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; },
  };
  const INFO = enc.encode('kupa-inbox-v1');
  async function aesFrom(privKey, pubKey, salt, usage) {
    const shared = await C.deriveBits({ name: 'ECDH', public: pubKey }, privKey, 256);
    const hk = await C.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
    return C.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: INFO }, hk, { name: 'AES-GCM', length: 256 }, false, [usage]);
  }
  async function genKeys() {
    const kp = await C.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    return { priv: await C.exportKey('jwk', kp.privateKey), pub: b64u.from(new Uint8Array(await C.exportKey('raw', kp.publicKey))) };
  }
  // payload = [4 bytes name length][name utf-8][file bytes]
  async function seal(pubB64u, name, bytes) {
    const rcpt = await C.importKey('raw', b64u.to(pubB64u), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const eph = await C.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const epk = new Uint8Array(await C.exportKey('raw', eph.publicKey));
    const key = await aesFrom(eph.privateKey, rcpt, epk, 'encrypt');
    const nm = enc.encode(String(name || 'file').slice(0, 200));
    const buf = new Uint8Array(4 + nm.length + bytes.length);
    new DataView(buf.buffer).setUint32(0, nm.length); buf.set(nm, 4); buf.set(bytes, 4 + nm.length);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await C.encrypt({ name: 'AES-GCM', iv }, key, buf));
    return { v: 1, epk: b64u.from(epk), iv: b64u.from(iv), ct: b64u.from(ct) };
  }
  async function open(privJwk, item) {
    const priv = await C.importKey('jwk', privJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    const epk = b64u.to(item.epk);
    const eph = await C.importKey('raw', epk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const key = await aesFrom(priv, eph, epk, 'decrypt');
    const buf = new Uint8Array(await C.decrypt({ name: 'AES-GCM', iv: b64u.to(item.iv) }, key, b64u.to(item.ct)));
    const n = new DataView(buf.buffer).getUint32(0);
    return { name: dec.decode(buf.subarray(4, 4 + n)), bytes: buf.slice(4 + n) };
  }
  const randomToken = () => b64u.from(crypto.getRandomValues(new Uint8Array(24)));
  async function sha256hex(str) { return [...new Uint8Array(await C.digest('SHA-256', enc.encode(str)))].map((b) => b.toString(16).padStart(2, '0')).join(''); }
  const api = { genKeys, seal, open, randomToken, sha256hex, b64u };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.KupaInbox = api;
})(typeof window !== 'undefined' ? window : globalThis);
