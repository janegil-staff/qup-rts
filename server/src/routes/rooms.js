// server/src/routes/rooms.js
import { Router } from "express";
import { listRooms, postRoom, showRoom } from "../controllers/roomsController.js";

const router = Router();

router.get("/", listRooms);
router.post("/", postRoom);
router.get("/:code", showRoom);

export default router;
