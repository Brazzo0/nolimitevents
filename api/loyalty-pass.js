// GET /api/loyalty-pass?card=<id>&t=<jeton> — télécharge la carte Wallet du client.
// Le lien (avec son jeton privé) est envoyé au client par e-mail après son premier achat.
const { admin, buildPass, latestReward, latestMessage } = require('./_lib/loyalty');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).end();
  const q = new URL(req.url, 'https://x').searchParams;
  const id = q.get('card'), token = q.get('t');
  if (!id || !token) return res.status(400).json({ error: 'Lien incomplet' });

  try {
    const db = admin();
    const { data: card } = await db.from('loyalty_cards').select('*').eq('id', id).single();
    if (!card || card.auth_token !== token) return res.status(404).json({ error: 'Carte introuvable' });

    const buf = await buildPass(card, await latestReward(db, card.id), await latestMessage(db));
    res.setHeader('Content-Type', 'application/vnd.apple.pkpass');
    res.setHeader('Content-Disposition', 'attachment; filename="carte-favelas.pkpass"');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buf);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Génération de la carte impossible' });
  }
};
