---
id: "0003"
title: "Identités et autorisation par ressource"
description: "Séparer suivi public minimal, accès chauffeur et accès partenaire."
status: proposed
proposed_date: "2026-12-15"
deciders:
  - Responsable architecture du Cockpit
  - Responsable exploitation R4T
affected_components: [Identités applicatives, Autorisations REST et SSE, Projections publiques, API partenaire]
tags: [identity, security, privacy]
supersedes: null
superseded-by: null
related:
  - path: docs/planning/adrs/0005-preuves-privees-coherence.md
    relation: influences
asr_triggers:
  - kind: security
    evidence: "Demande utilisateur, sections 7 et 13 : isolation des chauffeurs et partenaires."
    note: "Contrôle serveur par ressource, pas seulement authentification."
  - kind: compliance
    evidence: "Demande utilisateur, section 7 : données personnelles exclues des réponses publiques."
    note: "Liste explicite des champs publiables."
success_criteria:
  - metric: "Accès hors habilitation"
    target: "Tous les cas croisés chauffeur, partenaire, jeton et média sont refusés."
    measurement_window: "Chaque suite REST/SSE/médias."
    source: "Tests négatifs avec plusieurs identités."
  - metric: "Données personnelles publiques"
    target: "Aucun champ sensible dans les snapshots, événements et erreurs publics testés."
    measurement_window: "Chaque évolution du contrat public."
    source: "Tests de projection et inspection des réponses."
---

## Context

Fait vérifié F06 : `Chauffeurs` et `Expediteurs` sont des identités métier,
pas des comptes applicatifs ou des habilitations. F07 : le numéro de suivi
est un UUID unique ; aucune permission n'en découle dans le schéma examiné.

> « Identité et adresse de l’expéditeur »
>
> Source F06 : demande utilisateur section 5 ; [dictionnaire](../../../references/hackathon/r4tHackathonDataBootstrap_v2.6/Dictionnaire.md).

> « Ne pas traiter la possession d’un UUID comme une autorisation universelle. »
>
> Source C04 : demande utilisateur section 7.

> « Le chauffeur se déduit de la tournée concernée »
>
> Source F06 : demande utilisateur section 5 ; [diagramme](../../../references/hackathon/r4tHackathonDataBootstrap_v2.6/DiagrammeBase.mmd).

## Decision Drivers

* D1, Entra ID interne validé côté serveur, section 4.
* D2, isolation chauffeur et partenaire, section 7 et C04.
* D3, minimisation publique et protection des preuves, sections 7 et 10.
* D4, suivi accessible sans rendre tout compte externe obligatoire, section 7.

## Considered Options

* A, Entra interne, habilitations SQL et projection publique distincte.
* B, fédération externe obligatoire pour tout suivi.

## Decision Outcome

Proposition confirmée pour rédaction : retenir A. Axes distincts : identité,
autorisation métier et projection de données. B ne supprime pas le besoin
d'habilitations par ressource.

| Driver               | A, projection et habilitations   | B, fédération obligatoire   |
|----------------------|----------------------------------|-----------------------------|
| D1, identité         | Entra interne                    | Entra et identité externe   |
| D2, isolation        | Contrôle serveur explicite       | À ajouter également         |
| D3, minimisation     | Contrats séparés                 | Toujours nécessaire         |
| D4, accès public     | Préservé et limité               | Friction supplémentaire     |

```mermaid
flowchart LR
    U["Identité Entra ou externe à valider"] --> V["Validation serveur"]
    V --> P["Politique par ressource"]
    T["Jeton limité au colis"] --> P
    P --> D["Détails autorisés"]
    P --> M["Preuve : droit supplémentaire"]
    Q["UUID public"] --> R["Projection minimale uniquement"]
```

Ajouter identités applicatives, rôles, correspondance utilisateur-chauffeur,
partenaires, habilitations et jetons limités. Aucun champ existant ne décrit
ces droits ; ne pas dupliquer les destinataires ni ajouter de chauffeur au colis.

Valider signature, algorithmes admis, émetteur, audience, tenant et expiration
avec une bibliothèque maintenue. Utiliser une identité stable, pas le nom ou
le courriel. Une identité valide n'implique pas l'accès à une tournée.
Revérifier activation, affectation et droit au moment de la commande.

Le partenaire ne peut lire que ses colis explicitement habilités. Le mécanisme
machine/fédéré et le provisionnement restent à choisir. Ne pas déduire le
périmètre du nom d'un expéditeur.

Le suivi public expose seulement état lisible, dernier jalon publiable,
fenêtre ETA calculable, fraîcheur, incident pertinent et prochaine action.
Exclure coordonnées, adresses complètes, chauffeur, autres arrêts, commentaires
internes, photos et références de médias, par liste de champs, pas par masquage
tardif d'une ligne SQL. Les arrêts restants exigent une tournée active et une
position opérationnelle connue.

Les jetons de suivi sont aléatoires, limités au colis, aux permissions et à
une durée ; stocker leur empreinte et permettre la révocation. Le droit de
preuve est supplémentaire. La délivrance de ces jetons reste à valider ;
la démonstration n'envoie aucun message réel. C04 est satisfaite.

REST, SSE, rejeu et médias partagent les mêmes politiques. Pour SSE, utiliser
un transport compatible avec l'authentification choisie : flux `fetch` avec
en-tête, ou session sécurisée si validée. Ne pas présumer qu'`EventSource`
accepte un bearer arbitraire, ni placer un secret en URL persistante.

### Pros and Cons

A conserve le suivi public et permet une révocation fine, mais nécessite
l'administration des habilitations. B facilite une politique d'identité externe
uniforme, argument fort en environnement entièrement fédéré ; il impose
cependant une inscription et ne satisfait pas seul le suivi public demandé.
Les jetons limités de A exigent un canal de délivrance maîtrisé.

### Confirmation

Tester audiences/tenants erronés, expiration, compte désactivé, jeton d'un autre
colis, accès croisés et révocation pendant SSE. Vérifier aussi les caches,
erreurs et médias, pas seulement les réponses REST nominales.

## Risks and Mitigations

| Risque                   | Probabilité   | Impact   | Mesure                                      | Responsable     |
|--------------------------|---------------|----------|---------------------------------------------|-----------------|
| Droit devenu périmé      | Non évaluée   | Fort     | Revérification et fermeture flux            | Architecture    |
| Fuite dans les logs      | Non évaluée   | Fort     | Suppression des jetons et données sensibles | Architecture    |
| Abus de suivi public     | Non évaluée   | Moyen    | Quotas et limitation de connexions          | Exploitation    |

## Rollback / Exit Strategy

Révoquer les habilitations concernées et fermer les accès protégés lors d'un
défaut d'autorisation. Ne jamais compenser une panne d'identité par un rôle
générique ni rendre une preuve publique.

## Affected Components

Identité serveur, droits SQL, projections, API partenaire, SSE et médias.

## More Information

À valider : tenant, applications, rôles, identité externe, durée et délivrance
des jetons. Réexaminer avant exposition externe et après changement de rôle.
