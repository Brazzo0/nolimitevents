# Carte de fidélité Favelas (Apple Wallet)

Carte à tampons : chaque commande payée de 100 CHF d'articles ou plus sur favelas.ch = 1 tampon.
10 tampons = code -40 % sur un vêtement (usage unique). Parrainage : au 1er achat ≥ 100 CHF du filleul,
le filleul et le parrain gagnent chacun 1 tampon bonus.

## Pièces

| Fichier | Rôle |
|---|---|
| `supabase/loyalty.sql` | Tables et fonctions (à lancer une fois dans Supabase > SQL Editor) |
| `api/_lib/loyalty.js` | Construction du pass, notifications Apple, vérification des appels du site |
| `api/loyalty-join.js` | Page favelas.ch/carte : crée la carte (prénom + e-mail) |
| `api/loyalty-pass.js` | Téléchargement du `.pkpass` (lien privé `?card=…&t=…`) |
| `api/loyalty-purchase.js` | Appelé par `webhook.php` de favelas.ch à chaque commande payée |
| `api/loyalty-code.js` | Appelé par `checkout.php` de favelas.ch pour vérifier un code -40 % |
| `api/loyalty-broadcast.js` + `public/favelas-messages.html` | Envoi d'un message à tous les porteurs de la carte |
| `api/wallet.js` | Service web Apple Wallet (mises à jour automatiques), route `/api/wallet/*` dans `vercel.json` |
| `api/loyalty-assets/` | Logo, icône et 11 bandeaux (0 à 10 cases cochées) |

## Mise en route

1. **Apple Developer** : créer le Pass Type ID `pass.ch.favelas.loyalty` et son certificat (même équipe `6BWR2R97AU`).
2. **Supabase** : exécuter `supabase/loyalty.sql`.
3. **Variables Vercel** :
   - `LOYALTY_PASS_CERT_B64`, `LOYALTY_PASS_KEY_B64`, `LOYALTY_PASS_KEY_PASSPHRASE` : certificat du pass (PEM en base64, comme pour les billets). `WWDR_CERT_B64` est réutilisé.
   - `LOYALTY_SITE_SECRET` : secret partagé avec favelas.ch (au moins 32 caractères, le même que dans `loyalty-secret.php` sur le FTP de favelas.ch).
   - `LOYALTY_ADMIN_KEY` : clé de la page d'envoi de messages.
   - `LOYALTY_FROM_EMAIL` (facultatif) : expéditeur Resend, par défaut `Favelas <contact@favelas.ch>` (domaine à valider dans Resend).
   - `SUPABASE_SERVICE_ROLE` et `RESEND_API_KEY` existent déjà.
4. **favelas.ch** : `api/webhook.php`, `api/checkout.php`, le panier et la page `/carte/` sont branchés (voir le dossier du site).

## Sécurité

- Les tampons ne sont ajoutés que par le serveur, sur une commande payée signalée par favelas.ch (signature HMAC).
- Une commande ne compte qu'une fois (`loyalty_purchases.order_id`).
- Une adresse déjà inscrite ne récupère pas la carte à l'écran : le lien part par e-mail.
- Apple peut couper les notifications d'une carte trop bavarde : 1 à 2 messages par semaine au maximum.
