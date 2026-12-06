import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    accountBalance, createAccount, createCard, createCategory, createUser, PaymentMethod,
    request, resetDatabase, startApi, Status, stopApi, TestUser,
} from "../helpers/api";

const registerDraft = (user: TestUser, body: Record<string, unknown>) =>
    request("POST", "/expense-drafts/register", {token: user.token, body: {transcript: "gastei trinta reais no mercado", ...body}});

const drafts = async (user: TestUser) =>
    (await request("GET", "/expense-drafts/user-drafts", {token: user.token})).body.drafts as any[];

const expenses = async (user: TestUser) =>
    (await request("GET", "/expenses/user-expenses", {token: user.token})).body.expenses as any[];

describe("Rascunhos de gasto falado", () => {
    before(startApi);
    after(stopApi);
    beforeEach(resetDatabase);

    it("guarda o rascunho só com a frase e o que deu para entender", async () => {
        const user = await createUser();
        const response = await registerDraft(user, {amount: "30,00"});
        assert.equal(response.status, 201);
        assert.equal(response.body.draft.amount, "30.00");
        assert.equal(response.body.draft.categoryId, null);
        assert.equal((await drafts(user)).length, 1);
    });

    it("frase vazia é recusada", async () => {
        const user = await createUser();
        assert.equal((await registerDraft(user, {transcript: "   "})).status, 400);
    });

    it("confirmar com campo faltando não cria gasto e mantém o rascunho", async () => {
        const user = await createUser();
        const account = await createAccount(user);
        const draft = await registerDraft(user, {amount: "30.00", bankAccountId: account.id});

        const response = await request("POST", "/expense-drafts/confirm", {token: user.token, body: {draftId: draft.body.draft.id}});
        assert.equal(response.status, 400);
        assert.equal(response.body.code, "VALIDATION_ERROR");
        assert.equal((await drafts(user)).length, 1);
        assert.equal((await expenses(user)).length, 0);
    });

    it("confirmar completo vira gasto, apaga o rascunho e segue as regras de saldo", async () => {
        const user = await createUser();
        const account = await createAccount(user);
        const category = await createCategory(user, 1);
        const draft = await registerDraft(user, {amount: "30.00", description: "Mercado", date: "2026-03-10", categoryId: category.id});

        const response = await request("POST", "/expense-drafts/confirm", {token: user.token, body: {
            draftId: draft.body.draft.id, expenseKind: 1, bankAccountId: account.id, paymentMethodId: PaymentMethod.pix, status: Status.paid,
        }});
        assert.equal(response.status, 201, JSON.stringify(response.body));
        const [expense] = response.body.registeredExpenses;
        assert.equal(expense.amount, "30.00");
        assert.equal(expense.description, "Mercado");
        assert.equal(expense.categoryId, category.id);
        assert.equal((await drafts(user)).length, 0);
        assert.equal(await accountBalance(user, account.id), 970);
    });

    it("o que vem na confirmação substitui o que o rascunho tinha", async () => {
        const user = await createUser();
        const account = await createAccount(user);
        const category = await createCategory(user, 1);
        const draft = await registerDraft(user, {amount: "30.00", description: "Mercado", categoryId: category.id});

        const response = await request("POST", "/expense-drafts/confirm", {token: user.token, body: {
            draftId: draft.body.draft.id, amount: "45.90", expenseKind: 1, date: "2026-03-10", bankAccountId: account.id, paymentMethodId: PaymentMethod.pix,
        }});
        assert.equal(response.status, 201);
        assert.equal(response.body.registeredExpenses[0].amount, "45.90");
    });

    it("se a regra de negócio recusa, nada é gravado e o rascunho continua", async () => {
        const user = await createUser();
        const account = await createAccount(user);
        const category = await createCategory(user, 1);
        const card = await createCard(user, {limit: "100.00"});
        const draft = await registerDraft(user, {amount: "150.00", description: "Tênis", categoryId: category.id, cardId: card.id});

        const response = await request("POST", "/expense-drafts/confirm", {token: user.token, body: {
            draftId: draft.body.draft.id, expenseKind: 1, date: "2026-03-10", bankAccountId: account.id, paymentMethodId: PaymentMethod.creditCard,
        }});
        assert.equal(response.status, 422);
        assert.equal(response.body.code, "CARD_LIMIT_EXCEEDED");
        assert.equal((await drafts(user)).length, 1);
        assert.equal((await expenses(user)).length, 0);
    });

    it("confirmar o mesmo rascunho duas vezes não duplica o gasto", async () => {
        const user = await createUser();
        const account = await createAccount(user);
        const category = await createCategory(user, 1);
        const draft = await registerDraft(user, {amount: "30.00", description: "Mercado", date: "2026-03-10", categoryId: category.id});
        const body = {draftId: draft.body.draft.id, expenseKind: 1, bankAccountId: account.id, paymentMethodId: PaymentMethod.pix};

        const [first, second] = await Promise.all([
            request("POST", "/expense-drafts/confirm", {token: user.token, body}),
            request("POST", "/expense-drafts/confirm", {token: user.token, body}),
        ]);
        assert.deepEqual([first.status, second.status].sort(), [201, 404]);
        assert.equal((await expenses(user)).length, 1);
        assert.equal((await drafts(user)).length, 0);
    });

    it("categoria de receita ou forma de pagamento desativada são recusadas já no rascunho", async () => {
        const user = await createUser();
        const incomeCategory = await createCategory(user, 0);
        const wrongCategory = await registerDraft(user, {categoryId: incomeCategory.id});
        assert.equal(wrongCategory.status, 422);
        assert.equal(wrongCategory.body.code, "CATEGORY_MUST_BE_EXPENSE");

        await request("PATCH", `/payment-method/${PaymentMethod.cash}/update-preferences`, {token: user.token});
        const disabled = await registerDraft(user, {paymentMethodId: PaymentMethod.cash});
        assert.equal(disabled.status, 422);
        assert.equal(disabled.body.code, "PAYMENT_METHOD_DISABLED");
    });

    it("o contexto para o app só traz categorias de gasto e formas de pagamento ativas", async () => {
        const user = await createUser();
        await createCategory(user, 1, {name: "Mercado"});
        await createCategory(user, 0, {name: "Salário"});
        await request("PATCH", `/payment-method/${PaymentMethod.bankSlip}/update-preferences`, {token: user.token});

        const context = (await request("GET", "/expense-drafts/context", {token: user.token})).body;
        assert.deepEqual(context.categories.map((category: any) => category.name), ["Mercado"]);
        assert.ok(!context.paymentMethods.some((method: any) => method.id === PaymentMethod.bankSlip));
        assert.ok(context.paymentMethods.some((method: any) => method.id === PaymentMethod.pix));
    });
});
