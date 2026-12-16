---
title: Démarrer le Cockpit R4T
description: Lancer le Cockpit sur Fabric et vérifier le transit et le planning sur des données de test dédiées sans toucher au jeu fourni.
---

## Périmètre disponible

Le portail propose les espaces **Exploitation** et **Chauffeur**, la recherche
interne des colis et expéditeurs, et la lecture de l'historique sans perte de
précision des identifiants. Toutes les lectures métier utilisent SQL.
Les résultats ouvrent une fiche colis avec historique ou une fiche expéditeur
avec ses coordonnées et ses colis, sous les mêmes contrôles internes.
Les recherches internes exigent un jeton Entra valide avec le rôle `Operations`.
Elles restent fermées tant que la configuration Entra n'est pas disponible.
Les entrepôts, véhicules, chauffeurs et tournées sont consultables par pages.
Une tournée ouvre ses étapes ordonnées et les nombres de colis affectés à
chaque collecte/livraison. Le total inclut aussi les colis affectés sans étape,
signalés séparément. Ce sont des prévisions, pas une progression réelle.
Les capacités physiques absentes ne sont pas inventées.

Une première commande permet le passage en transit avec un motif explicite,
en conservant la localisation et en contrôlant la concurrence.
La planification permet de réserver un chauffeur actif et un véhicule
sur un créneau, puis d'ajouter des étapes ordonnées.
Les référentiels existants sont modifiables sous contrôle de version.
Les tentatives et preuves liées sont consultables, avec avertissements internes.
Le parcours activable relie affectation, chargement, visites, retard, tentative,
preuve et actualisation des API de suivi. La section client a été retirée du
portail ; les API publiques par UUID et leur flux restent disponibles.
Les créations de référentiels et l'API partenaire ne
sont pas disponibles.
Une ETA ou un nombre d'arrêts indisponible ne signifie pas zéro.
« Livré déclaré » reprend l'état SQL sans affirmer qu'une preuve existe.
Consultez le [bilan et les limites](cockpit-avancement-blocages.md).

## Jouer le parcours de démonstration

Sur le poste préparé, la migration et l'amorçage Fabric ont déjà été appliqués.
Activez `COCKPIT_RUN_ENABLED=true` dans `.env` ou dans le terminal qui lance l'API.
Les variables `COCKPIT_TRAVEL_MINUTES`, `COCKPIT_SERVICE_MINUTES` et
`COCKPIT_WINDOW_MINUTES` valent par défaut 8, 4 et 10. Les temps sont simulés,
ni géolocalisés ni assimilables à un SLA.

1. Sur le [portail local](http://127.0.0.1:5173), connectez-vous dans **Exploitation**
   avec le compte de démonstration autorisé et ouvrez la tournée 7.
2. À partir du tableau ci-dessous, affectez chaque UUID à l'arrêt indiqué.
   Deux colis partagent le premier arrêt. Le petit fourgon est fictif : son profil
   de 80 kg et 0,50 m³ n'est pas celui d'un véhicule réel du jury.
3. Le suivi du dernier UUID reste consultable par
   `GET /api/public/parcels/{UUID}`. Dans **Chauffeur**,
   ouvrez la tournée 7 sous le même compte autorisé, confirmez les chargements,
   puis démarrez. Le suivi indique six arrêts avant la cible.
4. Confirmez l'arrivée au premier arrêt. Pour le premier colis, déposez une photo
   fictive puis confirmez la livraison ; pour le second, enregistrez **Absent**.
   Clôturez la visite, traitez puis clôturez la deuxième. Le suivi passe à quatre.
5. Déclarez un retard de 20 minutes. Relisez la fenêtre par SSE ou après
   reconnexion. Traitez les autres arrêts et confirmez la dernière livraison
   avec une photo et un nom de réceptionnaire fictifs. Clôturez la dernière
   visite pour terminer la tournée. Ouvrez la fiche dans **Exploitation** pour
   consulter la preuve avec `Operations` et `ProofReader`. Le suivi public
   confirme la livraison sans publier le média.

| Arrêt | UUID de suivi                          | Tentative |
|-------|----------------------------------------|-----------|
| 1     | `2A747A07-3AAA-4B5B-8D9A-A5BBD3408632` | Livré     |
| 1     | `F7B617E6-D8CE-496D-87A2-BC114DA5C0E1` | Absent    |
| 2     | `9D172498-4F12-4811-A269-F8AF6DC7949D` | Livré     |
| 3     | `67122AF6-C70F-45B8-A675-99A0984FCFB9` | Livré     |
| 4     | `53DAF984-CF5F-48DF-A048-F1B2CEC1848B` | Livré     |
| 5     | `5C077A61-7A16-4FB4-803C-157B8701BBB1` | Livré     |
| 6     | `775FFA98-D6C8-45F1-8EDB-356B841E09DF` | Livré     |
| 7     | `AD7C606C-23D5-499B-A26B-4DAF492EF5AA` | Livré     |

Ces UUID ne concernent que les fixtures de la base préparée. Une tentative
`Absent` ouvre une replanification. La visite ne se clôture qu'une fois tous
les colis de l'arrêt traités. Après le retour au dépôt et la fin de la tournée,
confirmez sa remise physique via **Déchargement au dépôt**. Le colis redevient
`EnTransit` à l'entrepôt et peut être affecté à une nouvelle tournée.
Pour transférer un colis non chargé, actualisez la liste des tournées puis
indiquez sa tournée d'origine : les deux révisions sont contrôlées.
Le parcours ne réinitialise pas une livraison jouée.
Utilisez le vérificateur transactionnel pour répéter la démonstration technique
sans la consommer.

### Amorçage explicite sur Fabric

N'exécutez ces commandes que sur la base de démonstration autorisée. Donnez
le serveur et la base attendus en toutes lettres, tels que configurés dans
`.env`, ainsi que l'identifiant objet du compte de démonstration déjà habilité.
Sans `--apply` ou `--verify`, aucun accès SQL n'est ouvert.

```powershell
npm --prefix src run build -w @r4t/contracts
npm --prefix src run run:schema -w @r4t/api -- --apply --server $server --database $database
npm --prefix src run run:seed -w @r4t/api -- --apply --server $server --database $database --demo-object-id $objectId
$env:COCKPIT_RUN_ENABLED = 'true'
npm --prefix src run run:verify -w @r4t/api -- --verify --server $server --database $database --demo-object-id $objectId
```

Le vérificateur utilise le vrai moteur SQL et des images générées temporairement.
Il annule la transaction externe et ne valide pas la connexion Entra depuis le
navigateur ni le délai entre un commit et son affichage.

## Fonctions indépendantes livrées jusqu'à P06

### Consulter les événements système

Dans **Exploitation → Événements et incidents du système**, cliquez sur
**Consulter les événements**. Le service organisateur renvoie les événements
des dernières 48 heures ; une liste vide ne garantit pas l'absence d'incident.
Les descriptions sont affichées sans interprétation ni modification des colis.
La consultation exige le rôle `Operations` et s'effectue à la demande, sans
scrutation automatique. Les erreurs restent visibles sans données de secours.

Configurez la clé du service dans `R4T_EVENTS_API_KEY` dans l'environnement
privé de l'API, ou dans le fichier local ignoré `.env`, puis redémarrez l'API.
La clé n'est pas transmise au navigateur. Docker Compose transmet cette variable
au seul service API. Ne placez pas la valeur dans un fichier versionné.

Chaque événement ouvre **Voir les 3 solutions** : garage, chauffeur proposé
et chauffeur de renfort. L'API ne fournissant aucun lien vers les chauffeurs,
le chauffeur concerné est associé aléatoirement à chaque ouverture du panneau.
Un second chauffeur actif distinct est choisi dans SQL, sans garantie de
disponibilité. Les noms et téléphones viennent de `dbo.Chauffeurs`, colonne
`C05` pour le téléphone. Aucun numéro absent ou non composable n'est remplacé.
Les liens `tel:` ouvrent l'application téléphonique après un clic explicite.
Les fiches de test du Cockpit utilisent des numéros français réservés à la
fiction. Ils permettent de vérifier l'ouverture de l'application téléphonique
sans joindre d'abonné réel.

L'option garage affiche un nom et un numéro fictifs non vérifiés ; son bouton
ne passe aucun appel.
La distance et le temps entre chauffeurs sont affichés à titre indicatif,
sans géolocalisation ni calcul routier.
La route `GET /api/operations/system-events/assistance`
exige `Operations`, ne contacte pas l'organisateur et ne modifie aucune donnée.
Une erreur SQL reste visible ; elle n'est pas remplacée par des chauffeurs fictifs.

### Examiner les colis sans jalon récent

Dans **Exploitation**, saisissez une ancienneté entière entre 1 et 8 760 heures
dans **Colis à examiner**, puis lancez la recherche. La liste présente les colis
déjà déclarés `Perdu` ainsi que les colis actifs sans événement ou dont le dernier
événement est antérieur au seuil choisi. Elle indique l'heure de consultation
et ouvre la fiche existante de chaque colis.

`GET /api/operations/attention/parcels?hours=24&page=1&pageSize=25` applique
le même contrôle `Operations`. Le seuil appartient à l'opérateur, ce n'est pas
un délai SLA. Une absence de jalon récent ne déclare pas de perte et n'ouvre
pas de dossier de recherche. Les résultats peuvent changer entre deux pages.

### Éditer un référentiel existant

Dans **Exploitation**, la gestion des référentiels permet de relire une fiche
par type et identifiant, puis de soumettre son remplacement.
`GET /api/operations/management/{type}/{id}` fournit la version et l'ETag.
Les types autorisés sont `senders`, `warehouses`, `trucks` et `drivers`.
`PUT` sur la même route exige `If-Match`, comme la commande de transit.
Une version périmée retourne 412, une précondition absente 428 et une ressource
occupée 409. Aucune suppression ni création n'est exposée.
Un chauffeur d'une tournée planifiée/en cours ne peut pas être désactivé ;
le rattachement d'un camion engagé ne peut pas changer.
Les verrous sont communs au planning. L'empreinte ne détecte pas les
modifications externes revenues exactement à leur contenu d'origine.

### Consulter les tentatives et preuves

La fiche colis charge
`GET /api/operations/parcels/{UUID}/delivery-evidence`.
Elle distingue résultat d'une tentative, état du colis et présence d'une preuve.
Les anomalies sont signalées sans réécriture automatique.
La photo d'une preuve est demandée explicitement au backend authentifié par
`GET /api/operations/media/proofs/{id}`. Elle exige le rôle Entra supplémentaire
`ProofReader`, en plus de `Operations`. Ce rôle a été attribué au seul compte
de démonstration autorisé. Une nouvelle connexion peut être nécessaire pour
que l'attribution figure dans son jeton.
Seules les références opaques locales compatibles sont acceptées ;
une URL historique externe n'est ni téléchargée ni convertie implicitement.
Les coordonnées et preuves ne sont jamais ajoutées au suivi public.

### Préparer une photo privée

Le formulaire photo accepte une capture smartphone ou un fichier JPEG, PNG
ou WebP. Le serveur authentifie l'exploitation et vérifie le colis avant le
transfert, puis contrôle signature, décodage, format, taille de 5 Mio et limite
de 20 millions de pixels. Les images animées sont refusées.
La photo est orientée et réencodée en JPEG sans EXIF/GPS.

`POST /api/operations/media/parcels/{UUID}` reçoit le binaire, pas du JSON.
La réponse confirme uniquement un dépôt et retourne un ticket lié à l'acteur,
au colis et au fichier. L'aperçu utilise
`GET /api/operations/media/drafts/{id}` avec `X-Media-Ticket` dans un en-tête
et un nouveau jeton Entra. Aucun ticket ou jeton ne figure dans l'URL.
L'interface conserve le ticket en mémoire et révoque les URL blob des aperçus.

Les fichiers et la clé locale sont dans `.private\media`, ignoré par Git,
hors du dossier web et jamais exposé en statique.
Les ACL Windows sont à configurer pour les seuls comptes autorisés ;
les permissions POSIX ne les remplacent pas.
Docker Compose prévoit un volume nommé persistant `proof-media` pour ce dossier.
La limite Nginx de 5 Mio s'applique à la seule route de dépôt ; le serveur API
conserve sa propre validation.
Ne partagez pas la clé, ne publiez pas le volume et n'utilisez que des images fictives.

Le ticket expire après quinze minutes, mais le fichier n'est pas supprimé.
Le dépôt historique d'exploitation ne devient pas une preuve SQL.
Dans le parcours chauffeur, le dépôt lié à l'acteur et au colis est consommé
une seule fois avec la tentative, la preuve et l'état `Livre`, dans la même
transaction. Après une réponse SQL incertaine, un fichier peut rester privé
sans preuve ; il n'est pas supprimé tant que le résultat du commit est inconnu.
Il n'y a pas de quota global ni de purge automatique.

### Actualisation publique par snapshots

`GET /api/public/parcels/{UUID}/events` fournit un flux SSE minimal.
Le serveur effectue une nouvelle lecture SQL séquentielle environ toutes les
deux secondes, au maximum six connexions simultanées par processus.
Il ne publie ni données non committées ni détails internes.
Chaque reconnexion relit l'état complet ; `Last-Event-ID` n'est pas un curseur
historique et ne donne aucun droit supplémentaire.

La page signale les interruptions et les données potentiellement périmées.
Les flux se terminent aussi lors de l'arrêt de l'API.
Une panne SQL ferme le flux ; elle ne remplace pas la dernière donnée par un
succès fictif. Il s'agit de snapshots, pas d'un journal durable : des états
intermédiaires peuvent manquer. Le délai commit-rendu n'a pas été mesuré ;
la période de deux secondes n'est pas une garantie de moins de cinq secondes.

## Prérequis

* Node.js 22.12 ou ultérieur et npm
* Azure CLI connecté au tenant autorisé, avec accès SQL à la base Fabric
* Endpoint SQL transactionnel, nom technique de base et port 1433 accessibles

Les droits Azure, les droits Fabric, l'identité technique SQL et l'identité
de l'employé dans l'application sont distincts.
Ne réimportez pas le BACPAC dans la base remplie.

## Configuration et lancement local

Depuis la racine du dépôt, dans PowerShell :

```powershell
Copy-Item .env.example .env
npm --prefix src ci
npm --prefix src run build
```

Si `.env` existe déjà, conservez-le à la racine plutôt que de l'écraser.
Les commandes npm de ce guide utilisent `--prefix src` pour cibler
le workspace depuis la racine.
Renseignez `SQL_SERVER` sans virgule ni port, `SQL_DATABASE` avec le nom
technique et `SQL_PORT=1433`. Le fichier local est ignoré par Git.
`SQL_AUTH_MODE=azure-cli` utilise la session Azure CLI existante, sans mot de
passe stocké dans le dépôt. `default` sélectionne explicitement
`DefaultAzureCredential` pour un environnement provisionné.

Vérifiez les lectures réelles :

```powershell
npm --prefix src run verify:sql
```

La commande vérifie l'inventaire des colis, les sept états, les colis sans
localisation, une recherche exacte, la projection publique, l'historique et
les requêtes d'expéditeur, la lecture versionnée et les catalogues existants.
Elle vérifie également la lecture paginée des colis à examiner.
Elle n'écrit pas en base et n'affiche pas de noms,
coordonnées, UUID de colis ou jetons.
Elle ne teste pas chaque UUID individuellement : les 4 302 lignes sont
parcourues, puis une recherche exacte est testée séparément.

Dans deux terminaux :

```powershell
npm --prefix src run dev:api
```

```powershell
npm --prefix src run dev:web
```

Ouvrez [le Cockpit local](http://127.0.0.1:5173).
L'API écoute par défaut sur la boucle locale, port 3001.
`GET /health/live` indique la vie du processus ; `GET /health/ready`
effectue une lecture SQL et retourne 503 en cas d'échec.
Le serveur ne substitue jamais de données en mémoire.
Les dates sont enregistrées en UTC et affichées dans le fuseau Europe/Paris.

Après compilation, `npm --prefix src start` lance l'API construite.
Pour servir le frontend construit localement, utilisez
`npm --prefix src run preview -w @r4t/web` et ouvrez le port 5173.
Arrêtez d'abord le serveur web de développement : les deux utilisent la même
origine autorisée dans Entra. Un port occupé provoque une erreur explicite,
pas un basculement silencieux vers une redirection non autorisée.
Le proxy Vite de développement et de prévisualisation cible le port API 3001 ;
adaptez `src\frontend\vite.config.ts` si vous changez ce port.

## Connexion des employés

L'API accepte des jetons d'accès Entra v2, pas des jetons d'identité.
Elle vérifie signature RS256, émetteur, tenant, audience, expiration, identifiant
stable, application cliente et scope. Les recherches d'exploitation exigent
aussi le rôle applicatif `Operations`, vérifié à chaque requête dans le jeton
validé. Aucun annuaire SQL additionnel n'est nécessaire pour ce périmètre.

Les inscriptions `R4T Cockpit API` et `R4T Cockpit SPA` ont été créées après
autorisation explicite dans le tenant de démonstration. Le fichier `.env` du
poste préparé contient leurs identifiants non secrets ; il n'est pas publié.
Sur un autre poste, récupérez les identifiants de ces inscriptions existantes,
sans créer de doublons, puis configurez :

* `ENTRA_TENANT_ID`, UUID du tenant unique
* `ENTRA_API_AUDIENCE`, identifiant client de l'API
* `ENTRA_SPA_CLIENT_ID`, identifiant client du frontend
* `ENTRA_REQUIRED_SCOPE`, nom court du scope, par défaut `Cockpit.Access`

Le scope demandé utilise l'URI d'application standard
`api://IDENTIFIANT_CLIENT_API/Cockpit.Access`.
`ENTRA_API_AUDIENCE` contient uniquement l'UUID client de l'API, pas cette URI.
L'inscription SPA doit avoir la redirection correspondant exactement à
l'origine locale utilisée. Les origines autorisées pour cette démonstration
sont `http://127.0.0.1:5173` et `http://localhost:5173`.
Le flux PKCE n'utilise ni secret client ni flux implicite.

L'inscription API exige des jetons v2 et préautorise uniquement cette SPA pour
son scope délégué. Les applications Cockpit n'ont aucune permission Microsoft Graph.
Les droits Graph utilisés par l'opérateur pour les configurer sont distincts.
Le principal de service de l'API exige une attribution explicite ; le rôle
`Operations` a été attribué au seul compte Azure CLI autorisé lors du montage.
Cette attribution ne donne pas les droits SQL à une autre identité technique.

Pour tout autre employé, un administrateur doit attribuer le rôle `Operations`
dans Entra. Depuis le portail, ouvrez **Exploitation**, puis **Se connecter avec
Microsoft Entra**. La connexion s'effectue dans le même onglet et revient à
l'espace choisi. Si la vue intégrée ne termine pas le flux, ouvrez le
[portail local](http://127.0.0.1:5173) dans un navigateur. En cas d'échec,
relevez uniquement le code affiché, sans copier l'URL de retour.
La connexion interactive n'est pas remplacée par la session
Azure CLI, et les vérifications de configuration ne prouvent pas à elles
seules qu'un utilisateur a terminé cette connexion.
Une identité Entra valide sans ce rôle n'accorde aucun accès.
Retirer le rôle ne révoque pas immédiatement un jeton d'accès déjà émis :
la validité des jetons et leur renouvellement restent une limite de cette tranche.
Les comptes métier `Chauffeurs` et `Expediteurs` ne sont pas des comptes de connexion.
Le chauffeur est rattaché par son tenant et son identifiant objet dans SQL.
Ni le nom ni le courriel n'accordent de droit ; l'espace partenaire reste fermé.

## Base transactionnelle existante et extensions

Les onze tables fournies restent les références métier. Sept tables `cockpit`
et trois colonnes nullables, approuvées pour Fabric Hackathon, portent les faits
de visite, habilitations, dépôts, incidents et révisions manquants.
La migration est explicite et ne s'exécute pas au démarrage.

Toute nouvelle table devra faire l'objet d'une justification précise et d'une
validation préalable. Une nouvelle colonne ou un stockage métier parallèle
ne sert pas de contournement.

## Commande conditionnelle de passage en transit

La fiche interne appelle `GET /api/operations/parcels/{UUID}` et reçoit un
champ `version` ainsi qu'un en-tête `ETag`. Cette empreinte SHA-256 couvre la
ligne Colis et son dernier identifiant historique, sans conversion BIGINT en
nombre JavaScript. Ce n'est pas une colonne `rowversion`.

Le formulaire appelle `PUT /api/operations/parcels/{UUID}/transit` avec
`If-Match: "EMPREINTE"` et un corps JSON `{"reason":"Motif explicite"}`.
Le serveur exige le rôle `Operations`, un motif de 5 à 200 caractères et la
version lue. Dans une transaction SQL, il verrouille le colis et son historique,
compare l'empreinte puis appelle `MettreAJourSuiviColis` avec les deux paramètres
de localisation explicitement renseignés, y compris lorsqu'ils valent NULL.

Seuls `Enregistre`, `EnLivraison` et `Perdu` peuvent passer à `EnTransit` par
cette commande. Reprendre un colis déclaré perdu reste une décision explicite
de l'exploitation, pas une conséquence d'une recherche.
Un colis déjà `EnTransit` avec une version courante ne déclenche aucun UPDATE.
La procédure complète le commentaire interne avec le motif, l'acteur Entra
et la référence serveur. Seul le déclencheur crée l'événement d'historique.
Les traces HTTP ne contiennent ni le motif ni l'identité.

Une version périmée retourne 412, une précondition absente 428 et une transition
refusée 409. Après un double clic ou une réponse perdue, relisez la fiche :
ne rejouez pas aveuglément une commande. Aucun effet ne doit être confirmé
dans l'interface avant la réponse serveur.

Les écritures SQL ont été vérifiées sur deux colis fictifs dédiés, après
autorisation explicite. Les essais couvrent les localisations entrepôt, camion
et NULL, une seule nouvelle ligne historique par transition, la conservation
des anciens événements, le conflit sur version périmée, la répétition sans
UPDATE et deux commandes concurrentes issues de pools SQL distincts.
Une sonde vérifie le rollback procédure/déclencheur et une autre le refus SQL
de `EnTransit` vers `Annule`. Ces sondes ne prouvent pas tous les modes
d'échec possibles de la commande HTTP ou d'un commit réseau.

Cette protection conditionnelle ne remplace pas le registre durable des
commandes de tournée. Quand le parcours est activé, un colis sous affectation
active doit avancer via sa tournée et ne peut pas être remis en transit ici.
Elle ne garantit pas la détection d'une réécriture historique externe qui
conserve l'identifiant et rétablit les mêmes valeurs. L'historique existant
n'est pas qualifié d'immuable.

## Vérification SQL sur les deux colis de test

Sans option, cette commande décrit le plan et n'ouvre aucune connexion SQL
ou Graph :

```powershell
npm --prefix src run verify:transit
```

Le mode écriture est réservé à `SQL_AUTH_MODE=azure-cli`, avec Entra configuré.
Il utilise Graph en lecture pour identifier l'opérateur dans l'audit, sans
ajouter de permission Graph aux applications Cockpit.
Après autorisation explicite du périmètre, remplacez les deux valeurs par
celles du `.env` local :

```powershell
$sqlServer = "SERVEUR_SQL_SANS_PORT"
$sqlDatabase = "NOM_TECHNIQUE_DE_LA_BASE"
npm --prefix src run verify:transit -- --apply --server $sqlServer --database $sqlDatabase
```

Le serveur et la base doivent correspondre à la configuration. Un expéditeur
technique et deux colis marqués `FICTIF - Cockpit transit A/B v1` sont créés
par les procédures fournies. Le bootstrap transactionnel les réutilise ;
un homonyme incohérent, un doublon ou une affectation à une tournée provoque
un arrêt explicite. N'exécutez pas plusieurs vérificateurs en parallèle.

Chaque nouvelle exécution conserve les UUID et ajoute ses événements de test.
Les préparations peuvent repasser ces seuls colis de `EnTransit` à
`EnLivraison`, avant la commande testée. Aucun événement antérieur n'est
réécrit ou supprimé. Les sondes annulées peuvent consommer des valeurs
IDENTITY : un rollback n'implique pas l'absence de trous dans les identifiants.
La procédure fournie impose un courriel destinataire ; aucun message n'est
envoyé par le vérificateur.

Les empreintes SHA-256 des expéditeurs, colis et événements hors fixtures
sont comparées avant et après. Une modification concurrente du jeu partagé
fait échouer ce contrôle, sans tentative de restaurer les données d'un tiers.
En cas d'erreur, les étapes déjà committées sur les fixtures restent présentes ;
le message indique l'étape et, si disponible, le numéro d'erreur SQL.
Aucun nettoyage destructif automatique n'est exécuté.

Deux exécutions complètes ont conservé les 4 302 colis et 14 776 événements
d'origine à l'identique, ainsi que les onze tables. Le total observé après
ces essais est de 4 304 colis et 14 792 événements.
Il s'agit d'une validation SQL via l'outil d'administration local, pas d'une
connexion employé de bout en bout, d'une coupure réseau réellement provoquée,
ni du scénario complet six puis quatre arrêts.

## Planifier une tournée et ses étapes

### Générer des propositions

Avec `COCKPIT_RUN_ENABLED=true`, ouvrez **Exploitation → Préparer les tournées →
Générer des tournées**. Choisissez un dépôt, un créneau en heure de Paris,
jusqu'à huit chauffeurs actifs et huit véhicules rattachés au dépôt.
Réglez le maximum d'arrêts et les durées théoriques de trajet et de service.

Le calcul lit au maximum 101 colis éligibles et en examine 100 ; le dépassement
est signalé. Si seules des ressources fictives sont sélectionnées, le calcul
porte sur le jeu fictif de planification automatique. Avec des véhicules réels
sélectionnés, les colis fictifs dédiés sont prioritaires dans la limite de 100
lorsqu'un véhicule fictif est aussi choisi. Les colis doivent être
au dépôt, sans camion ni affectation active ou réservation historique encore
engagée, et dans l'état `Enregistre` ou `EnTransit`.
Le calcul ne modifie aucune donnée.

Les colis d'une même adresse sont regroupés sans fusion approximative des
adresses. L'ordre est postal, sans géocodage, calcul routier ou trafic.
Le moteur répartit ces groupes selon le poids, le volume, le gabarit et le
nombre d'arrêts, puis vérifie la durée théorique avec un trajet de retour.
Un groupe d'adresse trop volumineux reste non affecté : il n'est pas fractionné.
Les livraisons internationales ne sont pas proposées dans cette première version.

Les indisponibilités chauffeur/véhicule sont relues côté serveur. Un véhicule
déjà chargé ou sans profil de capacité complet est écarté ; aucune capacité
n'est inventée. Les profils non vérifiés conservent leurs restrictions aux
véhicules et colis de test dédiés. Cela peut produire zéro tournée dans la
base préparée : les motifs de non-affectation sont affichés, sans faux succès.
Les contrôles dimensionnels ne constituent pas une preuve d'agencement physique.

Le jeu actuel comprend huit colis fictifs à Paris, un chauffeur fictif et un
véhicule P08 dont le profil de capacité est lui aussi fictif. Choisissez
**FICTIF - Cockpit chauffeur auto v1** et **FICTIF - Cockpit fourgon auto P08**,
avec un créneau futur de quatre heures. Le moteur priorise les colis fictifs
dans la limite de 100 lorsque ce véhicule est sélectionné. Deux colis partagent
une adresse : la proposition attendue regroupe les huit colis en sept arrêts.
Le profil est non vérifié et réservé à ces données ; ne l'utilisez pas pour les
opérations réelles.

Pour préparer ce jeu sur une nouvelle copie de la base Hackathon dédiée,
`npm --prefix src run run:seed:auto-planning -w @r4t/api` affiche un mode sans écriture.
L'application exige `--apply`, le serveur et la base attendus, et vérifie la
base dédiée avant d'insérer des enregistrements sous un verrou transactionnel.
Le script n'efface rien et refuse les données homonymes incohérentes.

Vérifiez les propositions, les avertissements et les colis non affectés.
Cochez la confirmation, puis choisissez **Créer les tournées proposées**.
Le serveur relit les données sous le verrou de planning. Une proposition
périmée est refusée ; sinon tournées, étapes, affectations, journal de commandes
et événements sont validés ensemble, ou entièrement annulés en cas d'erreur.
Aucune nouvelle table n'est créée. Les tournées restent planifiées : leur
chargement et leur départ sont toujours confirmés par le chauffeur.

Si le résultat d'une création est incertain, utilisez **Vérifier la même
demande**. Le journal SQL renvoie le résultat initial sans doublon. La demande
est conservée dans la session du portail quand l'overlay est fermé ou que
l'espace change, mais pas après un rechargement complet de la page : dans ce
dernier cas, relisez les tournées avant toute nouvelle génération.

### Écouter sa tournée

Dans **Chauffeur**, ouvrez une tournée puis utilisez **Écouter la tournée**.
La lecture décrit les visites restantes dans leur ordre, leurs adresses et
les nombres de colis. Elle n'énonce ni téléphone, nom de destinataire ni UUID.
Une voix française locale du navigateur est requise ; l'indisponibilité est
indiquée et aucune voix distante n'est utilisée automatiquement.
La lecture peut être arrêtée et s'interrompt au changement de tournée,
de ses données ou d'espace. Aucune lecture ne démarre automatiquement.

### Planification manuelle

Dans **Exploitation**, ouvrez le référentiel **Tournées** après connexion Entra.
Dans **Planifier une tournée vide**, choisissez un chauffeur actif et un
véhicule dans les listes déroulantes. Le véhicule s'affiche avec son
immatriculation. Choisissez la date et l'heure de début et de fin avec les
sélecteurs en heure de Paris. La fin doit être strictement après le début.
Si une heure disparaît ou se répète lors du changement d'heure, choisissez
une autre heure. Le portail convertit le créneau en UTC avant l'envoi ;
le serveur vérifie la disponibilité des deux ressources à l'enregistrement.

`PUT /api/operations/planned-tours` reçoit `driverId`, `truckId`,
`plannedStart` et `plannedEnd`. La réponse confirme un identifiant :
201 pour une création, 200 si le même planning existe déjà.
La clé naturelle est le couple chauffeur-véhicule avec le début et la fin.
Une tournée existante démarrée, ambiguë ou incompatible n'est pas réinitialisée.

Les créneaux sont semi-ouverts : une réservation finissant à 11 h peut
précéder une autre débutant à 11 h. Une tournée démarrée sans fin réelle,
ou dont l'état et les horaires réels sont incohérents, ne libère pas les
ressources à sa seule fin prévue. Une annulation sans départ réel libère
la réservation. Les chevauchements et les chauffeurs inactifs sont refusés.

Ouvrez une tournée encore planifiée pour ajouter une étape.
`PUT /api/operations/tours/{id}/stops/{order}` accepte `type`
(`Collecte`, `Livraison` ou `Entrepot`), `address`, `postalCode`, `city`
et `country`. L'ordre est un entier positif. Un contenu identique au même
ordre retrouve l'étape ; un contenu différent produit 409, sans écrasement.
Une tournée démarrée ou portant une tentative n'accepte plus cet ajout.
L'heure d'arrivée prévue n'est pas calculée par ce formulaire.

Ces commandes exigent `Operations`. Une ressource absente retourne 404 ;
un conflit métier retourne 409. Après un échec ou une réponse incertaine,
le formulaire reste bloqué : actualisez le référentiel ou les étapes et
attendez la lecture SQL réussie avant de ressaisir. Aucun succès n'est annoncé
avant confirmation serveur.

La transaction et le verrou applicatif sérialisent les commandes Cockpit.
Ils ne régissent pas les écritures SQL externes qui ignorent ce protocole.
Cette récupération par clé naturelle ne remplace ni un registre durable des
commandes/réponses, ni un audit structuré de leur auteur, ni une outbox.
Aucune ligne historique n'est réécrite, aucun colis n'est affecté et aucune
capacité physique ou progression réelle n'est validée.

## Vérification SQL du planning dédié

Sans option, le vérificateur décrit le périmètre sans connexion :

```powershell
npm --prefix src run verify:planning
```

Le périmètre autorisé comporte deux chauffeurs fictifs, deux tournées vides
le 15 janvier 2035, de 10 h à 11 h puis de 11 h à 12 h UTC, et deux étapes
sur la première tournée. Aucune nouvelle table n'est créée. Après accord sur
ce périmètre et avec `SQL_AUTH_MODE=azure-cli`, utilisez la cible exacte du
`.env` local :

```powershell
$sqlServer = "SERVEUR_SQL_SANS_PORT"
$sqlDatabase = "NOM_TECHNIQUE_DE_LA_BASE"
npm --prefix src run verify:planning -- --apply --server $sqlServer --database $sqlDatabase
```

Les noms techniques des chauffeurs sont `FICTIF - Cockpit planning A v1`
et `FICTIF - Cockpit planning B v1`, avec des courriels `example.invalid`.
Le bootstrap retrouve ces fixtures et refuse une identité ambiguë, une
réaffectation ou un contenu inattendu. N'utilisez pas ces enregistrements pour
un autre scénario et ne lancez pas plusieurs vérificateurs simultanément.
Aucun Graph, e-mail ou SMS n'est utilisé par cette commande.

Les essais réels vérifient deux commandes concurrentes retrouvant le même
planning et la même étape, les conflits chauffeur/véhicule, les créneaux
adjacents, les fins inconnues ou incohérentes, l'inactivité et les annulations.
Les changements temporaires de ces seules fixtures et les créations de sonde
sont annulés par transaction. Les identifiants peuvent donc contenir des trous.
Le refus d'écrasement et la restauration des fixtures sont contrôlés.

Deux passages réussis ont retrouvé les mêmes chauffeurs et tournées, sans
duplication. Les empreintes des onze tables hors fixtures ont été comparées ;
les colis et historiques sont inchangés. Le second passage couvre aussi les
états et horaires réels incohérents. La concurrence utilise deux pools réels,
sans forcer chaque entrelacement possible. Un essai intermédiaire a échoué
avant le bootstrap ; sa cause n'a pas été déterminée, puis les lectures et
l'essai complet ont réussi. Cet échec n'est pas présenté comme un succès.

En cas d'erreur, le script indique l'étape et, si disponible, le numéro SQL ;
les fixtures déjà validées restent en base, sans suppression automatique.
Cette validation administrative SQL ne prouve pas une connexion employé
interactive ni le scénario complet six puis quatre arrêts.

## Conteneurs

`compose.yaml` construit l'API et le frontend, sans seconde base.
L'API conteneurisée ne réutilise pas les jetons du poste :
une identité de charge autorisée doit être provisionnée séparément dans son
environnement pour `DefaultAzureCredential`.
Sans cette identité, les lectures SQL échouent explicitement.
Compose ne crée pas cette identité et n'est pas encore validé par exécution.

Ne montez pas le répertoire personnel Azure CLI dans un conteneur pour
contourner ce prérequis. Le mode Node local reste la voie déjà vérifiée.
Le port web est limité à la boucle locale et l'API n'est pas publiée sur l'hôte.

## Contrôles et limites

```powershell
npm --prefix src run typecheck
npm --prefix src test
npm --prefix src run build
```

Les tests isolés utilisent des doubles uniquement dans les fichiers de test.
Ils couvrent recherches atypiques, caractères spéciaux, projection publique,
identifiants BIGINT, erreurs SQL et refus d'accès.
Les scripts de test HVE préexistants ne sont pas exécutés par cette commande.

Les erreurs publiques exposent un code et une référence de requête, pas la
requête SQL, les jetons ni les détails du pilote.
Les journaux locaux n'exportent aucune télémétrie vers un service externe.
La limitation de requêtes est locale au processus, adaptée à cette tranche
locale, pas à un déploiement distribué.

Une erreur 401 demande une reconnexion ; 403 indique une habilitation absente ;
503 distingue service indisponible et configuration Entra absente via son code.
Un résultat vide ou une erreur 404 ne doit pas être utilisé pour masquer une
panne Fabric.

Guide préparé avec l'assistance de GitHub Copilot ; les résultats indiqués
correspondent à la tranche implémentée, pas à une validation du MVP complet.
