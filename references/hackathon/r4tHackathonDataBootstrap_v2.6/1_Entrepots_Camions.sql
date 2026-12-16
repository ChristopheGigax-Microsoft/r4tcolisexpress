SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;

DECLARE @Entrepots TABLE (Numero INT PRIMARY KEY,Id INT NOT NULL);
DECLARE @Camions TABLE (Numero INT PRIMARY KEY,Id INT NOT NULL);
DECLARE @Villes TABLE (Numero INT PRIMARY KEY,Ville NVARCHAR(100),CodePostal NVARCHAR(20));
INSERT INTO @Villes VALUES
	(0,N'Paris',N'75001'),(1,N'Lyon',N'69001'),(2,N'Marseille',N'13001'),
	(3,N'Tours',N'37000'),(4,N'Bourges',N'18000'),(5,N'Issy-les-Moulineaux',N'92130');

BEGIN TRY
	BEGIN TRANSACTION;

	IF EXISTS (
		SELECT 1 FROM dbo.Entrepots e WITH (UPDLOCK,HOLDLOCK)
		JOIN @Villes v ON e.C02 IN (CONCAT(N'Entrepot ',v.Ville),CONCAT(N'Entrepot test ',v.Ville))
	) OR EXISTS (
		SELECT 1 FROM dbo.Camions WITH (UPDLOCK,HOLDLOCK)
		WHERE C03 BETWEEN N'GA-001-AA' AND N'GA-022-AA'
	)
		THROW 51900,N'Entrepots ou camions du jeu deja presents : chargement annule.',1;

	DECLARE @Numero INT=0,@IndexCamion INT,@NombreCamions INT=0,@EntrepotId INT;
	WHILE @Numero<6
	BEGIN
		INSERT INTO dbo.Entrepots (C02,C21,C22,C23,C24)
		SELECT CONCAT(N'Entrepot ',Ville),CONCAT(@Numero+1,N' rue des entrepots fictifs'),
			CodePostal,Ville,N'France'
		FROM @Villes WHERE Numero=@Numero;

		SET @EntrepotId=CONVERT(INT,SCOPE_IDENTITY());
		INSERT INTO @Entrepots VALUES (@Numero,@EntrepotId);

		SET @IndexCamion=1;
		WHILE @IndexCamion<=CASE WHEN @Numero=0 THEN 5 ELSE 2+@Numero%4 END
		BEGIN
			INSERT INTO dbo.Camions (C03,C02,EntrepotRattachementId)
			SELECT CONCAT(N'GA-',RIGHT(CONCAT(N'000',@NombreCamions+1),3),N'-AA'),
				CONCAT(N'Renault Master ',RIGHT(CONCAT(N'00',@IndexCamion),2),N' - ',e.C02),e.Id
			FROM dbo.Entrepots e WHERE e.Id=@EntrepotId;

			INSERT INTO @Camions VALUES (@NombreCamions,CONVERT(INT,SCOPE_IDENTITY()));
			SET @NombreCamions+=1;
			SET @IndexCamion+=1;
		END;
		SET @Numero+=1;
	END;

	IF (SELECT COUNT(*) FROM @Entrepots)<>6 OR (SELECT COUNT(*) FROM @Camions)<>22
		THROW 51901,N'Referentiel entrepots/camions incomplet : chargement annule.',1;

	COMMIT TRANSACTION;

	SELECT N'Entrepots crees' AS Element,COUNT(*) AS Nombre FROM @Entrepots
	UNION ALL SELECT N'Camions crees',COUNT(*) FROM @Camions;
END TRY
BEGIN CATCH
	IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
	THROW;
END CATCH;
