---
title: Spécification de l'agent client R4T
description: Capacités déclarées de l'agent Copilot Studio et frontières avec le Cockpit transactionnel.
status: draft
version: 0.1.0
evidence_status: user_declared
ms.date: 2026-12-16
---

## Résumé et niveau de preuve

L'équipe indique avoir développé un agent Microsoft Copilot Studio pour le
suivi des colis par les clients depuis le site public. Il se connecte à WorkIQ
et à un Fabric Data Agent, lui-même relié à une SQL DB. Il lit des fichiers
statiques, peut répondre aux courriels, créer des dossiers de réclamation
dans Dataverse et exécuter une SKILL de calcul de catégorie de délai SLA
et d'indemnité.

Ces capacités sont déclarées par l'utilisateur le 16 décembre 2026.
Aucun export de l'agent, détail des connecteurs, schéma Dataverse, code de la
SKILL ou exécution de cet agent n'a été examiné. Elles ne sont donc pas
présentées comme implémentées dans le backend du Cockpit.

## Objectifs et acteurs

| ID          | Résultat recherché                                                 | Utilisateur           |
|-------------|--------------------------------------------------------------------|-----------------------|
| AG-GOAL-001 | Comprendre l'état du colis et la prochaine action                  | Client du site public |
| AG-GOAL-002 | Obtenir une réponse cohérente avec les règles de service           | Client et support     |
| AG-GOAL-003 | Ouvrir une réclamation traçable et traiter un échange par courriel | Support et client     |

Les objectifs sont qualitatifs : ni taux de résolution, ni délai de réponse,
ni mesure de qualité des calculs n'a été fourni. Aucun gain mesuré n'est déduit.

## Capacités déclarées

| ID     | Capacité décrite par l'équipe                                                       | Résultat attendu                                      | Critère proposé   |
|--------|-------------------------------------------------------------------------------------|-------------------------------------------------------|-------------------|
| AG-001 | Interaction depuis le site public avec Copilot Studio                               | Une réponse conversationnelle de suivi                | AG-AC-001         |
| AG-002 | Connexion au Fabric Data Agent et à sa source SQL                                   | Un état de colis issu des données disponibles         | AG-AC-002         |
| AG-003 | Connexion à WorkIQ                                                                  | Accès au contexte métier autorisé                     | AG-AC-003         |
| AG-004 | Consultation des tarifs, accords de niveau de service et conditions d'indemnisation | Réponses fondées sur ces documents                    | AG-AC-004         |
| AG-005 | Réponse aux courriels                                                               | Un message de réponse produit selon le mode configuré | AG-AC-005         |
| AG-006 | Création de dossiers de réclamation dans Dataverse                                  | Un dossier enregistré                                 | AG-AC-006         |
| AG-007 | SKILL de catégorie de délai SLA et d'indemnité                                      | Une catégorie et un résultat de calcul                | AG-AC-007         |

La liste décrit l'agent annoncé, pas des nouvelles fonctionnalités à
implémenter dans cette tâche documentaire. Les garanties des critères
ci-dessous restent à vérifier sur l'export et dans l'environnement de l'agent.

## Parcours de référence proposé pour la recette

1. Le client contacte l'agent depuis le site public avec sa demande de suivi.
2. L'agent obtient les éléments nécessaires à l'identification du colis selon
   un mécanisme d'accès restant à documenter.
3. Le Fabric Data Agent interroge sa source SQL ; l'agent restitue l'état connu
   et indique une absence de donnée au lieu d'inventer une livraison.
4. Pour une question contractuelle, l'agent consulte les documents pertinents.
5. Pour une évaluation SLA, il fournit à la SKILL les paramètres nécessaires,
   puis explique catégorie et indemnité éventuelle.
6. Pour une réclamation, il collecte les informations nécessaires et crée
   le dossier dans Dataverse.
7. Pour un échange par courriel, il produit la réponse dans le mode configuré.

L'ordre exact, les confirmations demandées et les actions automatiques ne sont
pas établis par la déclaration disponible.

## Connaissances et calcul contractuel

Les trois familles de documents déclarées sont les tarifs, l'accord de niveau
de service et les conditions d'indemnisation. La source publique des deux
dernières est connue :

* [Accord de niveau de service](https://www.r4tcolisexpress.com/documents/accord_niveau_de_service.md)
* [Conditions d'indemnisation](https://www.r4tcolisexpress.com/documents/conditions_indemnisation.md)

Leur présence publique ne prouve pas quelle copie/version est effectivement
chargée dans l'agent. L'emplacement du fichier tarifaire de l'agent n'est pas
fourni. Le stockage de connaissances n'est pas assimilé à SharePoint sans preuve.

La SKILL est déclarée existante, mais son contrat n'est pas fourni.
Le tableau suivant est un contrat de documentation proposé, pas une
description de paramètres effectivement implémentés.

| Partie      | Éléments à vérifier                                                                                         |
|-------------|-------------------------------------------------------------------------------------------------------------|
| Entrées     | Service souscrit, dates et fuseau, profil contractuel, catégorie de colis, exclusions et pièces nécessaires |
| Règles      | Calendrier ouvré, heure de coupure, point de départ du délai, preuve de livraison, plafonds et exclusions   |
| Sorties     | Catégorie de délai, justification, indemnité éventuelle avec devise et motif, version des règles            |
| Erreurs     | Données insuffisantes ou contradictoires signalées ; pas d'indemnité inventée                               |
| Traçabilité | Source documentaire et paramètres du calcul accessibles à la relecture selon les droits                     |

Aucun barème, coefficient, calendrier, seuil ou montant n'est créé dans
ces spécifications. La prévision ETA du Cockpit ne détermine pas automatiquement
un manquement contractuel. Une indemnité calculée n'est pas une indemnité payée.

## Réclamations et courriels

Dataverse porte les dossiers de réclamation, pas une seconde copie faisant
autorité des colis. Leur création est distincte d'un changement d'état logistique.
Les champs effectivement implémentés ne sont pas connus.

Pour la recette, il est proposé de vérifier au minimum l'identifiant du
dossier, la référence du colis, le motif, la description et le statut.
Le rattachement à une personne, les droits de lecture, la déduplication et la
conservation doivent être confirmés avant de devenir des exigences approuvées.

Le mode de réponse aux courriels reste ouvert : brouillon, envoi après validation
ou envoi automatique. La déclaration de capacité ne tranche pas ce point.
Le connecteur exact n'est pas documenté ; le diagramme ne suppose ni Power
Automate ni Microsoft Graph ni que WorkIQ effectue cet envoi.

## Critères proposés, non encore exécutés

| ID        | Étant donné                                             | Quand                                                 | Alors à vérifier                                                    |
|-----------|---------------------------------------------------------|-------------------------------------------------------|---------------------------------------------------------------------|
| AG-AC-001 | Un client sur le site public                            | Il ouvre une conversation                             | Le canal prévu permet d'échanger avec l'agent publié                |
| AG-AC-002 | Un colis autorisé connu de la source                    | Il demande son suivi                                  | L'état correspond à la source ; une donnée absente est signalée     |
| AG-AC-003 | Des ressources non accessibles à l'identité utilisée    | L'agent sollicite WorkIQ                              | Il ne restitue pas de contenu hors droits                           |
| AG-AC-004 | Une question sur un tarif ou un engagement              | L'agent répond                                        | La réponse correspond à la bonne version de la source               |
| AG-AC-005 | Un courriel nécessitant une réponse                     | L'action est exécutée                                 | Le résultat respecte le mode brouillon/envoi préalablement confirmé |
| AG-AC-006 | Une demande recevable et les informations nécessaires   | La création est confirmée selon le parcours configuré | Un dossier Dataverse identifiable est créé                          |
| AG-AC-007 | Des jeux de référence validés, incluant des cas limites | La SKILL calcule le SLA et l'indemnité                | Résultats et justifications correspondent aux valeurs approuvées    |

Chaque capacité AG-001 à AG-007 possède un critère, mais aucun de ces sept
critères n'est revendiqué vérifié dans ce travail.

## Frontières avec le Cockpit

| Domaine                     | Autorité identifiée                      | Limite                                                    |
|-----------------------------|------------------------------------------|-----------------------------------------------------------|
| État logistique et tournées | SQL Fabric transactionnelle du Cockpit   | Les mutations passent par les commandes métier contrôlées |
| Lecture conversationnelle   | Agent et Fabric Data Agent déclarés      | Droits et instance SQL cible à confirmer                  |
| Réclamation                 | Dataverse déclaré                        | Pas de mutation automatique des colis attestée            |
| SLA et indemnité            | SKILL déclarée et documents contractuels | Pas de calcul contractuel dans l'API Cockpit inspectée    |
| Courriels                   | Capacité de l'agent déclarée             | Pas d'envoi de courriel depuis le Cockpit                 |

L'utilisation d'une même instance SQL par le Cockpit et le Fabric Data Agent
est plausible mais non confirmée. L'architecture ne prescrit pas la création
d'une seconde base pour les colis.

## Décisions et preuves restant à obtenir

| ID       | À confirmer                                                         | Preuve attendue                             |
|----------|---------------------------------------------------------------------|---------------------------------------------|
| AG-Q-001 | Canal public, publication et intégration du site                    | Export et configuration du canal            |
| AG-Q-002 | Source SQL exacte, endpoint et fraîcheur du Data Agent              | Configuration de la connexion               |
| AG-Q-003 | Authentification client, protection contre l'accès à un autre colis | Parcours d'identité et tests d'autorisation |
| AG-Q-004 | Identité et ressources exposées via WorkIQ                          | Droits et configuration du connecteur       |
| AG-Q-005 | Copies/versionnement des trois familles de documents                | Inventaire des connaissances                |
| AG-Q-006 | Entrées, règles et résultats de la SKILL                            | Export et jeux de tests validés             |
| AG-Q-007 | Schéma, droits, déduplication et conservation Dataverse             | Export de solution et règles de dossier     |
| AG-Q-008 | Brouillon ou envoi réel, validation et connecteur des courriels     | Configuration et trace d'un essai autorisé  |

Ces points ne remettent pas en cause la déclaration de développement ;
ils bornent le niveau de détail documentable sans inventer la configuration.

## Sources et statut de relecture

Source principale : description directe de l'utilisateur du 16 décembre 2026.
Sources complémentaires : [spécification Cockpit](prd-cockpit.md) et
[architecture high level](architecture/README.md).

Relecture par l'équipe responsable de l'agent à obtenir.
Aucune modification, publication ou connexion à l'agent n'a été réalisée.
