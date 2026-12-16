import { createHash } from "node:crypto";
import { z } from "zod";
import type { SqlParameter, SqlReader } from "./database.js";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const id = z.number().int().positive().max(2_147_483_647);
const revision = z.string().regex(/^(0|[1-9]\d{0,18})$/)
  .refine((value) => value.length < 19 || value <= "9223372036854775807");
const outcome = z.enum([
  "Livre", "Absent", "Refuse", "AdresseIncorrecte", "AccesImpossible", "ColisEndommage", "Autre",
]);
const envelope = { key: uuid, revision };

/** Validates the normalized command payload; IDs and revisions fit their SQL types without rounding. */
export const commandSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...envelope, kind: z.literal("assign"), trackingNumber: uuid,
    deliveryStopId: id, collectionStopId: id.optional(),
    source: z.strictObject({ tourId: id, revision }).optional() }),
  z.strictObject({ ...envelope, kind: z.literal("reorder"),
    stopIds: z.array(id).min(1).max(180).refine((ids) => new Set(ids).size === ids.length) }),
  z.strictObject({ ...envelope, kind: z.literal("load"), trackingNumber: uuid }),
  z.strictObject({ ...envelope, kind: z.literal("start") }),
  z.strictObject({ ...envelope, kind: z.literal("arrive"), stopId: id }),
  z.strictObject({ ...envelope, kind: z.literal("attempt"), trackingNumber: uuid, outcome,
    recipientName: z.string().trim().min(1).max(200).optional(),
    depositId: z.uuidv4().transform((value) => value.toLowerCase()).optional() }),
  z.strictObject({ ...envelope, kind: z.literal("close"), stopId: id }),
  z.strictObject({ ...envelope, kind: z.literal("unload"), trackingNumber: uuid }),
  z.strictObject({ ...envelope, kind: z.literal("delay"), minutes: z.number().int().min(1).max(1440),
    reason: z.string().trim().min(1).max(500) }),
  z.strictObject({ ...envelope, kind: z.literal("resolveDelay"), incidentId: id }),
]).superRefine((command, context) => {
  if (command.kind !== "attempt") return;
  for (const [field, label] of [["recipientName", "Le nom du réceptionnaire"],
    ["depositId", "Le dépôt photo"]] as const) {
    if (command.outcome === "Livre" && command[field] === undefined) {
      context.addIssue({ code: "custom", path: [field], message: `${label} est requis pour confirmer la livraison.` });
    } else if (command.outcome !== "Livre" && command[field] !== undefined) {
      context.addIssue({ code: "custom", path: [field], message: `${label} est réservé à la confirmation de livraison.` });
    }
  }
});

type Command = z.infer<typeof commandSchema>;
type Scope = "operations" | "driver";
type Actor = { tenantId: string; objectId: string };
const resultSchema = z.strictObject({ attemptId: id.optional(), proofId: id.optional() })
  .refine((result) => result.proofId === undefined || result.attemptId !== undefined);
type Result = z.infer<typeof resultSchema> & { revision: string };

/** Expected, client-safe HTTP failures; SQL diagnostics are never sent to callers. */
export class RunCommandProblem extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "RunCommandProblem";
  }
}

const failures: Partial<Record<number, readonly [number, string, string]>> = {
  52100: [503, "RUN_BUSY", "La tournée est momentanément occupée. Réessayez."],
  52101: [403, "FORBIDDEN", "Vous n’êtes pas habilité à agir sur cette tournée."],
  52102: [404, "TOUR_NOT_FOUND", "Tournée introuvable."],
  52103: [409, "IDEMPOTENCY_CONFLICT", "Cette clé a déjà été utilisée pour une autre commande."],
  52104: [409, "REVISION_CONFLICT", "La tournée a changé. Actualisez-la avant de réessayer."],
  52105: [409, "TOUR_STATE_CONFLICT", "L’état de la tournée ne permet pas cette commande."],
  52106: [404, "PARCEL_NOT_FOUND", "Colis introuvable pour cette commande."],
  52107: [409, "ASSIGNMENT_CONFLICT", "L’affectation ou l’état du colis ne permet pas cette commande."],
  52108: [409, "STOP_CONFLICT", "Cette étape ne correspond pas à la visite ou à l’adresse attendue."],
  52109: [409, "COLLECTION_UNSUPPORTED", "La prise en charge lors d’une collecte n’est pas disponible."],
  52110: [409, "CAPACITY_UNKNOWN", "Aucune capacité valide n’est renseignée pour ce véhicule."],
  52111: [409, "CAPACITY_EXCEEDED", "Le chargement excède le gabarit ou la capacité du véhicule."],
  52112: [409, "CAPACITY_DEMO_ONLY", "Les seuils de contrôle ne s’appliquent pas à ce véhicule ou à ce chargement. Une capacité valide est nécessaire pour continuer."],
  52113: [409, "TOUR_NOT_LOADED", "Tous les colis affectés doivent être chargés avant le départ."],
  52114: [409, "RESOURCE_BUSY", "Le chauffeur ou le véhicule est déjà mobilisé, ou le véhicule contient un autre chargement."],
  52115: [409, "ATTEMPT_EXISTS", "Une disposition a déjà été enregistrée pour ce colis à cette visite."],
  52116: [409, "DEPOSIT_UNAVAILABLE", "Le dépôt photo est indisponible, expiré ou déjà utilisé."],
  52117: [409, "STOP_INCOMPLETE", "Traitez tous les colis attendus avant de clôturer cette visite."],
  52118: [409, "ORDER_CONFLICT", "L’ordre proposé ne conserve pas les visites déjà entamées ou clôturées."],
  52119: [409, "DELAY_CONFLICT", "Ce retard est introuvable, résolu ou un autre retard est déjà ouvert."],
  52120: [409, "TRANSFER_CONFLICT", "Le colis ne peut être retiré de sa tournée actuelle qu’avant le chargement et le départ."],
  52121: [409, "SOURCE_REVISION_CONFLICT", "Relisez la tournée d’origine et confirmez sa révision avant le transfert."],
  52122: [409, "UNLOAD_CONFLICT", "Le déchargement exige une tentative échouée, une tournée terminée et un dépôt de départ."],
};

const planned = `
  IF @tourState <> N'Planifiee' OR @actualStart IS NOT NULL OR @actualEnd IS NOT NULL
    OR EXISTS (SELECT 1 FROM dbo.EtapesTournee WITH (UPDLOCK, HOLDLOCK)
      WHERE TourneeId = @tourId AND (CockpitArriveeAt IS NOT NULL OR CockpitClotureAt IS NOT NULL))
    OR EXISTS (SELECT 1 FROM dbo.TentativesLivraison tl WITH (UPDLOCK, HOLDLOCK)
      JOIN dbo.ColisTournees ct WITH (UPDLOCK, HOLDLOCK) ON ct.Id = tl.ColisTourneeId
      WHERE ct.TourneeId = @tourId)
    THROW 52105, N'Commande refusée.', 1;`;

const underway = `
  IF @tourState <> N'EnCours' OR @actualStart IS NULL OR @actualEnd IS NOT NULL
    THROW 52105, N'Commande refusée.', 1;`;

const parcel = `
  DECLARE @parcelId int, @parcelState nvarchar(30), @warehouseId int, @parcelTruck int;
  SELECT @parcelId = c.Id, @parcelState = c.C19, @warehouseId = c.EntrepotId, @parcelTruck = c.CamionId
    FROM dbo.Colis c WITH (UPDLOCK, HOLDLOCK) WHERE c.C01 = @trackingNumber
      AND (@scope = 'operations' OR EXISTS (
        SELECT 1 FROM cockpit.Affectations a WITH (UPDLOCK, HOLDLOCK)
        WHERE a.ColisId = c.Id AND a.TourneeId = @tourId AND a.FinAt IS NULL));
  IF @parcelId IS NULL THROW 52106, N'Commande refusée.', 1;`;

// Stops retain their original canonical address; leniency is limited to casing and surrounding spaces.
const deliveryAddressMismatch = `
  LTRIM(RTRIM(e.C21)) COLLATE Latin1_General_100_CI_AS <> LTRIM(RTRIM(c.C15)) COLLATE Latin1_General_100_CI_AS
  OR LTRIM(RTRIM(e.C22)) COLLATE Latin1_General_100_CI_AS <> LTRIM(RTRIM(c.C16)) COLLATE Latin1_General_100_CI_AS
  OR LTRIM(RTRIM(e.C23)) COLLATE Latin1_General_100_CI_AS <> LTRIM(RTRIM(c.C17)) COLLATE Latin1_General_100_CI_AS
  OR LTRIM(RTRIM(e.C24)) COLLATE Latin1_General_100_CI_AS <> LTRIM(RTRIM(c.C18)) COLLATE Latin1_General_100_CI_AS`;

// With collections disabled, the departure leg is the largest possible load. Failed attempts never reduce it.
const checkCapacity = `
  DECLARE @maxGrams int, @maxVolume int, @lengthMm int, @widthMm int, @heightMm int,
    @doorWidthMm int, @doorHeightMm int, @fictive bit, @capacitySource nvarchar(500);
  SELECT TOP (1) @maxGrams = PoidsMaxG, @maxVolume = VolumeMaxCm3,
    @lengthMm = LongueurMm, @widthMm = LargeurMm, @heightMm = HauteurMm,
    @doorWidthMm = PorteLargeurMm, @doorHeightMm = PorteHauteurMm,
    @fictive = Fictive, @capacitySource = [Source]
    FROM cockpit.CapacitesVehicule WITH (UPDLOCK, HOLDLOCK)
    WHERE CamionId = @truckId ORDER BY Version DESC;
  IF ISNULL(@maxGrams, 0) <= 0 OR ISNULL(@maxVolume, 0) <= 0
    OR ISNULL(@lengthMm, 0) <= 0 OR ISNULL(@widthMm, 0) <= 0 OR ISNULL(@heightMm, 0) <= 0
    OR ISNULL(@doorWidthMm, 0) <= 0 OR ISNULL(@doorHeightMm, 0) <= 0
    OR @fictive IS NULL OR NULLIF(LTRIM(RTRIM(@capacitySource)), N'') IS NULL
    THROW 52110, N'Commande refusée.', 1;
  IF @fictive = 1 AND NOT EXISTS (SELECT 1 FROM dbo.Camions WITH (UPDLOCK, HOLDLOCK)
    WHERE Id = @truckId AND C02 LIKE N'FICTIF - Cockpit %')
    THROW 52112, N'Commande refusée.', 1;

  DECLARE @cargo TABLE (
    Id int PRIMARY KEY, L decimal(10,2), W decimal(10,2), H decimal(10,2), Kg decimal(10,3),
    Fictive bit
  );
  ;WITH cargoIds AS (
    SELECT @candidateParcelId AS Id WHERE @candidateParcelId IS NOT NULL
    UNION SELECT Id FROM dbo.Colis WITH (UPDLOCK, HOLDLOCK) WHERE CamionId = @truckId
    UNION SELECT ColisId FROM cockpit.Affectations WITH (UPDLOCK, HOLDLOCK)
      WHERE TourneeId = @tourId AND FinAt IS NULL AND DechargeAt IS NULL
  )
  INSERT @cargo (Id, L, W, H, Kg, Fictive)
    SELECT c.Id, c.C08, c.C09, c.C10, c.C11,
      CASE WHEN c.C12 LIKE N'FICTIF - Cockpit %' AND ex.C02 LIKE N'FICTIF - Cockpit %' THEN 1 ELSE 0 END
    FROM cargoIds cargo
    JOIN dbo.Colis c WITH (UPDLOCK, HOLDLOCK) ON c.Id = cargo.Id
    JOIN dbo.Expediteurs ex WITH (HOLDLOCK) ON ex.Id = c.ExpediteurId;
  IF @fictive = 1 AND EXISTS (SELECT 1 FROM @cargo WHERE Fictive = 0)
    THROW 52112, N'Commande refusée.', 1;
  IF EXISTS (SELECT 1 FROM @cargo
    WHERE L * 10 > @lengthMm OR W * 10 > @widthMm OR H * 10 > @heightMm
      OR W * 10 > @doorWidthMm OR H * 10 > @doorHeightMm)
    OR (SELECT SUM(Kg * 1000) FROM @cargo) > @maxGrams
    OR (SELECT SUM(L * W * H) FROM @cargo) > @maxVolume
    THROW 52111, N'Commande refusée.', 1;`;

const resourcesAvailable = `
  IF EXISTS (SELECT 1 FROM dbo.Tournees t WITH (UPDLOCK, HOLDLOCK)
    WHERE t.Id <> @tourId AND (t.CamionId = @truckId OR t.ChauffeurId = @driverId)
      AND (t.C19 = N'EnCours'
        OR (t.C38 IS NOT NULL AND t.C39 IS NULL)
        OR (t.C19 = N'Planifiee' AND t.C36 <= @now AND (t.C37 IS NULL OR t.C37 > @now))))
    OR EXISTS (SELECT 1 FROM dbo.Colis c WITH (UPDLOCK, HOLDLOCK)
      WHERE c.CamionId = @truckId AND NOT EXISTS (
        SELECT 1 FROM cockpit.Affectations a WITH (UPDLOCK, HOLDLOCK)
        WHERE a.ColisId = c.Id AND a.TourneeId = @tourId AND a.FinAt IS NULL
          AND a.ChargeAt IS NOT NULL AND a.DechargeAt IS NULL))
    THROW 52114, N'Commande refusée.', 1;`;

const openVisit = `
  DECLARE @visitId int, @visitArrived datetime2(7), @visitType nvarchar(30);
  SELECT TOP (1) @visitId = Id, @visitArrived = CockpitArriveeAt, @visitType = C26
  FROM dbo.EtapesTournee WITH (UPDLOCK, HOLDLOCK)
  WHERE TourneeId = @tourId AND CockpitClotureAt IS NULL ORDER BY C25;`;

const bodies: Record<Command["kind"], string> = {
  assign: `
    ${planned}
    IF @collectionStopId IS NOT NULL THROW 52109, N'Commande refusée.', 1;
    ${parcel}
    IF @parcelState NOT IN (N'Enregistre', N'EnTransit') OR @parcelTruck IS NOT NULL
      OR (@departureWarehouse IS NOT NULL AND @warehouseId IS NOT NULL AND @warehouseId <> @departureWarehouse)
      THROW 52107, N'Commande refusée.', 1;
    IF NOT EXISTS (SELECT 1 FROM dbo.EtapesTournee e WITH (UPDLOCK, HOLDLOCK)
      JOIN dbo.Colis c WITH (UPDLOCK, HOLDLOCK) ON c.Id = @parcelId
      WHERE e.Id = @deliveryStopId AND e.TourneeId = @tourId AND e.C26 = N'Livraison'
        AND NOT (${deliveryAddressMismatch}))
      THROW 52108, N'Commande refusée.', 1;

    DECLARE @oldId int, @oldTourId int, @oldLinkId int, @oldStopId int, @oldCollectionId int,
      @oldChargeAt datetime2(7), @oldDechargeAt datetime2(7), @linkId int;
    SELECT @oldId = Id, @oldTourId = TourneeId, @oldLinkId = ColisTourneeId, @oldStopId = EtapeLivraisonId,
      @oldCollectionId = EtapeCollecteId, @oldChargeAt = ChargeAt, @oldDechargeAt = DechargeAt
    FROM cockpit.Affectations WITH (UPDLOCK, HOLDLOCK) WHERE ColisId = @parcelId AND FinAt IS NULL;
    IF @oldChargeAt IS NOT NULL OR @oldDechargeAt IS NOT NULL
      OR EXISTS (SELECT 1 FROM dbo.TentativesLivraison WITH (UPDLOCK, HOLDLOCK)
        WHERE CockpitAffectationId = @oldId OR ColisTourneeId = @oldLinkId)
      THROW 52107, N'Commande refusée.', 1;
    IF @oldTourId <> @tourId
    BEGIN
      IF @sourceTourId IS NULL OR @sourceTourId <> @oldTourId OR
        CONVERT(bigint, @expectedSourceRevision) <> ISNULL((SELECT MAX(Id) FROM cockpit.Commandes WITH (UPDLOCK, HOLDLOCK)
          WHERE TourneeId = @oldTourId),0)
        THROW 52121, N'Commande refusée.', 1;
      IF NOT EXISTS (SELECT 1 FROM dbo.Tournees WITH (UPDLOCK, HOLDLOCK)
        WHERE Id = @oldTourId AND C19 = N'Planifiee' AND C38 IS NULL AND C39 IS NULL)
        OR EXISTS (SELECT 1 FROM dbo.EtapesTournee WITH (UPDLOCK, HOLDLOCK)
          WHERE TourneeId = @oldTourId AND (CockpitArriveeAt IS NOT NULL OR CockpitClotureAt IS NOT NULL))
        OR EXISTS (SELECT 1 FROM dbo.TentativesLivraison tl WITH (UPDLOCK, HOLDLOCK)
          JOIN dbo.ColisTournees ct WITH (UPDLOCK, HOLDLOCK) ON ct.Id = tl.ColisTourneeId
          WHERE ct.TourneeId = @oldTourId)
        THROW 52120, N'Commande refusée.', 1;
      SET @affectedSourceTourId = @oldTourId;
    END
    ELSE IF @sourceTourId IS NOT NULL THROW 52121, N'Commande refusée.', 1;

    DECLARE @candidateParcelId int = @parcelId;
    ${checkCapacity}
    IF @oldId IS NULL OR @oldTourId <> @tourId OR @oldStopId <> @deliveryStopId OR @oldCollectionId IS NOT NULL
    BEGIN
      SELECT @linkId = Id FROM dbo.ColisTournees WITH (UPDLOCK, HOLDLOCK)
        WHERE ColisId = @parcelId AND TourneeId = @tourId;
      IF @linkId IS NULL
      BEGIN
        INSERT dbo.ColisTournees (ColisId, TourneeId, EtapeLivraisonId)
          VALUES (@parcelId, @tourId, @deliveryStopId);
        SET @linkId = CONVERT(int, SCOPE_IDENTITY());
      END
        ELSE IF EXISTS (SELECT 1 FROM cockpit.Affectations WITH (UPDLOCK, HOLDLOCK)
          WHERE ColisTourneeId = @linkId AND ColisId = @parcelId AND TourneeId = @tourId)
      BEGIN
        UPDATE dbo.ColisTournees SET EtapeCollecteId = NULL, EtapeLivraisonId = @deliveryStopId
          WHERE Id = @linkId;
      END
      ELSE IF NOT EXISTS (SELECT 1 FROM dbo.ColisTournees WITH (UPDLOCK, HOLDLOCK)
        WHERE Id = @linkId AND EtapeCollecteId IS NULL AND EtapeLivraisonId = @deliveryStopId)
        THROW 52107, N'Commande refusée.', 1;

      UPDATE cockpit.Affectations SET FinAt = @now WHERE Id = @oldId;
      INSERT cockpit.Affectations
        (ColisId, ColisTourneeId, TourneeId, EtapeLivraisonId, DebutAt)
        VALUES (@parcelId, @linkId, @tourId, @deliveryStopId, @now);
      UPDATE cockpit.Incidents SET ResoluAt = @now
        WHERE ColisId = @parcelId AND Type = N'Replanification' AND ResoluAt IS NULL;
    END;`,

  reorder: `
    IF @tourState = N'Planifiee'
    BEGIN
      ${planned}
    END
    ELSE
    BEGIN
      ${underway}
    END;
    DECLARE @requested TABLE (Position int PRIMARY KEY, Id int UNIQUE);
    INSERT @requested (Position, Id)
      SELECT CONVERT(int, [key]) + 1, CONVERT(int, value)
      FROM OPENJSON(CONCAT(CONVERT(nvarchar(max), @stopIds), @stopIds2, @stopIds3, @stopIds4));
    DECLARE @stops TABLE (Id int PRIMARY KEY, Ordinal int NOT NULL, Movable bit NOT NULL);
    INSERT @stops (Id, Ordinal, Movable)
      SELECT Id, C25, CASE WHEN CockpitArriveeAt IS NULL AND CockpitClotureAt IS NULL THEN 1 ELSE 0 END
      FROM dbo.EtapesTournee WITH (UPDLOCK, HOLDLOCK) WHERE TourneeId = @tourId;
    DECLARE @includeFixed bit = 0, @requestedCount int = (SELECT COUNT(*) FROM @requested);
    IF @requestedCount = (SELECT COUNT(*) FROM @stops) SET @includeFixed = 1;
    ELSE IF @requestedCount <> (SELECT COUNT(*) FROM @stops WHERE Movable = 1)
      THROW 52118, N'Commande refusée.', 1;
    IF EXISTS (SELECT 1 FROM @requested r LEFT JOIN @stops s ON s.Id = r.Id
      WHERE s.Id IS NULL OR (@includeFixed = 0 AND s.Movable = 0))
      THROW 52118, N'Commande refusée.', 1;

    DECLARE @newOrders TABLE (Id int PRIMARY KEY, Ordinal int NOT NULL);
    INSERT @newOrders (Id, Ordinal)
      SELECT r.Id, slot.Ordinal FROM @requested r
      JOIN (SELECT Ordinal, ROW_NUMBER() OVER (ORDER BY Ordinal) AS Position FROM @stops
        WHERE Movable = 1 OR @includeFixed = 1) slot ON slot.Position = r.Position;
    IF EXISTS (SELECT 1 FROM @newOrders n JOIN @stops s ON s.Id = n.Id
      WHERE (s.Movable = 0 AND n.Ordinal <> s.Ordinal)
        OR (s.Movable = 1 AND n.Ordinal < (SELECT MAX(Ordinal) FROM @stops WHERE Movable = 0)))
      OR EXISTS (SELECT 1 FROM dbo.ColisTournees ct WITH (UPDLOCK, HOLDLOCK)
        JOIN @stops collection ON collection.Id = ct.EtapeCollecteId
        JOIN @stops delivery ON delivery.Id = ct.EtapeLivraisonId
        LEFT JOIN @newOrders newCollection ON newCollection.Id = collection.Id
        LEFT JOIN @newOrders newDelivery ON newDelivery.Id = delivery.Id
        WHERE ct.TourneeId = @tourId
          AND COALESCE(newCollection.Ordinal, collection.Ordinal) >= COALESCE(newDelivery.Ordinal, delivery.Ordinal))
      THROW 52118, N'Commande refusée.', 1;
    DELETE n FROM @newOrders n JOIN @stops s ON s.Id = n.Id WHERE n.Ordinal = s.Ordinal;
    DECLARE @maxOrder bigint = (SELECT MAX(Ordinal) FROM @stops);
    IF @maxOrder + (SELECT COUNT(*) FROM @newOrders) > 2147483647
      THROW 52118, N'Commande refusée.', 1;
    -- Move to unused positive slots before applying the permutation to the unique C25 key.
    UPDATE e SET C25 = CONVERT(int, @maxOrder + n.RowOffset)
      FROM dbo.EtapesTournee e JOIN (
        SELECT Id, ROW_NUMBER() OVER (ORDER BY Id) AS RowOffset FROM @newOrders) n ON n.Id = e.Id
      WHERE e.TourneeId = @tourId;
    UPDATE e SET C25 = n.Ordinal FROM dbo.EtapesTournee e JOIN @newOrders n ON n.Id = e.Id
      WHERE e.TourneeId = @tourId;`,

  load: `
    ${planned}
    ${parcel}
    DECLARE @assignmentId int, @collectionId int, @chargedAt datetime2(7), @dischargedAt datetime2(7);
    SELECT @assignmentId = Id, @collectionId = EtapeCollecteId, @chargedAt = ChargeAt, @dischargedAt = DechargeAt
      FROM cockpit.Affectations WITH (UPDLOCK, HOLDLOCK)
      WHERE TourneeId = @tourId AND ColisId = @parcelId AND FinAt IS NULL;
    IF @collectionId IS NOT NULL THROW 52109, N'Commande refusée.', 1;
    IF @assignmentId IS NULL OR @dischargedAt IS NOT NULL OR @parcelState NOT IN (N'Enregistre', N'EnTransit')
      OR (@departureWarehouse IS NOT NULL AND @warehouseId IS NOT NULL AND @warehouseId <> @departureWarehouse)
      OR (@chargedAt IS NULL AND @parcelTruck IS NOT NULL)
      OR (@chargedAt IS NOT NULL AND (@parcelState <> N'EnTransit' OR @parcelTruck IS NULL OR @parcelTruck <> @truckId))
      THROW 52107, N'Commande refusée.', 1;
    ${resourcesAvailable}
    DECLARE @candidateParcelId int = @parcelId;
    ${checkCapacity}
    IF @chargedAt IS NULL
    BEGIN
      EXEC dbo.MettreAJourSuiviColis @ColisId = @parcelId, @C19 = N'EnTransit',
        @EntrepotId = NULL, @CamionId = @truckId, @C29 = N'Chargement confirmé en tournée.';
      UPDATE cockpit.Affectations SET ChargeAt = @now WHERE Id = @assignmentId;
    END;`,

  start: `
    ${planned}
    IF EXISTS (SELECT 1 FROM cockpit.Affectations WITH (UPDLOCK, HOLDLOCK)
      WHERE TourneeId = @tourId AND FinAt IS NULL AND EtapeCollecteId IS NOT NULL)
      THROW 52109, N'Commande refusée.', 1;
    IF NOT EXISTS (SELECT 1 FROM cockpit.Affectations WITH (UPDLOCK, HOLDLOCK)
      WHERE TourneeId = @tourId AND FinAt IS NULL)
      OR EXISTS (SELECT 1 FROM dbo.ColisTournees ct WITH (UPDLOCK, HOLDLOCK)
        WHERE ct.TourneeId = @tourId AND NOT EXISTS (
          SELECT 1 FROM cockpit.Affectations a WITH (UPDLOCK, HOLDLOCK)
          WHERE a.ColisTourneeId = ct.Id AND a.TourneeId = @tourId AND a.ColisId = ct.ColisId))
      OR EXISTS (SELECT 1 FROM cockpit.Affectations a WITH (UPDLOCK, HOLDLOCK)
        JOIN dbo.Colis c WITH (UPDLOCK, HOLDLOCK) ON c.Id = a.ColisId
        LEFT JOIN dbo.EtapesTournee e WITH (UPDLOCK, HOLDLOCK)
          ON e.Id = a.EtapeLivraisonId AND e.TourneeId = @tourId
        WHERE a.TourneeId = @tourId AND a.FinAt IS NULL
          AND (a.ChargeAt IS NULL OR a.DechargeAt IS NOT NULL OR c.C19 <> N'EnTransit'
            OR c.CamionId IS NULL OR c.CamionId <> @truckId OR c.EntrepotId IS NOT NULL
            OR e.Id IS NULL OR e.C26 <> N'Livraison' OR ${deliveryAddressMismatch}))
      THROW 52113, N'Commande refusée.', 1;
    ${resourcesAvailable}
    DECLARE @candidateParcelId int;
    ${checkCapacity}
    DECLARE @parcelToStart int = 0;
    WHILE 1 = 1
    BEGIN
      SELECT @parcelToStart = MIN(ColisId) FROM cockpit.Affectations WITH (UPDLOCK, HOLDLOCK)
        WHERE TourneeId = @tourId AND FinAt IS NULL AND ColisId > @parcelToStart;
      IF @parcelToStart IS NULL BREAK;
      EXEC dbo.MettreAJourSuiviColis @ColisId = @parcelToStart, @C19 = N'EnLivraison',
        @EntrepotId = NULL, @CamionId = @truckId, @C29 = N'Départ de la tournée confirmé.';
    END;
    UPDATE dbo.Tournees SET C19 = N'EnCours', C38 = @now WHERE Id = @tourId;`,

  arrive: `
    ${underway}
    ${openVisit}
    IF @visitId IS NULL OR @visitId <> @stopId OR @visitArrived IS NOT NULL
      THROW 52108, N'Commande refusée.', 1;
    UPDATE dbo.EtapesTournee SET CockpitArriveeAt = @now WHERE Id = @visitId;`,

  attempt: `
    ${underway}
    ${openVisit}
    IF @visitId IS NULL OR @visitType <> N'Livraison' OR @visitArrived IS NULL
      THROW 52108, N'Commande refusée.', 1;
    ${parcel}
    DECLARE @assignmentId int, @linkId int, @dischargedAt datetime2(7);
    SELECT @assignmentId = a.Id, @linkId = a.ColisTourneeId, @dischargedAt = a.DechargeAt
      FROM cockpit.Affectations a WITH (UPDLOCK, HOLDLOCK)
      JOIN dbo.ColisTournees ct WITH (UPDLOCK, HOLDLOCK)
        ON ct.Id = a.ColisTourneeId AND ct.ColisId = a.ColisId AND ct.TourneeId = a.TourneeId
      WHERE a.TourneeId = @tourId AND a.ColisId = @parcelId AND a.EtapeLivraisonId = @visitId
        AND a.FinAt IS NULL AND a.ChargeAt IS NOT NULL;
    IF EXISTS (SELECT 1 FROM dbo.TentativesLivraison WITH (UPDLOCK, HOLDLOCK)
      WHERE CockpitAffectationId = @assignmentId
        OR (ColisTourneeId = @linkId AND CockpitAffectationId IS NULL))
      THROW 52115, N'Commande refusée.', 1;
    IF @assignmentId IS NULL OR @dischargedAt IS NOT NULL OR @parcelState <> N'EnLivraison' OR @parcelTruck IS NULL
      OR @parcelTruck <> @truckId OR @warehouseId IS NOT NULL
      THROW 52107, N'Commande refusée.', 1;
    IF EXISTS (SELECT 1 FROM dbo.EtapesTournee e WITH (UPDLOCK, HOLDLOCK)
      JOIN dbo.Colis c WITH (UPDLOCK, HOLDLOCK) ON c.Id = @parcelId
      WHERE e.Id = @visitId AND (${deliveryAddressMismatch}))
      THROW 52108, N'Commande refusée.', 1;
    IF @outcome = N'Livre' AND @photoAvailable <> 1 THROW 52116, N'Commande refusée.', 1;
    IF @outcome = N'Livre' AND NOT EXISTS (
      SELECT 1 FROM cockpit.DepotsPhoto WITH (UPDLOCK, HOLDLOCK)
      WHERE Id = @depositId AND ColisId = @parcelId AND TenantId = @tenantId AND ObjectId = @objectId
        AND PreuveId IS NULL AND ExpireAt > SYSUTCDATETIME())
      THROW 52116, N'Commande refusée.', 1;

    INSERT dbo.TentativesLivraison (ColisTourneeId, CockpitAffectationId, C34, C35)
      VALUES (@linkId, @assignmentId, @now, @outcome);
    SET @attemptId = CONVERT(int, SCOPE_IDENTITY());
    IF @outcome = N'Livre'
    BEGIN
      INSERT dbo.PreuvesLivraison (TentativeLivraisonId, C30, C31, C33)
        VALUES (@attemptId, @now, @recipientName, N'private-media:v1:' + LOWER(CONVERT(varchar(36), @depositId)));
      SET @proofId = CONVERT(int, SCOPE_IDENTITY());
      UPDATE cockpit.DepotsPhoto SET PreuveId = @proofId
        WHERE Id = @depositId AND ColisId = @parcelId AND TenantId = @tenantId AND ObjectId = @objectId
          AND PreuveId IS NULL AND ExpireAt > SYSUTCDATETIME();
      IF @@ROWCOUNT <> 1 THROW 52116, N'Commande refusée.', 1;
      EXEC dbo.MettreAJourSuiviColis @ColisId = @parcelId, @C19 = N'Livre',
        @EntrepotId = NULL, @CamionId = NULL, @C29 = N'Livraison confirmée avec preuve.';
      UPDATE cockpit.Affectations SET DechargeAt = @now WHERE Id = @assignmentId;
    END
    ELSE
    BEGIN
      INSERT cockpit.Incidents (TourneeId, ColisId, TentativeId, Type, Motif, DebutAt)
        VALUES (@tourId, @parcelId, @attemptId, N'Replanification', @outcome, @now);
    END;`,

  close: `
    ${underway}
    ${openVisit}
    IF @visitId IS NULL OR @visitId <> @stopId OR @visitArrived IS NULL
      THROW 52108, N'Commande refusée.', 1;
    IF EXISTS (SELECT 1 FROM cockpit.Affectations a WITH (UPDLOCK, HOLDLOCK)
      WHERE a.TourneeId = @tourId AND a.EtapeCollecteId = @visitId AND a.FinAt IS NULL AND a.ChargeAt IS NULL)
      THROW 52109, N'Commande refusée.', 1;
    IF EXISTS (SELECT 1 FROM cockpit.Affectations a WITH (UPDLOCK, HOLDLOCK)
      WHERE a.TourneeId = @tourId AND a.EtapeLivraisonId = @visitId AND a.FinAt IS NULL
        AND NOT EXISTS (SELECT 1 FROM dbo.TentativesLivraison tl WITH (UPDLOCK, HOLDLOCK)
          WHERE tl.CockpitAffectationId = a.Id AND tl.ColisTourneeId = a.ColisTourneeId
            AND ((tl.C35 <> N'Livre' AND a.DechargeAt IS NULL)
              OR (tl.C35 = N'Livre' AND a.DechargeAt IS NOT NULL))))
      THROW 52117, N'Commande refusée.', 1;
    UPDATE dbo.EtapesTournee SET CockpitClotureAt = @now WHERE Id = @visitId;
    UPDATE cockpit.Affectations SET FinAt = @now
      WHERE TourneeId = @tourId AND EtapeLivraisonId = @visitId AND FinAt IS NULL AND DechargeAt IS NOT NULL;
    IF NOT EXISTS (SELECT 1 FROM dbo.EtapesTournee WITH (UPDLOCK, HOLDLOCK)
      WHERE TourneeId = @tourId AND CockpitClotureAt IS NULL)
      UPDATE dbo.Tournees SET C19 = N'Terminee', C39 = @now WHERE Id = @tourId;`,

  unload: `
    IF @tourState <> N'Terminee' OR @actualEnd IS NULL OR @departureWarehouse IS NULL
      THROW 52122, N'Commande refusée.', 1;
    ${parcel}
    DECLARE @unloadId int;
    SELECT @unloadId = a.Id FROM cockpit.Affectations a WITH (UPDLOCK, HOLDLOCK)
    JOIN dbo.TentativesLivraison x WITH (UPDLOCK, HOLDLOCK) ON x.CockpitAffectationId = a.Id
    WHERE a.ColisId = @parcelId AND a.TourneeId = @tourId AND a.FinAt IS NULL
      AND a.ChargeAt IS NOT NULL AND a.DechargeAt IS NULL AND x.C35 <> N'Livre';
    IF @unloadId IS NULL OR @parcelState <> N'EnLivraison' OR @warehouseId IS NOT NULL
      OR @parcelTruck IS NULL OR @parcelTruck <> @truckId
      THROW 52122, N'Commande refusée.', 1;
    EXEC dbo.MettreAJourSuiviColis @ColisId = @parcelId, @C19 = N'EnTransit',
      @EntrepotId = @departureWarehouse, @CamionId = NULL, @C29 = N'Déchargement au dépôt confirmé.';
    UPDATE cockpit.Affectations SET DechargeAt = @now, FinAt = @now WHERE Id = @unloadId;`,

  delay: `
    ${underway}
    IF EXISTS (SELECT 1 FROM cockpit.Incidents WITH (UPDLOCK, HOLDLOCK)
      WHERE TourneeId = @tourId AND Type = N'Retard' AND ResoluAt IS NULL AND FinPrevueAt > @now)
      THROW 52119, N'Commande refusée.', 1;
    INSERT cockpit.Incidents (TourneeId, Type, Motif, DebutAt, FinPrevueAt)
      VALUES (@tourId, N'Retard', @reason, @now, DATEADD(minute, @minutes, @now));`,

  resolveDelay: `
    UPDATE cockpit.Incidents SET ResoluAt = @now
      WHERE Id = @incidentId AND TourneeId = @tourId AND Type = N'Retard' AND ResoluAt IS NULL;
    IF @@ROWCOUNT <> 1 THROW 52119, N'Commande refusée.', 1;`,
};

/** Encodes the permutation without exceeding SqlReader's 500-code-unit text bindings. */
function commandParameters(command: Command): SqlParameter[] {
  switch (command.kind) {
    case "assign": return [
      { name: "trackingNumber", kind: "uuid", value: command.trackingNumber },
      { name: "deliveryStopId", kind: "int", value: command.deliveryStopId },
      { name: "collectionStopId", kind: "int", value: command.collectionStopId ?? null },
      { name: "sourceTourId", kind: "int", value: command.source?.tourId ?? null },
      { name: "expectedSourceRevision", kind: "text", value: command.source?.revision ?? "" },
    ];
    case "reorder": {
      const json = JSON.stringify(command.stopIds);
      return ["stopIds", "stopIds2", "stopIds3", "stopIds4"].map((name, index) =>
        ({ name, kind: "text", value: json.slice(index * 500, (index + 1) * 500) }));
    }
    case "load":
    case "unload": return [{ name: "trackingNumber", kind: "uuid", value: command.trackingNumber }];
    case "start": return [];
    case "arrive":
    case "close": return [{ name: "stopId", kind: "int", value: command.stopId }];
    case "attempt": return [
      { name: "trackingNumber", kind: "uuid", value: command.trackingNumber },
      { name: "outcome", kind: "text", value: command.outcome },
      { name: "recipientName", kind: "text", value: command.recipientName ?? "" },
      ...(command.depositId ? [{ name: "depositId", kind: "uuid", value: command.depositId } as const] : []),
    ];
    case "delay": return [
      { name: "minutes", kind: "int", value: command.minutes },
      { name: "reason", kind: "text", value: command.reason },
    ];
    case "resolveDelay": return [{ name: "incidentId", kind: "int", value: command.incidentId }];
  }
}

/**
 * Applies one authenticated command and commits its revision and outbox together.
 * The operations role must already be verified by the caller; driver membership is rechecked in SQL,
 * including on replay. A retry of the original payload returns its original revision and identifiers.
 * A fresh successful delivery additionally requires an availability check of the private file.
 * @throws {@link RunCommandProblem} A safe validation, authorization, conflict or service failure.
 */
export async function runCommand(
  database: SqlReader, actor: Actor, scope: Scope, tourId: number, input: Command,
  checkPhoto?: (depositId: string) => Promise<boolean>,
): Promise<Result> {
  const parsed = commandSchema.safeParse(input);
  if (!parsed.success || !id.safeParse(tourId).success) {
    throw new RunCommandProblem(400, "INVALID_COMMAND", "La commande de tournée est invalide.");
  }
  const command = parsed.data;
  if (!uuid.safeParse(actor.tenantId).success || !uuid.safeParse(actor.objectId).success ||
      (scope !== "operations" && scope !== "driver")) {
    throw new RunCommandProblem(403, "FORBIDDEN", "Vous n’êtes pas habilité à agir sur cette tournée.");
  }
  const isOperationsCommand = command.kind === "assign" || command.kind === "reorder";
  if (isOperationsCommand !== (scope === "operations")) {
    throw new RunCommandProblem(403, "FORBIDDEN", "Vous n’êtes pas habilité à exécuter cette commande.");
  }
  const { key, ...body } = command;
  const fields = Object.entries(body).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  const fingerprint = createHash("sha256").update(JSON.stringify(fields)).digest("hex");

  try {
    const photoAvailable = command.kind === "attempt" && command.outcome === "Livre" && command.depositId &&
      await checkPhoto?.(command.depositId);
    const rows = await database.query(`
      SET NOCOUNT ON;
      SET XACT_ABORT ON;
      BEGIN TRY
        BEGIN TRANSACTION;
        DECLARE @lock int;
        EXEC @lock = sys.sp_getapplock @Resource = N'R4T.Cockpit.TourPlanning.v1',
          @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
        IF @lock < 0 THROW 52100, N'Commande refusée.', 1;

        DECLARE @driverId int, @truckId int, @departureWarehouse int, @tourState nvarchar(30),
          @actualStart datetime2(7), @actualEnd datetime2(7);
        SELECT @driverId = ChauffeurId, @truckId = CamionId, @departureWarehouse = EntrepotDepartId,
          @tourState = C19, @actualStart = C38, @actualEnd = C39
          FROM dbo.Tournees WITH (UPDLOCK, HOLDLOCK) WHERE Id = @tourId;
        IF @scope = 'driver' AND NOT EXISTS (
          SELECT 1 FROM dbo.Tournees t WITH (UPDLOCK, HOLDLOCK)
          JOIN dbo.Chauffeurs ch WITH (UPDLOCK, HOLDLOCK) ON ch.Id = t.ChauffeurId AND ch.C07 = 1
          JOIN cockpit.Habilitations h WITH (UPDLOCK, HOLDLOCK) ON h.ChauffeurId = ch.Id
          WHERE t.Id = @tourId AND h.TenantId = @tenantId AND h.ObjectId = @objectId)
          THROW 52101, N'Commande refusée.', 1;
        IF @truckId IS NULL THROW 52102, N'Commande refusée.', 1;

        DECLARE @revision bigint, @cachedTourId int, @cachedFingerprint char(64), @result nvarchar(max);
        SELECT @revision = Id, @cachedTourId = TourneeId, @cachedFingerprint = Empreinte, @result = Resultat
          FROM cockpit.Commandes WITH (UPDLOCK, HOLDLOCK)
          WHERE TenantId = @tenantId AND ObjectId = @objectId AND Portee = @scope AND Cle = @key;
        IF @revision IS NOT NULL
        BEGIN
          IF @cachedTourId <> @tourId OR @cachedFingerprint <> @fingerprint
            THROW 52103, N'Commande refusée.', 1;
        END
        ELSE
        BEGIN
          SELECT @revision = ISNULL(MAX(Id), 0) FROM cockpit.Commandes WITH (UPDLOCK, HOLDLOCK)
            WHERE TourneeId = @tourId;
          IF @revision <> CONVERT(bigint, @expectedRevision) THROW 52104, N'Commande refusée.', 1;
          DECLARE @now datetime2(7) = SYSUTCDATETIME(), @attemptId int, @proofId int, @affectedSourceTourId int;
          ${command.kind === "attempt" && command.depositId === undefined ? "DECLARE @depositId uniqueidentifier;" : ""}
          ${bodies[command.kind]}

          SELECT @result = (SELECT @attemptId AS attemptId, @proofId AS proofId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
          -- The old tour also needs its own revision; its internal key is never used for client replay.
          IF @affectedSourceTourId IS NOT NULL
          BEGIN
            INSERT cockpit.Commandes (TourneeId, TenantId, ObjectId, Portee, Cle, Empreinte, Resultat)
              VALUES (@affectedSourceTourId, @tenantId, @objectId, @scope, NEWID(), @fingerprint, N'{}');
            DECLARE @sourceRevision bigint = CONVERT(bigint, SCOPE_IDENTITY());
            INSERT cockpit.Outbox (TourneeId, Revision) VALUES (@affectedSourceTourId, @sourceRevision);
          END;
          INSERT cockpit.Commandes (TourneeId, TenantId, ObjectId, Portee, Cle, Empreinte, Resultat)
            VALUES (@tourId, @tenantId, @objectId, @scope, @key, @fingerprint, @result);
          SET @revision = CONVERT(bigint, SCOPE_IDENTITY());
          INSERT cockpit.Outbox (TourneeId, Revision) VALUES (@tourId, @revision);
        END;
        COMMIT TRANSACTION;
        SELECT CONVERT(varchar(19), @revision) AS revision, @result AS result;
      END TRY
      BEGIN CATCH
        IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
        THROW;
      END CATCH;`, [
      { name: "tourId", kind: "int", value: tourId },
      { name: "tenantId", kind: "uuid", value: actor.tenantId },
      { name: "objectId", kind: "uuid", value: actor.objectId },
      { name: "scope", kind: "text", value: scope },
      { name: "key", kind: "uuid", value: key },
      { name: "fingerprint", kind: "text", value: fingerprint },
      { name: "expectedRevision", kind: "text", value: command.revision },
      ...(command.kind === "attempt" ? [{ name: "photoAvailable", kind: "int", value: photoAvailable ? 1 : 0 } as const] : []),
      ...commandParameters(command),
    ]);
    if (rows.length !== 1) throw new Error();
    const row = z.object({ revision, result: z.string() }).parse(rows[0]);
    return { revision: row.revision, ...resultSchema.parse(JSON.parse(row.result)) };
  } catch (error) {
    const number = (error as { number?: unknown } | null)?.number;
    const failure = typeof number === "number" ? failures[number] : undefined;
    if (failure) throw new RunCommandProblem(...failure);
    throw new RunCommandProblem(500, "RUN_COMMAND_FAILED", "La commande de tournée n’a pas pu être confirmée.");
  }
}
