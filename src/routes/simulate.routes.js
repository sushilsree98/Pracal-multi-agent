import { Router } from "express";
import * as simulateController from "../controllers/simulate.controller.js";

const router = Router();

router.post("/", simulateController.startSimulation);
router.get("/:id/status", simulateController.getSimulationQueueStatus);

export default router;
