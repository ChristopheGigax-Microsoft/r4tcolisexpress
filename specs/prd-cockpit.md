---
prd_id: PRD-R4T-COCKPIT-001
title: Spécification produit du Cockpit R4T
description: Spécification rétrospective des fonctions développées et de leurs limites observables.
status: draft
version: 0.1.0
owners: ["Équipe produit R4T, validation à obtenir"]
reviewers: ["Référents exploitation et technique, validation à obtenir"]
created_date: 2026-12-16
last_updated: 2026-12-16
ms.date: 2026-12-16
product_goal_ids: [GOAL-001, GOAL-002, GOAL-003]
product_goal_smart_status: deferred
fr_to_ac_coverage_threshold_pct: 100.0
fr_to_goal_coverage_threshold_pct: 100.0
diagram_format: svg
source_brd_id: null
lineage:
  supersedes: []
  superseded_by: []
---

## Résumé exécutif

Le Cockpit relie exploitation, chauffeur et suivi de colis à la base SQL
transactionnelle Microsoft Fabric existante. Il propose la recherche,
la préparation des tournées, leur exécution, les tentatives de livraison,
les preuves privées, une prévision d'arrivée et la consultation des événements
externes. Le frontend expose deux espaces internes : Exploitation et Chauffeur.

Le parcours de référence est : affecter un colis, confirmer son chargement,
démarrer la tournée, traiter les visites, déclarer un retard, actualiser la
prévision, livrer avec preuve et rendre le nouvel état consultable.
La génération de propositions réduit la préparation manuelle sans prétendre
optimiser un itinéraire routier.

Le suivi public REST/SSE existe toujours, mais sa section n'apparaît plus
dans le Cockpit. L'[agent client](agent-client.md) est une solution complémentaire,
décrite par l'équipe, pas un module transactionnel de cette API.
La gestion des réclamations Dataverse et des courriels appartient à cet agent.

Cette version est une spécification rétrospective à relire, non un nouveau
contrat de livraison. Les exigences décrivent l'existant ; leurs critères
constituent une recette reproductible, pas une affirmation de recette complète.

## Contexte, acteurs et résultats

Pendant les pics de livraison, l'exploitation doit savoir quel colis est
affecté à quel arrêt, le chauffeur doit disposer d'actions cohérentes et le
client doit recevoir un état fiable plutôt qu'une précision inventée.

| Acteur            | Besoin principal                            | Frontière                                   |
|-------------------|---------------------------------------------|---------------------------------------------|
| Exploitant        | Rechercher, préparer et suivre les tournées | Accès interne `Operations`                  |
| Chauffeur         | Exécuter uniquement ses tournées autorisées | Jeton interne et habilitation SQL           |
| Lecteur de preuve | Consulter un média de livraison privé       | `Operations` et `ProofReader`               |
| Client            | Consulter un suivi limité                   | API publique par UUID ; agent client séparé |
| Partenaire        | Interagir sous habilitation dédiée          | Non livré dans ce Cockpit                   |

## Objectifs de la version documentée

* GOAL-001 : pour la version arrêtée au 16 décembre 2026, rendre rejouable le
  parcours affectation-livraison et ses refus métier ; mesure par les scénarios
  AC-004 à AC-013. Le replay SQL historique ne vaut pas recette navigateur.
* GOAL-002 : pour cette même version, conserver une source transactionnelle unique
  et ne pas afficher de succès lorsque la base ou les données nécessaires font
  défaut ; mesure par AC-001, AC-003, AC-012 et AC-017 à AC-019.
* GOAL-003 : pour cette même version, proposer une préparation assistée des
  tournées et des aides chauffeur/exploitation sans mutation automatique
  implicite ; mesure par AC-014 à AC-016 et AC-020 à AC-022.

Les gains de temps, volumes de production, disponibilité et adoption n'ont pas
de baseline mesurée. Aucun pourcentage de gain n'est revendiqué.
La date délimite un état documentaire ; elle n'est pas une échéance
d'atteinte des objectifs ni un engagement de livraison.

## Périmètre et décisions

| ID     | Décision documentée                                                             | Base                                                   |
|--------|---------------------------------------------------------------------------------|--------------------------------------------------------|
| DD-001 | Monolithe modulaire React/Express et contrats TypeScript partagés               | Code actuel ; ADR 0001 encore `proposed`               |
| DD-002 | SQL Server compatible Fabric, requêtes paramétrées, pas d'ORM de reconstruction | Code et contrainte initiale                            |
| DD-003 | SSE par snapshots SQL pour le suivi public                                      | Implémentation actuelle, distincte de l'outbox durable |
| DD-004 | Photos dans un coffre privé local, pas dans un conteneur Blob déployé           | Coffre et volume Docker actuels                        |
| DD-005 | Propositions postales et durées théoriques, pas de moteur routier               | Génération automatique existante                       |
| DD-006 | Événements consultés à la demande ; association d'assistance aléatoire          | Choix utilisateur du 16 décembre 2026                  |

Sont hors périmètre : création/suppression de référentiels administratifs,
géolocalisation et trafic, appels téléphoniques automatiques, dispatch réel d'un
garage, optimisation internationale, application automatique des événements
organisateurs, paiement d'indemnités et envoi de courriels par le Cockpit.
L'exécution complète des collectes n'est pas attestée par le scénario historique.

## Exigences fonctionnelles

Les lignes ci-dessous sont issues de la lecture des sources du dépôt.
Cela ne constitue pas une vérification d'exécution de chaque comportement.
Les critères associés décrivent les conditions de recette sans imposer leur
mécanisme interne.

| ID     | Acteur et exigence observable                                                                                          | Objectif   | Critère   |
|--------|------------------------------------------------------------------------------------------------------------------------|------------|-----------|
| FR-001 | L'employé s'authentifie avant tout accès interne ; un accès non autorisé est refusé côté serveur                       | GOAL-002   | AC-001    |
| FR-002 | L'exploitant recherche un colis par UUID exact ou un expéditeur par identifiant/nom et ouvre sa fiche                  | GOAL-001   | AC-002    |
| FR-003 | La fiche affiche état, localisation et historique sans masquer les colis atypiques ou sans localisation                | GOAL-002   | AC-003    |
| FR-004 | L'exploitant réserve un couple chauffeur actif/véhicule sur un créneau et ajoute des étapes ordonnées                  | GOAL-001   | AC-004    |
| FR-005 | L'exploitant affecte un colis à une livraison et éventuellement une collecte, sans perdre les affectations antérieures | GOAL-001   | AC-005    |
| FR-006 | L'exploitant réordonne les visites non commencées sans invalider les visites déjà traitées                             | GOAL-001   | AC-006    |
| FR-007 | Le chauffeur confirme le chargement ; une tournée ne démarre pas avec un chargement requis manquant                    | GOAL-001   | AC-007    |
| FR-008 | Le chauffeur déclare l'arrivée au prochain arrêt et le clôture après traitement des colis attendus                     | GOAL-001   | AC-008    |
| FR-009 | Le chauffeur enregistre une tentative avec une issue distincte du simple état du colis                                 | GOAL-001   | AC-009    |
| FR-010 | Une livraison avec preuve lie la tentative, le média privé et l'état livré sans doublon au rejeu                       | GOAL-001   | AC-010    |
| FR-011 | Un échec de présentation ouvre un besoin de replanification sans nouvelle tournée créée implicitement                  | GOAL-001   | AC-011    |
| FR-012 | Un retard déclaré modifie la prévision ; une ETA indisponible ne devient pas une valeur zéro                           | GOAL-002   | AC-012    |
| FR-013 | Le retour au dépôt permet le déchargement explicite d'un colis non livré et sa remise en transit                       | GOAL-001   | AC-013    |
| FR-014 | L'exploitant calcule des propositions sans écrire, puis décide explicitement de les créer                              | GOAL-003   | AC-014    |
| FR-015 | Le calcul respecte capacités et ressources ; il expose exclusions et troncature                                        | GOAL-003   | AC-015    |
| FR-016 | Le chauffeur écoute les visites restantes à sa demande avec une voix française locale                                  | GOAL-003   | AC-016    |
| FR-017 | Le client consulte par UUID une projection publique limitée et ses mises à jour                                        | GOAL-002   | AC-017    |
| FR-018 | L'exploitant modifie une fiche de référentiel existante en détectant les modifications concurrentes                    | GOAL-002   | AC-018    |
| FR-019 | L'exploitant consulte les colis déclarés perdus ou sans jalon récent sans en changer automatiquement l'état            | GOAL-002   | AC-019    |
| FR-020 | L'exploitant consulte explicitement les événements organisateurs et distingue absence de résultat et indisponibilité   | GOAL-003   | AC-020    |
| FR-021 | Chaque événement ouvre trois options d'assistance et affiche les contacts disponibles                                  | GOAL-003   | AC-021    |
| FR-022 | Une commande au résultat incertain peut être renvoyée à l'identique sans duplication métier                            | GOAL-003   | AC-022    |

## Parcours et règles métier

### Préparer et exécuter une tournée

1. Choisir un dépôt, un créneau, un chauffeur actif et un véhicule compatible.
2. Créer manuellement la tournée/les étapes ou vérifier une proposition automatique.
3. Affecter les colis aux arrêts. Plusieurs colis peuvent partager une visite.
4. Confirmer le chargement dans le véhicule réservé.
5. Démarrer ; le serveur contrôle les conditions métier avant de confirmer.
6. Déclarer l'arrivée, les tentatives puis la clôture de la visite.
7. En cas de retard, enregistrer une durée et, ensuite, sa résolution.
8. Livrer avec preuve ou enregistrer une issue d'échec.
9. Terminer les visites ; en cas de colis restants à bord, déclarer le retour
   physique et le déchargement au dépôt.

Les échecs de tentative disponibles sont : absence, refus, adresse incorrecte,
accès impossible, colis endommagé et autre. Ils ne constituent pas une preuve de
perte. Une livraison historique sans preuve confirmée reste « Livré déclaré ».

### Génération automatique

Le wizard demande dépôt, créneau Europe/Paris, jusqu'à huit chauffeurs et huit
véhicules, maximum d'arrêts, temps de trajet et de service. Le créneau est
borné à douze heures. Le moteur lit au plus 101 colis et en considère 100 ;
il indique si la sélection est tronquée.

Les candidats sont au dépôt, sans camion ni affectation active ou réservation
encore engagée, à l'état enregistré/en transit. Le moteur regroupe par adresse
exacte, trie par pays/code postal/adresse et distribue les groupes selon
disponibilités, poids, volume, gabarit, nombre d'arrêts et durée avec retour.
Un groupe trop volumineux n'est pas fractionné.

Un véhicule déjà chargé ou sans profil de capacité complet est écarté.
Les profils non vérifiés sont réservés aux véhicules/colis dédiés aux essais.
Le calcul ne géocode pas, ne considère pas le trafic et ne traite pas les
livraisons internationales. Ses contrôles ne prouvent pas l'agencement physique.

La confirmation compare une empreinte après relecture verrouillée. Une
proposition périmée est refusée ; une proposition valide crée tournées,
étapes et affectations ensemble. Une liste vide n'est pas une création réussie.

### Événements et assistance

La consultation charge les 48 dernières heures de l'API organisateur, sans
scrutation automatique. Le contrat comporte nom, date et description, sans
identifiant stable ni lien structuré chauffeur/tournée.

Chaque ouverture associe aléatoirement un chauffeur actif et sélectionne un
autre chauffeur actif distinct. Les noms et téléphones viennent de SQL.
Le téléphone n'est composable dans l'interface que s'il respecte le contrôle
syntaxique ; aucune valeur manquante n'est inventée.

Le garage et son numéro sont des données de présentation, pas un annuaire réel.
Son bouton ne téléphone pas. La distance et la durée sont fabriquées, comprises
respectivement entre 2 et 15 km et entre 5 et 30 minutes. Elles ne prouvent ni
la proximité ni la disponibilité. Les liens chauffeurs ouvrent l'application
téléphonique après clic. Les fiches de test utilisent une plage réservée à la fiction.

L'assistance ne persiste pas d'association à l'événement et ne modifie aucune
tournée. La documentation conserve ces limites même lorsque les libellés de
l'interface sont plus courts.

## Contrat de données et de cohérence

Les onze tables métier restent les références : `Expediteurs`, `Colis`,
`Entrepots`, `Camions`, `Chauffeurs`, `Tournees`, `EtapesTournee`,
`ColisTournees`, `HistoriqueColis`, `TentativesLivraison`, `PreuvesLivraison`.

* Le suivi correspond à `Colis.C01`, UUID, sans numéro séquentiel concurrent.
* Les coordonnées destinataire restent portées par le colis.
* Le chauffeur se déduit de la tournée ; pas de `DriverId` concurrent dans le colis.
* Entrepôt courant et camion courant sont mutuellement exclusifs ; tous deux
  peuvent être absents.
* Les significations des colonnes `Cxx`, notamment `C19`, restent propres à la table.
* Les identifiants `BIGINT` exposés doivent conserver leur précision sous forme de chaînes.

Le schéma `cockpit` complète le modèle avec habilitations, capacités versionnées,
affectations, incidents, dépôts de preuve, commandes et outbox.
Les commandes de tournée enregistrent état, révision, audit et outbox dans une
transaction. Le journal serveur est durable ; le journal frontend de commandes
incertaines ne survit pas à un rechargement complet de la page.
L'outbox n'est pas consommée par un diffuseur : le SSE relit l'état SQL.

## Exigences non fonctionnelles

| ID      | Catégorie        | Critère mesurable de la version                                                              | Preuve ou limite                                                    |
|---------|------------------|----------------------------------------------------------------------------------------------|---------------------------------------------------------------------|
| NFR-001 | Sécurité         | Jeton Entra v2 validé côté API ; 401/403 sans droits suffisants                              | Tests authentification/API ; aucun rôle décidé par le seul frontend |
| NFR-002 | Fiabilité        | Même clé/payload de commande : aucun second effet ; payload différent : refus                | Journal SQL et tests de commandes                                   |
| NFR-003 | Confidentialité  | Projection publique sans téléphone, nom destinataire ni média privé                          | Contrat public et tests de projection                               |
| NFR-004 | Capacité         | Photo JPEG/PNG/WebP ≤ 5 Mio et ≤ 20 millions de pixels, réencodée sans EXIF/GPS              | Tests médias ; conservation/quota global non définis                |
| NFR-005 | Interopérabilité | Données datées en UTC, affichage/saisie Europe/Paris et préservation des grands identifiants | Contrats et tests dates/mapping                                     |
| NFR-006 | Performance      | SSE : relecture environ toutes les 2 s ; plafond par défaut de 6 connexions/processus        | Snapshots ; pas de mesure commit-rendu < 5 s                        |
| NFR-007 | Résilience       | Panne SQL : erreur visible, jamais un jeu mémoire de substitution                            | API et tests d'erreurs                                              |
| NFR-008 | Capacité externe | Événements : 6 lectures/minute/processus, 10 s, 1 Mio, 10 000 objets maximum                 | Adaptateur organisateur                                             |
| NFR-009 | Utilisabilité    | Wizard et assistance fermables au clavier ; arrêt explicite de la voix locale                | Tests frontend ; pas d'attestation WCAG globale                     |
| NFR-010 | Exploitabilité   | Contrôle de vie séparé du contrôle de disponibilité SQL                                      | Routes de santé ; pas de stack OpenTelemetry déployée attestée      |

La disponibilité, la montée en charge horizontale, les sauvegardes/RPO/RTO et
les SLO de production ne sont pas contractualisés dans cette version.

## Contraintes imposées

| ID      | Source imposante                              | Frontière et catégorie                  | Condition non négociable                                                                   |
|---------|-----------------------------------------------|-----------------------------------------|--------------------------------------------------------------------------------------------|
| CON-001 | Demande initiale et règles du hackathon       | Données et exploitation, opérationnelle | Données fictives, aucune action sur la production ni réimport destructif                   |
| CON-002 | Demande initiale, modèle fourni               | Persistance, technique                  | Réutiliser SQL Fabric et le modèle métier ; pas de PostgreSQL ni migration ORM automatique |
| CON-003 | Demande initiale, confidentialité des preuves | Accès, technique                        | Pas d'URL publique permanente pour les photos                                              |
| CON-004 | Demande initiale, séparation analytique       | Architecture, technique                 | Aucun Data Agent nécessaire aux mutations transactionnelles                                |

## Critères d'acceptation

« Étant donné / Quand / Alors » décrit ici la recette de référence. Un critère
documenté n'est pas marqué exécuté par sa seule présence dans ce tableau.

| ID     | Étant donné                                                                                                                                             | Quand                                                                                               | Alors                                                                                                                                                                                                  |
|--------|---------------------------------------------------------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| AC-001 | Une session absente, un rôle requis manquant, un chauffeur non habilité à la tournée visée ou un accès preuve sans les droits Operations et ProofReader | La ressource interne est demandée                                                                   | Le serveur refuse l'accès, sans mutation ni divulgation de média                                                                                                                                       |
| AC-002 | Un UUID connu ou un expéditeur recherché                                                                                                                | L'exploitant lance la recherche                                                                     | Il obtient les fiches correspondantes et une pagination                                                                                                                                                |
| AC-003 | Un colis perdu ou sans localisation                                                                                                                     | Sa fiche est ouverte                                                                                | L'état réel et l'absence de localisation sont visibles                                                                                                                                                 |
| AC-004 | Un chauffeur actif et un véhicule disponibles, puis un créneau qui chevauche leur réservation                                                           | Une tournée avec étapes ordonnées est créée, puis une seconde réservation incompatible est demandée | La première conserve les ressources et l'ordre des étapes ; la seconde est refusée                                                                                                                     |
| AC-005 | Un colis déjà affecté                                                                                                                                   | Une réaffectation autorisée est confirmée                                                           | L'affectation active est cohérente et l'historique conservé                                                                                                                                            |
| AC-006 | Des visites commencées et d'autres non commencées                                                                                                       | Un nouvel ordre est soumis                                                                          | Les visites déjà traitées sont préservées                                                                                                                                                              |
| AC-007 | Au moins un chargement requis manquant                                                                                                                  | Le départ est demandé                                                                               | Il est refusé ; après chargement complet, il peut être confirmé                                                                                                                                        |
| AC-008 | Une tournée démarrée dont la prochaine visite possède des colis à traiter                                                                               | L'arrivée est déclarée, puis la clôture demandée avant et après traitement                          | L'arrivée est enregistrée sur cette visite ; la clôture est refusée avant traitement puis autorisée après                                                                                              |
| AC-009 | Une présentation infructueuse                                                                                                                           | Le chauffeur enregistre « Absent »                                                                  | Une tentative d'échec existe sans état livré                                                                                                                                                           |
| AC-010 | Une photo privée et une livraison autorisée                                                                                                             | La même confirmation est envoyée deux fois                                                          | Une seule livraison et sa preuve liée sont conservées                                                                                                                                                  |
| AC-011 | Une tentative en échec                                                                                                                                  | Le chauffeur la confirme                                                                            | Le besoin de replanifier est conservé sans créer une nouvelle tournée                                                                                                                                  |
| AC-012 | Une tournée active avec prévision disponible et horloge de référence figée                                                                              | Un retard bloquant est déclaré puis la même commande rejouée                                        | La prévision tient compte du retard actif ; le rejeu ne la décale pas une seconde fois ; une donnée nécessaire manquante rend l'ETA indisponible                                                       |
| AC-013 | Un colis non livré revenu au dépôt                                                                                                                      | Son déchargement est confirmé                                                                       | Le colis est en transit au dépôt, plus à bord                                                                                                                                                          |
| AC-014 | Une sélection valide de ressources                                                                                                                      | Le calcul puis la confirmation explicite sont demandés                                              | Le calcul n'écrit rien ; seule la confirmation crée les propositions valides                                                                                                                           |
| AC-015 | Un candidat trop volumineux ou plus de 100 candidats                                                                                                    | Les propositions sont calculées                                                                     | L'exclusion ou la troncature est expliquée, sans capacité inventée                                                                                                                                     |
| AC-016 | Des visites ouvertes et une voix française locale                                                                                                       | Le chauffeur clique sur écouter puis arrêter                                                        | Seules les visites restantes sont lues ; la lecture s'arrête sur demande                                                                                                                               |
| AC-017 | Une livraison committée                                                                                                                                 | Le suivi public est relu ou reconnecté                                                              | La projection reflète l'état SQL sans exposer de coordonnées ni preuve                                                                                                                                 |
| AC-018 | Deux lecteurs d'une même fiche                                                                                                                          | Le second modifie une version périmée                                                               | Sa modification est refusée au lieu d'écraser la première                                                                                                                                              |
| AC-019 | Un seuil d'ancienneté choisi                                                                                                                            | La liste des colis à examiner est demandée                                                          | Les candidats apparaissent sans changement d'état automatique                                                                                                                                          |
| AC-020 | Un service organisateur vide puis indisponible                                                                                                          | Deux consultations sont demandées                                                                   | Liste vide et erreur sont distinguées ; aucune donnée de secours                                                                                                                                       |
| AC-021 | Un événement et deux chauffeurs actifs                                                                                                                  | Le panneau d'assistance s'ouvre                                                                     | Trois options sont visibles ; le garage ne passe pas d'appel ; les chauffeurs sont distincts et leurs contacts issus de SQL ; aucun lien tel invalide ni distance mesurée revendiquée, aucune mutation |
| AC-022 | Une réponse de commande interrompue                                                                                                                     | La même commande est renvoyée                                                                       | Le serveur restitue son résultat ou l'exécute une fois sans duplication                                                                                                                                |

Pour AC-012, les cas de référence de `route-forecast.test.ts` constituent
l'oracle numérique à rejouer ; aucune nouvelle formule de prévision n'est
définie ici. Pour AC-021, la recette avec zéro ou un seul chauffeur actif reste
à documenter côté interface (Q-007) ; l'API renvoie des repères nuls en
l'absence de second chauffeur, pas une proximité inventée.

## Traçabilité vers les sources et tests

La table des exigences fournit les liens FR → GOAL → AC pour les 22 exigences :
couverture documentaire de 22/22 vers un objectif et de 22/22 vers un critère.
Ces pourcentages ne mesurent pas la couverture d'exécution ou de code.

L'inspection porte sur un état de travail local comprenant des fichiers
modifiés et non suivis. Son HEAD de base est
`a06837e38e8488842bd427433fa41540a04d215e`, mais ce commit ne contient pas à
lui seul les fonctionnalités décrites. Les liens sont des chemins de
navigation, pas des permaliens d'une version immuable du code.

| Exigences               | Sources existantes                                                                                                                                                       | Tests repérables                                                                                 |
|-------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------|
| FR-001                  | [Accès UI](../src/frontend/src/main.tsx), [authentification](../src/backend/src/authentication.ts)                                                                       | `authentication.test.ts`, `app.test.ts`                                                          |
| FR-002 à FR-003         | [Lectures SQL](../src/backend/src/repository.ts), [inspection](../src/frontend/src/Inspection.tsx)                                                                       | `repository.test.ts`, `Inspection.test.tsx`                                                      |
| FR-004                  | [Planning](../src/backend/src/tour-planning.ts), [formulaire](../src/frontend/src/TourPlanning.tsx)                                                                      | `tour-planning.test.ts`, `TourPlanning.test.tsx`                                                 |
| FR-005 à FR-013, FR-022 | [Commandes](../src/backend/src/run-commands.ts), [prévision](../src/backend/src/route-forecast.ts), [tableau](../src/frontend/src/RunBoard.tsx)                          | `run-commands.test.ts`, `route-forecast.test.ts`, `RunBoard.test.tsx`                            |
| FR-014 à FR-015         | [Algorithme](../src/backend/src/automatic-planning.ts), [service](../src/backend/src/automatic-planning-service.ts), [wizard](../src/frontend/src/AutomaticPlanning.tsx) | `automatic-planning.test.ts`, `automatic-planning-service.test.ts`, `AutomaticPlanning.test.tsx` |
| FR-016                  | [Lecture vocale](../src/frontend/src/TourSpeech.tsx)                                                                                                                     | `TourSpeech.test.tsx`                                                                            |
| FR-017                  | [Projection](../src/backend/src/repository.ts), [SSE](../src/backend/src/public-stream.ts)                                                                               | `public-stream.test.ts`, `PublicLive.test.tsx`                                                   |
| FR-018                  | [Édition](../src/backend/src/reference-management.ts)                                                                                                                    | `reference-management.test.ts`, `ReferenceManagement.test.tsx`                                   |
| FR-019                  | [Attention colis](../src/backend/src/parcel-attention.ts)                                                                                                                | `parcel-attention.test.ts`, `ParcelAttention.test.tsx`                                           |
| FR-020 à FR-021         | [Événements](../src/backend/src/system-events.ts), [assistance](../src/frontend/src/EventAssistance.tsx)                                                                 | `system-events.test.ts`, `EventAssistance.test.tsx`                                              |

Autres références : [contrats partagés](../src/contracts/src/index.ts),
[migration du parcours](../src/backend/sql/cockpit-parcours.sql),
[guide d'utilisation et vérifications](../docs/cockpit-demarrage.md),
[ADR existants](../docs/planning/adrs/README.md).

## Validation, risques et questions ouvertes

L'historique de travail indique un parcours SQL de 41 commandes vérifié puis
annulé pour préserver le scénario. La proposition huit colis/sept arrêts a
été observée en lecture. Ces éléments ne prouvent ni une tournée automatique
créée de bout en bout ni un déploiement des conteneurs. Le guide de démarrage
contient les commandes de vérification à rejouer.
Cet historique est rapporté depuis le guide et les travaux précédents ;
aucun identifiant de run immuable n'est joint à cette spécification.
La rédaction des specs n'a ni rejoué ces commandes ni réexécuté une recette
complète du produit.

| ID    | Risque ou question                                                                        | Conséquence                                      | Traitement attendu                                                                          |
|-------|-------------------------------------------------------------------------------------------|--------------------------------------------------|---------------------------------------------------------------------------------------------|
| Q-001 | Hébergement de production non établi                                                      | Pas de garantie de disponibilité                 | Choisir environnement et identité technique                                                 |
| Q-002 | Profils véhicules incomplets/non vérifiés                                                 | Propositions impossibles ou non opérationnelles  | Faire valider les capacités réelles                                                         |
| Q-003 | Conservation des photos et quota global absents                                           | Accumulation de médias et rétention indéfinie    | Définir conservation, quota et purge sûre                                                   |
| Q-004 | SSE par snapshots et reprise sans curseur durable                                         | États intermédiaires non garantis                | Ne pas revendiquer un journal livré une fois                                                |
| Q-005 | Association aléatoire événement-chauffeur                                                 | Risque de contacter le mauvais conducteur        | Vérifier le lien avant une utilisation réelle                                               |
| Q-006 | Pas de recette globale de performance/accessibilité                                       | Qualités de production non démontrées            | Mesurer avant tout engagement                                                               |
| Q-007 | Rendu de l'assistance avec zéro ou un seul chauffeur non documenté par une recette dédiée | Options de contact potentiellement indisponibles | Consigner les états visibles et vérifier l'absence de faux contact ou de proximité inventée |

## Approbation et gouvernance

Statut : brouillon rétrospectif. Relecture produit, exploitation et technique
à obtenir ; aucune signature ni date d'approbation n'est enregistrée.
L'évaluation SMART des objectifs reste différée : il n'existe pas de baseline
de service ni d'horizon de production validé.
La [spécification de l'agent](agent-client.md) porte les questions propres au
SLA, à l'identité client et aux réclamations.

## Glossaire

* ETA : estimation d'arrivée, ici indicative et non contractuelle.
* SLA : engagement de service, distinct de l'ETA.
* Visite/arrêt : étape ordonnée pouvant concerner plusieurs colis.
* Outbox : enregistrement transactionnel des changements destiné à une diffusion.
* Preuve : référence liée à une tentative, pas un simple fichier déposé.

## Attribution et avertissement

Structure adaptée de `requirements/templates/prd/prd-full.md`,
Microsoft HVE-Core Team, CC BY 4.0. Les spécifications et les états de preuve
sont propres à R4T ; aucune approbation par Microsoft/HVE n'est revendiquée.

> [!CAUTION]
> **Disclaimer:** This agent is an assistive tool only. It does not provide product management approval, technical feasibility validation, or business sign-off and does not replace product managers, engineering leads, business stakeholders, or other qualified human reviewers. The output consists of suggested requirements, acceptance criteria, and product specifications to support a user's own product planning and decision-making. All Product Requirements Documents, functional requirements, non-functional requirements, and constraint definitions generated by this tool must be independently reviewed and validated by appropriate product and engineering reviewers before adoption. Outputs from this tool do not constitute product approval, requirements sign-off, or engineering commitment.
