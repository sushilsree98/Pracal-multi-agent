import express from "express";
import simulateRoutes from "./routes/simulate.routes.js";

const app = express();

app.use(express.json({ limit: "2mb" }));

app.get("/healthz", (_req, res) => {
  res.status(200).json({ ok: true });
});

app.use("/simulate", simulateRoutes);

app.use((err, _req, res, _next) => {
  const status = err.statusCode ?? err.status ?? 500;
  const message =
    status === 500 && process.env.NODE_ENV === "production"
      ? "Internal Server Error"
      : err.message ?? "Internal Server Error";
  res.status(status).json({ error: message });
});

export default app;
