import "dotenv/config";
import http from "http";
import { app } from "./app";
import { appDataSource } from "./db/config/data-source";
import { seedPaymentMethods } from "./db/seeds/payment-methods-seed";
import { assertJwtSecret } from "./utils/jwt";

const PORT = process.env.PORT || 3000;

assertJwtSecret();

appDataSource
  .initialize()
  .then(async () => {
    console.log("Database connected successfully!");

    await seedPaymentMethods(appDataSource);

    const server = http.createServer(app);
    server.listen(Number(PORT), "0.0.0.0", () => {
      console.log(`Listening on port: ${PORT}`);
    });
  })
  .catch((error) => {
    console.error("Error starting the API:", error);
  });
