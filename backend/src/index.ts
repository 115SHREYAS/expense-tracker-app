import env from "./utils/env"; // must be first — loads .env before other imports
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import authRoutes from "./routes/auth";
import transactionRoutes from "./routes/transactions";
import categoryRoutes from "./routes/categories";
import analyticsRoutes from "./routes/analytics";
import uploadRoutes from "./routes/upload";
import budgetRoutes from "./routes/budgets";
import goalRoutes from "./routes/goals";
import ledgerRoutes from "./routes/ledger";
import { Invalid } from "./services/ledger";
import { z } from "zod";
import { MulterError } from "multer";

const app = express();
const PORT = process.env.PORT || 3001;

// Security: Helmet middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https:"],
    },
  },
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true
  }
}));

// CORS configuration with multiple allowed origins
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  process.env.FRONTEND_URL
].filter(Boolean); // Remove undefined values

app.use(cors({ 
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, Postman, etc.)
    if (!origin) return callback(null, true);
    
    if (allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  }, 
  credentials: true 
}));

// Rate limiting — relaxed for local dev, tighter in production
const isDev = env === "des" || env === "dev";

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: isDev || env === "test" ? 1000 : 100,
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: isDev ? 50 : 5,
  message: 'Too many authentication attempts, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Apply rate limiting
app.use("/api/", generalLimiter);
app.use("/api/auth/login", authLimiter);
app.use("/api/auth/register", authLimiter);

app.use("/api/upload", uploadRoutes);
app.use(express.json());
app.use("/api/auth", authRoutes);
app.use("/api/transactions", transactionRoutes);
app.use("/api/categories", categoryRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/budgets", budgetRoutes);
app.use("/api/goals", goalRoutes);
app.use("/api/ledger",ledgerRoutes);

const errors: express.ErrorRequestHandler = (error:unknown,_req,res,_next) => {
  if(error instanceof Invalid) res.status(error.status).json({error:error.message});
  else if(error instanceof MulterError) res.status(400).json({error:"Choose one file up to 10 MB."});
  else if(error instanceof Error && "status" in error && (error.status===400 || error.status===413)) res.status(error.status).json({error:"Invalid or oversized request"});
  else if(error instanceof z.ZodError) res.status(400).json({error:error.issues[0]?.message || "Check the fields"});
  else if(error instanceof Error && "code" in error && error.code==="P2002") res.status(409).json({error:"This record already exists. Check the name or bill reference."});
  else {
    console.error("Ledger operation failed",error instanceof Error?error.name:"unknown");
    res.status(500).json({error:"Could not complete this operation"});
  }
};
app.use(errors);

app.get("/api/health", (_req, res) => {
  res.json({ 
    status: "ok", 
    environment: env,
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

if(require.main===module) app.listen(PORT, () => {
  console.log(`Server running on port ${PORT} [env: ${env}]`);
});

export default app;
