import { Router } from "express";
import { upload } from "../../lib/multer.js";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { OutageController } from "./outage.controller.js";
import { OutageValidation as V } from "./outage.validation.js";

const router = Router();

// multipart/form-data: optional file "image" + text field "data" = JSON string of the body
router.post(
  "/",
  auth("CUSTOMER"),
  upload.single("image"),
  validateRequest(V.create),
  OutageController.create,
);

// Same URL for all 3 roles — the service scopes the results to the caller
router.get("/", auth(), OutageController.getAll);
router.get("/:id", auth(), OutageController.getById);

router.patch("/:id/assign", auth("ADMIN"), validateRequest(V.assign), OutageController.assign);
router.patch(
  "/:id/status",
  auth("TECHNICIAN"),
  validateRequest(V.updateStatus),
  OutageController.updateStatus,
);
router.patch("/:id/cancel", auth("CUSTOMER"), validateRequest(V.cancel), OutageController.cancel);
router.patch("/:id/reject", auth("ADMIN"), validateRequest(V.reject), OutageController.reject);
router.delete("/:id", auth("ADMIN"), OutageController.softDelete);

export const OutageRoutes = router;
