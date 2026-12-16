SET NOCOUNT ON;
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;
  DECLARE @lock int;
  EXEC @lock = sys.sp_getapplock @Resource = N'R4T.Cockpit.TourPlanning.v1',
    @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
  IF @lock < 0 THROW 52200, N'Cockpit demo lock unavailable.', 1;
  IF (SELECT COUNT(*) FROM dbo.Entrepots) <> 6 OR (SELECT COUNT(*) FROM dbo.Colis) < 4302
    OR OBJECT_ID(N'cockpit.Commandes', N'U') IS NULL
    THROW 52201, N'Unexpected Hackathon target.', 1;

  DECLARE @senderEmail nvarchar(254) = N'cockpit-transit-verification-v1@example.invalid',
    @senderName nvarchar(200) = N'FICTIF - Cockpit verification transit v1',
    @driverName nvarchar(100) = N'FICTIF - Cockpit parcours v1',
    @driverPhone nvarchar(30) = N'+33 1 99 00 01 01',
    @legacyDriverPhone nvarchar(30) = N'FICTIF-PARCOURS',
    @driverEmail nvarchar(254) = N'cockpit-parcours-v1@example.invalid',
    @registration nvarchar(30) = N'FICTIF-R4T-P07',
    @truckName nvarchar(100) = N'FICTIF - Cockpit petit fourgon P07',
    @commonAddress nvarchar(255) = N'2 voie fictive du Cockpit',
    @warehouseId int = (SELECT MIN(Id) FROM dbo.Entrepots),
    @city nvarchar(100) = N'Ville fictive', @postal nvarchar(20) = N'00000',
    @country nvarchar(100) = N'France',
    @senderId int, @driverId int, @truckId int, @tourId int;
  IF (SELECT COUNT(*) FROM dbo.Expediteurs WHERE C06 = @senderEmail) <> 1
    THROW 52202, N'Original transit fixtures are missing or ambiguous.', 1;
  SELECT @senderId = Id FROM dbo.Expediteurs WHERE C06 = @senderEmail AND C02 = @senderName;
  IF @senderId IS NULL THROW 52202, N'Invalid transit fixture owner.', 1;

  DECLARE @scenario TABLE (Ordinal int NOT NULL, Label nvarchar(200) PRIMARY KEY,
    [Address] nvarchar(255) NOT NULL, Expected nvarchar(20) NOT NULL);
  INSERT @scenario VALUES (1,N'FICTIF - Cockpit transit A v1',@commonAddress,N'Livre'),
    (1,N'FICTIF - Cockpit transit B v1',@commonAddress,N'Absent');
  DECLARE @ordinal int = 2, @label nvarchar(200), @address nvarchar(255);
  WHILE @ordinal <= 7
  BEGIN
    INSERT @scenario VALUES (@ordinal, CONCAT(N'FICTIF - Cockpit parcours arret ', @ordinal, N' v1'),
      CONCAT(10 + @ordinal, N' voie fictive du Cockpit'), N'Livre');
    SET @ordinal += 1;
  END;
  IF EXISTS (SELECT c.C12 FROM dbo.Colis c WHERE c.ExpediteurId = @senderId
      GROUP BY c.C12 HAVING COUNT(*) > 1)
    OR EXISTS (SELECT 1 FROM dbo.Colis c LEFT JOIN @scenario s ON s.Label = c.C12
      WHERE c.ExpediteurId = @senderId AND (s.Label IS NULL OR c.C15 <> s.[Address]
        OR c.C16 <> @postal OR c.C17 <> @city OR c.C18 <> @country
        OR c.C08 <> 30 OR c.C09 <> 20 OR c.C10 <> 10 OR c.C11 <> 2.5))
    OR (SELECT COUNT(*) FROM dbo.Colis WHERE ExpediteurId = @senderId AND C12 IN
        (N'FICTIF - Cockpit transit A v1', N'FICTIF - Cockpit transit B v1')) <> 2
    THROW 52202, N'Unexpected parcels under the demo sender.', 1;

  IF (SELECT COUNT(*) FROM dbo.Chauffeurs
      WHERE C06 = @driverEmail OR C05 IN (@driverPhone,@legacyDriverPhone) OR C02 = @driverName) > 1
    OR EXISTS (SELECT 1 FROM dbo.Chauffeurs
      WHERE (C06 = @driverEmail OR C05 IN (@driverPhone,@legacyDriverPhone) OR C02 = @driverName)
      AND (C02 <> @driverName OR C04 <> N'Essai fictif' OR ISNULL(C06,N'') <> @driverEmail
        OR C05 NOT IN (@driverPhone,@legacyDriverPhone) OR C07 <> 1))
    THROW 52203, N'Demo driver does not match the fixture.', 1;
  SELECT @driverId = Id FROM dbo.Chauffeurs WHERE C06 = @driverEmail;
  IF @driverId IS NULL
  BEGIN
    INSERT dbo.Chauffeurs(C02,C04,C05,C06,C07) VALUES(@driverName,N'Essai fictif',@driverPhone,@driverEmail,1);
    SET @driverId = CONVERT(int,SCOPE_IDENTITY());
  END;
  IF (SELECT COUNT(*) FROM dbo.Camions WHERE C03 = @registration OR C02 = @truckName) > 1
    OR EXISTS (SELECT 1 FROM dbo.Camions WHERE (C03 = @registration OR C02 = @truckName)
      AND (ISNULL(C02,N'') <> @truckName OR C03 <> @registration OR ISNULL(EntrepotRattachementId,0) <> @warehouseId))
    THROW 52204, N'Demo vehicle does not match the fixture.', 1;
  SELECT @truckId = Id FROM dbo.Camions WHERE C03 = @registration;
  IF @truckId IS NULL
  BEGIN
    INSERT dbo.Camions(C02,C03,EntrepotRattachementId) VALUES(@truckName,@registration,@warehouseId);
    SET @truckId = CONVERT(int,SCOPE_IDENTITY());
  END;
  IF EXISTS (SELECT 1 FROM cockpit.CapacitesVehicule WHERE CamionId = @truckId
      AND (Version <> 1 OR Fictive <> 1 OR PoidsMaxG <> 80000 OR VolumeMaxCm3 <> 500000 OR LongueurMm <> 1200
        OR LargeurMm <> 800 OR HauteurMm <> 700 OR PorteLargeurMm <> 750 OR PorteHauteurMm <> 650))
    THROW 52204, N'Demo vehicle has an unexpected capacity profile.', 1;
  IF NOT EXISTS (SELECT 1 FROM cockpit.CapacitesVehicule WHERE CamionId = @truckId)
    INSERT cockpit.CapacitesVehicule(CamionId,Version,PoidsMaxG,VolumeMaxCm3,LongueurMm,LargeurMm,
      HauteurMm,PorteLargeurMm,PorteHauteurMm,[Source],Fictive)
    VALUES(@truckId,1,80000,500000,1200,800,700,750,650,N'Profil fictif autorise pour la demonstration P07',1);

  IF EXISTS (SELECT 1 FROM cockpit.Habilitations WHERE ChauffeurId IS NOT NULL AND
      ((TenantId = @tenantId AND ObjectId = @objectId AND ChauffeurId <> @driverId) OR
       (ChauffeurId = @driverId AND (TenantId <> @tenantId OR ObjectId <> @objectId))))
    THROW 52205, N'Existing driver grant conflicts; no grants replaced.', 1;
  IF NOT EXISTS (SELECT 1 FROM cockpit.Habilitations WHERE TenantId = @tenantId AND ObjectId = @objectId
      AND ChauffeurId = @driverId)
    INSERT cockpit.Habilitations(TenantId,ObjectId,ChauffeurId) VALUES(@tenantId,@objectId,@driverId);

  IF (SELECT COUNT(*) FROM dbo.Tournees WHERE ChauffeurId = @driverId OR CamionId = @truckId) > 1
    OR EXISTS (SELECT 1 FROM dbo.Tournees WHERE (ChauffeurId = @driverId OR CamionId = @truckId)
      AND (ChauffeurId <> @driverId OR CamionId <> @truckId OR ISNULL(EntrepotDepartId,0) <> @warehouseId))
    THROW 52206, N'Demo tour conflicts with other work.', 1;
  SELECT @tourId = Id FROM dbo.Tournees WHERE ChauffeurId = @driverId AND CamionId = @truckId;
  IF @tourId IS NULL
  BEGIN
    IF EXISTS (SELECT 1 FROM dbo.ColisTournees ct JOIN dbo.Colis c ON c.Id = ct.ColisId
        WHERE c.ExpediteurId = @senderId)
      THROW 52206, N'Demo parcels already appear in another tour.', 1;
    DECLARE @start datetime2 = SYSUTCDATETIME();
    INSERT dbo.Tournees(ChauffeurId,CamionId,EntrepotDepartId,C36,C37,C19)
      VALUES(@driverId,@truckId,@warehouseId,@start,DATEADD(hour,4,@start),N'Planifiee');
    SET @tourId = CONVERT(int,SCOPE_IDENTITY());
    INSERT dbo.EtapesTournee(TourneeId,C25,C26,C21,C22,C23,C24)
      SELECT DISTINCT @tourId,Ordinal,N'Livraison',[Address],@postal,@city,@country FROM @scenario;

    DECLARE @oldId int;
    SELECT @oldId = Id FROM dbo.Colis WHERE ExpediteurId = @senderId
      AND C12 = N'FICTIF - Cockpit transit B v1' AND C19 = N'EnTransit' AND CamionId = 1;
    IF @oldId IS NOT NULL
    BEGIN
      EXEC dbo.MettreAJourSuiviColis @ColisId=@oldId,@C19=N'EnTransit',
        @EntrepotId=@warehouseId,@CamionId=NULL,@C29=N'Depot au site fictif pour le scenario P07.';
    END;
    IF EXISTS (SELECT 1 FROM dbo.Colis WHERE ExpediteurId = @senderId
        AND (C19 NOT IN (N'Enregistre',N'EnTransit') OR CamionId IS NOT NULL
          OR (EntrepotId IS NOT NULL AND EntrepotId <> @warehouseId)))
      THROW 52206, N'Demo fixtures are not ready for assignment.', 1;
    DECLARE @created TABLE (Id int, C01 uniqueidentifier);
    SET @ordinal = 2;
    WHILE @ordinal <= 7
    BEGIN
      SELECT @label = Label, @address = [Address] FROM @scenario WHERE Ordinal = @ordinal;
      IF NOT EXISTS (SELECT 1 FROM dbo.Colis WHERE ExpediteurId = @senderId AND C12 = @label)
        INSERT @created EXEC dbo.CreerColis @ExpediteurId=@senderId,@C08=30,@C09=20,@C10=10,@C11=2.5,
          @C12=@label,@C15=@address,@C16=@postal,@C17=@city,@C18=@country,@EntrepotId=@warehouseId;
      SET @ordinal += 1;
    END;
  END;
  IF (SELECT COUNT(*) FROM dbo.Colis WHERE ExpediteurId = @senderId) <> 8
    OR (SELECT COUNT(*) FROM dbo.EtapesTournee WHERE TourneeId = @tourId) <> 7
    OR EXISTS (SELECT 1 FROM @scenario s WHERE NOT EXISTS (SELECT 1 FROM dbo.EtapesTournee e
      WHERE e.TourneeId = @tourId AND e.C26 = N'Livraison' AND e.C21 = s.[Address]
        AND e.C22 = @postal AND e.C23 = @city AND e.C24 = @country))
    THROW 52207, N'Demo is missing its expected parcels or visits.', 1;
  COMMIT;
  SELECT @tourId AS tourId, e.Id AS stopId, e.C25 AS [order],
    CONVERT(varchar(36),c.C01) AS trackingNumber, s.Expected AS expected, c.C19 AS state
  FROM @scenario s JOIN dbo.Colis c ON c.C12 = s.Label AND c.ExpediteurId = @senderId
  JOIN dbo.EtapesTournee e ON e.TourneeId = @tourId AND e.C21 = s.[Address]
  ORDER BY e.C25, s.Expected DESC;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
