









SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;

DECLARE @Expediteurs TABLE ([Numero] INT PRIMARY KEY, [Id] INT NOT NULL);
DECLARE @Entrepots TABLE ([Numero] INT PRIMARY KEY, [Id] INT NOT NULL);
DECLARE @Camions TABLE ([Numero] INT PRIMARY KEY, [Id] INT NOT NULL);
DECLARE @Colis TABLE ([Numero] INT PRIMARY KEY, [Id] INT NOT NULL, [DateEnregistrement] DATETIME2(7) NOT NULL);
DECLARE @Villes TABLE ([Numero] INT PRIMARY KEY, [C23] NVARCHAR(100), [C22] NVARCHAR(20), [Secteur] INT NOT NULL);
-- Secteurs : 0 Paris, 1 Lyon, 2 Marseille, 3 Tours, 4 Bourges, 5 Issy-les-Moulineaux.
INSERT INTO @Villes VALUES
	(0,N'Paris',N'75001',0),(6,N'Saint-Denis',N'93200',0),(12,N'Aubervilliers',N'93300',0),
	(18,N'Pantin',N'93500',0),(24,N'Bobigny',N'93000',0),(30,N'Drancy',N'93700',0),
	(36,N'Montreuil',N'93100',0),(42,N'Vincennes',N'94300',0),(48,N'Saint-Mande',N'94160',0),(54,N'Bagnolet',N'93170',0),
	(1,N'Lyon',N'69001',1),(7,N'Villeurbanne',N'69100',1),(13,N'Bron',N'69500',1),
	(19,N'Venissieux',N'69200',1),(25,N'Caluire-et-Cuire',N'69300',1),(31,N'Ecully',N'69130',1),
	(37,N'Tassin-la-Demi-Lune',N'69160',1),(43,N'Oullins-Pierre-Benite',N'69600',1),(49,N'Saint-Priest',N'69800',1),(55,N'Decines-Charpieu',N'69150',1),
	(2,N'Marseille',N'13001',2),(8,N'Aubagne',N'13400',2),(14,N'Allauch',N'13190',2),
	(20,N'Plan-de-Cuques',N'13380',2),(26,N'La Penne-sur-Huveaune',N'13821',2),(32,N'Cassis',N'13260',2),
	(38,N'Carnoux-en-Provence',N'13470',2),(44,N'Roquefort-la-Bedoule',N'13830',2),(50,N'Gemenos',N'13420',2),(56,N'Septemes-les-Vallons',N'13240',2),
	(3,N'Tours',N'37000',3),(9,N'Joue-les-Tours',N'37300',3),(15,N'Saint-Cyr-sur-Loire',N'37540',3),
	(21,N'Saint-Pierre-des-Corps',N'37700',3),(27,N'Saint-Avertin',N'37550',3),(33,N'Chambray-les-Tours',N'37170',3),
	(39,N'La Riche',N'37520',3),(45,N'Fondettes',N'37230',3),(51,N'Ballan-Mire',N'37510',3),(57,N'Montlouis-sur-Loire',N'37270',3),
	(4,N'Bourges',N'18000',4),(10,N'Saint-Doulchard',N'18230',4),(16,N'Saint-Germain-du-Puy',N'18390',4),
	(22,N'Trouy',N'18570',4),(28,N'La Chapelle-Saint-Ursin',N'18570',4),(34,N'Le Subdray',N'18570',4),
	(40,N'Marmagne',N'18500',4),(46,N'Mehun-sur-Yevre',N'18500',4),(52,N'Fussy',N'18110',4),(58,N'Plaimpied-Givaudins',N'18340',4),
	(5,N'Issy-les-Moulineaux',N'92130',5),(11,N'Vanves',N'92170',5),(17,N'Malakoff',N'92240',5),
	(23,N'Clamart',N'92140',5),(29,N'Meudon',N'92190',5),(35,N'Boulogne-Billancourt',N'92100',5),
	(41,N'Sevres',N'92310',5),(47,N'Chaville',N'92370',5),(53,N'Chatillon',N'92320',5),(59,N'Le Plessis-Robinson',N'92350',5);

DECLARE @NomsExpediteurs TABLE ([Numero] INT PRIMARY KEY, [C02] NVARCHAR(200) NOT NULL);
INSERT INTO @NomsExpediteurs ([Numero], [C02]) VALUES
	(1, N'Amazon'), (2, N'Decathlon'), (3, N'IKEA'), (4, N'Fnac'), (5, N'Carrefour'),
	(6, N'Leclerc'), (7, N'Auchan'), (8, N'Leroy Merlin'), (9, N'Sephora'), (10, N'Zara'),
	(11, N'Adidas'), (12, N'Nike'), (13, N'Apple'), (14, N'Samsung'), (15, N'Sony'),
	(16, N'Microsoft'), (17, N'Nintendo'), (18, N'Boulanger'), (19, N'Darty'), (20, N'Cdiscount'),
	(21, N'Vente-unique'), (22, N'La Redoute'), (23, N'Kiabi'), (24, N'Damart'), (25, N'Vertbaudet'),
	(26, N'Maisons du Monde'), (27, N'Conforama'), (28, N'Castorama'), (29, N'Brico Depot'), (30, N'Bricorama'),
	(31, N'Picard'), (32, N'Monoprix'), (33, N'Intermarche'), (34, N'Systeme U'), (35, N'Lidl'),
	(36, N'Aldi'), (37, N'Naturalia'), (38, N'Jules'), (39, N'Celio'), (40, N'Lacoste'),
	(41, N'Puma'), (42, N'Reebok'), (43, N'LEGO'), (44, N'Hasbro'), (45, N'Mattel'),
	(46, N'Dyson'), (47, N'Philips'), (48, N'Tefal'), (49, N'Bosch'), (50, N'Nespresso');

DECLARE @Magasins TABLE ([Numero] INT PRIMARY KEY, [Enseigne] NVARCHAR(100) NOT NULL, [C05] NVARCHAR(30) NULL);
INSERT INTO @Magasins ([Numero], [Enseigne]) VALUES
	(0, N'Boulanger'), (1, N'Decathlon'), (2, N'Fnac'), (3, N'Sephora'),
	(4, N'Leroy Merlin'), (5, N'Carrefour'), (6, N'Kiabi'), (7, N'Darty'),
	(8, N'Monoprix'), (9, N'Maisons du Monde'), (10, N'IKEA'), (11, N'Zara'),
	(12, N'Jules'), (13, N'Celio'), (14, N'Castorama'), (15, N'Bricorama'),
	(16, N'Naturalia'), (17, N'Picard'), (18, N'Lacoste'), (19, N'Nespresso');

UPDATE @Magasins
SET [C05] = CONCAT(N'+330', RIGHT(CONCAT(N'00000000', (CHECKSUM(NEWID()) & 2147483647) % 100000000), 8));

BEGIN TRY
	BEGIN TRANSACTION;

	
	IF EXISTS (SELECT 1 FROM [dbo].[Expediteurs] WITH (UPDLOCK, HOLDLOCK)
		WHERE [C06] LIKE N'logistique-test-expediteur-%@example.invalid')
		THROW 50100, N'Jeu de test deja present : chargement annule.', 1;

	INSERT INTO @Entrepots ([Numero], [Id])
	SELECT v.[Numero], e.[Id]
	FROM (VALUES (0,N'Paris'), (1,N'Lyon'), (2,N'Marseille'), (3,N'Tours'),
		(4,N'Bourges'), (5,N'Issy-les-Moulineaux')) v ([Numero], [Ville])
	JOIN [dbo].[Entrepots] e WITH (UPDLOCK, HOLDLOCK)
		ON e.[C02] IN (CONCAT(N'Entrepot ',v.[Ville]), CONCAT(N'Entrepot test ',v.[Ville])) AND e.[C23] = v.[Ville];
	IF (SELECT COUNT(*) FROM @Entrepots) <> 6
		THROW 50108, N'Entrepots incomplets : executer d abord 1_Entrepots_Camions.sql.', 1;

	DECLARE @Numero INT = 0, @IndexCamion INT, @NombreCamions INT = 0;
	WHILE @Numero < 6
	BEGIN
		SET @IndexCamion = 1;
		WHILE @IndexCamion <= CASE WHEN @Numero = 0 THEN 5 ELSE 2 + @Numero % 4 END
		BEGIN
			INSERT INTO @Camions ([Numero], [Id])
			SELECT @NombreCamions, c.[Id]
			FROM [dbo].[Camions] c WITH (UPDLOCK, HOLDLOCK)
			JOIN @Entrepots e ON e.[Id] = c.[EntrepotRattachementId] AND e.[Numero] = @Numero
			WHERE c.[C03] = CONCAT(N'GA-', RIGHT(CONCAT(N'000', @NombreCamions + 1), 3), N'-AA');
			SET @NombreCamions += 1;
			SET @IndexCamion += 1;
		END;
		SET @Numero += 1;
	END;
	IF (SELECT COUNT(*) FROM @Camions) <> 22
		THROW 50109, N'Camions incomplets : executer d abord 1_Entrepots_Camions.sql.', 1;

	SET @Numero = 1;
	WHILE @Numero <= 50
	BEGIN
		INSERT INTO [dbo].[Expediteurs] ([C02], [C06], [C21], [C22], [C23], [C24])
		SELECT n.[C02],
			CONCAT(N'logistique-test-expediteur-', @Numero, N'@example.invalid'),
			CONCAT(@Numero, N' rue des exemples'), v.[C22], v.[C23], N'France'
		FROM @Villes v
		JOIN @NomsExpediteurs n ON n.[Numero] = @Numero
		WHERE v.[Numero] = ((@Numero - 1) * 7) % 60;

		INSERT INTO @Expediteurs ([Numero], [Id]) VALUES (@Numero, CONVERT(INT, SCOPE_IDENTITY()));
		SET @Numero += 1;
	END;

	SET @Numero = 1;
	WHILE @Numero <= 1000
	BEGIN
		INSERT INTO [dbo].[Colis] (
			[ExpediteurId], [C08], [C09], [C10], [C11],
			[C12], [C13], [C14], [C15],
			[C16], [C17], [C18]
		)
		SELECT e.[Id], 10 + (@Numero % 91), 10 + ((@Numero * 3) % 61),
			5 + ((@Numero * 7) % 46), CONVERT(DECIMAL(10,3), 0.1 + ((@Numero * 17) % 3000) / 100.0),
			CONCAT(m.[Enseigne], N' ', v.[C23]), m.[C05],
			N'client@r4tcolisexpress.com',
			CONCAT(v.[Numero] + 1, N' avenue des exemples'), v.[C22], v.[C23], N'France'
		FROM @Expediteurs e
		JOIN @Magasins m ON m.[Numero] = (@Numero - 1) % 20
		JOIN @Villes v ON v.[Numero] = (@Numero - 1) % 60
		WHERE e.[Numero] = ((@Numero - 1) % 50) + 1;

		INSERT INTO @Colis ([Numero], [Id], [DateEnregistrement])
		VALUES (@Numero, CONVERT(INT, SCOPE_IDENTITY()),
			DATEADD(MINUTE, (((@Numero - 1) / 5) * 37) % 600,
				DATEADD(DAY, (@Numero - 1) % 5, CONVERT(DATETIME2(7), '2026-12-10T08:00:00', 126))));
		SET @Numero += 1;
	END;


	DECLARE @FinObservation DATETIME2(7) = '2026-12-15T00:00:00';
	DECLARE @Parcours TABLE (
		[Scenario] INT, [Rang] INT, [Heures] INT, [Etat] NVARCHAR(30), [Commentaire] NVARCHAR(500),
		PRIMARY KEY ([Scenario], [Rang])
	);
	-- Delais depuis l'enregistrement ; le scenario 4 reste en attente de prise en charge.
	INSERT INTO @Parcours VALUES
		(0,1,6,N'EnTransit',NULL), (0,2,12,N'EnLivraison',NULL), (0,3,18,N'Livre',NULL),
		(1,1,8,N'EnTransit',NULL), (1,2,24,N'EnLivraison',NULL), (1,3,30,N'Livre',NULL),
		(2,1,12,N'EnTransit',NULL), (2,2,36,N'EnLivraison',NULL), (2,3,50,N'Livre',NULL),
		(3,1,24,N'EnTransit',NULL), (3,2,48,N'EnLivraison',NULL), (3,3,72,N'Livre',NULL),
		(5,1,10,N'EnTransit',N'Acheminement en cours'),
		(6,1,6,N'EnTransit',NULL), (6,2,18,N'EnLivraison',N'Premiere mise en livraison'),
		(6,3,24,N'EnTransit',N'Destinataire absent : retour au depot, nouvelle livraison a programmer'),
		(6,4,42,N'EnLivraison',N'Deuxieme mise en livraison'), (6,5,50,N'Livre',N'Livre apres nouvelle presentation'),
		(7,1,6,N'EnTransit',NULL), (7,2,20,N'Perdu',N'Colis declare perdu apres recherche'),
		(8,1,6,N'EnTransit',NULL), (8,2,18,N'EnLivraison',NULL),
		(8,3,30,N'Retourne',N'Retour expediteur apres refus du destinataire'),
		(9,1,4,N'Annule',N'Annulation demandee avant prise en charge');

	DECLARE @Evenements TABLE (
		[ColisId] INT, [Rang] INT, [DateEvenement] DATETIME2(7), [Etat] NVARCHAR(30),
		[EntrepotId] INT, [CamionId] INT, [Commentaire] NVARCHAR(500),
		PRIMARY KEY ([ColisId], [Rang])
	);
	INSERT INTO @Evenements
	SELECT j.[Id], p.[Rang], DATEADD(HOUR,p.[Heures],j.[DateEnregistrement]), p.[Etat],
		CASE WHEN p.[Etat]=N'EnTransit' THEN e.[Id] END,
		CASE WHEN p.[Etat]=N'EnLivraison' THEN choix.[Id] END, p.[Commentaire]
	FROM @Colis j
	JOIN @Parcours p ON p.[Scenario]=((j.[Numero]-1)/5)%10
	JOIN [dbo].[Colis] c ON c.[Id]=j.[Id]
	JOIN @Villes v ON v.[C23]=c.[C17] AND v.[C22]=c.[C16]
	JOIN @Entrepots e ON e.[Numero]=v.[Secteur]
	CROSS APPLY (
		SELECT flotte.[Id], ROW_NUMBER() OVER (ORDER BY ca.[Numero])-1 AS [Rang], COUNT(*) OVER () AS [Nombre]
		FROM @Camions ca JOIN [dbo].[Camions] flotte ON flotte.[Id]=ca.[Id]
		WHERE flotte.[EntrepotRattachementId]=e.[Id]
	) choix
	WHERE choix.[Rang]=((j.[Numero]-1)/6)%choix.[Nombre]
		AND DATEADD(HOUR,p.[Heures],j.[DateEnregistrement])<@FinObservation;

	UPDATE h SET [C28]=j.[DateEnregistrement]
	FROM [dbo].[HistoriqueColis] h JOIN @Colis j ON j.[Id]=h.[ColisId];

	DECLARE @Rang INT=1;
	WHILE @Rang<=5
	BEGIN
		UPDATE c SET [C19]=e.[Etat], [EntrepotId]=e.[EntrepotId], [CamionId]=e.[CamionId]
		FROM [dbo].[Colis] c JOIN @Evenements e ON e.[ColisId]=c.[Id] AND e.[Rang]=@Rang;

		-- Le declencheur cree l'evenement ; seule sa date de simulation est substituee.
		UPDATE h SET [C28]=e.[DateEvenement], [C29]=e.[Commentaire]
		FROM @Evenements e
		CROSS APPLY (
			SELECT TOP(1) [Id] FROM [dbo].[HistoriqueColis] WHERE [ColisId]=e.[ColisId] ORDER BY [Id] DESC
		) dernier
		JOIN [dbo].[HistoriqueColis] h ON h.[Id]=dernier.[Id]
		WHERE e.[Rang]=@Rang;
		SET @Rang+=1;
	END;

	IF (SELECT COUNT(*) FROM [dbo].[HistoriqueColis] h JOIN @Colis j ON j.[Id]=h.[ColisId])
			<>1000+(SELECT COUNT(*) FROM @Evenements)
		OR EXISTS (
			SELECT 1 FROM [dbo].[HistoriqueColis] h JOIN @Colis j ON j.[Id]=h.[ColisId]
			WHERE h.[C28]<'20261210' OR h.[C28]>=@FinObservation
		)
		THROW 50107, N'Historique B2B incomplet ou hors periode : chargement annule.', 1;

	IF (SELECT COUNT(*) FROM @Expediteurs) <> 50 OR (SELECT COUNT(*) FROM @Colis) <> 1000
		OR (SELECT COUNT(*) FROM @Entrepots) <> 6 OR (SELECT COUNT(*) FROM @Camions) <> 22
		THROW 50101, N'Nombre de lignes generees incorrect : chargement annule.', 1;

	COMMIT TRANSACTION;

	SELECT N'Expediteurs crees' AS [Element], COUNT(*) AS [Nombre] FROM @Expediteurs
	UNION ALL SELECT N'Colis crees', COUNT(*) FROM @Colis
	UNION ALL SELECT N'Evenements crees', COUNT(*)
	FROM [dbo].[HistoriqueColis] h JOIN @Colis j ON j.[Id] = h.[ColisId];

	SELECT c.[C19], COUNT(*) AS [Nombre]
	FROM [dbo].[Colis] c JOIN @Colis j ON j.[Id] = c.[Id]
	GROUP BY c.[C19] ORDER BY c.[C19];
END TRY
BEGIN CATCH
	IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
	THROW;
END CATCH;
