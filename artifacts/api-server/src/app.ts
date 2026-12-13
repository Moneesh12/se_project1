import express, { type Express } from "express";
import cors from "cors";
import router from "./routes";
import { httpMetrics, metricsHandler, requestLogger } from "./middleware/observability";

const app: Express = express();

app.use(requestLogger);
app.use(httpMetrics);
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/metrics", metricsHandler);
app.use("/api", router);
export default app;
