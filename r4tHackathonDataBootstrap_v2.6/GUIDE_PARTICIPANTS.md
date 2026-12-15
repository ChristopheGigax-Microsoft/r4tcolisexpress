# Guide participant
## Objectif

Vous disposez d'une base de données fictive d'une entreprise de livraison. Votre défi : explorer les données et aider le Data Agent à comprendre leur sens pour répondre correctement aux questions métier.

Les colonnes métier ont volontairement des noms techniques comme `C02` ou `C19`. Les exemples ci-dessous expliquent uniquement les paramètres nécessaires aux opérations proposées ; ils ne constituent pas le corrigé complet du modèle.

## Avant de commencer

- Pour essayer les procédures, connectez-vous à la **base SQL transactionnelle** avec un outil SQL et un compte disposant des droits d'exécution. Un éventuel endpoint analytique peut avoir un délai de réplication et ne permet pas nécessairement les écritures.
- Les exemples suivants **ajoutent ou modifient réellement des données**. Chaque appel répété peut créer de nouvelles données.

## 1. Créer un expéditeur

Exécutez cette procédure dans votre outil SQL :

```sql
EXEC dbo.CreerExpediteur
	@C02 = N'Expediteur fictif',       -- nom
	@C21 = N'1 rue fictive',           -- adresse
	@C22 = N'75001',                   -- code postal
	@C23 = N'Paris',                    -- ville
	@C24 = N'France',                   -- pays
	@C05 = N'+33000000001',             -- telephone, facultatif
	@C06 = N'expediteur@example.invalid'; -- courriel, facultatif
```

La procédure renvoie une ligne contenant **`Id`**. Notez cette valeur : elle sera nécessaire pour créer un colis. Nom et adresse sont obligatoires ; téléphone et courriel peuvent être omis. La procédure peut créer une entreprise ou un particulier et ne recherche pas de doublon.

## 2. Créer un colis

Remplacez `123` par l'**Id de l'expéditeur** obtenu à l'étape précédente, puis exécutez :

```sql
EXEC dbo.CreerColis
	@ExpediteurId = 123,
	@C08 = 30,                         -- longueur, en cm
	@C09 = 20,                         -- largeur, en cm
	@C10 = 10,                         -- hauteur, en cm
	@C11 = 2.5,                        -- poids, en kg
	@C12 = N'Destinataire fictif',     -- nom du destinataire
	@C15 = N'2 rue fictive',           -- adresse du destinataire
	@C16 = N'75001',                   -- code postal
	@C17 = N'Paris',                    -- ville
	@C18 = N'France';                   -- pays
```

La procédure renvoie **`Id`** (identifiant du colis) et **`C01`** (numéro de suivi). Notez l'`Id` pour l'étape suivante. Le colis commence à l'état `Enregistre` et son premier événement est créé automatiquement. Son courriel destinataire est fixé à `client@r4tcolisexpress.com` : ne l'utilisez pas pour envoyer des messages.

Le téléphone destinataire (`@C13`) et la localisation initiale (`@EntrepotId` ou `@CamionId`) sont facultatifs. Les deux localisations ne peuvent pas être renseignées en même temps. Les dimensions et le poids doivent être strictement positifs.

## 3. Mettre à jour le suivi

Remplacez `456` par l'**Id du colis** obtenu à l'étape précédente :

```sql
EXEC dbo.MettreAJourSuiviColis
	@ColisId = 456,
	@C19 = N'EnTransit',
	@C29 = N'Pris en charge';
```

Cet appel passe le nouveau colis de `Enregistre` à `EnTransit` et ajoute un événement à son historique. Les changements d'état sont contrôlés : une transition interdite renvoie une erreur. `@C29` est un commentaire facultatif.

**Attention aux localisations :** si `@EntrepotId` et `@CamionId` sont omis, leur valeur est effacée. Pour conserver ou préciser une localisation, fournissez l'identifiant approprié ; ne renseignez jamais les deux à la fois.

## 4. Explorer avec le Data Agent

Essayez par exemple : « Combien de colis sont actuellement en transit ? » ou « Quels colis ont été enregistrés le 14 décembre 2026 ? » Comparez les réponses aux données disponibles et enrichissez progressivement les instructions du Data Agent lorsque certains noms ou règles ne sont pas compris.