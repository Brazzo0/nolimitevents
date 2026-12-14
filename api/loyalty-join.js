// POST /api/loyalty-join — page « Ajoute ta carte » : { email, name, ref }
// Nouveau client → renvoie directement le lien Wallet. E-mail déjà inscrit → le lien part par e-mail
// (sinon n'importe qui pourrait récupérer la carte d'un autre en tapant son adresse).
const { Resend } = require('resend');
const { admin, BASE_URL, SITE_URL } = require('./_lib/loyalty');

const FROM = process.env.LOYALTY_FROM_EMAIL || 'Favelas <contact@favelas.ch>'; // le domaine favelas.ch doit être validé dans Resend
const links = j => ({
  passUrl: `${BASE_URL}/api/loyalty-pass?card=${j.card_id}&t=${j.auth_token}`,
  referralUrl: `${SITE_URL}/carte/?ref=${j.referral_code}`,
});

async function mail(to, name, l) {
  if (!process.env.RESEND_API_KEY) return;
  const resend = new Resend(process.env.RESEND_API_KEY);
  await resend.emails.send({
    from: FROM, to, subject: 'Ta carte de fidélité Favelas',
    html: `<div style="background:#080808;color:#FDF7EB;font-family:Helvetica,Arial,sans-serif;padding:32px;text-align:center">
      <h1 style="font-size:22px;margin:0 0 12px">Salut ${name ? String(name).replace(/[<>&"]/g, '') : ''} 👋</h1>
      <p style="color:#bbb">Voici ta carte Favelas. Chaque commande de 100 CHF ou plus ajoute un tampon. À 10, tu as -40 % sur un vêtement.</p>
      <p><a href="${l.passUrl}" style="display:inline-block;background:#FDF7EB;color:#000;padding:14px 22px;border-radius:12px;text-decoration:none;font-weight:bold">Ajouter à Apple Wallet</a></p>
      <p style="color:#bbb;margin-top:28px">Ton lien de parrainage (ton ami et toi gagnez un tampon bonus à son 1er achat) : <a href="${l.referralUrl}" style="color:#FDF7EB">${l.referralUrl}</a></p>
    </div>`,
  });
}

module.exports = async (req, res) => {
  // La page est sur favelas.ch, ce serveur sur un autre domaine.
  res.setHeader('Access-Control-Allow-Origin', SITE_URL);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).end();
  const b = req.body || {};
  const email = String(b.email || '').trim().toLowerCase();
  const name = String(b.name || '').trim().slice(0, 40);
  const ref = String(b.ref || '').trim().slice(0, 12);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return res.status(400).json({ error: 'E-mail invalide' });

  try {
    const { data, error } = await admin().rpc('loyalty_join', { p_email: email, p_name: name, p_ref: ref || null });
    if (error) throw error;
    const l = links(data);
    await mail(email, name, l).catch(e => console.error('mail', e));
    if (data.existed) return res.status(200).json({ existed: true });
    return res.status(200).json({ existed: false, ...l });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Inscription impossible, réessaie' });
  }
};
