// POST /api/loyalty-code — appelé par favelas.ch (api/checkout.php) pour vérifier un code -40 %.
// Corps signé : { code } → { valid, percent }
const { admin, siteBody } = require('./_lib/loyalty');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).end();
  const b = await siteBody(req);
  if (!b) return res.status(401).json({ error: 'Signature invalide' });
  const code = String(b.code || '').trim().toUpperCase();
  if (!/^FAV40-[0-9A-F]{6}$/.test(code)) return res.status(200).json({ valid: false });

  const { data } = await admin().from('loyalty_rewards').select('percent, used_at').eq('code', code).maybeSingle();
  if (!data || data.used_at) return res.status(200).json({ valid: false });
  return res.status(200).json({ valid: true, percent: data.percent });
};
