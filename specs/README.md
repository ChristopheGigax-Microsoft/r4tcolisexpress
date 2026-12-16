---
title: Spécifications R4T Colis Express
description: Référentiel fonctionnel et technique du Cockpit et de son écosystème de suivi client.
status: draft
version: 0.1.0
ms.date: 2026-12-16
---

## Périmètre et lecture

Les spécifications décrivent la version présente dans le dépôt au 16 décembre
2026 et l'agent client décrit par l'équipe. Elles reprennent une structure
inspirée du coach HVE : contexte, objectifs, acteurs, exigences identifiées,
critères d'acceptation, traçabilité, contraintes et décisions ouvertes.
Elles ne valent pas approbation produit ni certification de mise en production.

| Document                                           | Usage                                                                   |
|----------------------------------------------------|-------------------------------------------------------------------------|
| [Spécification produit du Cockpit](prd-cockpit.md) | Parcours exploitation et chauffeur, exigences et critères d'acceptation |
| [Agent client Copilot Studio](agent-client.md)     | Suivi public, connaissances, courriels, réclamations et calcul SLA      |
| [Architecture high level](architecture/README.md)  | Frontières, composants, flux et sources du diagramme                    |
| [Diagramme SVG](architecture/r4t-architecture.svg) | Vue vectorielle autonome avec icônes Microsoft officielles              |
| [Diagramme PNG](architecture/r4t-architecture.png) | Image utilisable dans une présentation                                  |

![Architecture high level du Cockpit R4T et de l'agent client Copilot Studio](architecture/r4t-architecture.svg)

## Niveaux de preuve

| Marqueur              | Signification                                                         |
|-----------------------|-----------------------------------------------------------------------|
| Vérifié dans le dépôt | Comportement établi par lecture du code ou de la configuration        |
| Déclaré par l'équipe  | Capacité décrite par l'utilisateur, sans export ni exécution examinés |
| À confirmer           | Détail nécessaire non établi par les sources disponibles              |
| Hors périmètre        | Fonction non présente dans le Cockpit inspecté                        |

La présence d'un test n'est pas la preuve de son succès, ni celle d'un parcours
utilisateur exécuté de bout en bout. Les vérifications historiques sont
distinguées des critères restant à rejouer.

## Conventions de maintenance

* Mettre à jour exigences, critères et sources lors d'une évolution fonctionnelle.
* Conserver la distinction entre ETA indicative et engagement contractuel.
* Ne pas assimiler les réclamations Dataverse aux états logistiques des colis.
* Ne jamais ajouter de clé API, jeton, coordonnées personnelles ou valeur `.env`.
* Ne pas requalifier un ADR `proposed` en décision approuvée par simple documentation.

Les liens pointent sur les chemins actuels `apps`, `packages` et `sql`.
Le déplacement des projets vers `src` reste une proposition distincte, non
exécutée par ce travail documentaire.

## Sources principales

* [Guide de démarrage](../docs/cockpit-demarrage.md)
* [Décisions d'architecture existantes](../docs/planning/adrs/README.md)
* [Frontend actuel](../apps/web/src/main.tsx)
* [Composition locale](../compose.yaml)
* Déclaration directe de l'équipe dans cette conversation pour l'agent client
