# Dictionnaire complet

Les identifiants Id et les colonnes de liaison *Id sont volontairement conservés. Les Cxx sont stables et globaux : un même nom d'origine garde le même code dans toutes les tables. Ne pas importer ce corrigé comme objet SQL ni l'inclure dans le DACPAC.

## dbo.Camions

| Colonne | Sens / nom d'origine | Type, nullabilité, défaut d'origine |
|---|---|---|
| Id | Id | `INT IDENTITY(1,1) NOT NULL` |
| C03 | Immatriculation | `NVARCHAR(30) NOT NULL` |
| C02 | Nom | `NVARCHAR(100) NULL` |
| EntrepotRattachementId | EntrepotRattachementId | `INT NULL` |

## dbo.Chauffeurs

| Colonne | Sens / nom d'origine | Type, nullabilité, défaut d'origine |
|---|---|---|
| Id | Id | `INT IDENTITY(1,1) NOT NULL` |
| C02 | Nom | `NVARCHAR(100) NOT NULL` |
| C04 | Prenom | `NVARCHAR(100) NOT NULL` |
| C05 | Telephone | `NVARCHAR(30) NOT NULL` |
| C06 | Email | `NVARCHAR(254) NULL` |
| C07 | Actif | `BIT NOT NULL CONSTRAINT [DF_Chauffeurs_Actif] DEFAULT (1)` |

## dbo.Colis

| Colonne | Sens / nom d'origine | Type, nullabilité, défaut d'origine |
|---|---|---|
| Id | Id | `INT IDENTITY(1,1) NOT NULL` |
| C01 | NumeroSuivi | `UNIQUEIDENTIFIER NOT NULL CONSTRAINT [DF_Colis_NumeroSuivi] DEFAULT (NEWID())` |
| ExpediteurId | ExpediteurId | `INT NOT NULL` |
| EntrepotId | EntrepotId | `INT NULL` |
| CamionId | CamionId | `INT NULL` |
| C08 | LongueurCm | `DECIMAL(10,2) NOT NULL` |
| C09 | LargeurCm | `DECIMAL(10,2) NOT NULL` |
| C10 | HauteurCm | `DECIMAL(10,2) NOT NULL` |
| C11 | PoidsKg | `DECIMAL(10,3) NOT NULL` |
| C12 | NomDestinataire | `NVARCHAR(200) NOT NULL` |
| C13 | TelephoneDestinataire | `NVARCHAR(30) NULL` |
| C14 | EmailDestinataire | `NVARCHAR(254) NULL` |
| C15 | AdresseDestinataire | `NVARCHAR(255) NOT NULL` |
| C16 | CodePostalDestinataire | `NVARCHAR(20) NOT NULL` |
| C17 | VilleDestinataire | `NVARCHAR(100) NOT NULL` |
| C18 | PaysDestinataire | `NVARCHAR(100) NOT NULL` |
| C19 | Etat | `NVARCHAR(30) NOT NULL CONSTRAINT [DF_Colis_Etat] DEFAULT (N'Enregistre')` |

## dbo.ColisTournees

| Colonne | Sens / nom d'origine | Type, nullabilité, défaut d'origine |
|---|---|---|
| Id | Id | `INT IDENTITY(1,1) NOT NULL` |
| ColisId | ColisId | `INT NOT NULL` |
| TourneeId | TourneeId | `INT NOT NULL` |
| EtapeCollecteId | EtapeCollecteId | `INT NULL` |
| EtapeLivraisonId | EtapeLivraisonId | `INT NULL` |
| C20 | DateAffectation | `DATETIME2(7) NOT NULL CONSTRAINT [DF_ColisTournees_DateAffectation] DEFAULT (SYSUTCDATETIME())` |

## dbo.Entrepots

| Colonne | Sens / nom d'origine | Type, nullabilité, défaut d'origine |
|---|---|---|
| Id | Id | `INT IDENTITY(1,1) NOT NULL` |
| C02 | Nom | `NVARCHAR(200) NOT NULL` |
| C21 | Adresse | `NVARCHAR(255) NOT NULL` |
| C22 | CodePostal | `NVARCHAR(20) NOT NULL` |
| C23 | Ville | `NVARCHAR(100) NOT NULL` |
| C24 | Pays | `NVARCHAR(100) NOT NULL` |

## dbo.EtapesTournee

| Colonne | Sens / nom d'origine | Type, nullabilité, défaut d'origine |
|---|---|---|
| Id | Id | `INT IDENTITY(1,1) NOT NULL` |
| TourneeId | TourneeId | `INT NOT NULL` |
| C25 | Ordre | `INT NOT NULL` |
| C26 | TypeEtape | `NVARCHAR(30) NOT NULL` |
| C21 | Adresse | `NVARCHAR(255) NOT NULL` |
| C22 | CodePostal | `NVARCHAR(20) NOT NULL` |
| C23 | Ville | `NVARCHAR(100) NOT NULL` |
| C24 | Pays | `NVARCHAR(100) NOT NULL` |
| C27 | DateArriveePrevue | `DATETIME2(7) NULL` |

## dbo.Expediteurs

| Colonne | Sens / nom d'origine | Type, nullabilité, défaut d'origine |
|---|---|---|
| Id | Id | `INT IDENTITY(1,1) NOT NULL` |
| C02 | Nom | `NVARCHAR(200) NOT NULL` |
| C05 | Telephone | `NVARCHAR(30) NULL` |
| C06 | Email | `NVARCHAR(254) NULL` |
| C21 | Adresse | `NVARCHAR(255) NOT NULL` |
| C22 | CodePostal | `NVARCHAR(20) NOT NULL` |
| C23 | Ville | `NVARCHAR(100) NOT NULL` |
| C24 | Pays | `NVARCHAR(100) NOT NULL` |

## dbo.HistoriqueColis

| Colonne | Sens / nom d'origine | Type, nullabilité, défaut d'origine |
|---|---|---|
| Id | Id | `BIGINT IDENTITY(1,1) NOT NULL` |
| ColisId | ColisId | `INT NOT NULL` |
| C28 | DateEvenement | `DATETIME2(7) NOT NULL CONSTRAINT [DF_HistoriqueColis_DateEvenement] DEFAULT (SYSUTCDATETIME())` |
| C19 | Etat | `NVARCHAR(30) NOT NULL` |
| EntrepotId | EntrepotId | `INT NULL` |
| CamionId | CamionId | `INT NULL` |
| C29 | Commentaire | `NVARCHAR(500) NULL` |

## dbo.PreuvesLivraison

| Colonne | Sens / nom d'origine | Type, nullabilité, défaut d'origine |
|---|---|---|
| Id | Id | `INT IDENTITY(1,1) NOT NULL` |
| TentativeLivraisonId | TentativeLivraisonId | `INT NOT NULL` |
| C30 | DatePreuve | `DATETIME2(7) NOT NULL CONSTRAINT [DF_PreuvesLivraison_DatePreuve] DEFAULT (SYSUTCDATETIME())` |
| C31 | NomReceptionnaire | `NVARCHAR(200) NOT NULL` |
| C32 | ReferenceSignature | `NVARCHAR(500) NULL` |
| C33 | ReferencePhoto | `NVARCHAR(500) NULL` |

## dbo.TentativesLivraison

| Colonne | Sens / nom d'origine | Type, nullabilité, défaut d'origine |
|---|---|---|
| Id | Id | `INT IDENTITY(1,1) NOT NULL` |
| ColisTourneeId | ColisTourneeId | `INT NOT NULL` |
| C34 | DateTentative | `DATETIME2(7) NOT NULL CONSTRAINT [DF_TentativesLivraison_DateTentative] DEFAULT (SYSUTCDATETIME())` |
| C35 | Resultat | `NVARCHAR(30) NOT NULL` |
| C29 | Commentaire | `NVARCHAR(500) NULL` |

## dbo.Tournees

| Colonne | Sens / nom d'origine | Type, nullabilité, défaut d'origine |
|---|---|---|
| Id | Id | `INT IDENTITY(1,1) NOT NULL` |
| ChauffeurId | ChauffeurId | `INT NOT NULL` |
| CamionId | CamionId | `INT NOT NULL` |
| EntrepotDepartId | EntrepotDepartId | `INT NULL` |
| C36 | DateDepartPrevue | `DATETIME2(7) NOT NULL` |
| C37 | DateFinPrevue | `DATETIME2(7) NULL` |
| C38 | DateDepartReelle | `DATETIME2(7) NULL` |
| C39 | DateFinReelle | `DATETIME2(7) NULL` |
| C19 | Etat | `NVARCHAR(30) NOT NULL CONSTRAINT [DF_Tournees_Etat] DEFAULT (N'Planifiee')` |
