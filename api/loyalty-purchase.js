// POST /api/loyalty-purchase — appelé par favelas.ch (api/webhook.php) à chaque commande payée.
// Corps signé (en-tête x-favelas-signature) : { order_id, email, name, amount_chf, reward_code }
// ≥ 100 CHF d'articles → +1 tampon (et bonus de parrainage au 1er achat). Le client ne coche jamais lui-même.
const { admin, pushUpdate, siteBody } = require('./_lib/loyalty');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).end();
  const b = await siteBody(req);
  if (!b) return res.status(401).json({ error: 'Signature invalide' });

  const email = String(b.email || '').trim().toLowerCase();
  const amount = Number(b.amount_chf);
  const orderId = String(b.order_id || '');
  if (!orderId || !email || !Number.isFinite(amount)) return res.status(400).json({ error: 'Commande incomplète' });

  const db = admin();
  const { data, error } = await db.rpc('loyalty_record_purchase', {
    p_order_id: orderId, p_email: email, p_amount: amount,
    p_name: b.name ? String(b.name).slice(0, 40) : null,
    p_reward_code: b.reward_code ? String(b.reward_code) : null,
  });
  if (error) return res.status(500).json({ error: error.message });

  if (!data.duplicate && (data.stamped || b.reward_code)) await pushUpdate(db, data.card_id);
  if (data.referrer) await pushUpdate(db, data.referrer.card_id); // tampon bonus du parrain
  return res.status(200).json(data);
};
