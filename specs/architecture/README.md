---
title: Architecture high level R4T
description: Vue des composants et flux du Cockpit et de l'agent client, avec provenance et limites de déploiement.
status: draft
ms.date: 2026-12-16
---

## Diagramme de la solution

![Architecture high level R4T : Cockpit interne, données Fabric et agent client Copilot Studio](r4t-architecture.svg)

Formats : [SVG autonome](r4t-architecture.svg) et [PNG](r4t-architecture.png).
La vue représente les composants et leurs relations, pas un déploiement Azure
de production. Les services non Microsoft utilisent des pictogrammes neutres.

## Légende et niveau de preuve

* Trait plein vert : relation vérifiée dans le code ou la configuration du Cockpit.
* Trait violet discontinu : relation décrite par l'équipe pour l'agent client,
  sans export examiné.
* Repère 1 : le Data Agent lit une SQL DB d'après l'équipe ; son rattachement
  à la même instance que le Cockpit reste à confirmer.
* Repère 2 : la capacité de réponse aux courriels est déclarée ; le connecteur
  et le mode brouillon/envoi restent à confirmer.

Les cadres sont des regroupements fonctionnels, pas des VNets, tenants, groupes
de ressources ou environnements Power Platform dont la configuration serait attestée.

## Composants

| Composant                       | Responsabilité                                            | Niveau de preuve                                                        |
|---------------------------------|-----------------------------------------------------------|-------------------------------------------------------------------------|
| Cockpit React/TypeScript        | Espaces exploitation et chauffeur ; voix française locale | Vérifié dans le dépôt                                                   |
| API Express/TypeScript          | REST, commandes contrôlées, diffusion SSE publique        | Vérifié dans le dépôt                                                   |
| Microsoft Entra ID              | Connexion employé et validation des jetons par le serveur | Vérifié dans le dépôt                                                   |
| SQL Database Microsoft Fabric   | Colis, tournées, historique et extensions `cockpit`       | Vérifié dans le dépôt                                                   |
| Coffre privé de médias          | Fichiers photo hors exposition statique, droits par API   | Vérifié dans le dépôt                                                   |
| API événements, Azure Functions | Événements organisateurs des dernières 48 heures          | URL/adaptateur vérifiés ; déploiement du fournisseur non administré ici |
| Site public R4T                 | Canal conversationnel client annoncé                      | Déclaré par l'équipe                                                    |
| Microsoft Copilot Studio        | Orchestration de l'agent client                           | Déclaré par l'équipe                                                    |
| WorkIQ                          | Accès à un contexte Microsoft 365 selon ses droits        | Connexion déclarée ; périmètre à confirmer                              |
| Fabric Data Agent               | Interrogation de sa source SQL pour le suivi              | Déclaré par l'équipe                                                    |
| Documents statiques             | Tarifs, accords de service, indemnisation                 | Familles déclarées ; versions chargées à confirmer                      |
| SKILL SLA/indemnité             | Catégorie du délai et indemnité                           | Déclaré par l'équipe ; contrat non examiné                              |
| Courriels                       | Capacité de réponse de l'agent                            | Déclaré ; connecteur et mode d'envoi à confirmer                        |
| Microsoft Dataverse             | Dossiers de réclamation                                   | Déclaré ; modèle et droits à confirmer                                  |

## Flux essentiels

1. L'employé se connecte à Entra depuis le Cockpit. L'API valide les jetons
   et applique rôles et habilitations avant l'accès métier.
2. Le Cockpit appelle l'API pour rechercher, préparer et exécuter les tournées.
   L'API utilise la SQL Database Fabric comme source transactionnelle.
3. Les commandes enregistrent changements et révisions en SQL. Le SSE public
   relit les snapshots après commit ; il ne consomme pas actuellement l'outbox.
4. Les photos passent par l'API et restent dans le coffre privé. Aucun accès
   direct du navigateur au système de fichiers n'est représenté.
5. L'API consulte les événements à la demande avec une clé détenue côté serveur,
   sans importer leurs descriptions comme des mutations métier.
6. Sur le site public, le client échange avec l'agent Copilot Studio déclaré.
   L'agent dispose des connexions WorkIQ et Fabric Data Agent, consulte ses
   connaissances et utilise sa SKILL.
7. Les actions de l'agent peuvent répondre aux courriels et créer les
   réclamations Dataverse d'après l'équipe. Les détails d'exécution restent
   ceux de la [spécification agent](../agent-client.md).

Il n'y a pas de lien démontré entre le site public et l'API publique du Cockpit :
les endpoints REST/SSE existent, mais leur intégration à ce site n'est pas attestée.
Le Data Agent ne figure pas sur le chemin d'une commande logistique.

## Déploiement actuel et éléments volontairement absents

[Compose](../../compose.yaml) décrit une API Node et un frontal Nginx avec un
volume privé `proof-media`. Les fichiers de construction sont dans
[`infra/docker`](../../infra/docker/). Le développement et la
prévisualisation utilisent Vite.
[Terraform Fabric](../../infra/fabric.tf) décrit capacité, workspace et SQL DB.
La présence de ces fichiers ne prouve pas leur déploiement effectif.

Le diagramme n'ajoute pas App Service, Container Apps, AKS, Key Vault, Blob
Storage, Service Bus, API Management, Power Automate ou Azure OpenAI :
aucun de ces composants n'est établi pour le parcours documenté.
Les photos locales ne sont pas renommées « Azure Storage ».
L'icône Azure Functions désigne uniquement le fournisseur des événements.

## Icônes, sources et reproductibilité

Les icônes Entra, Functions, Fabric, Data Agent, SQL Database, Copilot Studio
et Dataverse sont les fichiers Microsoft officiels, utilisés sans altération
du dessin. Voir [leurs sources et conditions](icons/README.md).
Les autres pictogrammes sont des symboles neutres dessinés pour cette vue ;
aucune identité visuelle Microsoft n'est attribuée à WorkIQ sans source fournie.

Le [générateur](render.mjs) produit le SVG autonome et le PNG depuis ces icônes,
sans accès réseau. Depuis la racine, après `npm --prefix src ci` :

```powershell
node specs\architecture\render.mjs
```

Le PNG utilise `sharp`, déjà dépendance du backend ; aucune dépendance nouvelle
n'est ajoutée à l'application pour ce diagramme.

## Références de conception

* [Spécification Cockpit](../prd-cockpit.md)
* [Spécification de l'agent client](../agent-client.md)
* [Serveur](../../src/backend/src/server.ts)
* [Frontend](../../src/frontend/src/main.tsx)
* [Configuration locale](../../compose.yaml)
* [Architecture proposée initialement](../../docs/planning/adrs/0001-architecture-applicative-sql-unique.md)

Le dernier document est un ADR `proposed`, pas une preuve de tous les éléments
de sa cible initiale. La présente vue utilise le code actuel pour le Cockpit
et la déclaration utilisateur pour l'agent.
