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

## Accès des employés et suivi de l’atelier

Le compte le plus ancien encore présent, identifié par le plus petit numéro, conserve tous les droits. Lui seul gère les comptes dans **Comptes → Permissions**. Les autres comptes existants gardent leurs accès opérationnels, sauf la fusion qui demande une autorisation explicite. À la création, seuls l’agenda et les clients sont cochés. Le serveur vérifie les droits à chaque requête. Une modification se reflète à l’écran à la prochaine actualisation, normalement sous 25 secondes.

- **Agenda** comprend les rendez-vous, le mode atelier, le pointage et la liste d’attente. **Clients** inclut les véhicules et le partage des carnets. Le carnet affiche les libellés des interventions facturées sans les montants.
- **Devis et factures** exige l’accès aux clients. Les rapports et la fusion nécessitent les droits de facturation et d’agenda. Le droit de suppression s’applique aux rubriques attribuées. Supprimer un client ou un véhicule requiert aussi les accès à l’agenda et à la facturation.
- **Clients → Doublons possibles** propose les paires ayant le même téléphone, e-mail ou nom normalisé. La fusion est définitive et requiert une confirmation. Les valeurs différentes sont ajoutées aux notes. Les véhicules restent distincts, même à plaque identique, pour conserver leurs carnets et leurs liens de partage. Si plusieurs fiches correspondent à une demande, vérifiez le rattachement dans la fiche client.
- **Rendez-vous → Présences à vérifier** réunit les créneaux confirmés et terminés. Le garage choisit « Présent » ou « Absent » et peut corriger ce choix. Le pointage est interne, sans message au client. Les absences sont regroupées par fiche ou, à défaut, par téléphone. Un changement de créneau ou de statut efface le pointage.
- **Clients → Kilométrages à vérifier** compare les relevés datés des carnets, documents et rendez-vous confirmés, et le compteur actuel. Les déclarations de RDV exigent une plaque identifiée sans ambiguïté sur la fiche. Une baisse déclenche un avertissement. L’équipe peut saisir un historique ancien et corriger le document ou le véhicule concerné.
- **Fiche client → Nouveau devis** suggère les prestations du prochain rendez-vous, ou du dernier, les travaux reportés, les modèles et les lignes déjà facturées. Choisir le véhicule affine la sélection. Vérifiez les prix unitaires et quantités repris avant de valider. Les suggestions sans tarif exigent un prix. L’assistant fonctionne localement sans service externe.

## Espace client

1. Dans **Clients**, ouvrez une fiche et vérifiez que les coordonnées, le véhicule et les documents appartiennent à cette personne.
2. Cliquez sur **Espace client → Créer une invitation**. Après vérification de son identité, montrez le QR code au client ou copiez son lien personnel. Les deux ouvrent la même invitation, valable 24 h et utilisable une seule fois. Le code est créé dans le navigateur sans prestataire externe. Une fois la fenêtre fermée, il faut remplacer l’invitation pour obtenir un nouveau code.
3. Le client ouvre le lien et crée son mot de passe de 10 caractères minimum. Il conserve son identifiant MCS affiché après activation pour se reconnecter sur **/client**. Il peut consulter ses rendez-vous et sa fidélité, et imprimer ou enregistrer ses devis et factures en PDF. Une facture payée rapporte un point selon le seuil configuré à l’atelier.

Le compte principal peut déléguer la gestion des invitations dans **Comptes → Permissions → Espace client**. Ce droit nécessite l’agenda, les fiches et la facturation. Si un mot de passe est perdu, le garage peut réinitialiser l’accès et remettre une nouvelle invitation. La réinitialisation et la révocation coupent les anciennes sessions. Une fusion désactive les deux comptes clients. Créez une invitation pour la fiche réunie.

Un rendez-vous rattaché uniquement par nom reste masqué si les coordonnées diffèrent. Dans l’onglet **RDV** de la fiche, le garage peut vérifier le rattachement et autoriser l’affichage après contrôle. Les notes internes, communications, pointages et autres dossiers ne sont pas inclus dans l’espace client.

## Personnaliser le site

L’onglet **Site** est accessible aux comptes ayant le droit **Réglages**. Modifiez la semaine type, les prestations, les tarifs, les textes et la galerie. **Aperçu** ouvre une vue statique privée. **Publier** applique toutes les modifications ensemble. Les brouillons restent dans la page jusqu’à sa fermeture. Si quelqu’un a publié entre-temps, la nouvelle version est protégée et il faut recharger la page.

Les horaires déterminent les créneaux proposés, le compteur de disponibilités sur sept jours et l’indication d’ouverture selon l’heure de Paris. Les vacances et fermetures exceptionnelles restent prioritaires. Un changement d’horaires ne déplace aucun rendez-vous existant. Vérifiez l’agenda en cas de réduction des horaires.

Les prestations sont proposées dans le formulaire public et dans l’agenda. Les anciens rendez-vous conservent leurs libellés. Un tarif ou une description fait apparaître la grille de prix sur le site. Les montants sont indépendants des devis et factures. La galerie accepte six photos. Les photos publiées sont converties en WebP et conservées dans la base SQLite avec le contenu du site.

### Programmer une offre

Dans **Site → Bannières**, choisissez **Ajouter une bannière**. Saisissez le titre, les conditions éventuelles et les dates. Choisissez un style et un bouton de destination. **Voir au premier jour** permet de vérifier une offre future sans la rendre publique. Cliquez sur **Publier** une fois les réglages prêts.

Jusqu’à huit bannières peuvent être enregistrées, y compris les offres terminées. Les offres activées sont visibles du premier au dernier jour inclus, à l’heure de Paris. Les offres simultanées apparaissent dans l’ordre choisi. Les visiteurs qui ont déjà la page ouverte reçoivent la mise à jour lors de la prochaine vérification du statut, normalement sous une minute. Pour interrompre une offre, décochez sa case d’activation puis publiez.

## Utiliser l’atelier

- **Tableau de bord → Tâches du jour** est partagé entre les employés. Le garage voit les dossiers du jour à préparer par ordre horaire, les pièces à recevoir et les devis envoyés en attente de réponse. Les coches de préparation et de suivi concernent uniquement la journée à Paris. Elles ne modifient ni la présence ni le statut du devis et ne déclenchent aucun envoi. Un devis sans réponse revient le lendemain.
- **Rendez-vous → Pièces à recevoir** permet de saisir les pièces attendues. Elles restent dans les tâches jusqu’à réception, même si le rendez-vous change de jour. Les rendez-vous annulés et les absences sont exclus. Cochez la pièce dans la tâche ou le rendez-vous. Elle reste visible comme reçue le jour même et dans le rendez-vous ensuite. Décochez-la pour corriger une erreur. Les droits Agenda et Facturation déterminent les rubriques visibles.
- **Clients → Réparations répétées** indique les interventions similaires sur le même véhicule à au moins deux dates distinctes au cours des 180 derniers jours. La comparaison porte sur les libellés du carnet et, avec les droits de facturation, des factures. Elle regroupe les lignes du même jour et ignore les devis, travaux reportés et opérations courantes identifiées. Les formulations très différentes peuvent échapper au rapprochement. Consultez les documents pour vérifier chaque signalement.

- **Créneaux conseillés** privilégie les trous entre deux réservations, puis les créneaux adjacents et les extrémités des plages d’ouverture. Les autres créneaux restent disponibles. Une suggestion ne réserve aucune place.
- **Factures** propose une échéance modifiable à 30 jours de la date d’émission pour une nouvelle facture. Si la date reste vide, seul l’âge est indiqué au garage. Dès le lendemain de l’échéance, le tableau de bord, les rapports et la fiche client indiquent le retard en jours. Le règlement retire l’alerte. L’échéance figure aussi dans le PDF et l’espace client. Aucune relance n’est envoyée par ce suivi.

- **Fiche client** regroupe l’aperçu avec notes et fidélité, les véhicules, les rendez-vous, les devis, les factures et l’historique. Les onglets dépendent des droits de l’employé.
- **Agenda** permet de glisser un rendez-vous en attente ou confirmé vers une date, puis de valider l’horaire. Sur téléphone, faites glisser la poignée. Le bouton **Déplacer** permet aussi de sélectionner un autre mois. Un rendez-vous annulé ou déjà pointé ne peut pas être déplacé par ce raccourci. Le serveur vérifie à nouveau la disponibilité avant d’enregistrer le déplacement. Le statut est conservé et le client ne reçoit aucun message automatique.
- **Actions rapides** est accessible par le bouton **+**. Dans l’administration, les raccourcis utilisent la fiche ouverte lorsque c’est possible. Sur le site public, les actions concernent le garage et l’espace client.

## Facturation et catalogue

- **Devis → Facturer** crée une facture impayée datée du jour, avec une échéance modifiable à 30 jours. Pour un devis envoyé, utilisez **Accepter et facturer** uniquement après accord du client. Une nouvelle demande de conversion retrouve la même facture tant qu’elle existe. Un devis refusé ou entièrement reporté ne peut pas être facturé.
- La facture reprend le véhicule, le kilométrage du devis, les lignes retenues et la remise. Le montant sur le bouton tient compte des lignes écartées. La conversion ne remplace pas un relevé plus récent sur la fiche. Les deux documents restent indépendants après la conversion.
- **Catalogue** centralise les prix unitaires, références et fournisseurs des pièces et prestations. Le droit **Devis et factures** est nécessaire. Le droit de suppression est nécessaire pour retirer une référence. Les documents déjà créés conservent leurs prix. Le fournisseur reste interne.
- Pendant la saisie, **Catalogue et tarifs pratiqués** ajoute une ligne. Les suggestions sous le libellé proposent des tarifs du catalogue et de factures similaires, avant remise. Cliquer sur un tarif modifie seulement le prix de cette ligne.
- Une ligne sans prix, sans libellé ou sans quantité positive bloque la sauvegarde. Une gratuité explicite, un libellé répété ou une quantité inhabituelle demande confirmation. Le contrôle signale une quantité supérieure à 20 ou au moins cinq fois la médiane des 15 dernières quantités comparables si trois relevés existent. **Factures à vérifier** regroupe les alertes sur les factures de la fiche. Le garage choisit les corrections.

## Préparation et documents

**Tâches du jour → Préparer demain** affiche la journée suivante à l’heure de Paris, y compris les demandes en attente. Vérifiez les véhicules, les prestations, le prêt demandé et les pièces notées dans les rendez-vous. La coche de préparation est conservée le lendemain si le dossier reste identique. Pour corriger une réception, ouvrez le rendez-vous concerné.

Dans **Fiche client → Documents**, choisissez une attestation de dépôt, un bon de restitution, un prêt de véhicule ou un ordre de réparation. La saisie reprend les véhicules et conducteurs de la fiche. L’ordre peut reprendre les travaux retenus d’un devis. Relisez le document et complétez les conditions propres au garage, notamment pour le prêt. Après enregistrement, les coordonnées et informations sont conservées dans le document. Utilisez **Imprimer / PDF** pour remettre un exemplaire à signer, ou **Dupliquer** pour préparer un autre document. Ces documents restent dans l’administration.

## Famille et parrainage

Dans **Famille**, le titulaire du compte client et l’atelier peuvent ajouter des profils de conducteurs et les associer à plusieurs véhicules du même dossier. Un profil de conducteur n’ouvre pas d’accès indépendant. Le titulaire garde son identifiant et son mot de passe personnels.

Le parrainage est désactivé au départ. Avec le droit **Réglages**, ouvrez **Tableau de bord → Parrainage → Configurer le parrainage** et choisissez une récompense et le nombre de filleuls nécessaires. Le code personnel apparaît alors dans **Parrainage** sur la fiche et dans l’espace client.

Le filleul ou le garage enregistre le code du parrain avant le premier règlement. Chaque filleul ayant au moins une facture payée compte une seule fois. Le parrain voit les totaux sans la liste des noms. Le garage remet l’avantage puis le marque comme remis sur la fiche du parrain. Cette opération enregistre la récompense et son coût en filleuls sans modifier les factures. Les récompenses déjà remises conservent leur seuil et leur libellé si le programme change.

## Sécurité — à faire avant un vrai lancement public

- Change le mot de passe admin par défaut dès la première connexion (bouton "Mot de passe" dans l'admin).
- Le cookie de session n'est marqué "Secure" qu'en production (`NODE_ENV=production`) — pense à définir cette variable d'environnement sur l'hébergeur, pour qu'il n'accepte le cookie que via HTTPS.
- Pense à sauvegarder régulièrement le fichier `data.sqlite` (c'est toute la base de données).
