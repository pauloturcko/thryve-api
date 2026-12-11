import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    accountBalance, createAccount, createCard, createCategory, createUser, PaymentMethod, registerExpense,
    registerIncome, request, resetDatabase, startApi, Status, stopApi, TestUser,
} from "../helpers/api";
import { addDays, todayInTimeZone } from "../../src/utils/date";

async function setup() {
    const user = await createUser();
    const account = await createAccount(user);
    const expenseCategory = await createCategory(user, 1);
    const incomeCategory = await createCategory(user, 0);
    return {user, accountId: account.id as number, expenseCategoryId: expenseCategory.id as number, incomeCategoryId: incomeCategory.id as number};
}

const pixExpense = (user: TestUser, categoryId: number, bankAccountId: number, extra: Record<string, unknown> = {}) =>
    registerExpense(user, {categoryId, bankAccountId, paymentMethodId: PaymentMethod.pix, amount: "150.00", ...extra});

const expenseId = (response: {body: any}) => response.body.registeredExpenses[0].id as number;

describe("Saldo da conta", () => {
    before(startApi);
    after(stopApi);
    beforeEach(resetDatabase);

    it("gasto pago sai do saldo; pendente não", async () => {
        const {user, accountId, expenseCategoryId} = await setup();
        await pixExpense(user, expenseCategoryId, accountId, {status: Status.pending});
        assert.equal(await accountBalance(user, accountId), 1000);
        await pixExpense(user, expenseCategoryId, accountId, {status: Status.paid});
        assert.equal(await accountBalance(user, accountId), 850);
    });

    it("marcar como pago tira do saldo e voltar para pendente devolve", async () => {
        const {user, accountId, expenseCategoryId} = await setup();
        const id = expenseId(await pixExpense(user, expenseCategoryId, accountId));

        await request("PATCH", "/expenses/update", {token: user.token, body: {id, status: Status.paid}});
        assert.equal(await accountBalance(user, accountId), 850);
        await request("PATCH", "/expenses/update", {token: user.token, body: {id, status: Status.pending}});
        assert.equal(await accountBalance(user, accountId), 1000);
    });

    it("mudar o valor de um gasto pago ajusta só a diferença", async () => {
        const {user, accountId, expenseCategoryId} = await setup();
        const id = expenseId(await pixExpense(user, expenseCategoryId, accountId, {status: Status.paid}));
        await request("PATCH", "/expenses/update", {token: user.token, body: {id, amount: "200,00"}});
        assert.equal(await accountBalance(user, accountId), 800);
    });

    it("apagar um gasto pago devolve o valor", async () => {
        const {user, accountId, expenseCategoryId} = await setup();
        const id = expenseId(await pixExpense(user, expenseCategoryId, accountId, {status: Status.paid}));
        const deleted = await request("DELETE", "/expenses/delete", {token: user.token, body: {id}});
        assert.equal(deleted.status, 200);
        assert.equal(await accountBalance(user, accountId), 1000);
    });

    it("mover um gasto pago para outra conta devolve na antiga e tira da nova", async () => {
        const {user, accountId, expenseCategoryId} = await setup();
        const other = await createAccount(user, {balance: "500.00"});
        const id = expenseId(await pixExpense(user, expenseCategoryId, accountId, {status: Status.paid}));
        await request("PATCH", "/expenses/update", {token: user.token, body: {id, bankAccountId: other.id}});
        assert.equal(await accountBalance(user, accountId), 1000);
        assert.equal(await accountBalance(user, other.id), 350);
    });

    it("compra no crédito nunca mexe no saldo da conta, paga ou não", async () => {
        const {user, accountId, expenseCategoryId} = await setup();
        const card = await createCard(user);
        for (const status of [Status.pending, Status.paid]) {
            const response = await registerExpense(user, {
                categoryId: expenseCategoryId, bankAccountId: accountId, paymentMethodId: PaymentMethod.creditCard,
                cardId: card.id, amount: "100.00", status,
            });
            assert.equal(response.status, 201);
        }
        assert.equal(await accountBalance(user, accountId), 1000);
    });

    it("lançamento anterior à data do saldo não altera o saldo", async () => {
        const {user, accountId, expenseCategoryId, incomeCategoryId} = await setup();
        await pixExpense(user, expenseCategoryId, accountId, {status: Status.paid, date: "2025-12-31"});
        await registerIncome(user, {categoryId: incomeCategoryId, bankAccountId: accountId, amount: "300.00", status: Status.paid, date: "2025-12-31"});
        assert.equal(await accountBalance(user, accountId), 1000);

        await pixExpense(user, expenseCategoryId, accountId, {status: Status.paid, date: "2026-01-01"});
        assert.equal(await accountBalance(user, accountId), 850, "no próprio dia do saldo já conta");
    });

    it("receita recebida entra no saldo; pendente não; apagar tira", async () => {
        const {user, accountId, incomeCategoryId} = await setup();
        await registerIncome(user, {categoryId: incomeCategoryId, bankAccountId: accountId, amount: "3000.00", status: Status.pending});
        assert.equal(await accountBalance(user, accountId), 1000);

        const received = await registerIncome(user, {categoryId: incomeCategoryId, bankAccountId: accountId, amount: "3000.00", status: Status.paid});
        assert.equal(await accountBalance(user, accountId), 4000);

        await request("DELETE", "/incomes/delete", {token: user.token, body: {id: received.body.registeredIncome.id}});
        assert.equal(await accountBalance(user, accountId), 1000);
    });

    it("editar a conta sem mandar o saldo não zera o saldo", async () => {
        const {user, accountId} = await setup();
        const response = await request("PATCH", "/bank-accounts/update", {token: user.token, body: {id: accountId, name: "Nubank"}});
        assert.equal(response.status, 200);
        assert.equal(await accountBalance(user, accountId), 1000);
    });

    it("gasto recusado por regra de negócio não mexe no saldo", async () => {
        const {user, accountId, expenseCategoryId, incomeCategoryId} = await setup();
        const wrongCategory = await pixExpense(user, incomeCategoryId, accountId, {status: Status.paid});
        assert.equal(wrongCategory.status, 422);
        assert.equal(wrongCategory.body.code, "CATEGORY_MUST_BE_EXPENSE");

        const zero = await pixExpense(user, expenseCategoryId, accountId, {status: Status.paid, amount: "0"});
        assert.equal(zero.status, 400);
        const negative = await pixExpense(user, expenseCategoryId, accountId, {status: Status.paid, amount: "-50.00"});
        assert.equal(negative.status, 400);

        assert.equal(await accountBalance(user, accountId), 1000);
    });

    it("receita precisa de categoria de receita", async () => {
        const {user, accountId, expenseCategoryId} = await setup();
        const response = await registerIncome(user, {categoryId: expenseCategoryId, bankAccountId: accountId, amount: "10.00"});
        assert.equal(response.status, 422);
        assert.equal(response.body.code, "CATEGORY_MUST_BE_INCOME");
    });

    it("sem conta cadastrada não dá para lançar", async () => {
        const user = await createUser();
        const category = await createCategory(user, 1);
        const response = await registerExpense(user, {categoryId: category.id, bankAccountId: 1, paymentMethodId: PaymentMethod.pix, amount: "10.00"});
        assert.equal(response.status, 422);
        assert.equal(response.body.code, "BANK_ACCOUNT_REQUIRED");
    });

    it("forma de pagamento desativada é recusada", async () => {
        const {user, accountId, expenseCategoryId} = await setup();
        const toggled = await request("PATCH", `/payment-method/${PaymentMethod.pix}/update-preferences`, {token: user.token});
        assert.equal(toggled.status, 200);
        const response = await pixExpense(user, expenseCategoryId, accountId);
        assert.equal(response.status, 422);
        assert.equal(response.body.code, "PAYMENT_METHOD_DISABLED");
    });

    it("gasto com reembolso vinculado não pode ser apagado; o reembolso entra como receita", async () => {
        const {user, accountId, expenseCategoryId, incomeCategoryId} = await setup();
        const id = expenseId(await pixExpense(user, expenseCategoryId, accountId, {status: Status.paid}));
        const refund = await registerIncome(user, {
            incomeKind: 2, categoryId: incomeCategoryId, bankAccountId: accountId, amount: "150.00", status: Status.paid, linkedTransactionId: id,
        });
        assert.equal(refund.status, 201);
        assert.equal(await accountBalance(user, accountId), 1000);

        const deleted = await request("DELETE", "/expenses/delete", {token: user.token, body: {id}});
        assert.equal(deleted.status, 409);
        assert.equal(deleted.body.code, "EXPENSE_HAS_REFUNDS");
    });

    it("conta, categoria ou cartão com lançamentos não podem ser apagados", async () => {
        const {user, accountId, expenseCategoryId} = await setup();
        const card = await createCard(user);
        await registerExpense(user, {categoryId: expenseCategoryId, bankAccountId: accountId, paymentMethodId: PaymentMethod.creditCard, cardId: card.id, amount: "10.00"});

        const cases: [string, number, string][] = [
            ["/bank-accounts/delete", accountId, "BANK_ACCOUNT_HAS_TRANSACTIONS"],
            ["/categories/delete", expenseCategoryId, "CATEGORY_HAS_TRANSACTIONS"],
            ["/cards/delete", card.id, "CARD_HAS_TRANSACTIONS"],
        ];
        for (const [path, id, code] of cases) {
            const response = await request("DELETE", path, {token: user.token, body: {id}});
            assert.equal(response.status, 409, path);
            assert.equal(response.body.code, code);
        }
    });

    it("ajustar o saldo põe o valor do extrato, e só lançamentos de amanhã em diante mexem nele", async () => {
        const {user, accountId, expenseCategoryId} = await setup();
        const today = todayInTimeZone();
        const tomorrow = addDays(today, 1);
        const earlier = expenseId(await pixExpense(user, expenseCategoryId, accountId, {status: Status.paid, date: today}));
        assert.equal(await accountBalance(user, accountId), 850);

        const adjusted = await request("PATCH", "/bank-accounts/adjust-balance", {token: user.token, body: {id: accountId, balance: "1.234,56"}});
        assert.equal(adjusted.status, 200);
        assert.equal(adjusted.body.bankAccount.balance, "1234.56");
        assert.equal(adjusted.body.bankAccount.balanceDate, tomorrow);
        assert.equal(await accountBalance(user, accountId), 1234.56);

        // O extrato já tinha os gastos de hoje: lançar ou apagar um deles não mexe mais no saldo.
        await pixExpense(user, expenseCategoryId, accountId, {status: Status.paid, date: today, amount: "50.00"});
        await request("DELETE", "/expenses/delete", {token: user.token, body: {id: earlier}});
        assert.equal(await accountBalance(user, accountId), 1234.56);

        await pixExpense(user, expenseCategoryId, accountId, {status: Status.paid, date: tomorrow, amount: "30.00"});
        assert.equal(await accountBalance(user, accountId), 1204.56);
    });

    it("o saldo ajustado pode ser negativo (cheque especial) e precisa ser informado", async () => {
        const {user, accountId} = await setup();
        const negative = await request("PATCH", "/bank-accounts/adjust-balance", {token: user.token, body: {id: accountId, balance: "-250,00"}});
        assert.equal(negative.status, 200);
        assert.equal(await accountBalance(user, accountId), -250);

        for (const body of [{id: accountId}, {id: accountId, balance: "abc"}, {balance: "10.00"}]) {
            assert.equal((await request("PATCH", "/bank-accounts/adjust-balance", {token: user.token, body})).status, 400, JSON.stringify(body));
        }
    });
});
