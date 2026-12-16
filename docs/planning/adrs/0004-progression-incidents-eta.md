---
id: "0004"
title: "Progression des visites et ETA déterministe simulée"
description: "Séparer colis, visite, tentative et incident pour compter les arrêts sans doubler les retards."
status: proposed
proposed_date: "2026-12-15"
deciders:
  - Responsable architecture du Cockpit
  - Responsable exploitation R4T
affected_components: [Étapes de tournée, Incidents, Replanification, Moteur ETA, Portails]
tags: [operations, eta, incidents]
supersedes: null
superseded-by: null
related:
  - path: docs/planning/adrs/0002-mapping-integrite-commandes.md
    relation: influenced-by
asr_triggers:
  - kind: maintainability
    evidence: "Demande utilisateur, sections 6 et 8 : distinctions métier."
    note: "Ne pas surcharger les états SQL des colis."
  - kind: performance
    evidence: "Demande utilisateur, section 12 : six puis quatre arrêts et recalcul."
    note: "Calculer les projections sur une révision cohérente."
success_criteria:
  - metric: "Distinction visite et livraison"
    target: "Une absence clôture la visite autorisée et ouvre une replanification sans statut Livre."
    measurement_window: "Chaque test intégré de tentative échouée."
    source: "Tentatives SQL, progression et projection client."
  - metric: "Exactitude du calcul simulé"
    target: "Six puis quatre arrêts ; un retard de vingt minutes n'est jamais appliqué deux fois."
    measurement_window: "Chaque suite à horloge contrôlée et scénario intégré."
    source: "Tests déterministes avec progression, réordonnancement et résolution."
---

## Context

Fait vérifié F08 : `Tournees` possède des horaires réels mais `EtapesTournee`
n'a qu'une arrivée prévue et un ordre. F09 : plusieurs colis partagent une
étape ; leurs tentatives ne suffisent pas à représenter toute la visite.

> « C27 | DateArriveePrevue »
>
> Source F08 : intitulés du [dictionnaire](../../../references/hackathon/r4tHackathonDataBootstrap_v2.6/Dictionnaire.md), EtapesTournee.

> « Plusieurs colis au même arrêt comptent pour un seul arrêt. »
>
> Source C05 : demande utilisateur, section 8 ; cardinalités du [diagramme](../../../references/hackathon/r4tHackathonDataBootstrap_v2.6/DiagrammeBase.mmd).

> « Éviter de compter deux fois un même retard lors des recalculs. »
>
> Source C06 : demande utilisateur, section 8.

## Decision Drivers

* D1, progression fidèle aux visites distinctes, section 8 et C05.
* D2, résultat de tentative distinct de l'état colis, section 6.
* D3, simulation explicable et sans double retard, section 8 et C06.
* D4, scénario stable sans données GPS, sections 8 et 12.

## Considered Options

* A, progression explicite et ETA déterministe simulée.
* B, routage et géolocalisation réels dès le MVP.

## Decision Outcome

Retenir A comme proposition confirmée pour rédaction. Les axes sont la
progression des visites, le traitement des exceptions et la prévision ;
un fournisseur de routage ne remplace aucun de ces modèles métier.

| Driver                | A, progression et simulation   | B, routage réel                 |
|-----------------------|--------------------------------|---------------------------------|
| D1, visites           | Modèle explicite               | Modèle explicite aussi requis   |
| D2, tentatives        | Distinctes des colis           | Distinction toujours requise    |
| D3, retards           | Déterministes et explicables   | Impact à modéliser également    |
| D4, scénario stable   | Sans GPS                       | Dépendance réseau et données    |

```mermaid
flowchart LR
    A["Arrivée à une étape"] --> P["Traitement des colis"]
    P --> L["Livre avec preuve"]
    P --> E["Tentative échouée"]
    E --> R["Action de replanification"]
    L --> V["Clôture de visite si tous les colis ont une disposition"]
    E --> V
    V --> C["Recalcul arrêts et ETA"]
    I["Incident daté et durée résiduelle"] --> C
```

Compléter `EtapesTournee` avec progression et heures réelles sans dupliquer
celles de tournée. Ajouter incidents structurés avec périmètre, durée,
résolution et prochaine action ; ajouter replanification liée aux tentatives.
Les commentaires existants ne portent pas ces cycles de vie.

Une étape partielle reste à traiter. Une visite peut être clôturée après
échec lorsque tous les colis attendus ont une disposition explicite, mais
les colis non livrés restent à replanifier. Absence, refus et avarie ne
créent ni nouveau statut colis ni retour automatique. Une avarie hors
présentation crée un incident, pas une tentative inventée.

Compter seulement les étapes de livraison distinctes non clôturées avant la
cible, cible exclue. Les collectes ne comptent pas dans cet indicateur mais
contribuent au trajet, au service et au chargement. Sans tournée active,
affectation non ambiguë et position opérationnelle connue, afficher indisponible.
Cette définition satisfait C05.

Le réordonnancement concerne les étapes restantes sous version de tournée.
Respecter l'unicité `(TourneeId, C25)` par permutation transactionnelle ; ne
pas réécrire les visites réalisées. Les réaffectations conservent leur audit.

L'ETA est recalculée depuis une heure de référence et une révision : trajet
restant simulé, service restant, ordre courant et incidents applicables.
Déduire les durées consommées. Un blocage daté contribue par sa durée
résiduelle, jamais par ajout de vingt minutes à une ETA déjà retardée.
À référence identique le calcul est stable ; après écoulement ou résolution,
le même retard n'est pas réintroduit. Les intervalles bloquants recouvrants
utilisent leur union, sauf effets indépendants explicitement justifiés.
C06 est ainsi satisfaite.

Les paramètres sont configurables et versionnés. Afficher « estimation
simulée », heure de référence et fraîcheur ; sans durée requise, renvoyer ETA
indisponible plutôt que zéro. La largeur de fenêtre reste à valider et aucune
confiance chiffrée arbitraire n'est ajoutée.

### Pros and Cons

A permet une démonstration reproductible et expose ses hypothèses, mais ne
prédit pas une circulation réelle. B peut mieux intégrer trafic et réseau,
son principal avantage ; il nécessite cependant GPS, fournisseur, quotas et
contrôle de qualité absents du premier parcours. A devra être réévaluée si
des prévisions opérationnelles réelles deviennent un objectif.

### Confirmation

Tester six étapes avant la cible puis quatre après deux clôtures, un arrêt
multi-colis partiel, une collecte, absence/refus/avarie et changement d'ordre.
Tester le retard à heure fixe, après vingt minutes, après résolution et sur
plusieurs recalculs. Vérifier l'absence de faux `Livre`.

## Risks and Mitigations

| Risque                       | Probabilité   | Impact   | Mesure                              | Responsable     |
|------------------------------|---------------|----------|-------------------------------------|-----------------|
| Données de durée manquantes  | Non évaluée   | Moyen    | ETA indisponible explicite          | Exploitation    |
| Révisions mélangées          | Non évaluée   | Fort     | Snapshot cohérent et versionné      | Architecture    |
| Confusion avec du GPS        | Non évaluée   | Fort     | Marquage simulé et aucun point réel | Exploitation    |

## Rollback / Exit Strategy

Si le moteur est erroné, désactiver la prévision, afficher indisponible et
conserver visites, incidents et références de calcul. Ne pas annuler une
livraison réelle de démonstration pour corriger son ETA.

## Affected Components

Étapes réelles, incidents, replanification, ETA et projections autorisées.
L'UX française est mobile-first, avec chargement, erreur et confirmation serveur.
Navigation externe ne signifie pas optimisation de tournée. Texte et icônes
complètent les couleurs ; clavier, focus et annonces accessibles sont prévus.

## More Information

À valider : clôture de visite, état physique après échec, durées et fenêtre.
Réexaminer avant ajout de GPS ou routage réel.
