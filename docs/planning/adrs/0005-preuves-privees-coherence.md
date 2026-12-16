---
id: "0005"
title: "Preuves privées et cohérence stockage SQL"
description: "Préparer les photos privées avant la transaction de livraison et reprendre les échecs."
status: proposed
proposed_date: "2026-12-15"
deciders:
  - Responsable architecture du Cockpit
  - Responsable exploitation R4T
affected_components: [Dépôt image, Stockage privé, Commande de livraison, Consultation des preuves]
tags: [proof, media, security]
supersedes: null
superseded-by: null
related:
  - path: docs/planning/adrs/0002-mapping-integrite-commandes.md
    relation: influenced-by
  - path: docs/planning/adrs/0003-identites-habilitations-projections.md
    relation: influenced-by
asr_triggers:
  - kind: security
    evidence: "Demande utilisateur, section 10 : stockage privé et autorisation temporaire."
    note: "Les références ne sont pas des URL publiques."
  - kind: availability
    evidence: "Demande utilisateur, section 10 : échecs entre stockage et SQL."
    note: "Préparation, reprise et nettoyage explicites."
success_criteria:
  - metric: "Protection des médias"
    target: "Aucune photo lisible sans droit de preuve ; images invalides rejetées et métadonnées inutiles retirées."
    measurement_window: "Chaque suite des dépôts et téléchargements."
    source: "Tests de contenu et d'autorisation du stockage."
  - metric: "Cohérence de livraison"
    target: "Une livraison confirmée possède une tentative et une preuve liée ; rejeu sans doublon."
    measurement_window: "Chaque scénario nominal et panne injectée."
    source: "Contrôle SQL, stockage et réponse API."
---

## Context

Fait vérifié F10 : SQL impose un réceptionnaire non vide, une référence de
signature ou photo et au maximum une preuve par tentative. F11 : la chaîne
existante relie preuve, tentative, affectation et colis. Cela ne garantit
pas la présence du média distant.

> « PreuvesLivraison → TentativesLivraison → ColisTournees → Colis »
>
> Source F11 : demande utilisateur section 10 ; [diagramme](../../../references/hackathon/r4tHackathonDataBootstrap_v2.6/DiagrammeBase.mmd).

> « une preuve au maximum par tentative »
>
> Source F10 : demande utilisateur section 10 ; [BACPAC](../../../references/hackathon/r4tHackathonDataBootstrap_v2.6/r4tcolisexpressDB20261214.bacpac), contrainte unique.

> « Ne jamais exposer les médias par un dossier statique public. »
>
> Source C07 : demande utilisateur section 10.

## Decision Drivers

* D1, réutilisation des liens et contraintes existants, section 10 et F10.
* D2, protection des images et minimisation, section 10 et C07.
* D3, cohérence et reprise des pannes, sections 6 et 10.
* D4, capture smartphone et réponse serveur fiable, sections 7 et 10.

## Considered Options

* A, objets privés préparés puis référencés dans une transaction SQL.
* B, binaires en SQL avec extension du modèle de preuve.

## Decision Outcome

Retenir A comme proposition confirmée pour rédaction. Stocker dans `C33` une
référence opaque, pas une URL publique ni signée. Le fournisseur est à choisir ;
le profil local reste privé et persistant. Les axes sont stockage, validation
image, cohérence multi-système et autorisation de lecture.

| Driver                  | A, objets privés                | B, binaires SQL                 |
|-------------------------|---------------------------------|---------------------------------|
| D1, modèle existant     | Références conservées           | Extension plus forte            |
| D2, protection          | Droit backend et stockage       | Droit SQL/backend               |
| D3, cohérence           | Compensation nécessaire         | Atomicité binaire facilitée     |
| D4, usage mobile        | Dépôt contrôlé                  | Transfert contrôlé également    |

```mermaid
flowchart LR
    U["Capture ou fichier"] --> V["Authentifier et valider image"]
    V --> S["Réencoder et stocker objet privé"]
    S --> T["Transaction : tentative, preuve, Livre, audit, outbox"]
    T --> C["Commit et confirmation"]
    T -. "Échec SQL" .-> N["Dépôt non référencé à nettoyer"]
    C --> A["Lecture avec droit supplémentaire"]
```

Ajouter des métadonnées techniques de dépôt : propriétaire, colis, état
validé, expiration et consommation unique. Les seules références existantes
ne permettent pas de reprendre un dépôt abandonné. Ne pas ajouter un second
modèle métier de preuve.

Le serveur contrôle taille, signature, décodage, dimensions et format ; rejeter
contenu trompeur, non-image et bombe de décompression. Réencoder pour supprimer
les métadonnées inutiles, dont la localisation. Employer des noms aléatoires.
L'image est prête avant la transaction, qui revérifie droits et affectation,
crée tentative `Livre`, preuve et passage `Livre` autorisé, audit et outbox.
Le déclencheur seul produit l'événement historique correspondant.

En cas d'échec SQL, la livraison n'est pas confirmée et l'objet demeure privé.
Un nettoyeur coordonné ne supprime que les dépôts expirés sans référence,
en évitant la course avec une consommation en cours. Après commit et réponse
perdue, la clé idempotente retrouve le résultat, pas une seconde tentative.
Il n'y a pas de promotion physique obligatoire après commit.

Une panne de stockage préalable bloque cette livraison photographique. Une
panne de lecture ultérieure affiche preuve temporairement indisponible sans
réécrire le statut du colis. Pas de promesse de durabilité non fournie par
le stockage. La signature est compatible avec SQL mais hors capture prioritaire.

La consultation exige le droit de preuve du colis, distinct du suivi détaillé.
Un relais backend autorisé évite les URL permanentes ; si une URL signée est
choisie, sa durée, portée et limite de révocation sont documentées.
C07 est satisfaite, y compris en local.

### Pros and Cons

A limite le poids de la base mais demande nettoyage et compensation. B offre
une atomicité forte du binaire avec ses références, argument légitime pour un
petit volume ; il alourdit sauvegardes et modèle SQL. A reste dépendante de
la disponibilité et des garanties du fournisseur choisi.

### Confirmation

Tester fichier invalide, MIME trompeur, image trop grande, métadonnées retirées,
nom absent, dépôt d'un autre acteur, rejeu, panne SQL et stockage, nettoyage
concurrent et accès croisés. Vérifier une preuve maximum par tentative.

## Risks and Mitigations

| Risque                    | Probabilité   | Impact   | Mesure                              | Responsable     |
|---------------------------|---------------|----------|-------------------------------------|-----------------|
| Objet orphelin            | Non évaluée   | Moyen    | Nettoyage coordonné et expiration   | Exploitation    |
| Fuite de photo            | Non évaluée   | Fort     | Stockage privé et droit de preuve   | Architecture    |
| Rétention indéfinie       | Non évaluée   | Fort     | Politique et purge approuvées       | Exploitation    |

## Rollback / Exit Strategy

Fermer les nouveaux dépôts en cas de défaut, préserver les preuves liées et
leurs droits. Ne jamais rendre public le stockage pour rétablir un accès.
La purge suit les règles validées, pas une suppression globale.

## Affected Components

Portail chauffeur, validation serveur, stockage, métadonnées de dépôt,
livraison transactionnelle, consultation et nettoyeur.

## More Information

À valider : fournisseur, formats, limites, conservation des preuves et dépôts,
exceptions de conservation et suppression des références. Aucune durée légale
uniforme n'est inventée. Réexaminer au choix du fournisseur.
