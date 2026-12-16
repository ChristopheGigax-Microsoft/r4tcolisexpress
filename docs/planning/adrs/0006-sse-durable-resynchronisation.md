---
id: "0006"
title: "Diffusion SSE durable après commit"
description: "Outbox SQL, projections autorisées et resynchronisation exacte après reconnexion."
status: proposed
proposed_date: "2026-12-15"
deciders:
  - Responsable architecture du Cockpit
  - Responsable exploitation R4T
affected_components: [Outbox SQL, Diffuseur SSE, Projections REST, Client temps réel, Observabilité]
tags: [sse, outbox, observability]
supersedes: null
superseded-by: null
related:
  - path: docs/planning/adrs/0002-mapping-integrite-commandes.md
    relation: influenced-by
  - path: docs/planning/adrs/0003-identites-habilitations-projections.md
    relation: influenced-by
asr_triggers:
  - kind: availability
    evidence: "Demande utilisateur, section 8 : retrouver l'état exact après reconnexion."
    note: "La mémoire du serveur n'est pas le journal de reprise."
  - kind: performance
    evidence: "Demande utilisateur, section 13 : moins de cinq secondes après commit."
    note: "Mesurer jusqu'au rendu navigateur dans l'environnement de démonstration."
success_criteria:
  - metric: "Exactitude après reconnexion"
    target: "État et révision identiques à la projection REST autorisée après toute panne testée."
    measurement_window: "Chaque suite de reprise avec crash et curseur expiré."
    source: "Comparaison navigateur, API et SQL."
  - metric: "Délai commit vers rendu"
    target: "Moins de cinq secondes pour chaque mesure du parcours démontré ; rapporter maximum et dépassements."
    measurement_window: "Chaque répétition instrumentée de la démonstration."
    source: "Chronologie de commit et accusés de rendu du navigateur de test."
---

## Context

Fait vérifié F12 : `HistoriqueColis` décrit états et localisations, pas les
cycles complets des incidents ou des étapes. Ses commentaires ne sont pas
publiables par défaut. La fraîcheur demandée n'a pas encore été mesurée.

> « Publier les mises à jour **après validation transactionnelle**. »
>
> Source C08 : demande utilisateur, section 8.

> « permettre de retrouver l’état exact après reconnexion »
>
> Source C09 : demande utilisateur, section 8.

> « moins de cinq secondes après le commit serveur »
>
> Source D4 : demande utilisateur, section 13 ; définition d'historique dans le [dictionnaire](../../../references/hackathon/r4tHackathonDataBootstrap_v2.6/Dictionnaire.md).

## Decision Drivers

* D1, aucune publication avant commit, C08.
* D2, reprise sans dépendance à la mémoire d'instance, C09.
* D3, autorisations identiques REST et SSE, section 8.
* D4, fraîcheur mesurable sans promesse de production, section 13.

## Considered Options

* A, SSE avec outbox transactionnelle et snapshots REST versionnés.
* B, polling REST borné comme mécanisme principal.

## Decision Outcome

Retenir A comme proposition confirmée pour rédaction. Les axes sont la
durabilité de notification, le transport SSE et la resynchronisation REST ;
SSE seul ne garantit aucune durabilité.

| Driver                 | A, SSE et outbox              | B, polling REST             |
|------------------------|-------------------------------|-----------------------------|
| D1, après commit       | Notification transactionnelle | Lecture des états validés   |
| D2, reprise exacte     | Journal et snapshot           | Snapshot simple             |
| D3, droits             | Politique sur chaque flux     | Politique sur chaque appel  |
| D4, fraîcheur          | À mesurer de bout en bout     | Cadence et charge accrues   |

```mermaid
flowchart LR
    T["Transaction métier et outbox"] --> C["Commit"]
    C --> D["Diffuseur : entrées validées non publiées"]
    D --> S["SSE autorisé"]
    S --> B["Navigateur"]
    B --> R["Snapshot REST versionné"]
    R --> B
```

L'outbox complémentaire est dans la même SQL database et la même transaction
que la commande. Elle ne double pas l'historique métier : elle signale aussi
les incidents, progrès et changements d'ordre que l'historique ne couvre pas.
Le diffuseur ne lit que les écritures validées, conformément à C08.

Livraison au moins une fois ; le client déduplique et ignore les révisions
anciennes. Un identifiant attribué avant commit n'est pas l'ordre des commits.
Ne pas avancer un curseur au maximum observé en ignorant une transaction lente.
Traiter toutes les entrées validées non publiées avec réservation et reprise.
Un diffuseur actif unique peut attribuer une séquence durable après commit
pour le MVP ; crash et rediffusion sont prévus, pas masqués.

Le curseur technique est distinct de `HistoriqueColis.Id`. Sa rétention est
bornée ; un curseur expiré exige un snapshot complet. À la connexion,
établir l'abonnement, tamponner les notifications pendant le snapshot REST,
puis appliquer les révisions nouvelles ou relire la projection. Une révision
de tournée/colis doit couvrir tous les changements affectant cette projection.
Les contrôles périodiques de fraîcheur complètent la reconnexion, C09 satisfaite.

Les flux n'exposent ni ligne SQL brute, ni coordonnées, ni commentaire interne,
ni URL média. Revérifier les habilitations à la diffusion, à la reprise et
à l'expiration ; fermer un flux révoqué. Suivre le transport authentifié de
l'ADR-0003 sans secret en URL persistante.

Les outils SQL externes qui contournent l'outbox ne bénéficient pas de cette
garantie. Il faut contrôler leurs droits ou approuver une détection adaptée
avant de promettre le temps réel pour toutes les écritures.

### Pros and Cons

A réduit les requêtes de suivi et conserve les notifications après crash, mais
ajoute un diffuseur, une purge et des cas de reprise. B est plus simple à
exploiter et resynchronise naturellement ; il peut être préférable avec peu
d'utilisateurs. Il multiplie cependant les lectures pour tenir cinq secondes.
A dépend aussi du proxy, du buffering et du nombre de connexions.

### Confirmation

Injecter crash avant/après commit, doublons, ordre de commit différent des IDs,
curseur expiré, révocation et coupure pendant snapshot. Vérifier l'état final
exact. Instrumenter commit, diffusion et rendu ; la réponse HTTP n'est pas
un substitut à l'heure de commit. Borner l'incertitude d'horloge et rapporter
environnement, échantillons, maximum et dépassements.

Les traces suivent les [fondations HVE/OpenTelemetry](../../../.github/skills/planning/architecture/references/telemetry/foundations.md) :
ressources `service.name`, `service.version`, `deployment.environment`,
spans HTTP/SQL conventionnels, histogrammes de durée en secondes et corrélation
`trace_id`/`span_id`. Ne pas placer les identifiants de colis en dimensions
métriques non bornées ; supprimer photos, coordonnées et jetons des logs.

## Risks and Mitigations

| Risque                       | Probabilité   | Impact   | Mesure                            | Responsable     |
|------------------------------|---------------|----------|-----------------------------------|-----------------|
| Notification perdue au crash | Non évaluée   | Fort     | Outbox durable et reprise         | Architecture    |
| Flux bloqué par proxy        | Non évaluée   | Moyen    | Heartbeat et test d'hébergement   | Architecture    |
| Accumulation de l'outbox     | Non évaluée   | Moyen    | Rétention et suivi de retard      | Exploitation    |

## Rollback / Exit Strategy

Si SSE dysfonctionne, désactiver le flux et afficher actualisation manuelle
ou polling borné annoncé. Conserver l'outbox pour reprise. Ne pas maintenir
une promesse de fraîcheur dans un mode dégradé non mesuré.

## Affected Components

Commandes, outbox, diffuseur, clients REST/SSE, proxy et instrumentation.

## More Information

À valider : cadence, bail, rétention, hébergement et méthode d'horodatage.
Réexaminer avant plusieurs diffuseurs actifs ou de nouveaux écrivains SQL.
