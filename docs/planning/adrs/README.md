---
title: "Registre des ADR du Cockpit R4T"
description: "Propositions d'architecture générées avec le workflow HVE, validations et décisions encore ouvertes."
---

## Résultat et statut

Sept décisions sont proposées pour le MVP Opération Blizzard. Elles suivent
le skill HVE `architecture`, mode `adr`, entrée `capture`, format MADR v4
adapté aux métadonnées et sections exigées par ses validateurs.

Le cadrage, les options et leurs contreparties ont été confirmés dans la
conversation du 15 décembre 2026. Le dépôt a été déclaré public ; le format
Mermaid et l'autonomie partielle ont été choisis. Les décideurs confirmés sont
le responsable architecture du Cockpit et le responsable exploitation R4T.

L'autorisation porte sur la génération locale. Le statut reste `proposed` :
ni acceptation formelle d'architecture, ni mise en œuvre, ni publication externe.
Aucun test applicatif décrit dans les ADR n'est présenté comme déjà exécuté.

## Registre

* [ADR-0001, architecture applicative et SQL unique](0001-architecture-applicative-sql-unique.md)
* [ADR-0002, mapping et intégrité des commandes](0002-mapping-integrite-commandes.md)
* [ADR-0003, identités et habilitations](0003-identites-habilitations-projections.md)
* [ADR-0004, progression, incidents et ETA](0004-progression-incidents-eta.md)
* [ADR-0005, preuves privées et cohérence SQL](0005-preuves-privees-coherence.md)
* [ADR-0006, SSE durable et resynchronisation](0006-sse-durable-resynchronisation.md)
* [ADR-0007, démonstration et limites externes](0007-demonstration-integration-limites.md)

Les identifiants restaurent les mêmes décisions après suppression du premier
lot ; aucune décision acceptée n'est remplacée et aucune supersession n'est
revendiquée. Le compteur est maintenu uniquement par l'allocateur HVE.

## Synthèse de décision

Le monolithe modulaire réutilise le SQL métier sans ORM recréant le schéma.
Le mapping et les commandes contrôlées portent les invariants. Les identités
et habilitations protègent REST, SSE et preuves. Les visites explicites et les
incidents alimentent une ETA simulée ; la preuve est privée et la diffusion
suit le commit. Le scénario et les intégrations sont reproductibles et bornés.

```mermaid
flowchart TD
    A["0001 Architecture"] --> B["0002 Intégrité"]
    B --> C["0004 Progression et ETA"]
    D["0003 Autorisations"] --> E["0005 Preuves"]
    B --> E
    B --> F["0006 SSE"]
    D --> F
    C --> G["0007 Démonstration"]
    E --> G
    F --> G
```

Les schémas sont des cibles proposées et non la preuve de connexions déployées.
Les liens en pointillés signalent des configurations ou droits non validés.

## Sources et portée de vérification

Le cadrage s'appuie sur le README, l'infrastructure, le brief PDF, le
dictionnaire, le guide, le diagramme, le `model.xml` du BACPAC, les scripts SQL,
les documents métier accessibles, le site R4T, ses annexes contractuelles et
le Swagger organisateur. Les faits portent des identifiants locaux Fxx dans
leur ADR ; les contraintes Cxx sont des repères documentaires et non des
colonnes SQL supplémentaires.

Ces lectures ne prouvent ni connexion Fabric ni déploiement. Les 4 302 colis
et 14 776 événements restent des volumes annoncés à confronter à la cible.
Les statuts DOCX protégés n'ont pas été contournés. Aucune valeur Renault
contestée n'est adoptée comme capacité physique validée.

Les exigences architecturales évaluées sont maintenabilité, disponibilité,
sécurité, conformité, performance et évolutivité. Coût et scalabilité ont été
examinés sans objectif chiffré supplémentaire défini ; aucune garantie de
dimensionnement ou estimation budgétaire n'est inventée.

## Décisions ouvertes

* Choisir la cible SQL, vérifier ses comptes et autoriser les extensions.
* Confirmer tenant, inscriptions applicatives, rôles et identité partenaire.
* Contrôler les écrivains existants et la conservation des clés idempotentes.
* Choisir stockage privé, limites d'image, rétention et droit de preuve.
* Valider clôture des visites, replanification, durées et fenêtre ETA.
* Clarifier identifiant externe, ciblage, cadence et lacunes de reprise.
* Valider les capacités véhicule avant les contrôles physiques.
* Arbitrer calendrier, 17 h, B2C et indicateur mensuel avant tout moteur SLA.

Le parcours d'implémentation et les critères de démonstration figurent dans
l'ADR-0007. Ce registre ne déclenche pas l'implémentation.

## Complément de spécification du jury

Le [complément du 15 décembre 2026](../complement-specification-jury.md)
ajoute les exigences prioritaires de recherche de colis et d'expéditeurs,
de capacité du petit véhicule et de distinction entre « livré » et « déposé »,
avec huit scénarios d'acceptation. Il complète la spécification initiale sans
remplacer les ADR ni transformer les hypothèses métier en décisions acceptées.
L'identité des objets piégés, les capacités et les règles de dépôt restent
à confirmer sur les sources autorisées.

## Gouvernance et transmissions

Les sept ADR créent du travail planifiable : une transmission RPI est pertinente
mais différée, faute de demande d'implémentation. Une revue sécurité est
pertinente pour identités, API, médias, SSE et import ; elle n'a pas été exécutée.
Le Data Agent étant facultatif, sans choix de modèle ou mutation IA adoptés,
aucune revue de modèle IA n'est déclenchée par ce lot.

Aucun backlog cible n'a été demandé : aucun ticket Azure DevOps ou GitHub
n'est créé. Aucun agent supplémentaire, commit ou déploiement n'est lancé.
Les critères, risques, composants et liens de chaque ADR constituent la
synthèse locale transmissible après une autorisation distincte.

Les alternatives ont été comparées qualitativement par driver, sans score
artificiel. Les probabilités de risque non établies sont signalées ; elles
ne constituent pas des mesures. Les arguments pour les alternatives et contre
les options proposées sont inclus dans chaque ADR.

Avant adoption, les décideurs revoient les conséquences et consignent une
acceptation explicite avec date. Une évolution de sens d'une décision acceptée
passe par un nouvel ADR et une filiation, jamais une réécriture silencieuse.
Réexaminer le lot avant implémentation et à tout changement de contrat externe.

> [!CAUTION]
> **Disclaimer:** This agent is an assistive tool only. It does not provide legal, regulatory, architectural, or compliance advice and does not replace architecture review boards, design authorities, technical leadership, legal counsel, or other qualified human reviewers.
> The output consists of suggested decisions, considered options, consequences, and lineage metadata to support a user's own architecture decision-making.
> All Architecture Decision Records, supersession lineage, ASR trigger evaluations, and handoff work items generated by this tool must be independently reviewed and validated by appropriate architecture and engineering reviewers before adoption.
> Outputs from this tool do not constitute architectural approval, design sign-off, or compliance certification.
