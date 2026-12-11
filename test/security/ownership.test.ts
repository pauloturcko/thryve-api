import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    createAccount, createCard, createCategory, createUser, PaymentMethod, registerExpense, registerIncome,
    request, resetDatabase, startApi, Status, stopApi, TestUser,
} from "../helpers/api";

const denied = (status: number) => [403, 404].includes(status);

type Fixture = {
    owner: TestUser;
    intruder: TestUser;
    accountId: number;
    expenseCategoryId: number;
    incomeCategoryId: number;
    cardId: number;
    expenseId: number;
    incomeId: number;
    goalId: number;
    draftId: number;
};

async function ownerWithData(): Promise<Fixture> {
    const owner = await createUser("Paulo");
    const intruder = await createUser("Intruso");
    const account = await createAccount(owner);
    const expenseCategory = await createCategory(owner, 1);
    const incomeCategory = await createCategory(owner, 0);
    const card = await createCard(owner);

    const expense = await registerExpense(owner, {
        categoryId: expenseCategory.id, paymentMethodId: PaymentMethod.creditCard, cardId: card.id,
        bankAccountId: account.id, amount: "120.00",
    });
    const income = await registerIncome(owner, {categoryId: incomeCategory.id, bankAccountId: account.id, amount: "3000.00"});
    const goal = await request("POST", "/goals/register", {token: owner.token, body: {name: "Viagem", priority: 1, targetAmount: "5000.00"}});
    const draft = await request("POST", "/expense-drafts/register", {token: owner.token, body: {transcript: "gastei 30 no mercado", amount: "30.00"}});

    for (const response of [expense, income, goal, draft]) assert.equal(response.status, 201, JSON.stringify(response.body));
    return {
        owner, intruder,
        accountId: account.id,
        expenseCategoryId: expenseCategory.id,
        incomeCategoryId: incomeCategory.id,
        cardId: card.id,
        expenseId: expense.body.registeredExpenses[0].id,
        incomeId: income.body.registeredIncome.id,
        goalId: goal.body.registeredGoal.id,
        draftId: draft.body.draft.id,
    };
}

async function snapshot(user: TestUser) {
    const lists = await Promise.all([
        request("GET", "/bank-accounts/user-bank-accounts", {token: user.token}),
        request("GET", "/categories/user-categories", {token: user.token}),
        request("GET", "/cards/user-cards", {token: user.token}),
        request("GET", "/expenses/user-expenses", {token: user.token}),
        request("GET", "/incomes/user-incomes", {token: user.token}),
        request("GET", "/goals/user-goals", {token: user.token}),
        request("GET", "/expense-drafts/user-drafts", {token: user.token}),
    ]);
    return lists.map((response) => response.body);
}

describe("Isolamento entre usuários", () => {
    before(startApi);
    after(stopApi);
    beforeEach(resetDatabase);

    it("as listagens de um usuário não mostram nada do outro", async () => {
        const {intruder} = await ownerWithData();
        const [accounts, categories, cards, expenses, incomes, goals, drafts] = await snapshot(intruder);
        assert.deepEqual(accounts.bankAccounts, []);
        assert.deepEqual(categories.categories, []);
        assert.deepEqual(cards.cards, []);
        assert.deepEqual(expenses.expenses, []);
        assert.deepEqual(incomes.incomes, []);
        assert.deepEqual(goals.goals, []);
        assert.deepEqual(drafts.drafts, []);

        const summary = await request("GET", "/cards/credit-summary?month=2026-03", {token: intruder.token});
        assert.equal(summary.status, 200);
        assert.deepEqual(summary.body.cards, []);
        assert.equal(Number(summary.body.pendingTotal), 0);
    });

    it("não dá para alterar nada de outro usuário", async () => {
        const data = await ownerWithData();
        const before = await snapshot(data.owner);
        const attempts: [string, Record<string, unknown>][] = [
            ["/bank-accounts/update", {id: data.accountId, name: "Roubada", balance: "0.00"}],
            ["/bank-accounts/adjust-balance", {id: data.accountId, balance: "0.00"}],
            ["/categories/update", {id: data.expenseCategoryId, name: "Roubada"}],
            ["/cards/update", {id: data.cardId, name: "Roubado", limit: "999999.00"}],
            ["/expenses/update", {id: data.expenseId, amount: "1.00"}],
            ["/incomes/update", {id: data.incomeId, amount: "1.00"}],
            ["/goals/update", {id: data.goalId, name: "Roubada"}],
        ];
        for (const [path, body] of attempts) {
            const response = await request("PATCH", path, {token: data.intruder.token, body});
            assert.ok(denied(response.status), `${path} respondeu ${response.status}`);
        }
        assert.deepEqual(await snapshot(data.owner), before);
    });

    it("não dá para apagar nada de outro usuário", async () => {
        const data = await ownerWithData();
        const before = await snapshot(data.owner);
        const attempts: [string, number][] = [
            ["/expenses/delete", data.expenseId],
            ["/incomes/delete", data.incomeId],
            ["/goals/delete", data.goalId],
            ["/expense-drafts/delete", data.draftId],
            ["/cards/delete", data.cardId],
            ["/categories/delete", data.expenseCategoryId],
            ["/bank-accounts/delete", data.accountId],
        ];
        for (const [path, id] of attempts) {
            const response = await request("DELETE", path, {token: data.intruder.token, body: {id}});
            assert.ok(denied(response.status), `${path} respondeu ${response.status}`);
        }
        assert.deepEqual(await snapshot(data.owner), before);
    });

    it("não dá para lançar usando conta, cartão ou categoria de outro usuário", async () => {
        const data = await ownerWithData();
        const before = await snapshot(data.owner);
        const ownAccount = await createAccount(data.intruder);
        const ownCategory = await createCategory(data.intruder, 1);
        const ownIncomeCategory = await createCategory(data.intruder, 0);

        const attempts = [
            registerExpense(data.intruder, {categoryId: data.expenseCategoryId, paymentMethodId: PaymentMethod.pix, bankAccountId: ownAccount.id, amount: "10.00"}),
            registerExpense(data.intruder, {categoryId: ownCategory.id, paymentMethodId: PaymentMethod.pix, bankAccountId: data.accountId, amount: "10.00", status: Status.paid}),
            registerExpense(data.intruder, {categoryId: ownCategory.id, paymentMethodId: PaymentMethod.creditCard, cardId: data.cardId, bankAccountId: ownAccount.id, amount: "10.00"}),
            registerIncome(data.intruder, {categoryId: ownIncomeCategory.id, bankAccountId: data.accountId, amount: "10.00", status: Status.paid}),
            registerIncome(data.intruder, {categoryId: data.incomeCategoryId, bankAccountId: ownAccount.id, amount: "10.00"}),
            request("POST", "/cards/register", {token: data.intruder.token, body: {
                name: "Meu", cardType: 2, cardFlag: 1, expiresIn: "12/30", lastFourDigits: "4321", bankAccountId: data.accountId,
            }}),
            request("POST", "/expense-drafts/register", {token: data.intruder.token, body: {transcript: "teste", categoryId: data.expenseCategoryId}}),
        ];
        const statuses = (await Promise.all(attempts)).map((response) => response.status);
        statuses.forEach((status, index) => assert.ok(denied(status), `tentativa ${index} respondeu ${status}`));
        assert.deepEqual(await snapshot(data.owner), before);
    });

    it("não dá para mover um lançamento próprio para a conta ou categoria de outro usuário", async () => {
        const data = await ownerWithData();
        const before = await snapshot(data.owner);
        const ownAccount = await createAccount(data.intruder);
        const ownCategory = await createCategory(data.intruder, 1);
        const own = await registerExpense(data.intruder, {categoryId: ownCategory.id, paymentMethodId: PaymentMethod.pix, bankAccountId: ownAccount.id, amount: "10.00"});
        const id = own.body.registeredExpenses[0].id;

        for (const body of [{id, bankAccountId: data.accountId}, {id, categoryId: data.expenseCategoryId}, {id, cardId: data.cardId, paymentMethodId: PaymentMethod.creditCard}]) {
            const response = await request("PATCH", "/expenses/update", {token: data.intruder.token, body});
            assert.ok(denied(response.status), `${JSON.stringify(body)} respondeu ${response.status}`);
        }
        assert.deepEqual(await snapshot(data.owner), before);
    });

    it("não dá para confirmar o rascunho de voz de outro usuário", async () => {
        const data = await ownerWithData();
        const response = await request("POST", "/expense-drafts/confirm", {token: data.intruder.token, body: {draftId: data.draftId}});
        assert.ok(denied(response.status), `respondeu ${response.status}`);
        const drafts = await request("GET", "/expense-drafts/user-drafts", {token: data.owner.token});
        assert.equal(drafts.body.drafts.length, 1);
    });

    it("userId mandado no corpo é ignorado", async () => {
        const data = await ownerWithData();
        const created = await request("POST", "/categories/register", {
            token: data.intruder.token,
            body: {name: "Plantada", icon: "tag", color: "#112233", type: 1, userId: data.owner.id},
        });
        assert.equal(created.status, 201);
        const ownerCategories = await request("GET", "/categories/user-categories", {token: data.owner.token});
        assert.ok(!ownerCategories.body.categories.some((category: {name: string}) => category.name === "Plantada"));
    });
});
