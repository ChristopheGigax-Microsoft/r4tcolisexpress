SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;

DECLARE @Expediteurs TABLE (Numero INT PRIMARY KEY, Id INT NOT NULL);
DECLARE @Entrepots TABLE (Numero INT PRIMARY KEY, Id INT NOT NULL);
DECLARE @Camions TABLE (Numero INT PRIMARY KEY, Id INT NOT NULL);
DECLARE @Colis TABLE (Numero INT PRIMARY KEY, Id INT NOT NULL, DateEnregistrement DATETIME2(7) NOT NULL);
DECLARE @Villes TABLE (Numero INT PRIMARY KEY, Ville NVARCHAR(100), CodePostal NVARCHAR(20), Secteur INT NOT NULL);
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

-- Combinaisons fictives, sans lien avec les coordonnees de personnes reelles.
DECLARE @Prenoms TABLE (Numero INT PRIMARY KEY, Prenom NVARCHAR(50));
INSERT INTO @Prenoms VALUES
	(0,N'Alice'),(1,N'Bastien'),(2,N'Camille'),(3,N'Dorian'),(4,N'Elise'),
	(5,N'Fabien'),(6,N'Gabrielle'),(7,N'Hugo'),(8,N'Ines'),(9,N'Julien'),
	(10,N'Karine'),(11,N'Lucas'),(12,N'Manon'),(13,N'Nicolas'),(14,N'Oceane'),
	(15,N'Paul'),(16,N'Quitterie'),(17,N'Romain'),(18,N'Sarah'),(19,N'Theo'),
	(20,N'Ursule'),(21,N'Valentin'),(22,N'Wendy'),(23,N'Xavier'),(24,N'Yasmine'),
	(25,N'Zacharie'),(26,N'Adele'),(27,N'Benoit'),(28,N'Clara'),(29,N'Damien'),
	(30,N'Emilie'),(31,N'Florian'),(32,N'Gaelle'),(33,N'Helene'),(34,N'Ismael'),
	(35,N'Jeanne'),(36,N'Kevin'),(37,N'Lea'),(38,N'Mathieu'),(39,N'Noemie');
DECLARE @Noms TABLE (Numero INT PRIMARY KEY, Nom NVARCHAR(50));
INSERT INTO @Noms VALUES
	(0,N'Clairvallon'),(1,N'Dorival'),(2,N'Belrivage'),(3,N'Montelune'),(4,N'Valombre'),
	(5,N'Boisclair'),(6,N'Rocfleuri'),(7,N'Champdore'),(8,N'Lacazur'),(9,N'Ventrose'),
	(10,N'Rivebrune'),(11,N'Fontelise'),(12,N'Prevalon'),(13,N'Courtilune'),(14,N'Bellecombe'),
	(15,N'Ormeval'),(16,N'Sablereve'),(17,N'Aubepierre'),(18,N'Verdemont'),(19,N'Rochebrise'),
	(20,N'Fleurbois'),(21,N'Valaurore'),(22,N'Brumeciel'),(23,N'Clairsource'),(24,N'Montetoile');

BEGIN TRY
	BEGIN TRANSACTION;

	IF EXISTS (SELECT 1 FROM dbo.Colis WITH (UPDLOCK,HOLDLOCK)
		WHERE C15 LIKE N'% allee des destinataires fictifs, appartement %'
					OR C14 LIKE N'logistique-test-c2c-%@example.invalid')
		OR EXISTS (SELECT 1 FROM dbo.Expediteurs WITH (UPDLOCK,HOLDLOCK)
			WHERE C06 LIKE N'logistique-test-c2c-expediteur-%@example.invalid')
		THROW 50300, N'Jeu C2C deja present : chargement annule.', 1;

	INSERT INTO @Entrepots
	SELECT v.Numero,e.Id
	FROM (VALUES (0,N'Paris'),(1,N'Lyon'),(2,N'Marseille'),(3,N'Tours'),
		(4,N'Bourges'),(5,N'Issy-les-Moulineaux')) v(Numero,Ville)
	JOIN dbo.Entrepots e WITH (UPDLOCK,HOLDLOCK)
		ON e.C02 IN (CONCAT(N'Entrepot ',v.Ville),CONCAT(N'Entrepot test ',v.Ville)) AND e.C23=v.Ville;
	IF (SELECT COUNT(*) FROM @Entrepots)<>6
		THROW 50302, N'Entrepots absents : executer d abord 1_Entrepots_Camions.sql.', 1;

	DECLARE @Numero INT=0, @IndexCamion INT, @NombreCamions INT=0;
	WHILE @Numero<6
	BEGIN
		SET @IndexCamion=1;
		WHILE @IndexCamion<=CASE WHEN @Numero=0 THEN 5 ELSE 2+@Numero%4 END
		BEGIN
			INSERT INTO @Camions
			SELECT @NombreCamions,c.Id
			FROM dbo.Camions c WITH (UPDLOCK,HOLDLOCK)
			JOIN @Entrepots e ON e.Id=c.EntrepotRattachementId AND e.Numero=@Numero
			WHERE c.C03=CONCAT(N'GA-',RIGHT(CONCAT(N'000',@NombreCamions+1),3),N'-AA');
			SET @NombreCamions+=1;
			SET @IndexCamion+=1;
		END;
		SET @Numero+=1;
	END;
	IF (SELECT COUNT(*) FROM @Camions)<>22
		THROW 50303, N'Camions du jeu initial incomplets : chargement C2C annule.', 1;

	SET @Numero=1;
	WHILE @Numero<=1000
	BEGIN
		INSERT INTO dbo.Expediteurs (C02,C05,C06,C21,C22,C23,C24)
		SELECT CONCAT(p.Prenom,N' ',n.Nom),
			CONCAT(N'+330',RIGHT(CONCAT(N'00000000',1000+@Numero),8)),
			CONCAT(N'logistique-test-c2c-expediteur-',@Numero,N'@example.invalid'),
			CONCAT(@Numero,N' passage des expediteurs fictifs'),v.CodePostal,v.Ville,N'France'
		FROM @Prenoms p
		JOIN @Noms n ON n.Numero=(@Numero-1)/40
		JOIN @Villes v ON v.Numero=(@Numero+22)%60
		WHERE p.Numero=(@Numero-1)%40;
		INSERT INTO @Expediteurs VALUES (@Numero,CONVERT(INT,SCOPE_IDENTITY()));
		SET @Numero+=1;
	END;

	SET @Numero=1;
	WHILE @Numero<=1000
	BEGIN
		INSERT INTO dbo.Colis (ExpediteurId,C08,C09,C10,C11,C12,C13,C14,C15,C16,C17,C18)
		SELECT e.Id,10+@Numero%91,10+(@Numero*3)%61,5+(@Numero*7)%46,
			CONVERT(DECIMAL(10,3),0.1+((@Numero*17)%3000)/100.0),
			CONCAT(p.Prenom,N' ',n.Nom),
			CONCAT(N'+330',RIGHT(CONCAT(N'00000000',2000+@Numero),8)),
			N'client@r4tcolisexpress.com',
			CONCAT(@Numero,N' allee des destinataires fictifs, appartement ',1+(@Numero-1)%20),
			v.CodePostal,v.Ville,N'France'
		FROM @Expediteurs e
		JOIN @Prenoms p ON p.Numero=(@Numero+16)%40
		JOIN @Noms n ON n.Numero=((@Numero-1)/40+7)%25
		JOIN @Villes v ON v.Numero=(@Numero-1)%60
		WHERE e.Numero=@Numero;

		INSERT INTO @Colis VALUES (@Numero,CONVERT(INT,SCOPE_IDENTITY()),
			DATEADD(MINUTE,((((@Numero-1)/5)*37)%600)/60*60+((((@Numero-1)/5)*37+37)%60),
				DATEADD(DAY,(@Numero+1)%5,CONVERT(DATETIME2(7),'2026-12-10T08:00:00',126))));
		SET @Numero+=1;
	END;

	DECLARE @FinObservation DATETIME2(7)='2026-12-15T00:00:00';
	DECLARE @Parcours TABLE (
		Scenario INT, Rang INT, Heures INT, Etat NVARCHAR(30), Commentaire NVARCHAR(500),
		PRIMARY KEY (Scenario,Rang)
	);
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
		ColisId INT, Rang INT, DateEvenement DATETIME2(7), Etat NVARCHAR(30),
		EntrepotId INT, CamionId INT, Commentaire NVARCHAR(500), PRIMARY KEY (ColisId,Rang)
	);
	INSERT INTO @Evenements
	SELECT j.Id,p.Rang,DATEADD(HOUR,p.Heures,j.DateEnregistrement),p.Etat,
		CASE WHEN p.Etat=N'EnTransit' THEN e.Id END,
		CASE WHEN p.Etat=N'EnLivraison' THEN choix.Id END,p.Commentaire
	FROM @Colis j
	JOIN @Parcours p ON p.Scenario=((j.Numero-1)/5)%10
	JOIN dbo.Colis c ON c.Id=j.Id
	JOIN @Villes v ON v.Ville=c.C17 AND v.CodePostal=c.C16
	JOIN @Entrepots e ON e.Numero=v.Secteur
	CROSS APPLY (
		SELECT flotte.Id,ROW_NUMBER() OVER (ORDER BY ca.Numero)-1 AS Rang,COUNT(*) OVER () AS Nombre
		FROM @Camions ca JOIN dbo.Camions flotte ON flotte.Id=ca.Id
		WHERE flotte.EntrepotRattachementId=e.Id
	) choix
	WHERE choix.Rang=((j.Numero-1)/6)%choix.Nombre
		AND DATEADD(HOUR,p.Heures,j.DateEnregistrement)<@FinObservation;

	UPDATE h SET C28=j.DateEnregistrement
	FROM dbo.HistoriqueColis h JOIN @Colis j ON j.Id=h.ColisId;

	DECLARE @Rang INT=1;
	WHILE @Rang<=5
	BEGIN
		UPDATE c SET C19=e.Etat,EntrepotId=e.EntrepotId,CamionId=e.CamionId
		FROM dbo.Colis c JOIN @Evenements e ON e.ColisId=c.Id AND e.Rang=@Rang;

		UPDATE h SET C28=e.DateEvenement,C29=e.Commentaire
		FROM @Evenements e
		CROSS APPLY (SELECT TOP(1) Id FROM dbo.HistoriqueColis WHERE ColisId=e.ColisId ORDER BY Id DESC) dernier
		JOIN dbo.HistoriqueColis h ON h.Id=dernier.Id
		WHERE e.Rang=@Rang;
		SET @Rang+=1;
	END;

	IF (SELECT COUNT(*) FROM @Colis)<>1000
		OR (SELECT COUNT(*) FROM @Expediteurs)<>1000
		OR (SELECT COUNT(DISTINCT e.C02) FROM dbo.Expediteurs e JOIN @Expediteurs j ON j.Id=e.Id)<>1000
		OR (SELECT COUNT(*) FROM dbo.Colis c JOIN @Colis j ON j.Id=c.Id)<>1000
		OR (SELECT COUNT(DISTINCT c.C12) FROM dbo.Colis c JOIN @Colis j ON j.Id=c.Id)<>1000
		OR (SELECT COUNT(*) FROM dbo.HistoriqueColis h JOIN @Colis j ON j.Id=h.ColisId)<>2933
		OR EXISTS (SELECT 1 FROM dbo.HistoriqueColis h JOIN @Colis j ON j.Id=h.ColisId
			WHERE h.C28<'20261210' OR h.C28>=@FinObservation)
		THROW 50304, N'Jeu C2C incomplet ou hors periode : chargement annule.', 1;

	COMMIT TRANSACTION;

	SELECT N'Expediteurs particuliers crees' AS Element,COUNT(*) AS Nombre FROM @Expediteurs
	UNION ALL SELECT N'Colis C2C crees',COUNT(*) FROM @Colis
	UNION ALL SELECT N'Evenements C2C crees',COUNT(*) FROM dbo.HistoriqueColis h JOIN @Colis j ON j.Id=h.ColisId;
	SELECT c.C19,COUNT(*) AS Nombre FROM dbo.Colis c JOIN @Colis j ON j.Id=c.Id GROUP BY c.C19 ORDER BY c.C19;
END TRY
BEGIN CATCH
	IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
	THROW;
END CATCH;
