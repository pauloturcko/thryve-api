import express, { NextFunction, Request, Response } from "express";
import cors from "cors";
import "dotenv/config";
import swaggerUi from "swagger-ui-express";
import { swaggerDocument } from "./docs/swagger";
import { userRouter } from "./http/routes/user-routes";
import { authRouter } from "./http/routes/auth-routes";
import { cardRouter } from "./http/routes/card-routes";
import { paymentMethodsRouter } from "./http/routes/payment-methods-routes";
import { bankAccountRouter } from "./http/routes/bank-account-routes";
import { categoryRouter } from "./http/routes/category-routes";
import { incomeRouter } from "./http/routes/income-routes";
import { expenseRouter } from "./http/routes/expense-routes";
import { expenseDraftRouter } from "./http/routes/expense-draft-routes";
import { systemPreferencesRouter } from "./http/routes/system-preferences-routes";
import { profilePictureRouter } from "./http/routes/profile-picture-routes";
import { goalRouter } from "./http/routes/goal-routes";
import { investmentRouter } from "./http/routes/investment-routes";
import { indexRateRouter } from "./http/routes/index-rate-routes";
import { reportRouter } from "./http/routes/report-routes";
import { ErrorCode } from "./errors";
import { rateLimit } from "./http/middlewares/rate-limit-middleware";

export const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
const normalizeOrigin = (origin: string) => origin.trim().replace(/\/+$/, "");

const allowedOrigins = [
  "http://localhost:3000",
  "https://thryve.pauloturcko.dev",
  ...(process.env.CLIENT_URL ?? "").split(","),
]
  .map(normalizeOrigin)
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      const isAllowed =
        !origin || allowedOrigins.includes("*") || allowedOrigins.includes(normalizeOrigin(origin));
      callback(null, isAllowed);
    },
    credentials: true,
    exposedHeaders: ["Content-Disposition"],
  })
);
app.use(express.json());

app.use("/swagger", swaggerUi.serve, swaggerUi.setup(swaggerDocument))

app.use("/users/login", rateLimit({name: "login", max: 10, windowMs: 15 * 60 * 1000}));
app.use("/users/refresh", rateLimit({name: "refresh", max: 30, windowMs: 15 * 60 * 1000}));
app.use("/users/register", rateLimit({name: "register", max: 5, windowMs: 60 * 60 * 1000}));
app.use("/users", userRouter);
app.use("/users", authRouter);
app.use("/cards", cardRouter);
app.use("/payment-method", paymentMethodsRouter);
app.use("/bank-accounts", bankAccountRouter);
app.use("/categories", categoryRouter);
app.use("/incomes", incomeRouter);
app.use("/expenses", expenseRouter);
app.use("/expense-drafts", expenseDraftRouter);
app.use("/system-preferences", systemPreferencesRouter);
app.use("/profile-picture", profilePictureRouter);
app.use("/goals", goalRouter);
app.use("/investments", investmentRouter);
app.use("/indexes", indexRateRouter);
app.use("/reports", reportRouter);

app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
  if (error instanceof SyntaxError && "type" in error && error.type === "entity.parse.failed") {
    return res.status(400).json({ code: ErrorCode.invalidJson, message: "Invalid JSON" });
  }
  return next(error);
});

app.get("/", (req, res) => {
  res.send("DB Connected!");
});
