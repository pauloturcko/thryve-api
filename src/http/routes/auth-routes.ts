import {Router} from "express";
import {AuthController} from "../controllers/auth-controller";

const authRouter = Router();
const authController = new AuthController();

authRouter.post("/login", (req, res) => authController.authentication(req, res));
authRouter.post("/refresh", (req, res) => authController.refresh(req, res));
authRouter.post("/logout", (req, res) => authController.logout(req, res));

export {authRouter}