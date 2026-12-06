import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    CardType, createAccount, createCard, createCategory, createUser, PaymentMethod, registerExpense,
    request, resetDatabase, startApi, Status, stopApi, TestUser,
} from "../helpers/api";

async function setup() {
    const user = await createUser();
    const account = await createAccount(user);
    const category = await createCategory(user, 1);
    return {user, accountId: account.id as number, categoryId: category.id as number};
}

type Setup = Awaited<ReturnType<typeof setup>>;

const creditPurchase = ({user, accountId, categoryId}: Setup, cardId: number, amount: string, extra: Record<string, unknown> = {}) =>
    registerExpense(user, {categoryId, bankAccountId: accountId, paymentMethodId: PaymentMethod.creditCard, cardId, amount, ...extra});

const creditSummary = async (user: TestUser, month: string) =>
    (await request("GET", `/cards/credit-summary?month=${month}`, {token: user.token})).body;

describe("Limite do cartão de crédito", () => {
    before(startApi);
    after(stopApi);
    beforeEach(resetDatabase);

    it("bloqueia a compra que passa do limite disponível", async () => {
        const context = await setup();
        const card = await createCard(context.user, {limit: "1000.00"});
        assert.equal((await creditPurchase(context, card.id, "800.00")).status, 201);

        const over = await creditPurchase(context, card.id, "200.01");
        assert.equal(over.status, 422);
        assert.equal(over.body.code, "CARD_LIMIT_EXCEEDED");
        assert.equal((await creditPurchase(context, card.id, "200.00")).status, 201, "exatamente o disponível passa");
    });

    it("pagar a fatura libera o limite", async () => {
        const context = await setup();
        const card = await createCard(context.user, {limit: "1000.00"});
        const first = await creditPurchase(context, card.id, "900.00");
        assert.equal((await creditPurchase(context, card.id, "200.00")).status, 422);

        await request("PATCH", "/expenses/update", {token: context.user.token, body: {id: first.body.registeredExpenses[0].id, status: Status.paid}});
        assert.equal((await creditPurchase(context, card.id, "200.00")).status, 201);
    });

    it("compra parcelada ocupa o limite pelo total", async () => {
        const context = await setup();
        const card = await createCard(context.user, {limit: "1000.00"});
        const tooBig = await creditPurchase(context, card.id, "1200.00", {installments: 3});
        assert.equal(tooBig.status, 422);

        assert.equal((await creditPurchase(context, card.id, "900.00", {installments: 3})).status, 201);
        assert.equal((await creditPurchase(context, card.id, "100.01")).status, 422);
    });

    it("editar o valor de uma compra considera o limite sem contar ela mesma", async () => {
        const context = await setup();
        const card = await createCard(context.user, {limit: "1000.00"});
        const purchase = await creditPurchase(context, card.id, "800.00");
        const id = purchase.body.registeredExpenses[0].id;

        assert.equal((await request("PATCH", "/expenses/update", {token: context.user.token, body: {id, amount: "1000.00"}})).status, 200);
        const over = await request("PATCH", "/expenses/update", {token: context.user.token, body: {id, amount: "1000.01"}});
        assert.equal(over.status, 422);
        assert.equal(over.body.code, "CARD_LIMIT_EXCEEDED");
    });

    it("o teto de gastos só avisa, nunca bloqueia", async () => {
        const context = await setup();
        const card = await createCard(context.user, {limit: "1000.00", spendingCap: "100.00"});
        assert.equal(card.spendingCap, "100.00");
        assert.equal((await creditPurchase(context, card.id, "500.00")).status, 201);
        assert.equal((await creditPurchase(context, card.id, "400.00")).status, 201);
    });

    it("teto precisa ser maior que zero e é descartado em cartão só de débito", async () => {
        const {user} = await setup();
        const zero = await request("POST", "/cards/register", {token: user.token, body: {
            name: "Zero", cardType: CardType.credit, cardFlag: 1, limit: "1000.00", spendingCap: "0", expiresIn: "12/30", lastFourDigits: "1111",
        }});
        assert.equal(zero.status, 400);

        const debit = await createCard(user, {cardType: CardType.debit, limit: undefined, spendingCap: "300.00"});
        assert.equal(debit.spendingCap, null);
        assert.equal(debit.limit, null);
    });

    it("cartão de crédito exige limite de pelo menos 100,00", async () => {
        const {user} = await setup();
        const base = {name: "Sem limite", cardType: CardType.credit, cardFlag: 1, expiresIn: "12/30", lastFourDigits: "2222"};
        assert.equal((await request("POST", "/cards/register", {token: user.token, body: base})).status, 400);
        assert.equal((await request("POST", "/cards/register", {token: user.token, body: {...base, limit: "99.99"}})).status, 400);
    });
});

describe("Formas de pagamento com cartão", () => {
    before(startApi);
    after(stopApi);
    beforeEach(resetDatabase);

    it("crédito e débito exigem cartão", async () => {
        const context = await setup();
        for (const paymentMethodId of [PaymentMethod.creditCard, PaymentMethod.debitCard]) {
            const response = await registerExpense(context.user, {categoryId: context.categoryId, bankAccountId: context.accountId, paymentMethodId, amount: "10.00"});
            assert.equal(response.status, 422);
            assert.equal(response.body.code, "CARD_REQUIRED");
        }
    });

    it("cartão só de débito não passa no crédito e só de crédito não passa no débito", async () => {
        const context = await setup();
        const debit = await createCard(context.user, {cardType: CardType.debit, limit: undefined});
        const credit = await createCard(context.user);

        const onCredit = await creditPurchase(context, debit.id, "10.00");
        assert.equal(onCredit.body.code, "CARD_DEBIT_ONLY");
        const onDebit = await registerExpense(context.user, {
            categoryId: context.categoryId, bankAccountId: context.accountId, paymentMethodId: PaymentMethod.debitCard, cardId: credit.id, amount: "10.00",
        });
        assert.equal(onDebit.body.code, "CARD_CREDIT_ONLY");
    });

    it("só dá para parcelar no crédito", async () => {
        const context = await setup();
        const response = await registerExpense(context.user, {
            categoryId: context.categoryId, bankAccountId: context.accountId, paymentMethodId: PaymentMethod.pix, amount: "100.00", installments: 3,
        });
        assert.equal(response.status, 422);
        assert.equal(response.body.code, "INSTALLMENTS_REQUIRE_CREDIT");
    });

    it("parcelamento fica entre 2 e 48 parcelas", async () => {
        const context = await setup();
        const card = await createCard(context.user, {limit: "100000.00"});
        for (const installments of [1, 49]) {
            assert.equal((await creditPurchase(context, card.id, "100.00", {installments})).status, 400, `${installments} parcelas`);
        }
    });

    it("cartão com conta vinculada usa essa conta e recusa outra", async () => {
        const context = await setup();
        const other = await createAccount(context.user);
        const card = await createCard(context.user, {bankAccountId: context.accountId});

        const withoutAccount = await registerExpense(context.user, {categoryId: context.categoryId, paymentMethodId: PaymentMethod.creditCard, cardId: card.id, amount: "10.00"});
        assert.equal(withoutAccount.status, 201);
        assert.equal(withoutAccount.body.registeredExpenses[0].bankAccountId, context.accountId);

        const mismatch = await registerExpense(context.user, {
            categoryId: context.categoryId, bankAccountId: other.id, paymentMethodId: PaymentMethod.creditCard, cardId: card.id, amount: "10.00",
        });
        assert.equal(mismatch.status, 422);
        assert.equal(mismatch.body.code, "CARD_ACCOUNT_MISMATCH");
    });

    it("sem cartão vinculado, a conta é obrigatória", async () => {
        const context = await setup();
        const response = await registerExpense(context.user, {categoryId: context.categoryId, paymentMethodId: PaymentMethod.pix, amount: "10.00"});
        assert.equal(response.status, 422);
        assert.equal(response.body.code, "BANK_ACCOUNT_REQUIRED");
    });
});

describe("Parcelas", () => {
    before(startApi);
    after(stopApi);
    beforeEach(resetDatabase);

    it("divide o valor sem perder centavos e lança uma parcela por mês", async () => {
        const context = await setup();
        const card = await createCard(context.user);
        const response = await creditPurchase(context, card.id, "100.00", {installments: 3, date: "2026-03-10", status: Status.paid});
        assert.equal(response.status, 201);

        const rows = response.body.registeredExpenses;
        assert.deepEqual(rows.map((row: any) => row.amount), ["33.33", "33.33", "33.34"]);
        assert.deepEqual(rows.map((row: any) => row.date), ["2026-03-10", "2026-04-10", "2026-05-10"]);
        assert.deepEqual(rows.map((row: any) => row.installmentNumber), [1, 2, 3]);
        assert.deepEqual(rows.map((row: any) => row.status), [Status.paid, Status.pending, Status.pending], "só a primeira herda o status");
        assert.equal(new Set(rows.map((row: any) => row.installmentGroupId)).size, 1);
    });

    it("compra no dia 31 cai no último dia dos meses mais curtos", async () => {
        const context = await setup();
        const card = await createCard(context.user);
        const response = await creditPurchase(context, card.id, "300.00", {installments: 3, date: "2026-01-31"});
        assert.deepEqual(response.body.registeredExpenses.map((row: any) => row.date), ["2026-01-31", "2026-02-28", "2026-03-31"]);
    });
});

describe("Resumo do crédito no dashboard", () => {
    before(startApi);
    after(stopApi);
    beforeEach(resetDatabase);

    it("soma o mês e o que está em aberto por cartão e no total", async () => {
        const context = await setup();
        const nubank = await createCard(context.user, {name: "Nubank", limit: "2000.00", spendingCap: "500.00"});
        const c6 = await createCard(context.user, {name: "C6 Bank", limit: "3000.00"});
        await createCard(context.user, {name: "Débito", cardType: CardType.debit, limit: undefined});

        await creditPurchase(context, nubank.id, "200.00", {date: "2026-03-10"});
        await creditPurchase(context, nubank.id, "100.00", {date: "2026-02-10"});
        await creditPurchase(context, nubank.id, "50.00", {date: "2026-03-15", status: Status.paid});
        await creditPurchase(context, c6.id, "300.00", {date: "2026-03-05", installments: 3});
        await registerExpense(context.user, {categoryId: context.categoryId, bankAccountId: context.accountId, paymentMethodId: PaymentMethod.pix, amount: "999.00", date: "2026-03-01"});

        const summary = await creditSummary(context.user, "2026-03");
        assert.equal(summary.month, "2026-03");
        assert.equal(Number(summary.monthSpent), 350);
        assert.equal(Number(summary.pendingTotal), 600);
        assert.deepEqual(summary.cards.map((card: any) => card.name).sort(), ["C6 Bank", "Nubank"], "cartão só de débito fica de fora");

        const byName = Object.fromEntries(summary.cards.map((card: any) => [card.name, card]));
        assert.equal(Number(byName.Nubank.monthSpent), 250);
        assert.equal(Number(byName.Nubank.pendingTotal), 300);
        assert.equal(byName.Nubank.spendingCap, "500.00");
        assert.equal(Number(byName["C6 Bank"].monthSpent), 100);
        assert.equal(Number(byName["C6 Bank"].pendingTotal), 300);

        const april = await creditSummary(context.user, "2026-04");
        assert.equal(Number(april.monthSpent), 100);
        assert.equal(Number(april.pendingTotal), 600, "o que está em aberto não depende do mês");
    });

    it("mês fora do formato é recusado", async () => {
        const {user} = await setup();
        for (const month of ["2026-3", "2026-13", "março"]) {
            assert.equal((await request("GET", `/cards/credit-summary?month=${encodeURIComponent(month)}`, {token: user.token})).status, 400, month);
        }
    });
});
