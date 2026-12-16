---
id: "0007"
title: "Démonstration reproductible et intégrations bornées"
description: "Préserver le jeu fourni et isoler les limites des événements organisateurs et du contrat."
status: proposed
proposed_date: "2026-12-15"
deciders:
  - Responsable architecture du Cockpit
  - Responsable exploitation R4T
affected_components: [Manifeste de scénario, Adaptateur organisateur, Journal d'import, Contrôles de chargement, Présentation SLA]
tags: [demo, integration, sla]
supersedes: null
superseded-by: null
related:
  - path: docs/planning/adrs/0004-progression-incidents-eta.md
    relation: influenced-by
asr_triggers:
  - kind: compliance
    evidence: "Brief et demande utilisateur, sections 2, 9 et 11."
    note: "Données fictives, aucune production et pas de contrat inventé."
  - kind: evolvability
    evidence: "Swagger organisateur v1.0.0 examiné au cadrage."
    note: "Adaptateur isolé pour un contrat incomplet, sans identifiant stable documenté."
success_criteria:
  - metric: "Préservation et répétabilité"
    target: "Deux préparations du même scénario n'ajoutent aucun doublon et préservent les colis fournis."
    measurement_window: "Avant chaque démonstration."
    source: "Manifeste et inventaires SQL avant/après."
  - metric: "Fidélité de l'adaptateur"
    target: "Provenance réelle ou simulée explicite ; lacune de reprise signalée au-delà de la fenêtre disponible."
    measurement_window: "Chaque suite d'import et panne."
    source: "Tests de contrat, journal d'import et écran exploitation."
---

## Context

Fait vérifié F13 : le README annonce 4 302 colis et 14 776 événements ; ces
comptes ne sont pas confirmés sur une base connectée. F14 : le script initial
contrôle six entrepôts et vingt-deux véhicules. F15 : le Swagger observé
décrit une fenêtre de 48 heures sans identifiant externe ni curseur documentés.

> « The total of parcels and events should match the expected counts: 4,302 parcels and 14,776 events. »
>
> Source F13 : [README](../../../README.md).

> « Returns events from the last 48 hours, chronologically, with inclusive boundaries. »
>
> Source F15 : [Swagger organisateur](https://func-dev-fc-r4t-clxp-9a80.azurewebsites.net/api/swagger.json), observé le 15 décembre 2026.

> « Ne pas déduire le profil contractuel d’un client de son nom ou du nom d’un script de génération. »
>
> Source C10 : demande utilisateur, section 11.

## Decision Drivers

* D1, préserver les données initiales et éviter les doublons, section 11.
* D2, démontrer le parcours complet sur SQL, sections 1 et 12.
* D3, respecter le contrat externe sans inventer des garanties, section 11.
* D4, séparer simulation, SLA et événement constaté, sections 8 à 11 et C10.

## Considered Options

* A, sous-ensemble SQL existant avec manifeste et adaptateur borné.
* B, base locale jetable restaurée explicitement pour chaque démonstration.

## Decision Outcome

Retenir A comme proposition confirmée pour rédaction. B reste une alternative
de répétition locale autorisée, pas un remplacement silencieux de Fabric.
Les sous-décisions indépendantes portent sur le scénario, l'import externe
et l'exclusion des automatismes contractuels non validés.

| Driver                 | A, scénario sur existant         | B, base locale restaurée         |
|------------------------|----------------------------------|----------------------------------|
| D1, préservation       | Ajouts ciblés et manifeste       | Snapshot local préservé          |
| D2, parcours SQL       | Cible choisie réelle             | SQL local, pas preuve Fabric     |
| D3, contrat externe    | Adaptateur isolé                 | Même adaptateur nécessaire       |
| D4, honnêteté          | Limites affichées                | Mode local affiché obligatoire   |

```mermaid
flowchart LR
    S["Colis existants inventoriés"] --> M["Manifeste de scénario"]
    M --> T["Tournée : six arrêts avant la cible"]
    T --> P["Deux visites closes : quatre arrêts"]
    P --> I["Retard de vingt minutes"]
    I --> L["Livraison et preuve privée"]
    E["Événements organisateur"] --> A["Adaptateur et journal"]
    X["Simulateur local explicite"] --> A
    A --> Q["Qualification puis commande contrôlée"]
```

### Scénario et réalisation

Inventorier la cible, sélectionner les colis admissibles selon leurs états
et enregistrer leurs UUID dans un manifeste versionné. Ajouter seulement
chauffeurs, tournées, étapes et événements nécessaires. Une préparation
répétée ne rejoue pas la livraison. Pour un nouveau passage, choisir d'autres
colis admissibles ou restaurer une base locale jetable explicitement autorisée,
jamais réécrire le passé dans la cible partagée.

L'alternative B donne un départ identique et simplifie les répétitions ;
elle coûte une restauration et ne prouve pas la connexion Fabric. A représente
mieux le système existant, mais exige de gérer les scénarios déjà consommés.
Ne pas remplacer le jeu par trente colis génériques.

Le parcours comporte six étapes de livraison distinctes avant la cible, deux
clôtures, recalcul à quatre, retard de vingt minutes, visites restantes et
livraison avec photo. La variante absence clôture la visite et replanifie
sans `Livre`. Les preuves historiques absentes ne sont pas inventées.

Ordre de réalisation après autorisation d'implémenter :

1. Mapping, accès SQL réel, droits et première tranche persistante.
2. Suivi client, tournée mobile et livraison avec preuve.
3. Progression, incidents, ETA et SSE avec scénario six puis quatre.
4. Administration et API partenaire ; intégration organisateur.
5. Durcissement, mesures, tests et commandes documentées.

Les tests accompagnent chaque tranche : transitions refusées, localisation,
absence/refus/avarie, multi-colis, réaffectation, réordonnancement, double clic,
concurrence, coupure, preuve, accès croisés, projection publique et reconnexion.
Une boîte de sortie locale simulée empêche tout e-mail/SMS réel.

### Adaptateur organisateur

Le contrat observé expose `GET /api/events` avec en-tête `x-functions-key`,
et les propriétés `name`, `date`, `description`, sans champs obligatoires
déclarés. La fenêtre inclut ses bornes et exclut le futur. Aucun ciblage
structuré de colis ou tournée, identifiant stable ou mécanisme de pagination
n'est documenté. La documentation accessible ne prouve pas l'accès opérationnel.

La clé reste dans un secret ou une variable d'environnement, jamais dans le
navigateur ou le dépôt. Ajouter un journal d'import, car l'existant n'en possède
pas : provenance, réception, contenu validé et qualification. Si un identifiant
externe apparaît dans un contrat confirmé, le conserver avec unicité par source.

En attendant, une empreinte canonique est seulement une déduplication technique
imparfaite : deux événements légitimes identiques peuvent se confondre.
Ne pas l'appeler identifiant externe ni promettre une ingestion exactement une fois.
Relire avec recouvrement, cadence approuvée et backoff borné ; une interruption
de plus de 48 heures crée une lacune signalée, pas une reprise complète.
Qualifier humainement les descriptions ambiguës avant une mutation métier.

Le simulateur local a une provenance distincte et un mode visible, sélectionné
explicitement. Une panne ou un refus n'active pas une simulation en secret.
Cette frontière conserve une possibilité d'évolution sans réécrire le domaine.

### Contrats et chargement

Les [SLA v1.0](https://www.r4tcolisexpress.com/documents/accord_niveau_de_service.md)
définissent petit colis par somme des dimensions au plus égale à 100 cm,
deux/trois jours ouvrés en national selon 200 km routiers, douze pour petit
international et quinze pour gros colis. National signifie même pays de
prise en charge et de livraison, pas uniquement France.

L'échéance dépend de la prise en charge effective, du jour suivant et de 17 h.
La première présentation compte même en cas d'absence. L'indicateur mensuel
mentionne aussi les colis livrés : calendrier, fuseau, frontière de 17 h,
cohorte, exclusions, suspensions et B2C doivent être arbitrés.

L'ETA ne modifie pas une échéance contractuelle. Avant un moteur SLA, un ADR
distinct définira contrat versionné, instantané des entrées, échéance initiale
conservée et ajustements motivés. La distance simulée n'est pas routière
certifiée ; la météo n'est pas automatiquement force majeure.

Le modèle ne fournit ni profil contractuel validé ni prix transport. C10 est
satisfaite : aucun profil n'est déduit des noms. Les [indemnités v1.1](https://www.r4tcolisexpress.com/documents/conditions_indemnisation.md)
portent sur le retard, pas une garantie générale de perte ou avarie.
Calcul et versement restent hors premier MVP.

La [fiche Renault](../../../references/hackathon/Documents_v2/Renault%20Master.md) donne une largeur
entre passages de roues supérieure à la largeur intérieure, et qualifie
1 200 kg de compatible avec une limite de 1 040 kg. Les capacités doivent être
validées avant un verdict de faisabilité. `Camions` ne les contient pas :
une extension de capacités versionnées est nécessaire.

Contrôler poids et volume par segment, collectes comprises. La somme des volumes
ne prouve pas l'encombrement. Ne pas inventer fragilité, empilabilité ou ouverture
compatible à partir des seules dimensions.

### Confirmation

Comparer comptes initiaux et deltas attendus, rejouer préparation/import sans
doublon, tester événements invalides et fenêtre perdue. Tester les segments
avec collecte après validation des capacités. Le succès local est décrit
comme local, jamais comme une validation Fabric.

## Risks and Mitigations

| Risque                        | Probabilité   | Impact   | Mesure                                           | Responsable     |
|-------------------------------|---------------|----------|--------------------------------------------------|-----------------|
| Jeu différent du README       | Non évaluée   | Fort     | Inventaire préalable sans correction automatique | Exploitation    |
| Identifiant externe absent    | Vérifiée      | Fort     | Limite documentée et clarification               | Architecture    |
| Règle contractuelle ambiguë   | Vérifiée      | Fort     | Automatisation différée                          | Exploitation    |
| Capacité véhicule incohérente | Vérifiée      | Fort     | Valeurs approuvées avant contrôle                | Exploitation    |

## Rollback / Exit Strategy

Arrêter l'import ou le simulateur sans supprimer le journal. Désactiver le
scénario sans effacer ses livraisons. Une restauration concerne seulement une
base jetable explicitement identifiée et autorisée.

## Affected Components

Manifeste, bootstrap applicatif, import, boîte simulée, capacités et affichage SLA.

## More Information

Les documents métier accessibles ont été examinés au cadrage ; les statuts DOCX
contiennent un paquet chiffré, non contourné. Le PDF ICAO fourni est principalement
un état des parties, pas le texte intégral de la convention. Aucune applicabilité
juridique uniforme n'est déduite des PDF.

À valider : inventaire cible, capacités, cadence, identifiant et ciblage externes,
règles contractuelles. Réexaminer avant démonstration et à tout changement Swagger/SLA.
