import "dotenv/config";

// One typed object for every environment value. The rest of the code imports `config`
// and never touches process.env directly, so a missing variable is easy to find.
const env = (key: string, fallback = "") => process.env[key] ?? fallback;

export const config = {
  node_env: env("NODE_ENV", "development"),
  is_production: env("NODE_ENV") === "production",
  port: Number(env("PORT", "5000")),
  database_url: env("DATABASE_URL"),
  redis_url: env("REDIS_URL"),
  backend_url: env("BACKEND_URL", "http://localhost:5000"),
  client_url: env("CLIENT_URL", "http://localhost:5000"),

  bcrypt_salt_rounds: Number(env("BCRYPT_SALT_ROUNDS", "10")),
  jwt: {
    access_secret: env("JWT_ACCESS_SECRET", "dev-access-secret"),
    access_expires_in: env("JWT_ACCESS_EXPIRES_IN", "1d"),
    refresh_secret: env("JWT_REFRESH_SECRET", "dev-refresh-secret"),
    refresh_expires_in: env("JWT_REFRESH_EXPIRES_IN", "30d"),
  },

  super_admin: {
    email: env("SUPER_ADMIN_EMAIL", "admin@loadshedding.com"),
    password: env("SUPER_ADMIN_PASSWORD", "Admin@12345"),
  },

  google: {
    client_id: env("GOOGLE_CLIENT_ID"),
    client_secret: env("GOOGLE_CLIENT_SECRET"),
  },

  stripe: {
    secret_key: env("STRIPE_SECRET_KEY"),
    webhook_secret: env("STRIPE_WEBHOOK_SECRET"),
    // Lowercase ISO currency code supported by Stripe Checkout (e.g. "bdt" or "usd")
    currency: env("STRIPE_CURRENCY", "bdt").toLowerCase(),
  },

  cloudinary: {
    cloud_name: env("CLOUDINARY_CLOUD_NAME"),
    api_key: env("CLOUDINARY_API_KEY"),
    api_secret: env("CLOUDINARY_API_SECRET"),
  },

  smtp: {
    host: env("SMTP_HOST"),
    port: Number(env("SMTP_PORT", "587")),
    user: env("SMTP_USER"),
    pass: env("SMTP_PASS"),
    from: env("SMTP_FROM", "Load Shedding <no-reply@loadshedding.com>"),
  },
};
