export const YENGAPAY_GUIDE_MARKDOWN = `# YengaPay Mobile Money — Guide officiel d'intégration (Burkina Faso, XOF)

## Quand l'utiliser
Pour accepter des paiements Mobile Money au Burkina Faso (Orange Money, Moov Money, Wave, Telecel Money, Coris Money, Sank Money, LigdiCash selon configuration du compte marchand YengaPay). Montants en entiers FCFA (XOF). Ne jamais utiliser Stripe, Paddle ou CinetPay : le fournisseur configuré est YengaPay.

## Règles de sécurité essentielles
1. La clé API (header \`x-api-key\`) et le secret webhook restent UNIQUEMENT côté serveur (variables d'environnement \`YENGAPAY_API_KEY\`, \`YENGAPAY_GROUP_ID\`, \`YENGAPAY_PROJECT_ID\`, \`YENGAPAY_WEBHOOK_SECRET\`). Jamais dans le navigateur ni en \`NEXT_PUBLIC_*\`.
2. Environnement : la clé API détermine sandbox vs production. Envoyer \`apiEnv: "test"\` ou \`"prod"\` par cohérence, mais lire TOUJOURS le champ \`isSandbox\` de la réponse pour savoir si la transaction est un test. Vérifier \`transactionStatus\` (sur la ressource PaymentIntent) et \`paymentStatus\` (dans les webhooks).
3. Ne jamais marquer une commande payée sur simple retour navigateur. Confirmer par webhook HMAC vérifié OU par appel serveur de statut YengaPay.

## 1. Créer une intention de paiement (checkout hébergé)
Serveur uniquement :
\`POST https://api.yengapay.com/api/v1/groups/{groupId}/payment-intent/{projectId}\`
Headers : \`x-api-key: <API_KEY>\`, \`Content-Type: application/json\`

Corps JSON :
\`\`\`json
{
  "paymentAmount": 5000,
  "reference": "CMD-BF-UNIQUE123",
  "apiEnv": "test",
  "articles": [{ "title": "Produit", "description": "Détail", "price": 5000 }]
}
\`\`\`

Réponse 200/201 : \`checkoutPageUrlWithPaymentToken\` (URL vers laquelle rediriger l'acheteur), \`id\` (PaymentIntent ID), \`transactionStatus\` ("PENDING"), \`isSandbox\` (booléen), \`currency\` ("XOF"), \`paymentGrossAmount\`, \`paymentFees\`, \`paymentSources\`. Valider que l'URL commence par \`https://\`.

## 2. Vérifier le statut côté serveur (reconciliation / page retour)
\`GET https://api.yengapay.com/api/v1/groups/{groupId}/payment-intent/project/{projectId}/intent/{intentIdOuReference}\`
Headers : \`x-api-key: <API_KEY>\`
Fonctionne avec l'ID de l'intention OU notre référence. Statut dans \`transactionStatus\` ("PENDING", "DONE", "FAILED", "CANCELLED").

## 3. Webhook entrant (POST JSON, signature HMAC)
URL à configurer dans la console YengaPay (Paramètres du projet → Webhook), car l'URL n'est pas passée à la création de l'intention.

- Header de signature : \`x-webhook-hash\` (ou \`X-Webhook-Hash\`)
- Algorithme : HMAC-SHA256 **hexadécimal** du **corps brut exact (raw body bytes)** avec le secret webhook du projet comme clé.
- Comparaison à temps constant (\`crypto.timingSafeEqual\`). Rejeter (401) toute signature absente ou invalide.
- Header de type d'événement : \`x-yengapay-event\` = \`payment.success\` (encaissement confirmé), \`payout.success\` ou \`payout.failed\` (virements sortants — ignorer pour les commandes !).

Exemple de payload \`payment.success\` :
\`\`\`json
{
  "transId": "YP20241021.1251.58962478",
  "paymentStatus": "DONE",
  "projectId": "70038",
  "paymentIntentId": "cm0qobvl10001s6018w5ppwj8",
  "paymentSource": "MoovMoneyAPI",
  "paymentSourceTransactionID": "MROR210906.1209.F03610",
  "paymentAmount": 195,
  "paymentFees": 5,
  "paymentGrossAmount": 200,
  "reference": "CMD-BF-UNIQUE123",
  "currency": "XOF"
}
\`\`\`
Note frais : \`paymentAmount\` est le montant NET perçu par le marchand, \`paymentGrossAmount\` le montant total de la commande (200 = 195 + 5). Accepter le paiement comme conforme si \`paymentGrossAmount\` OU \`paymentAmount\` correspond au montant attendu de la commande, et vérifier \`currency === "XOF"\`.

Statuts normalisés : \`DONE\` → payé ; \`PENDING\` → en attente ; \`FAILED\` → échoué ; \`CANCELLED\` → annulé. Un paiement déjà \`paid\` ne doit JAMAIS être rétrogradé par un événement ultérieur. Traitement idempotent sur \`reference\` (un webhook dupliqué ne doit pas livrer deux fois ni prolonger deux fois un abonnement). Répondre 2xx rapidement (< 30 s) ; répondre 200 pour une référence inconnue afin d'arrêter les retries.

## 4. Contexte Burkina Faso
- Prix affichés en FCFA (XOF) : \`Intl.NumberFormat('fr-FR').format(montant) + ' FCFA'\`.
- Téléphones clients : numéros nationaux à 8 chiffres (+226 indicatif pays). Toujours demander un numéro joignable pour la livraison.
- Toujours proposer en complément un bouton de commande WhatsApp (\`https://wa.me/226XXXXXXXX?text=...\` avec référence et montant préremplis) et, si le marchand l'active, le paiement à la livraison (COD).
`;
