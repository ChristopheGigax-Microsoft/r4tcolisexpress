SET NOCOUNT ON;
SET XACT_ABORT ON;

BEGIN TRY
  BEGIN TRANSACTION;
  DECLARE @lock int;
  EXEC @lock = sys.sp_getapplock @Resource = N'R4T.Cockpit.TourPlanning.v1',
    @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
  IF @lock < 0 THROW 52300, N'Automatic planning fixture lock unavailable.', 1;

  IF DB_NAME() <> N'R4TColisExpress-1f8aa410-6b3e-420d-9a95-f603c263e029'
     OR (SELECT COUNT(*) FROM dbo.Entrepots) <> 6
     OR OBJECT_ID(N'cockpit.CapacitesVehicule', N'U') IS NULL
     OR OBJECT_ID(N'dbo.CreerExpediteur', N'P') IS NULL
     OR OBJECT_ID(N'dbo.CreerColis', N'P') IS NULL
    THROW 52301, N'Unexpected automatic planning demo database.', 1;

  DECLARE @warehouseId int = 1, @senderId int, @driverId int, @truckId int;
  IF NOT EXISTS (SELECT 1 FROM dbo.Entrepots WHERE Id = @warehouseId AND C23 = N'Paris' AND C24 = N'France')
    THROW 52302, N'Expected Paris demo warehouse not found.', 1;

  DECLARE @senderName nvarchar(200) = N'FICTIF - Cockpit planification automatique v1',
    @senderEmail nvarchar(254) = N'cockpit-auto-planning-v1@example.invalid',
    @driverName nvarchar(100) = N'FICTIF - Cockpit chauffeur auto v1',
    @driverPhone nvarchar(30) = N'+33 1 99 00 01 02',
    @legacyDriverPhone nvarchar(30) = N'FICTIF-AUTO-PLAN',
    @driverEmail nvarchar(254) = N'cockpit-auto-driver-v1@example.invalid',
    @truckName nvarchar(100) = N'FICTIF - Cockpit fourgon auto P08',
    @registration nvarchar(30) = N'FICTIF-R4T-P08';

  IF (SELECT COUNT(*) FROM dbo.Expediteurs WHERE C06 = @senderEmail OR C02 = @senderName) > 1
     OR EXISTS (SELECT 1 FROM dbo.Expediteurs WHERE (C06 = @senderEmail OR C02 = @senderName)
       AND (C02 <> @senderName OR C06 <> @senderEmail OR C21 <> N'1 adresse fictive du Cockpit'
         OR C22 <> N'75001' OR C23 <> N'Paris' OR C24 <> N'France'))
    THROW 52303, N'Automatic planning demo sender identity conflicts.', 1;
  SELECT @senderId = Id FROM dbo.Expediteurs WHERE C06 = @senderEmail;
  IF @senderId IS NULL
  BEGIN
    DECLARE @newSender TABLE (Id int);
    INSERT @newSender EXEC dbo.CreerExpediteur
      @C02=@senderName,@C21=N'1 adresse fictive du Cockpit',@C22=N'75001',@C23=N'Paris',@C24=N'France',
      @C06=@senderEmail;
    SELECT @senderId = Id FROM @newSender;
  END;

  IF (SELECT COUNT(*) FROM dbo.Chauffeurs
      WHERE C06 = @driverEmail OR C05 IN (@driverPhone,@legacyDriverPhone) OR C02 = @driverName) > 1
     OR EXISTS (SELECT 1 FROM dbo.Chauffeurs
       WHERE (C06 = @driverEmail OR C05 IN (@driverPhone,@legacyDriverPhone) OR C02 = @driverName)
       AND (C02 <> @driverName OR C04 <> N'Essai fictif' OR C05 NOT IN (@driverPhone,@legacyDriverPhone)
         OR C06 <> @driverEmail OR C07 <> 1))
    THROW 52304, N'Automatic planning demo driver identity conflicts.', 1;
  SELECT @driverId = Id FROM dbo.Chauffeurs WHERE C06 = @driverEmail;
  IF @driverId IS NULL
  BEGIN
    INSERT dbo.Chauffeurs(C02,C04,C05,C06,C07)
      VALUES(@driverName,N'Essai fictif',@driverPhone,@driverEmail,1);
    SET @driverId = CONVERT(int,SCOPE_IDENTITY());
  END;

  IF (SELECT COUNT(*) FROM dbo.Camions WHERE C03 = @registration OR C02 = @truckName) > 1
     OR EXISTS (SELECT 1 FROM dbo.Camions WHERE (C03 = @registration OR C02 = @truckName)
       AND (C02 <> @truckName OR C03 <> @registration OR EntrepotRattachementId <> @warehouseId))
    THROW 52305, N'Automatic planning demo vehicle identity conflicts.', 1;
  SELECT @truckId = Id FROM dbo.Camions WHERE C03 = @registration;
  IF @truckId IS NULL
  BEGIN
    INSERT dbo.Camions(C02,C03,EntrepotRattachementId)
      VALUES(@truckName,@registration,@warehouseId);
    SET @truckId = CONVERT(int,SCOPE_IDENTITY());
  END;
  IF EXISTS (SELECT 1 FROM cockpit.CapacitesVehicule WHERE CamionId = @truckId
      AND (Version <> 1 OR Fictive <> 1 OR PoidsMaxG <> 80000 OR VolumeMaxCm3 <> 500000
        OR LongueurMm <> 1200 OR LargeurMm <> 800 OR HauteurMm <> 700
        OR PorteLargeurMm <> 750 OR PorteHauteurMm <> 650
        OR [Source] <> N'Profil fictif réservé au jeu de données de planification automatique'))
     OR (SELECT COUNT(*) FROM cockpit.CapacitesVehicule WHERE CamionId = @truckId) > 1
    THROW 52306, N'Automatic planning demo vehicle capacity conflicts.', 1;
  IF NOT EXISTS (SELECT 1 FROM cockpit.CapacitesVehicule WHERE CamionId = @truckId)
    INSERT cockpit.CapacitesVehicule
      (CamionId,Version,PoidsMaxG,VolumeMaxCm3,LongueurMm,LargeurMm,HauteurMm,PorteLargeurMm,PorteHauteurMm,[Source],Fictive)
    VALUES(@truckId,1,80000,500000,1200,800,700,750,650,
      N'Profil fictif réservé au jeu de données de planification automatique',1);

  DECLARE @scenario TABLE (
    Ordinal int NOT NULL,
    Label nvarchar(200) NOT NULL PRIMARY KEY,
    [Address] nvarchar(255) NOT NULL
  );
  INSERT @scenario VALUES
    (1,N'FICTIF - Cockpit auto colis 01 v1',N'2 rue fictive du Cockpit'),
    (1,N'FICTIF - Cockpit auto colis 02 v1',N'2 rue fictive du Cockpit'),
    (2,N'FICTIF - Cockpit auto colis 03 v1',N'3 rue fictive du Cockpit'),
    (3,N'FICTIF - Cockpit auto colis 04 v1',N'4 rue fictive du Cockpit'),
    (4,N'FICTIF - Cockpit auto colis 05 v1',N'5 rue fictive du Cockpit'),
    (5,N'FICTIF - Cockpit auto colis 06 v1',N'6 rue fictive du Cockpit'),
    (6,N'FICTIF - Cockpit auto colis 07 v1',N'7 rue fictive du Cockpit'),
    (7,N'FICTIF - Cockpit auto colis 08 v1',N'8 rue fictive du Cockpit');

  IF EXISTS (SELECT c.C12 FROM dbo.Colis c WHERE c.ExpediteurId = @senderId
      GROUP BY c.C12 HAVING COUNT(*) > 1)
     OR EXISTS (SELECT 1 FROM dbo.Colis c LEFT JOIN @scenario s ON s.Label = c.C12
       WHERE c.ExpediteurId = @senderId AND (s.Label IS NULL OR c.EntrepotId <> @warehouseId
         OR c.CamionId IS NOT NULL OR c.C19 NOT IN (N'Enregistre',N'EnTransit')
         OR c.C08 <> 30 OR c.C09 <> 20 OR c.C10 <> 10 OR c.C11 <> 2.5
         OR c.C16 <> N'75001' OR c.C17 <> N'Paris' OR c.C18 <> N'France'
         OR c.C15 <> s.[Address]))
     OR (SELECT COUNT(*) FROM dbo.Colis WHERE ExpediteurId = @senderId) > 8
    THROW 52307, N'Automatic planning demo parcels conflict with the fixture.', 1;

  DECLARE @label nvarchar(200), @address nvarchar(255);
  DECLARE @created TABLE (Id int, C01 uniqueidentifier);
  DECLARE parcels CURSOR LOCAL FAST_FORWARD FOR SELECT Label,[Address] FROM @scenario ORDER BY Label;
  OPEN parcels;
  FETCH NEXT FROM parcels INTO @label,@address;
  WHILE @@FETCH_STATUS = 0
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.Colis WHERE ExpediteurId = @senderId AND C12 = @label)
      INSERT @created EXEC dbo.CreerColis @ExpediteurId=@senderId,@C08=30,@C09=20,@C10=10,@C11=2.5,
        @C12=@label,@C15=@address,@C16=N'75001',@C17=N'Paris',@C18=N'France',@EntrepotId=@warehouseId;
    FETCH NEXT FROM parcels INTO @label,@address;
  END;
  CLOSE parcels;
  DEALLOCATE parcels;

  IF (SELECT COUNT(*) FROM dbo.Colis WHERE ExpediteurId = @senderId) <> 8
    THROW 52308, N'Automatic planning demo parcel count is incomplete.', 1;

  COMMIT;
  SELECT @warehouseId AS warehouseId,@senderId AS senderId,@driverId AS driverId,@truckId AS truckId,
    (SELECT COUNT(*) FROM dbo.Colis WHERE ExpediteurId=@senderId) AS parcelCount;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
