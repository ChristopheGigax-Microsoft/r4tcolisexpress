---
id: "0001"
title: "Monolithe modulaire et base SQL transactionnelle unique"
description: "Architecture du MVP Cockpit R4T, sans source de vérité concurrente."
status: proposed
proposed_date: "2026-12-15"
deciders:
  - Responsable architecture du Cockpit
  - Responsable exploitation R4T
affected_components: [Frontend React, API Express, Base SQL transactionnelle, Configuration locale]
tags: [cockpit, architecture, sql]
supersedes: null
superseded-by: null
related:
  - path: docs/planning/adrs/0002-mapping-integrite-commandes.md
    relation: influences
asr_triggers:
  - kind: maintainability
    evidence: "Demande utilisateur, section 4 : architecture simple."
    note: "Limiter les composants à développer et exploiter."
  - kind: availability
    evidence: "Demande utilisateur, section 4 : aucun basculement silencieux."
    note: "Rendre explicite toute panne SQL et tout mode local."
success_criteria:
  - metric: "Respect des frontières de composants"
    target: "Les trois portails utilisent la même API et la même source SQL métier."
    measurement_window: "À la revue de chaque tranche MVP."
    source: "Revue des dépendances et tests intégrés."
  - metric: "Persistance et panne SQL"
    target: "Données conservées après redémarrage ; aucune substitution en mémoire pendant une panne."
    measurement_window: "À chaque répétition du scénario intégré."
    source: "Tests de redémarrage et de panne avec vérification SQL."
---

## Context

Fait vérifié F01 : le README et Terraform décrivent une SQL database Fabric
transactionnelle, mais leur présence ne prouve ni déploiement ni connexion.
Fait vérifié F02 : le guide distingue le chemin transactionnel du chemin analytique.

> « Use the existing SQL database; do not create another one. »
>
> Source F01 : [README, préparation des données](../../../README.md).

> « Un éventuel endpoint analytique peut avoir un délai de réplication et ne permet pas nécessairement les écritures. »
>
> Source F02 : [guide participants](../../../references/hackathon/r4tHackathonDataBootstrap_v2.6/GUIDE_PARTICIPANTS.md).

> « N’introduis pas PostgreSQL ni une seconde source de vérité pour les colis. »
>
> Source C01 : demande utilisateur, section 4.

## Decision Drivers

* D1, simplicité de réalisation et d'exploitation, demande utilisateur section 4.
* D2, transactions cohérentes et persistance, demande utilisateur sections 1 et 6.
* D3, réutilisation SQL et absence de reconstruction ORM, contrainte C01 et section 4.
* D4, panne visible sans simulation implicite, demande utilisateur section 4.

## Considered Options

* A, monolithe modulaire React/Express sur SQL existant.
* B, microservices métier sur le modèle SQL existant.

## Decision Outcome

Hypothèse proposée, confirmée pour rédaction : retenir A. Le frontend utilise
React, TypeScript et Tailwind ; l'API Node.js, Express et TypeScript sépare
commandes métier, droits, mapping SQL, ETA, médias et diffusion.

| Driver                    | A, monolithe modulaire         | B, microservices                 |
|---------------------------|--------------------------------|----------------------------------|
| D1, simplicité            | Un backend à livrer            | Plusieurs cycles et services     |
| D2, transactions          | Transaction SQL directe        | Orchestration plus complexe      |
| D3, modèle et C01         | SQL conservé, sans ORM         | Possible, propriété à clarifier  |
| D4, panne explicite       | Erreur SQL centralisée         | Pannes partielles à coordonner   |

Axes distincts : la topologie est le monolithe ; la persistance est SQL unique ;
le mode local est un profil explicitement choisi, pas un mécanisme de secours.

```mermaid
flowchart LR
    U["Client, chauffeur, exploitation, partenaire"] --> F["React"]
    F --> A["Express : REST et SSE"]
    E["Entra ID"] -. "Jetons à configurer" .-> A
    A --> S[("SQL transactionnel existant")]
    A --> M["Médias privés : fournisseur à choisir"]
    S --> O["Diffuseur outbox"]
    O --> A
    X["API organisateur"] -. "Adaptateur à autoriser" .-> A
    D["Data Agent facultatif"] -. "Lecture analytique seulement" .-> S
```

Le diagramme représente la cible proposée, pas des connexions déployées.
Le Data Agent est facultatif, en lecture seule et hors mutations transactionnelles.
Le pilote SQL Server utilise des paramètres typés et les procédures existantes.
Les extensions sont versionnées explicitement ; C01 et l'interdiction ORM
sont satisfaites, aucune autre base métier n'est introduite.

Docker Compose lance les composants applicatifs locaux. Fabric reste prioritaire.
Si son accès est bloqué, un profil SQL Server local compatible doit être choisi
explicitement, avec données persistantes et mode visible. Le script `0_DB.sql`
spécifique Fabric n'est pas rejoué tel quel sur SQL Server local.

### Pros and Cons

A facilite les transactions et réduit le nombre de déploiements, mais partage
le cycle de livraison et le domaine de panne applicatif. B permet des évolutions
et déploiements indépendants, argument fort si les équipes se séparent ; au MVP,
les frontières et l'orchestration ajoutent un coût sans besoin démontré.
Même avec A, la base demeure une dépendance centrale de disponibilité.

### Confirmation

Valider la connexion réelle et les droits sur la cible choisie, redémarrer
l'application après une commande et vérifier ses effets persistés. En cas de
panne SQL, vérifier l'erreur explicite et l'absence de jeu de remplacement.
Une simulation locale ne vaut jamais validation de Fabric.

## Risks and Mitigations

| Risque                         | Probabilité   | Impact   | Mesure                                 | Responsable               |
|--------------------------------|---------------|----------|----------------------------------------|---------------------------|
| Fabric inaccessible            | Non évaluée   | Fort     | Test réel préalable ; profil explicite | Architecture              |
| Droits runtime trop étendus    | Non évaluée   | Fort     | Compte SQL limité, distinct des admins | Architecture              |
| Couplage du backend            | Non évaluée   | Moyen    | Modules et contrats internes           | Architecture              |

## Rollback / Exit Strategy

Si une tranche échoue, désactiver son point d'entrée et revenir au binaire
compatible précédent sans effacer SQL. Une extraction de microservice nécessite
un nouvel ADR. Ne pas réimporter un BACPAC dans une base remplie pour annuler.

## Affected Components

Frontend, backend, accès SQL, stockage privé et configuration locale.
Aucune ressource cloud ni modification SQL n'est créée par cet ADR.

## More Information

Décisions ouvertes : hébergement, identité technique et connexion Fabric.
Réexaminer avant implémentation et en cas de nouveau besoin de déploiement
indépendant. Statut `proposed` : la confirmation de rédaction n'est pas un
sign-off d'implémentation. Voir le [registre](README.md) pour la gouvernance.
