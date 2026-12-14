// POST /api/loyalty-broadcast — envoie un message à tous les clients qui ont la carte dans Wallet.
// Réservé à Favelas : en-tête x-admin-key = variable Vercel LOYALTY_ADMIN_KEY.
// Corps : { "text": "Aujourd'hui -20 % pour toi", "url": "https://favelas.ch" }
const crypto = require('crypto');
const { admin, pushAll } = require('./_lib/loyalty');

const same = (a, b) => {
  const x = Buffer.from(a || ''), y = Buffer.from(b || '');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).end();
  if (!process.env.LOYALTY_ADMIN_KEY || !same(req.headers['x-admin-key'], process.env.LOYALTY_ADMIN_KEY)) {
    return res.status(401).json({ error: 'Clé admin invalide' });
  }
  const text = String((req.body || {}).text || '').trim();
  const url = String((req.body || {}).url || '').trim() || null;
  if (!text || text.length > 200) return res.status(400).json({ error: 'Message vide ou trop long (200 caractères max)' });
  if (url && !/^https:\/\//.test(url)) return res.status(400).json({ error: 'Le lien doit commencer par https://' });

  const db = admin();
  const { data: cards, error } = await db.rpc('loyalty_broadcast', { p_text: text, p_url: url });
  if (error) return res.status(500).json({ error: error.message });
  const notified = await pushAll(db);
  return res.status(200).json({ cards, notified });
};
