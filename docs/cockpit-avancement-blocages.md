---
title: Avancement et blocages du Cockpit R4T
description: Résultats vérifiés dans Fabric et limites du parcours de démonstration Opération Blizzard.
---

## Résultat au 15 décembre 2026

Le parcours prioritaire est implémenté sur le portail et le moteur SQL Fabric.
La vérification réelle a enchaîné 41 commandes distinctes, dont la clôture
des visites faisant passer le suivi de six à quatre arrêts. Le retard de
vingt minutes n'a été compté qu'une fois malgré le rejeu de la commande.
La livraison a lié tentative, photo privée et unique événement `Livre`.
La variante `Absent` a ouvert une replanification sans marquer le colis livré.
Le colis est resté à bord jusqu'au déchargement explicite au dépôt. Le test
a annulé sa transaction externe ; la tournée 7 est restée planifiée et prête
à être jouée.

Suivez le [guide de démonstration](cockpit-demarrage.md#jouer-le-parcours-de-démonstration).
Le compte de démonstration a reçu `ProofReader` sur l'API existante, en plus de
`Operations`, et son rattachement au chauffeur fictif est enregistré.
La connexion interactive Entra reste une action du titulaire du compte.

## Fonctions livrées

* P01/P02 : suivi exact par UUID, recherche interne des colis et expéditeurs,
  fiches, historique, catalogues et commande conditionnelle de passage en transit.
  La recherche ne masque pas un colis perdu, sans camion ni tournée.
* P03/P07 : réservation chauffeur-véhicule, étapes, affectation, contrôle du
  chargement, réordonnancement des visites non commencées et départ réel en SQL.
* P04/P07 : portail chauffeur, tentatives distinctes des états colis, preuve
  privée et livraison transactionnelle. Le dépôt d'un fichier n'est jamais
  une preuve à lui seul. Un `Livre` historique sans preuve confirmée reste
  affiché « Livré déclaré ».
* P05/P07 : estimation simulée, incidents de retard, compteur avant la cible
  et réactualisation SSE avec relecture de l'état courant à la reconnexion.
* P06 : édition conditionnelle des référentiels existants, lecture des
  tentatives et qualification des colis sans jalon récent. Aucun colis n'est
  automatiquement déclaré perdu et aucun dossier de recherche n'est ouvert.

## Ce qui reste à terminer

### Démonstration interactive et diffusion

Le suivi de la fixture et la réception de snapshots Fabric ont été observés
depuis le portail local. Le vérificateur SQL ne remplace pas un essai du
portail chauffeur après connexion Entra, de la capture sur smartphone ou de
la consultation d'une preuve depuis la session de l'opérateur. Le délai
commit-rendu de moins de cinq secondes n'a pas été mesuré. Les conteneurs
n'ont pas été exécutés, faute de moteur Docker local disponible.

L'outbox persiste la révision avec chaque commande. Le SSE ne la consomme pas :
il relit les snapshots SQL après commit et n'offre pas de curseur durable
`Last-Event-ID`. Un changement intermédiaire peut donc ne pas être affiché.

### Exploitation et capacités

La limite de 80 kg et 0,50 m³ est un profil **fictif**, réservé au fourgon et
aux colis de démonstration. La fiche Renault est contradictoire ; aucune
capacité n'a été attribuée au camion réel du jury. Il reste à faire valider
les valeurs par véhicule. L'exploitation choisit l'ordre et les colis ;
l'application ne prétend pas optimiser la tournée.

Le parcours vérifié ne couvre pas les collectes ni l'exécution d'une seconde
tournée après un échec. Un transfert avant chargement exige la révision des
deux tournées. La replanification signale le besoin d'une nouvelle présentation,
sans en créer une automatiquement. La création et la suppression de
référentiels administratifs ne sont pas exposées.

### Photos, partenaires et SLA

Le coffre photo local est privé, sans purge automatique ni quota général.
La politique de conservation et les ACL Windows doivent être fixées avant
un usage élargi. En cas de commit incertain, un fichier peut rester orphelin,
sans être publié. Les images historiques externes ne sont pas téléchargées.

Les habilitations partenaires et l'ingestion de l'API des organisateurs
restent hors du parcours actif. Le contrat examiné expose une fenêtre de
48 heures avec `name`, `date` et `description`, sans identifiant externe
stable documenté. Le calendrier, la règle de 17 h, les exclusions et les
règles B2C doivent être validés avant un SLA automatisé. Aucune indemnité ni
notification réelle n'est calculée ou envoyée.

## Données et périmètre des vérifications

Les onze tables métier restent les références. La migration approuvée a ajouté
sept tables `cockpit` et trois colonnes complémentaires, sans changer
l'inventaire existant. L'amorçage a réutilisé deux colis de vérification et en a
ajouté six, avec un chauffeur et un véhicule dédiés. Il ne réinitialise pas
la tournée et n'écrit pas dans les colis du jeu fourni.

Les vérifications précédentes ont exercé les transitions SQL, la conservation
de localisation, les conflits de versions et les protections du planning et
des référentiels. Le vérificateur du parcours complète ces contrôles sur
Fabric avec les fixtures, sans valider une connexion employé interactive.
Les ADR restent `proposed`.
