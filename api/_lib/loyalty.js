// Outils partagés de la carte de fidélité Favelas (pas une route : le "_" l'exclut).
const fs = require('fs');
const path = require('path');
const http2 = require('http2');
const { PKPass } = require('passkit-generator');
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = 'https://eypfrylitsaplkqpyxsh.supabase.co';
const BASE_URL = process.env.LOYALTY_BASE_URL || 'https://app.nolimitevents.ch'; // serveur de la carte (ce projet Vercel)
const SITE_URL = 'https://favelas.ch';                                           // page publique /carte et parrainage
const ASSETS = path.join(__dirname, '..', 'loyalty-assets');
const STAMPS_GOAL = 10;

const BRAND = {
  name: 'Favelas',
  passTypeIdentifier: process.env.LOYALTY_PASS_TYPE_ID || 'pass.ch.favelas.loyalty',
  teamIdentifier: '6BWR2R97AU',
  bg: 'rgb(8, 8, 8)',
  fg: 'rgb(253, 247, 235)',
  label: 'rgb(154, 154, 154)',
  contact: 'contact@favelas.ch',
};

const admin = () => createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE);

const pem = (b64, type = 'CERTIFICATE') => {
  let p = Buffer.from((b64 || '').replace(/\s/g, ''), 'base64').toString('utf8').replace(/\r\n?/g, '\n').trim();
  if (p.includes('-----BEGIN') && !p.includes('-----END')) p += `\n-----END ${type}-----`;
  return p;
};

// Certificat du Pass Type ID Favelas (différent de celui des billets No Limit).
const certs = () => ({
  wwdr: pem(process.env.WWDR_CERT_B64),
  signerCert: pem(process.env.LOYALTY_PASS_CERT_B64),
  signerKey: pem(process.env.LOYALTY_PASS_KEY_B64),
  signerKeyPassphrase: process.env.LOYALTY_PASS_KEY_PASSPHRASE || undefined,
});

// Appels du site favelas.ch (PHP) : signés avec le secret partagé LOYALTY_SITE_SECRET (HMAC-SHA256 du corps brut).
const readRaw = req => new Promise((resolve, reject) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});
async function siteBody(req) {
  const raw = await readRaw(req);
  const secret = process.env.LOYALTY_SITE_SECRET || '';
  const sig = String(req.headers['x-favelas-signature'] || '');
  const expected = require('crypto').createHmac('sha256', secret).update(raw).digest('hex');
  const ok = secret.length >= 32 && sig.length === expected.length &&
    require('crypto').timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  if (!ok) return null;
  try { return JSON.parse(raw.toString('utf8')); } catch (e) { return null; }
}

const asset = f => fs.readFileSync(path.join(ASSETS, f));

async function latestMessage(db) {
  const { data } = await db.from('loyalty_messages').select('id, text, url').order('id', { ascending: false }).limit(1);
  return data && data[0] ? data[0] : null;
}

async function latestReward(db, cardId) {
  const { data } = await db.from('loyalty_rewards')
    .select('code').eq('card_id', cardId).is('used_at', null)
    .order('created_at', { ascending: false }).limit(1);
  return data && data[0] ? data[0].code : null;
}

// Construit le .pkpass d'une carte (ligne de loyalty_cards).
async function buildPass(card, rewardCode, message) {
  const n = Math.max(0, Math.min(STAMPS_GOAL, card.stamps));
  const full = !!rewardCode && n === 0; // carte qui vient d'être complétée : on montre les 10 cases
  const shown = full ? STAMPS_GOAL : n;
  const left = STAMPS_GOAL - n;
  const memberNo = card.id.slice(0, 8).toUpperCase();

  const passJson = {
    formatVersion: 1,
    passTypeIdentifier: BRAND.passTypeIdentifier,
    teamIdentifier: BRAND.teamIdentifier,
    serialNumber: card.id,
    authenticationToken: card.auth_token,
    webServiceURL: `${BASE_URL}/api/wallet`,
    organizationName: BRAND.name,
    description: `Carte de fidélité ${BRAND.name}`,
    foregroundColor: BRAND.fg,
    backgroundColor: BRAND.bg,
    labelColor: BRAND.label,
    sharingProhibited: true,
    storeCard: {
      headerFields: [
        { key: 'stamps', label: 'TAMPONS', value: `${shown} / ${STAMPS_GOAL}`, changeMessage: 'Nouveau tampon : %@' },
      ],
      secondaryFields: [
        { key: 'member', label: 'MEMBRE', value: card.name || 'Membre Favelas' },
        { key: 'reward', label: 'RÉCOMPENSE', value: rewardCode ? '-40 % débloqué' : '-40 % sur un vêtement' },
      ],
      auxiliaryFields: rewardCode
        ? [{ key: 'code', label: 'TON CODE', value: rewardCode, changeMessage: 'Ton -40 % est débloqué ! Code : %@' }]
        : [{ key: 'left', label: 'ENCORE', value: `${left} achat${left > 1 ? 's' : ''} de 100 CHF ou plus` }],
      backFields: [
        // Dernier message envoyé à tous les clients : quand il change, l'iPhone affiche une notification.
        ...(message ? [{
          key: 'news', label: 'MESSAGE FAVELAS', value: message.text, changeMessage: '%@',
          ...(message.url ? { attributedValue: `${message.text} <a href="${message.url}">Voir l'offre</a>` } : {}),
        }] : []),
        { key: 'how', label: 'COMMENT ÇA MARCHE',
          value: 'Chaque commande payée de 100 CHF ou plus sur favelas.ch ajoute automatiquement un tampon. À 10 tampons, tu reçois un code de -40 % sur un vêtement, valable une fois.' },
        { key: 'ref', label: 'TON LIEN DE PARRAINAGE',
          value: `${SITE_URL}/carte/?ref=${card.referral_code}`,
          attributedValue: `<a href="${SITE_URL}/carte/?ref=${card.referral_code}">Invite un ami</a> : à son 1er achat de 100 CHF ou plus, vous gagnez chacun un tampon bonus.` },
        { key: 'no', label: 'N° DE MEMBRE', value: memberNo },
        { key: 'contact', label: 'CONTACT', value: BRAND.contact },
      ],
    },
    barcodes: [{ message: `FAVELAS:${card.id}`, format: 'PKBarcodeFormatQR', messageEncoding: 'iso-8859-1', altText: memberNo }],
  };

  const files = { 'pass.json': Buffer.from(JSON.stringify(passJson)) };
  for (const s of ['', '@2x', '@3x']) {
    files[`icon${s}.png`] = asset(`icon${s}.png`);
    files[`logo${s}.png`] = asset(`logo${s}.png`);
    files[`strip${s}.png`] = asset(`strips/strip-${shown}${s}.png`);
  }
  return new PKPass(files, certs()).getAsBuffer();
}

// Prévient tous les iPhones (ou ceux d'une carte) : Wallet vient ensuite chercher la nouvelle version.
async function pushTokens(tokens) {
  if (!tokens.length) return 0;
  const c = certs();
  const client = http2.connect('https://api.push.apple.com', { cert: c.signerCert, key: c.signerKey, passphrase: c.signerKeyPassphrase });
  const sendOne = token => new Promise(resolve => {
    const req = client.request({ ':method': 'POST', ':path': `/3/device/${token}`, 'apns-topic': BRAND.passTypeIdentifier, 'content-type': 'application/json' });
    req.on('response', h => resolve(h[':status']));
    req.on('error', () => resolve(0));
    req.end('{}');
  });
  try {
    let ok = 0;
    for (let i = 0; i < tokens.length; i += 100) {      // par paquets de 100
      const st = await Promise.all(tokens.slice(i, i + 100).map(sendOne));
      ok += st.filter(s => s === 200).length;
    }
    return ok;
  } finally { client.close(); }
}

async function pushAll(db) {
  const { data } = await db.from('wallet_registrations').select('push_token');
  return pushTokens([...new Set((data || []).map(r => r.push_token))]);
}

// Prévient les iPhones qui ont la carte : Wallet vient ensuite chercher la nouvelle version.
async function pushUpdate(db, serial) {
  const { data } = await db.from('wallet_registrations').select('push_token').eq('serial', serial);
  return pushTokens((data || []).map(r => r.push_token));
}

module.exports = { admin, buildPass, pushUpdate, pushAll, latestReward, latestMessage, siteBody, BRAND, BASE_URL, SITE_URL };
