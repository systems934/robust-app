// Phone notifications without Google: what the backend sends is kept in "sent" and opened like a browser opens it.
const cr = require('crypto'),
  assert = require('assert');

/** sent: messages on the way to phones. push.code: answer of the push service. push.translate*: how Google Translate behaves */
const push = { sent: [], code: 201, translated: 0, limit: false, merge: false };
const bytes = b => {
  for (const x of b) if (!(Number.isInteger(x) && x >= -128 && x < 128)) throw Error('byte ' + x);
};

/** for load({ context: pushServices }) */
function pushServices(x) {
  x.UrlFetchApp = {
    fetchAll: q =>
      q.map(m => {
        push.sent.push(m);
        return { getResponseCode: () => push.code };
      })
  };
  x.LanguageApp = {
    translate: t => {
      push.translated++;
      if (push.limit) throw new Error('limit');
      const l = t.split('\n').map(s => 'हि ' + s);
      return (push.merge && l.length > 1 ? l.slice(1) : l).join('\n');
    }
  };
  Object.assign(x.Utilities, {
    Charset: { UTF_8: 1 },
    DigestAlgorithm: { SHA_256: 1, MD5: 2 },
    computeDigest: (a, b) => {
      bytes(b);
      return [...new Int8Array(cr.createHash('sha256').update(Buffer.from(b)).digest())];
    },
    computeHmacSha256Signature: (v, k) => {
      bytes(v);
      bytes(k);
      return [...new Int8Array(cr.createHmac('sha256', Buffer.from(k)).update(Buffer.from(v)).digest())];
    },
    getUuid: () => cr.randomUUID()
  });
}
// a real phone: own keys, opens the message like a browser does
const phone = (h = 'fcm.googleapis.com') => {
  const e = cr.createECDH('prime256v1');
  e.generateKeys();
  const auth = cr.randomBytes(16),
    ep = 'https://' + h + '/x/' + cr.randomUUID();
  return {
    ep,
    sub: { endpoint: ep, keys: { p256dh: e.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } },
    open(b) {
      b = Buffer.from(b);
      const salt = b.subarray(0, 16),
        as = b.subarray(21, 86),
        z = e.computeSecret(as),
        H = (k, ...d) =>
          cr
            .createHmac('sha256', k)
            .update(Buffer.concat(d.map(x => Buffer.from(x))))
            .digest();
      const ikm = H(H(auth, z), 'WebPush: info\0', e.getPublicKey(), as, [1]),
        prk = H(salt, ikm),
        cek = H(prk, 'Content-Encoding: aes128gcm\0', [1]).subarray(0, 16),
        iv = H(prk, 'Content-Encoding: nonce\0', [1]).subarray(0, 12);
      const c = cr.createDecipheriv('aes-128-gcm', cek, iv);
      c.setAuthTag(b.subarray(-16));
      const t = Buffer.concat([c.update(b.subarray(86, -16)), c.final()]);
      assert.equal(t.at(-1), 2);
      return JSON.parse(t.subarray(0, -1));
    }
  };
};
const jwt = q => {
  const m = q.headers.Authorization.match(/^vapid t=(.+)\.(.+)\.(.+), k=(.+)$/),
    pk = Buffer.from(m[4], 'base64url'),
    key = cr.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pk.subarray(1, 33).toString('base64url'), y: pk.subarray(33).toString('base64url') } });
  assert(cr.verify('sha256', Buffer.from(m[1] + '.' + m[2]), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')), 'signature');
  const c = JSON.parse(Buffer.from(m[2], 'base64url'));
  assert.equal(c.aud, new URL(q.url).origin);
  assert(c.exp * 1000 - Date.now() < 864e5);
  return pk.toString('base64url');
};

module.exports = { push, pushServices, phone, jwt };
