import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PASSWORD, REGISTRATION_KEY, request, resetDatabase, startApi, stopApi } from "../helpers/api";

describe("Cadastro de usuário desativado", () => {
    before(startApi);
    after(stopApi);
    beforeEach(resetDatabase);

    const newUser = () => ({name: "Intruso", email: `intruso-${Date.now()}@teste.dev`, password: PASSWORD});

    it("recusa cadastro sem a chave", async () => {
        const response = await request("POST", "/users/register", {body: newUser()});
        assert.equal(response.status, 403);
        assert.equal(response.body.code, "REGISTRATION_DISABLED");
    });

    it("recusa cadastro com a chave errada, inclusive com o mesmo tamanho", async () => {
        for (const key of ["errada", "x".repeat(REGISTRATION_KEY.length), REGISTRATION_KEY.toUpperCase(), `${REGISTRATION_KEY}x`]) {
            const response = await request("POST", "/users/register", {body: newUser(), headers: {"x-registration-key": key}});
            assert.equal(response.status, 403, `chave "${key}" deveria ser recusada`);
        }
    });

    it("recusa a chave enviada em outro lugar que não o header", async () => {
        const inBody = await request("POST", "/users/register", {body: {...newUser(), registrationKey: REGISTRATION_KEY}});
        assert.equal(inBody.status, 403);
        const inQuery = await request("POST", `/users/register?x-registration-key=${REGISTRATION_KEY}`, {body: newUser()});
        assert.equal(inQuery.status, 403);
    });

    it("recusa tudo quando REGISTRATION_KEY não está configurada, mesmo com header vazio", async () => {
        const original = process.env.REGISTRATION_KEY;
        try {
            process.env.REGISTRATION_KEY = "";
            const empty = await request("POST", "/users/register", {body: newUser(), headers: {"x-registration-key": ""}});
            assert.equal(empty.status, 403);
            delete process.env.REGISTRATION_KEY;
            const missing = await request("POST", "/users/register", {body: newUser(), headers: {"x-registration-key": "qualquer"}});
            assert.equal(missing.status, 403);
        } finally {
            process.env.REGISTRATION_KEY = original;
        }
    });

    it("cadastro recusado não cria usuário nem permite login", async () => {
        const user = newUser();
        await request("POST", "/users/register", {body: user});
        const login = await request("POST", "/users/login", {body: {email: user.email, password: user.password}});
        assert.equal(login.status, 401);
    });

    it("com a chave certa o cadastro funciona e não devolve a senha", async () => {
        const response = await request("POST", "/users/register", {body: newUser(), headers: {"x-registration-key": REGISTRATION_KEY}});
        assert.equal(response.status, 201);
        assert.doesNotMatch(JSON.stringify(response.body), /password|senha-forte/i);
    });

    it("limita tentativas de cadastro por IP (5 por hora)", async () => {
        const statuses: number[] = [];
        for (let attempt = 0; attempt < 7; attempt++) {
            statuses.push((await request("POST", "/users/register", {body: newUser()})).status);
        }
        assert.deepEqual(statuses.slice(0, 5), [403, 403, 403, 403, 403]);
        assert.deepEqual(statuses.slice(5), [429, 429]);
    });
});
