SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;
  DECLARE @lock int;
  EXEC @lock = sys.sp_getapplock @Resource = N'R4T.Cockpit.TourPlanning.v1',
    @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
  IF @lock < 0 THROW 51100, N'Cockpit migration lock unavailable.', 1;

  IF OBJECT_ID(N'dbo.Colis', N'U') IS NULL OR OBJECT_ID(N'dbo.Tournees', N'U') IS NULL
     OR OBJECT_ID(N'dbo.MettreAJourSuiviColis', N'P') IS NULL OR COL_LENGTH(N'dbo.Colis', N'C01') <> 16
    THROW 51101, N'Unexpected Cockpit database schema.', 1;

  IF OBJECT_ID(N'cockpit.Outbox', N'U') IS NOT NULL
  BEGIN
    IF (SELECT COUNT(*) FROM sys.tables WHERE schema_id = SCHEMA_ID(N'cockpit') AND name IN
       (N'Habilitations',N'CapacitesVehicule',N'Affectations',N'Incidents',N'DepotsPhoto',N'Commandes',N'Outbox')) <> 7
       OR COL_LENGTH(N'dbo.EtapesTournee', N'CockpitClotureAt') IS NULL
       OR COL_LENGTH(N'dbo.EtapesTournee', N'CockpitArriveeAt') IS NULL
       OR COL_LENGTH(N'dbo.TentativesLivraison', N'CockpitAffectationId') IS NULL
      THROW 51102, N'Incomplete Cockpit migration; inspect target.', 1;
    COMMIT;
    SELECT N'existing' AS outcome;
    RETURN;
  END;

  IF SCHEMA_ID(N'cockpit') IS NOT NULL OR COL_LENGTH(N'dbo.EtapesTournee', N'CockpitArriveeAt') IS NOT NULL
     OR COL_LENGTH(N'dbo.EtapesTournee', N'CockpitClotureAt') IS NOT NULL
     OR COL_LENGTH(N'dbo.TentativesLivraison', N'CockpitAffectationId') IS NOT NULL
    THROW 51102, N'Unexpected partial Cockpit schema; inspect target.', 1;

  EXEC(N'CREATE SCHEMA cockpit AUTHORIZATION dbo');
  CREATE TABLE cockpit.Habilitations (
    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_CockpitHabilitations PRIMARY KEY,
    TenantId uniqueidentifier NOT NULL,
    ObjectId uniqueidentifier NOT NULL,
    ChauffeurId int NULL CONSTRAINT FK_CockpitHabilitationChauffeur REFERENCES dbo.Chauffeurs(Id),
    ExpediteurId int NULL CONSTRAINT FK_CockpitHabilitationExpediteur REFERENCES dbo.Expediteurs(Id),
    CONSTRAINT CK_CockpitHabilitationScope CHECK (
      (ChauffeurId IS NOT NULL AND ExpediteurId IS NULL) OR (ChauffeurId IS NULL AND ExpediteurId IS NOT NULL))
  );
  CREATE UNIQUE INDEX UX_CockpitHabilitationChauffeur ON cockpit.Habilitations(TenantId,ObjectId)
    WHERE ChauffeurId IS NOT NULL;
  CREATE UNIQUE INDEX UX_CockpitHabilitationExpediteur ON cockpit.Habilitations(TenantId,ObjectId,ExpediteurId)
    WHERE ExpediteurId IS NOT NULL;

  CREATE TABLE cockpit.CapacitesVehicule (
    CamionId int NOT NULL CONSTRAINT FK_CockpitCapaciteCamion REFERENCES dbo.Camions(Id),
    Version int NOT NULL,
    PoidsMaxG int NOT NULL, VolumeMaxCm3 int NOT NULL,
    LongueurMm int NOT NULL, LargeurMm int NOT NULL, HauteurMm int NOT NULL,
    PorteLargeurMm int NOT NULL, PorteHauteurMm int NOT NULL,
    Source nvarchar(200) NOT NULL, Fictive bit NOT NULL,
    CONSTRAINT PK_CockpitCapacite PRIMARY KEY (CamionId,Version),
    CONSTRAINT CK_CockpitCapacite CHECK (Version > 0 AND PoidsMaxG > 0 AND VolumeMaxCm3 > 0
      AND LongueurMm > 0 AND LargeurMm > 0 AND HauteurMm > 0
      AND PorteLargeurMm > 0 AND PorteLargeurMm <= LargeurMm AND PorteHauteurMm > 0 AND PorteHauteurMm <= HauteurMm)
  );

  CREATE TABLE cockpit.Affectations (
    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_CockpitAffectation PRIMARY KEY,
    ColisId int NOT NULL CONSTRAINT FK_CockpitAffectationColis REFERENCES dbo.Colis(Id),
    ColisTourneeId int NOT NULL CONSTRAINT FK_CockpitAffectationRelation REFERENCES dbo.ColisTournees(Id),
    TourneeId int NOT NULL CONSTRAINT FK_CockpitAffectationTournee REFERENCES dbo.Tournees(Id),
    EtapeCollecteId int NULL CONSTRAINT FK_CockpitAffectationCollecte REFERENCES dbo.EtapesTournee(Id),
    EtapeLivraisonId int NOT NULL CONSTRAINT FK_CockpitAffectationLivraison REFERENCES dbo.EtapesTournee(Id),
    DebutAt datetime2(7) NOT NULL, FinAt datetime2(7) NULL,
    ChargeAt datetime2(7) NULL, DechargeAt datetime2(7) NULL,
    CONSTRAINT CK_CockpitAffectationTemps CHECK ((FinAt IS NULL OR FinAt >= DebutAt)
      AND (ChargeAt IS NULL OR ChargeAt >= DebutAt)
      AND (DechargeAt IS NULL OR (ChargeAt IS NOT NULL AND DechargeAt >= ChargeAt)))
  );
  CREATE UNIQUE INDEX UX_CockpitAffectationActive ON cockpit.Affectations(ColisId) WHERE FinAt IS NULL;
  CREATE INDEX IX_CockpitAffectationTournee ON cockpit.Affectations(TourneeId, EtapeLivraisonId, FinAt);

  ALTER TABLE dbo.EtapesTournee ADD CockpitArriveeAt datetime2(7) NULL, CockpitClotureAt datetime2(7) NULL;
  EXEC(N'ALTER TABLE dbo.EtapesTournee ADD CONSTRAINT CK_CockpitEtapeTemps CHECK (
    CockpitClotureAt IS NULL OR (CockpitArriveeAt IS NOT NULL AND CockpitClotureAt >= CockpitArriveeAt))');
  ALTER TABLE dbo.TentativesLivraison ADD CockpitAffectationId int NULL
    CONSTRAINT FK_CockpitTentativeAffectation REFERENCES cockpit.Affectations(Id);
  EXEC(N'CREATE UNIQUE INDEX UX_CockpitTentativeAffectation ON dbo.TentativesLivraison(CockpitAffectationId)
    WHERE CockpitAffectationId IS NOT NULL');

  CREATE TABLE cockpit.Incidents (
    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_CockpitIncident PRIMARY KEY,
    TourneeId int NOT NULL CONSTRAINT FK_CockpitIncidentTournee REFERENCES dbo.Tournees(Id),
    ColisId int NULL CONSTRAINT FK_CockpitIncidentColis REFERENCES dbo.Colis(Id),
    TentativeId int NULL CONSTRAINT FK_CockpitIncidentTentative REFERENCES dbo.TentativesLivraison(Id),
    Type nvarchar(30) NOT NULL, Motif nvarchar(500) NOT NULL,
    DebutAt datetime2(7) NOT NULL, FinPrevueAt datetime2(7) NULL, ResoluAt datetime2(7) NULL,
    CONSTRAINT CK_CockpitIncident CHECK ((ResoluAt IS NULL OR ResoluAt >= DebutAt) AND
      ((Type = N'Retard' AND FinPrevueAt IS NOT NULL AND FinPrevueAt > DebutAt
        AND ColisId IS NULL AND TentativeId IS NULL)
      OR (Type = N'Replanification' AND ColisId IS NOT NULL AND TentativeId IS NOT NULL AND FinPrevueAt IS NULL)))
  );
  CREATE INDEX IX_CockpitIncidentsActifs ON cockpit.Incidents(TourneeId, ResoluAt, FinPrevueAt);

  CREATE TABLE cockpit.DepotsPhoto (
    Id uniqueidentifier NOT NULL CONSTRAINT PK_CockpitDepot PRIMARY KEY,
    ColisId int NOT NULL CONSTRAINT FK_CockpitDepotColis REFERENCES dbo.Colis(Id),
    TenantId uniqueidentifier NOT NULL, ObjectId uniqueidentifier NOT NULL,
    ExpireAt datetime2(7) NOT NULL,
    PreuveId int NULL CONSTRAINT FK_CockpitDepotPreuve REFERENCES dbo.PreuvesLivraison(Id)
  );
  CREATE UNIQUE INDEX UX_CockpitDepotPreuve ON cockpit.DepotsPhoto(PreuveId) WHERE PreuveId IS NOT NULL;

  CREATE TABLE cockpit.Commandes (
    Id bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_CockpitCommande PRIMARY KEY,
    TourneeId int NOT NULL CONSTRAINT FK_CockpitCommandeTournee REFERENCES dbo.Tournees(Id),
    TenantId uniqueidentifier NOT NULL, ObjectId uniqueidentifier NOT NULL,
    Portee varchar(12) NOT NULL, Cle uniqueidentifier NOT NULL, Empreinte char(64) NOT NULL,
    Resultat nvarchar(max) NOT NULL,
    CreeAt datetime2(7) NOT NULL CONSTRAINT DF_CockpitCommandeCreeAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_CockpitCommande CHECK (Portee IN ('operations','driver') AND ISJSON(Resultat) = 1),
    CONSTRAINT UQ_CockpitCommande UNIQUE (TenantId, ObjectId, Portee, Cle)
  );
  CREATE INDEX IX_CockpitCommandesTournee ON cockpit.Commandes(TourneeId, Id DESC);

  CREATE TABLE cockpit.Outbox (
    Id bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_CockpitOutbox PRIMARY KEY,
    TourneeId int NOT NULL CONSTRAINT FK_CockpitOutboxTournee REFERENCES dbo.Tournees(Id),
    Revision bigint NOT NULL CONSTRAINT FK_CockpitOutboxCommande REFERENCES cockpit.Commandes(Id),
    CreeAt datetime2(7) NOT NULL CONSTRAINT DF_CockpitOutboxCreeAt DEFAULT SYSUTCDATETIME(),
    SequenceDiffusion bigint NULL,
    CONSTRAINT UQ_CockpitOutboxRevision UNIQUE (Revision)
  );
  CREATE UNIQUE INDEX UX_CockpitSequenceDiffusion ON cockpit.Outbox(SequenceDiffusion) WHERE SequenceDiffusion IS NOT NULL;
  COMMIT;
  SELECT N'created' AS outcome;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK;
  THROW;
END CATCH;
