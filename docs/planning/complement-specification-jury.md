---
title: "Complément de spécification du Cockpit R4T"
description: "Exigences de recherche, de capacité véhicule et de qualification des statuts ajoutées au cadrage initial."
---

## Portée et statut

Ce complément du 15 décembre 2026 fait partie du cadrage initial du Cockpit.
Il ne le remplace pas et ne modifie pas les sept ADR proposés. Les quatre
points signalés par l'équipe deviennent des exigences prioritaires du MVP,
en complément du parcours six puis quatre arrêts et de la livraison avec preuve.
Aucun développement, commit ou déploiement n'est autorisé par cette mise à jour.

Les exigences métier proviennent de la demande utilisateur « Attention aux
pièges ». Les mécanismes de recherche et d'arbitrage ci-dessous sont des
propositions d'implémentation à valider avant développement.

## Faits et limites de vérification

* L'équipe signale une évaluation sur la recherche d'un colis susceptible
  de disparaître, la recherche d'un expéditeur, un véhicule de très faible
  capacité et les incohérences entre « livré » et « déposé ».
* Le [dictionnaire](../../references/hackathon/r4tHackathonDataBootstrap_v2.6/Dictionnaire.md)
  confirme `Colis.C01` comme UUID, le lien `ExpediteurId`, les localisations
  facultatives et les dimensions et poids des colis. `Camions` contient
  immatriculation, nom et entrepôt de rattachement, pas de capacité.
* Le `model.xml` du
  [BACPAC](../../references/hackathon/r4tHackathonDataBootstrap_v2.6/r4tcolisexpressDB20261214.bacpac)
  autorise les états colis `Enregistre`, `EnTransit`, `EnLivraison`, `Livre`,
  `Retourne`, `Annule`, `Perdu`. `Depose` n'en fait pas partie.
  `TentativesLivraison.C35` est un résultat distinct, dont `Livre` et `Absent`.
* Le [script des véhicules](../../references/hackathon/r4tHackathonDataBootstrap_v2.6/1_Entrepots_Camions.sql)
  crée vingt-deux véhicules nommés Renault Master, sans capacité individuelle.
  Il ne suffit pas à identifier le véhicule piégé.
* La [fiche Renault](../../references/hackathon/Documents_v2/Renault%20Master.md) contient les
  incohérences déjà relevées dans l'ADR-0007. Ses chiffres ne constituent pas
  un référentiel validé applicable à toute la flotte.

L'identité du colis, celle du petit véhicule et la cause de la disparition ne
sont pas établies. La base connectée et les événements du jury n'ont pas été
inspectés ici. Ne pas transformer ces signalements en anomalies déjà reproduites.

## Recherche de colis

### Exigence JURY-COLIS

Dans le portail exploitation autorisé, retrouver un colis par son UUID sur
l'ensemble des colis accessibles, quel que soit son état, sa localisation
ou son affectation à une tournée. Un colis `Perdu`, sans camion, sans entrepôt,
sans tournée ou sans tentative doit rester retrouvable.

La fiche doit distinguer état déclaré, dernière trace datée, localisation
courante connue ou inconnue, incident et prochaine action. L'absence de scan
ou de localisation ne supprime pas le colis et ne le déclare pas perdu.
Une disparition physique ne doit pas devenir une disparition informatique.

Hypothèses proposées :

* Une saisie UUID exacte neutralise les filtres métier de la liste, jamais
  les autorisations. L'interface signale ce comportement.
* Retirer les espaces périphériques et accepter les représentations UUID
  équivalentes validées, sans changer l'identifiant conservé.
* Partir des colis, sans jointure obligatoire vers une tournée, un camion,
  une preuve ou une tentative. Une recherche exacte ne dépend pas d'un cache
  ou d'un index secondaire éventuellement en retard.
* Distinguer « aucun résultat autorisé » d'une erreur ou indisponibilité SQL.
  Afficher les filtres actifs et une pagination stable pour les listes.

Le suivi public conserve sa réponse minimale. Il ne propose pas une recherche
libre par personne ou adresse. Les chauffeurs et partenaires restent limités
à leur périmètre ; un UUID n'accorde aucun droit supplémentaire.

## Recherche d'expéditeurs

### Exigence JURY-EXPEDITEUR

Dans le portail exploitation autorisé, rechercher un expéditeur par identifiant,
nom complet ou partiel, puis consulter sa fiche et ses colis autorisés.
Un expéditeur sans colis doit être retrouvable. Les homonymes restent des
entités distinctes, identifiées par `Expediteurs.Id`.

Hypothèses proposées :

* Une recherche textuelle tolère casse, accents et espaces périphériques.
  Le texte conservé n'est pas réécrit et les règles de comparaison sont testées
  explicitement avec la collation SQL choisie.
* Les résultats sont paginés avec un ordre stable et des éléments de
  désambiguïsation réservés aux utilisateurs habilités.
* Les critères SQL sont paramétrés. Une apostrophe, `%` ou `_` dans le nom
  recherché est traitée comme du texte, pas comme une injection ou un joker
  implicite. Aucune fusion automatique des homonymes n'est permise.

L'ouverture de la recherche d'expéditeurs aux partenaires, ainsi que l'ajout
de critères téléphone, courriel ou adresse, restent hors de ce complément.

## Petit véhicule et repriorisation

### Exigence JURY-CAPACITE

Associer à chaque véhicule des capacités validées et sourcées : charge utile,
volume utile et dimensions ou ouvertures pertinentes. Ne pas appliquer une
capacité uniforme à la flotte et ne pas la déduire du nom du véhicule.
L'extension versionnée proposée dans
l'[ADR-0007](adrs/0007-demonstration-integration-limites.md)
reste nécessaire, car le modèle existant ne porte pas ces informations.

Avant validation d'un chargement ou d'une réaffectation, contrôler chaque segment
de la tournée : colis déjà présents, collectes ajoutées et colis effectivement
déchargés. Un colis absent ou refusé reste à bord tant que son déchargement
n'est pas constaté. Le contrôle porte sur le poids, le volume et l'admissibilité
dimensionnelle ; un simple nombre maximal de colis ne suffit pas.

Une somme de volumes compatible ne prouve pas qu'un gros colis passe la porte
ou que l'ensemble peut être rangé. Une capacité manquante ou incohérente produit
« faisabilité non validée », pas un feu vert. Elle bloque la validation automatique
du chargement concerné jusqu'à qualification, sans rendre les colis introuvables.

En cas d'incompatibilité, proposer un plan explicite : colis maintenus,
colis différés ou transférés, motif, autre véhicule éventuel et impacts ETA/SLA.
L'exploitation confirme ce plan avant application transactionnelle, avec contrôle
de concurrence et conservation des affectations historiques. Ne jamais dépasser
une limite physique pour respecter une priorité.

Décision à valider : règle de priorité entre échéance contractuelle validée,
risque de retard et ancienneté. Les profils clients ne sont pas déduits des noms.
Aucun colis ne doit être retiré silencieusement d'une tournée ou de la recherche.
Le MVP n'annonce pas d'optimisation de chargement en trois dimensions.

## Livré, déposé et cohérence des statuts

### Exigence JURY-STATUT

Séparer état SQL du colis, résultat de tentative et événement métier.
Ne pas ajouter `Depose` à l'enum colis ni convertir automatiquement tout
libellé « déposé » en `Livre`.

Hypothèses de vocabulaire à faire valider par l'exploitation :

* Un dépôt d'expéditeur ou une arrivée en entrepôt est un jalon de prise en
  charge ou de localisation, pas une livraison au destinataire.
* Un dépôt en relais, boîte, lieu sûr ou chez un tiers exige le contexte,
  l'autorisation et la preuve prévus par les règles métier. Le mot seul
  ne permet pas de décider que la livraison est terminée.
* Pour une nouvelle livraison effectuée dans le MVP, `Livre` est confirmé
  seulement après commit cohérent de l'état, de la tentative réussie et de
  la preuve requise avec réceptionnaire.
* Un colis historique déjà `Livre` sans preuve reste présenté comme
  « livré déclaré, preuve indisponible », avec anomalie visible à l'exploitation.
  Ne pas inventer une preuve, réécrire l'historique ou déclasser son état.
* Un libellé externe inconnu ou contradictoire conserve sa provenance et sa
  date pour qualification humaine. Il ne provoque aucune mutation ambiguë.

L'exploitation doit pouvoir rapprocher état courant, résultats des tentatives,
preuves et chronologie, puis ouvrir une recherche ou une action corrective tracée.
Les anomalies internes et commentaires ne sont pas publiés dans le suivi public.
Une visite traitée, notamment après absence, n'est pas une livraison réussie.

## Critères d'acceptation complémentaires

Ces scénarios sont à exécuter sur SQL persistant ; ils ne sont pas déclarés
réussis par cette mise à jour documentaire.

1. Étant donné les colis fournis et les UUID connus du jury, lorsque
   l'exploitation effectue une recherche exacte, chaque colis existant autorisé
   est retrouvé, y compris sans localisation ou tournée et dans chacun des sept
   états. Aucun identifiant piégé n'est codé en dur.
2. Étant donné un filtre de liste excluant le colis, lorsque son UUID exact
   est saisi, sa fiche autorisée est retrouvée. Étant donné une panne SQL,
   une erreur explicite remplace tout faux « colis introuvable ».
3. Étant donné une réaffectation ou un incident de disparition physique,
   lorsque la recherche est répétée après commit, le même UUID et sa trace
   restent accessibles. Un chauffeur tiers et un partenaire non autorisé
   n'obtiennent aucun détail supplémentaire.
4. Étant donné des expéditeurs homonymes, un expéditeur sans colis et un nom
   contenant apostrophe ou accents, lorsque les critères prévus sont utilisés,
   les résultats attendus sont retrouvés sans fusion ni omission entre pages.
5. Étant donné le petit véhicule identifié et ses capacités validées, lorsque
   poids, volume ou dimensions sont incompatibles, le chargement est refusé avec
   un motif. Tester aussi les bornes exactes et une collecte surchargeant un
   segment intermédiaire malgré une charge finale compatible.
6. Étant donné une capacité manquante ou la fiche Renault contradictoire,
   lorsque la faisabilité est demandée, elle reste non validée. Un volume total
   acceptable ne rend pas admissible un colis ne passant aucune ouverture.
7. Étant donné un plan de repriorisation confirmé, lorsque les affectations
   sont modifiées, aucun colis ne disparaît et les historiques sont conservés.
   Une modification concurrente produit un conflit explicite ; les prévisions
   sont recalculées selon le plan effectivement enregistré.
8. Étant donné un dépôt logistique ou un libellé « déposé » non qualifié,
   lorsque l'événement est consulté, aucune fausse confirmation `Livre` ni
   fausse preuve n'est produite. Une livraison nouvelle avec preuve confirmée,
   une absence et un `Livre` historique sans preuve restent distinguables.

## Décisions encore ouvertes

Identifier le colis et le véhicule signalés à partir des données autorisées,
sans limiter les contrôles à ces deux cas. Faire approuver le référentiel
véhicule, la règle de repriorisation et le sens des différentes formes de dépôt.
Ces clarifications n'empêchent pas de spécifier les recherches générales.

Le parcours d'implémentation doit inclure la recherche de colis et d'expéditeurs
dès la première tranche persistante. Les contrôles de capacité et la qualification
des statuts précèdent la validation des affectations et de la livraison.
Les [ADR](adrs/README.md) restent proposés ; ce complément ne vaut pas
acceptation d'architecture ni validation des règles métier encore ouvertes.

> [!CAUTION]
> **Disclaimer:** This agent is an assistive tool only. It does not provide product management approval, technical feasibility validation, or business sign-off and does not replace product managers, engineering leads, business stakeholders, or other qualified human reviewers. The output consists of suggested requirements, acceptance criteria, and product specifications to support a user's own product planning and decision-making. All Product Requirements Documents, functional requirements, non-functional requirements, and constraint definitions generated by this tool must be independently reviewed and validated by appropriate product and engineering reviewers before adoption. Outputs from this tool do not constitute product approval, requirements sign-off, or engineering commitment.
