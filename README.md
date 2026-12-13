# MyCarStore — site + admin

Site vitrine et espace admin (agenda, rendez-vous, fiches clients, devis/factures PDF, statut ouvert/fermé) pour le garage MyCarStore, à Morvillars.

Stack : Node.js + Express + SQLite (module natif `node:sqlite`, aucune dépendance de base de données à installer). Aucun compte externe requis pour faire tourner l'application elle-même.

## Lancer en local

```bash
npm install
npm run seed      # crée le compte admin (une seule fois)
npm start
```

Le site est sur http://localhost:3000, l'admin sur http://localhost:3000/admin.

## Carnets, liste d’attente et recherche

- Dans **Clients → Véhicules**, ouvrir le carnet pour saisir ou corriger une intervention, puis cocher « Révision effectuée » si nécessaire. L’échéance estimée à douze mois reprend la dernière révision connue. Les factures associées alimentent aussi le carnet. Les relevés kilométriques sont conservés par document à partir de cette version. Un relevé antérieur inconnu reste vide.
- **Partager le carnet** crée un lien de lecture valable trente jours, à copier immédiatement. Toute personne disposant de ce lien voit les mises à jour du véhicule, la plaque, les libellés de facture et les observations du carnet. Ne pas y mettre de notes confidentielles. Le garage peut remplacer ou révoquer le lien. Les coordonnées, les tarifs et les notes internes de la fiche ne figurent pas dans cette vue.
- Dans le formulaire public, **Mon horaire est déjà pris** permet de choisir un créneau occupé. La demande ne réserve aucune place. Le garage peut aussi inscrire un client dans **Liste d’attente**. Une date flexible autorise le même horaire les six jours suivants. Le classement privilégie les créneaux exacts puis les alternatives, par ordre d’inscription. Contacter le client avant de cliquer sur **Réserver après accord**. Le serveur vérifie de nouveau le créneau et crée un rendez-vous confirmé sans message automatique.
- Utiliser **Rechercher** ou **Ctrl K** (**⌘ K** sur Mac) pour retrouver un client, un véhicule, une facture comme `FACT-12` ou un rendez-vous.
- Installer depuis le pied du site public ou depuis **Menu → Installer l’appli** dans l’admin. Le raccourci atelier ouvre `/admin`. L’installation utilise HTTPS ou localhost. Une connexion reste nécessaire pour consulter les données. Le cache de l’application ne conserve que la page de secours.

## Déployer en ligne (Railway)

Le dépôt GitHub est déjà prêt : [github.com/MisterBaNaNaN/mycarstore-app](https://github.com/MisterBaNaNaN/mycarstore-app).

1. Crée un compte sur [railway.app](https://railway.app) — le plus simple est "Login with GitHub" (même compte que celui qui héberge le dépôt).
2. **New Project** → **Deploy from GitHub repo** → sélectionne `mycarstore-app`. Railway détecte `package.json` et lance `npm start` automatiquement.
3. Dans les **Settings** du service → **Variables**, ajoute :
   - `DB_PATH` = `/data/data.sqlite`
   - `NODE_ENV` = `production`
4. Dans **Settings** → **Volumes**, ajoute un volume monté sur `/data` (obligatoire — sans ça, la base serait effacée à chaque redéploiement).
5. Une fois déployé, ouvre l'onglet **Shell** du service (ou une commande "one-off") et lance `npm run seed` pour créer le premier compte admin en ligne — il affichera un identifiant/mot de passe, à noter.
6. Railway donne une URL du type `mycarstore-app.up.railway.app`, utilisable telle quelle. Un nom de domaine personnalisé (ex. mycarstore.fr) peut être attaché plus tard depuis les paramètres du projet, une fois acheté.

## Notifications automatiques au client (e-mail + SMS)

Par défaut, le garage confirme les rendez-vous dans l’agenda sans envoyer d’e-mail ni de SMS. Les rappels automatiques de la veille sont également désactivés.

Pour réactiver ces fonctions séparément, définir les variables souhaitées puis redémarrer le serveur. Chaque option utilise tous les canaux configurés, y compris les SMS payants si Twilio est actif.

- `ENABLE_APPOINTMENT_CONFIRMATIONS=true` active les messages lors du passage au statut confirmé.
- `ENABLE_APPOINTMENT_REMINDERS=true` active les rappels de la veille.

Les annulations, remises en attente, modifications et sondages de satisfaction gardent leur fonctionnement habituel.

### E-mail (Resend)

1. Crée un compte sur [resend.com](https://resend.com) (gratuit jusqu'à 3000 e-mails/mois).
2. Dans **Domains**, ajoute `mycarstore.fr` et suis les instructions pour ajouter les enregistrements DNS (SPF/DKIM) chez ton hébergeur de domaine — Resend vérifie automatiquement une fois les enregistrements propagés (quelques minutes à quelques heures).
   - Sans domaine vérifié, Resend n'autorise l'envoi qu'à l'adresse e-mail de ton propre compte — utile pour tester, pas pour de vrais clients.
3. Dans **API Keys**, crée une clé.
4. Sur Railway (Variables du service) :
   - `RESEND_API_KEY` = la clé créée
   - `FROM_EMAIL` = `MyCarStore <contact@mycarstore.fr>` (une fois le domaine vérifié — sinon garde la valeur par défaut de test)

### SMS (Twilio)

1. Crée un compte sur [twilio.com](https://www.twilio.com) (carte bancaire requise, un crédit d'essai est offert).
2. Achète un numéro Twilio pouvant envoyer des SMS internationaux (un numéro français ou américain fonctionne pour envoyer vers la France).
3. Note ton **Account SID** et ton **Auth Token** (page d'accueil de la console Twilio).
4. Sur Railway (Variables du service) :
   - `TWILIO_ACCOUNT_SID`
   - `TWILIO_AUTH_TOKEN`
   - `TWILIO_FROM_NUMBER` = le numéro Twilio, format international (ex. `+33755501234`)

⚠️ Avec un numéro Twilio standard, le client verra un numéro inconnu comme expéditeur, pas "MyCarStore". Pour un nom d'expéditeur professionnel en France, Twilio propose l'enregistrement d'un **Alphanumeric Sender ID**, une démarche de vérification d'identité pro supplémentaire (voir leur documentation) — pas nécessaire pour que ça fonctionne, mais plus crédible pour les clients.

### Recevoir les réponses au sondage de satisfaction (NPS)

Dès qu'une facture passe en "payée", un SMS demande au client de noter son expérience de 1 à 5. Pour que sa réponse remonte dans sa fiche client, Twilio doit être configuré pour transmettre les SMS reçus à l'application :

1. Dans la console Twilio, ouvre le numéro configuré dans `TWILIO_FROM_NUMBER`.
2. Dans la section **Messaging** → **A message comes in**, choisis "Webhook" et renseigne : `https://<ton-domaine-railway>/api/twilio/inbound-sms` (méthode HTTP POST).
3. Enregistre. Les réponses des clients apparaîtront automatiquement dans l'onglet "Journal des communications" de leur fiche client.

Utilise un numéro capable de recevoir les réponses et l’URL HTTPS exacte, sans paramètres ni barre oblique finale. La vérification utilise `RAILWAY_PUBLIC_DOMAIN` par défaut. Pour un autre domaine, définis `TWILIO_WEBHOOK_DOMAIN` avec le nom d’hôte seul. La réception reste désactivée (HTTP 503) si le domaine ou l’une des trois variables Twilio manque. Le serveur vérifie la [signature Twilio](https://www.twilio.com/docs/usage/webhooks/webhooks-security), le compte et le numéro destinataire avant tout enregistrement. Chaque identifiant de message est enregistré une seule fois.

Les anciennes réponses restent conservées. Leur origine ne peut pas être vérifiée rétrospectivement. Leur nombre apparaît dans Rapports lorsqu’il est non nul. Pour tester la réception localement sans envoyer de SMS, lance `npm test`.

## Avis Google intégrés au site

En plus des avis laissés directement sur le site (modérés depuis l'onglet "Avis" de l'admin), le site peut afficher automatiquement la note et quelques avis récents de la fiche Google Business de l'atelier. Tant que ce n'est pas configuré, ce bloc reste simplement invisible sur le site — rien ne casse.

1. Crée une clé API sur [console.cloud.google.com](https://console.cloud.google.com) : nouveau projet → **APIs & Services** → active **"Places API"** → **Credentials** → crée une clé API.
   - Un compte de facturation Google Cloud doit être rattaché au projet, mais l'usage d'un petit site (une requête mise en cache 1h) reste largement dans le crédit gratuit mensuel de Google.
2. Trouve l'identifiant **Place ID** de l'atelier avec l'outil officiel [Place ID Finder](https://developers.google.com/maps/documentation/places/web-service/place-id) (cherche "MyCarStore Morvillars" sur la carte).
3. Sur Railway (Variables du service) :
   - `GOOGLE_PLACES_API_KEY` = la clé créée
   - `GOOGLE_PLACE_ID` = l'identifiant trouvé à l'étape 2

## Sécurité — à faire avant un vrai lancement public

- Change le mot de passe admin par défaut dès la première connexion (bouton "Mot de passe" dans l'admin).
- Le cookie de session n'est marqué "Secure" qu'en production (`NODE_ENV=production`) — pense à définir cette variable d'environnement sur l'hébergeur, pour qu'il n'accepte le cookie que via HTTPS.
- Pense à sauvegarder régulièrement le fichier `data.sqlite` (c'est toute la base de données).
