import { createHash, randomBytes } from "crypto";

export const REFRESH_TOKEN_DAYS = 90;

export const generateRefreshToken = () => randomBytes(48).toString("base64url");

export const hashRefreshToken = (token: string) => createHash("sha256").update(token).digest("hex");

export const refreshTokenExpiry = () => new Date(Date.now() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000);
