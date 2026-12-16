---
id: "0002"
title: "Mapping typé et commandes SQL transactionnelles"
description: "Préserver le modèle métier avec idempotence, concurrence et historique non dupliqué."
status: proposed
proposed_date: "2026-12-15"
deciders:
  - Responsable architecture du Cockpit
  - Responsable exploitation R4T
affected_components: [Mapping SQL, Commandes métier, Extensions SQL, Audit]
tags: [sql, integrity, idempotency]
supersedes: null
superseded-by: null
related:
  - path: docs/planning/adrs/0001-architecture-applicative-sql-unique.md
    relation: influenced-by
asr_triggers:
  - kind: maintainability
    evidence: "Demande utilisateur, section 5 : colonnes Cxx conservées."
    note: "Traduction par table, sans duplication des entités."
  - kind: availability
    evidence: "Demande utilisateur, section 6 : reprises idempotentes."
    note: "Les coupures et conflits ne doivent pas perdre ou doubler les actions."
success_criteria:
  - metric: "Fidélité du mapping"
    target: "UUID conservés, C19 distinct par table et BIGINT sans perte."
    measurement_window: "Chaque suite de tests du mapping."
    source: "Tests des contrats SQL et JSON, avec valeurs au-delà de la précision entière JavaScript."
  - metric: "Effets d'une commande rejouée"
    target: "Un seul effet validé ; conflit explicite pour version périmée ou clé réutilisée avec contenu différent."
    measurement_window: "Chaque suite intégrée de reprise et concurrence."
    source: "Tests API avec contrôle de toutes les lignes SQL liées."
---

## Context

Fait vérifié F03 : le dictionnaire et le BACPAC décrivent onze tables, trois
procédures et un déclencheur d'historique. F04 : les clés composites empêchent
une étape étrangère à la tournée et l'unicité colis-tournée existe déjà.
F05 : les paramètres de localisation omis sont écrasés par la procédure.

> « Le numéro de suivi est `Colis.C01`, de type **UUID**. »
>
> Source C02 : demande utilisateur, section 5 ; [dictionnaire](../../../references/hackathon/r4tHackathonDataBootstrap_v2.6/Dictionnaire.md).

> « si `@EntrepotId` et `@CamionId` sont omis, leur valeur est effacée. »
>
> Source F05 : [guide participants](../../../references/hackathon/r4tHackathonDataBootstrap_v2.6/GUIDE_PARTICIPANTS.md).

> « Le déclencheur produit déjà l’historique des changements »
>
> Source C03 : demande utilisateur, section 6 ; confirmé dans le [BACPAC](../../../references/hackathon/r4tHackathonDataBootstrap_v2.6/r4tcolisexpressDB20261214.bacpac), model.xml.

## Decision Drivers

* D1, réutiliser tables, colonnes et procédures, section 5 et C02.
* D2, atomicité et absence de duplication, section 6 et C03.
* D3, conflit explicite et reprise après coupure, sections 6 et 13.
* D4, affectations et corrections traçables sans effacer l'histoire, sections 5 et 6.

## Considered Options

* A, mapping par table et commandes transactionnelles centralisées.
* B, écritures SQL indépendantes dans chaque route HTTP.

## Decision Outcome

Proposition confirmée pour rédaction : retenir A et conserver le schéma.
Pas de table `Recipients`, de `DriverId` dans `Colis`, ni d'enum universelle
`C19`. Le chauffeur vient de la tournée et les destinataires restent dans `Colis`.
Les `BIGINT`, notamment `HistoriqueColis.Id`, deviennent des chaînes décimales
JSON, sans passage par un `number`. C02 est satisfaite.

| Driver                | A, commandes contrôlées            | B, écritures par route         |
|-----------------------|------------------------------------|--------------------------------|
| D1, réutilisation     | Mapping explicite commun           | Possible mais dispersé         |
| D2, atomicité         | Une transaction métier             | Risque de succès partiel       |
| D3, reprise           | Registre idempotent et versions    | Garanties à répéter partout    |
| D4, traçabilité       | Audit et réaffectation contrôlés   | Risque de perte de contexte    |

```mermaid
flowchart LR
    C["Commande autorisée"] --> I["Réserver clé et vérifier empreinte"]
    I --> V["Vérifier version et verrouiller ressources"]
    V --> P["Procédures et écritures liées"]
    P --> H["Historique par déclencheur"]
    P --> O["Audit et outbox"]
    H --> K["Commit unique"]
    O --> K
```

Axes distincts : mapping sans changement des noms existants ; atomicité SQL ;
concurrence ; idempotence ; audit. Ces garanties restent complémentaires.

Réutiliser `CreerExpediteur`, `CreerColis` et `MettreAJourSuiviColis`.
Lire et verrouiller la localisation dans la transaction englobante et passer
explicitement ses paramètres. Les deux localisations simultanées sont interdites ;
les deux absentes restent autorisées. Un rollback interne de procédure annule
la commande englobante, sans succès partiel renvoyé.

La clé idempotente est réservée sous unicité par acteur/opération ; son empreinte
et son résultat sont validés avec les effets. Rejouer après réponse perdue ne
réexécute pas la commande. Revérifier les droits même pour restituer un résultat.
La durée de conservation des clés doit couvrir la fenêtre de reprise approuvée.

Les versions attendues protègent les agrégats modifiés ; les invariants de
créneaux chauffeur/véhicule et affectation active nécessitent aussi des verrous
transactionnels sur les ressources concernées. Une fin inconnue ne vaut pas
un créneau libre. Les écrivains SQL externes doivent être intégrés ou restreints.

Extensions justifiées : versions et registre de commandes absents ; validité
des affectations car `C20` ne marque que leur création ; journal des
réaffectations et audit car l'acteur et le motif ne sont pas structurés.
Réutiliser `Chauffeurs.C07` pour désactiver ; les autres référentiels
nécessitent un complément seulement si leur désactivation est requise.

Conserver les lignes `ColisTournees`. Un retour sur le même couple colis-tournée
réutilise la ligne unique et journalise les changements. Une visite renouvelée
ne réécrit pas une étape clôturée ni sa tentative.

Le déclencheur valide les transitions et crée l'historique : aucun second
événement identique côté backend, conformément à C03. Il peut créer un événement
sur `UPDATE` des colonnes surveillées même si les valeurs ne changent pas :
l'idempotence intervient avant l'appel. La procédure complète le commentaire
du dernier événement ; les générateurs modifient certaines dates. L'historique
existant n'est donc pas qualifié d'immuable. Les corrections applicatives
sont des actions compensatoires tracées, pas des réécritures historiques.

Transitions vérifiées dans le déclencheur du BACPAC :

* `Enregistre` vers `EnTransit`, `Annule` ou `Perdu`.
* `EnTransit` vers `EnLivraison`, `Retourne` ou `Perdu`.
* `EnLivraison` vers `EnTransit`, `Livre`, `Retourne` ou `Perdu`.
* `Livre` vers `Retourne`.
* `Perdu` vers `EnTransit`, `EnLivraison` ou `Retourne`.

Les autres changements d'état restent interdits. Une création commence
obligatoirement à `Enregistre` ; ne pas désactiver le déclencheur.

### Pros and Cons

A centralise les invariants mais ajoute des métadonnées et de la contention.
B est plus rapide pour quelques écritures isolées et donne un contrôle local
aux routes ; son meilleur argument disparaît pour une livraison multi-table,
où chaque route devrait réimplémenter les mêmes garanties. A ne protège pas
magiquement les écritures d'un administrateur hors des chemins contrôlés.

### Confirmation

Tester les transitions exactes du déclencheur, y compris les refus, la
localisation conservée, le double clic, la coupure réseau, deux versions
concurrentes, les réaffectations et la sérialisation des grands identifiants.
Absence, refus et avarie sont des résultats ou incidents, jamais de nouveaux
états de `Colis`. Aucun scan manquant ne devient automatiquement `Perdu`.

## Risks and Mitigations

| Risque                   | Probabilité   | Impact   | Mesure                             | Responsable     |
|--------------------------|---------------|----------|------------------------------------|-----------------|
| Écrivain hors contrôle   | Non évaluée   | Fort     | Droits et procédures restreints    | Architecture    |
| Deadlock                 | Non évaluée   | Moyen    | Ordre de verrous et reprise bornée | Architecture    |
| Purge des clés trop tôt  | Non évaluée   | Fort     | Fenêtre de conservation validée    | Exploitation    |

## Rollback / Exit Strategy

Si une commande nouvelle est défectueuse, fermer son point d'entrée, conserver
audit et registre et revenir à la version compatible. Ne pas désactiver les
contraintes ni restaurer un ancien état par écriture directe.

## Affected Components

Mapping, procédures complémentaires, versions, idempotence, affectations et audit.

## More Information

À valider avant implémentation : forme des versions, créneaux, rétention des
clés et droits des outils existants. Réexaminer à tout nouvel écrivain SQL.
