import { describe, it } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { assertJwtSecret, generateToken, verifyToken } from "../../src/utils/jwt";
import { generateRefreshToken, hashRefreshToken, REFRESH_TOKEN_DAYS, refreshTokenExpiry } from "../../src/utils/refresh-token";

describe("Token de acesso (JWT)", () => {
    it("assina com o userId e vence em 1 hora", () => {
        const payload = jwt.decode(generateToken(7)) as {userId: number, iat: number, exp: number};
        assert.equal(payload.userId, 7);
        assert.equal(payload.exp - payload.iat, 3600);
    });

    it("sem JWT_SECRET não assina, não valida e a API não sobe", () => {
        const original = process.env.JWT_SECRET;
        try {
            delete process.env.JWT_SECRET;
            assert.throws(() => assertJwtSecret());
            assert.throws(() => generateToken(1));
            assert.throws(() => verifyToken("qualquer"));
        } finally {
            process.env.JWT_SECRET = original;
        }
    });

    it("recusa token assinado com outra chave, sem assinatura ou com outro algoritmo", () => {
        const forged = jwt.sign({userId: 1}, "outra-chave");
        assert.throws(() => verifyToken(forged));

        const unsigned = jwt.sign({userId: 1}, "", {algorithm: "none"});
        assert.throws(() => verifyToken(unsigned));

        const otherAlgorithm = jwt.sign({userId: 1}, process.env.JWT_SECRET!, {algorithm: "HS512"});
        assert.throws(() => verifyToken(otherAlgorithm));
    });

    it("recusa token vencido", () => {
        const expired = jwt.sign({userId: 1, exp: Math.floor(Date.now() / 1000) - 10}, process.env.JWT_SECRET!);
        assert.throws(() => verifyToken(expired));
    });
});

describe("Refresh token", () => {
    it("é aleatório, longo e diferente a cada vez", () => {
        const tokens = new Set(Array.from({length: 50}, generateRefreshToken));
        assert.equal(tokens.size, 50);
        for (const token of tokens) assert.ok(token.length >= 64);
    });

    it("guarda só o hash, sempre igual para o mesmo token", () => {
        const token = generateRefreshToken();
        assert.equal(hashRefreshToken(token), hashRefreshToken(token));
        assert.notEqual(hashRefreshToken(token), token);
        assert.match(hashRefreshToken(token), /^[0-9a-f]{64}$/);
    });

    it("vence em 90 dias", () => {
        const days = (refreshTokenExpiry().getTime() - Date.now()) / 86_400_000;
        assert.equal(REFRESH_TOKEN_DAYS, 90);
        assert.ok(Math.abs(days - 90) < 0.01);
    });
});
