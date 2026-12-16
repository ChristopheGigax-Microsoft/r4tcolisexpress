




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
DECLARE @Destinataires TABLE (
	[Numero] INT PRIMARY KEY,
	[C02] NVARCHAR(200) NOT NULL,
	[C21] NVARCHAR(255) NOT NULL,
	[C22] NVARCHAR(20) NOT NULL,
	[C23] NVARCHAR(100) NOT NULL,
	[C24] NVARCHAR(100) NOT NULL,
	[C06] NVARCHAR(254) NOT NULL,
	[C05] NVARCHAR(30) NULL
);

INSERT INTO @Destinataires ([Numero], [C02], [C21], [C22], [C23], [C24], [C06], [C05]) VALUES
	(10, N'L Atelier Paris', N'1 rue des grandes caisses', N'75001', N'Paris', N'France', N'logistique-test-volumineux-1@example.invalid', N'+33000000001'),
	(11, N'La Grande Maison Lyon', N'2 rue des grandes caisses', N'69001', N'Lyon', N'France', N'logistique-test-volumineux-2@example.invalid', N'+33000000002'),
	(12, N'La Boussole Marseille', N'3 rue des grandes caisses', N'13001', N'Marseille', N'France', N'logistique-test-volumineux-3@example.invalid', N'+33000000003'),
	(13, N'Le Grand Comptoir Tours', N'4 rue des grandes caisses', N'37000', N'Tours', N'France', N'logistique-test-volumineux-4@example.invalid', N'+33000000004'),
	(14, N'La Fabrique Bourges', N'5 rue des grandes caisses', N'18000', N'Bourges', N'France', N'logistique-test-volumineux-5@example.invalid', N'+33000000005'),
	(15, N'Le Grand Magasin Issy-les-Moulineaux', N'6 rue des grandes caisses', N'92130', N'Issy-les-Moulineaux', N'France', N'logistique-test-volumineux-6@example.invalid', N'+33000000006'),
	(16, N'Les Ateliers Saint-Denis', N'7 rue des grandes caisses', N'93200', N'Saint-Denis', N'France', N'logistique-test-volumineux-7@example.invalid', N'+33000000007'),
	(17, N'La Grande Boutique Villeurbanne', N'8 rue des grandes caisses', N'69100', N'Villeurbanne', N'France', N'logistique-test-volumineux-8@example.invalid', N'+33000000008'),
	(18, N'Le Comptoir Aubagne', N'9 rue des grandes caisses', N'13400', N'Aubagne', N'France', N'logistique-test-volumineux-9@example.invalid', N'+33000000009'),
	(19, N'La Maison Joue-les-Tours', N'10 rue des grandes caisses', N'37300', N'Joue-les-Tours', N'France', N'logistique-test-volumineux-10@example.invalid', N'+33000000010');

BEGIN TRY
	BEGIN TRANSACTION;

	
	INSERT INTO @Expediteurs ([Numero], [Id])
	SELECT n.[Numero], e.[Id]
	FROM (VALUES
		(1),(2),(3),(4),(5),(6),(7),(8),(9),(10),
		(11),(12),(13),(14),(15),(16),(17),(18),(19),(20),
		(21),(22),(23),(24),(25),(26),(27),(28),(29),(30),
		(31),(32),(33),(34),(35),(36),(37),(38),(39),(40),
		(41),(42),(43),(44),(45),(46),(47),(48),(49),(50)
	) n ([Numero])
	JOIN [dbo].[Expediteurs] e WITH (UPDLOCK, HOLDLOCK)
		ON e.[C06] = CONCAT(N'logistique-test-expediteur-', n.[Numero], N'@example.invalid');

	IF (SELECT COUNT(*) FROM @Expediteurs) <> 50
		THROW 50102, N'Jeu initial incomplet : executer d abord 2_ColisB2B.sql.', 1;

	IF EXISTS (SELECT 1 FROM [dbo].[Colis] WITH (UPDLOCK, HOLDLOCK)
		WHERE [C15] LIKE N'% rue des grandes caisses'
					OR [C14] LIKE N'logistique-test-volumineux-%@example.invalid')
		THROW 50103, N'Jeu grands colis deja present : chargement annule.', 1;

	INSERT INTO @Entrepots ([Numero], [Id])
	SELECT v.[Numero], e.[Id]
	FROM (VALUES (0,N'Paris'), (1,N'Lyon'), (2,N'Marseille'), (3,N'Tours'),
		(4,N'Bourges'), (5,N'Issy-les-Moulineaux')) v ([Numero], [C23])
	JOIN [dbo].[Entrepots] e ON e.[C02] IN (CONCAT(N'Entrepot ', v.[C23]), CONCAT(N'Entrepot test ', v.[C23])) AND e.[C23] = v.[C23];

	IF (SELECT COUNT(*) FROM @Entrepots) <> 6
		THROW 50104, N'Entrepots du jeu initial incomplets : chargement annule.', 1;

	DECLARE @Numero INT = 0, @IndexCamion INT, @NombreCamions INT = 0;
	WHILE @Numero < 6
	BEGIN
		SET @IndexCamion = 1;
		WHILE @IndexCamion <= CASE WHEN @Numero = 0 THEN 5 ELSE 2 + @Numero % 4 END
		BEGIN
			INSERT INTO @Camions ([Numero], [Id])
			SELECT @NombreCamions, c.[Id]
			FROM [dbo].[Camions] c
			JOIN @Entrepots e ON e.[Id] = c.[EntrepotRattachementId] AND e.[Numero] = @Numero
			WHERE c.[C03] = CONCAT(N'GA-', RIGHT(CONCAT(N'000', @NombreCamions + 1), 3), N'-AA');
			SET @NombreCamions += 1;
			SET @IndexCamion += 1;
		END;
		SET @Numero += 1;
	END;
	IF (SELECT COUNT(*) FROM @Camions) <> @NombreCamions
		THROW 50105, N'Camions du jeu initial incomplets : chargement annule.', 1;

	SET @Numero = 1;
	WHILE @Numero <= 200
	BEGIN
		INSERT INTO [dbo].[Colis] (
			[ExpediteurId], [C08], [C09], [C10], [C11],
			[C12], [C13], [C14], [C15],
			[C16], [C17], [C18]
		)
		SELECT e.[Id],
			101 + (@Numero % 100),
			101 + ((@Numero * 3) % 100),
			101 + ((@Numero * 7) % 100),
			CONVERT(DECIMAL(10,3), 20.0 + ((@Numero * 37) % 8000) / 100.0),
			d.[C02], d.[C05], N'client@r4tcolisexpress.com',
			d.[C21], d.[C22], d.[C23], d.[C24]
		FROM @Expediteurs e
		JOIN @Destinataires d ON d.[Numero] = (@Numero - 1) % 10 + 10
		WHERE e.[Numero] = ((@Numero - 1) % 50) + 1;

		INSERT INTO @Colis ([Numero], [Id], [DateEnregistrement])
		VALUES (@Numero, CONVERT(INT, SCOPE_IDENTITY()),
			DATEADD(MINUTE, (((@Numero-1)/5)*37+47)%600,
				DATEADD(DAY, (@Numero+2)%5, CONVERT(DATETIME2(7),'2026-12-10T08:00:00',126))));
		SET @Numero += 1;
	END;

	UPDATE c SET [C19] = N'EnTransit', [EntrepotId] = e.[Id]
	FROM [dbo].[Colis] c JOIN @Colis j ON j.[Id] = c.[Id]
	JOIN @Entrepots e ON e.[Numero] = ((j.[Numero]-1)%10)%6
	WHERE j.[Numero] % 7 IN (1, 2, 3, 4);

	UPDATE c SET [C19] = N'EnLivraison', [EntrepotId] = NULL, [CamionId] = choix.[Id]
	FROM [dbo].[Colis] c JOIN @Colis j ON j.[Id] = c.[Id]
	CROSS APPLY (
		SELECT flotte.[Id], ROW_NUMBER() OVER (ORDER BY ca.[Numero]) - 1 AS [Rang],
			COUNT(*) OVER () AS [Nombre]
		FROM @Camions ca
		JOIN [dbo].[Camions] flotte ON flotte.[Id] = ca.[Id]
		WHERE flotte.[EntrepotRattachementId] = c.[EntrepotId]
	) choix
	WHERE j.[Numero] % 7 IN (2, 3, 4)
		AND choix.[Rang] = ((j.[Numero] - 1) / 6) % choix.[Nombre];

	UPDATE c SET [C19] = N'Livre', [CamionId] = NULL
	FROM [dbo].[Colis] c JOIN @Colis j ON j.[Id] = c.[Id] WHERE j.[Numero] % 7 = 3;
	UPDATE c SET [C19] = N'Retourne', [CamionId] = NULL
	FROM [dbo].[Colis] c JOIN @Colis j ON j.[Id] = c.[Id] WHERE j.[Numero] % 7 = 4;
	UPDATE c SET [C19] = N'Annule'
	FROM [dbo].[Colis] c JOIN @Colis j ON j.[Id] = c.[Id] WHERE j.[Numero] % 7 = 5;
	UPDATE c SET [C19] = N'Perdu'
	FROM [dbo].[Colis] c JOIN @Colis j ON j.[Id] = c.[Id] WHERE j.[Numero] % 7 = 6;

	UPDATE h SET [C28]=DATEADD(HOUR,
		CASE h.[C19] WHEN N'Enregistre' THEN 0 WHEN N'EnTransit' THEN 2
			WHEN N'EnLivraison' THEN 4 WHEN N'Livre' THEN 6 WHEN N'Retourne' THEN 6
			WHEN N'Annule' THEN 3 WHEN N'Perdu' THEN 3 END,j.[DateEnregistrement])
	FROM [dbo].[HistoriqueColis] h JOIN @Colis j ON j.[Id]=h.[ColisId];

	IF EXISTS (
		SELECT 1 FROM (
			SELECT h.[C28],LAG(h.[C28]) OVER (PARTITION BY h.[ColisId] ORDER BY h.[Id]) AS DatePrecedente
			FROM [dbo].[HistoriqueColis] h JOIN @Colis j ON j.[Id]=h.[ColisId]
		) dates
		WHERE [C28]<'20261210' OR [C28]>='20261215' OR [C28]<=DatePrecedente
	)
		THROW 50110, N'Dates grands colis hors periode ou desordonnees : chargement annule.', 1;

	IF (SELECT COUNT(*) FROM @Colis) <> 200
		OR (SELECT COUNT(*) FROM @Colis j JOIN [dbo].[Colis] c ON c.[Id] = j.[Id]
			WHERE c.[C08] > 100 AND c.[C09] > 100 AND c.[C10] > 100 AND c.[C18] = N'France') <> 200
		THROW 50106, N'Jeu grands colis incomplet : chargement annule.', 1;

	COMMIT TRANSACTION;

	SELECT N'Colis volumineux' AS [Element], COUNT(*) AS [Nombre] FROM @Colis
	UNION ALL SELECT N'Evenements crees pour les nouveaux colis', COUNT(*) FROM [dbo].[HistoriqueColis] h JOIN @Colis j ON j.[Id] = h.[ColisId];
END TRY
BEGIN CATCH
	IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
	THROW;
END CATCH;
