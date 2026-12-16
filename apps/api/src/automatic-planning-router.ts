import express from "express";
import { z } from "zod";
import { HttpProblem } from "./app.js";
import { automaticPlanningInput } from "./automatic-planning.js";
import { automaticPlanningCommit, type AutomaticPlanningService } from "./automatic-planning-service.js";
import { RunCommandProblem } from "./run-commands.js";

/** Mounted beneath the server-validated Operations policy, never a public or driver endpoint. */
export function createAutomaticPlanningRouter(service: Pick<AutomaticPlanningService, "preview" | "commit">) {
  const router = express.Router();
  router.post("/automatic-planning/preview", express.json({ limit: "4kb" }), async (request, response) => {
    response.json(await service.preview(automaticPlanningInput.parse(request.body)));
  });
  router.post("/automatic-planning/commit", express.json({ limit: "4kb" }), async (request, response) => {
    const actor = z.object({ tenantId: z.uuid(), objectId: z.uuid(), roles: z.array(z.string()) })
      .parse(response.locals.principal);
    try {
      response.json(await service.commit(actor, automaticPlanningCommit.parse(request.body)));
    } catch (error) {
      if (error instanceof RunCommandProblem) throw new HttpProblem(error.status, error.code, error.message);
      throw error;
    }
  });
  return router;
}
