// Service web Apple Wallet : permet à la carte de se mettre à jour toute seule.
// Apple appelle /api/wallet/v1/... ; vercel.json redirige tout vers ce fichier (?path=...).
// Doc Apple : "Adding a Web Service to Update Passes".
const { admin, buildPass, latestReward, latestMessage, BRAND } = require('./_lib/loyalty');

module.exports = async (req, res) => {
  const q = new URL(req.url, 'https://x').searchParams;
  const parts = (q.get('path') || '').split('/').filter(Boolean); // ex. v1/devices/<dev>/registrations/<type>/<serial>
  const db = admin();
  const authOk = async serial => {
    const token = (req.headers.authorization || '').replace(/^ApplePass\s+/, '');
    const { data } = await db.from('loyalty_cards').select('*').eq('id', serial).single();
    return data && data.auth_token === token ? data : null;
  };

  try {
    // Journal d'erreurs envoyé par les iPhones
    if (parts[1] === 'log') { console.log('Wallet log', req.body); return res.status(200).end(); }

    // v1/devices/<device>/registrations/<passType>[/<serial>]
    if (parts[1] === 'devices' && parts[3] === 'registrations') {
      const device = parts[2], passType = parts[4], serial = parts[5];
      if (passType !== BRAND.passTypeIdentifier) return res.status(404).end();

      if (serial) {
        if (!(await authOk(serial))) return res.status(401).end();
        if (req.method === 'POST') {
          const pushToken = (req.body || {}).pushToken;
          const { data: exists } = await db.from('wallet_registrations').select('serial').eq('device_id', device).eq('serial', serial);
          await db.from('wallet_registrations').upsert({ device_id: device, serial, push_token: pushToken });
          return res.status(exists && exists.length ? 200 : 201).end();
        }
        if (req.method === 'DELETE') {
          await db.from('wallet_registrations').delete().eq('device_id', device).eq('serial', serial);
          return res.status(200).end();
        }
      }

      // GET : quelles cartes de cet iPhone ont changé ?
      if (req.method === 'GET') {
        const { data: regs } = await db.from('wallet_registrations').select('serial').eq('device_id', device);
        if (!regs || !regs.length) return res.status(204).end();
        let query = db.from('loyalty_cards').select('id, updated_at').in('id', regs.map(r => r.serial));
        const since = q.get('passesUpdatedSince');
        if (since) query = query.gt('updated_at', since);
        const { data: cards } = await query;
        if (!cards || !cards.length) return res.status(204).end();
        const last = cards.map(c => c.updated_at).sort().pop();
        return res.status(200).json({ serialNumbers: cards.map(c => c.id), lastUpdated: last });
      }
    }

    // v1/passes/<passType>/<serial> : nouvelle version de la carte
    if (parts[1] === 'passes' && req.method === 'GET') {
      const card = await authOk(parts[3]);
      if (!card) return res.status(401).end();
      const buf = await buildPass(card, await latestReward(db, card.id), await latestMessage(db));
      res.setHeader('Content-Type', 'application/vnd.apple.pkpass');
      res.setHeader('Last-Modified', new Date(card.updated_at).toUTCString());
      return res.status(200).send(buf);
    }

    return res.status(404).end();
  } catch (e) {
    console.error(e);
    return res.status(500).end();
  }
};
