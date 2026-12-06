import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import jwt from "jsonwebtoken";
import { swaggerDocument } from "../../src/docs/swagger";
import { appDataSource } from "../../src/db/config/data-source";
import { createUser, PASSWORD, request, resetDatabase, startApi, stopApi } from "../helpers/api";

type Operation = {method: string, path: string, secured: boolean};

const operations: Operation[] = Object.entries(swaggerDocument.paths as Record<string, Record<string, {security?: unknown}>>)
    .flatMap(([route, methods]) => Object.entries(methods).map(([method, spec]) => ({
        method: method.toUpperCase(),
        path: route.replace(/\{[^}]+\}/g, "1"),
        secured: !!spec.security,
    })));

const routesInCode = (): string[] => {
    const src = path.join(__dirname, "../../src");
    const appSource = fs.readFileSync(path.join(src, "app.ts"), "utf8");
    const prefixes = new Map([...appSource.matchAll(/app\.use\("([^"]+)",\s*(\w+)\)/g)].map(([, prefix, router]) => [router, prefix]));
    return fs.readdirSync(path.join(src, "http/routes")).flatMap((file) => {
        const source = fs.readFileSync(path.join(src, "http/routes", file), "utf8");
        return [...source.matchAll(/(\w+)\.(get|post|patch|put|delete)\(\s*['"]([^'"]+)['"]/g)].map(([, router, method, route]) =>
            `${method.toUpperCase()} ${prefixes.get(router)}${route}`.replace(/:(\w+)/g, "{$1}"));
    });
};

describe("Autenticação e acesso", () => {
    before(startApi);
    after(stopApi);
    beforeEach(resetDatabase);

    it("toda rota do código está documentada e só as esperadas são públicas", () => {
        const documented = Object.entries(swaggerDocument.paths as Record<string, Record<string, unknown>>)
            .flatMap(([route, methods]) => Object.keys(methods).map((method) => `${method.toUpperCase()} ${route}`));
        assert.deepEqual([...routesInCode()].sort(), [...documented].sort());

        const publicOperations = operations.filter((operation) => !operation.secured).map(({method, path}) => `${method} ${path}`);
        assert.deepEqual(publicOperations.sort(), [
            "GET /profile-picture/1",
            "POST /users/login",
            "POST /users/logout",
            "POST /users/refresh",
            "POST /users/register",
        ]);
    });

    it("toda rota protegida recusa chamada sem token, com token inválido, forjado, sem assinatura ou vencido", async () => {
        const user = await createUser();
        const secret = process.env.JWT_SECRET!;
        const badTokens = {
            "sem token": undefined,
            "lixo": "isso-nao-e-um-jwt",
            "outra chave": jwt.sign({userId: user.id}, "chave-de-atacante"),
            "sem assinatura": jwt.sign({userId: user.id}, "", {algorithm: "none"}),
            "vencido": jwt.sign({userId: user.id, exp: Math.floor(Date.now() / 1000) - 60}, secret),
            "usuário que não existe": jwt.sign({userId: 999999}, secret),
        };

        for (const operation of operations.filter((item) => item.secured)) {
            for (const [label, token] of Object.entries(badTokens)) {
                const body = operation.method === "GET" ? undefined : {};
                const response = await request(operation.method, operation.path, {token, body});
                assert.equal(response.status, 401, `${operation.method} ${operation.path} com ${label} respondeu ${response.status}`);
            }
        }
    });

    it("header Authorization fora do padrão Bearer é recusado", async () => {
        const user = await createUser();
        for (const header of [user.token, `Basic ${user.token}`, "Bearer", "Bearer "]) {
            const response = await request("GET", "/users/me", {headers: {authorization: header}});
            assert.equal(response.status, 401, `"${header.slice(0, 12)}…" deveria ser recusado`);
        }
    });

    it("login errado não revela se o e-mail existe", async () => {
        const user = await createUser();
        const wrongPassword = await request("POST", "/users/login", {body: {email: user.email, password: "senha-errada-123"}});
        const unknownEmail = await request("POST", "/users/login", {body: {email: "ninguem@teste.dev", password: "senha-errada-123"}});
        assert.equal(wrongPassword.status, 401);
        assert.equal(unknownEmail.status, 401);
        assert.deepEqual(wrongPassword.body, unknownEmail.body);
    });

    it("a senha e o hash nunca aparecem nas respostas", async () => {
        const user = await createUser();
        const login = await request("POST", "/users/login", {body: {email: user.email, password: PASSWORD}});
        const me = await request("GET", "/users/me", {token: user.token});
        for (const response of [login, me]) {
            const text = JSON.stringify(response.body);
            assert.doesNotMatch(text, /"password"|\$2[aby]\$|senha-forte/);
        }
    });

    it("no banco a senha fica só como hash bcrypt", async () => {
        const user = await createUser();
        const [row] = await appDataSource.query("SELECT password FROM users WHERE id = $1", [user.id]);
        assert.match(row.password, /^\$2[aby]\$\d{2}\$/);
        assert.notEqual(row.password, PASSWORD);
    });

    it("limita tentativas de login por IP (10 a cada 15 minutos)", async () => {
        const user = await createUser();
        const statuses: number[] = [];
        // O createUser já fez um login.
        for (let attempt = 0; attempt < 11; attempt++) {
            statuses.push((await request("POST", "/users/login", {body: {email: user.email, password: "chute-errado-1"}})).status);
        }
        assert.deepEqual(statuses.slice(0, 9), Array(9).fill(401));
        assert.deepEqual(statuses.slice(9), [429, 429]);
        const blocked = await request("POST", "/users/login", {body: {email: user.email, password: PASSWORD}});
        assert.equal(blocked.status, 429, "nem a senha certa passa durante o bloqueio");
        assert.ok(Number(blocked.headers.get("retry-after")) > 0);
    });

    it("limita tentativas de renovação de sessão por IP (30 a cada 15 minutos)", async () => {
        const statuses: number[] = [];
        for (let attempt = 0; attempt < 31; attempt++) {
            statuses.push((await request("POST", "/users/refresh", {body: {refreshToken: "x".repeat(64)}})).status);
        }
        assert.equal(statuses.filter((status) => status === 401).length, 30);
        assert.equal(statuses[statuses.length - 1], 429);
    });
});

describe("Sessão longa (refresh token)", () => {
    before(startApi);
    after(stopApi);
    beforeEach(resetDatabase);

    it("renova, troca o token e o antigo deixa de valer", async () => {
        const user = await createUser();
        const renewed = await request("POST", "/users/refresh", {body: {refreshToken: user.refreshToken}});
        assert.equal(renewed.status, 200);
        assert.notEqual(renewed.body.refreshToken, user.refreshToken);
        assert.equal((await request("GET", "/users/me", {token: renewed.body.token})).status, 200);

        const reused = await request("POST", "/users/refresh", {body: {refreshToken: user.refreshToken}});
        assert.equal(reused.status, 401);
        assert.equal(reused.body.code, "INVALID_REFRESH_TOKEN");
    });

    it("sair da conta invalida o refresh token", async () => {
        const user = await createUser();
        assert.equal((await request("POST", "/users/logout", {body: {refreshToken: user.refreshToken}})).status, 204);
        assert.equal((await request("POST", "/users/refresh", {body: {refreshToken: user.refreshToken}})).status, 401);
    });

    it("refresh token vencido é recusado e apagado", async () => {
        const user = await createUser();
        await appDataSource.query("UPDATE refresh_tokens SET expires_at = now() - interval '1 day'");
        assert.equal((await request("POST", "/users/refresh", {body: {refreshToken: user.refreshToken}})).status, 401);
        const [{count}] = await appDataSource.query("SELECT count(*)::int AS count FROM refresh_tokens");
        assert.equal(count, 0);
    });

    it("o banco guarda só o hash do refresh token", async () => {
        const user = await createUser();
        const rows: {token_hash: string}[] = await appDataSource.query("SELECT token_hash FROM refresh_tokens");
        assert.equal(rows.length, 1);
        assert.notEqual(rows[0].token_hash, user.refreshToken);
        assert.doesNotMatch(JSON.stringify(rows), new RegExp(user.refreshToken));
    });

    it("o refresh token não serve como token de acesso", async () => {
        const user = await createUser();
        assert.equal((await request("GET", "/users/me", {token: user.refreshToken})).status, 401);
    });
});

describe("Proteções gerais da API", () => {
    before(startApi);
    after(stopApi);
    beforeEach(resetDatabase);

    it("JSON malformado responde 400 sem detalhes internos", async () => {
        const response = await request("POST", "/users/login", {rawBody: '{"email": '});
        assert.equal(response.status, 400);
        assert.equal(response.body.code, "INVALID_JSON");
        assert.doesNotMatch(JSON.stringify(response.body), /at \w+ \(|node_modules|\.ts:/);
    });

    it("não anuncia o Express no header", async () => {
        const response = await request("GET", "/users/me");
        assert.equal(response.headers.get("x-powered-by"), null);
    });

    it("CORS só libera as origens configuradas", async () => {
        const allowed = await request("GET", "/users/me", {headers: {origin: "https://thryve.pauloturcko.dev"}});
        assert.equal(allowed.headers.get("access-control-allow-origin"), "https://thryve.pauloturcko.dev");
        const blocked = await request("GET", "/users/me", {headers: {origin: "https://site-malicioso.com"}});
        assert.equal(blocked.headers.get("access-control-allow-origin"), null);
    });

    it("texto com SQL é guardado como texto, sem efeito no banco", async () => {
        const user = await createUser();
        const name = "Mercado'); DROP TABLE users; --";
        const created = await request("POST", "/categories/register", {token: user.token, body: {name, icon: "tag", color: "#336699", type: 1}});
        assert.equal(created.status, 201);
        assert.equal(created.body.registeredCategory.name, name);
        assert.equal((await request("GET", "/users/me", {token: user.token})).status, 200);
    });

    it("filtros com valor fora do formato são recusados", async () => {
        const user = await createUser();
        for (const query of ["month=2026-13", "month=2026-01'--", "status=9", "categoryId=abc"]) {
            const response = await request("GET", `/expenses/user-expenses?${query}`, {token: user.token});
            assert.equal(response.status, 400, query);
        }
    });
});
