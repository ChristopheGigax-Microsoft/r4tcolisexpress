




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
DECLARE @Colis TABLE ([Numero] INT PRIMARY KEY, [Id] INT NOT NULL);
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

INSERT INTO @Destinataires ([Numero], [C02], [C21], [C22], [C23], [C24], [C06]) VALUES
	(0, N'Boutique du Canal', N'1 Example Street', N'1000', N'Bruxelles', N'Belgique', N'logistique-test-international-1@example.invalid'),
	(1, N'Maison des Montagnes', N'2 Example Street', N'1201', N'Geneve', N'Suisse', N'logistique-test-international-2@example.invalid'),
	(2, N'Nordlicht Markt', N'3 Example Street', N'10115', N'Berlin', N'Allemagne', N'logistique-test-international-3@example.invalid'),
	(3, N'Casa del Sol', N'4 Example Street', N'28001', N'Madrid', N'Espagne', N'logistique-test-international-4@example.invalid'),
	(4, N'Bottega della Luna', N'5 Example Street', N'20121', N'Milan', N'Italie', N'logistique-test-international-5@example.invalid'),
	(5, N'Harbour Lantern Shop', N'6 Example Street', N'SW1A 1AA', N'Londres', N'Royaume-Uni', N'logistique-test-international-6@example.invalid'),
	(6, N'Canal House Goods', N'7 Example Street', N'1012 AB', N'Amsterdam', N'Pays-Bas', N'logistique-test-international-7@example.invalid'),
	(7, N'Loja do Horizonte', N'8 Example Street', N'1100-001', N'Lisbonne', N'Portugal', N'logistique-test-international-8@example.invalid'),
	(8, N'Maison des Erables', N'9 Example Street', N'H2X 1Y4', N'Montreal', N'Canada', N'logistique-test-international-9@example.invalid'),
	(9, N'Northern Star Goods', N'10 Example Street', N'10001', N'New York', N'Etats-Unis', N'logistique-test-international-10@example.invalid');

UPDATE @Destinataires
SET [C05] = CONCAT(N'+330', RIGHT(CONCAT(N'00000000', (CHECKSUM(NEWID()) & 2147483647) % 100000000), 8));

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
		WHERE ([C18] <> N'France' AND [C15] LIKE N'% Example Street')
					OR [C14] LIKE N'logistique-test-international-%@example.invalid')
		THROW 50103, N'Jeu international deja present : chargement annule.', 1;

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

	-- Conserver les indices du lot d'origine pour ses dimensions, etats et affectations.
	SET @Numero = 201;
	WHILE @Numero <= 300
	BEGIN
		INSERT INTO [dbo].[Colis] (
			[ExpediteurId], [C08], [C09], [C10], [C11],
			[C12], [C13], [C14], [C15],
			[C16], [C17], [C18]
		)
		SELECT e.[Id],
			10 + (@Numero % 91),
			10 + ((@Numero * 3) % 61),
			5 + ((@Numero * 7) % 46),
			CONVERT(DECIMAL(10,3), 0.1 + ((@Numero * 17) % 3000) / 100.0),
			d.[C02], d.[C05], N'client@r4tcolisexpress.com',
			d.[C21], d.[C22], d.[C23], d.[C24]
		FROM @Expediteurs e
		JOIN @Destinataires d ON d.[Numero] = (@Numero - 1) % 10
		WHERE e.[Numero] = ((@Numero - 1) % 50) + 1;

		INSERT INTO @Colis ([Numero], [Id]) VALUES (@Numero, CONVERT(INT, SCOPE_IDENTITY()));
		SET @Numero += 1;
	END;

	UPDATE c SET [C19] = N'EnTransit', [EntrepotId] = e.[Id]
	FROM [dbo].[Colis] c JOIN @Colis j ON j.[Id] = c.[Id]
	JOIN @Entrepots e ON e.[Numero] = (j.[Numero]-1)%6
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

	IF (SELECT COUNT(*) FROM @Colis) <> 100
		OR (SELECT COUNT(*) FROM @Colis j JOIN [dbo].[Colis] c ON c.[Id] = j.[Id]
			WHERE c.[C18] <> N'France' AND c.[C08] <= 100 AND c.[C09] <= 100 AND c.[C10] <= 100) <> 100
		THROW 50106, N'Jeu international incomplet : chargement annule.', 1;

	COMMIT TRANSACTION;

	SELECT N'Colis internationaux' AS [Element], COUNT(*) AS [Nombre] FROM @Colis
	UNION ALL SELECT N'Evenements crees pour les nouveaux colis', COUNT(*) FROM [dbo].[HistoriqueColis] h JOIN @Colis j ON j.[Id] = h.[ColisId];
END TRY
BEGIN CATCH
	IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
	THROW;
END CATCH;
