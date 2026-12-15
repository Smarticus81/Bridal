import retail from "../retail/router";
import { Router, type IRouter } from "express";
import healthRouter from "./health";
import storageRouter from "./storage";
import venuesRouter from "./venues";
import sessionsRouter from "./sessions";
import galleryStylesRouter from "./galleryStyles";
import billingRouter from "./billing";
import dressesRouter from "./dresses";
import lookbooksRouter from "./lookbooks";
import reactionsRouter from "./reactions";
import leadsRouter from "./leads";
import shopAuthRouter from "./shopAuth";
import shopAccessRouter from "./shopAccess";
import tryonLooksRouter from "./tryonLooks";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/retail", retail);
router.use("/shop", shopAuthRouter);
router.use(storageRouter);
router.use(venuesRouter);
router.use(sessionsRouter);
router.use(galleryStylesRouter);
router.use(billingRouter);
router.use(dressesRouter);
router.use(lookbooksRouter);
router.use(reactionsRouter);
router.use(leadsRouter);
router.use(shopAccessRouter);
router.use(tryonLooksRouter);

export default router;
