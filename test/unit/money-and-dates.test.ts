import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { dateValidator, moneyValidator, nameValidator } from "../../src/services/validators/common-validator";
import { addDays, monthRange, toDateString } from "../../src/utils/date";
import { splitAmount } from "../../src/services/transaction-service";
import { summarizeLimit } from "../../src/services/card-limit";
import { slugify } from "../../src/utils/slugify";

describe("Valores em dinheiro", () => {
    const money = moneyValidator("inválido");
    const parse = (value: string) => money.safeParse(value);

    it("entende formato brasileiro e americano", () => {
        assert.equal(parse("1.234,56").data, 1234.56);
        assert.equal(parse("1,234.56").data, 1234.56);
        assert.equal(parse("1234,5").data, 1234.5);
        assert.equal(parse("10").data, 10);
        assert.equal(parse("0,99").data, 0.99);
    });

    it("trata separador sem centavos como milhar (8.000 é oito mil)", () => {
        assert.equal(parse("8.000").data, 8000);
        assert.equal(parse("8,000").data, 8000);
    });

    it("recusa textos e valores acima de numeric(12,2)", () => {
        for (const value of ["abc", "1,2,3", "10.5.5", "", "R$ 10", "1e5"]) {
            assert.equal(parse(value).success, false, `"${value}" deveria ser recusado`);
        }
        assert.equal(parse("10000000000").success, false);
    });
});

describe("Datas", () => {
    it("aceita só datas que existem", () => {
        assert.equal(dateValidator.safeParse("2028-02-29").success, true);
        assert.equal(dateValidator.safeParse("2027-02-29").success, false);
        assert.equal(dateValidator.safeParse("2026-13-01").success, false);
        assert.equal(dateValidator.safeParse("2026-04-31").success, false);
        assert.equal(dateValidator.safeParse("01/04/2026").success, false);
    });

    it("monta o intervalo do mês, inclusive fevereiro bissexto", () => {
        assert.deepEqual(monthRange("2026-12"), {startDate: "2026-12-01", endDate: "2026-12-31"});
        assert.deepEqual(monthRange("2028-02"), {startDate: "2028-02-01", endDate: "2028-02-29"});
        assert.deepEqual(monthRange("2026-02"), {startDate: "2026-02-01", endDate: "2026-02-28"});
    });

    it("soma dias virando o mês e o ano", () => {
        assert.equal(addDays("2026-12-31", 1), "2027-01-01");
        assert.equal(addDays("2026-03-01", -1), "2026-02-28");
        assert.equal(toDateString(new Date(2026, 0, 5)), "2026-01-05");
    });
});

describe("Parcelamento", () => {
    it("divide sem perder centavos e joga a sobra na última parcela", () => {
        const parts = splitAmount("100.00", 3);
        assert.deepEqual(parts, ["33.33", "33.33", "33.34"]);
        assert.equal(parts.reduce((sum, part) => sum + Math.round(Number(part) * 100), 0), 10000);
    });

    it("soma sempre o total, para várias combinações", () => {
        for (const [amount, installments] of [["0.10", 3], ["999.99", 7], ["1234.56", 48], ["50.00", 2]] as const) {
            const cents = splitAmount(amount, installments).reduce((sum, part) => sum + Math.round(Number(part) * 100), 0);
            assert.equal(cents, Math.round(Number(amount) * 100), `${amount} em ${installments}x`);
        }
    });
});

describe("Limite do cartão", () => {
    it("calcula usado e disponível em centavos", () => {
        assert.deepEqual(summarizeLimit({limit: "1000.00"}, 35050), {usedLimit: "350.50", availableLimit: "649.50"});
    });

    it("cartão sem limite (só débito) não tem usado nem disponível", () => {
        assert.deepEqual(summarizeLimit({limit: null}, 500), {usedLimit: null, availableLimit: null});
    });
});

describe("Nomes", () => {
    it("gera slug sem acento e sem espaços extras", () => {
        assert.equal(slugify("  Cartão  C6 Bank "), "cartao-c6-bank");
        assert.equal(slugify("Alimentação & Mercado"), "alimentacao-mercado");
    });

    it("recusa nome curto ou sem letras e números", () => {
        assert.equal(nameValidator.safeParse("ab").success, false);
        assert.equal(nameValidator.safeParse("!!!").success, false);
        assert.equal(nameValidator.safeParse("  Nubank   Roxo ").data, "Nubank Roxo");
    });
});
